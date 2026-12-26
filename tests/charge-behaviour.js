// Does save.js actually charge once, and only in the right cases?
//
// The probe asserts the SHAPE of the code. This runs it. slate-core and the
// Supabase client are stubbed, so what is under test is save.js's own
// orchestration: claim, then charge, then report — and the three cases where
// it must not charge at all.
//
//   node tests/charge-behaviour.js
const Module = require('module');
const path = require('path');

// save.js refuses to do anything without this, and reads it at module load.
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-key-not-real';
const ROOT = path.resolve(__dirname, '..');
const SAVE_PATH = path.join(ROOT, 'netlify', 'functions', 'save.js');
const CORE_PATH = path.join(ROOT, 'netlify', 'functions', 'lib', 'slate-core.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// ── A Supabase stub that remembers what was asked of it ──
function makeDb(state) {
  function q(table) {
    const op = { table, filters: {}, kind: null, payload: null };
    const self = {
      select(cols) { op.cols = cols; return self; },
      eq(col, val) { op.filters[col] = val; return self; },
      is(col, val) { op.isNull = col; return self; },
      single() { return Promise.resolve(run()); },
      update(p) { op.kind = 'update'; op.payload = p; return self; },
      upsert(p) { op.kind = 'upsert'; op.payload = p; return self; },
      // The ledger. Until this existed the stub had no insert at all, so
      // save.js's ledger write threw "insert is not a function" and its
      // own try/catch swallowed it — every charge test passed while the
      // ledger did nothing. A stub that is missing a method does not fail
      // loudly; it fails as a feature that silently never runs.
      insert(p) { op.kind = 'insert'; op.payload = p; return self; },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); }
    };
    function run() {
      state.ops.push(op);
      if (op.table === 'productions' && !op.kind) {
        return { data: { production_id: 'p1', user_id: 'u1' } };
      }
      if (op.table === 'breakdowns' && op.kind === 'upsert') {
        return state.saveFails ? { error: { message: 'write failed' } } : { error: null };
      }
      if (op.table === 'credit_ledger' && op.kind === 'insert') {
        return state.ledgerFails
          ? Promise.reject(new Error('duplicate key value violates unique constraint'))
          : { error: null };
      }
      if (op.table === 'productions' && op.kind === 'update' && op.isNull === 'charged_at') {
        // The claim. Only the first one wins.
        if (state.chargedAt) return { data: [] };
        state.chargedAt = op.payload.charged_at;
        return { data: [{ production_id: 'p1' }] };
      }
      return { data: null, error: null };
    }
    return self;
  }
  return { from: q };
}

function loadSave(opts) {
  const state = { ops: [], charges: 0, chargedAt: opts.alreadyCharged || null,
                  saveFails: !!opts.saveFails,
                  ledgerFails: !!opts.ledgerFails };

  // Stub slate-core in the module cache before save.js requires it.
  const core = {
    exports: {
      slateAuthenticate: async () => ({
        ok: true, user: { id: 'u1', credits_remaining: 3, role: 'free' },
        authId: 'u1', email: opts.email || 'film@maker.test'
      }),
      slateCanonLanguage: (v) => v || null,
      isAdmin: (e) => e === 'missolowoai@gmail.com',
      slateChargeCredit: async () => {
        state.charges++;
        return opts.chargeFails
          ? { ok: false, reason: 'insufficient', balance: 0 }
          : { ok: true, balance: 2 };
      }
    },
    loaded: true, id: CORE_PATH, filename: CORE_PATH, paths: []
  };
  require.cache[CORE_PATH] = core;

  const sb = { exports: { createClient: () => makeDb(state) },
               loaded: true, id: 'sb', filename: 'sb', paths: [] };
  const realResolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) {
    if (req === '@supabase/supabase-js') return 'sb';
    return realResolve.call(this, req, ...rest);
  };
  require.cache['sb'] = sb;

  delete require.cache[SAVE_PATH];
  const mod = require(SAVE_PATH);
  Module._resolveFilename = realResolve;
  return { handler: mod.handler, state };
}

async function call(opts, kind, payload) {
  const { handler, state } = loadSave(opts);
  const res = await handler({
    httpMethod: 'POST',
    headers: { authorization: 'Bearer token' },
    body: JSON.stringify({ kind, production_id: 'p1', payload })
  });
  return { res, body: JSON.parse(res.body || '{}'), state };
}

const BREAKDOWN = { title: 'TEST', scenes: [{ scene_number: '1' }] };
const SCHEDULE  = { schedule: [{ day: 1, scenes: [] }] };
const CALLSHEET = { shoot_day: 1, call_sheet: { day: 1 } };

(async () => {
  console.log('\nA breakdown save charges exactly one credit');
  {
    const { body, state } = await call({}, 'breakdown', BREAKDOWN);
    ok('the save succeeded', body.saved === true, JSON.stringify(body));
    ok('exactly one credit taken', state.charges === 1, state.charges + ' charges');
    ok('the new balance is reported back', body.credits_remaining === 2,
       JSON.stringify(body));
    ok('the claim was written before the charge',
       !!state.chargedAt, 'charged_at never set');
  }

  console.log('\nRe-saving the same production does NOT charge again');
  {
    const { body, state } = await call({ alreadyCharged: '2026-12-21T00:00:00Z' },
                                       'breakdown', BREAKDOWN);
    ok('the save still succeeds', body.saved === true);
    ok('no second credit taken', state.charges === 0, state.charges + ' charges');
    ok('the balance is still reported', body.credits_remaining === 3,
       JSON.stringify(body));
  }

  console.log('\nA failed write charges nothing — the December fault');
  {
    const { body, state } = await call({ saveFails: true }, 'breakdown', BREAKDOWN);
    ok('the save reports failure', body.saved === false, JSON.stringify(body));
    ok('NO credit was taken', state.charges === 0, state.charges + ' charges');
    ok('and no claim was staked', !state.chargedAt,
       'a claim without a stored breakdown is the bug being fixed');
  }

  console.log('\nA schedule or call sheet save never charges');
  {
    const s = await call({}, 'schedule', SCHEDULE);
    ok('schedule saved', s.body.saved === true, JSON.stringify(s.body));
    ok('  ...and charged nothing', s.state.charges === 0, s.state.charges + ' charges');
    ok('  ...and reports no balance', s.body.credits_remaining === undefined,
       'one credit buys the whole chain');

    const c = await call({}, 'callsheet', CALLSHEET);
    ok('call sheet saved', c.body.saved === true, JSON.stringify(c.body));
    ok('  ...and charged nothing', c.state.charges === 0, c.state.charges + ' charges');
  }

  console.log('\nAdmins are never charged');
  {
    const { body, state } = await call({ email: 'missolowoai@gmail.com' },
                                       'breakdown', BREAKDOWN);
    ok('the save succeeded', body.saved === true);
    ok('no credit taken', state.charges === 0, state.charges + ' charges');
  }

  console.log('\nA charge that cannot complete still keeps the breakdown');
  {
    const { body, state } = await call({ chargeFails: true }, 'breakdown', BREAKDOWN);
    ok('the breakdown is still stored', body.saved === true, JSON.stringify(body));
    ok('the charge was attempted', state.charges === 1);
    ok('and the claim is NOT released', !!state.chargedAt,
       'releasing it would let a re-save charge for a breakdown already stored');
  }

  // ── The ledger ──
  //
  // A credit balance is one number that gets overwritten, so the only
  // evidence a credit was taken is that the number got smaller. These
  // assertions are about the row that finally says when, for what, and
  // from what to what.
  {
    console.log('\nA charge writes a ledger row');
    const { body, state } = await call({}, 'breakdown', BREAKDOWN);
    const rows = state.ops.filter(o => o.table === 'credit_ledger' && o.kind === 'insert');

    ok('exactly one row for one charge', rows.length === 1, rows.length + ' rows');
    const r = rows[0] ? rows[0].payload : {};

    ok('  ...named as a breakdown charge', r.action === 'breakdown_charge', r.action);
    ok('  ...against the production that was charged', r.production_id === 'p1', r.production_id);
    ok('  ...against the filmmaker', r.user_id === 'u1', r.user_id);

    // The arithmetic the table's CHECK constraint enforces. If these two
    // disagree the insert is refused in production and the charge goes
    // unrecorded, so it is worth proving here rather than discovering
    // there.
    ok('  ...recording what the balance was', r.balance_before === 3, String(r.balance_before));
    ok('  ...and what it became', r.balance_after === 2, String(r.balance_after));
    ok('  ...with arithmetic the table will accept',
       r.balance_after === r.balance_before + r.delta,
       r.balance_before + ' + ' + r.delta + ' != ' + r.balance_after);

    ok('  ...and a reason a person can read', typeof r.reason === 'string' && r.reason.length > 4, r.reason);
    ok('the credit was still taken', state.charges === 1, state.charges + ' charges');
    ok('and the breakdown was still saved', body.saved === true);
  }

  {
    console.log('\nA ledger that will not write does not cost the filmmaker their document');
    // The duplicate-key case is the real one: the unique index on
    // production_id is what stops a retried save recording the same charge
    // twice, and it doing its job arrives here as a rejected insert.
    const { body, state } = await call({ ledgerFails: true }, 'breakdown', BREAKDOWN);
    ok('the breakdown is still stored', body.saved === true, JSON.stringify(body));
    ok('the credit was still taken', state.charges === 1, state.charges + ' charges');
    ok('and the balance is still reported', body.credits_remaining === 2,
       'got ' + body.credits_remaining);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
