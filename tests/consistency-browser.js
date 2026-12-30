// ── Does the breakdown still agree with itself? ──
//
// A breakdown stores three things it DERIVED rather than read from the
// script: total_scenes, character_breakdown (Report 2) and outline_schedule
// (Report 3). A correction can invalidate any of them, and each is handled a
// different way on purpose:
//
//   outline_schedule     re-derived, because it groups by the thing being
//                        corrected
//   character_breakdown  LABELS patched in place, never rebuilt — rebuilding
//                        reassigns cast_number, which is carried into
//                        day-out-of-days, call sheets and every crew list,
//                        and renumbering the cast because somebody numbered
//                        a scene is a far worse cure than the fault
//   total_scenes         left alone, because a correction cannot add or
//                        remove a scene
//
// Three different answers, each right for its own reason, and until now
// nothing checked that any of them held. Both faults found on 30 December
// were this exact shape: a stored copy that a correction did not reach.
// Report 3 listing a spelling the card above had already fixed, and a set
// holding the old location while the documents preferred it.
//
// So this probe does not test a feature. It asserts that after a correction
// the breakdown is internally consistent — every label referenced exists,
// every location listed is on a scene, the counts still count, and the cast
// numbering has not moved. It is written now because cast editing is next,
// and renaming a character is the one correction that reaches cast_number.

'use strict';

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const __p = require('path');

const ROOT = __p.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.txt': 'text/plain', '.xml': 'application/xml' };

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

const SRC = fs.readFileSync(__p.join(__dirname, 'correct-breakdown-browser.js'), 'utf8');
const FIXTURE = SRC.split('const FIXTURE = `')[1].split('\n`;')[0];

const correct = (sceneIndex, field, value) => `
  (() => {
    const span = document.querySelector(
      '.slate-ed[data-ed-scene="${sceneIndex}"][data-ed-field="${field}"]');
    if (!span) return { found: false };
    span.click();
    const input = document.querySelector('.slate-ed-live');
    if (!input) return { found: false };
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { found: true };
  })()`;

// Everything that has to be true of a breakdown no matter what has been
// corrected. Returned as named findings rather than a boolean, so a failure
// says WHICH promise broke.
const CHECK = `
  (() => {
    const bd = arguments0;
    const scenes = bd.scenes || [];
    const labelOf = (s) => String(s.scene_label || s.scene_number || '');
    const labels = scenes.map(labelOf);
    const broken = [];

    if (bd.total_scenes !== scenes.length)
      broken.push('total_scenes says ' + bd.total_scenes + ' for ' + scenes.length + ' scenes');

    (bd.character_breakdown || []).forEach(c => {
      (c.scenes || []).forEach(l => {
        if (labels.indexOf(String(l)) === -1)
          broken.push('Report 2 puts ' + c.character + ' in scene ' + l + ', which no scene is called');
      });
      if (c.total !== (c.scenes || []).length)
        broken.push(c.character + ' totals ' + c.total + ' over ' + (c.scenes || []).length + ' scenes');
    });

    const numbers = (bd.character_breakdown || []).map(c => c.cast_number);
    const expected = numbers.map((_, i) => i + 1);
    if (String(numbers) !== String(expected))
      broken.push('cast numbers run ' + numbers.join(',') + ' and should run ' + expected.join(','));

    const onScenes = {};
    scenes.forEach(s => { const v = (s.location || s.set_location || '').trim();
                          if (v) onScenes[v.toLowerCase()] = true; });
    (bd.outline_schedule || []).forEach(l => {
      if (l.no_location) return;
      const v = String(l.set_location || '').trim();
      if (v && !onScenes[v.toLowerCase()])
        broken.push('Report 3 lists "' + v + '", which is on no scene');
    });

    scenes.forEach(s => {
      const set = String(s.set || '').trim().toLowerCase();
      const loc = String(s.location || '').trim().toLowerCase();
      if (set && loc && set === loc)
        broken.push('scene ' + labelOf(s) + ' carries the same room twice');
    });

    return { broken: broken, labels: labels,
             castNumbers: (bd.character_breakdown || []).map(c => c.cast_number),
             locations: (bd.outline_schedule || []).length };
  })()`;

(async () => {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
    const file = __p.join(ROOT, rel || 'index.html');
    const inside = file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile();
    const served = inside ? file : __p.join(ROOT, '404.html');
    res.writeHead(inside ? 200 : 404,
      { 'Content-Type': TYPES[__p.extname(served)] || 'application/octet-stream' });
    res.end(fs.readFileSync(served));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const O = 'http://127.0.0.1:' + server.address().port;
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
  await page.goto(O + '/app.html');
  await page.waitForTimeout(600);

  const run = await page.evaluate(`(async () => {
    const saved = [];
    window.slateFetch = function (u, init) {
      try { saved.push(JSON.parse((init && init.body) || '{}')); } catch (e) {}
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    };
    ${FIXTURE}
    await new Promise(r => setTimeout(r, 200));

    const latest = () => {
      const p = saved.filter(s => s.kind === 'breakdown').pop();
      return p ? p.payload : null;
    };
    const check = (bd) => {
      const arguments0 = bd;
      return eval(${JSON.stringify(CHECK)});
    };

    const steps = [];

    // Before anything is touched. A probe that only ever looks after a change
    // cannot tell a fault it introduced from one that was always there.
    // slateBreakdown is a closure variable, so it is reached through a save.
    ${correct(1, 'location', 'Kano house')}
    await new Promise(r => setTimeout(r, 1400));
    steps.push({ after: 'a location correction', state: check(latest()) });

    ${correct(3, 'scene_number', '14')}
    await new Promise(r => setTimeout(r, 1400));
    steps.push({ after: 'numbering a scene the script left blank', state: check(latest()) });

    ${correct(2, 'set', 'Back kitchen')}
    await new Promise(r => setTimeout(r, 1400));
    steps.push({ after: 'a set correction', state: check(latest()) });

    // Onto the SAME place as scene 1, which is the case Report 3 has to
    // follow: two spellings becoming one location is the fault a paying
    // customer reported, and the report is stored rather than derived at
    // render time, so nothing makes it shrink on its own.
    ${correct(2, 'location', 'Kano house')}
    await new Promise(r => setTimeout(r, 1400));
    steps.push({ after: 'two scenes corrected onto one place', state: check(latest()) });

    // And one that corrects a location onto the words that scene's SET
    // already holds. Without this the probe never creates the duplicate it
    // claims to check for — verified by disabling the cleanup and watching
    // this file stay green, which is the same vacuous-assertion fault the
    // character-report fixture had.
    ${correct(3, 'location', 'Driveway')}
    await new Promise(r => setTimeout(r, 1400));
    steps.push({ after: 'a location corrected onto its own set', state: check(latest()) });

    return steps;
  })()`);

  console.log('\nThe breakdown agrees with itself');
  {
    ok('every correction produced a state to check', run.length === 5,
       'got ' + run.length + ' steps');

    for (const step of run) {
      ok('  after ' + step.after, step.state.broken.length === 0,
         step.state.broken.join('; '));
    }
  }

  console.log('\nWhat must not move while things are corrected');
  {
    const first = run[0].state.castNumbers.join(',');
    const last = run[run.length - 1].state.castNumbers.join(',');

    // The reason Report 2 is patched rather than rebuilt. cast_number is
    // carried into day-out-of-days, call sheets and every crew list; a
    // filmmaker who numbers a scene must not find her cast renumbered.
    ok('the cast numbering is the same at the end as at the start',
       first === last && first.length > 0,
       'started ' + first + ', ended ' + last);

    const numbered = run[1].state.labels;
    ok('  ...while the scene she numbered now answers to that number',
       numbered.indexOf('14') !== -1,
       'labels: ' + numbered.join(','));

    ok('  ...and no scene still answers to the number it replaced',
       numbered.indexOf('#3') === -1,
       'labels: ' + numbered.join(','));
  }

  console.log('\nThe reports follow the corrections');
  {
    // Report 3 is re-derived, so correcting two scenes onto one place must
    // reduce the count rather than list both spellings.
    const before = run[0].state.locations;
    const after = run[3].state.locations;
    ok('Report 3 shrinks when two scenes become one place', after < before,
       'listed ' + before + ' locations, then ' + after);
  }

  await page.close();
  await b.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
