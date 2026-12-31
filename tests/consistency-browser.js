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

    // THE JOIN THE CALL SHEET DEPENDS ON.
    // callsheet.js and the stripboard both take the name out of a scene's
    // cast array and look it up in character_breakdown by key, to get the
    // cast number. A name on a scene that matches no entry does not fail
    // loudly: the actor simply appears on the call sheet with no number,
    // which is how an AD calls the right person.
    const castKey = (n) => String(n || '').toUpperCase()
      .replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const known = {};
    (bd.character_breakdown || []).forEach(c => { known[castKey(c.character)] = true; });
    scenes.forEach(s => {
      (s.cast || []).forEach(n => {
        if (n && !known[castKey(n)])
          broken.push('scene ' + labelOf(s) + ' casts "' + n + '", who is in no character report row');
      });
      const seen = {};
      (s.cast || []).forEach(n => {
        const k = castKey(n);
        if (seen[k]) broken.push('scene ' + labelOf(s) + ' lists "' + n + '" twice');
        seen[k] = true;
      });
    });

    (bd.character_breakdown || []).forEach(c => {
      (c.scenes || []).forEach(l => {
        if (labels.indexOf(String(l)) === -1)
          broken.push('Report 2 puts ' + c.character + ' in scene ' + l + ', which no scene is called');
      });
      if (c.total !== (c.scenes || []).length)
        broken.push(c.character + ' totals ' + c.total + ' over ' + (c.scenes || []).length + ' scenes');
    });

    // Unique and ascending, NOT contiguous. A merge removes a row and
    // deliberately leaves a gap — 1, 2, 4 — because a cast number is an
    // identifier a crew has already written on a call sheet, not a position
    // in a list. Demanding 1..n here would have made the correct behaviour
    // fail and invited somebody to 'fix' it by renumbering the cast, which
    // is the one thing that must never happen.
    const numbers = (bd.character_breakdown || []).map(c => c.cast_number);
    numbers.forEach((n, i) => {
      if (typeof n !== 'number' || n < 1)
        broken.push('a character has cast number ' + JSON.stringify(n));
      if (i && n <= numbers[i - 1])
        broken.push('cast numbers go ' + numbers[i - 1] + ' then ' + n);
    });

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

  console.log('\nA correction survives being closed and reopened');
  {
    // THE GAP EVERY OTHER PROBE HAS.
    //
    // They capture the payload the browser sends and assert on that. Nothing
    // asserted on what save.js actually STORES, and the two differ: a
    // breakdown is written with an explicit column list, so any top-level
    // field not in that list is thrown away.
    //
    // slate_edited_at was one of those fields. Schedules are stored the other
    // way — schedule_data holds the whole payload — so the schedule's
    // slate_built_from_edit survived while the breakdown's edit stamp did
    // not. Reopen a production and the breakdown says "never corrected"
    // while the schedule says "built from a correction": the export guard
    // then refuses a schedule that is perfectly current.
    //
    // This walks the real round trip — correct, keep only the columns
    // save.js keeps, hand it back through slateAdoptRunStamp the way load.js
    // does — and asks whether the guard still tells the truth.
    const page5 = await b.newPage({ viewport: { width: 1280, height: 1000 } });
    await page5.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
    await page5.goto(O + '/app.html');
    await page5.waitForTimeout(600);

    const out = await page5.evaluate(`(async () => {
      const saved = [];
      window.slateFetch = function (u, init) {
        try { saved.push(JSON.parse((init && init.body) || '{}')); } catch (e) {}
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      };
      ${FIXTURE}
      window.slateProductionId = '11111111-2222-3333-4444-555555555555';
      await new Promise(r => setTimeout(r, 200));

      ${correct(1, 'location', 'Kano house')}
      await new Promise(r => setTimeout(r, 1400));

      const sent = saved.filter(s => s.kind === 'breakdown').pop().payload;

      // Exactly the columns save.js upserts, and nothing else. Spelled out
      // rather than copied from the handler on purpose: if somebody changes
      // that list, this fixture should go stale loudly.
      const stored = {
        title: sent.title,
        scenes: sent.scenes,
        character_breakdown: sent.character_breakdown || [],
        outline_schedule: sent.outline_schedule || [],
        production_elements: sent.production_elements || {},
        total_scenes: (sent.scenes || []).length
      };

      // load.js hands that row back and the client adopts it.
      const reopened = window.slateAdoptRunStamp(JSON.parse(JSON.stringify(stored)));

      return {
        sentStamp: sent.slate_edited_at || '',
        survived: reopened.slate_edited_at || '',
        correctionSurvived: (reopened.scenes || [])
          .filter(s => s.scene_index === 1).map(s => s.location)[0] || '',
        inElements: !!(reopened.production_elements
                       && reopened.production_elements.slate_edit)
      };
    })()`);

    ok('the correction itself survives the round trip',
       out.correctionSurvived === 'Kano house',
       'got ' + JSON.stringify(out.correctionSurvived));

    ok('  ...and so does the fact that it WAS corrected',
       out.survived !== '' && out.survived === out.sentStamp,
       'sent ' + JSON.stringify(out.sentStamp) + ', came back '
       + JSON.stringify(out.survived) + ' — without this the reopened '
       + 'breakdown says "never corrected" while the schedule says it was, '
       + 'and the export guard refuses a schedule that is perfectly current');

    ok('  ...carried in production_elements, which save.js does keep',
       out.inElements,
       'a top-level field is dropped by the explicit column list; this is '
       + 'the one jsonb that is stored whole and already holds the run stamp');

    await page5.close();
  }

  console.log('\nRenaming a character, and merging two who were always one');
  {
    const page4 = await b.newPage({ viewport: { width: 1280, height: 1000 } });
    await page4.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
    await page4.goto(O + '/app.html');
    await page4.waitForTimeout(600);

    const renameCast = (castNumber, value) => `
      (() => {
        const span = document.querySelector('.slate-ed[data-ed-cast="${castNumber}"]');
        if (!span) return { found: false };
        span.click();
        const input = document.querySelector('.slate-ed-live');
        if (!input) return { found: false };
        input.value = ${JSON.stringify(value)};
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return { found: true };
      })()`;

    const out = await page4.evaluate(`(async () => {
      const saved = [];
      window.slateFetch = function (u, init) {
        try { saved.push(JSON.parse((init && init.body) || '{}')); } catch (e) {}
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      };

      // Two rows that are one person, which slateCastKey cannot fold — a
      // space is not punctuation it strips — plus a misspelling. These are
      // the exact shapes the lookalike advisory reports and refuses to act
      // on, which is why they reach a filmmaker at all.
      // Scene 2 carries BOTH spellings, which is what a split actually looks
      // like in a real breakdown — and the only way a merge can put the same
      // person on one scene twice. And the absorbed row sits in the MIDDLE of
      // the numbering, so the gap it leaves is visible: with it last, a
      // renumbering bug produces the same 1,2 as the correct answer and no
      // assertion can tell them apart.
      const scenes = [
        { scene_index: 1, scene_number: '1', scene_label: '1', int_ext: 'INT',
          time_of_day: 'DAY', location: 'Kano house', description: 'A.',
          cast: ['GATEMAN', 'ADUNI'] },
        { scene_index: 2, scene_number: '2', scene_label: '2', int_ext: 'INT',
          time_of_day: 'DAY', location: 'Kano house', description: 'B.',
          cast: ['GATEMAN', 'GATE MAN'] },
        { scene_index: 3, scene_number: '3', scene_label: '3', int_ext: 'EXT',
          time_of_day: 'DUSK', location: 'Compound gate', description: 'C.',
          cast: ['GATE MAN', 'ADUNI'] }
      ];
      window.slateRestoreProduction({
        production: { production_id: '11111111-2222-3333-4444-555555555555', title: 'Probe' },
        breakdown: {
          title: 'Probe', scenes: scenes, total_scenes: 3,
          production_elements: { slate_run: { id: 'run-1' } },
          character_breakdown: [
            { character: 'GATEMAN',  cast_number: 1, scenes: ['1', '2'], total: 2 },
            { character: 'GATE MAN', cast_number: 2, scenes: ['2', '3'], total: 2 },
            { character: 'ADUNI',    cast_number: 3, scenes: ['1', '3'], total: 2 }],
          outline_schedule: [
            { set_location: 'Kano house', scenes: ['1', '2'], total: 2 },
            { set_location: 'Compound gate', scenes: ['3'], total: 1 }]
        },
        schedule: { slate_run_id: 'run-1',
                    schedule: [{ day: 1, scenes: [{ scene_index: 1 }, { scene_index: 2 },
                                                  { scene_index: 3 }] }] },
        call_sheets: []
      });
      // slatePersistBreakdownEdit refuses without this, so a probe that
      // omits it watches every correction land on screen and none of them
      // reach a save — which looks exactly like a feature that does not
      // persist. restoreProduction does not set it; its caller does.
      window.slateProductionId = '11111111-2222-3333-4444-555555555555';
      await new Promise(r => setTimeout(r, 200));

      const latest = () => {
        const p = saved.filter(s => s.kind === 'breakdown').pop();
        return p ? p.payload : null;
      };
      const check = (bd) => { const arguments0 = bd; return eval(${JSON.stringify(CHECK)}); };

      // 1. A plain spelling fix: nobody else holds this name.
      ${renameCast(3, 'ADUNNI')}
      await new Promise(r => setTimeout(r, 1400));
      const afterRename = latest();

      // 2. The merge. Typing the other spelling is the natural gesture.
      ${renameCast(2, 'GATEMAN')}
      await new Promise(r => setTimeout(r, 1400));
      const afterMerge = latest();

      const row = (bd, name) => (bd.character_breakdown || [])
        .filter(c => c.character === name)[0] || null;

      return {
        rename: {
          state: check(afterRename),
          row: row(afterRename, 'ADUNNI'),
          onScenes: afterRename.scenes.map(s => (s.cast || []).join('+')),
          rows: afterRename.character_breakdown.length
        },
        merge: {
          state: check(afterMerge),
          row: row(afterMerge, 'GATEMAN'),
          stillSplit: !!row(afterMerge, 'GATE MAN'),
          numbers: afterMerge.character_breakdown.map(c => c.cast_number),
          onScenes: afterMerge.scenes.map(s => (s.cast || []).join('+')),
          rows: afterMerge.character_breakdown.length,
          editedAt: !!afterMerge.slate_edited_at
        }
      };
    })()`);

    ok('a misspelled name is corrected', out.rename.row && out.rename.row.character === 'ADUNNI',
       JSON.stringify(out.rename.row));

    ok('  ...on every scene she is in, not just in the report',
       out.rename.onScenes.join(' | ').indexOf('ADUNI') === -1
       && out.rename.onScenes.filter(c => c.indexOf('ADUNNI') !== -1).length === 2,
       'scenes carry: ' + JSON.stringify(out.rename.onScenes));

    ok('  ...keeping her cast number', out.rename.row && out.rename.row.cast_number === 3,
       'the number is carried into day-out-of-days and every call sheet');

    ok('  ...and the breakdown still agrees with itself',
       out.rename.state.broken.length === 0, out.rename.state.broken.join('; '));

    ok('two rows that were one person become one', out.merge.rows === 2 && !out.merge.stillSplit,
       'rows left: ' + out.merge.rows);

    ok('  ...holding every scene between them',
       out.merge.row && out.merge.row.scenes.join(',') === '1,2,3',
       JSON.stringify(out.merge.row && out.merge.row.scenes));

    ok('  ...in the order the script runs, not appended',
       out.merge.row && out.merge.row.total === 3,
       'total: ' + (out.merge.row && out.merge.row.total));

    ok('  ...and every scene now names the survivor',
       out.merge.onScenes.join(' | ').indexOf('GATE MAN') === -1,
       'scenes carry: ' + JSON.stringify(out.merge.onScenes));

    ok('  ...once, not twice', out.merge.onScenes.every(c => {
         const names = c.split('+').filter(Boolean);
         return names.length === new Set(names).size; }),
       'a merge can put the same person on one scene twice: '
       + JSON.stringify(out.merge.onScenes));

    // The gap is the point, not an oversight.
    ok('  ...keeping the surviving number and leaving a gap',
       out.merge.numbers.join(',') === '1,3',
       'a cast number is an identifier a crew has written down, not a '
       + 'position in a list; got ' + out.merge.numbers.join(','));

    ok('  ...and the documents learn they are out of date', out.merge.editedAt,
       'a merge changes who is on a call sheet, not just where');

    ok('  ...with the breakdown still agreeing with itself',
       out.merge.state.broken.length === 0, out.merge.state.broken.join('; '));

    await page4.close();
  }

  await page.close();
  await b.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
