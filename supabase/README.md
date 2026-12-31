# The database, written down

Until 30 December 2026 the shape of Slate's database existed in exactly one
place: Supabase's own migration history. Nothing in this repository said what
a breakdown row looks like, which columns carry a run stamp, or which tables a
filmmaker can read her own rows from.

Two things follow from that. If the project were lost there was no second copy
to rebuild from. And a schema change could not be reviewed in a pull request
next to the code that depends on it — the two halves of a change lived in
different places and only one of them had a history anyone could read.

## What is here

    migrations/00000000000000_baseline.sql     the shape as of 30 Dec 2026
    migrations/20261226000000_credit_ledger.sql
    migrations/20261230164500_drop_unused_subscription_columns.sql
    verify-baseline.sh                         proves the baseline rebuilds

The credit ledger was written on 26 December in a `migrations/` folder at the
repository root, and this folder was created on 30 December without noticing
it. Two places to look is how a schema gets lost, which is the thing this
folder exists to prevent, so they are now one. That file's header also still
read "NOT YET RUN" four days after it ran — by then the ledger held 82
entries across 80 accounts — because a migration in a folder nothing reads
has no moment at which anyone is obliged to look at it again.

The baseline is generated **from** the live database, not written by hand, and
it carries structure only: no rows, no keys, no customer data. Table and column
names are already visible in the code that queries them, so nothing here is
newly exposed by the repository being public.

Row-level security is enabled on all eleven tables and the seventeen policies
are included. Those are the part most worth reading: they are what stands
between one filmmaker's screenplay and another's.

## Verifying it

    ./supabase/verify-baseline.sh

It applies the baseline to an empty Postgres and compares what gets built
against what the file claims — eleven tables, 103 columns, seventeen policies,
RLS on every table, twenty-eight constraints. It needs a local Postgres (16 was
used) and `RUNAS` set to a non-root user, because `initdb` refuses to run as
root. Nothing it does touches the live project; it is a scratch cluster in a
temp directory, removed at the end.

**The first run found a real fault.** `events.id` is sequence-backed, and the
generator had copied `default nextval('events_id_seq')` verbatim — naming a
sequence that does not exist in a fresh database. The file looked correct and
would have failed the one time it was ever needed. A schema file nobody has run
is a wish, not a backup.

Supabase supplies the `auth` schema; a bare Postgres does not. The verify
script stands one in so the policies can parse and bind. That stub is
deliberately not part of the migration.

## Before dropping a column, ask the database

A grep of this repository cannot see a trigger. On 30 December two unused
columns were dropped from `users` after checking the code, the views, the
policies and the indexes — and the signup trigger named both of them. Signups
failed for fourteen hours, and a filmmaker trying to create an account tried
eight times and gave up.

The check takes one query. Run it before any `drop column`, and read the
result rather than the repository:

```sql
select n.nspname, p.proname, pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public','auth')
  and pg_get_functiondef(p.oid) ilike '%<the_column_name>%';
```

Then the same for triggers, which is how a function gets run without anything
calling it by name:

```sql
select t.tgname, c.relname, p.proname
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_proc p on p.oid = t.tgfoid
where not t.tgisinternal;
```

## Adding a change

1. Write the migration as `supabase/migrations/<UTC timestamp>_<name>.sql`,
   in the same pull request as the code that needs it.
2. Say in the file *why*, and record any state that is about to be destroyed.
   A dropped column does not come back, and the row counts before a drop are
   the only evidence of what was there.
3. Apply it to the live project.
4. Regenerate the baseline and update the expected numbers in
   `verify-baseline.sh`. Change those numbers deliberately — widening them to
   make a run go green is how a missing RLS policy gets shipped.

## What this is not

It is not a full Supabase export. Auth users, storage, edge functions, the
project's settings and its secrets are not here and should not be — the keys
live in Netlify's environment and nowhere else, and this repository is public.

It is also not a backup of the data. It rebuilds an empty database of the right
shape. Supabase's own backups are the data.
