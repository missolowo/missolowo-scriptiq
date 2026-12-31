-- ════════════════════════════════════════════════════════════════════════
-- 001 — credit_ledger
--
-- APPLIED 26 December 2026, after the Founder read this SQL and approved it.
--
-- This header said "NOT YET RUN" until 30 December, four days after it ran.
-- The ledger held 82 entries across 80 accounts by then, and anyone reading
-- the repository would have concluded it did not exist. The file was written
-- to be approved before it executed — which is the Founder's standing rule
-- and the reason it is a file rather than a tool call — and nobody came back
-- to say that it had.
--
-- The lesson is in where this file lived rather than in the wording: a
-- migration in a folder nothing reads has no moment at which anybody is
-- obliged to look at it again.
--
-- WHY THIS EXISTS
--
-- On 21 December a query found thirteen paid runs across seven filmmakers
-- that had taken a credit and stored no document. Nobody noticed for six
-- months. Not because the records were wrong, but because there were no
-- records: a credit balance is a single number that gets overwritten, so
-- the only evidence a credit was ever taken is that the number is smaller
-- than it used to be, and nothing anywhere says when, or for what, or
-- whether the filmmaker got anything back.
--
-- This table is the missing history. It does not fix a charging bug —
-- that moved to save.js on 23 December. It makes the next one findable
-- on the day rather than in a quarterly audit nobody schedules.
--
-- WHAT WAS DECIDED, AND BY WHOM (26 December 2026)
--
--   1. Opening rows, not reconstructed history. One row per user holding
--      their balance at the moment the ledger starts. This invents no
--      transactions; it records what was true at a known time. Without it
--      the ledger can say what happened SINCE but can never show that
--      today's balance is right, which is most of what a ledger is for.
--      — Senior PM, approved.
--
--   2. Record-only to begin with. users.credits_remaining stays the
--      operational balance; this table is the audit record beside it. The
--      two can drift, and a drift is itself a signal worth having. Moving
--      to a ledger-derived balance is the correct end state and is a later
--      decision, taken on evidence from real traffic.
--      — Senior PM, approved.
--
--   3. Immutable in the database, not by agreement. A history that anyone
--      can edit is not evidence of anything, and the moment it matters is
--      a dispute with a filmmaker about what they were charged. Mistakes
--      are corrected by writing an adjustment row, never by changing one.
--      — Senior PM, approved.
--
--   4. The thirteen historical cases are NOT restored. The Founder knows
--      these people; all seven have zero successful breakdowns ever, and
--      some accounts appear to be free credits collected through borrowed
--      email addresses. No adjustment rows are written for them, and this
--      migration deliberately contains none.
--      — Founder's decision, Senior PM concurring.
--
-- SAFETY
--
-- This migration only ADDS. It creates one table, two indexes, two
-- functions and three triggers, and inserts one row per existing user. It
-- alters no existing table, drops nothing, and no code path reads from it
-- on the day it runs — save.js only writes. The product behaves identically
-- with this table present and ignored, which is the point: let it record
-- faithfully for a few weeks before anything depends on it.
--
-- TO UNDO, in this order:
--
--   drop trigger if exists credit_ledger_opening_row on public.users;
--   drop function if exists public.credit_ledger_open_for_new_user();
--   drop table if exists public.credit_ledger;
--   drop function if exists public.credit_ledger_is_append_only();
--
-- The ORDER is the whole point, and getting it wrong breaks signup.
-- One of the three triggers this migration creates does not live on
-- credit_ledger — it lives on public.users, and it inserts into
-- credit_ledger. Dropping the table first leaves that trigger pointing at
-- a table that no longer exists, and every new filmmaker who signs up
-- fails at the INSERT with no obvious connection to a ledger nobody can
-- see any more. Remove the trigger before the table it writes to.
-- ════════════════════════════════════════════════════════════════════════

begin;

create table public.credit_ledger (
  id              bigint generated always as identity primary key,

  -- When the movement happened, not when the row was written. They are
  -- the same today; they will not be if a backfill is ever added.
  occurred_at     timestamptz not null default now(),

  -- ── Deliberately NOT a foreign key to auth.users ──
  -- A financial record that disappears when an account is closed is not a
  -- financial record. ON DELETE CASCADE would erase the evidence exactly
  -- when a dispute is most likely, and the alternatives either block
  -- account deletion or null out the one column that makes a row mean
  -- anything. The uuid is stored on its own: no name, no email, nothing
  -- that identifies a person outside this database.
  user_id         uuid not null,

  -- Null for movements that are not about one production: a purchase,
  -- an admin grant, an opening balance.
  production_id   uuid,

  action          text not null,
  delta           integer not null,

  -- Null on an opening row, because nobody knows what came before the
  -- ledger and guessing is how fiction gets into an audit trail.
  balance_before  integer,
  balance_after   integer not null,

  -- Always written, always in plain words. The column exists so that a
  -- row can be understood by someone who was not there, which includes
  -- us in a year.
  reason          text not null,

  created_at      timestamptz not null default now(),

  -- A row whose arithmetic does not work is a bug caught at write time
  -- rather than a number argued about later.
  constraint credit_ledger_arithmetic
    check (balance_before is null or balance_after = balance_before + delta),

  -- A typo splits reporting silently: 'charge' and 'charged' become two
  -- different things that each look complete. Adding a verb later is a
  -- one-line migration, which is the right amount of friction.
  constraint credit_ledger_known_action
    check (action in (
      'opening_balance',   -- what was held when the ledger started
      'breakdown_charge',  -- one credit, one stored breakdown
      'purchase',          -- credits bought through Paystack
      'admin_grant',       -- given deliberately, by a person
      'adjustment',        -- a correction; never an edit to another row
      'refund'
    ))
);

comment on table public.credit_ledger is
  'Immutable history of every credit movement. Record-only as of 26 Dec 2026: '
  'users.credits_remaining remains the operational balance. Corrections are '
  'made by inserting an adjustment row, never by updating or deleting.';

-- A filmmaker's own history, newest first. The query a dispute starts with.
create index credit_ledger_user_time
  on public.credit_ledger (user_id, occurred_at desc);

-- ── The one that keeps the ledger honest under retry ──
-- save.js is idempotent per production_id: a re-save of an already-charged
-- production does not charge again. Without this index a retry would still
-- write a SECOND ledger row for the same single charge, and the ledger
-- would disagree with reality on its first day. A partial index, because
-- only breakdown charges are one-per-production — a filmmaker can buy
-- credits any number of times.
create unique index credit_ledger_one_charge_per_production
  on public.credit_ledger (production_id)
  where action = 'breakdown_charge';

-- ── Opening balances ──
-- One row per user, recording what they held at this instant. The reason
-- says plainly what this row is, so that nobody reading it in a year
-- mistakes it for a transaction that happened.
--
-- balance_before is null on purpose. delta carries the balance so that a
-- running sum works from here forward.
insert into public.credit_ledger
  (user_id, action, delta, balance_before, balance_after, reason)
select
  u.id,
  'opening_balance',
  coalesce(u.credits_remaining, 0),
  null,
  coalesce(u.credits_remaining, 0),
  'Balance at ledger start — not a reconstructed historical transaction. '
  'Credit movements before this row were never recorded anywhere.'
from public.users u;

-- ── Immutability, enforced three ways ──
--
-- Supabase grants ALL privileges on every new table in public to anon,
-- authenticated and service_role — checked against this project's own
-- breakdowns table, not assumed. ALL includes TRUNCATE, and TRUNCATE does
-- NOT fire row-level triggers. An append-only guard written FOR EACH ROW
-- would have watched the entire ledger be emptied in one statement without
-- raising a thing. That hole is the reason the next three paragraphs exist.
--
-- The revoke is the fence. The triggers are the fence that survives someone
-- granting the permissions back — a future migration written by somebody
-- who does not know why they were taken away. One trigger per row for
-- UPDATE and DELETE, one per statement for TRUNCATE, because TRUNCATE has
-- no rows to be each of.

revoke update, delete, truncate on public.credit_ledger
  from anon, authenticated, service_role;

-- Nothing holding a browser key writes to this table. RLS already stops
-- them, but RLS is a policy decision and a grant is a permission; a future
-- SELECT policy added so filmmakers can read their own history should not
-- quietly hand them a way to write their own too.
revoke insert on public.credit_ledger from anon, authenticated;

-- Granted explicitly rather than inherited. The backend's ability to write
-- the ledger should be visible in this file and not depend on a project
-- default that nobody here controls — if those defaults ever change, the
-- ledger would stop recording and save.js would swallow the error, which
-- is the exact silent failure this table was built to end.
grant insert, select on public.credit_ledger to service_role;

create or replace function public.credit_ledger_is_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception
    'credit_ledger is append-only: % refused. Correct a mistake by inserting '
    'an adjustment row with a reason, never by changing or removing history.',
    tg_op;
end;
$$;

create trigger credit_ledger_no_edits
  before update or delete on public.credit_ledger
  for each row execute function public.credit_ledger_is_append_only();

create trigger credit_ledger_no_truncate
  before truncate on public.credit_ledger
  for each statement execute function public.credit_ledger_is_append_only();

-- ── Every account that arrives after today gets its own opening row ──
--
-- The rows above cover everyone who exists at migration time. Without this
-- trigger the ledger would be complete on the day it was created and
-- incomplete the next morning: a filmmaker who signs up tomorrow would
-- appear in it for the first time at their first charge, with a
-- balance_before of 3 and nothing anywhere saying where the 3 came from.
--
-- A trigger rather than application code, because signup already runs
-- through handle_new_user_signup() and a second place to remember is a
-- second place to forget. This fires on public.users, not auth.users, so
-- it sees the row that actually carries the credits.
--
-- SECURITY DEFINER because INSERT on the ledger is granted to service_role
-- alone, and signup does not necessarily run as that role.
create or replace function public.credit_ledger_open_for_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.credit_ledger
    (user_id, action, delta, balance_before, balance_after, reason)
  values
    (new.id, 'opening_balance', coalesce(new.credits_remaining, 0),
     null, coalesce(new.credits_remaining, 0),
     'Credits granted at signup.');
  return new;
end;
$$;

create trigger credit_ledger_opening_row
  after insert on public.users
  for each row execute function public.credit_ledger_open_for_new_user();

-- ── Row level security ──
-- Enabled with no policies: nothing reaches this table except the server
-- key, which is the only thing that should write to it. When filmmakers
-- are eventually shown their own credit history, that is one SELECT policy
-- on user_id = auth.uid(), added deliberately and reviewed on its own.
alter table public.credit_ledger enable row level security;

commit;
