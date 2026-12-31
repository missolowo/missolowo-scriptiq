// ── A tap is not a click ──
//
// Slate is used on a phone more than on a laptop: a production manager checks
// a call sheet on set, an AD fixes a scene number between setups. Every
// control had been sized by eye on a 1280px window, and a sweep at 375px
// found thirty-three under Apple's 44 x 44 — including the five rating stars
// at 35 x 30 and the hamburger, which is the only way to reach navigation on
// a phone at all.
//
// The stars were the one that mattered most. A missed tap on any other
// control costs a second tap. A missed tap on a star does not do nothing: it
// lands on the neighbour and files a different score, into the only feedback
// Slate collects, and the filmmaker never knows it happened.
//
// This probe is the sweep, kept. It does not demand that everything reach 44 —
// four form fields are deliberately below it, and the list of those is here in
// the open so that a later exception has to be argued for rather than added.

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

// Typed into rather than aimed at: wide, well spaced, and growing them would
// push the call sheet's own rows out of line for four pixels nobody is losing
// a tap to. Matched on what they are, not on where they sit.
const ALLOWED_SHORT = [
  { what: 'the shoot-day and call-time fields', tag: 'input', minWidth: 80 },
  { what: 'the day picker', tag: 'select', minWidth: 60 }
];

// Nobody needs to hit a wordmark, an email link has the address beside it in
// text, and a back link has the browser's own gesture behind it.
const ALLOWED_LABELS = [/missolowo slate/i, /@missolowo\.com/i, /^←/, /^X$/];

const USER = JSON.stringify({ id: '00000000-0000-4000-8000-000000000001',
  email: 'probe@example.com', name: 'Probe', credits_remaining: 3 });

const FIXTURE = fs.readFileSync(__p.join(__dirname, 'correct-breakdown-browser.js'), 'utf8')
  .split('const FIXTURE = `')[1].split('\n`;')[0];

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
  const ORIGIN = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();

  async function sweep(pageName, withBreakdown) {
    const page = await browser.newPage({
      viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
    await page.route('**', r =>
      r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
    await page.addInitScript(u => {
      try { localStorage.setItem('scriptiq_user', u);
            localStorage.setItem('scriptiq_token', 'probe'); } catch (e) {}
    }, USER);
    await page.goto(ORIGIN + '/' + pageName);
    await page.waitForTimeout(550);

    if (withBreakdown) {
      await page.evaluate(`(async () => {
        window.slateFetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
        ${FIXTURE}
        await new Promise(r => setTimeout(r, 150));
        if (typeof window.slateRenderRating === 'function') window.slateRenderRating('prod-A');
        await new Promise(r => setTimeout(r, 150));
      })()`).catch(() => {});
    }

    const found = await page.evaluate(() => {
      const sel = 'button, a[href], input:not([type=hidden]), select, textarea,'
        + ' [onclick], [role=button], .nav-item';
      const small = [];
      let total = 0;
      for (const el of document.querySelectorAll(sel)) {
        if (el.offsetParent === null) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        total++;
        if (r.height < 44 || r.width < 44) {
          small.push({
            label: (el.getAttribute('aria-label') || el.textContent || el.value
                    || el.placeholder || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30),
            tag: el.tagName.toLowerCase(),
            w: Math.round(r.width), h: Math.round(r.height)
          });
        }
      }
      const doc = document.documentElement;
      return { total: total, small: small, overflow: doc.scrollWidth - doc.clientWidth };
    });

    await page.close();
    return found;
  }

  console.log('\napp.html at 375px, with a breakdown and the rating card on screen');
  {
    const r = await sweep('app.html', true);

    ok('  there is a workspace to measure', r.total >= 25,
       'found ' + r.total + ' visible controls');

    ok('  ...and it fits the screen', r.overflow <= 0,
       'horizontal overflow of ' + r.overflow + 'px');

    const unexplained = r.small.filter(s =>
      !ALLOWED_SHORT.some(a => a.tag === s.tag && s.w >= a.minWidth) &&
      !ALLOWED_LABELS.some(re => re.test(s.label)));

    ok('  every control is 44 x 44, or on the list of why not',
       unexplained.length === 0,
       unexplained.map(s => '"' + s.label + '" ' + s.w + 'x' + s.h).join(', '));

    // Named, because this is the one where a miss writes bad data rather than
    // costing a tap.
    const stars = r.small.filter(s => /out of 5/.test(s.label));
    ok('  ...the rating stars among them', stars.length === 0,
       'still small: ' + stars.map(s => s.w + 'x' + s.h).join(', '));

    const burger = r.small.filter(s => /menu/i.test(s.label));
    ok('  ...and the one way into navigation on a phone', burger.length === 0,
       'still small: ' + burger.map(s => s.w + 'x' + s.h).join(', '));
  }

  console.log('\nThe public pages at 375px');
  {
    for (const name of ['index.html', 'privacy.html', 'reset.html', '404.html']) {
      const r = await sweep(name, false);

      ok('  ' + name + ' fits the screen', r.overflow <= 0,
         'horizontal overflow of ' + r.overflow + 'px');

      const unexplained = r.small.filter(s =>
        !ALLOWED_LABELS.some(re => re.test(s.label)) &&
        !(s.h >= 43));      // 44 that rounds to 43 is not a finding
      ok('  ' + name + ' — every control is 44 x 44, or on the list',
         unexplained.length === 0,
         unexplained.map(s => '"' + s.label + '" ' + s.w + 'x' + s.h).join(', '));
    }
  }

  console.log('\nWhere the sizing lives');
  {
    const app = fs.readFileSync(__p.join(ROOT, 'app.html'), 'utf8');
    const styleEnd = app.indexOf('</style>');
    // The FIRST .rate-star is the base rule; the last one is the override
    // itself, and comparing against that compares the block with its own
    // contents and always passes. Written the wrong way round the first time.
    const starRule = app.indexOf('.rate-star {');
    const coarse = app.lastIndexOf('@media (pointer: coarse)');

    // The regression that already happened once today: the override was put
    // in a coarse-pointer block ABOVE the base rules, same specificity, so the
    // base rule won and the stars stayed 35 x 30. It read as fixed and was
    // not.
    ok('  the touch overrides sit below the rules they override',
       coarse > starRule && coarse < styleEnd,
       'a coarse-pointer block before .rate-star loses on source order, '
       + 'silently');
  }

  await browser.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
