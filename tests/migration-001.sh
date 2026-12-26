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

# ── Supabase, as closely as it matters ──
#
# The first version of this setup just created three bare roles, and that
# made the permission assertions meaningless: with no grants to begin with,
# the migration's REVOKE was a no-op and everything "passed" because
# nothing was ever allowed in the first place.
#
# Supabase grants ALL on every new table in public to anon, authenticated
# and service_role — verified against this project's own breakdowns table —
# and service_role carries BYPASSRLS. Both are reproduced here, because the
# whole question the Senior PM asked is what the backend can still do after
# the revokes, and that cannot be answered against a database that never
# granted anything.
$PSQL >/dev/null 2>&1 <<'SQL'
create schema if not exists auth;
create role anon login; create role authenticated login;
create role service_role login bypassrls;
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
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
echo "Who may write, and who may not"
# The Senior PM's question, and the reason the grant is explicit in the
# migration rather than inherited: if Supabase's project defaults ever
# change, the backend would lose INSERT, save.js would swallow the error,
# and the ledger would silently stop recording — the exact failure this
# table exists to end.
accepted "the backend can write a ledger row" \
  "set role service_role;
   insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason)
   values ('33333333-3333-3333-3333-333333333333','purchase',5,0,5,'as service_role');
   reset role"

refused "  ...but cannot edit one afterwards" \
  "set role service_role;
   update credit_ledger set reason='changed' where action='purchase'" "append-only"

refused "a browser key cannot write to the ledger at all" \
  "set role authenticated;
   insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason)
   values ('44444444-4444-4444-4444-444444444444','purchase',99,0,99,'should be refused')" \
  "permission denied"

refused "  ...and neither can an anonymous one" \
  "set role anon;
   insert into credit_ledger (user_id,action,delta,balance_before,balance_after,reason)
   values ('55555555-5555-5555-5555-555555555555','admin_grant',99,0,99,'should be refused')" \
  "permission denied"

# TRUNCATE does not fire row-level triggers. An append-only guard written
# FOR EACH ROW watches the whole table be emptied in one statement and
# raises nothing. This is the assertion that found that hole.
refused "the ledger cannot be truncated" \
  "truncate credit_ledger" "append-only"

refused "  ...not even by the backend" \
  "set role service_role; truncate credit_ledger" "denied\|append-only"

echo ""
echo "A filmmaker who signs up tomorrow has a starting point too"
before=$($PSQL -tAc "select count(*) from credit_ledger where action='opening_balance'")
$PSQL -c "insert into public.users (email, credits_remaining) values ('new@example.test', 3)" >/dev/null 2>&1
after=$($PSQL -tAc "select count(*) from credit_ledger where action='opening_balance'")
[ "$after" = "$((before+1))" ] && ok "signing up writes exactly one opening row" \
  || bad "signup opening row" "went from $before to $after"

n=$($PSQL -tAc "select balance_after from credit_ledger l join users u on u.id=l.user_id
                where u.email='new@example.test' and l.action='opening_balance'")
[ "$n" = "3" ] && ok "  ...holding the credits they were given" || bad "signup balance" "got '$n'"

n=$($PSQL -tAc "select reason from credit_ledger l join users u on u.id=l.user_id
                where u.email='new@example.test'")
echo "$n" | grep -qi "signup" && ok "  ...and saying where they came from" || bad "signup reason" "got '$n'"

# The bulk insert runs before the trigger is created, so the existing four
# must not have been given a second opening row by it.
n=$($PSQL -tAc "select count(*) from credit_ledger l join users u on u.id=l.user_id
                where u.email='a@example.test' and l.action='opening_balance'")
[ "$n" = "1" ] && ok "  ...and nobody already in the ledger got a second one" \
  || bad "duplicate opening rows" "$n for an existing user"

echo ""
echo "Nothing reads it yet, and nothing has to"
n=$($PSQL -tAc "select relrowsecurity from pg_class where relname='credit_ledger'")
[ "$n" = "t" ] && ok "row level security is on" || bad "row level security" "got '$n'"
n=$($PSQL -tAc "select count(*) from pg_policies where tablename='credit_ledger'")
[ "$n" = "0" ] && ok "  ...with no policies, so only the server key reaches it" \
  || bad "policies exist" "$n found"

echo ""
echo "The rollback in the header works, and in that order"
# An untested rollback is one that fails at the moment it is needed. The
# order matters more than it looks: one of the three triggers lives on
# public.users and writes INTO credit_ledger, so dropping the table first
# leaves signup inserting into something that is gone.
#
# First prove the wrong order really does break signup, so the warning in
# the migration header is a fact rather than a worry.
$PSQL -c "drop table credit_ledger cascade" >/dev/null 2>&1
out=$($PSQL -c "insert into public.users (email, credits_remaining) values ('wrong-order@example.test', 3)" 2>&1)
echo "$out" | grep -qi "error" \
  && ok "dropping the table first DOES break signup, as the header warns" \
  || bad "the warning in the header" "signup still worked; the note is wrong and should be removed"

# Now the documented order, from a clean application.
$PSQL -c "drop trigger if exists credit_ledger_opening_row on public.users;
          drop function if exists public.credit_ledger_open_for_new_user();
          drop function if exists public.credit_ledger_is_append_only() cascade;
          delete from public.users where email like '%example.test'" >/dev/null 2>&1
$PSQL -q -v ON_ERROR_STOP=1 -f migrations/001_credit_ledger.sql >/dev/null 2>&1
accepted "re-applying from clean works" "select 1 from credit_ledger limit 1"

out=$($PSQL -c "drop trigger if exists credit_ledger_opening_row on public.users;
                drop function if exists public.credit_ledger_open_for_new_user();
                drop table if exists public.credit_ledger;
                drop function if exists public.credit_ledger_is_append_only();" 2>&1)
echo "$out" | grep -qi "error" && bad "the documented rollback runs" "$out" \
  || ok "the documented rollback runs clean"

accepted "  ...and signup still works afterwards" \
  "insert into public.users (email, credits_remaining) values ('after-rollback@example.test', 3)"

n=$($PSQL -tAc "select count(*) from pg_class where relname='credit_ledger'")
[ "$n" = "0" ] && ok "  ...with nothing left behind" || bad "leftovers" "$n relations remain"

$PGBIN/pg_ctl -D $PGDATA stop >/dev/null 2>&1
rm -rf $PGDATA
echo ""
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ] || exit 1
