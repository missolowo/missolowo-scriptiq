// A flashback ends where the script says it ends.
//
//   node tests/flashback-probe.js
//
// WHY THIS FILE EXISTS
//
// On 14 December a 91-scene screenplay came back with 88 scenes marked
// FLASHBACK and not one marked BACK TO PRESENT. The script marked its
// returns on every single one of them. It wrote them like this:
//
//     INT. MYSTICAL TENT BAR - EVENING - BACK TO PRESENT
//     EXT. ABUJA - DAY - FLASHBACK
//
// The last dash-separated part of the slug line. Not a bracketed
// annotation, not a note beside a scene number — the two places the parser
// looked. So the flashback opened at scene 4, no return was ever
// recognised, and the span ran to the end of the film.
//
// A 1st AD reading that breakdown is told the entire picture needs period
// costume, hair and makeup. It went to a paying user.
//
// The fix reads a return out of the bare heading. It is allowed to produce
// ONE value, RETURN, because a return only ever CLOSES a span. It cannot
// open one. The worst a false positive can do is end a flashback a scene
// early; it can never spread one across a film. That asymmetry is what
// makes reading unbracketed text safe here, and it is the property these
// assertions exist to keep.
const fs = require('fs');
const __p = require('path');
const ROOT = __p.resolve(__dirname, '..');
const APP = fs.readFileSync(__p.join(ROOT, 'app.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

function block(needle) {
  const s = APP.indexOf(needle);
  if (s < 0) { console.error('NOT FOUND: ' + needle); process.exit(1); }
  let d = 0, end = -1;
  for (let j = APP.indexOf('{', s); j < APP.length; j++) {
    if (APP[j] === '{') d++;
    else if (APP[j] === '}') { d--; if (!d) { end = j + 1; break; } }
  }
  return APP.slice(s, end);
}

function stmt(needle) {
  const s = APP.indexOf(needle);
  if (s < 0) { console.error('NOT FOUND: ' + needle); process.exit(1); }
  return APP.slice(s, APP.indexOf(';', s) + 1);
}

// The phrase list lives in one place now, so both the reader and the
// is-this-only-a-transition test move together. The sandbox needs it.
const retIn = new Function(stmt('var SLATE_RETURN_RE')
  + '\n' + block('function slateReturnInHeading')
  + '; return slateReturnInHeading;')();
// The whole scan, so a layout can be tested end to end rather than one
// regex at a time. Testing the regexes alone is exactly how three of the
// four branches stayed broken for a day.
const marksIn = new Function('window', 'console',
  ['var SLATE_HEAD =', 'var SLATE_NUM  =', 'var SLATE_CONTD_RE', 'var SLATE_SCENE_MARKER',
   'var SLATE_NUM_ONLY_SRC', 'var slateHeadingSrc', 'var SLATE_SEQUENCE',
   'var SLATE_ROWS_PER_PAGE', 'var SLATE_CHARS_PER_ROW', 'var SLATE_RETURN_RE',
   'var SLATE_BACK_TO_LINE', 'var SLATE_FLASHBACK_HEAD_RE'].map(stmt).join('\n') + '\n'
  + ['function slateCleanSceneNumber', 'function slateLoneSceneNumber',
     'function slateNextNonBlank', 'function slateMarginNumberedHeading',
     'function slateNumberedSequenceHeading', 'function slateHeadTextAt',
     'function slateMontageBeat', 'function slateEndsSequence',
     'function slateSceneTypeFrom', 'function slateReturnInHeading',
     'function slateTransitionPlace', 'function slateFlashbackInHeading',
     'function slateTypeForHeading', 'function slateRowsIn',
     'function slateEighthsFromRows', 'function slateSceneNumbersIn',
     'function slateIsNotTitle', 'function slateSceneMarksIn'].map(block).join('\n')
  + '; return slateSceneMarksIn;')({}, { warn() {}, error() {}, log() {} });

const place = new Function(stmt('var SLATE_BACK_TO_LINE')
  + '\n' + block('function slateTransitionPlace')
  + '; return slateTransitionPlace;')();
const typeFrom = new Function(block('function slateSceneTypeFrom')
  + '; return slateSceneTypeFrom;')();

// ══════════════════════════════════════════════════
console.log('\nThe real headings from the 14 December script');
{
  // Taken verbatim from the shapes that run produced.
  ok('INT. MYSTICAL TENT BAR - EVENING - BACK TO PRESENT',
     retIn('INT. MYSTICAL TENT BAR - EVENING - BACK TO PRESENT') === 'RETURN');
  ok('  ...with a full stop after it',
     retIn('EXT. ROADSIDE - AFTERNOON - BACK TO PRESENT.') === 'RETURN');
  ok('  ...in the mixed case the script actually used',
     retIn('Ext. Roadside - Evening - Back To Present') === 'RETURN');
  ok('  ...and with the scene number run on, as the parse produced',
     retIn('INT. MYSTICAL TENT BAR - EVENING - BACK TO PRESENT27') === 'RETURN');
}

console.log('\nA flashback heading is NOT a return');
{
  ok('EXT. ABUJA - DAY - FLASHBACK', retIn('EXT. ABUJA - DAY - FLASHBACK') === null,
     'a return closes a span; reading one here would end the flashback at '
     + 'the scene that opens it');
  ok('INT. LIVING ROOM - LAGOS - NIGHT - FLASHBACK',
     retIn('INT. LIVING ROOM - LAGOS - NIGHT - FLASHBACK') === null);
}

console.log('\nA location that merely contains the word');
{
  // This one is from the same script: scenes 19 and 20 are "Backyard -
  // Lagos - Night". Any fix that tested for "back" alone would have ended
  // the flashback there and been wrong in the other direction.
  ok('EXT. BACKYARD - LAGOS - NIGHT is not a return',
     retIn('EXT. BACKYARD - LAGOS - NIGHT') === null,
     'this heading is in the very script that prompted the fix');
  ok('a bar called BACK TO BACK is not a return',
     retIn('INT. BACK TO BACK BAR - NIGHT') === null,
     '"back to" must be followed by original, previous, present or normal');
  ok('an ordinary heading is not a return',
     retIn('INT. KITCHEN - DAY') === null);
  ok('nothing at all is not a return',
     retIn('') === null && retIn(null) === null && retIn(undefined) === null);
}

console.log('\nThe other wordings a writer uses');
{
  ok('back to original scene', retIn('BACK TO ORIGINAL SCENE') === 'RETURN');
  ok('back to the present',    retIn('BACK TO THE PRESENT') === 'RETURN');
  ok('back to previous scene', retIn('BACK TO PREVIOUS SCENE') === 'RETURN');
  ok('back to normal',         retIn('BACK TO NORMAL') === 'RETURN');
  ok('  ...across a line break in spacing',
     retIn('INT. ROOM - DAY -  BACK   TO   PRESENT') === 'RETURN');
}

console.log('\nIt can only ever produce a RETURN');
{
  // The safety property. If this ever returns anything else, a false
  // positive stops ending flashbacks early and starts creating them.
  const everything = [
    'INT. ROOM - DAY - FLASHBACK', 'EXT. STREET - NIGHT - DREAM',
    'INT. BAR - DAY - MONTAGE', 'EXT. FIELD - DAY - INTERCUT',
    'INT. HALL - DAY - VISION', 'INT. ROOM - DAY - MEMORY',
    'BACK TO PRESENT', 'INT. KITCHEN - DAY'
  ].map(retIn).filter(Boolean);
  ok('every non-null answer is RETURN',
     everything.every((v) => v === 'RETURN'), JSON.stringify(everything));
}

console.log('\nThe bracketed form still wins where a writer used it');
{
  ok('a bracketed return is still read by slateSceneTypeFrom',
     typeFrom('BACK TO PRESENT') === 'RETURN');
  ok('  ...and a bracketed flashback still opens a span',
     typeFrom('FLASHBACK') === 'FLASHBACK');
  ok('  ...and an ordinary bracket is still harmless',
     typeFrom('MAIN HOUSE') === null);
}

console.log('\nEVERY branch of the scan reads a type the same way');
{
  // ── The assertion that was missing, and the bug it would have caught ──
  //
  // slateSceneMarksIn records a scene in four places, one per script
  // layout. Reading a return out of the heading was added to ONE of them.
  // The regexes were right and the unit tests passed, and a script that
  // writes "BACK TO SCENE:" was still read in one layout and missed in
  // three, because three branches never called them. Nothing here was
  // testing that they did.
  //
  // So this no longer checks for a particular line of code. It checks the
  // property: inside slateSceneMarksIn, no branch reads a type any way but
  // through the shared helper (or slateSceneTypeFrom on bracket text, which
  // is the one safe direct use). Add a fifth branch that forgets, and this
  // fails.
  const fnStart = APP.indexOf('function slateSceneMarksIn');
  let depth = 0, fnEnd = fnStart;
  for (let j = APP.indexOf('{', fnStart); j < APP.length; j++) {
    if (APP[j] === '{') depth++;
    else if (APP[j] === '}') { depth--; if (!depth) { fnEnd = j + 1; break; } }
  }
  const scan = APP.slice(fnStart, fnEnd);
  const flat = scan.replace(/\s*\n\s*/g, ' ');

  const pushes = (scan.match(/out\.push\(/g) || []).length;
  ok('the scan still has the four branches this covers',
     pushes === 4, pushes + ' out.push sites found, expected 4 — '
     + 'if a branch was added or removed, check it reads its type the same way');

  // Three of the four branches can carry a return (the fourth is reached
  // only for a montage beat). Each must reach the shared reader — directly
  // or through a variable assigned from it in the same branch.
  const calls = (scan.match(/slateTypeForHeading\(/g) || []).length;
  ok('  the shared reader is called in every branch that can carry a return',
     calls >= 3, 'only ' + calls + ' call(s) to slateTypeForHeading in the scan');

  ok('  no branch calls the loose readers directly any more',
     !/slateReturnInHeading\(raw\[i\]\)/.test(scan)
     && !/slateTransitionPlace\(raw\[i\]\)/.test(scan),
     'a direct call is a branch that can drift out of step with the others');

  ok('the shared reader exists and takes bracket text first',
     /function slateTypeForHeading\(bracketText, lineText, headText\)/.test(APP),
     'defining the helper and not calling it is how this silently stays broken');
  ok('  ...with the bracketed annotation taking precedence',
     /var t = bracketText \? slateSceneTypeFrom\(bracketText\) : null; if \(t\) return t;/
       .test(APP.replace(/\s*\n\s*/g, ' ')),
     'a writer who bracketed it meant it');
  ok('  ...and loose text can still only ever say RETURN',
     !/slateReturnInHeading[^;]*FLASHBACK/.test(APP)
     && /\? null : 'RETURN'\);/.test(APP.replace(/\s*\n\s*/g, ' ')),
     'the asymmetry is the whole licence for reading unbracketed text');
}

console.log('\nA return is read in every script layout, not just one');
{
  // Each of these is a real way a screenplay places its scene numbers. The
  // return is the same sentence in all of them; only the layout differs.
  // Three of these four were silently missing it.
  const layouts = {
    'number on its own line': 'SCENE 11\nINT. BAR - NIGHT - FLASHBACK\nAction.\n\nSCENE 12\nBACK TO SCENE:\nAction.\n',
    'number inline':          'SCENE 11\nINT. BAR - NIGHT - FLASHBACK\nAction.\n\nSCENE 12  BACK TO SCENE:\nAction.\n',
    'shooting-script margin': '11   INT. BAR - NIGHT - FLASHBACK   11\nAction.\n\n12   BACK TO SCENE:   12\nAction.\n'
  };
  Object.keys(layouts).forEach(function (label) {
    const ms = marksIn(layouts[label]);
    const rets = ms.filter(m => m.type === 'RETURN').length;
    ok('  ' + label, rets === 1,
       rets + ' returns read from ' + ms.length + ' marks — '
       + JSON.stringify(ms.map(m => [m.number, m.type])));
  });
}

console.log('\nA recorded RETURN still closes the span');
{
  // The consumer, unchanged by this fix but worth holding in place: a
  // RETURN sets slate_returns_to_present, and that is what the span loop
  // watches for.
  ok('RETURN sets slate_returns_to_present',
     /recType === 'RETURN'\) scene\.slate_returns_to_present = true/.test(APP));
  ok('  ...and the span loop closes on it',
     /if \(s\.slate_returns_to_present \|\| s\.scene_type === 'BACK TO PRESENT'\)/.test(APP));
  ok('  ...and a RETURN is never written out as a scene type',
     /slateAllTypes\[hi\] !== 'RETURN'/.test(APP),
     '"back to present" is where a flashback ends, not a kind of scene');
}

console.log('\n"BACK TO SCENE" — the other ten returns in the same script');
{
  // The first pass of this fix read four phrases and still missed ten
  // returns in the very screenplay that prompted it, because that writer
  // used a fifth. Each of these is a real heading from that run.
  ok('BACK TO SCENE:', retIn('BACK TO SCENE:') === 'RETURN');
  ok('  Back To Scene', retIn('Back To Scene') === 'RETURN');
  ok('  INT. OKON HOUSE - DAY - BACK TO SCENE',
     retIn('INT. OKON HOUSE - DAY - BACK TO SCENE') === 'RETURN');
  ok('  and the original four still read',
     ['BACK TO PRESENT', 'BACK TO THE PRESENT', 'back to normal',
      'BACK TO ORIGINAL', 'Back To Previous']
       .every(h => retIn(h) === 'RETURN'));
}

console.log('\nStill cannot invent a flashback');
{
  // The safety property, re-checked against the widened list: whatever is
  // handed in, the only non-null answer is RETURN. A false positive can
  // close a span a scene early. It can never open one.
  const tried = ['INT. BACK TO BACK BAR - NIGHT', 'EXT. BACKYARD - LAGOS - NIGHT',
                 'INT. SCENE DOCK - DAY', 'EXT. BACK GATE - SCENE OF THE CRIME - DAY',
                 'INT. ROOM - DAY - FLASHBACK', 'BACK TO SCENE:', '', null,
                 'EXT. GOING BACK TO SCHOOL - MORNING'];
  ok('every non-null answer is RETURN',
     tried.every(h => { const r = retIn(h); return r === null || r === 'RETURN'; }));
  ok('  a flashback marker is not a return',
     retIn('INT. ROOM - DAY - FLASHBACK') === null);
  ok('  "back to school" is not a return',
     retIn('EXT. GOING BACK TO SCHOOL - MORNING') === null,
     'the phrase list has to stay closed or this starts matching prose');
}

console.log('\nA transition line is not a place — the locations that run shipped');
{
  // Every string here is a location this parser actually produced on
  // 14 December, read back out of the stored breakdown. Ten scenes came
  // back located at "Back To Scene:", and the packer groups by location, so
  // ten scenes from across the film would have gathered into one shoot day
  // at a place that does not exist.
  ok('"Back To Scene:" names nowhere', place('Back To Scene:') === '');
  ok('  "Back To Present" names nowhere', place('Back To Present') === '');
  ok('  "Back To The Present" too', place('Back To The Present') === '');

  // ...and the two that DO name somewhere. Throwing the word Desert away
  // would have cost the 1st AD a real location on both.
  ok('"Back To Desert." returns to the Desert',
     place('Back To Desert.') === 'Desert');
  ok('  "Back To Desert Scene:" does too',
     place('Back To Desert Scene:') === 'Desert',
     'this one is why a closed phrase list could never have been enough');

  ok('an ordinary location is not a transition at all',
     place('Okon House') === null && place('Desert') === null);
  ok('  and INT./EXT. in front settles it',
     place('INT. BACK TO BACK BAR - NIGHT') === null
     && place('EXT. BACK GATE - DAY') === null,
     'the anchor is the whole guard here — without it a real bar becomes a return');
  ok('  a slug line with the return at the end keeps its room',
     place('INT. MYSTICAL TENT BAR - EVENING - BACK TO PRESENT') === null,
     'slateReturnInHeading reads that one; this must not touch the location');
  ok('  nothing at all is not a transition',
     place('') === null && place(null) === null);

  ok('the page rebuild asks before it stores a location',
     /var slateReturnTo = parsed\.int_ext \? null : slateTransitionPlace\(parsed\.location\)/
       .test(APP.replace(/\s*\n\s*/g, ' ')));
  ok('  ...and puts the recovered place in location, never in set',
     /location:\s*slateReturnTo === null \? parsed\.location : slateReturnTo/.test(APP)
     && /set:\s*slateReturnTo === null \? \(parsed\.set \|\| ''\) : ''/.test(APP),
     'a set nobody lights is the same fault wearing a different field name');
  ok('  ...and the scene itself is still built',
     !/slateReturnTo !== null\)\s*return null/.test(APP.replace(/\s*\n\s*/g, ' ')),
     'the writer numbered it; a scene that vanishes breaks conservation');
}

console.log('\nThe whole-line reader closes a span too');
{
  // These used to assert the one inline call site. That call site is gone:
  // every branch now goes through slateTypeForHeading, which is asserted
  // above, and the layouts are exercised end to end rather than by matching
  // a line of source. What remains here is the behaviour itself.
  ok('"BACK TO DESERT SCENE:" closes a span',
     marksIn('11   INT. BAR - NIGHT - FLASHBACK   11\nAction.\n\n'
           + '12   BACK TO DESERT SCENE:   12\nAction.\n')
       .filter(m => m.type === 'RETURN').length === 1,
     'scene 67 of that script is a 22-scene false flashback without this');
  ok('  ...and a real bar does not',
     marksIn('11   INT. BACK TO BACK BAR - NIGHT   11\nAction.\n')
       .every(m => m.type !== 'RETURN'),
     'the INT./EXT. anchor is what keeps this safe');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
