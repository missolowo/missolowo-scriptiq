// A dash with a space on only one side.
//
// From a paying filmmaker's script, 28 December:
//
//     INT. Resort/Bedroom– Night 6
//
// The split required whitespace on BOTH sides of the dash, so this heading
// was never split at all. The whole tail stayed in the location, which then
// read as a place with a time of day and a story day inside it — and the
// location report carried "Resort/Bedroom– Night 6" as somewhere a unit
// could be sent.
//
// Whitespace on ONE side is now enough. That is the whole guard: a hyphen
// inside a word has whitespace on neither side, so DRIVE-IN, T-JUNCTION and
// MOTHER-IN-LAW'S HOUSE are untouched. Only a dash someone typed as a
// separator and spaced carelessly is treated as one.
//
// The number stays with the time of day, exactly as the script wrote it.
// "Night 6" is what it says; deciding that 6 means story day 6 would be a
// guess, and the filmmaker reads their own words back instead.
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
  stmt('var SLATE_HEAD') + stmt('var SLATE_NUM ') + stmt('var SLATE_SEQUENCE')
  + block('function slateReadSlashHeading') + block('function slateParseHeading')
  + 'return slateParseHeading;')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}
const shows = h => {
  const r = parse(h);
  return (r.int_ext || '-') + ' | ' + (r.time_of_day || '-') + ' | ' + JSON.stringify(r.location);
};
function reads(head, loc, tod) {
  const r = parse(head);
  ok('"' + head + '"', r.location === loc && (tod === undefined || r.time_of_day === tod),
     shows(head));
}

console.log('\nNo space before the dash');
{
  // The real heading, and the shape of it.
  reads('INT. Resort/Bedroom– Night 6', 'Resort/Bedroom', 'Night 6');
  reads('INT. KITCHEN– DAY', 'KITCHEN', 'DAY');
  reads('EXT. MARKET– MORNING 2', 'MARKET', 'MORNING 2');
  // The time of day keeps the number the script wrote. Deciding that 6 is a
  // story day would be an inference, and the filmmaker never asked for one.
  ok('the number stays with the time, not stripped away',
     parse('INT. Resort/Bedroom– Night 6').time_of_day === 'Night 6');
}

console.log('\nNo space after it either');
{
  reads('INT. HOUSE -DAY', 'HOUSE', 'DAY');
  reads('EXT. ROAD —NIGHT', 'ROAD', 'NIGHT');
  reads('INT. OFFICE –EVENING', 'OFFICE', 'EVENING');
}

console.log('\nBut a hyphen inside a word is not a separator');
{
  // THE GUARD. A hyphen with whitespace on neither side is part of the name,
  // and splitting there turns one location into two that no unit can find.
  reads('INT. DRIVE-IN - NIGHT', 'DRIVE-IN', 'NIGHT');
  reads('EXT. T-JUNCTION - DAY', 'T-JUNCTION', 'DAY');
  reads("INT. MOTHER-IN-LAW'S HOUSE - DAY", "MOTHER-IN-LAW'S HOUSE", 'DAY');
  reads('EXT. WELL-KNOWN SPOT - DAY', 'WELL-KNOWN SPOT', 'DAY');
  reads('INT. DRIVE-IN', 'DRIVE-IN');
  ok('  ...and a hyphenated place with no time keeps its hyphen',
     parse('INT. DRIVE-IN').location.indexOf('-') !== -1);
}

console.log('\nEverything that parsed before parses the same');
{
  reads('INT. KITCHEN - DAY', 'KITCHEN', 'DAY');
  reads('EXT. MARKET SQUARE — NIGHT', 'MARKET SQUARE', 'NIGHT');
  reads('INT. RECEPTION/OFFICE - DAY', 'RECEPTION/OFFICE', 'DAY');
  reads('INTERIOR/DAYLIGHT/ADUNNI LIVING ROOM', 'ADUNNI LIVING ROOM', 'DAYLIGHT');
  const set = parse('INT. LAGOS OFFICE - CORRIDOR - DAY');
  ok('a dash-separated set is still a set',
     set.location === 'LAGOS OFFICE' && set.set === 'CORRIDOR' && set.time_of_day === 'DAY',
     shows('INT. LAGOS OFFICE - CORRIDOR - DAY'));
  // The split carries a \s{2,} alternative for a heading separated by a run
  // of spaces instead of a dash. It can never fire: slateParseHeading
  // collapses all whitespace to single spaces before it splits, so by the
  // time the regex runs there are no runs left. That was true long before
  // this change; asserted here so the next reader does not trust it.
  const wide = parse('INT. KITCHEN    DAY');
  ok('a run of spaces does NOT separate, because whitespace is collapsed first',
     wide.time_of_day === '' || wide.time_of_day == null,
     shows('INT. KITCHEN    DAY'));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
