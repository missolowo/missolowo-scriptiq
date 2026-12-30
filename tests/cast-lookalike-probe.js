// Names that are nearly, but not quite, the same name.
//
// A real cast list carried all of these, and the filmmaker confirmed every
// one is a single person, mistyped:
//
//     one character apart        Olawumi / Olawunmi, Bolaji / Bolai, Tony / Tonyi
//     spaced differently         Baba Nla / Babanla, Woman1 / Woman 1
//     a different title          Mrs Olayinka / Miss Olayinka
//     two words for one job      Barman / Bartender
//
// SLATE DOES NOT JOIN THEM, and that is the decision rather than the gap.
//
// A wrong merge is invisible. Two performers silently become one row, one
// cast number, one call time, and nobody finds out until someone is not on
// set. The names belong to the writer, so the page keeps them exactly as
// written and shows the discrepancy instead — which also puts the error
// where it happened. The founder's reasoning, and it is the right way round:
// if the table turns, no filmmaker should be able to say Slate guessed two
// names into one.
//
// So the detection here is deliberately LOOSE — the opposite of every merge
// rule in app.html. A false positive costs one line a filmmaker reads and
// dismisses. A false negative costs an actor who was never called. The
// assertions below hold BOTH ends: everything real is caught, and the panel
// stays quiet on a cast with nothing wrong with it.
//
// The names below are invented. The shapes are the real ones.
const fs = require('fs');
const __p = require('path');
const APP = fs.readFileSync(__p.join(__dirname, '..', 'app.html'), 'utf8');

function block(decl) {
  const s = APP.indexOf(decl);
  if (s < 0) throw new Error('not found: ' + decl);
  let d = 0;
  for (let j = APP.indexOf('{', s); j < APP.length; j++) {
    if (APP[j] === '{') d++;
    else if (APP[j] === '}') { d--; if (!d) return APP.slice(s, j + 1); }
  }
  throw new Error('unbalanced: ' + decl);
}
function stmt(needle) {
  const s = APP.indexOf(needle);
  if (s < 0) throw new Error('not found: ' + needle);
  return APP.slice(s, APP.indexOf(';', s) + 1);
}
const env = new Function(
  stmt('var SLATE_GROUP_CAST') + stmt('var SLATE_HONORIFIC_RE')
  + stmt('var SLATE_ROLE_SYNONYMS')
  + block('function slateKey') + block('function slateWithinOneEdit')
  + block('function slateNamesLookAlike') + block('function slateCastReview')
  + block('function slateScenesPhrase')
  + 'return { review: slateCastReview, why: slateNamesLookAlike,'
  + '         edit: slateWithinOneEdit, scenes: slateScenesPhrase };')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}
const cast = names => names.map((n, i) =>
  Array.isArray(n) ? { character: n[0], total: n[1].length, scenes: n[1].map(String) }
                   : { character: n, total: 1, scenes: [String(i + 1)] });
const flagged = (a, b) => !!env.why(a, b);

console.log('\nEvery shape the filmmaker confirmed is caught');
{
  ok('one character apart, long name', flagged('Adewunmi', 'Adewumi'), env.why('Adewunmi', 'Adewumi'));
  ok('  ...a dropped letter', flagged('Olabisi', 'Olabis'));
  ok('  ...a short name with a letter added', flagged('Femi', 'Femii'));
  ok('  ...but a changed letter is a different person, not a typo',
     !flagged('Femi', 'Kemi'));
  ok('spaced differently', flagged('Mama Nike', 'Mamanike'), env.why('Mama Nike', 'Mamanike'));
  ok('  ...a number spaced off', flagged('Woman1', 'Woman 1'));
  ok('a different title', flagged('Mrs Adeyemi', 'Miss Adeyemi'), env.why('Mrs Adeyemi', 'Miss Adeyemi'));
  ok('  ...and Mr against Chief', flagged('Mr Okafor', 'Chief Okafor'));
  ok('two words for one job', flagged('Barman', 'Bartender'), env.why('Barman', 'Bartender'));
  ok('  ...and the Nollywood ones', flagged('Gateman', 'Security'));
  ok('  ...housegirl and househelp', flagged('Housegirl', 'Househelp'));
}

console.log('\nAnd it says WHICH kind, because the fix differs each time');
{
  ok('spacing is reported as spacing',
     env.why('Mama Nike', 'Mamanike') === 'the same letters, spaced differently');
  ok('a title is reported as a title',
     env.why('Mrs Adeyemi', 'Miss Adeyemi') === 'the same name under a different title');
  ok('a job word is reported as a job word',
     env.why('Barman', 'Bartender') === 'two words for the same job');
  ok('a typo is reported as a typo',
     env.why('Adewunmi', 'Adewumi') === 'the same letters with one added or dropped');
}

console.log('\nIt stays quiet on names that are simply different');
{
  // THE OTHER END. A notice nobody trusts is a notice nobody reads, so the
  // floor of four characters matters: below it, one character apart is
  // usually two real names rather than one typo.
  ok('Ade and Ada are two names, not one typo', !flagged('Ade', 'Ada'),
     'three characters — under the floor on purpose');
  // THE NAMES THAT FORCED THE RULE TO TIGHTEN. In Yoruba a single changed
  // consonant is not a typo, it is a different person. Counting
  // substitutions fired the notice on a large share of ordinary Nigerian
  // cast lists, and a notice that cries wolf on Bayo and Tayo will not be
  // read on the day it says Olawumi and Olawunmi.
  ok('Bayo and Tayo are two people', !flagged('Bayo', 'Tayo'));
  ok('  ...and Kemi and Femi', !flagged('Kemi', 'Femi'));
  ok('  ...and Bola and Bolu', !flagged('Bola', 'Bolu'));
  ok('  ...and Dayo and Sayo', !flagged('Dayo', 'Sayo'));
  // The cost that remains, asserted as it really behaves rather than wished
  // away: Tade and Tadeo are two names, and no rule separates them from
  // Tony and Tonyi, which is one. One line a filmmaker dismisses.
  ok('Tade and Tadeo are still flagged, and that is the accepted cost',
     flagged('Tade', 'Tadeo'),
     'inseparable from Tony/Tonyi — same shape, and that one is real');
  ok('two characters apart is not flagged', !flagged('Tunde', 'Tunji'));
  ok('  ...nor three', !flagged('Adaeze', 'Chidera'));
  ok('unrelated names are not flagged', !flagged('Tolani', 'Mr Balogun'));
  ok('a name against itself is not a pair', !flagged('Tolani', 'Tolani'));
  ok('an empty name flags nothing', !flagged('', 'Tolani'));
}

console.log('\nA clean cast list produces no panel at all');
{
  const clean = env.review(cast(['Tolani', 'Aduke', 'Mr Balogun', 'Receptionist', 'Tunde']));
  ok('nothing to report means nothing is reported',
     !clean || !(clean.similar || []).length,
     JSON.stringify(clean && (clean.similar || []).map(s => s.a.character + '/' + s.b.character)));
}

console.log('\nThe scenes are shown, which is the point of the notice');
{
  // A filmmaker who sees one spelling in scene 4 and another in scene 5 can
  // tell at a glance which is the typo. Without the scene numbers it is a
  // claim they have to take on trust.
  const r = env.review(cast([['Adewunmi', [4, 9, 22]], ['Adewumi', [5]]]));
  ok('the pair is flagged', !!r && r.similar.length === 1);
  const phrase = env.scenes(r.similar[0].a);
  ok('  ...and carries its scene numbers', /4, 9, 22/.test(phrase), phrase);
  ok('  ...with the right plural', / \(scenes /.test(phrase), phrase);
  ok('  ...singular for one scene', / \(scene /.test(env.scenes(r.similar[0].b)),
     env.scenes(r.similar[0].b));

  const busy = env.scenes({ scenes: ['1','2','3','4','5','6','7','8','9'] });
  ok('  ...and a busy character is capped, not allowed to fill the notice',
     /and 3 more/.test(busy), busy);
}

console.log('\nThe same pair is never reported twice');
{
  // "Okafor" inside "Mr Okafor" is caught by the name-inside-name rule that
  // was already here. The title rule finds it too, and saying it twice makes
  // the panel look unreliable.
  const r = env.review(cast([['Okafor', [1]], ['Mr Okafor', [2]]]));
  const total = ((r && r.pairs) || []).length + ((r && r.similar) || []).length;
  ok('reported once, not once per rule', total === 1,
     'pairs ' + ((r && r.pairs) || []).length + ', similar ' + ((r && r.similar) || []).length);
}

console.log('\nAnd the one-edit test itself is right');
{
  // Equal lengths return false, so two IDENTICAL names return false here
  // too. Harmless: slateNamesLookAlike compares the keys first and never
  // reaches this with two names that are already the same. Asserted so the
  // behaviour is on the record rather than a surprise to the next reader.
  ok('equal-length strings are rejected, identical ones included',
     !env.edit('ABCD', 'ABCD'));
  // A substitution is NOT within one edit here, on purpose — see the note
  // on slateWithinOneEdit. Bayo and Tayo are one substitution apart.
  ok('one substitution is NOT counted', !env.edit('ABCD', 'ABXD'));
  ok('one insertion', env.edit('ABCD', 'ABCXD'));
  ok('one deletion', env.edit('ABCD', 'ACD'));
  ok('two substitutions are not either', !env.edit('ABCD', 'AXYD'));
  ok('two insertions are not', !env.edit('ABCD', 'ABCXY'));
  ok('a length gap over one is rejected early', !env.edit('AB', 'ABCDE'));
  ok('a trailing difference is not one edit', !env.edit('ABCD', 'ABXY'));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
