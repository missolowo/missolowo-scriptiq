// A heading written with slashes instead of dashes.
//
// IRIRI writes INTERIOR/DAYLIGHT/OWOLABI'S LIVINGROOM — three fields
// separated by slashes, in whatever order the writer reached for. 61 of
// its 63 headings are that shape. It is not a mistake; it is a format,
// and a common one on scripts typed in Word rather than in screenwriting
// software.
//
// slateParseHeading knew one separator, the dash. So INTERIOR matched,
// the [.\s]* after it consumed nothing because a slash is neither, and
// the whole of "/DAYLIGHT/OWOLABI'S LIVINGROOM" became the location.
//
// What that cost, on a real breakdown generated 26 December:
//   - Documents contradicted themselves: "/Daylight/Jide's Room — NIGHT".
//     The location said one thing and the time column another, on most
//     scenes, and a crew cannot act on a page that disagrees with itself.
//   - One room became four places, and the packer groups shoot days by
//     LOCATION — so a unit would be sent back to the same house on four
//     different days.
//   - The cover read 61 LOCATIONS for a film shot largely in one house.
//
// THE HEADINGS BELOW ARE INVENTED. The format is IRIRI's; the places are
// not. This repository is public and that screenplay is unreleased, and
// scene headings are screenplay content whatever else they are.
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

const parse = new Function(
  stmt('var SLATE_HEAD') + '\n'
  + stmt('var SLATE_NUM ') + '\n'
  + stmt('var SLATE_SEQUENCE') + '\n'
  + block('function slateReadSlashHeading') + '\n'
  + block('function slateParseHeading') + '\n'
  + 'return slateParseHeading;')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}
const shows = h => JSON.stringify(parse(h));

console.log('\nThe time of day comes out of the location, where it was hiding');
{
  const r = parse('INTERIOR/DAYLIGHT/ADUNNI LIVING ROOM');
  ok('int / ext is read', r.int_ext === 'INTERIOR', shows('INTERIOR/DAYLIGHT/ADUNNI LIVING ROOM'));
  ok('the time of day is read', r.time_of_day === 'DAYLIGHT');
  ok('and the location is only the location',
     r.location === 'ADUNNI LIVING ROOM',
     'it used to be the whole of "/DAYLIGHT/ADUNNI LIVING ROOM"');
  ok('  ...with no slash left in it', r.location.indexOf('/') === -1);
}

console.log('\nIn whatever order the writer reached for');
{
  // The first heading of IRIRI puts the time first and the int/ext
  // second. A format used by hand is a format used inconsistently.
  const r = parse('Daylight/interior/Adunni living room.');
  ok('time first still parses', r.time_of_day.toUpperCase() === 'DAYLIGHT', shows('Daylight/interior/Adunni living room.'));
  ok('  ...and the int/ext is still found', r.int_ext.toUpperCase() === 'INTERIOR');
  ok('  ...and the trailing full stop is not part of the place',
     r.location === 'Adunni living room', JSON.stringify(r.location));

  const r2 = parse('INTERIOR/DINING ROOM/NIGHT');
  ok('time last parses too', r2.time_of_day === 'NIGHT', shows('INTERIOR/DINING ROOM/NIGHT'));
  ok('  ...and does not eat the room', r2.location === 'DINING ROOM');
}

console.log('\nOne room is one location, whatever time it is shot');
{
  // The expensive fault. The packer groups shoot days by location, so
  // four spellings of one house are four journeys.
  const day = parse('INTERIOR/DAYLIGHT/ADUNNI LIVING ROOM');
  const night = parse('INTERIOR/NIGHT/ADUNNI LIVING ROOM');
  ok('day and night versions share a location',
     day.location === night.location,
     JSON.stringify([day.location, night.location]));
  ok('  ...while still differing on time',
     day.time_of_day !== night.time_of_day);
}

console.log('\nThe extra field is a set, the way a dash would make it one');
{
  const r = parse('INTERIOR/DAYLIGHT/SOYA VENTURES/OFFICE');
  ok('the place a unit drives to is the location',
     r.location === 'SOYA VENTURES', shows('INTERIOR/DAYLIGHT/SOYA VENTURES/OFFICE'));
  ok('  ...and the room it lights is the set', r.set === 'OFFICE',
     'a call sheet that collapses them sends a driver to "Soya Ventures - Office"');
}

console.log('\nAnd it leaves every other script alone');
{
  // The guard. A slash that separates a location from a set, in a heading
  // the dash reader already handles, must not be touched — nothing among
  // those fields is a time or an int/ext, so the slash reader declines.
  const r = parse('INT. RECEPTION/OFFICE - DAY');
  ok('a standard heading with a slash in the place is untouched',
     r.int_ext === 'INT' && r.time_of_day === 'DAY'
     && r.location === 'RECEPTION/OFFICE',
     shows('INT. RECEPTION/OFFICE - DAY'));

  const plain = parse('EXT. MARKET SQUARE - NIGHT');
  ok('an ordinary heading is unaffected',
     plain.int_ext === 'EXT' && plain.location === 'MARKET SQUARE'
     && plain.time_of_day === 'NIGHT', shows('EXT. MARKET SQUARE - NIGHT'));

  const set = parse('INT. LAGOS OFFICE - CORRIDOR - DAY');
  ok('a dash-separated set still becomes a set',
     set.location === 'LAGOS OFFICE' && set.set === 'CORRIDOR'
     && set.time_of_day === 'DAY', shows('INT. LAGOS OFFICE - CORRIDOR - DAY'));
}

console.log('\nWhat the dash reader found is never overwritten');
{
  // A heading carrying two answers is a question for the filmmaker, not
  // something to resolve silently in favour of whichever we read last.
  const r = parse('INT. KITCHEN/NIGHT - DAY');
  ok('the dash time wins when both are present',
     r.time_of_day === 'DAY', shows('INT. KITCHEN/NIGHT - DAY'));
  ok('  ...and the int/ext from the front wins too',
     r.int_ext === 'INT');
}

console.log('\nNothing recognisable means nothing changes');
{
  const r = parse('INT. A/B TESTING ROOM - DAY');
  ok('a slash with no time and no int/ext leaves the place whole',
     r.location === 'A/B TESTING ROOM', shows('INT. A/B TESTING ROOM - DAY'));

  const one = parse('INT. KITCHEN - DAY');
  ok('a heading with no slash at all is returned as it was',
     one.location === 'KITCHEN' && one.time_of_day === 'DAY');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
