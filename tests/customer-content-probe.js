// No customer's screenplay in a public repository.
//
// On 30 December a commit was refused by an automatic check because it
// carried two location names from a paying filmmaker's script. The check was
// right. The rule was already known and written down — a commit from the day
// before says in plain words that "that screenplay belongs to a paying
// customer and this repository is public" — and it was broken anyway, in the
// same week, by the same hand, because a fixture needs a name and the
// nearest name to hand is the one from the breakdown being read.
//
// A rule that lives only in somebody's memory is not a rule. This is the
// rule as a test.
//
// WHY HASHES AND NOT A LIST OF NAMES
//
// The obvious design is a file of forbidden strings. That file would itself
// be the leak: a list of every character and location in every customer's
// screenplay, committed to the public repository, under a name advertising
// exactly what it is. So customer-content.json holds salted truncated
// SHA-256 digests and no plaintext. A failure can say WHERE the string is,
// which is all a person needs to fix it, and never what it is.
//
// WHAT IS NOT COVERED, AND WHY
//
// Hashes catch a phrase repeated verbatim. They do not catch a paraphrase, a
// half-quote, or a name typed from memory with one letter changed. Nor do
// they cover a script run after the hashes were built. Regenerating them
// needs database access, so this is a floor, not a ceiling: the judgment
// still has to be made by whoever writes the fixture. What this removes is
// the failure where the judgment was never made at all.
//
// Elizabeth's own scripts are deliberately absent from the list. She decided
// on 26 December that IRIRI may appear in the repo, and a phrase appearing
// in any breakdown under her own account is excluded when the list is built.
// Generic slugline vocabulary is excluded too: every screenplay ever written
// contains KITCHEN, and so does this codebase.

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'customer-content.json'), 'utf8')
);
const forbidden = new Set(manifest.digests);
const SALT = manifest.salt;

// People Elizabeth credits in public, by name, with their permission. A name
// can be both a real collaborator's and a character's in somebody's
// screenplay; when it is, the collaborator wins, because that name is on the
// landing page because he agreed to be there. Each entry needs a reason.
const ALLOWED = new Map([
  ['Samuel', 'her brother, credited as colorist on the landing page'],
  ['Ayomide', 'Oladipupo Victor, testimonial given with permission'],
  ['Saheed Akande', 'testimonial author, permission recorded 29 December'],
  ['Akande', 'the same testimonial author, surname alone'],
  ['Missolowo', 'her own brand'],
  ['Elizabeth', 'her own name']
]);
const allowed = new Set([...ALLOWED.keys()].map(k =>
  k.replace(/[\u2018\u2019]/g, "'").toLowerCase().trim()));

function digest(s) {
  return crypto.createHash('sha256').update(SALT + s).digest('hex').slice(0, 16);
}

// Files that ship or are published. node_modules and .git are somebody
// else's problem; everything here is ours.
function sources(dir, out) {
  out = out || [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' ||
        entry.name === '.netlify' || entry.name === 'customer-content.json') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (/\.(js|html|md|json|css|txt|xml)$/.test(entry.name)) out.push(full);
  }
  return out;
}

// EVERY word sequence up to five words long, not just the longest one.
//
// The first version of this collected maximal capitalised runs — the phrases
// a comment is written in. A negative control defeated it in one line: put a
// forbidden two-word name back as "MAMA ___ KITCHEN" and the longest run is
// the three-word phrase, which is not on the list, while the two-word name
// inside it never gets looked up. A check that only sees the whole phrase
// cannot see a name embedded in it.
//
// So this walks the word tokens and emits every 1-to-5-word window. It costs
// five lookups a word and finds a name wherever it sits — in a comment, in a
// fixture string, in prose, in the middle of a longer heading.
// Both sides of the comparison normalise the same way, or nothing matches:
// a screenplay writes "Mama ___'s Kitchen" and a fixture may write it with a
// curly apostrophe, a slash, or an en-dash in it.
function normalise(s) {
  return s.replace(/[\u2018\u2019]/g, "'").toLowerCase().trim();
}

function phrases(text) {
  const found = new Map();           // normalised phrase -> character offset
  const tokens = [];
  const re = /[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’\-]*|\d+/g;
  let m;
  while ((m = re.exec(text)) !== null) tokens.push([m[0], m.index]);
  for (let i = 0; i < tokens.length; i++) {
    for (let n = 1; n <= 5 && i + n <= tokens.length; n++) {
      const phrase = normalise(tokens.slice(i, i + n).map(t => t[0]).join(' '));
      if (phrase.length >= 6 && !found.has(phrase)) found.set(phrase, tokens[i][1]);
    }
  }
  return found;
}

function run(ok) {
  const files = sources(root);
  ok('the hash list is present and not empty', forbidden.size > 100,
     'hashes: ' + forbidden.size);
  ok('the list carries no plaintext',
     !/[a-z]{4}/.test(manifest.digests.join('').replace(/[0-9a-f]/g, '')),
     'digests are hex only');

  const breaches = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [phrase, at] of phrases(text)) {
      if (allowed.has(phrase)) continue;
      if (forbidden.has(digest(phrase))) {
        const line = text.slice(0, at).split('\n').length;
        // Never echo the phrase. The location is the whole fix.
        breaches.push(path.relative(root, file) + ':' + line);
      }
    }
  }

  ok('no customer screenplay content in any committed file',
     breaches.length === 0,
     breaches.length
       ? breaches.length + ' place(s): ' + breaches.slice(0, 8).join(', ') +
         ' — a phrase there matches a real user\'s script. Replace it with an ' +
         'invented name that keeps the SHAPE the test is about, then re-run.'
       : files.length + ' files clean');

  return breaches;
}

module.exports = { run, digest, phrases };

if (require.main === module) {
  let pass = 0, fail = 0;
  const breaches = run((label, good, note) => {
    good ? pass++ : fail++;
    console.log((good ? '  ok  ' : '  FAIL') + '  ' + label + (note ? '  — ' + note : ''));
  });
  if (breaches.length) console.log('\n  Locations above. The strings are not printed on purpose.');
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
}
