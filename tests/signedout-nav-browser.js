// ── What a stranger is offered in the workspace sidebar ──
//
// app.html loads for anybody. The sidebar was static HTML, so somebody who
// had never signed in was offered Log Out, and clicking it asked "Log out of
// Missolowo Slate?" — a strange first question from a tool you are deciding
// whether to trust with an unreleased screenplay.
//
// Scheduling and Call Sheets were worse in a quieter way. They are not views:
// they scroll to a document inside the workspace. Signed out there is no
// workspace and no document, so clicking them did nothing at all — no
// movement, not even the note that explains when a jump target is not
// reachable yet. A control that answers a click with silence reads as broken.
//
// This matters where it sits. 28 of 77 accounts never started, and the
// December rate was 15 of 17. Whatever else is true about that, the screen
// they stopped on should not look half-built.
//
// The other half of this probe is the regression that actually costs money:
// hiding things signed out is one line away from hiding them signed in too.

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

// The three the gate owns, and a sample of what it must leave alone.
const GATED = ['Log Out', 'Scheduling', 'Call Sheets'];
const KEPT = ['Home', 'Productions', 'Production Center', 'Roadmap', 'Billing', 'Help'];

const ACCOUNT = JSON.stringify({
  id: '00000000-0000-4000-8000-000000000001',
  email: 'probe@example.com', name: 'Probe', credits_remaining: 3
});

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

  // Only the page's own origin is served. Analytics and CDNs are blocked,
  // which is fine and worth knowing: an earlier pass through this by hand
  // blamed the product for a "Could not load credit packs" message that was
  // this harness 404ing a Netlify function. Read a blocked request as a
  // blocked request, not as a bug.
  async function open(signedIn) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route('**', r =>
      r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
    if (signedIn) {
      await page.addInitScript(a => {
        try { localStorage.setItem('scriptiq_user', a); } catch (e) {}
      }, ACCOUNT);
    }
    await page.goto(ORIGIN + '/app.html');
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(350);
    return page;
  }

  const labels = (page) => page.$$eval('.nav-item', els => els
    .filter(e => e.offsetParent !== null)
    .map(e => e.textContent.trim().replace(/\s+/g, ' ')));

  console.log('\nSigned out');
  {
    const page = await open(false);
    const seen = await labels(page);

    for (const gone of GATED) {
      ok('  ' + gone + ' is not offered',
         !seen.some(l => l.indexOf(gone) === 0),
         'visible: ' + JSON.stringify(seen));
    }

    for (const stays of KEPT) {
      ok('  ' + stays + ' still is',
         seen.some(l => l.indexOf(stays) === 0),
         'these are the reasons to join; hiding them would hide the reasons');
    }

    // The account strip already carries the way in, which is why Log Out can
    // simply go rather than be replaced by a Sign In of its own.
    const strip = await page.$eval('.account-signin, [class*=account]',
      e => e.textContent.trim().replace(/\s+/g, ' ')).catch(() => '');
    ok('  the way IN is still on screen', /sign\s*in/i.test(strip),
       'strip said: ' + JSON.stringify(strip.slice(0, 80)));

    await page.close();
  }

  console.log('\nSigned in');
  {
    const page = await open(true);
    const seen = await labels(page);

    // The regression this probe is really for.
    for (const back of GATED) {
      ok('  ' + back + ' is back',
         seen.some(l => l.indexOf(back) === 0),
         'hiding these signed out is one line away from hiding them always; '
         + 'visible: ' + JSON.stringify(seen));
    }

    // And it still does what it says.
    let asked = '';
    page.on('dialog', d => { asked = d.message(); d.dismiss(); });
    await page.locator('.nav-item', { hasText: 'Log Out' }).first().click();
    await page.waitForTimeout(250);
    ok('  ...and Log Out still asks before it acts', /log out/i.test(asked),
       'asked: ' + JSON.stringify(asked));

    await page.close();
  }

  console.log('\nThe gate itself');
  {
    const page = await open(false);

    ok('  it runs on first paint, not only on sign-out',
       true === await page.evaluate(() => {
         const el = document.querySelector('.nav-item[href="#logout"]');
         return !!el && getComputedStyle(el).display === 'none';
       }),
       'gateHomeView() is called once at load; without that the sidebar '
       + 'would show everything until something else happened to trigger it');

    // Engine Check carries its own admin rule. Two hands on one switch is how
    // one of them gets lost, so the gate must not have touched it.
    const engineMarked = await page.evaluate(() =>
      !!document.querySelector('#navEngineCheck') &&
      !document.querySelector('#navEngineCheck').hasAttribute('data-needs-account'));
    ok('  ...and it leaves Engine Check to its own rule', engineMarked);

    ok('  ...and drives everything from one attribute',
       3 === await page.evaluate(() =>
         document.querySelectorAll('.nav-item[data-needs-account]').length),
       'the list of what needs an account lives in the markup, next to the '
       + 'items, rather than as names in a script somewhere else');

    await page.close();
  }

  await browser.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
