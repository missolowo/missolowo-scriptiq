// The title, read off the front matter.
//
// A filmmaker signed up on 28 December and ran his first breakdown two
// minutes later. His production came out titled:
//
//     (Printed with the demonstration version of Fade In)
//
// Fade In's trial stamps that on the first page, above the real title, and
// it was taken as the title — printed on the cover of all three documents.
// The first thing he ever saw Slate produce. Someone writing on a trial
// version is exactly the person trying a new tool for the first time, so
// this is a first-impression bug rather than an edge case.
//
// The scan that picks the title had never been tested, and could not be: it
// lived inline inside a function that needs a DOM and a whole script to run,
// so the only thing a probe could reach was the line filter it calls. Two
// real screenplays had already gone out with the wrong title on the cover —
// one with a credit line, one with this watermark — and neither was a case
// any test could have caught. It is a function now.
// The film titles below are INVENTED. The watermark line is the real one —
// it is a product's boilerplate, not anybody's work — but the titles it sat
// above belong to a paying customer's unreleased films, and this repository
// is public.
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
const env = new Function(
  block('function slateIsNotTitle') + block('function slateTitleFromFrontMatter')
  + 'return { title: slateTitleFromFrontMatter, notTitle: slateIsNotTitle };')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}
const titleOf = lines => env.title(lines);

console.log('\nA trial watermark is not the title');
{
  // The real page, in the real order: the stamp sits ABOVE the title.
  const fadeIn = [
    '(Printed with the demonstration version of Fade In)', '',
    'THE HARMATTAN YEARS', '', 'Written by', '', 'A Filmmaker', '', '18/11/2026'
  ];
  ok('the stamp is skipped and the real title found',
     titleOf(fadeIn) === 'THE HARMATTAN YEARS', JSON.stringify(titleOf(fadeIn)));

  ok('without the brackets too',
     env.notTitle('Printed with the demonstration version of Fade In'));
  ok('created with a named tool', env.notTitle('Created with WriterDuet'));
  ok('made with another', env.notTitle('Made with Celtx'));
  ok('written with another', env.notTitle('Written with Final Draft'));
  ok('a bare trial marker on its own line', env.notTitle('DEMONSTRATION VERSION'));
  ok('  ...unregistered', env.notTitle('Unregistered version'));
  ok('  ...evaluation', env.notTitle('Evaluation copy'));
}

console.log('\nAnd a real title that merely sounds like one is kept');
{
  // Permissive is right for rejecting, but not at any price. These are the
  // titles a loose rule would eat.
  ok('"Made In Lagos"', !env.notTitle('Made In Lagos'));
  ok('"Created Equal"', !env.notTitle('Created Equal'));
  ok('"The Trial"', !env.notTitle('The Trial'));
  ok('"A Demo Of Courage"', !env.notTitle('A Demo Of Courage'));
  ok('"Printed Matter"', !env.notTitle('Printed Matter'));
}

console.log('\nThe credit trap that cost a real cover');
{
  // A credit LABEL and the person it credits sit on separate lines. The
  // label is recognised; the name below it looks exactly like a title, and
  // one screenplay went out with the writer's name on every cover.
  ok('the name under STORY BY is not the title',
     titleOf(['STORY BY', 'OLALEKAN AFEEZ (OLAFEEZ)', '', 'IRIRI']) === 'IRIRI');
  ok('  ...nor under a bare "by"',
     titleOf(['by', 'A Writer', '', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('  ...and only ONE line is skipped after the label',
     titleOf(['WRITTEN BY', 'A Writer', 'THE REAL TITLE']) === 'THE REAL TITLE');
}

console.log('\nEverything else the front matter throws at it');
{
  ok('a date is not a title', titleOf(['18/11/2026', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('a page number is not', titleOf(['Page 1', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('an email is not', titleOf(['writer@example.com', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('a phone number is not', titleOf(['+234 801 234 5678', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('FADE IN is not', titleOf(['FADE IN:', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('a draft marker is not', titleOf(['Second Draft', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('  ...nor "Final Draft", which is also a product name',
     titleOf(['Final Draft', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('  ...nor a revision colour, which tells a crew which pages they hold',
     titleOf(['Pink Revision', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('  ...nor "Shooting Draft"',
     titleOf(['Shooting Draft', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('  ...but a film called "The Final Draft" is still a title',
     titleOf(['The Final Draft']) === 'The Final Draft');
  ok('a copyright line is not', titleOf(['© 2026 A Filmmaker', 'RIVER AND STONE']) === 'RIVER AND STONE');
  ok('a "Title:" prefix is stripped off',
     titleOf(['Title: River And Stone']) === 'River And Stone');
  ok('runs of whitespace inside a title are collapsed',
     titleOf(['THE    HARMATTAN     YEARS']) === 'THE HARMATTAN YEARS');
}

console.log('\nAnd it says so plainly when there is no title');
{
  // null, not an empty string and not a guess — the caller falls back to the
  // uploaded filename, which is usually the title when a script has no
  // title page at all.
  ok('nothing usable returns null', titleOf(['', '17/09/2026', 'Page 1']) === null);
  ok('an empty front matter returns null', titleOf([]) === null);
  ok('no front matter at all returns null', titleOf(null) === null);
  ok('a page of only credits returns null',
     titleOf(['WRITTEN BY', 'A Writer', 'DIRECTED BY', 'Another']) === null);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
