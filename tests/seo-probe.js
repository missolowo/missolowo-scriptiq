// What search engines are allowed to see, and what they are told to forget.
//
// Two of these are ordinary hygiene. One of them is the reason the file
// exists.
//
// For most of Slate's life every URL that was not a real file answered
// 200 OK and served the homepage. That is the single-page-app redirect
// pattern, and it is correct for an app that routes on paths — Slate never
// has. So /anything-at-all returned the homepage, successfully, and a
// search engine reads a successful response carrying homepage content as a
// soft 404: an unlimited supply of URLs that duplicate the homepage, and
// crawl budget spent on pages that do not exist. Nothing reports this. It
// does not show up as an error anywhere, because by construction every
// response was a success.
//
// The assertion that matters most here is the smallest one: that the
// HOMEPAGE is not noindexed. Getting a noindex onto index.html would be a
// one-line mistake, it would read as tidy in review, and the first symptom
// would be the site disappearing from search weeks later with no error in
// any log. The other pages are kept out on purpose; the homepage must never
// join them by accident.
const __p = require('path');
const fs = require('fs');
const ROOT = __p.resolve(__dirname, '..');
const read = f => fs.readFileSync(__p.join(ROOT, f), 'utf8');

const TOML = read('netlify.toml');
const ROBOTS = read('robots.txt');
const SITEMAP = read('sitemap.xml');
const INDEX = read('index.html');
const APP = read('app.html');
const RESET = read('reset.html');
const NOTFOUND = read('404.html');
const TOKENS = read('tokens.css');

// Comments explain these rules, often by quoting the thing we no longer do
// ("this used to be status = 200"). Scanning them finds our own reasoning
// and reports it as the fault it describes. Strip whole-line commentary
// first — the same trick codeOnly() plays in the other probes.
const codeOnly = src => src.split('\n')
  .filter(l => !/^\s*(#|\/\/|\*|\/\*|<!--)/.test(l))
  .join('\n');

const TOML_CODE = codeOnly(TOML);
const ROBOTS_CODE = codeOnly(ROBOTS);

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// ── The catch-all ────────────────────────────────────────────────────────
console.log('\nA path that is not a file is not a page');

// Netlify applies redirects in file order, so "above" and "below" are the
// whole mechanism. Compare positions in the code, not the commentary.
const atCatchAll = TOML_CODE.indexOf('to = "/404.html"');
const atFileServe = TOML_CODE.indexOf('to = "/:splat"');
const atPaySuccess = TOML_CODE.indexOf('from = "/payment-success"');

ok('the catch-all answers 404, not 200',
   /to = "\/404\.html"\s*\n\s*status = 404/.test(TOML_CODE),
   'a 200 that carries homepage content at every unknown URL is a soft 404; '
   + 'found: ' + JSON.stringify((TOML_CODE.match(/status = \d+/g) || [])));

ok('  ...and nothing still rewrites unknown paths to the homepage',
   !/to = "\/index\.html"\s*\n\s*status = 200\s*\n\s*force/.test(TOML_CODE)
   && TOML_CODE.indexOf('from = "/*"\n  to = "/index.html"') === -1,
   'the old SPA catch-all is back');

ok('real files are still served, because that rule sits above the catch-all',
   atFileServe !== -1 && atCatchAll !== -1 && atFileServe < atCatchAll,
   'a 404 catch-all placed first swallows every real file on the site');

ok('/payment-success still resolves, because its rule sits above the catch-all',
   atPaySuccess !== -1 && atPaySuccess < atCatchAll,
   'a filmmaker returning from Paystack would land on a 404');

ok('404.html is a real page and not a stub',
   /<h1[^>]*>/.test(NOTFOUND) && NOTFOUND.length > 1200,
   'Netlify needs the file to exist for the 404 status to carry a page');

// ── What is indexed, and what is not ─────────────────────────────────────
console.log('\nWhat search engines are told');

const robotsTag = src => {
  const m = src.match(/<meta\s+name=["']robots["']\s+content=["']([^"']+)["']/i);
  return m ? m[1].toLowerCase() : null;
};

ok('the Workspace is noindex',
   /noindex/.test(robotsTag(APP) || ''),
   'app.html needs an account; a thin sign-in page competing with the '
   + 'homepage for the same searches helps nobody. Found: '
   + JSON.stringify(robotsTag(APP)));

ok('  ...and follow, not nofollow — its links go to our own pages',
   /follow/.test(robotsTag(APP) || '') && !/nofollow/.test(robotsTag(APP) || ''),
   'found: ' + JSON.stringify(robotsTag(APP)));

ok('the password-reset page is noindex AND nofollow',
   /noindex/.test(robotsTag(RESET) || '') && /nofollow/.test(robotsTag(RESET) || ''),
   'a reset link IS a sign-in. Found: ' + JSON.stringify(robotsTag(RESET)));

ok('  ...and sends no referrer',
   /<meta\s+name=["']referrer["']\s+content=["']no-referrer["']/i.test(RESET),
   'the token would travel in the Referer header to any third party on the page');

ok('the 404 page is noindex',
   /noindex/.test(robotsTag(NOTFOUND) || ''),
   'found: ' + JSON.stringify(robotsTag(NOTFOUND)));

// The one that would be silent.
ok('THE HOMEPAGE IS NOT NOINDEXED',
   robotsTag(INDEX) === null || !/noindex/.test(robotsTag(INDEX)),
   'index.html carries a robots noindex: ' + JSON.stringify(robotsTag(INDEX))
   + ' — this removes the entire site from search and reports nothing. '
   + 'It is the only assertion in this file whose failure is invisible '
   + 'in production.');

ok('  ...and neither is the privacy policy',
   !/noindex/.test(robotsTag(read('privacy.html')) || ''),
   'it is a public commitment; it should be findable');

// ── robots.txt must not undo the meta tags ───────────────────────────────
console.log('\nAllow plus noindex, never disallow plus noindex');

// This is the counterintuitive one and the easiest to "fix" wrongly. A path
// disallowed here is never fetched, so the crawler never reads the noindex
// inside it, and the bare URL can still surface with no description. The
// Disallow would look like belt and braces and would in fact remove the belt.
const disallows = (ROBOTS_CODE.match(/^\s*Disallow:\s*(\S+)/gim) || [])
  .map(l => l.replace(/^\s*Disallow:\s*/i, '').trim());

ok('app.html is not disallowed',
   !disallows.some(d => /app\.html/.test(d)),
   'disallowing it stops the crawler reading its noindex. Found: '
   + JSON.stringify(disallows));

ok('reset.html is not disallowed',
   !disallows.some(d => /reset\.html/.test(d)),
   'same trap. Found: ' + JSON.stringify(disallows));

ok('the functions are still disallowed — they are an API, not pages',
   disallows.some(d => d.indexOf('/.netlify/') === 0),
   'found: ' + JSON.stringify(disallows));

ok('robots.txt still points at the sitemap',
   /Sitemap:\s*https:\/\/missolowo\.com\/sitemap\.xml/i.test(ROBOTS_CODE),
   'it is how a crawler finds the list without guessing');

// ── The sitemap says what to read, not what to skip ──────────────────────
console.log('\nThe sitemap lists pages worth reading');

const locs = (SITEMAP.match(/<loc>([^<]+)<\/loc>/g) || [])
  .map(l => l.replace(/<\/?loc>/g, ''));

ok('the homepage is listed',
   locs.some(u => u === 'https://missolowo.com/'),
   'found: ' + JSON.stringify(locs));

['app.html', 'reset.html', '404.html'].forEach(function (page) {
  ok(page + ' is not listed',
     !locs.some(u => u.indexOf(page) !== -1),
     'a sitemap that submits a noindexed page asks a crawler to fetch '
     + 'something we then tell it to discard. Found: ' + JSON.stringify(locs));
});

// ── The new page uses the design system, not invented names ──────────────
console.log('\n404.html is built from tokens that exist');

// Written first with --font-mono and --paper-dim, neither of which is a real
// token. Both would have failed silently: an unknown custom property falls
// back to the initial value, so the page renders with default type and
// default colour and looks merely plain rather than broken.
const declared = new Set((TOKENS.match(/^\s*(--[a-z0-9-]+)\s*:/gim) || [])
  .map(l => l.trim().replace(/\s*:$/, '')));
const used = [...new Set((NOTFOUND.match(/var\((--[a-z0-9-]+)\)/g) || [])
  .map(v => v.replace(/^var\(|\)$/g, '')))];
const invented = used.filter(t => !declared.has(t));

ok('every CSS variable it uses is declared in tokens.css',
   invented.length === 0,
   'undeclared: ' + JSON.stringify(invented)
   + ' — an unknown custom property does not error, it just renders as the '
   + 'initial value, so the page looks plain instead of broken');

ok('  ...and it declares no colours of its own',
   !/#[0-9a-f]{3,8}\b/i.test(NOTFOUND.replace(/<!--[\s\S]*?-->/g, '')),
   'the rest of the site takes every value from tokens.css');

ok('it offers a way back that is a real file',
   /href="\/"/.test(NOTFOUND) && /href="\/app\.html"/.test(NOTFOUND),
   'a 404 that is a dead end is only half a 404');

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
