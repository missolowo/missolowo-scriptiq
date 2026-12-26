// A Japanese script's scene numbers.
//
// Branch B of the heading pattern exists because Korean and Japanese write
// the scene number AS the heading, with no INT/EXT word anywhere. The comment
// saying so has been in app.html for a long time. The vocabulary behind it
// held 씬 and 장면 — both Korean — and no Japanese word at all, so a Japanese
// script matched nothing on branch B and had every scene relabelled from 1.
// The claim lived in the comment and not in the code.
//
// Found on 26 December by a test that asserted 場面 worked. It did not. The
// test was wrong about the state of the code, and being wrong is how the gap
// surfaced.
//
// シーン is the katakana borrowing, 場面 the native word. Both are reasoned
// from the language rather than verified against a real Japanese screenplay,
// exactly like 씬 and 장면 before them — see the comment on SLATE_NUM. This
// probe asserts the mechanism, not that a Japanese AD would recognise the
// result.
const fs = require('fs');
const __p = require('path');
const APP = fs.readFileSync(__p.join(__dirname, '..', 'app.html'), 'utf8');

function stmt(needle) {
  const s = APP.indexOf(needle);
  if (s < 0) throw new Error('not found: ' + needle);
  return APP.slice(s, APP.indexOf(';', s) + 1);
}
const SRC = new Function(
  stmt('var SLATE_HEAD') + stmt('var SLATE_NUM ')
  + stmt('var SLATE_SCENE_MARKER') + stmt('var slateHeadingSrc')
  + 'return slateHeadingSrc;')();
const NUM = new Function(stmt('var SLATE_NUM ') + 'return SLATE_NUM;')();
const opens = new RegExp('^[ \\t]*(?:' + SRC + ')', 'i');
// The shape slateLoneSceneNumber reads: a line that is only a scene number.
const loneNumber = new RegExp(
  '^[ \\t]*(?:' + NUM + ')[ \\t]*([0-9][0-9A-Za-z.\\-]*)[.):]?[ \\t]*$', 'i');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

console.log('\nA Japanese scene number opens a scene');
{
  ok('シーン, the katakana form', opens.test('シーン 12\n彼は部屋に入る'));
  ok('  ...with no space before the number', opens.test('シーン12\n彼は部屋に入る'));
  ok('場面, the native word', opens.test('場面 3\n彼は入る'));
  ok('  ...with no space', opens.test('場面3\n彼は入る'));
}

console.log('\nAnd its number is readable, so the scene keeps it');
{
  // The point of the fix. Matching the line is not enough: if the number
  // cannot be read off it, every scene is relabelled from 1 and an AD
  // holding the script cannot find any of them.
  const a = 'シーン 12'.match(loneNumber);
  const b = '場面 3'.match(loneNumber);
  ok('シーン 12 reads as 12', !!a && a[1] === '12', JSON.stringify(a && a[1]));
  ok('場面 3 reads as 3', !!b && b[1] === '3', JSON.stringify(b && b[1]));
  const c = 'シーン12'.match(loneNumber);
  ok('  ...and spacing does not change the number', !!c && c[1] === '12');
}

console.log('\nThe Korean words still work');
{
  // Both were here first and a regression in them is worse than the gap
  // this closes, because Korean was at least claimed AND implemented.
  ok('씬', opens.test('씬 12\n안으로 들어간다'));
  ok('장면', opens.test('장면 3\n그는 들어간다'));
  ok('  ...씬 12 still reads as 12',
     ('씬 12'.match(loneNumber) || [])[1] === '12');
}

console.log('\nAnd nothing Latin changed');
{
  ok('SCENE 5', opens.test('SCENE 5\nHe walks in.'));
  ok('S#12 is not half-matched', ('S#12'.match(loneNumber) || [])[1] === '12',
     'S# sits before SC in the alternation for exactly this reason');
  ok('an ordinary slug', opens.test('INT. KITCHEN - DAY'));
  ok('a numbered slug', opens.test('12. INT. KITCHEN - DAY'));
}

console.log('\nAnd a Japanese line that is not a scene number is not one');
{
  ok('the word alone, with no number', !loneNumber.test('シーン'));
  ok('  ...nor 場面 alone', !loneNumber.test('場面'));
  ok('a line of dialogue containing the word',
     !loneNumber.test('このシーン 12 ページは長い'),
     'the trailing $ is what keeps this out');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
