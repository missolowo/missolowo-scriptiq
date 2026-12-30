// ── Does the document actually leave for set? ──
//
// "They generated a schedule" and "they took a schedule to set" are
// different questions, and only the second says the product is being used.
// Until today the only record of an export went to GA4, which on
// 29 December reported 2 monthly active users against the database's 15.
//
// This drives all three real exports in a browser, with jsPDF served from
// node_modules in place of the CDN, and reads back what each one would
// record. Two things have to hold at once, and the second matters more:
// the export is recorded, AND the filmmaker still gets their PDF.

const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const p = require('path');
const ROOT = p.join(__dirname, '..');
const UMD = p.join(ROOT, 'node_modules/jspdf/dist/jspdf.umd.js');
const T = { '.html':'text/html','.css':'text/css','.js':'text/javascript',
            '.png':'image/png','.svg':'image/svg+xml' };

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

(async () => {
  if (!fs.existsSync(UMD)) {
    console.log('  (jspdf not installed — skipping)\n0 passed, 0 failed\n');
    return;
  }
  const srv = http.createServer((rq, rs) => {
    const rel = decodeURIComponent(rq.url.split('?')[0]).replace(/^\/+/, '');
    const f = p.join(ROOT, rel || 'index.html');
    const o = f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile();
    rs.writeHead(o ? 200 : 404, { 'Content-Type': T[p.extname(f)] || 'text/plain' });
    rs.end(o ? fs.readFileSync(f) : 'x');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const O = 'http://127.0.0.1:' + srv.address().port;

  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route('**', route => {
    const u = route.request().url();
    if (/jspdf.*\.js$/i.test(u)) {
      return route.fulfill({ status: 200, contentType: 'text/javascript',
                             body: fs.readFileSync(UMD, 'utf8') });
    }
    return u.startsWith(O) ? route.continue() : route.abort();
  });
  await page.goto(O + '/app.html');
  await page.waitForTimeout(600);

  const out = await page.evaluate(async () => {
    const scenes = [
      { scene_index: 1, scene_number: '12', story_day: '3', int_ext: 'INT',
        time_of_day: 'DAY', location: 'Compound', set: 'Yard',
        description: 'A morning.', cast: ['ADE'], costume: ['White agbada'] },
      { scene_index: 2, scene_number: '48', story_day: '3', int_ext: 'EXT',
        time_of_day: 'DAY', location: 'Market', set: 'Stalls',
        description: 'The same morning.', cast: ['ADE'] }
    ];
    const schedule = { slate_run_id: 'run-1', schedule: [
      { day: 2, scenes: [{ scene_index: 1 }] },
      { day: 9, scenes: [{ scene_index: 2 }] }
    ] };
    // Two days, as load.js returns them: { day_number, sheet }.
    const callSheets = [
      { day_number: 9, sheet: { shoot_day: 9, title: 'Probe', slate_run_id: 'run-1',
                                scenes: [{ scene_index: 2 }], cast: [], crew: [] } },
      { day_number: 2, sheet: { shoot_day: 2, title: 'Probe', slate_run_id: 'run-1',
                                scenes: [{ scene_index: 1 }], cast: [], crew: [] } }
    ];

    // Keep the PDFs in memory and count that each one was really produced.
    const Real = window.jspdf.jsPDF;
    let built = 0, saved = 0;
    window.jspdf.jsPDF = function () {
      const inst = new Real(...arguments);
      built++;
      inst.save = function () { saved++; return inst; };
      return inst;
    };

    // Capture what would be posted, and which caller posted it.
    const posted = [];
    window.slateFetch = function (url, init) {
      posted.push({ url: String(url), body: JSON.parse((init && init.body) || '{}'),
                    auth: !!(init && init.headers) });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    };
    const beacons = [];
    navigator.sendBeacon = function (u) { beacons.push(String(u)); return true; };
    const ga = [];
    window.gtag = function (k, name, params) { ga.push({ name, params }); };

    // The real caller sets this BEFORE calling restore, and
    // slateRestoreProduction does not set it itself. Leaving it out gave
    // two exports recorded with production_id null, which looked like a
    // product bug and was a fixture bug — the same class of mistake as
    // writing a schedule as days[]/day_number yesterday.
    window.slateProductionId = '11111111-2222-3333-4444-555555555555';
    window.slateRestoreProduction({
      production: { production_id: '11111111-2222-3333-4444-555555555555', title: 'Probe' },
      breakdown: { scenes, title: 'Probe', slate_run_id: 'run-1', character_breakdown: [],
                   outline_schedule: [], production_elements: {} },
      schedule: schedule,
      call_sheets: callSheets
    });

    // Breakdown and schedule only. A call sheet is built by a network call
    // to netlify/functions/callsheet, so one cannot exist in an offline
    // harness — and slateRestoreProduction deliberately clears
    // slateCallsheet, so a reopened production has none either. Its
    // recorder is checked against the source below instead.
    let threw = null;
    let callsheetSaid = null;
    window.alert = function (m) { callsheetSaid = String(m); };
    try {
      await window.slateExportBreakdown();
      await window.slateExportSchedule();
      await window.slateExportCallsheet();
    } catch (e) { threw = e.message; }

    window.jspdf.jsPDF = Real;
    // Which sheet came back, and whether flipping the day swaps it.
    const liveDay = () => {
      const el = document.getElementById('wsDaySelect');
      return el ? el.value : null;
    };
    return { threw, built, saved, posted, beacons, ga, callsheetSaid,
             dayShown: liveDay() };
  });

  ok('all three exports run without throwing', !out.threw, out.threw);
  ok('  ...and both PDFs are actually produced', out.built >= 2 && out.saved === 2,
     'built ' + out.built + ', saved ' + out.saved);

  ok('two exports are recorded', out.posted.length === 2, String(out.posted.length));
  ok('  ...to our own endpoint',
     out.posted.every(x => /\/\.netlify\/functions\/event$/.test(x.url)),
     JSON.stringify(out.posted.map(x => x.url)));
  ok('  ...one per document, named correctly',
     out.posted.map(x => x.body.document_type).join(',') === 'breakdown,schedule',
     out.posted.map(x => x.body.document_type).join(','));

  // The third recorder, checked where it sits rather than by running it.
  const APP = fs.readFileSync(p.join(ROOT, 'app.html'), 'utf8');
  ok('the call sheet records its export too',
     /slateExportCallsheet\(\)[\s\S]*?pdf\.save\([^\n]*\n\s*slateRecordExport\('callsheet'\)/
       .test(APP),
     'it cannot be run offline: a call sheet is built by a network call');

  // Reopening a production used to discard the call sheets load.js had
  // just returned, so the export button answered "Generate a call sheet
  // first" for a document the server was holding. It now restores them.
  ok('a reopened production CAN export its saved call sheet',
     !/generate a call sheet first/i.test(out.callsheetSaid || ''),
     out.callsheetSaid);
  ok('  ...as document_exported, not something else',
     out.posted.every(x => x.body.name === 'document_exported'));
  ok('  ...carrying the production they came from',
     out.posted.every(x => x.body.production_id === '11111111-2222-3333-4444-555555555555'),
     JSON.stringify(out.posted.map(x => x.body.production_id)));

  // The opposite choice from the homepage samples, and deliberately so:
  // nothing is navigating away here, and WHICH filmmaker exported matters,
  // which a beacon cannot carry because it has no Authorization header.
  ok('it goes through the authenticated fetch, not a beacon',
     out.beacons.length === 0,
     'sendBeacon cannot carry a token, and an export with no filmmaker '
     + 'attached answers a weaker question than the one we are asking');

  // Each export site already fires its own richer GA4 event. A second,
  // poorer copy would double every export there.
  ok('GA4 is not fired twice per export', out.ga.length === 2, String(out.ga.length));
  ok('  ...and keeps the detail the existing events carry',
     out.ga.some(e => e.params && 'scenes' in e.params)
     && out.ga.some(e => e.params && 'shoot_days' in e.params),
     JSON.stringify(out.ga.map(e => Object.keys(e.params || {}))));

  // ── The restore itself ──
  //
  // Restoring a call sheet is only safe because slateCallsheetOutOfDate()
  // still does the work that discarding them was doing by brute force. The
  // three things that have to hold: the day a unit starts on is the one
  // shown, flipping the selector uses a saved sheet rather than rebuilding,
  // and a sheet made against an older run is still refused at export.
  console.log('\nReopening a production');
  const restore = await page.evaluate(async (opts) => {
    const mk = (runId) => ({
      production: { production_id: '11111111-2222-3333-4444-555555555555', title: 'Probe' },
      breakdown: { scenes: [{ scene_index: 1, scene_number: '12', story_day: '3',
                              int_ext: 'INT', time_of_day: 'DAY', location: 'C', set: 'Y',
                              description: 'x', cast: ['ADE'] },
                            { scene_index: 2, scene_number: '48', story_day: '3',
                              int_ext: 'EXT', time_of_day: 'DAY', location: 'M', set: 'S',
                              description: 'y', cast: ['ADE'] }],
                   title: 'Probe', slate_run_id: 'run-1', character_breakdown: [],
                   outline_schedule: [], production_elements: {} },
      schedule: { slate_run_id: 'run-1', schedule: [
        { day: 2, scenes: [{ scene_index: 1 }] },
        { day: 9, scenes: [{ scene_index: 2 }] } ] },
      call_sheets: [
        { day_number: 9, sheet: { shoot_day: 9, title: 'Probe', slate_run_id: runId,
                                  scenes: [{ scene_index: 2 }], cast: [], crew: [] } },
        { day_number: 2, sheet: { shoot_day: 2, title: 'Probe', slate_run_id: runId,
                                  scenes: [{ scene_index: 1 }], cast: [], crew: [] } } ]
    });

    window.slateProductionId = '11111111-2222-3333-4444-555555555555';
    window.slateRestoreProduction(mk('run-1'));

    const sel = document.getElementById('wsDaySelect');
    const firstDay = sel ? sel.value : null;
    const panelHasSomething = (document.getElementById('wsCallsheetOut') || {}).innerHTML || '';

    // Flip to the other saved day.
    let swapped = null;
    if (sel) {
      sel.value = '9';
      sel.dispatchEvent(new Event('change'));
      swapped = (document.getElementById('wsCallsheetOut') || {}).innerHTML || '';
    }

    // A sheet from a different run must still be refused at export.
    let staleSaid = null;
    window.alert = function (m) { staleSaid = String(m); };
    const Real = window.jspdf.jsPDF;
    let builtAfterStale = 0;
    window.jspdf.jsPDF = function () { builtAfterStale++; const i = new Real(...arguments);
                                       i.save = function () { return i; }; return i; };
    window.slateRestoreProduction(mk('run-OLD'));
    await window.slateExportCallsheet();
    window.jspdf.jsPDF = Real;

    return { firstDay, panelFilled: panelHasSomething.length > 40,
             swapped: (swapped || '').length > 40, swappedDiffers: swapped !== panelHasSomething,
             staleSaid, builtAfterStale };
  }, {});

  ok('the lowest shoot day is the one shown', restore.firstDay === '2',
     'a unit starts at day one, not at whichever row came back first: ' + restore.firstDay);
  ok('  ...and it is rendered, not just held in a variable', restore.panelFilled,
     'restoring the variable alone would leave the export button working '
     + 'over a blank panel, which would send a document nobody had seen');
  ok('changing the day shows the other saved sheet', restore.swapped
     && restore.swappedDiffers,
     'rebuilding is a network round trip for a document already held');

  ok('a sheet from an older run is STILL refused at export',
     /out of date/i.test(restore.staleSaid || ''), restore.staleSaid);
  ok('  ...and no PDF is produced for it', restore.builtAfterStale === 0,
     'this is the guard that makes restoring safe at all: a call sheet '
     + 'that disagrees with the schedule sends a unit to the wrong place');

  // ── A schedule from another run must not leave the building ──
  //
  // The call sheet has refused a stale export since November. The schedule
  // had no such guard, and a schedule is the document a whole unit plans
  // around: locations booked, cast called, vehicles hired.
  console.log('\nA stale schedule at the export');
  const staleSched = await page.evaluate(async () => {
    window.slateProductionId = '11111111-2222-3333-4444-555555555555';
    window.slateRestoreProduction({
      production: { production_id: '11111111-2222-3333-4444-555555555555', title: 'Probe' },
      // The run stamp is NOT a top-level field on a breakdown.
      // slateAdoptRunStamp overwrites slate_run_id from
      // production_elements.slate_run.id on every restore, so a fixture
      // that sets it at the top level gets an empty stamp — and the guard
      // then correctly declines to guess, which looks exactly like the
      // guard not working. Third fixture of this family this week.
      breakdown: { title: 'Probe', character_breakdown: [], outline_schedule: [],
                   production_elements: { slate_run: { id: 'run-NEW' } },
                   scenes: [{ scene_index: 1, scene_number: '12', int_ext: 'INT',
                              time_of_day: 'DAY', location: 'C', set: 'Y',
                              description: 'x', cast: ['ADE'] }] },
      // Built from a run that is no longer the one in hand.
      schedule: { slate_run_id: 'run-OLD',
                  schedule: [{ day: 1, scenes: [{ scene_index: 1 }] }] },
      call_sheets: []
    });

    let said = null;
    window.alert = function (m) { said = String(m); };
    const Real = window.jspdf.jsPDF;
    let built = 0;
    window.jspdf.jsPDF = function () { built++; const i = new Real(...arguments);
                                       i.save = function () { return i; }; return i; };
    const posted = [];
    window.slateFetch = function (u, init) {
      posted.push(JSON.parse((init && init.body) || '{}'));
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    };
    await window.slateExportSchedule();
    window.jspdf.jsPDF = Real;
    return { said, built, posted: posted.length };
  });

  ok('the export refuses it', /out of date/i.test(staleSched.said || ''), staleSched.said);
  ok('  ...naming the breakdown as what changed',
     /breakdown has changed/i.test(staleSched.said || ''),
     'a refusal without a reason is a wall; with one it is an instruction');
  ok('  ...and saying the rebuild is free',
     /costs no credit/i.test(staleSched.said || ''),
     'the fear of spending a credit is what would make somebody send the '
     + 'stale document instead of rebuilding');
  ok('no PDF is produced', staleSched.built === 0, String(staleSched.built));
  ok('  ...and nothing is recorded as exported', staleSched.posted === 0,
     'a refused export is not an export, and counting it would quietly '
     + 'inflate the one adoption number we now trust');

  await page.close(); await b.close(); srv.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
