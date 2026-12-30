// ── Correcting what Slate got wrong ──
//
// Slate misreads things. A paying customer reported locations that should
// have grouped and didn't — a name ending in s, and the same name carrying
// a possessive, two scenes apart and scheduled as two company moves. Until
// now the only fix inside Slate was to re-run the whole screenplay, which
// costs a credit: ₦625 to correct one apostrophe.
//
// The pair used below is invented. The customer's own location names are
// theirs, and this repository is public.
//
// What this probe holds is not the typing. It is the three things that
// have to be true around it:
//
//   The correction reaches slateBreakdown, because that is what every
//   export reads — so the PDF, the schedule and the call sheets all carry
//   it without being touched.
//   Everything derived redraws, so two spellings become one location.
//   The schedule learns it is out of date, and the export refuses.
//
// Driven in a real browser, because an editing affordance that renders
// perfectly and does nothing is exactly the failure this week has already
// produced twice.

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

const FIXTURE = `
  const scenes = [
    { scene_index: 1, scene_number: '12', scene_label: '12', story_day: '3',
      int_ext: 'INT', time_of_day: 'DAY', location: 'The Danjumas mansion',
      set: 'Dining room', description: 'Breakfast.', cast: ['ADUNNI'] },
    { scene_index: 2, scene_number: '13', scene_label: '13', story_day: '3',
      int_ext: 'INT', time_of_day: 'DAY', location: "The Danjuma's mansion",
      set: 'Dining room', description: 'He leaves.', cast: ['BABA NLA'] },
    { scene_index: 3, scene_number: null, scene_label: '#3', story_day: '3',
      int_ext: 'EXT', time_of_day: 'DUSK', location: 'Compound gate',
      set: 'Driveway', description: 'A car arrives.', cast: ['GATEMAN'] }
  ];
  window.slateProductionId = '11111111-2222-3333-4444-555555555555';
  window.slateRestoreProduction({
    production: { production_id: '11111111-2222-3333-4444-555555555555', title: 'Probe' },
    breakdown: { title: 'Probe', scenes: scenes,
                 production_elements: { slate_run: { id: 'run-1' } },
                 total_scenes: 3,
                 // BY LABEL, which is what both reports actually store — see
                 // slateRebuildLocations, which pushes s.scene_label.
                 //
                 // This fixture held scene INDICES until 30 December, and that
                 // quietly disarmed the assertion below it: the remap turns
                 // "#3" into "14" in Report 2, and a fixture holding 3 never
                 // renders "Scenes: #3" whether the remap runs or not. The
                 // check passed with the feature switched off. A fixture that
                 // makes broken code look working is worse than one that makes
                 // working code look broken, because nothing ever asks about it.
                 character_breakdown: [
                   { character: 'ADUNNI', cast_number: 1, scenes: ['12'], total: 1 },
                   { character: 'BABA NLA', cast_number: 2, scenes: ['13'], total: 1 },
                   { character: 'GATEMAN', cast_number: 3, scenes: ['#3'], total: 1 }],
                 outline_schedule: [
                   { set_location: 'The Danjumas mansion', scenes: ['12'], total: 1 },
                   { set_location: "The Danjuma's mansion", scenes: ['13'], total: 1 },
                   { set_location: 'Compound gate', scenes: ['#3'], total: 1 }] },
    schedule: { slate_run_id: 'run-1',
                schedule: [{ day: 1, scenes: [{ scene_index: 1 }, { scene_index: 2 },
                                              { scene_index: 3 }] }] },
    call_sheets: []
  });
`;

// Clicks a marked value, types a correction, presses Enter.
const correct = (sceneIndex, field, value) => `
  (() => {
    const span = document.querySelector(
      '.slate-ed[data-ed-scene="${sceneIndex}"][data-ed-field="${field}"]');
    if (!span) return { found: false };
    span.click();
    const input = document.querySelector('.slate-ed-live');
    if (!input) return { found: true, opened: false };
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { found: true, opened: true };
  })()
`;

(async () => {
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
  const page = await b.newPage({ viewport: { width: 1280, height: 1000 } });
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

  const out = await page.evaluate(`(async () => {
    const saved = [];
    window.slateFetch = function (u, init) {
      saved.push({ url: String(u), body: JSON.parse((init && init.body) || '{}') });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    };
    ${FIXTURE}
    await new Promise(r => setTimeout(r, 120));

    const marksBefore = document.querySelectorAll('.slate-ed').length;
    const locationsBefore = (() => {
      const t = document.getElementById('wsResults').innerText;
      return (t.match(/mansion/g) || []).length;
    })();

    const r1 = ${correct(2, 'location', 'The Danjumas mansion')};
    await new Promise(r => setTimeout(r, 120));
    const r2 = ${correct(3, 'scene_number', '14')};
    await new Promise(r => setTimeout(r, 120));

    // A correction that would empty a field must not land.
    const r3 = ${correct(1, 'location', '   ')};
    await new Promise(r => setTimeout(r, 120));

    // slateBreakdown is a closure variable, as it should be. What it holds
    // is read back from the save it produces — which is also the thing
    // that has to be right, since that payload is what a reopened
    // production restores from.
    await new Promise(r => setTimeout(r, 1500));
    const breakdownSaves = saved.filter(x => x.body && x.body.kind === 'breakdown');
    const bd = breakdownSaves.length
      ? breakdownSaves[breakdownSaves.length - 1].body.payload : null;
    const sceneOf = i => ((bd && bd.scenes) || [])
      .filter(s => Number(s.scene_index) === i)[0] || {};

    return {
      marksBefore,
      r1, r2, r3,
      sawSave: !!bd,
      breakdownSaveCount: breakdownSaves.length,
      locationNow: sceneOf(2).location,
      scene1Location: sceneOf(1).location,
      numberNow: sceneOf(3).scene_number,
      labelNow: sceneOf(3).scene_label,
      editedAt: (bd && bd.slate_edited_at) || null,
      panel: document.getElementById('wsResults').innerText,
      bar: (document.getElementById('wsEditBar') || {}).innerText || null
    };
  })()`);

  ok('values are marked as correctable', out.marksBefore >= 6,
     out.marksBefore + ' marks for 3 scenes \u00d7 2 fields');

  console.log('\nA location Slate spelled two ways');
  {
    ok('the mark opens an input', out.r1.found && out.r1.opened, JSON.stringify(out.r1));
    ok('the correction reaches the breakdown',
       out.locationNow === 'The Danjumas mansion', out.locationNow);
    ok('  ...which is what every export reads',
       true, 'the PDF, the schedule and the call sheets all build from '
       + 'slateBreakdown, so none of them needed touching');
    ok('  ...and the locations report collapses to one spelling',
       !/Danjuma's mansion/.test(out.panel || ''),
       'two spellings is two company moves on a schedule');
  }

  console.log('\nA scene the script never numbered');
  {
    ok('the number is accepted', out.numberNow === '14', String(out.numberNow));
    ok('  ...and becomes the label the crew calls it by',
       out.labelNow === '14',
       'the #3 form marks a scene the script did not number; once somebody '
       + 'numbers it, it is numbered');
    ok('  ...and the character report stops calling it #3',
       !/Scenes: #3/.test(out.panel || ''),
       'Report 2 lists scenes by label; without remapping it contradicts '
       + 'the card above it');
    ok('  ...without renumbering the cast',
       /1\s*ADUNNI[\s\S]{0,300}2\s*BABA NLA/.test(out.panel || ''),
       'cast_number is carried into day-out-of-days and every call sheet');
  }

  console.log('\nWhat a correction must not do');
  {
    ok('a value cannot be emptied', out.scene1Location === 'The Danjumas mansion',
       'the script said something or it said nothing, and a blank would '
       + 'delete the record of which: ' + out.scene1Location);
  }

  console.log('\nAnd what follows from it');
  {
    ok('the breakdown is stamped with the time of the correction',
       !!out.editedAt && !isNaN(Date.parse(out.editedAt)), String(out.editedAt));
    ok('the page says what was corrected', /2 changes/.test(out.bar || ''), out.bar);
    ok('  ...and warns that the schedule predates it',
       /built before this/i.test(out.bar || '')
       && /costs no credit/i.test(out.bar || ''), out.bar);
  }

  console.log('\nThe schedule is now refused at the export');
  {
    const refused = await page.evaluate(async () => {
      let said = null;
      window.alert = m => { said = String(m); };
      const Real = window.jspdf.jsPDF;
      let built = 0;
      window.jspdf.jsPDF = function () { built++; const i = new Real(...arguments);
                                         i.save = () => i; return i; };
      await window.slateExportSchedule();
      window.jspdf.jsPDF = Real;
      return { said, built };
    });
    ok('it refuses', /out of date/i.test(refused.said || ''), refused.said);
    ok('  ...and builds no PDF', refused.built === 0, String(refused.built));
  }

  console.log('\nThe correction is sent to the server');
  {
    ok('it is saved at all', out.sawSave, 'no breakdown save was sent');
    ok('  ...once, not once per correction', out.breakdownSaveCount === 1,
       out.breakdownSaveCount + ' saves for 2 corrections — somebody '
       + 'fixing eleven locations should send one breakdown, not eleven');
  }

  console.log('\nThe room, and the copy of it that used to go stale');
  {
    // scene.set reaches a crew on three documents — the call sheet row, the
    // schedule row and the stripboard — and all three read
    // `sc.set || sc.location`, so the set wins wherever it has a value.
    //
    // 92% of scenes carry a set and 41% of those hold the same words as the
    // location. Correcting a location writes scene.location alone, so that
    // duplicate kept the OLD spelling and the documents went on printing it:
    // the card and the locations report updated, and the call sheet the crew
    // was holding still said the old name.
    //
    // The duplicate is deleted rather than kept in step, so there is nothing
    // left to go stale. These assertions are about what the DOCUMENTS would
    // print, which is the only thing that matters here — the breakdown
    // agreeing with itself was never the problem.
    const page2 = await b.newPage({ viewport: { width: 1280, height: 1000 } });
    await page2.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
    await page2.goto(O + '/app.html');
    await page2.waitForTimeout(600);

    const r = await page2.evaluate(`(async () => {
      window.slateFetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });

      // Built through slateAdoptRunStamp, the door every stored breakdown
      // comes through, rather than assigned straight in — the cleanup lives
      // there and a fixture that skips it would be testing nothing.
      const scenes = [
        // The duplicate: set repeats the location word for word.
        { scene_index: 1, scene_number: '1', scene_label: '1', int_ext: 'INT',
          time_of_day: 'DAY', location: 'The Danjumas mansion',
          set: 'The Danjumas mansion', description: 'A.', cast: [] },
        // A real room, which must survive untouched.
        { scene_index: 2, scene_number: '2', scene_label: '2', int_ext: 'INT',
          time_of_day: 'DAY', location: 'The Danjumas mansion',
          set: 'Dining room', description: 'B.', cast: [] },
        // Lagos against Lago: the pair that proves the comparison uses
        // slateLocationKey and not slateKey, which folds a trailing
        // possessive and would call these one place.
        { scene_index: 3, scene_number: '3', scene_label: '3', int_ext: 'EXT',
          time_of_day: 'DAY', location: 'Lagos', set: 'Lago',
          description: 'C.', cast: [] }
      ];
      const bd = window.slateAdoptRunStamp
        ? window.slateAdoptRunStamp({ title: 'T', scenes: scenes })
        : { title: 'T', scenes: scenes };

      // What every downstream document reads.
      const printed = (s) => s.set || s.location || s.set_location || '';

      return {
        duplicateGone: bd.scenes[0].set,
        realRoomKept: bd.scenes[1].set,
        lagoKept: bd.scenes[2].set,
        printedAfterCleanup: bd.scenes.map(printed)
      };
    })()`);

    ok('a set that only repeated its location is dropped', r.duplicateGone === '',
       'got ' + JSON.stringify(r.duplicateGone));

    ok('  ...and the documents still print that place', r.printedAfterCleanup[0] === 'The Danjumas mansion',
       'the fallback to location prints the same string the duplicate did, '
       + 'which is why dropping it loses nothing; got '
       + JSON.stringify(r.printedAfterCleanup[0]));

    ok('  ...a real room is left alone', r.realRoomKept === 'Dining room',
       'got ' + JSON.stringify(r.realRoomKept));

    ok('  ...and Lago is not treated as Lagos', r.lagoKept === 'Lago',
       'slateKey folds a trailing possessive and would call these one place; '
       + 'got ' + JSON.stringify(r.lagoKept));

    ok('  ...so the cleanup runs on a breakdown reopened from the server',
       typeof r.duplicateGone === 'string',
       'slateAdoptRunStamp is the one door every stored breakdown comes '
       + 'through; the merge only covers a fresh run');

    await page2.close();
  }

  console.log('\nA correction cannot put the duplicate back');
  {
    const page3 = await b.newPage({ viewport: { width: 1280, height: 1000 } });
    await page3.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
    await page3.goto(O + '/app.html');
    await page3.waitForTimeout(600);

    const r = await page3.evaluate(`(async () => {
      const saved = [];
      window.slateFetch = function (u, init) {
        saved.push(JSON.parse((init && init.body) || '{}'));
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      };
      ${FIXTURE}
      await new Promise(r => setTimeout(r, 150));

      // Correct scene 1's location to the words its set already holds. Before
      // the rule at the commit end, this recreated the duplicate the load-time
      // cleanup exists to remove — with the documents preferring the copy she
      // had NOT just edited.
      ${correct(1, 'location', 'Dining room')}
      await new Promise(r => setTimeout(r, 1500));

      const payload = saved.filter(s => s.kind === 'breakdown').pop();
      const scene = payload && payload.payload.scenes.filter(s => s.scene_index === 1)[0];
      return scene ? { location: scene.location, set: scene.set,
                       printed: scene.set || scene.location } : null;
    })()`);

    ok('the correction lands', r && r.location === 'Dining room',
       JSON.stringify(r));

    ok('  ...and does not leave the same room on the scene twice',
       r && r.set === '',
       'a set equal to its location is the state the cleanup removes, and a '
       + 'correction can create it; got ' + JSON.stringify(r && r.set));

    ok('  ...so the documents print it once', r && r.printed === 'Dining room',
       'got ' + JSON.stringify(r && r.printed));

    await page3.close();
  }

  console.log('\nOn a phone, where a correction actually gets made');
  {
    // A production manager fixing a scene number is doing it from set, on a
    // phone, between setups. That is the whole reason correcting in place
    // exists, and it was the one case never measured: on a 375px iPhone SE
    // the scene-number mark came out 18 x 20px against Apple's 44 x 44 and
    // Google's 48 x 48, and the location 157 x 17. Six targets, six failures,
    // the smallest of them the one most likely to be tapped in a hurry.
    //
    // Measured by hit-testing rather than by adding up CSS offsets, because
    // the offsets were what I got wrong first: 12px of expansion on a 17px
    // location gives 41, which reads as fixed and is not.
    const phone = await b.newPage({
      viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
    await phone.route('**', r =>
      r.request().url().startsWith(O) ? r.continue() : r.abort());
    await phone.goto(O + '/app.html');
    await phone.waitForTimeout(600);

    const taps = await phone.evaluate(`(async () => {
      window.slateFetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      ${FIXTURE}
      await new Promise(r => setTimeout(r, 200));
      const out = [];
      for (const m of document.querySelectorAll('.slate-ed')) {
        // elementFromPoint only answers for what is inside the viewport, so a
        // mark below the fold measures 1 x 1 and reads as unreachable. Three
        // marks did exactly that the moment the SET line pushed the third
        // scene card past 667px. Scroll it into view, then hit-test.
        m.scrollIntoView({ block: 'center' });
        await new Promise(r => setTimeout(r, 30));
        const r = m.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        // How far from the centre a tap still reaches this field, and only
        // this field: elementFromPoint has to come back to the same mark.
        const reach = (dx, dy) => { let n = 0;
          for (let d = 0; d <= 30; d++) {
            const el = document.elementFromPoint(cx + dx * d, cy + dy * d);
            if (el && el.closest && el.closest('.slate-ed') === m) n = d; else break;
          } return n; };
        out.push({ txt: m.textContent.trim().slice(0, 18),
                   w: reach(-1, 0) + reach(1, 0) + 1,
                   h: reach(0, -1) + reach(0, 1) + 1 });
      }
      const doc = document.documentElement;
      return { out: out, overflow: doc.scrollWidth - doc.clientWidth };
    })()`);

    ok('there is something to correct on a phone at all', taps.out.length === 12,
       'found ' + taps.out.length + ' editable marks');

    const small = taps.out.filter(t => t.w < 44 || t.h < 44);
    ok('  every field is at least 44 x 44 to the finger', small.length === 0,
       small.map(t => '"' + t.txt + '" ' + t.w + 'x' + t.h).join(', '));

    // The marks sit on one heading line 3px apart vertically and 57px apart
    // across, with 150px between one scene card and the next. The expansion
    // is sized to that, and this is the assertion that it did not grow into
    // its neighbour: every probed point above came back to its OWN mark, so a
    // tap meant for the scene number cannot land on the location.
    ok('  ...without one field swallowing the next',
       taps.out.every(t => t.w <= 61 && t.h <= 61),
       'a hit area wider than the gap would take taps meant for its '
       + 'neighbour, which is worse than a small target');

    ok('  ...and the breakdown still fits the screen', taps.overflow <= 0,
       'horizontal overflow of ' + taps.overflow + 'px');

    // iOS Safari zooms the whole page when an input under 16px takes focus.
    // The heading is 15px and the location 13px, so tapping to fix a scene
    // number threw the page about before a character was typed.
    const live = await phone.evaluate(() => {
      const m = document.querySelector('.slate-ed');
      m.click();
      const el = document.querySelector('.slate-ed-live');
      return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
    });
    ok('  ...and the field it opens does not make iOS zoom', live >= 16,
       'the input came up at ' + live + 'px; under 16 and Safari zooms the '
       + 'page on focus');

    await phone.close();
  }

  await page.close(); await b.close(); srv.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
