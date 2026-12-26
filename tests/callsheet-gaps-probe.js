// The dashes on a call sheet, and whether anybody is told what they mean.
//
// A real call sheet from 26 December printed eleven of them: nearest
// hospital, base camp, base camp maps, crew parking, all four key
// contacts, and every weather row. Every one is a Production Details
// field the filmmaker could have filled in thirty seconds, and nothing
// anywhere said so. A dash is indistinguishable from "Slate could not
// work this out", so the filmmaker concludes the product is missing
// something rather than that they are.
//
// Same fault as the Workspace had: the feature exists, the product does
// not mention it, and the person concludes it is absent. The product
// testing intern reported this as "can users edit their Call Sheets?" —
// which is the question somebody asks when they cannot find the thing
// that already edits them.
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
  return APP.slice(s, APP.indexOf('];', s) + 2);
}

const sandbox = new Function(
  stmt('var SLATE_CS_FIELDS = [') + '\n'
  + 'function slateEscapeHtml(s){return String(s);}\n'
  + block('function slateCallsheetGaps(pd)') + '\n'
  + block('function slateCallsheetGapsHtml(pd)') + '\n'
  + 'return { gaps: slateCallsheetGaps, html: slateCallsheetGapsHtml };')();

const { gaps, html } = sandbox;

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// The call sheet Elizabeth generated on 26 December: nothing filled in.
const EMPTY = {};
const FULL = {
  hospital: 'LUTH, Idi-Araba', base_camp: 'Car park', crew_parking: 'Compound gate',
  catering: 'Mama Nkechi', director: 'A', producer: 'B', first_ad: 'C',
  line_producer: 'D', weather_high: '31', sunrise_sunset: '06:42 / 18:55'
};

console.log('\nA call sheet with nothing filled in says so');
{
  const g = gaps(EMPTY);
  ok('the hospital is missed on its own', g.safety.length === 1, JSON.stringify(g.safety));
  ok('  ...and it is the nearest hospital, not something else',
     g.safety[0] === 'Nearest hospital');
  ok('the other blanks are gathered', g.logistics.length + g.contacts.length
     + g.weather.length === 9, JSON.stringify(g));

  const h = html(EMPTY);
  ok('the notice names the hospital first and plainly',
     h.indexOf('No nearest hospital') !== -1
     && h.indexOf('No nearest hospital') < h.indexOf('Blank on this call sheet'),
     'an AD scanning this should not have to find it in a list');
  ok('  ...and says why that one matters',
     /nowhere to go/.test(h),
     'the dash is the problem, not the empty field');
  ok('  ...and the box is drawn in the warning colour',
     /--warn/.test(h));
  ok('every other blank is named, not counted',
     /Base camp/.test(h) && /1st AD/.test(h) && /Weather/.test(h),
     '"9 fields are blank" sends somebody hunting; the names do not');
  ok('  ...and it says where to fix them',
     /Production Details/.test(h),
     'the entire point: these are fillable and nobody knew');
}

console.log('\nA call sheet with everything filled in says nothing at all');
{
  const g = gaps(FULL);
  ok('no gaps found', g.safety.length === 0 && g.logistics.length === 0
     && g.contacts.length === 0 && g.weather.length === 0, JSON.stringify(g));
  ok('and the notice is empty, not an "all good" box',
     html(FULL) === '',
     'a standing reassurance is one nobody reads by the third call sheet, '
     + 'and then they do not read it the day it changes either');
}

console.log('\nThe hospital alone, and everything else alone');
{
  const onlyHospitalMissing = Object.assign({}, FULL, { hospital: '' });
  const h1 = html(onlyHospitalMissing);
  ok('a missing hospital alone still raises the notice', h1 !== '');
  ok('  ...in the warning colour', /--warn/.test(h1));
  ok('  ...and does not invent a list of other blanks',
     !/Blank on this call sheet/.test(h1), h1.slice(0, 160));

  const onlyContactsMissing = Object.assign({}, FULL, { director: '', producer: '' });
  const h2 = html(onlyContactsMissing);
  ok('missing contacts raise a quieter notice', h2 !== '' && !/--warn/.test(h2),
     'no hospital problem means no warning colour; this is information, '
     + 'not an alarm');
  ok('  ...naming exactly what is blank',
     /Director, Producer/.test(h2), h2.slice(0, 200));
}

console.log('\nWhitespace is not a value');
ok('a field holding only spaces counts as blank',
   gaps({ hospital: '   ' }).safety.length === 1,
   'someone clearing a field often leaves a space behind, and a call sheet '
   + 'would print that as empty anyway');
ok('a numeric zero is a value, not a blank',
   gaps(Object.assign({}, FULL, { weather_high: 0 })).weather.length === 0,
   'zero degrees is a temperature');

console.log('\nIt is on the screen, not on the document');
// The PDF goes to a crew. A document handed to a unit must not carry a
// note telling the production manager what they forgot.
ok('the notice is rendered into the Workspace, not the PDF',
   /slateCallsheetGapsHtml\(typeof slateProductionDetails/.test(APP)
   && !/pdf\.annotation\([^)]*slateCallsheetGaps/.test(APP),
   'the call sheet is the production manager\'s document to hand over; '
   + 'our reminders are not part of it');

ok('  ...beside the address line that already does this',
   APP.indexOf('add the address under Production Details')
     < APP.indexOf('slateCallsheetGapsHtml(typeof slateProductionDetails'),
   'one voice, one place, rather than two notices in two styles');

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
