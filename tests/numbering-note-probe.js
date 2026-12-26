// Which scenes have no number, not just how many.
//
// An unnumbered scene is included in the breakdown and prints a dash where
// its number goes. The note above the list said how many dashes there were
// and left the reader to find them: on the 14 December script that is three
// dashes somewhere in ninety-one rows. A production manager who cannot find
// a scene cannot check it, and a scene nobody can call is one that goes
// missing on the day.
//
// The note now names them — but only while naming helps. The assertions
// below are mostly about the edges of that "only": a script with no
// locations to name, and a script so badly numbered that a list of
// exceptions would be a wall of text instead of a warning.
const fs = require('fs');
const __p = require('path');
const APP = fs.readFileSync(__p.join(__dirname, '..', 'app.html'), 'utf8');

function block(decl) {
  const s = APP.indexOf(decl);
  if (s < 0) throw new Error('not found in app.html: ' + decl);
  let d = 0;
  for (let j = APP.indexOf('{', s); j < APP.length; j++) {
    if (APP[j] === '{') d++;
    else if (APP[j] === '}') { d--; if (!d) return APP.slice(s, j + 1); }
  }
  throw new Error('unbalanced: ' + decl);
}
function stmt(needle) {
  const s = APP.indexOf(needle);
  if (s < 0) throw new Error('not found in app.html: ' + needle);
  return APP.slice(s, APP.indexOf(';', s) + 1);
}

const sandbox = new Function(
  stmt('var SLATE_NO_NUMBER =') + '\n'
  + block('function slateSceneSlug') + '\n'
  + block('function slateNumberingNote') + '\n'
  + 'return { note: slateNumberingNote, slug: slateSceneSlug, DASH: SLATE_NO_NUMBER };'
)();

const { note, slug, DASH } = sandbox;
const unplaced = (loc, ie, tod) =>
  ({ scene_label: DASH, location: loc, int_ext: ie, time_of_day: tod });
const numbered = n => ({ scene_label: String(n) });

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

console.log('\nA scene is named the way it would be called out loud');

ok('a full heading becomes a slugline',
   slug({ location: 'Kitchen', int_ext: 'INT.', time_of_day: 'Day' })
     === 'INT. KITCHEN - DAY',
   JSON.stringify(slug({ location: 'Kitchen', int_ext: 'INT.', time_of_day: 'Day' })));

ok('a location on its own is enough',
   slug({ location: 'Kitchen' }) === 'KITCHEN',
   JSON.stringify(slug({ location: 'Kitchen' })));

// The empty-pieces case. "INT.  - " is worse than saying nothing: it looks
// like the breakdown lost the location rather than the script never
// carrying one.
ok('no location means no slug, not a hollow one',
   slug({ int_ext: 'INT.', time_of_day: 'DAY' }) === '',
   JSON.stringify(slug({ int_ext: 'INT.', time_of_day: 'DAY' })));

ok('  ...and neither does a blank scene', slug({}) === '' && slug(null) === '');

console.log('\nThe note names them while naming helps');

{
  const one = note([numbered(1), unplaced('Kitchen', 'INT.', 'Day'), numbered(3)]);
  ok('one unplaced scene is named', /INT\. KITCHEN - DAY/.test(one), one);
  ok('  ...in the singular', /It is: /.test(one) && !/They are: /.test(one), one);
  ok('  ...and still says it is not missing from the script',
     /not missing from your/.test(one));
}

{
  const three = note([
    unplaced('Kitchen', 'INT.', 'Day'),
    unplaced('Road', 'EXT.', 'Night'),
    unplaced('Car', 'INT.', 'Day'),
    numbered(4)
  ]);
  ok('three are all named', /KITCHEN/.test(three) && /ROAD/.test(three) && /CAR/.test(three));
  ok('  ...joined the way a person would say them',
     /, INT\. CAR - DAY\.|and INT\. CAR - DAY\./.test(three), three);
  ok('  ...in the plural', /They are: /.test(three));
}

// Past a handful the count IS the message. A script where most scenes went
// unmatched has a numbering problem, not a list of exceptions, and the note
// is an annotation on a PDF — a wall of sluglines there is one nobody reads.
{
  const many = note(Array.from({ length: 12 }, (_, i) => unplaced('Room ' + i, 'INT.', 'Day')));
  ok('twelve are counted, not listed',
     /12 scene/.test(many) && !/INT\. ROOM 0/.test(many),
     many.slice(0, 120));
  ok('  ...and the reader is still told what the dash means',
     /could not be matched to a number/.test(many));
}

// Mixed: some unplaced scenes have a location, some do not. Naming only
// part of the list reads as a complete list and sends the reader looking
// for scenes that were never in it.
{
  const mixed = note([
    unplaced('Kitchen', 'INT.', 'Day'),
    unplaced('', '', ''),
    numbered(3)
  ]);
  ok('a partial list is not offered as if it were whole',
     /2 scene/.test(mixed) && !/It is: |They are: /.test(mixed),
     mixed);
}

console.log('\nIt survives the trip to the PDF');

{
  // slatePdfNumberingNote strips tags and flattens the punctuation that the
  // PDF font cannot carry. Whatever is added here has to still read as a
  // sentence after that.
  const html = note([unplaced('Kitchen', 'INT.', 'Day'), numbered(2)]);
  const plain = html.replace(/<[^>]+>/g, '').replace(/—/g, '-').replace(/’/g, "'");
  ok('no markup survives into the plain text', !/[<>]/.test(plain), plain);
  ok('the scene is still named', /INT\. KITCHEN - DAY/.test(plain), plain);
  ok('no character the PDF font lacks',
     !/[\u2013\u2014\u2192\u2018\u2019\u201C\u201D]/.test(plain), plain);
}

console.log('\nNothing is said when there is nothing to say');
ok('an all-numbered script gets no note', note([numbered(1), numbered(2)]) === null);
ok('an empty breakdown gets no note', note([]) === null && note(null) === null);

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
