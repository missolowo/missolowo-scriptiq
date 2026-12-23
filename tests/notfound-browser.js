// The 404 page, rendered in a real browser.
//
//   node tests/notfound-browser.js
//
// WHY THIS RUNS IN A BROWSER
//
// seo-probe asserts that the page exists, is noindex, and uses real design
// tokens. None of that tells you whether it LOOKS like Slate. The first
// draft of this page used --font-mono and --paper-dim, neither of which is
// a declared token, and that is the kind of mistake a browser catches and a
// sandbox never does: an unknown custom property is not an error, it falls
// back to the initial value, so the page renders in the browser's default
// serif at the browser's default colour and looks merely plain. A text
// probe reading the HTML would have found nothing wrong with it.
//
// It also checks phone width, because a 404 is disproportionately a phone
// page — it is what an old link in a WhatsApp group opens into.
// Served over HTTP, not file://, and that is not a detail. 404.html links
// its stylesheet as "/tokens.css" with a leading slash, which it MUST: a
// 404 is served at whatever path was asked for, so /a/b/c/typo renders this
// page, and a relative "tokens.css" would resolve to /a/b/c/tokens.css and
// find nothing. Under file:// that same leading slash points at the root of
// the filesystem, so the page loads unstyled and every colour and font
// assertion below reports a fault that does not exist in production. The
// first run of this file did exactly that.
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
  // The same thing Netlify does: serve a real file when there is one, and
  // answer 404 with 404.html when there is not.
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
    console.log('\n' + view.name + ' (' + view.width + '\u00d7' + view.height + ')');
    const page = await b.newPage({ viewport: { width: view.width, height: view.height } });

    // Nothing outside this repository. The workspace cannot reach Google's
    // fonts or analytics anyway, and a layout test that waits on the network
    // is a layout test that fails for the wrong reason. Fraunces will not
    // download here; the assertion below reads the declared family, which is
    // what tells us the token resolved.
    await page.route('**', route =>
      route.request().url().startsWith(ORIGIN) ? route.continue() : route.abort());

    // Asked for a path that does not exist, exactly as a stale link would.
    const res = await page.goto(ORIGIN + '/an/old/link/that/is/gone');
    await page.waitForLoadState('domcontentloaded').catch(() => {});

    ok('a path that does not exist answers 404',
       res && res.status() === 404,
       'status was ' + (res ? res.status() : 'none')
       + ' — a 200 here is the soft 404 this whole change exists to remove');

    // Nothing may stick out sideways. A horizontal scrollbar on a 404 is a
    // small thing that reads as a broken site, which is the opposite of what
    // this page is for.
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok('nothing overflows horizontally', overflow <= 1, 'overflows by ' + overflow + 'px');

    // The heading is the page. If it is clipped or invisible the page has
    // failed at its only job.
    const h1 = await page.locator('h1').first();
    ok('the heading is visible', await h1.isVisible());

    const box = await h1.boundingBox();
    ok('  ...and sits inside the viewport',
       box && box.x >= 0 && box.x + box.width <= view.width + 1,
       box ? 'x=' + Math.round(box.x) + ' w=' + Math.round(box.width) : 'no box');

    // The display face is how every other Slate page reads. If the token
    // resolved to nothing this is a default serif.
    const face = await h1.evaluate(el => getComputedStyle(el).fontFamily);
    ok('  ...in the Slate display face, not a browser default',
       /Fraunces/i.test(face),
       'computed font-family: ' + face);

    // Dark page, light text. An undeclared colour token renders as black on
    // black or near enough.
    const colours = await page.evaluate(() => {
      const body = getComputedStyle(document.body);
      const code = getComputedStyle(document.querySelector('.code'));
      return { bg: body.backgroundColor, text: body.color, code: code.color };
    });
    const dark = /rgb\((\d+), (\d+), (\d+)\)/.exec(colours.bg);
    ok('the page is dark, as the rest of the site is',
       dark && Number(dark[1]) + Number(dark[2]) + Number(dark[3]) < 180,
       'background: ' + colours.bg);

    ok('  ...and the text is not the same colour as the page',
       colours.text !== colours.bg,
       'text ' + colours.text + ' on ' + colours.bg);

    ok('the 404 marker carries the gold',
       colours.code !== colours.text && colours.code !== colours.bg,
       'marker ' + colours.code + ', body text ' + colours.text);

    // Three ways out, and on a phone each has to be reachable with a thumb.
    const links = page.locator('.links a');
    ok('three ways out', await links.count() === 3, 'found ' + await links.count());

    if (view.name === 'phone') {
      const heights = [];
      for (let i = 0; i < await links.count(); i++) {
        const bb = await links.nth(i).boundingBox();
        heights.push(bb ? Math.round(bb.height) : 0);
      }
      ok('  ...each tappable at phone width (\u2265 44px)',
         heights.every(h => h >= 44),
         'heights: ' + JSON.stringify(heights));
    }

    await page.screenshot({
      path: __p.join(ROOT, 'tests', 'out-404-' + view.name + '.png'),
      fullPage: true
    });
    await page.close();
  }

  await b.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
