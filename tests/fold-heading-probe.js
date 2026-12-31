// Give the model the heading we already read.
//
// A great many scripts put the scene number on its own line:
//
//     SCENE2
//     INTERIOR/NIGHT/A BEDROOM
//
// slateSceneMarksIn joins those into one heading and records the number — 59
// of 65 headings on one real script. Then the model is sent the RAW text,
// where they are still two lines, and the prompt tells it to copy the number
// from the heading. The heading it sees has no number, so it returns null,
// and it is right to.
//
// WHAT THAT COST, measured on that script's 26 December run: with no number
// from the model, the only thing left to pair a returned scene with a page
// heading is its LOCATION TEXT. A script that returns to the same rooms gives
// many scenes the same location — 64 scenes carried 40 distinct location
// strings between them. The matcher paired 38 of 65 and 27 came back as empty
// rows. Scene 4's kitchen scored a perfect 1.00 against the right model scene
// and lost it to scene 59's kitchen, which the alignment reached first.
//
// So: not a cleverer matcher, and not a changed prompt. Stop hiding from the
// model the heading we have already worked out.
//
// THE SAFETY PROPERTY, and the last section here is the one that matters:
// folding changes only the text that GOES OUT. Page counts, eighths and the
// scene marks are all measured from the untouched script. If folding ever
// changes what slateSceneMarksIn reads, this probe fails and the change is
// wrong, however good the matching gets.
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
// Pull the fold and everything it reaches for. A probe that pastes a function
// without its callees throws instead of failing, and takes its assertions out
// of the suite total with it — four probes did exactly that this week.
const deps = ['var SLATE_HEAD', 'var SLATE_NUM ', 'var SLATE_SEQUENCE',
              'var SLATE_SCENE_MARKER', 'var SLATE_NUM_ONLY_SRC', 'var slateHeadingSrc'];
const fns = ['function slateNextNonBlank', 'function slateCleanSceneNumber',
             'function slateLoneSceneNumber', 'function slateFoldHeadingNumbers'];
const fold = new Function(
  deps.map(stmt).join('\n') + fns.map(block).join('\n')
  + 'return slateFoldHeadingNumbers;')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}
const lines = t => fold(t).split('\n');

console.log('\nThe number joins the slug beneath it');
{
  const out = lines('SCENE2\nINTERIOR/NIGHT/A BEDROOM\nShe lies awake.');
  ok('two lines become one heading',
     out[0] === 'SCENE2 INTERIOR/NIGHT/A BEDROOM', JSON.stringify(out[0]));
  ok('  ...and the action below is untouched',
     out[1] === 'She lies awake.', JSON.stringify(out[1]));

  const spaced = lines('SCENE 7\n\n\nINT. KITCHEN - DAY\nShe cooks.');
  ok('blank lines between the two are closed up',
     spaced[0] === 'SCENE 7 INT. KITCHEN - DAY', JSON.stringify(spaced[0]));
  ok('  ...and they go with the join, not left dangling',
     spaced[1] === 'She cooks.', JSON.stringify(spaced));

  const dashed = lines('12.\nEXT. MARKET - NIGHT');
  ok('a bare numeral works too', dashed[0] === '12. EXT. MARKET - NIGHT',
     JSON.stringify(dashed[0]));
}

console.log('\nA number that is the WHOLE heading is left alone');
{
  // Korean and Japanese write the number AS the heading, with no INT/EXT
  // word anywhere. Folding one of those onto the action line below would
  // destroy the scene break rather than clarify it.
  const kr = lines('씬 12\n안으로 들어간다');
  ok('a Korean number heading is not folded into its action',
     kr[0] === '씬 12' && kr[1] === '안으로 들어간다', JSON.stringify(kr));

  const lone = lines('SCENE 5\nHe walks in.\nSCENE 6\nShe follows.');
  ok('a number followed by action stays on its own line',
     lone[0] === 'SCENE 5' && lone[1] === 'He walks in.', JSON.stringify(lone.slice(0, 2)));
  ok('  ...and so does the next one', lone[2] === 'SCENE 6');
}

console.log('\nAnd a script that already writes it properly is untouched');
{
  const ordinary = 'INT. KITCHEN - DAY\nShe cooks.\n\nEXT. MARKET - DAY\nShe buys fish.';
  ok('byte for byte identical', fold(ordinary) === ordinary,
     JSON.stringify(fold(ordinary)));

  const numbered = '12. INT. KITCHEN - DAY\nShe cooks.';
  ok('a heading already carrying its number is identical',
     fold(numbered) === numbered, JSON.stringify(fold(numbered)));

  const oneLine = 'SCENE 2 INT. KITCHEN - DAY\nShe cooks.';
  ok('  ...including the SCENE-word form', fold(oneLine) === oneLine);

  ok('empty text survives', fold('') === '');
  ok('null survives', fold(null) === '');
}

console.log('\nNothing but line breaks is removed');
{
  const src = 'SCENE1\nINT. A - DAY\nAction.\n\nSCENE2\nINT. B - NIGHT\nMore action.';
  const out = fold(src);
  const strip = t => t.replace(/\s+/g, ' ').trim();
  ok('every word survives the fold', strip(out) === strip(src),
     JSON.stringify(strip(out)) + '\n         ' + JSON.stringify(strip(src)));
  ok('  ...and the text gets SHORTER, never longer', out.length <= src.length,
     src.length + ' -> ' + out.length);
}

console.log('\nTHE SAFETY PROPERTY: Slate still reads the same script');
{
  // Folding changes what the MODEL is asked, never what Slate claims the
  // page says. If the mark count ever moves, page counts and eighths move
  // with it and every document starts lying about the script.
  const marksIn = new Function(
    deps.map(stmt).join('\n')
    // Resolved by running it until nothing more was missing, rather than
    // listed from memory. A missing callee here throws rather than fails,
    // and takes the whole probe's assertions out of the suite total.
    + ['var SLATE_CONTD_RE', 'var SLATE_RETURN_RE', 'var SLATE_LOC_STRUCTURAL',
       'var SLATE_BACK_TO_LINE', 'var SLATE_ROWS_PER_PAGE', 'var SLATE_CHARS_PER_ROW']
        .map(n => { try { return stmt(n); } catch (e) { return ''; } }).join('\n')
    + ['function slateEighthsFromRows', 'function slateRowsIn',
       'function slateSceneTypeFrom', 'function slateHeadTextAt',
       'function slateTransitionPlace', 'function slateReturnInHeading',
       'function slateTypeForHeading', 'function slateCleanSceneNumber',
       'function slateMontageBeat', 'function slateNumberedSequenceHeading',
       'function slateMarginNumberedHeading', 'function slateNextNonBlank',
       'function slateLoneSceneNumber', 'function slateEndsSequence',
       'function slateFlashbackInHeading', 'function slateSceneMarksIn']
        .map(n => { try { return block(n); } catch (e) { return ''; } }).join('\n')
    + 'return slateSceneMarksIn;')();

  const script = [
    'SCENE1', 'INT. WORKSHOP - DAY', 'She weaves.', '',
    'SCENE2', 'EXT. MARKET - MORNING', 'She walks.', '',
    'SCENE3', '', 'INT. OFFICE - DAY', 'She waits.', '',
    'SCENE 4', 'He walks in with no slug at all.', '',
    'SCENE5', 'INT. WORKSHOP - NIGHT', 'The loom is quiet.'
  ].join('\n');

  const before = marksIn(script);
  const after = marksIn(fold(script));
  const n = x => (x.numbers || x).length;
  ok('the same number of scenes is read', n(before) === n(after),
     n(before) + ' before, ' + n(after) + ' after');
  const nums = x => (x.numbers || x).map(m => String(m.number));
  ok('  ...carrying the same numbers', nums(before).join(',') === nums(after).join(','),
     nums(before).join(',') + '  vs  ' + nums(after).join(','));
  ok('  ...and the scene with no slug is still its own scene',
     nums(after).indexOf('4') !== -1, nums(after).join(','));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
