// ── The carry table, actually drawn ──
//
// Stage 2 adds a table to the breakdown PDF, and a PDF block that throws
// takes the whole export with it — a filmmaker clicks Download and gets
// nothing, with the reason only in a console they will never open. The page
// renders it from the same function, so the two cannot drift, but "cannot
// drift" is a claim about source, not about whether either one draws.
//
// So this renders the real export, with jsPDF served locally in place of
// the CDN the page normally loads it from, and reads back every string the
// document was asked to draw.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const p = require('path');

const ROOT = p.join(__dirname, '..');
const UMD = p.join(ROOT, 'node_modules/jspdf/dist/jspdf.umd.js');
const T = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
            '.svg': 'image/svg+xml', '.png': 'image/png' };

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
    const okFile = f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile();
    rs.writeHead(okFile ? 200 : 404, { 'Content-Type': T[p.extname(f)] || 'text/plain' });
    rs.end(okFile ? fs.readFileSync(f) : 'x');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const O = 'http://127.0.0.1:' + srv.address().port;

  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 900 } });

  // The page fetches jsPDF from a CDN. Serve the copy in node_modules
  // instead, so this runs with no network at all.
  await page.route('**', route => {
    const u = route.request().url();
    if (/jspdf.*\.js$/i.test(u)) {
      return route.fulfill({ status: 200, contentType: 'text/javascript',
                             body: fs.readFileSync(UMD, 'utf8') });
    }
    return u.startsWith(O) ? route.continue() : route.abort();
  });

  await page.goto(O + '/app.html');
  await page.waitForTimeout(500);

  const drawn = await page.evaluate(async () => {
    // A story day split across two shoot days, with a costume and a makeup
    // note in one of its scenes and nothing in the other: the exact case
    // stage 2 exists for, and the only case it is allowed to print.
    const scenes = [
      { scene_index: 1, scene_number: '12', story_day: '3', int_ext: 'INT',
        time_of_day: 'DAY', location: 'Compound', set: 'Yard',
        description: 'A morning.', cast: ['ADE'],
        costume: ['White agbada'], makeup_hair: ['Bandaged left hand'] },
      { scene_index: 2, scene_number: '48', story_day: '3', int_ext: 'EXT',
        time_of_day: 'DAY', location: 'Market', set: 'Stalls',
        description: 'The same morning.', cast: ['ADE'],
        costume: [], makeup_hair: [] }
    ];
    // slateDayOfScene reads schedule.schedule[].day and .scenes[].scene_index.
    // Writing it as days[]/day_number instead produced a document with the
    // continuity table and no carry table, and the feature looked broken
    // when only the fixture was — which is the argument for rendering.
    const schedule = { schedule: [
      { day: 2, scenes: [{ scene_index: 1 }] },
      { day: 9, scenes: [{ scene_index: 2 }] }
    ] };

    const JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!JsPDF) return { error: 'jsPDF did not load' };

    // jsPDF attaches text() to each INSTANCE, not to the prototype, so a
    // prototype spy sees nothing and reports a document that drew zero
    // strings. Wrap the constructor and patch what it returns.
    const said = [];
    window.jspdf.jsPDF = function () {
      const inst = new JsPDF(...arguments);
      const draw = inst.text.bind(inst);
      inst.text = function (t) { said.push(String(t)); return draw.apply(null, arguments); };
      inst.save = function () { return inst; };   // nothing leaves the probe
      return inst;
    };

    let threw = null;
    try {
      if (typeof window.slateRestoreProduction !== 'function') {
        threw = 'slateRestoreProduction is not reachable';
      } else if (typeof window.slateExportBreakdown !== 'function') {
        threw = 'slateExportBreakdown is not reachable';
      } else {
        window.slateRestoreProduction({
          production: { production_id: 'probe', title: 'Probe Film' },
          breakdown: { scenes: scenes, title: 'Probe Film',
                       character_breakdown: [], outline_schedule: [],
                       production_elements: {} },
          schedule: schedule,
          call_sheets: []
        });
        await window.slateExportBreakdown();
      }
    } catch (e) { threw = e.message; }

    window.jspdf.jsPDF = JsPDF;
    return { threw, said };
  });

  ok('jsPDF loaded from the local copy', !drawn.error, drawn.error);
  if (!drawn.error) {
    ok('the export does not throw', !drawn.threw, drawn.threw);
    if (drawn.said && drawn.said.length) {
      const all = drawn.said.join(' | ');
      ok('  ...and actually drew something', drawn.said.length > 20,
         drawn.said.length + ' strings');
      ok('the carry heading is on the page', /Carry to/i.test(all),
         'a story day split across days 2 and 9 with a costume note in one '
         + 'scene only is exactly what this table exists to print');
      ok('  ...naming what has to travel', /White agbada/.test(all));
      ok('  ...and where it was named', /scene 12/i.test(all), '');
      ok('  ...without calling it a contradiction',
         !/(contradict|mismatch|conflict)/i.test(all));
    } else {
      ok('the export drew text', false, 'no draw calls captured');
    }
  }

  await page.close();
  await b.close();
  srv.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
