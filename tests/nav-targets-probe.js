// ── Every item in the rail must lead somewhere ──
//
// Roadmap, Settings and Help sat in the sidebar footer for months as
// <a href="#roadmap"> and so on, with no matching [data-view]. The nav
// handler looks the view up and returns when there is none — before
// preventDefault() — so clicking them did nothing whatsoever: no view
// change, no highlight, not even a scroll. Three items that looked like
// destinations and were not.
//
// The rule was already written in app.html, above the commented-out Scripts
// and Exports entries:
//
//     A nav item that leads nowhere is a bug, not a roadmap — the Coming
//     Soon cards are how we show what is planned.
//
// The main rail was audited against it. The footer never was, and nothing
// in the suite would have said so. This probe is that audit, run every time.
//
// It reads the markup rather than a browser, so it is fast enough to sit in
// the main suite and catches the fault at the moment someone adds the item,
// not after a deploy.

const fs = require('fs');
const path = require('path');

const APP = path.join(__dirname, '..', 'app.html');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

console.log('\nEvery item in the rail leads somewhere');
{
  const raw = fs.readFileSync(APP, 'utf8');

  // Commented-out markup is not in the page. Scripts and Exports live inside
  // an HTML comment precisely because their views do not exist yet, so if
  // this strip ever stopped working they would (correctly) fail below — which
  // is a convenient proof that the stripping itself is doing something.
  const live = raw.replace(/<!--[\s\S]*?-->/g, '');

  const views = new Set(
    [...live.matchAll(/data-view="([a-z-]+)"/g)].map(m => m[1])
  );

  // #logout is not a view: it has its own click handler that asks for
  // confirmation and signs the filmmaker out. It is the one legitimate
  // nav href with no view behind it, and it is listed here by name so
  // that adding a second such exception has to be a deliberate act.
  const HANDLED_WITHOUT_A_VIEW = new Set(['logout']);

  const items = [...live.matchAll(
    /<a[^>]*class="nav-item[^"]*"[^>]*href="#([a-z-]+)"/g
  )].map(m => m[1]);

  // Guard the guard. If the markup is ever restructured so this regex stops
  // matching, every assertion below would pass on an empty list and the probe
  // would go quiet instead of failing — which is exactly how four probes
  // vanished from the suite total this week.
  ok('the rail is actually being read', items.length >= 6,
     items.length + ' nav hrefs found');
  ok('the views are actually being read', views.size >= 4,
     [...views].join(', '));

  const dead = [...new Set(items)].filter(
    t => !views.has(t) && !HANDLED_WITHOUT_A_VIEW.has(t)
  );
  ok('every nav item leads somewhere', dead.length === 0,
     dead.length ? 'leads nowhere: ' + dead.join(', ') : '');

  // The three that were dead, named one by one, so a regression says which.
  for (const t of ['help', 'roadmap', 'settings']) {
    ok('#' + t + ' has a view', views.has(t));
  }

  // Scheduling and Call Sheets are steps inside the Workspace rather than
  // views of their own. They are allowed to point at #home, but only while
  // they carry the data-jump that makes them travel — without it they are
  // back to moving the highlight and nothing else.
  const steps = [...live.matchAll(/<a[^>]*class="nav-item nav-step"[^>]*>/g)]
    .map(m => m[0]);
  ok('both in-page steps are marked as steps', steps.length === 2,
     steps.length + ' found');
  for (const s of steps) {
    ok('a step carries a jump target', /data-jump="ws[A-Za-z]+"/.test(s),
       s.slice(0, 80));
    ok('  ...and points at the view it lives in', /href="#home"/.test(s));
  }

  // The commented-out pair must stay commented out until their views exist.
  // If someone restores them without the view, the first assertion above
  // catches it; this says plainly which two to look at.
  for (const t of ['scripts', 'exports']) {
    ok('#' + t + ' is not in the live rail', !items.includes(t),
       'restore it only once its view exists');
  }
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
