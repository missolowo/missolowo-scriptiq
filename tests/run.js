#!/usr/bin/env node
// Run every test. `node tests/run.js` from the repository root.
//
// Exits non-zero if anything fails, so it can gate a deploy.
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const HERE = __dirname;
const PROBES = [
  'retry-probe',       // a dropped connection mid-breakdown
  'isolation-probe',   // one production's details never reach another
  'derive-probe',      // everything that follows from a day assignment
  'assign-probe',      // accepting (and refusing) an assignment
  'move-probe',        // what the workspace sends when a scene moves
  'compromise-probe',  // advisories that report and never act
  'pricing-probe',     // the three copies of a price still agree
  'resume-probe',      // an interrupted breakdown carries on, charged once
  'copy-probe',        // what we promise filmmakers, in the words they read
  'customer-content-probe', // no user's screenplay in a public repo, ever
  'schedule-limit-probe',  // what the schedule endpoint rations, and what it must not
  'prompt-probe',      // what we pay the model for, and what we derive
  'merge-probe',       // the merge actually run: are the derived lists right
  'numbering-probe',   // what the # means, and whether we say so
  'cast-probe',        // who is one person, who is two, who is not a person
  'fold-heading-probe', // give the model the heading we already read
  'nav-targets-probe',  // every item in the rail leads somewhere
  'extract-probe',      // the sandbox builder, held to account on the real file
  'details-sync-probe', // production details follow the filmmaker, not the browser
  'feedback-handler-probe', // what the function would WRITE, without a deploy
  'event-handler-probe',    // the one endpoint that takes unauthenticated writes
  'schedule-stale-probe',   // the middle link of the chain, guarded at last
  'separator-probe', // a dash with a space on only one side
  'title-probe', // the title, read off the front matter
  'cast-lookalike-probe', // names that are nearly, but not quite, the same name
  'location-merge-probe', // one room, named either way round
  'japanese-probe', // a Japanese script's scene numbers
  'korean-probe',      // a heading with no INT/EXT word in it at all
  'scenenumber-probe', // a number alone on a line: whose is it, if anyone's
  'align-probe',       // the model's scenes matched to the script's own headings
  'splitter-probe',    // what the model is actually shown, in what pieces
  'storyday-probe',    // the continuity key, read once and shown everywhere
  'provenance-probe',  // which run produced the document in your hand
  'callsheet-guard-probe', // what stops a bad call sheet leaving Slate
  'continuity-probe',  // which scenes have to match each other
  'storyday-pass-probe', // the one place we infer, and how it is contained
  'storyday-auth',     // ...and that the pass gets through its own front door
  'dayorder-probe',    // the order a day is shot in: light forward, one trip per location
  'calltime-probe',    // nobody is called after the scene they open the day with
  'packer-probe',      // how a shoot day is built: pages, light, conservation
  'montage-schedule-probe', // a montage is one scene and several units of work
  'logistics-probe',   // what a unit needs to find the day
  'department-probe',  // what each department brings, and on which day
  'background-probe',  // once per scene, not once per montage part
  'unnumbered-probe',  // a scene the script never numbered, and why
  'stripboard-probe',  // the colour a crew already knows, and what has none
  'funnel-probe',      // where the 233 who did not get a breakdown went
  'language-probe',    // one name per language, wherever it is written
  'charge-probe',      // the credit is claimed before it is taken
  'charge-behaviour',  // ...and the save actually run: who is charged, and when
  'health-signals',    // the counts that should be zero, and were not
  'flashback-probe',   // a flashback ends where the script says it ends
  'subscribe-probe',   // the signup-to-MailerLite hook, and its isolation
  'auth-ui-probe',     // the sign-in surface, and the one-run-at-a-time guard behind it
  'slash-heading-probe', // a heading written with slashes instead of dashes
  'numbering-note-probe', // which scenes have no number, not just how many
  'cast-deals-probe',  // what was agreed, against what the board gives them
  'callsheet-gaps-probe', // the dashes on a call sheet, and what they mean
  'call-times-probe',  // call times an AD has changed by hand
  'seo-probe',         // what search engines may see, and what the homepage must never say
  'scope-probe',       // a function exists only where it is declared, not where a probe pastes it
  'model-probe',       // which model reads the script is one setting, and every call obeys it
  'subscribe-run'      // that hook, actually run against a failing provider
];

// ── A probe may never quietly shrink ──
//
// A probe that throws takes ALL of its assertions with it. The runner says
// one probe failed; the suite total drops by forty and nobody is told. That
// happened four times in one week — merge-probe, montage-schedule-probe,
// cast-probe, splitter-probe — and each was caught only because somebody
// noticed the total had moved since the last run.
//
// tests/extract.js removed the usual cause. This removes the silence, for
// every cause: deletions, a probe that stops running, a sandbox that throws.
// Counts only ever go up by themselves — adding assertions rewrites the
// baseline with no ceremony. Taking any away has to be deliberate, which is
// the right asymmetry for a file whose whole job is not to lose things.
const COUNTS = path.join(HERE, 'counts.json');
let baseline = {};
try { baseline = JSON.parse(fs.readFileSync(COUNTS, 'utf8')); } catch (e) {}
const shrunk = [];

let total = 0, failed = 0, broken = [];

for (const name of PROBES) {
  const file = path.join(HERE, name + '.js');
  if (!fs.existsSync(file)) { console.log(name.padEnd(20) + 'MISSING'); failed++; broken.push(name); continue; }
  let out = '', ok = true;
  try { out = execFileSync(process.execPath, [file], { encoding: 'utf8' }); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); ok = false; }
  const m = out.match(/(\d+) passed, (\d+) failed/);
  if (m) {
    total += Number(m[1]);
    failed += Number(m[2]);
    if (Number(m[2])) broken.push(name);
    console.log(name.padEnd(20) + m[1] + ' passed, ' + m[2] + ' failed');
    const was = baseline[name];
    const now = Number(m[1]) + Number(m[2]);
    if (was != null && now < was) {
      shrunk.push(name + ': ' + was + ' assertions, now ' + now);
    }
    baseline[name] = Math.max(was || 0, now);
  } else {
    failed++; broken.push(name);
    // A probe that will not run has lost every assertion it had.
    if (baseline[name]) shrunk.push(name + ': ' + baseline[name] + ' assertions, now 0 — it did not run');
    console.log(name.padEnd(20) + 'ERROR');
    console.log(out.split('\n').filter(Boolean).slice(-4).map(l => '    ' + l).join('\n'));
  }
  if (!ok && m && !Number(m[2])) { failed++; broken.push(name); }
}

console.log('\n' + total + ' assertions passed, ' + failed + ' failed');
if (broken.length) console.log('failing: ' + broken.join(', '));

if (shrunk.length) {
  console.log('\nASSERTIONS LOST — a probe is testing less than it used to:');
  shrunk.forEach(l => console.log('  ' + l));
  console.log('  If that is deliberate, edit tests/counts.json and say so in the commit.');
  failed += shrunk.length;
} else {
  try { fs.writeFileSync(COUNTS, JSON.stringify(baseline, null, 1) + '\n'); } catch (e) {}
}
console.log('\nBrowser checks (need playwright):');
console.log('  node tests/page-load.js        every page loads');
console.log('  node tests/resume-browser.js   the resume offer at phone width');
console.log('  node tests/funnel-browser.js   the funnel events actually fire');
console.log('  node tests/homepage-browser.js how far down the homepage people get');
console.log('  node tests/pagefurniture-browser.js  page numbers are not scene numbers');
console.log('  node tests/layout-browser.js   a PDF page is a layout, not a stream');
console.log('  node tests/storyday-browser.js the one inference, run against a 401');
console.log('  node tests/healthcheck-browser.js  the panel, run on a real failure');
console.log('  node tests/firstrun-browser.js what a filmmaker meets the first time');
console.log('  node tests/notfound-browser.js a dead link lands somewhere that looks like Slate');
console.log('  node tests/authui-browser.js   the password toggle, measured in a browser');
console.log('  node tests/workspace-nav-browser.js  the way back, and an empty list, rendered');
console.log('  node tests/signedout-nav-browser.js  what a stranger is offered in the sidebar');
console.log('  node tests/logout-browser.js   signing out actually signs out');
console.log('  node tests/tap-targets-browser.js  every control, measured at 375px');
console.log('  node tests/measure-browser.js   how long a line of Slate\'s own writing is');
console.log('  node tests/consistency-browser.js  the breakdown still agrees with itself');
console.log('  node tests/continuity-pdf-browser.js  the carry table, actually drawn (needs jspdf)');
console.log('  node tests/rating-browser.js  the rating card and its consent box, driven');
console.log('  node tests/sample-beacon-browser.js  clicking a sample is recorded, and still opens');
console.log('  node tests/export-record-browser.js  a document leaving for set is recorded');
console.log('  node tests/correct-breakdown-browser.js  correcting what Slate got wrong');
console.log('  node tests/footer-width.js    the page footer still fits on the page (needs jspdf)');
console.log('  node tests/slugline-width.js  a slugline wraps rather than running off the page (needs jspdf)');
process.exit(failed ? 1 : 0);
