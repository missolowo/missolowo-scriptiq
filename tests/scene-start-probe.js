// One scene, cut in two.
//
// A script can write the scene number on its own line and the slug beneath
// it:
//
//     SCENE2
//     INTERIOR/NIGHT/OWOLABI'S BEDROOM
//
// slateHeadingSrc accepted two independent forms as a scene start — an
// INT/EXT word, or a SCENE word with a number — and a script using both
// matched twice per scene. The first half held nothing but the slug line, so
// the model had nothing to report and it came back empty. The second half
// held all the action but arrived after the number had already been spent,
// so it came back with no number.
//
// Measured on a real 63-scene script on 26 December: 122 scene starts, 57 of
// them a number line sitting immediately above its own slug. 27 empty scenes
// and 28 unnumbered ones in the finished breakdown. And because scenes go to
// the model four per request, it was sent as roughly 31 requests instead of
// 16 — one credit charged, about double the cost underneath.
//
// Branch B is not a mistake. It exists for Korean and Japanese, which write
// the number AS the heading with no INT/EXT word anywhere, and those must go
// on working. So the fix is a refusal rather than a new reader: branch B
// declines ONLY when the next content line is a slug, and the slug opens the
// scene instead.
//
// The script text below is invented. The shape is the real one.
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

const startsAt = new RegExp('^[ \\t]*(?:' + SRC + ')', 'i');
// How the splitter actually cuts. It does two things, and a count that does
// only the second is wrong: first it finds the FIRST heading and ignores
// everything above it (app.html, firstHeading), then it cuts at a boundary
// before each heading after that.
//
// Counting boundaries alone and adding one for "the text before the first
// boundary" reports a scene that is not there whenever a script opens on a
// number line whose slug is below it — the leading SCENE1 is not a scene, it
// is the top half of one. That is this fix's own case, so a helper that got
// it wrong would fail the very assertion it exists to make.
function starts(text) {
  const first = text.search(new RegExp('(?:^|\\n)[ \\t]*' + SRC, 'i'));
  if (first < 0) return 0;
  const b = new RegExp('\\n(?=[ \\t]*' + SRC + ')', 'ig');
  // first + 1, not first: the match starts ON the newline before that first
  // heading, and the boundary regex would find that same newline again and
  // count the opening scene twice.
  b.lastIndex = first + 1;
  let n = 1;
  while (b.exec(text)) n++;
  return n;
}

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

console.log('\nA number above its own slug is ONE scene, not two');
{
  const script = [
    'SCENE1',
    'INTERIOR/DAYLIGHT/ADUNNI LIVING ROOM',
    'ADUNNI sweeps the floor.',
    'SCENE2',
    'INTERIOR/NIGHT/ADUNNI BEDROOM',
    'She lies awake.',
    'SCENE3',
    'EXTERIOR/DAYLIGHT/THE BALCONY',
    'Rain starts.'
  ].join('\n');
  ok('three scenes are cut as three', starts(script) === 3,
     'cut as ' + starts(script) + ' — each pair used to open two');
  ok('  ...and the number line does not open one',
     !startsAt.test('SCENE2\nINTERIOR/NIGHT/ADUNNI BEDROOM'));
  ok('  ...while the slug line does',
     startsAt.test('INTERIOR/NIGHT/ADUNNI BEDROOM'));
}

console.log('\nBlank lines between the two are stepped over');
{
  ok('a blank line does not restore the double cut',
     !startsAt.test('SCENE 7\n\nINT. KITCHEN - DAY'));
  ok('  ...nor do several', !startsAt.test('SCENE 7\n\n\n   \nINT. KITCHEN - DAY'));
  ok('  ...nor a trailing-space line',
     !startsAt.test('SCENE 7   \n   \n   EXT. MARKET - NIGHT'));
}

console.log('\nA number that really does stand alone still opens a scene');
{
  // THE GUARD THAT MATTERS. Branch B is there for Korean and Japanese, and
  // for a script whose slug is simply missing. Five scenes in the script
  // this was found on are like that.
  ok('a number followed by action', startsAt.test('SCENE 5\nHe walks in.'),
     'if this fails, every Korean and Japanese script loses its scenes');
  ok('  ...a Korean number heading', startsAt.test('씬 12\n안으로 들어간다'));
  ok('  ...and the other Korean word for it', startsAt.test('장면 3\n그는 들어간다'));
  // The comment on branch B says it is there for "Korean and Japanese", and
  // Japanese is one of the 18 languages Slate offers. But SLATE_NUM holds
  // 씬 and 장면, which are both Korean, and no Japanese scene word at all, so
  // 場面 3 and シーン 3 open nothing. This asserts the gap as it STANDS rather
  // than pretending it is closed; close it and this assertion is what tells
  // you to come back and turn it round.
  ok('  ...Japanese has no scene word yet, and this records that',
     !startsAt.test('場面 3\n彼は入る'),
     'if this fails, Japanese was added — flip it to a positive assertion');
  ok('  ...a number at the very end of the script', startsAt.test('SCENE 63'));
  ok('  ...a number followed by a character cue',
     startsAt.test('SCENE 9\nADUNNI\nI am leaving.'));

  const mixed = [
    'SCENE1',
    'ADUNNI waits alone.',          // no slug — the number IS the heading
    'SCENE2',
    'INT. KITCHEN - DAY',           // a pair
    'She cooks.'
  ].join('\n');
  ok('a script that mixes both shapes cuts as two', starts(mixed) === 2,
     'cut as ' + starts(mixed));
}

console.log('\nEvery shape that worked before works unchanged');
{
  ok('a plain slug', startsAt.test('INT. KITCHEN - DAY'));
  ok('a numbered slug on one line', startsAt.test('12. INT. KITCHEN - DAY'));
  ok('a SCENE number and slug on one line',
     startsAt.test('SCENE 2 INT. KITCHEN - DAY'),
     'this is the shape the pair is funnelled into — it must keep working');
  ok('an A-scene', startsAt.test('3A. INT. LAGOS OFFICE - CORRIDOR - CONTINUOUS'));
  ok('a slash heading', startsAt.test('INTERIOR/DAYLIGHT/ADUNNI LIVING ROOM'));
  ok('an I/E heading', startsAt.test('I/E. CAR - NIGHT'));

  const ordinary = [
    'INT. KITCHEN - DAY', 'She cooks.',
    'EXT. MARKET - DAY', 'She buys fish.',
    'INT. BEDROOM - NIGHT', 'She sleeps.'
  ].join('\n');
  ok('an ordinary script is cut exactly as before', starts(ordinary) === 3,
     'cut as ' + starts(ordinary));
}

console.log('\nThe scripts Slate already read correctly are cut exactly as before');
{
  // THE WEAVER'S DAUGHTER is Slate's own test script, written for the repo,
  // so its headings can live here. It cut as 5 before this change and 5
  // after. The MONTAGE heading is deliberately not among them — a montage is
  // one scene with setups, and other machinery handles it.
  const weaver = [
    "1. INT. ADUKE'S WORKSHOP — EARLY MORNING", 'Aduke sits at a floor loom.',
    '2. EXT. OJA TUNTUN MARKET — MORNING', 'A crowded market street.',
    '3. INT. LAGOS OFFICE — DAY', 'Glass, air conditioning.',
    '3A. INT. LAGOS OFFICE — CORRIDOR — CONTINUOUS', 'Tolani stands alone.',
    '4. MONTAGE — VARIOUS LOCATIONS — ONE YEAR PASSING',
    "— INT. ADUKE'S WORKSHOP — DAY", 'Aduke teaches three young weavers.',
    'END MONTAGE',
    "5. INT. ADUKE'S WORKSHOP — NIGHT", 'The loom is quiet.'
  ].join('\n');
  ok("THE WEAVER'S DAUGHTER still cuts as 5", starts(weaver) === 5,
     'cut as ' + starts(weaver));
  ok('  ...and the A-scene is one of them',
     startsAt.test('3A. INT. LAGOS OFFICE — CORRIDOR — CONTINUOUS'));

  // WHEN LOVE FINDS YOU was measured the same way on 26 December — 18 starts
  // before this change and 18 after — but it is a real unreleased film and
  // its headings are not committed. The shape that matters about it is a
  // numbered slug on one line, which the assertions above already cover.
}

console.log('\nAnd a line that is not a heading is still not a heading');
{
  ok('dialogue naming a scene is not a start',
     !startsAt.test('I printed the scene 4 pages you wanted.'));
  ok('a word beginning with INT is not INT',
     !startsAt.test('INTENSE argument between them.'),
     'the negative lookahead after SLATE_HEAD guards this');
  ok('a bare SCENE with no number is not a start', !startsAt.test('SCENE'));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
