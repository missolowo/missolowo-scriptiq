// The password toggle, rendered.
//
//   node tests/authui-browser.js
//
// auth-ui-probe asserts the markup, the attributes and the handler. None of
// that says whether the control LOOKS like a control. reset.html styles
// every <button> as a full-width gold block — correct for "Save my new
// password", absurd for a word that has to sit inside a field — so the
// toggle there depends entirely on overrides, and an override that loses
// renders as a second giant gold button covering the input. A text probe
// reading the CSS cannot tell. A browser can measure it.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const __p = require('path');
const ROOT = __p.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
                '.svg': 'image/svg+xml', '.png': 'image/png' };

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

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
  const b = await chromium.launch();

  for (const view of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'phone', width: 390, height: 844 }
  ]) {
    console.log('\nreset.html — ' + view.name);
    const page = await b.newPage({ viewport: { width: view.width, height: view.height } });
    await page.route('**', r =>
      r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
    await page.goto(ORIGIN + '/reset.html');
    await page.waitForLoadState('domcontentloaded');

    // The page opens on "this link is no longer valid" unless it arrives
    // with a live recovery token in the URL, so the form is hidden and
    // there is nothing to measure. Show it directly: the token flow is
    // Supabase's and has its own tests — what is under examination here is
    // whether the control renders and behaves once a real user has got
    // this far.
    await page.evaluate(() => {
      ['formWrap', 'doneWrap', 'badWrap'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.classList.toggle('hidden', id !== 'formWrap');
      });
    });

    const peek = page.locator('.pw-peek').first();
    const field = page.locator('#pw1');

    ok('the toggle is visible', await peek.isVisible());

    const pb = await peek.boundingBox();
    const fb = await field.boundingBox();

    // The override that matters. Full width here means the page's own
    // button rule won and the toggle is covering the input.
    ok('  ...and is a small control, not a full-width button',
       pb && fb && pb.width < fb.width * 0.5,
       pb && fb ? 'toggle ' + Math.round(pb.width) + 'px vs field '
                  + Math.round(fb.width) + 'px' : 'no box');

    ok('  ...sits inside the field, not below it',
       pb && fb && pb.y >= fb.y - 1 && pb.y + pb.height <= fb.y + fb.height + 1,
       pb && fb ? 'toggle y=' + Math.round(pb.y) + ' h=' + Math.round(pb.height)
                  + ', field y=' + Math.round(fb.y) + ' h=' + Math.round(fb.height) : 'no box');

    ok('  ...is big enough to tap (\u2265 40px tall)',
       pb && pb.height >= 40, pb ? Math.round(pb.height) + 'px' : 'no box');

    ok('  ...is not gold like the submit button',
       (await peek.evaluate(el => getComputedStyle(el).backgroundColor))
         === 'rgba(0, 0, 0, 0)',
       'background: ' + await peek.evaluate(el => getComputedStyle(el).backgroundColor));

    // The behaviour, end to end, in a real browser.
    await field.fill('correct horse battery');
    ok('the field starts masked',
       await field.getAttribute('type') === 'password');

    await peek.click();
    ok('tapping Show reveals it',
       await field.getAttribute('type') === 'text');
    ok('  ...and the label becomes Hide',
       (await peek.textContent()).trim() === 'Hide');
    ok('  ...and what was typed survives',
       await field.inputValue() === 'correct horse battery',
       'got: ' + JSON.stringify(await field.inputValue()));
    ok('  ...and the caret is at the end, not the start',
       await field.evaluate(el => el.selectionStart) === 'correct horse battery'.length,
       'caret at ' + await field.evaluate(el => el.selectionStart));

    await peek.click();
    ok('tapping again hides it',
       await field.getAttribute('type') === 'password');

    // The quiet catastrophe: a toggle that submits the form.
    const navigated = await page.evaluate(() => {
      let fired = false;
      document.getElementById('resetForm')
        .addEventListener('submit', () => { fired = true; }, { once: true });
      document.querySelector('.pw-peek').click();
      return fired;
    });
    ok('tapping the toggle does NOT submit the form', navigated === false,
       'a button in a form is type=submit unless told otherwise; the user '
       + 'taps Show and the form posts a half-typed password');

    ok('the two fields toggle independently',
       await page.locator('#pw2').getAttribute('type') === 'password',
       'pw2 should still be masked after only pw1 was touched');

    await page.screenshot({
      path: __p.join(ROOT, 'tests', 'out-authui-reset-' + view.name + '.png'),
      fullPage: true
    });
    await page.close();
  }

  await b.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
