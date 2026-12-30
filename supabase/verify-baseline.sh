#!/usr/bin/env bash
# Does the baseline actually rebuild the database?
#
# Not "does it look right" — it is applied to an empty Postgres and the
# result is compared against what the file claims. The first run of this
# found a real fault: events.id is sequence-backed, and the generator had
# copied `default nextval('events_id_seq')` verbatim, which names a sequence
# that does not exist in a fresh database. A schema file nobody has ever run
# is a wish, not a backup.
#
#   ./supabase/verify-baseline.sh
#
# Needs a local Postgres (16 was used) and a non-root user to run it as,
# because initdb refuses to run as root. Nothing here touches the live
# project: it is all a scratch cluster in a temp directory, removed at the
# end.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BASELINE="$HERE/migrations/00000000000000_baseline.sql"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
RUNAS="${RUNAS:-$(id -un)}"
DIR="$(mktemp -d /tmp/slate-schema-XXXXXX)"
PORT="${PORT:-55432}"

cleanup() {
  su "$RUNAS" -c "$PGBIN/pg_ctl -D $DIR/data stop -m immediate" >/dev/null 2>&1 || true
  rm -rf "$DIR"
}
trap cleanup EXIT

[ -f "$BASELINE" ] || { echo "no baseline at $BASELINE"; exit 1; }

chown -R "$RUNAS" "$DIR" 2>/dev/null || true
su "$RUNAS" -c "$PGBIN/initdb -D $DIR/data -U slate -A trust" >/dev/null
su "$RUNAS" -c "$PGBIN/pg_ctl -D $DIR/data -o '-p $PORT -k $DIR' -l $DIR/log start" >/dev/null
sleep 2

# Supabase supplies the auth schema; a bare Postgres does not. Standing one
# in is enough for the policies to parse, bind and be created, which is what
# is being checked. It is deliberately NOT part of the migration.
cat > "$DIR/stub-auth.sql" <<'SQL'
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select 'anon'::text $$;
create or replace function auth.email() returns text language sql stable as $$ select null::text $$;
SQL

cp "$BASELINE" "$DIR/baseline.sql"
chown -R "$RUNAS" "$DIR" 2>/dev/null || true

su "$RUNAS" -c "psql -h $DIR -p $PORT -U slate -d postgres -c 'create database slate_rebuild'" >/dev/null
su "$RUNAS" -c "psql -h $DIR -p $PORT -U slate -d slate_rebuild -v ON_ERROR_STOP=1 -q \
  -f $DIR/stub-auth.sql -f $DIR/baseline.sql"

read -r TABLES COLUMNS POLICIES RLS CONSTRAINTS <<<"$(su "$RUNAS" -c "psql -h $DIR -p $PORT -U slate -d slate_rebuild -tA -F' ' -c \"
  select (select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'),
         (select count(*) from information_schema.columns where table_schema='public'),
         (select count(*) from pg_policy),
         (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relkind='r' and c.relrowsecurity),
         (select count(*) from pg_constraint where connamespace='public'::regnamespace)\"")"

echo "  rebuilt: $TABLES tables, $COLUMNS columns, $POLICIES policies,"
echo "           $RLS tables with row-level security, $CONSTRAINTS constraints"

# The shape as of 30 December 2026. If the live schema moves, regenerate the
# baseline and change these — do not quietly widen them.
FAIL=0
check() { [ "$2" = "$3" ] || { echo "  MISMATCH $1: expected $3, built $2"; FAIL=1; }; }
check tables      "$TABLES"      11
check columns     "$COLUMNS"     103
check policies    "$POLICIES"    17
check rls         "$RLS"         11
check constraints "$CONSTRAINTS" 28

[ "$RLS" = "$TABLES" ] || { echo "  A table without row-level security is a table any signed-in account can read."; FAIL=1; }

if [ "$FAIL" = 0 ]; then echo "  baseline rebuilds the database"; else echo "  baseline does NOT match"; exit 1; fi
