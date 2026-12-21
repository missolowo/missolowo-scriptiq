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

const retIn = new Function(block('function slateReturnInHeading')
  + '; return slateReturnInHeading;')();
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

console.log('\nIt is wired into the heading scan, not merely defined');
{
  ok('the heading push reads it',
     /type:\s*\(hp \? slateSceneTypeFrom\(hp\[1\]\) : null\)\s*\|\|\s*slateReturnInHeading\(raw\[i\]\)/
       .test(APP.replace(/\s*\n\s*/g, ' ')),
     'defining the helper and not calling it is how this silently stays broken');
  ok('  ...with the bracketed annotation taking precedence',
     APP.indexOf('slateSceneTypeFrom(hp[1])') < APP.indexOf('slateReturnInHeading(raw[i])'),
     'a writer who bracketed it meant it');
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

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
