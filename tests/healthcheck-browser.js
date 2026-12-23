// The Script Health Check, run in a real browser, on a real failure.
//
//   node tests/healthcheck-browser.js
//
// WHY THIS FILE EXISTS
//
// The panel scored the 14 December script 100, green, "Ready to break
// down", with no findings at all. By its own lights it was not wrong: every
// heading was read, every scene numbered, no duplicates, no variants. The
// script was fine. What was wrong was downstream — the flashback opened at
// scene 4 and ran to the end of the film, and that document told a 1st AD
// the whole picture needed period costume, hair and makeup.
//
// So the panel had nothing to say about the only thing that mattered. The
// filmmaker was told the script was ready, and it was the breakdown that
// was not.
//
// This runs in a browser rather than a sandbox because slateHealthCheck is
// the one function here that reaches half the file, and because the panel
// is what the filmmaker actually reads.
const { chromium } = require('playwright');
const __p = require('path');
const APP = 'file://' + __p.resolve(__dirname, '..', 'app.html');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

const build = hs => hs.map(([n, h]) =>
  'SCENE ' + n + '\n' + h + '\nAction for scene ' + n + '.\n').join('\n');

// The 14 December shapes, with its returns written the way it wrote them.
const RETURNS_READABLE = [
  [1, 'EXT. DESERT - DAY'], [2, 'EXT. DESERT - DAY'],
  [3, 'INT. TRANSCORP HILTON - NIGHT - FLASHBACK'],
  [4, 'INT. CAR - NIGHT - FLASHBACK'],
  [5, 'BACK TO SCENE:'],
  [6, 'EXT. DESERT - DAY'],
  [7, 'INT. MYSTICAL TENT BAR - EVENING - FLASHBACK'],
  [8, 'BACK TO DESERT SCENE:'],
  [9, 'EXT. DESERT - NIGHT']
];

// The same film with its returns gone: a flashback that never comes back.
const NO_RETURN = [
  [1, 'EXT. DESERT - DAY'], [2, 'EXT. DESERT - DAY'],
  [3, 'INT. TRANSCORP HILTON - NIGHT - FLASHBACK'],
  [4, 'INT. CAR - NIGHT - FLASHBACK'],
  [5, 'INT. BAR - NIGHT - FLASHBACK'],
  [6, 'INT. OKON HOUSE - DAY - FLASHBACK'],
  [7, 'EXT. ROADSIDE - DAY - FLASHBACK']
];

// An ordinary script. The panel must not invent a problem.
const PLAIN = [
  [1, 'EXT. DESERT - DAY'], [2, 'INT. OKON HOUSE - DAY'],
  [3, 'INT. BAR - NIGHT'], [4, 'EXT. ROADSIDE - DAY']
];

// Locations that merely sound like flashbacks. A filmmaker warned about
// flashbacks in a film that has none stops trusting the panel.
const INNOCENT_NAMES = [
  [1, 'INT. DREAM HOUSE - DAY'], [2, 'INT. MEMORY LANE CAFE - DAY'],
  [3, 'EXT. FANTASY ISLAND RESORT - DAY'], [4, 'INT. BACK TO BACK BAR - NIGHT'],
  [5, 'EXT. BACKYARD - LAGOS - NIGHT'], [6, 'INT. FLASHBACK BAR - NIGHT']
];

const flashbackFinding = r => (r.findings || [])
  .filter(f => /flashback/i.test(f.title));

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  await p.goto(APP, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => typeof window.slateHealthCheck === 'function',
                          { timeout: 20000 });
  const check = s => p.evaluate(t => window.slateHealthCheck(t), s);

  console.log('\nA flashback that never comes back is now named');
  {
    const r = await check(build(NO_RETURN));
    const f = flashbackFinding(r);
    ok('the panel says so', f.length === 1, JSON.stringify(r.findings));
    ok('  ...as a high finding, not a footnote',
       f.length === 1 && f[0].level === 'high',
       'this changes costume, hair and makeup for every scene after it');
    ok('  ...and the score stops being green',
       r.band !== 'green',
       'got ' + r.score + ' ' + r.band + ' — green over this is what happened on 14 December');
    ok('  ...counting the flashbacks, not guessing',
       f.length === 1 && /^5 flashbacks\b/.test(f[0].title),
       f.length ? f[0].title : '(no finding)');
  }

  console.log('\nAnd stays quiet everywhere it should');
  {
    const readable = await check(build(RETURNS_READABLE));
    ok('a script whose returns we can read is not warned about',
       flashbackFinding(readable).length === 0,
       JSON.stringify(readable.findings));
    ok('  ...and is still green',
       readable.band === 'green', readable.score + ' ' + readable.band);

    const plain = await check(build(PLAIN));
    ok('a script with no flashbacks at all is silent',
       flashbackFinding(plain).length === 0, JSON.stringify(plain.findings));

    const innocent = await check(build(INNOCENT_NAMES));
    ok('a Dream House is a house',
       flashbackFinding(innocent).length === 0,
       JSON.stringify(innocent.findings)
       + ' — slateSceneTypeFrom answers DREAM to "INT. DREAM HOUSE - DAY", '
       + 'which is why the count uses its own narrow reader');
  }

  console.log(errs.length ? '\npage errors: ' + errs.join(' | ')
                          : '\nno page errors');
  if (errs.length) fail++;
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  await b.close();
  process.exit(fail ? 1 : 0);
})();
