// ── Logging out has to actually log out ──
//
// The handler removed scriptiq_user, the display record the sidebar reads,
// and nothing else. The screen said signed out, and on the disk were the
// access token, the refresh token that mints more of them, the scene
// breakdown of somebody's film, the schedule built from it, the production
// details and any interrupted run.
//
// slateSession.clear() already did the token half correctly. It was only
// ever called when a token refresh failed after a 401. The button never
// called it.
//
// Where Slate is used decides how much that matters: one laptop in a
// production office, a cybercafé, a machine borrowed for an afternoon.
// Somebody taps Log Out to hand it over, and both the key to the account and
// an unreleased film's breakdown stay behind — and the documents do not even
// need the token, they are in localStorage.
//
// The privacy page says a screenplay is used for one thing and is not kept.
// This probe is that sentence, checked.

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

// Everything a signed-in session leaves on the machine. Written in before
// the page loads, so this is the state a real filmmaker's laptop is in when
// she reaches for Log Out.
const SEEDED = {
  scriptiq_user: JSON.stringify({ id: '00000000-0000-4000-8000-000000000001',
    email: 'probe@example.com', name: 'Probe', credits_remaining: 3 }),
  scriptiq_token: 'probe-access-token',
  scriptiq_refresh: 'probe-refresh-token',
  slate_breakdown: JSON.stringify({ title: 'A Film', scenes: [] }),
  slate_schedule: JSON.stringify({ schedule: [] }),
  slate_resume: JSON.stringify({ stage: 'breakdown' }),
  slate_last_payment_ref: 'ref_probe',
  'slate_production_details:abc': JSON.stringify({ director: 'Someone' }),
  'slate_rated:abc': '1',
  slate_welcome_seen: '1'
};

const MUST_GO = ['scriptiq_user', 'scriptiq_token', 'scriptiq_refresh',
  'slate_breakdown', 'slate_schedule', 'slate_resume', 'slate_last_payment_ref',
  'slate_production_details:abc', 'slate_rated:abc'];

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

  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  // The revoke call is the one request allowed out, and it is captured rather
  // than sent: the point is that it is made, with the token, before the token
  // is forgotten.
  const revokes = [];
  await page.route('**', r => {
    const url = r.request().url();
    if (url.startsWith(ORIGIN)) return r.continue();
    if (url.indexOf('/auth/v1/logout') !== -1) {
      revokes.push({ url: url, auth: r.request().headers()['authorization'] || '' });
      return r.fulfill({ status: 204, body: '' });
    }
    return r.abort();
  });

  await page.addInitScript(seed => {
    try { Object.keys(seed).forEach(k => localStorage.setItem(k, seed[k])); } catch (e) {}
  }, SEEDED);

  await page.goto(ORIGIN + '/app.html');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(450);

  console.log('\nBefore');
  {
    const before = await page.evaluate(() => Object.keys(localStorage).sort());
    ok('the machine is carrying a whole session',
       MUST_GO.every(k => before.indexOf(k) !== -1),
       'seeded: ' + JSON.stringify(before));
  }

  console.log('\nLog Out');
  {
    let asked = '';
    page.on('dialog', d => { asked = d.message(); d.accept(); });
    await page.locator('.nav-item', { hasText: 'Log Out' }).first().click();
    await page.waitForTimeout(500);

    ok('  it asks first', /log out/i.test(asked), 'asked: ' + JSON.stringify(asked));

    const after = await page.evaluate(() => Object.keys(localStorage).sort());

    // Named one at a time. A single "nothing is left" assertion tells you it
    // failed and not which key somebody forgot.
    for (const key of MUST_GO) {
      ok('  ' + key + ' is gone', after.indexOf(key) === -1,
         'left behind: ' + JSON.stringify(after));
    }

    ok('  ...and the device note is deliberately kept',
       after.indexOf('slate_welcome_seen') !== -1,
       'it is about this device, carries nothing personal, and clearing it '
       + 'would greet the same person again on their own laptop');

    ok('  ...and the sidebar agrees', !(await page
         .locator('.nav-item', { hasText: 'Log Out' }).first().isVisible()),
       'the gate and the sign-out have to reach the same conclusion');
  }

  console.log('\nThe session is revoked at the source too');
  {
    ok('  Supabase is asked to end the session', revokes.length === 1,
       'clearing localStorage removes THIS copy of the refresh token, not a '
       + 'copy already taken; got ' + revokes.length + ' call(s)');

    ok('  ...carrying the token it is revoking',
       revokes.length === 1 && revokes[0].auth === 'Bearer probe-access-token',
       'sent: ' + JSON.stringify(revokes[0] && revokes[0].auth));

    ok('  ...for this device only',
       revokes.length === 1 && /scope=local/.test(revokes[0].url),
       'global would also sign her out on her phone, which is not what Log '
       + 'Out on this laptop offered to do');
  }

  console.log('\nAnd it works with no network at all');
  {
    const offline = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await offline.route('**', r => r.request().url().startsWith(ORIGIN)
      ? r.continue() : r.abort());          // the revoke call will fail
    await offline.addInitScript(seed => {
      try { Object.keys(seed).forEach(k => localStorage.setItem(k, seed[k])); } catch (e) {}
    }, SEEDED);
    await offline.goto(ORIGIN + '/app.html');
    await offline.waitForTimeout(400);
    offline.on('dialog', d => d.accept());
    await offline.locator('.nav-item', { hasText: 'Log Out' }).first().click();
    await offline.waitForTimeout(400);

    const after = await offline.evaluate(() => Object.keys(localStorage).sort());
    ok('  a failed revoke still clears the machine',
       MUST_GO.every(k => after.indexOf(k) === -1),
       'a filmmaker on bad hotel wifi must still be able to sign out; '
       + 'left behind: ' + JSON.stringify(after));
    await offline.close();
  }

  await browser.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
