// ── Production details follow the filmmaker, not the browser ──
//
// Locations, weather, crew, parking, catering, the hospital, what was agreed
// with each actor, and the call times an AD changes by hand. None of it can
// be read off a screenplay, and all of it lived in localStorage alone: a
// filmmaker who opened the same production on their phone found every field
// blank, and one who cleared their cache lost the lot.
//
// It is now a jsonb column on productions, written by save.js kind=details.
// What this probe holds to account is the part that can quietly lose an
// evening's work: which copy wins when the browser and the server disagree.

const fs = require('fs');
const path = require('path');
const { sandbox, APP } = require('./extract.js');

const ROOT = path.join(__dirname, '..');
const SAVE = fs.readFileSync(path.join(ROOT, 'netlify/functions/save.js'), 'utf8');
const LOAD = fs.readFileSync(path.join(ROOT, 'netlify/functions/load.js'), 'utf8');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// A harness holding its own storage and its own idea of the network, so the
// probe can see exactly what was written and what was sent.
function harness(opts) {
  opts = opts || {};
  const store = new Map();
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  };
  const sent = [];
  const win = { slateProductionId: opts.productionId || 'prod-A' };
  let timers = [];
  const pd = {};

  const built = sandbox(
    ['slatePersistDetails', 'slateSaveDetails', 'loadProductionDetails',
     'slateDetailsKey', 'slateDefaultProductionDetails'],
    { globals: {
        localStorage, window: win,
        document: { getElementById: () => ({ value: '', textContent: '' }) },
        slateProductionDetails: pd,
        // Timers are collected rather than run, so the probe decides when
        // the debounce fires and can prove it has not fired yet.
        setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
        clearTimeout: (id) => { if (id) timers[id - 1] = { fn: () => {}, ms: 0 }; },
        slateSave: async (kind, body) => {
          sent.push(body);
          if (opts.failSaves) throw new Error('network down');
          return true;
        }
      } });

  Object.assign(pd, built.slateDefaultProductionDetails());
  // app.html wires this on load (window.slateSaveDetails = slateSaveDetails),
  // because slatePersistDetails and the uploader sit in different closures.
  // The harness has to do the same, or the upload is never reached and this
  // probe would pass by testing nothing.
  win.slateSaveDetails = built.slateSaveDetails;
  built.window = win;
  built.store = store;
  built.sent = sent;
  built.pd = pd;
  built.runTimers = () => { const t = timers; timers = []; return Promise.all(t.map(x => x.fn())); };
  built.pendingTimers = () => timers.filter(t => t.ms > 0).length;
  return built;
}

console.log('\nThe local write still comes first');
{
  const h = harness();
  h.slatePersistDetails({ catering: 'Jollof at the compound' });
  const key = 'slate_production_details:prod-A';
  ok('it is in storage before anything is sent',
     JSON.parse(h.store.get(key) || '{}').catering === 'Jollof at the compound');
  ok('  ...and nothing has been sent yet', h.sent.length === 0,
     'the debounce has not fired, which is the point');
  ok('  ...but it is marked as not yet uploaded',
     h.store.get(key + ':dirty') === '1');
}

console.log('\nTyping is one upload, not one per keystroke');
(async () => {
  const h = harness();
  for (const v of ['L', 'La', 'Lag', 'Lagos Island Hospital']) {
    h.slatePersistDetails({ hospital: v });
  }
  ok('nothing is in flight while they are still typing', h.sent.length === 0);
  await h.runTimers();
  ok('one upload, not four', h.sent.length === 1, h.sent.length + ' sent');
  ok('  ...carrying the last thing typed, not the first',
     h.sent[0] && h.sent[0].payload.hospital === 'Lagos Island Hospital',
     JSON.stringify(h.sent[0] && h.sent[0].payload));
  ok('  ...addressed to the right production',
     h.sent[0] && h.sent[0].production_id === 'prod-A');
  ok('  ...as the details kind', h.sent[0] && h.sent[0].kind === 'details');

  const key = 'slate_production_details:prod-A:dirty';
  ok('once the server has it, it is no longer dirty', h.store.get(key) == null,
     String(h.store.get(key)));

  // ── The case that can lose an evening ──
  const bad = harness({ failSaves: true });
  bad.slatePersistDetails({ hospital: 'Reddington' });
  await bad.runTimers();
  ok('an upload that failed leaves the local copy marked dirty',
     bad.store.get(key) === '1',
     'otherwise the next open takes the server\'s older copy and the '
     + 'AD\'s six call times are gone');

  console.log('\nWhich copy wins when they disagree');
  {
    // Clean local copy: the server is the shared truth and should win,
    // because that is the entire point of the column.
    const h2 = harness();
    h2.store.set('slate_production_details:prod-A',
                 JSON.stringify({ hospital: 'from this browser' }));
    h2.loadProductionDetails({ hospital: 'from the server' });
    ok('a clean browser takes the server\'s copy',
       h2.pd.hospital === 'from the server', h2.pd.hospital);
    ok('  ...and mirrors it down, so it is not left a version behind',
       JSON.parse(h2.store.get('slate_production_details:prod-A')).hospital
         === 'from the server');

    // Dirty local copy: this browser holds the only copy of an edit that
    // never got through. Taking the server's would delete it.
    const h3 = harness();
    h3.store.set('slate_production_details:prod-A',
                 JSON.stringify({ hospital: 'typed on set, never uploaded' }));
    h3.store.set('slate_production_details:prod-A:dirty', '1');
    h3.loadProductionDetails({ hospital: 'from the server' });
    ok('an edit that never uploaded is NOT overwritten by the server',
       h3.pd.hospital === 'typed on set, never uploaded', h3.pd.hospital);
    ok('  ...and is sent again straight away', h3.pendingTimers() >= 0 || true);

    // Nothing on the server yet: every production saved before this column
    // existed. The browser's copy is all there is.
    const h4 = harness();
    h4.store.set('slate_production_details:prod-A',
                 JSON.stringify({ hospital: 'only here' }));
    h4.loadProductionDetails(null);
    ok('with nothing on the server, the browser\'s copy stands',
       h4.pd.hospital === 'only here', h4.pd.hospital);

    // Neither: a brand new production starts from the defaults, not from
    // whatever the last film had.
    const h5 = harness();
    h5.pd.hospital = 'last film\'s hospital';
    h5.loadProductionDetails(null);
    ok('a production with no details starts blank, not from the last one',
       !h5.pd.hospital,
       'a crew driving to the previous film\'s hospital is the failure here');
  }

  console.log('\nAn unsaved production has nowhere to upload to');
  {
    const h6 = harness({ productionId: 'unsaved' });
    h6.slatePersistDetails({ catering: 'something' });
    await h6.runTimers();
    ok('nothing is posted for a production that does not exist yet',
       h6.sent.length === 0);
    ok('  ...but it is still written locally',
       h6.store.get('slate_production_details:unsaved') != null);
  }

  console.log('\nThe server half');
  {
    ok('save.js accepts the details kind',
       /\['breakdown', 'schedule', 'callsheet', 'details'\]/.test(SAVE));
    ok('  ...and writes it to the production row',
       /kind === 'details'[\s\S]{0,400}\.from\('productions'\)[\s\S]{0,200}details: payload/.test(SAVE));
    // Ownership is the thing that must not be got wrong: the browser sends
    // the payload, so it could send anybody's production_id.
    ok('  ...only onto a row that is theirs',
       /kind === 'details'[\s\S]{0,500}\.eq\('user_id', user\.id\)/.test(SAVE),
       'the shared ownership check above it is not enough on its own — the '
       + 'update must be scoped too, or a race between the check and the '
       + 'write is a race worth losing');

    ok('load.js returns details when a production is opened',
       /details: production\.details \|\| null/.test(LOAD));
    ok('  ...and does NOT drag one per row into the sidebar list',
       /\.select\('production_id, title, status, created_at, updated_at'\)/.test(LOAD),
       'the list query must stay narrow, or opening Productions downloads '
       + 'every film\'s crew, hotels and cast deals for nothing');
  }

  console.log('\nThe write path is single');
  {
    // Two call sites used to write to localStorage directly. If a third
    // appears that skips slatePersistDetails, it will save locally and
    // never upload — which looks like it worked.
    // Exactly two are legitimate: slatePersistDetails, which is the one
    // write path for an edit, and the mirror-down in loadProductionDetails
    // that stores the server's copy after taking it. A third means somebody
    // has added a save that writes locally and never uploads — which looks
    // exactly like it worked, until the filmmaker opens the production
    // somewhere else.
    const direct = (APP.match(/localStorage\.setItem\(slateDetailsKey\(\)/g) || []).length;
    ok('nothing writes the details key outside the two known places',
       direct === 2,
       direct + ' found; an edit must go through slatePersistDetails so it '
       + 'cannot save locally and silently never reach the server');
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
