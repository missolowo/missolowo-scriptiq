// ── How long a line of Slate's own writing is ──
//
// The Help, Roadmap and Settings views carry the only prose Slate asks a
// filmmaker to read: what order things happen in, what is being built, what
// her account says. Typography's comfortable range is about 45 to 75
// characters a line; past 80 the eye loses its place coming back to the start
// of the next line, and the Roadmap's opening paragraph was running to 200.
//
// THE REASON THIS PROBE MEASURES RATHER THAN CONVERTS
//
// Three different things get called "a character" here and they disagree by
// up to 60%:
//
//   - 0.5em per character, the usual rule of thumb. Under-reports badly in
//     this face.
//   - the CSS ch unit, which is the advance width of the digit zero — wider
//     than an average lowercase letter, so 62ch laid out as 92 real
//     characters.
//   - the actual average advance of the actual words on the page.
//
// Only the third is the thing a reader experiences, and it is the one checked
// here: the paragraph's own text is laid out unwrapped in its own font, and
// the average advance that gives is divided into the element's width.
//
// Using the rule of thumb instead is what produced a wrong diagnosis: Help
// and Settings read as 45 characters a line and alarming, were really 52-59
// and fine, and the "fix" for them pushed the real figure to 86-97. The
// baseline had to be measured before the change to find that out.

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

const USER = JSON.stringify({ id: '00000000-0000-4000-8000-000000000001',
  email: 'probe@example.com', name: 'Probe', credits_remaining: 3 });

// 45 is the floor of comfortable. 80 rather than 75 at the top, because one
// line of a five-paragraph page sitting slightly long is not worth a failing
// build; 92 and 200 are, and were.
const FLOOR = 45, CEILING = 80;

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

  // 1280 is a laptop, 1600 a desk monitor, 1920 what the grid stops growing
  // at. Three widths because the fault was width-dependent in both
  // directions: a column that narrowed as the window grew, and a full-width
  // card that did not stop growing at all.
  for (const width of [1280, 1600, 1920]) {
    console.log('\nThe reading, at ' + width + 'px');

    const page = await browser.newPage({ viewport: { width: width, height: 1000 } });
    await page.route('**', r =>
      r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
    await page.addInitScript(u => {
      try { localStorage.setItem('scriptiq_user', u); } catch (e) {}
    }, USER);
    await page.goto(ORIGIN + '/app.html');
    await page.waitForTimeout(450);

    for (const view of ['help', 'roadmap', 'settings']) {
      const m = await page.evaluate(v => {
        document.querySelectorAll('.view').forEach(x => x.classList.remove('active'));
        const root = document.querySelector('[data-view="' + v + '"]');
        if (!root) return null;
        root.classList.add('active');

        const paras = [...root.querySelectorAll('p, li')]
          .filter(e => e.offsetParent && e.children.length === 0
                       && e.textContent.trim().length > 80);
        if (!paras.length) return { paras: 0 };

        const cpl = paras.map(e => {
          const probe = document.createElement('span');
          probe.style.cssText =
            'position:absolute;visibility:hidden;white-space:nowrap;left:-9999px';
          probe.style.font = getComputedStyle(e).font;
          probe.textContent = e.textContent.trim();
          document.body.appendChild(probe);
          const avg = probe.getBoundingClientRect().width / probe.textContent.length;
          probe.remove();
          return { n: Math.round(e.getBoundingClientRect().width / avg),
                   cls: e.className || e.tagName.toLowerCase() };
        });
        return { paras: paras.length,
                 worst: cpl.reduce((a, b) => (b.n > a.n ? b : a)),
                 best: cpl.reduce((a, b) => (b.n < a.n ? b : a)) };
      }, view);

      ok('  ' + view + ' has prose to measure', m && m.paras >= 1,
         'found ' + (m ? m.paras : 0) + ' paragraphs');

      if (m && m.paras) {
        ok('    no line runs long', m.worst.n <= CEILING,
           m.worst.cls + ' at ' + m.worst.n + ' characters — past about 80 the '
           + 'eye loses the start of the next line');
        ok('    and none is cramped', m.best.n >= FLOOR,
           m.best.cls + ' at ' + m.best.n + ' characters');
      }
    }

    await page.close();
  }

  console.log('\nWhat the stylesheet promises');
  {
    const app = fs.readFileSync(__p.join(ROOT, 'app.html'), 'utf8');

    // A bare minimum wider than a narrow phone's container overflows the grid
    // sideways. min() costs nothing and removes the whole class of fault.
    ok('  the card grid cannot overflow a narrow phone',
       /\.sv-grid \{[^}]*minmax\(min\(100%, \d+px\), 1fr\)/.test(app),
       'minmax with a bare pixel minimum overflows when the container is '
       + 'narrower than one column');

    // These caps were set by measuring the rendered result, and a later editor
    // reading "50ch" would reasonably assume it means fifty characters. It
    // does not, and the comment above it says so.
    ok('  ...and the measure caps say they were measured',
       /Measured, not\s*\n?\s*converted\./.test(app)
       || /measurement says is right/.test(app),
       'the ch unit is not a character; without the note the next person '
       + 'converts instead of measuring');
  }

  await browser.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
