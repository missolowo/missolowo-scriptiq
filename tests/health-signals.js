// The things that should always be zero, run rather than inspected.
//
//   node tests/health-signals.js
//
// WHY THIS FILE EXISTS
//
// On 23 December 2026 four faults were found in one morning, and every one
// of them was found by querying the database by hand on a day somebody
// happened to look:
//
//   - 13 of 61 paid runs stored no breakdown. Six in December alone.
//   - Story Day returned 401 on 31 consecutive runs across four weeks. It
//     had never once worked in production.
//   - MailerLite had blocked the account; the code kept calling it, every
//     failure path returned 200, and no welcome email went out.
//   - support@missolowo.com had never been routed, while the product
//     printed it as the address to write to when a run failed.
//
// Nothing raised any of them. The completion_rate already in ops-metrics
// would have moved on the first, but a rate sliding from 95 to 88 reads as
// noise until you already suspect something.
//
// So these two signals are not trends. They are counts of things that
// should be zero, and a number in either is a filmmaker who paid for
// nothing or a feature that is not running.
//
// The database is stubbed here so the logic can be driven into the shapes
// that actually matter — a run charged at 23:59 and saved at 00:01, a
// breakdown that outlives its window, a read that fails. Verified against
// the live database on the day it was written: all_time 13, month 6,
// matching what the morning's investigation found by hand.
const Module = require('module');
const path = require('path');

process.env.OPS_METRICS_KEY = 'test-key-not-real';
process.env.SUPABASE_SECRET_KEY = 'test-key-not-real';

const ROOT = path.resolve(__dirname, '..');
const OPS = path.join(ROOT, 'netlify', 'functions', 'ops-metrics.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// ── A Supabase stub shaped like the one PostgREST returns ──
function makeClient(tables, opts) {
  opts = opts || {};
  return {
    from(table) {
      const state = { table, filters: [], limit: null };
      const self = {
        select() { return self; },
        limit(n) { state.limit = n; return self; },
        not(col, op, val) { state.filters.push({ kind: 'not', col, op, val }); return self; },
        gte(col, val) { state.filters.push({ kind: 'gte', col, val }); return self; },
        then(resolve) {
          if (opts.failOn && opts.failOn.indexOf(table) >= 0) {
            return resolve({ data: null, error: { message: 'boom' } });
          }
          let rows = (tables[table] || []).slice();
          state.filters.forEach(f => {
            if (f.kind === 'not' && f.op === 'is' && f.val === null) {
              rows = rows.filter(r => r[f.col] !== null && r[f.col] !== undefined);
            }
            if (f.kind === 'gte') rows = rows.filter(r => String(r[f.col] || '') >= f.val);
          });
          if (state.limit) rows = rows.slice(0, state.limit);
          return resolve({ data: rows, error: null });
        }
      };
      return self;
    }
  };
}

function loadHandler(client) {
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) {
    if (req === '@supabase/supabase-js') return '@supabase/supabase-js';
    return resolve.call(this, req, ...rest);
  };
  require.cache['@supabase/supabase-js'] = {
    id: '@supabase/supabase-js', filename: '@supabase/supabase-js',
    loaded: true, exports: { createClient: () => client }
  };
  delete require.cache[OPS];
  const mod = require(OPS);
  Module._resolveFilename = resolve;
  return mod.handler;
}

const day = (n) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString();
};

async function signalsFor(tables, opts) {
  const res = await loadHandler(makeClient(tables, opts))({
    httpMethod: 'GET', headers: { 'x-ops-key': 'test-key-not-real' }
  });
  return JSON.parse(res.body).silent_failures;
}

(async () => {
  console.log('\nPaid for, nothing delivered');
  {
    const s = await signalsFor({
      users: [], productions: [
        // Charged and stored — fine.
        { production_id: 'p1', charged_at: day(1), created_at: day(1) },
        // Charged today, nothing stored. Someone is out of pocket now.
        { production_id: 'p2', charged_at: day(0), created_at: day(0) },
        // Charged three days ago, nothing stored.
        { production_id: 'p3', charged_at: day(3), created_at: day(3) },
        // Charged 60 days ago, nothing stored — outside every window but
        // still a filmmaker who paid for nothing.
        { production_id: 'p4', charged_at: day(60), created_at: day(60) },
        // Never charged and never stored: abandoned, not a fault.
        { production_id: 'p5', charged_at: null, created_at: day(2) }
      ],
      breakdowns: [{ production_id: 'p1', created_at: day(1), production_elements: {} }],
      schedules: [], call_sheets: [], feedback: [], payments: []
    });

    ok('today counts only today', s.paid_without_document.today === 1,
       JSON.stringify(s.paid_without_document));
    ok('  the week catches the one from three days ago',
       s.paid_without_document.week === 2, JSON.stringify(s.paid_without_document));
    ok('  all time keeps the old one, however old',
       s.paid_without_document.all_time === 3,
       'a filmmaker who paid for nothing in October is still owed something');
    ok('  a production that was never charged is not a fault',
       s.paid_without_document.all_time === 3,
       'abandoned uploads are not the same as money taken');
  }

  console.log('\nA run charged at 23:59 and saved at 00:01 is not a failure');
  {
    // The breakdown is OUTSIDE the window the charge falls in. Counting
    // only this window's breakdowns would report a fault every night.
    const s = await signalsFor({
      users: [], productions: [{ production_id: 'p9', charged_at: day(0), created_at: day(0) }],
      breakdowns: [{ production_id: 'p9', created_at: day(40), production_elements: {} }],
      schedules: [], call_sheets: [], feedback: [], payments: []
    });
    ok('it is not counted', s.paid_without_document.today === 0,
       JSON.stringify(s.paid_without_document)
       + ' — all breakdowns are read, not just the window\u2019s');
  }

  console.log('\nA pass that is not running');
  {
    const sr = (why) => ({ created_at: day(2), production_elements: { slate_reading:
      { story_days_skipped: why } } });
    const s = await signalsFor({
      users: [], productions: [],
      breakdowns: [sr(''), sr(''), sr('http_401'), sr('http_401'), sr('http_401'),
                   sr('script_states_its_own'),
                   // No slate_reading at all — an older run, not a failure.
                   { created_at: day(2), production_elements: {} }],
      schedules: [], call_sheets: [], feedback: [], payments: []
    });

    ok('runs that worked are counted', s.story_day.month_ran === 2,
       JSON.stringify(s.story_day));
    ok('  ...and runs that did not', s.story_day.month_skipped === 4,
       JSON.stringify(s.story_day));
    ok('  ...broken down by reason, because they are different problems',
       s.story_day.reasons.http_401 === 3
       && s.story_day.reasons.script_states_its_own === 1,
       JSON.stringify(s.story_day.reasons)
       + ' — "skipped" could be scripts stating their own days; http_401 is ours');
    ok('  a run with no slate_reading at all is neither',
       s.story_day.month_ran + s.story_day.month_skipped === 6,
       'an older breakdown predates the field and is not a failure');
  }

  console.log('\nIt is honest about its own limits');
  {
    const many = [];
    for (let i = 0; i < 500; i++) {
      many.push({ production_id: 'x' + i, charged_at: day(1), created_at: day(1) });
    }
    const s = await signalsFor({
      users: [], productions: many, breakdowns: [],
      schedules: [], call_sheets: [], feedback: [], payments: []
    });
    ok('hitting the cap is reported, not hidden', s.truncated === true,
       'a monitor that under-reports when overloaded is worse than none');

    const broken = await signalsFor({
      users: [], productions: [], breakdowns: [],
      schedules: [], call_sheets: [], feedback: [], payments: []
    }, { failOn: ['productions'] });
    ok('a failed read is null, never zero', broken.paid_without_document === null,
       JSON.stringify(broken.paid_without_document)
       + ' — zero would read as "all clear" when the truth is "we cannot see"');
    ok('  ...and does not take the other signal down with it',
       broken.story_day !== undefined, JSON.stringify(broken));
  }

  // ── Does the ledger still agree with the balance? ──
  //
  // The ledger is record-only to begin with, so the two CAN drift. The
  // Senior PM asked for this on 26 December, and it is the price of the
  // cautious choice: a second source of truth you do not check is just a
  // second thing to be wrong.
  console.log('\nThe ledger and the balance are compared, not assumed');
  {
    const base = { productions: [], breakdowns: [], schedules: [], call_sheets: [],
                   feedback: [], payments: [] };

    const agree = await signalsFor(Object.assign({}, base, {
      users: [{ id: 'u1', credits_remaining: 2 }, { id: 'u2', credits_remaining: 7 }],
      credit_ledger: [
        { user_id: 'u1', delta: 3 }, { user_id: 'u1', delta: -1 },
        { user_id: 'u2', delta: 7 }
      ]
    }));
    ok('two filmmakers checked', agree.ledger_drift.users_checked === 2,
       JSON.stringify(agree.ledger_drift));
    ok('  ...and nothing disagrees', agree.ledger_drift.disagreements === 0,
       JSON.stringify(agree.ledger_drift));

    const drifted = await signalsFor(Object.assign({}, base, {
      users: [{ id: 'u1', credits_remaining: 2 }, { id: 'u2', credits_remaining: 9 }],
      credit_ledger: [{ user_id: 'u1', delta: 2 }, { user_id: 'u2', delta: 7 }]
    }));
    ok('a balance the ledger cannot explain is caught',
       drifted.ledger_drift.disagreements === 1, JSON.stringify(drifted.ledger_drift));
    ok('  ...and is named, not just counted',
       drifted.ledger_drift.examples[0].user === 'u2'
       && drifted.ledger_drift.examples[0].ledger === 7
       && drifted.ledger_drift.examples[0].balance === 9,
       JSON.stringify(drifted.ledger_drift.examples));

    // Between the migration and a filmmaker's first movement there are
    // accounts with no ledger rows. That is the ledger not having reached
    // them yet, not a disagreement, and reporting it as one would make the
    // signal useless on the day it launched.
    const notyet = await signalsFor(Object.assign({}, base, {
      users: [{ id: 'u1', credits_remaining: 2 }, { id: 'u404', credits_remaining: 5 }],
      credit_ledger: [{ user_id: 'u1', delta: 2 }]
    }));
    ok('an account the ledger has not reached is not called drift',
       notyet.ledger_drift.disagreements === 0 && notyet.ledger_drift.users_checked === 1,
       JSON.stringify(notyet.ledger_drift));

    // Before the migration runs there is no such table, and the read fails.
    // "We could not look" must not arrive looking like "nothing is wrong".
    const blind = await signalsFor(Object.assign({}, base, {
      users: [{ id: 'u1', credits_remaining: 2 }], credit_ledger: []
    }), { failOn: ['credit_ledger'] });
    ok('a ledger it cannot read reports null, never zero',
       blind.ledger_drift === null, JSON.stringify(blind.ledger_drift));
    ok('  ...and does not take the other signals down with it',
       blind.paid_without_document !== undefined && blind.story_day !== undefined);
  }

  console.log('\nIt still answers only to the key, and still counts only counts');
  {
    const res = await loadHandler(makeClient({ users: [], productions: [], breakdowns: [],
      schedules: [], call_sheets: [], feedback: [], payments: [] }))({
        httpMethod: 'GET', headers: {} });
    ok('no key is 401', res.statusCode === 401, String(res.statusCode));

    const fs = require('fs');
    const SRC = fs.readFileSync(OPS, 'utf8');
    const fn = SRC.slice(SRC.indexOf('async function slateHealthSignals'),
                         SRC.indexOf('exports.handler'));
    ok('the signals never select a name, address or title',
       !/\b(email|full_name|title|script_text|description)\b/.test(
         fn.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n')),
       'this endpoint returns counts; anything else does not belong in it');
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
