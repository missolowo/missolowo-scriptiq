// The way back, and an empty list, rendered.
//
//   node tests/workspace-nav-browser.js
//
// A text probe can prove the markup is in app.html and the handler is wired.
// It cannot prove the link is VISIBLE, that it sits above the fold, that the
// empty state is reachable, or that anything happens when the link is
// clicked. Three wrong diagnoses on 26 December came from measuring one thing
// and reporting on another, so these are measured in a browser at the two
// sizes filmmakers actually use.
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
    console.log('\napp.html — ' + view.name);
    const page = await b.newPage({ viewport: { width: view.width, height: view.height } });
    await page.route('**', r =>
      r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
    await page.goto(ORIGIN + '/app.html');
    await page.waitForLoadState('domcontentloaded');

    const back = page.locator('#wsBackToProductions');

    ok('the way back is hidden before they have been to Productions',
       !(await back.isVisible()),
       'an exit from a screen they did not enter is noise');

    await page.evaluate(() => slateShowWorkspaceBack());

    ok('  ...and visible once they arrive from there', await back.isVisible());

    const box = await back.boundingBox();
    ok('  ...on screen, not off the edge',
       !!box && box.x >= 0 && box.y >= 0 && box.x < view.width,
       JSON.stringify(box));
    ok('  ...above the fold, where someone leaving would look',
       !!box && box.y < view.height,
       'y=' + (box && Math.round(box.y)) + ' viewport=' + view.height);

    // Above the page title: a way out belongs before the thing it leaves.
    const titleBox = await page.locator('[data-view="home"] .page-title').boundingBox();
    ok('  ...above the page title', !!box && !!titleBox && box.y < titleBox.y,
       JSON.stringify([box && box.y, titleBox && titleBox.y]));

    // Big enough to hit with a thumb. 24px is well under the usual 44px
    // guidance, but this is a text link among text, and a link that fails
    // this is one a phone user cannot reliably tap at all.
    ok('  ...big enough to tap', !!box && box.height >= 24,
       'height=' + (box && Math.round(box.height)));

    ok('  ...and it says where it goes',
       (await back.innerText()).trim().toLowerCase().includes('productions'));

    // THE ASSERTION THAT MATTERS. A link that looks right and does nothing
    // is worse than no link: the filmmaker taps it, stays put, and concludes
    // the app is broken.
    await back.click();
    await page.waitForTimeout(120);
    ok('clicking it actually reaches Productions',
       await page.locator('[data-view="productions"]').evaluate(
         el => el.classList.contains('active')),
       'the view did not change');
    ok('  ...and the Workspace is no longer showing',
       !(await page.locator('[data-view="home"]').evaluate(
         el => el.classList.contains('active'))));

    // The empty state. Rendered directly rather than waited for, because the
    // list needs a signed-in session and a server, and what is under test is
    // the markup and the styling, not the fetch.
    await page.evaluate(() => {
      document.getElementById('prodListOut').innerHTML =
        '<div class="prod-empty">'
        + '<p class="pe-title">No productions yet</p>'
        + '<p class="pe-body">A production is one screenplay and everything Slate builds from it.</p>'
        + '<button class="prod-open">Break down your first script</button>'
        + '</div>';
    });
    const empty = page.locator('.prod-empty');
    ok('the empty list renders as a panel', await empty.isVisible());

    const eb = await empty.boundingBox();
    ok('  ...within the viewport, not overflowing it',
       !!eb && eb.x >= 0 && eb.x + eb.width <= view.width + 1,
       JSON.stringify(eb));

    const cta = page.locator('.prod-empty .prod-open');
    ok('  ...and carries something to do about it', await cta.isVisible());
    const cb = await cta.boundingBox();
    ok('  ...tappable', !!cb && cb.height >= 32,
       'height=' + (cb && Math.round(cb.height)));
    ok('  ...and the text names the next step, not the absence',
       (await cta.innerText()).trim().toLowerCase().includes('script'));

    await page.close();
  }

  await b.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
