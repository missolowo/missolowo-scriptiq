#!/usr/bin/env bash
# Verifies migrations/001_credit_ledger.sql against a real Postgres.
#
#   bash tests/migration-001.sh
#
# Not in tests/run.js, because it needs a database and the rest of the suite
# deliberately needs nothing. Run it before asking anyone to approve the
# migration, and again if the file is ever edited.
#
# It runs against a throwaway cluster on port 55432. It cannot reach the
# production database and is not configured to: no host, no key, no URL.
#
# WHAT IT IS ACTUALLY CHECKING
#
# That the migration applies is the easy half. The half that matters is
# whether the guarantees hold under the things that will really happen —
# a save.js retry, a typo'd action, arithmetic that does not add up, and
# somebody with database access deciding a row looks wrong and fixing it.
set -uo pipefail
cd "$(dirname "$0")/.."

PGBIN=/usr/lib/postgresql/16/bin
PGDATA=/tmp/pgtest-001
PORT=55432
PSQL="psql -h /tmp -p $PORT -U postgres -X -q -v ON_ERROR_STOP=0"

pass=0; fail=0
ok()   { pass=$((pass+1)); echo "  ok   $1"; }
bad()  { fail=$((fail+1)); echo "  FAIL $1"; [ -n "${2:-}" ] && echo "         $2"; }
# Expect the statement to be REFUSED, and by the named constraint or trigger.
refused() {
  local label="$1" sql="$2" want="$3"
  local out; out=$($PSQL -c "$sql" 2>&1)
  if echo "$out" | grep -q "$want"; then ok "$label"
  else bad "$label" "expected refusal mentioning '$want', got: $(echo "$out" | head -2 | tr '\n' ' ')"; fi
}
accepted() {
  local label="$1" sql="$2"
  local out; out=$($PSQL -c "$sql" 2>&1)
  if echo "$out" | grep -qi "error"; then bad "$label" "$(echo "$out" | head -2 | tr '\n' ' ')"
  else ok "$label"; fi
}

echo "Starting a throwaway Postgres on $PORT"
# Clear anything still holding the port — a previous run that was
# interrupted, or an ad-hoc cluster from a debugging session. Without this
# the script fails with "address already in use", which reads like a fault
# in the migration and is not one.
$PGBIN/pg_ctl -D $PGDATA stop >/dev/null 2>&1
pkill -f "postgres.*-p $PORT" >/dev/null 2>&1
sleep 1
rm -rf $PGDATA /tmp/pg-001.log
mkdir -p $PGDATA && chown postgres:postgres $PGDATA
touch /tmp/pg-001.log && chown postgres:postgres /tmp/pg-001.log
su postgres -c "$PGBIN/initdb -D $PGDATA -U postgres --auth=trust" >/dev/null 2>&1
su postgres -c "$PGBIN/pg_ctl -D $PGDATA -o '-p $PORT -k /tmp' -l /tmp/pg-001.log start" >/dev/null 2>&1
sleep 3
$PSQL -tc "select 1" >/dev/null 2>&1 || { echo "could not start Postgres; see /tmp/pg-001.log"; exit 1; }

# The parts of Supabase the migration touches, and nothing else.
$PSQL >/dev/null 2>&1 <<'SQL'
create schema if not exists auth;
create role anon; create role authenticated; create role service_role;
create table public.users (
  id uuid primary key default gen_random_uuid(),
  email text, credits_remaining integer);
insert into public.users (email, credits_remaining) values
  ('a@example.test', 3), ('b@example.test', 0), ('c@example.test', 17),
  ('d@example.test', null);
SQL

echo ""
echo "Applying migrations/001_credit_ledger.sql"
out=$($PSQL -v ON_ERROR_STOP=1 -f migrations/001_credit_ledger.sql 2>&1)
if echo "$out" | grep -qi "error"; then
  bad "the migration applies" "$(echo "$out" | head -3 | tr '\n' ' ')"
  echo ""; echo "$pass passed, $fail failed"; exit 1
fi
ok "the migration applies"

echo ""
echo "Opening balances"
n=$($PSQL -tAc "select count(*) from credit_ledger where action='opening_balance'")
[ "$n" = "4" ] && ok "one row per user (4)" || bad "one row per user" "got $n"

n=$($PSQL -tAc "select count(*) from credit_ledger where action='opening_balance' and balance_before is not null")
[ "$n" = "0" ] && ok "  ...with no invented 'before' figure" \
  || bad "  ...with no invented 'before' figure" "$n rows claim to know what came first"

# A user with no credits row must open at 0, not vanish from the ledger and
# not open at null. Null credits_remaining is real: some rows predate the
# column's default.
n=$($PSQL -tAc "select balance_after from credit_ledger l join users u on u.id=l.user_id where u.email='d@example.test'")
[ "$n" = "0" ] && ok "  ...and a null balance opens at zero, not null" || bad "null balance" "got '$n'"

n=$($PSQL -tAc "select balance_after from credit_ledger l join users u on u.id=l.user_id where u.email='c@example.test'")
[ "$n" = "17" ] && ok "  ...and a real balance is carried exactly" || bad "balance carried" "got $n"

echo ""
echo "What the table refuses"
refused "arithmetic that does not add up" \
  "insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason)
   values (gen_random_uuid(),'breakdown_charge',-1,5,9,'wrong')" \
  "credit_ledger_arithmetic"

refused "an action nobody defined ('charge', not 'breakdown_charge')" \
  "insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason)
   values (gen_random_uuid(),'charge',-1,5,4,'typo')" \
  "credit_ledger_known_action"

accepted "a real charge is written" \
  "insert into credit_ledger (user_id,production_id,action,delta,balance_before,balance_after,reason)
   values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222',
           'breakdown_charge',-1,3,2,'Scene breakdown stored')"

# The one that keeps the ledger honest. save.js is idempotent per production,
# so a retried save charges once — but without this index it would still
# WRITE twice, and the ledger would be wrong on its first day.
refused "the same production cannot be charged twice" \
  "insert into credit_ledger (user_id,production_id,action,delta,balance_before,balance_after,reason)
   values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222',
           'breakdown_charge',-1,2,1,'a retried save')" \
  "credit_ledger_one_charge_per_production"

accepted "but a filmmaker may buy credits as often as they like" \
  "insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason) values
     ('11111111-1111-1111-1111-111111111111','purchase',5,2,7,'Paystack A'),
     ('11111111-1111-1111-1111-111111111111','purchase',5,7,12,'Paystack B')"

echo ""
echo "History cannot be rewritten, including by us"
refused "an UPDATE is refused" \
  "update credit_ledger set delta = 0 where action='breakdown_charge'" "append-only"
refused "a DELETE is refused" \
  "delete from credit_ledger where action='breakdown_charge'" "append-only"
refused "  ...and so is emptying the table" \
  "delete from credit_ledger" "append-only"

accepted "a correction is a new row, and that still works" \
  "insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason)
   values ('11111111-1111-1111-1111-111111111111','adjustment',1,12,13,
           'Charged for a run that failed; credit returned')"

# The trigger must survive a well-meaning re-grant. This is the scenario it
# exists for: a future migration hands the permissions back without knowing
# why they were taken away.
$PSQL -c "grant update, delete on credit_ledger to service_role" >/dev/null 2>&1
refused "  ...even after the permissions are granted back" \
  "update credit_ledger set reason='edited' where action='purchase'" "append-only"

echo ""
echo "Nothing reads it yet, and nothing has to"
n=$($PSQL -tAc "select relrowsecurity from pg_class where relname='credit_ledger'")
[ "$n" = "t" ] && ok "row level security is on" || bad "row level security" "got '$n'"
n=$($PSQL -tAc "select count(*) from pg_policies where tablename='credit_ledger'")
[ "$n" = "0" ] && ok "  ...with no policies, so only the server key reaches it" \
  || bad "policies exist" "$n found"

$PGBIN/pg_ctl -D $PGDATA stop >/dev/null 2>&1
rm -rf $PGDATA
echo ""
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ] || exit 1
