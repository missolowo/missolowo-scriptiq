// Who is one person, who is two, and who is not a person at all.
//
// From a real character report sent in by a producer on 16 November:
//
//   8  Glory        #24, #40, #43        3
//   12 Girl Voice   11                   1
//   13 Paul         13                   1
//   14 All The Guys 14                   1
//   6  Ben Paul     14, #21, #23 ...     13
//
// Three different faults, needing three different answers.
//
// "Girl Voice" is the same performer as "Girl" — a voice credit, which
// slateKey caught only in its parenthesised form. MERGED, because a voice
// credit is unambiguously the same actor.
//
// "Paul" (1 scene) beneath "Ben Paul" (13) is almost certainly one man. But
// almost is not enough: merging two performers into one call sheet row with
// one call time is worse than showing a duplicate. FLAGGED, never merged.
//
// "All The Guys" is a stage direction holding a cast number, and a cast
// number is what a call sheet calls. FLAGGED, and left in place — silently
// deleting a line is how somebody finds out on the day that their extras
// were never booked.
const __p = require('path');
const fs = require('fs');
const ROOT = __p.resolve(__dirname, '..');
const APP = fs.readFileSync(__p.join(ROOT, 'app.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

function block(startNeedle) {
  const s = APP.indexOf(startNeedle);
  if (s < 0) { console.error('NOT FOUND: ' + startNeedle); process.exit(1); }
  let depth = 0, end = -1;
  for (let j = APP.indexOf('{', s); j < APP.length; j++) {
    if (APP[j] === '{') depth++;
    else if (APP[j] === '}') { depth--; if (depth === 0) { end = j + 1; break; } }
  }
  return APP.slice(s, end);
}
// A declaration ends at its semicolon, not at the end of its first line.
// This used to slice to the newline, which silently returned "var X =" for
// any constant whose value sits on the line below — a SyntaxError in the
// sandbox, reported as one failing probe while all of its assertions
// quietly left the suite total.
function line(needle) {
  const s = APP.indexOf(needle);
  if (s < 0) { console.error('NOT FOUND: ' + needle); process.exit(1); }
  const end = APP.indexOf(';', s);
  if (end < 0) { console.error('NO SEMICOLON AFTER: ' + needle); process.exit(1); }
  return APP.slice(s, end + 1);
}

const SRC = [
  block('function slateKey'),
  block('function slateCastKey'),
  line('var SLATE_GROUP_CAST'),
  // slateCastReview now also reports names that are NEARLY the same name,
  // so its new readers have to come into the sandbox with it. Leaving them
  // out does not fail an assertion — it throws, and a probe that throws
  // takes all of its assertions with it, so the suite total drops silently
  // while reporting a single failure. That has now happened three times in
  // one week to three different probes.
  line('var SLATE_HONORIFIC_RE'),
  line('var SLATE_ROLE_SYNONYMS'),
  block('function slateWithinOneEdit'),
  block('function slateNamesLookAlike'),
  block('function slateScenesPhrase'),
  block('function slateCastReview'),
  // The review note now also names a cast member who appears in the
  // background of the same scene, so the sandbox needs that reader too.
  block('function slateCastInBackground'),
  block('function slateCastReviewHtml')
].join('\n');
const api = new Function(SRC +
  '; return { key: slateKey, castKey: slateCastKey, review: slateCastReview, html: slateCastReviewHtml, inBackground: slateCastInBackground };')();

const same = (a, b) => api.castKey(a) === api.castKey(b);
const ch = (character, total) => ({ character: character, total: total, scenes: [] });

// ══════════════════════════════════════════════
console.log('\nA voice credit is the same actor');
{
  ok('"Girl" and "Girl Voice" are one person', same('Girl', 'Girl Voice'));
  ok('"Girl" and "Voice of Girl" are one person', same('Girl', 'Voice of Girl'));
  ok('"Ada" and "Ada Voice Over" are one person', same('Ada', 'Ada Voice Over'));
  ok('"Voice Over Tade" and "Tade" are one person', same('Voice Over Tade', 'Tade'));
  ok('the parenthesised form still works',
     same('Ernest', 'Ernest (V.O.)'),
     'slateKey already handled this; it must not have regressed');
  ok('  ...and O.S. too', same('Ernest', 'Ernest (O.S.)'));
}

console.log('\nBut a character actually called VOICE keeps their name');
{
  ok('"Voice" does not key to nothing', api.castKey('Voice') === 'VOICE',
     api.castKey('Voice'));
  ok('  ...so they still appear in the report',
     !!api.castKey('Voice'),
     'an empty key drops a performer from Report 2 entirely');
}

console.log('\nVoice handling stays OUT of slateKey, which also keys locations');
{
  // "Voice Studio" is not "Studio". Locations go through slateKey, so the
  // voice rule lives in slateCastKey alone.
  ok('slateKey leaves a voice word alone', api.key('Girl Voice') === 'GIRL VOICE');
  ok('  ...so a set called "Voice Studio" is not folded into "Studio"',
     api.key('Voice Studio') !== api.key('Studio'));
}

// ══════════════════════════════════════════════
console.log('\nPossible duplicates are reported, never merged');
{
  const r = api.review([ch('Bayo', 23), ch('Ben Paul', 13), ch('Paul', 1), ch('Tayo', 4)]);
  ok('Paul and Ben Paul are flagged',
     r && r.pairs.some(p => p.shorter === 'Paul' && p.longer === 'Ben Paul'),
     JSON.stringify(r && r.pairs));
  ok('  ...with both scene counts, so a reader can judge',
     r.pairs[0].shortTotal === 1 && r.pairs[0].longTotal === 13);
  ok('  ...and they are still TWO entries, not merged',
     !same('Paul', 'Ben Paul'),
     'merging two performers into one call row is the worse mistake');
  ok('the wording says we left them alone',
     /left them as they are/.test(api.html([ch('Ben Paul', 13), ch('Paul', 1)])));
}

console.log('\nA shorter name that is not a shortening is left alone');
{
  // The dangerous false positive. "Ada" is not a short form of "Adaeze" —
  // it is a different name, and flagging it teaches people to ignore us.
  ok('Ada and Adaeze are not flagged',
     api.review([ch('Ada', 5), ch('Adaeze', 3)]) === null);
  // CHANGED 29 Dec, deliberately. Slate now also reports names that are the
  // same letters with one added or dropped, because a filmmaker confirmed
  // Olawumi/Olawunmi, Bolaji/Bolai and Tony/Tonyi were each one person
  // mistyped. Tade and Tadeo are two names and share that exact shape — a
  // four-letter name with one letter added — so no rule separates them from
  // Tony and Tonyi, which is real. They are now flagged.
  //
  // This is a notice, never a merge: the cast list keeps both names and both
  // cast numbers. The cost is one line the filmmaker dismisses. Substitutions
  // are still excluded, which is what keeps Bayo and Tayo out of it.
  ok('Tade and Tadeo ARE now flagged, as a question and not a merge',
     !!api.review([ch('Tade', 5), ch('Tadeo', 3)]));
  ok('a one-word name inside another one-word name is not flagged',
     api.review([ch('Bay', 1), ch('Bayo', 9)]) === null,
     'containment only counts across a word boundary');
}

// ══════════════════════════════════════════════
console.log('\nGroup directions are named, not deleted');
{
  const r = api.review([ch('All The Guys', 1), ch('Bayo', 23)]);
  ok('"All The Guys" is flagged', r && r.groups.indexOf('All The Guys') >= 0);
  ok('  ...and said to hold a cast number',
     /cast number/.test(api.html([ch('All The Guys', 1)])));
  ['Everyone', 'Crowd', 'Both', 'The Villagers', 'Guests'].forEach(g => {
    ok('"' + g + '" is flagged too',
       (api.review([ch(g, 1), ch('Bayo', 9)]) || { groups: [] }).groups.indexOf(g) >= 0);
  });
  ok('a real person is never flagged as a group',
     api.review([ch('Bayo', 23), ch('Tayo', 4), ch('Glory', 3)]) === null);
}

// ══════════════════════════════════════════════
console.log('\nA clean cast list gets no notice at all');
{
  ok('nothing to say -> null',
     api.review([ch('Bayo', 23), ch('Toni', 23), ch('Dare', 18)]) === null);
  ok('  ...and no markup', api.html([ch('Bayo', 23), ch('Toni', 23)]) === '');
  ok('an empty list -> null', api.review([]) === null);
  ok('undefined -> null, not a crash', api.review(undefined) === null);
  ok('entries with no name are ignored',
     api.review([{ total: 1 }, { character: '', total: 2 }]) === null);
}

// ══════════════════════════════════════════════
console.log('\nIt is wired where a reader will see it');
{
  const RENDER = block('function renderWorkspaceResults');
  const a = RENDER.indexOf('Report 2'), b = RENDER.indexOf('Report 3');
  const hit = RENDER.indexOf('slateCastReviewHtml(chars, data.scenes)');
  ok('under Report 2, where the cast list is', hit > a && hit < b);
}

console.log('\nThe cast key is used everywhere cast is keyed');
{
  const MERGE = block('function mergeBreakdownChunks');
  ok('the character map uses it', /var k = slateCastKey\(name\)/.test(MERGE));
  ok('the canonical name map uses it',
     /slateCanonCast\[slateCastKey\(c\.character\)\]/.test(MERGE),
     'keyed differently from charMap, the two disagree and a merge undoes itself');
  ok('and the scenes are rewritten through it',
     /var k = slateCastKey\(c\)/.test(MERGE) && /var k = slateCastKey\(n\)/.test(MERGE));
}

console.log('\nA name in the cast AND in the background');
{
  // ── Where the money is ──
  //
  // THE WEAVER'S DAUGHTER scene 4 came back with "Neighbours" in the cast
  // list and "Neighbours watching from their doorways" in the background.
  // Cast numbers drive the Cast Release Schedule and the Day Out of Days,
  // so "Neighbours" got a number and two contracted days. Background
  // extras are not contracted cast, and a production manager budgeting
  // from that Day Out of Days is paying for people who should not be on it.
  //
  // Three runs of the same script put that scene together three different
  // ways. Scene 2 went from one cast member to four. The model is simply
  // not consistent about where crowd people belong.
  //
  // THIS FLAGS, IT DOES NOT FIX. background is free text, so removing an
  // overlap means substring-hunting a sentence, and "Aduke's neighbours
  // watching" contains "Aduke". Silently demoting a real performer to fix
  // an invented one, on the document that decides who is contracted, is
  // worse than the fault. A wrong flag costs a glance.
  const inBg = api.inBackground;
  const sc = (no, cast, background) => ({ scene_number: no, cast, background });

  const real = inBg([sc('4', ['Aduke','Young Weavers','Mr Balogun','Neighbours'],
                            'Neighbours watching from their doorways')]);
  ok('the real overlap is found', real.length === 1 && real[0].character === 'Neighbours',
     JSON.stringify(real));
  ok('  ...and nobody else in that scene is flagged', real.length === 1, JSON.stringify(real));

  ok('the same script without the overlap is silent',
     inBg([sc('4', ['Aduke','Mr Balogun'], 'Young weavers and neighbours')]).length === 0,
     'this is the SAME scene from a different run, and it is correct');

  ok('"Ada" is not found inside "Adaeze"',
     inBg([sc('1', ['Ada'], 'Adaeze serving drinks')]).length === 0,
     'a different name, not a shortening — the same rule the review uses');

  ok('no background means nothing to compare',
     inBg([sc('1', ['Tolani'], '')]).length === 0);

  ok('one name across two scenes is one finding, both scenes named',
     JSON.stringify(inBg([sc('2', ['Woman'], 'A woman selling oranges'),
                          sc('4', ['Woman'], 'the woman again')]))
     === JSON.stringify([{ character: 'Woman', scenes: ['2','4'] }]));

  // The known false positive, asserted so it is a decision on the record
  // rather than something discovered later and mistaken for a bug.
  ok('a possessive DOES flag, and that is the accepted trade',
     inBg([sc('4', ['Aduke'], 'Aduke\u2019s neighbours watching')]).length === 1,
     'flagging Aduke here costs a glance; deleting him would cost an actor');

  const html = api.html([{ character: 'Neighbours', scenes: ['4'], total: 1 }],
    [sc('4', ['Neighbours'], 'Neighbours watching from their doorways')]);
  ok('the note reaches the reader',
     /is in the cast and in the background/.test(html), html.slice(0, 160));
  ok('  ...and says why it matters, in production terms',
     /Day Out of Days row and a contracted day/.test(html), html);
  ok('  ...and still changes nothing',
     /left them as they are/.test(html),
     'the whole point is that the AD decides, not us');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
