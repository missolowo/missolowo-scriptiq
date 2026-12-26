-- ════════════════════════════════════════════════════════════════════════
-- 001 — credit_ledger
--
-- NOT YET RUN. This file is for review by the Senior PM and the Founder.
-- Nothing executes against the production database until the Founder has
-- read this exact SQL and approved it in writing. That is her standing
-- rule and it is the reason this is a file rather than a tool call.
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
-- This migration only ADDS. It creates one table, two indexes, one
-- trigger, and inserts one row per existing user. It alters no existing
-- table, drops nothing, and no code path reads from it on the day it
-- runs — save.js only writes. The product behaves identically with this
-- table present and ignored, which is the point: let it record faithfully
-- for a few weeks before anything depends on it.
--
-- TO UNDO, before anything depends on it:
--   drop table public.credit_ledger;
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

-- ── Immutability, enforced twice ──
--
-- The revoke is the fence. The trigger is the fence that survives someone
-- helpfully re-granting the first one — including a future migration
-- written by somebody who does not know why the fence is there.
--
-- Note that INSERT is untouched. The ledger is append-only, not read-only.
revoke update, delete on public.credit_ledger from anon, authenticated, service_role;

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

-- ── Row level security ──
-- Enabled with no policies: nothing reaches this table except the server
-- key, which is the only thing that should write to it. When filmmakers
-- are eventually shown their own credit history, that is one SELECT policy
-- on user_id = auth.uid(), added deliberately and reviewed on its own.
alter table public.credit_ledger enable row level security;

commit;
