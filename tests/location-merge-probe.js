// One room, named either way round.
//
// From a paying filmmaker's schedule, 28 December. The shape is hers;
// the names below are invented, because that screenplay is her client's and
// this repository is public:
//
//     Temi And Tunde's Guest Room
//     Tunde And Temi's Guest Room
//
// One room. slateLocationKey joined the words in the order written, so those
// keyed as adaandtundeguestroom and tundeandadaguestroom — two rows
// in the location report, two groups in the packer. The packer groups shoot
// days by LOCATION, so a unit is sent to the same room on two separate days
// and the producer pays for the second trip.
//
// This was that filmmaker's own request, sent on 9 December: group similar
// locations. Three weeks later it caught her own script.
//
// The obvious fix — sort every location's words — is wrong, and the
// assertions below are what keep anyone from reaching for it: "Room 1 House
// 2" and "Room 2 House 1" are different rooms that sort to the same key, and
// merging those sends one unit where two were needed. A name carrying "and"
// is a name listing things that can be listed either way round; a name
// without one is not.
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
const key = new Function(
  stmt('var SLATE_LOC_STRUCTURAL') + block('function slateLocationKey')
  + 'return slateLocationKey;')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}
const merges = (a, b) => key(a) === key(b);
function same(a, b) {
  ok('"' + a + '"  is  "' + b + '"', merges(a, b),
     key(a) + '   vs   ' + key(b));
}
function apart(a, b) {
  ok('"' + a + '"  is NOT  "' + b + '"', !merges(a, b),
     'both key to ' + key(a));
}

console.log('\nTwo people share a room, and either name can come first');
{
  same("Temi And Tunde's Guest Room", "Tunde And Temi's Guest Room");
  same('Ada & Tunde Room', 'Tunde & Ada Room');
  // The ampersand nearly escaped: it is stripped as punctuation long before
  // the joining-word rule reads the words, so it has to become "and" first.
  same("Ngozi & Sade's Bedroom", "Sade and Ngozi's Bedroom");
  // Already in that same script, and a genuine pair of spellings for one room.
  same('Hotel Wine And Paint Room', 'Hotel Paint And Wine Room');
}

console.log('\nAnd it does NOT merge places that merely share words');
{
  // THE ASSERTION THAT GUARDS THE WHOLE DESIGN. Sorting every location's
  // words would pass every test above and break this one, and nobody would
  // notice until a unit arrived at the wrong room.
  apart('Room 1 House 2', 'Room 2 House 1');
  apart('Hotel Lounge', 'Hotel Bar');
  apart('Hotel Corridor', 'Hotel Room Corridor');
  // Different tails. Whether these are one room is a question for the
  // filmmaker, and guessing costs a journey either way.
  apart("Ngozi And Sade's Bedroom", "Sade And Ngozi's Guest Room");
  // "and" has to sit BETWEEN two words to be joining anything.
  apart('And Then There Were None', 'None Then There Were And');
}

console.log('\nEverything the key did before, it still does');
{
  same("Baale's House", 'BAALE HOUSE');
  same('Ilé Shina', "Shina's house");          // Yorùbá
  same("UTOMI'S MANSION", 'Utomi’s Mansion');  // the two apostrophe characters
  apart('House', 'Compound');                   // a bare structural word stands
  ok('a location with no words at all keys to nothing', key('—') === '');
}

console.log('\nA gap this does NOT close, recorded so it stays visible');
{
  // The example SHE wrote on 9 December, and it still does not merge:
  //   The Danjumas mansion   -> thedanjumasmansion
  //   The Danjuma's mansion  -> thedanjumamansion
  // The apostrophe-s is stripped as a possessive; the bare s on "Danjumas"
  // is not, and there is no safe way to strip it in the key. Any rule that
  // drops a trailing s turns Lagos into Lago, Bus into Bu and Gas into Ga —
  // unacceptable in a product built for Nigerian filmmakers.
  //
  // Closing it needs a different shape: a pass over the finished location
  // map that merges two keys differing by exactly one trailing s. That is a
  // separate change with its own risks, and it is a decision for the founder
  // rather than something to slip in here.
  ok('the Danjuma pair still keys apart, and this records it',
     !merges('The Danjumas mansion', "The Danjuma's mansion"),
     'if this fails the gap was closed — turn this into a same() and delete this note');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
