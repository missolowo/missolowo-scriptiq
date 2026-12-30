// ── Clicking a sample document ──
//
// The sample PDFs look like the strongest thing on the homepage: signups
// that go on to start a breakdown went from 58% in October and November to
// 88% in December, after the samples were published on 28 November. Until
// today there was no record of anyone opening one that we could trust —
// the only trace went to GA4, which was measured on 29 December reporting
// 2 monthly active users against the database's 15.
//
// Two things have to be true at once here, and the second matters more:
// the open is recorded, AND the filmmaker still gets their PDF. A counter
// that costs somebody the document they clicked on is worse than no
// counter.

const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const p = require('path');
const ROOT = p.join(__dirname, '..');
const T = { '.html':'text/html','.css':'text/css','.js':'text/javascript',
            '.png':'image/png','.svg':'image/svg+xml','.pdf':'application/pdf' };

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

(async () => {
  const srv = http.createServer((rq, rs) => {
    const rel = decodeURIComponent(rq.url.split('?')[0]).replace(/^\/+/, '');
    const f = p.join(ROOT, rel || 'index.html');
    const o = f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile();
    rs.writeHead(o ? 200 : 404, { 'Content-Type': T[p.extname(f)] || 'text/plain' });
    rs.end(o ? fs.readFileSync(f) : 'x');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const O = 'http://127.0.0.1:' + srv.address().port;

  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
  await page.goto(O + '/index.html');
  await page.waitForTimeout(400);

  const out = await page.evaluate(() => {
    const beacons = [];
    const originalBeacon = navigator.sendBeacon;
    navigator.sendBeacon = function (url, blob) {
      beacons.push({ url: String(url), blob: blob });
      return true;
    };
    // GA4 is not loaded offline; stub it so siqTrack has something to call
    // and the handler runs the whole way through.
    const ga = [];
    window.gtag = function (kind, name, params) { ga.push({ kind, name, params }); };

    const links = [...document.querySelectorAll('[data-sample]')];
    const hrefs = links.map(a => a.getAttribute('href'));
    const types = links.map(a => a.getAttribute('data-sample'));

    // Click without letting the browser navigate away: this is about what
    // the handler does, and the default action is asserted separately.
    let defaultPrevented = null;
    links.forEach(a => {
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
      a.dispatchEvent(ev);
      if (defaultPrevented === null) defaultPrevented = ev.defaultPrevented;
    });

    navigator.sendBeacon = originalBeacon;
    return { count: links.length, hrefs, types, beacons: beacons.map(x => x.url),
             bodies: beacons.length, ga: ga.length, defaultPrevented };
  });

  ok('all three samples are on the page', out.count === 3, String(out.count));
  ok('  ...and they point at real PDFs',
     out.hrefs.every(h => /^\/docs\/sample-[a-z-]+\.pdf$/.test(h || '')),
     JSON.stringify(out.hrefs));
  ok('  ...each naming which document it is',
     out.types.join(',') === 'breakdown,schedule,callsheet', out.types.join(','));

  ok('clicking one sends a beacon', out.bodies === 3, String(out.bodies));
  ok('  ...to our own endpoint, not to an analytics domain',
     out.beacons.every(u => /\/\.netlify\/functions\/event$/.test(u)),
     JSON.stringify(out.beacons));
  ok('  ...and GA4 still fires alongside it', out.ga === 3,
     'Duet needs GA4 for channel attribution; this is a second destination, '
     + 'not a replacement');

  ok('the link is NOT prevented from opening', out.defaultPrevented === false,
     'counting a read is never worth costing somebody the document they '
     + 'clicked on');

  // sendBeacon, not fetch: the page is about to navigate to a PDF, and a
  // fetch in flight can be cancelled by that navigation. This is the
  // difference between a number that is low and a number that is wrong.
  const src = fs.readFileSync(p.join(ROOT, 'index.html'), 'utf8');
  const hook = src.slice(src.indexOf("closest('[data-sample]')"));
  ok('it uses sendBeacon rather than fetch',
     /navigator\.sendBeacon/.test(hook.slice(0, 1400))
     && !/fetch\(/.test(hook.slice(0, 1400)),
     'a fetch started as the browser navigates away can be cancelled, and '
     + 'the open is lost');
  ok('  ...guarded, so a browser without it still opens the PDF',
     /if \(navigator\.sendBeacon\)/.test(hook.slice(0, 1400)));
  ok('  ...and wrapped, so a throw cannot block the link',
     /try \{[\s\S]{0,400}sendBeacon[\s\S]{0,300}catch/.test(hook.slice(0, 1400)));

  // The PDFs have to actually be there. A sample link that 404s is worse
  // than no sample link, and these are the first thing a filmmaker sees.
  for (const h of out.hrefs) {
    const f = p.join(ROOT, h.replace(/^\//, ''));
    ok('the file behind ' + h.split('/').pop() + ' exists',
       fs.existsSync(f) && fs.statSync(f).size > 4000,
       fs.existsSync(f) ? fs.statSync(f).size + ' bytes' : 'missing');
  }

  // Findability: they were given search-result names on 28 November, and a
  // sitemap entry is what makes that work.
  const sitemap = fs.readFileSync(p.join(ROOT, 'sitemap.xml'), 'utf8');
  for (const h of out.hrefs) {
    ok('  ...and is in the sitemap', sitemap.includes(h.split('/').pop()),
       h);
  }

  await page.close(); await b.close(); srv.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
