// What was agreed, against what the board actually gives them.
//
// A Nollywood cast deal is struck on the phone and in days: you say how
// many, they quote a fee for those days, it is sealed. One fee for an
// agreed number of days — only extras are paid per day. That number is a
// PROMISE made before any schedule exists, and Slate has until now
// produced boards that spread an actor across four days with nothing
// anywhere saying two were agreed.
//
// Deliberately NOT an availability calendar. A production manager often
// cannot say when an actor is free. They can always say what they agreed,
// the moment they hang up.
//
// The condition the Senior PM set, and the one most of this file is
// about: existing behaviour is unchanged when nothing is entered.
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

const agreed = new Function(
  block('function slateAgreedDaysFor') + '\nreturn slateAgreedDaysFor;')();

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

const DEALS = [
  { who: '3', agreed_days: 2 },
  { who: 'Adunni', agreed_days: 4 },
  { who: 'KUNLE', agreed_days: 1 }
];
const cast = (n, name) => ({ cast_number: n, character: name });

console.log('\nA promise is found however the production manager wrote it');

ok('by cast number', agreed(cast(3, 'Folake'), DEALS) === 2);
ok('by character name', agreed(cast(1, 'Adunni'), DEALS) === 4);
ok('  ...whatever case it was typed in',
   agreed(cast(2, 'kunle'), DEALS) === 1,
   'a PM typing a name at speed should not have to match our capitals');

console.log('\nSilence when nobody has negotiated');

// The default state of every production on the day this ships. If this
// returns anything but null, every actor is flagged and the grid is noise.
ok('a character with no agreement returns null',
   agreed(cast(9, 'Nobody'), DEALS) === null);
ok('  ...and so does a production with no agreements at all',
   agreed(cast(1, 'Adunni'), []) === null,
   'this is the condition the Senior PM set: unchanged when unused');
ok('  ...and a missing deals list does not throw',
   agreed(cast(1, 'Adunni'), null) === null && agreed(null, DEALS) === null);

console.log('\nA number that is not a number is not an agreement');

// Zero agreed days would read as "booked for nothing" and flag every day
// they work as an overrun. A blank or a typo must be absent, not zero.
ok('a null agreed_days is skipped, not read as zero',
   agreed(cast(1, 'X'), [{ who: '1', agreed_days: null }]) === null);
ok('a string is skipped',
   agreed(cast(1, 'X'), [{ who: '1', agreed_days: '2' }]) === null,
   'the parser produces numbers; anything else came from somewhere else');
ok('an empty who matches nothing',
   agreed(cast(1, 'X'), [{ who: '', agreed_days: 5 }]) === null);
ok('but a genuine zero-day deal is still refused at the door',
   agreed(cast(1, 'X'), [{ who: '1', agreed_days: 0 }]) === 0,
   'zero is a number and is returned; the PARSER is what drops empty '
   + 'lines, and that is asserted below');

console.log('\nThe parser keeps nonsense out of the field');
{
  const src = APP.slice(APP.indexOf("pd.cast_deals = g('pdCastDeals')"),
                        APP.indexOf("pd.cast_deals = g('pdCastDeals')") + 900);
  ok('a line with no readable number is dropped',
     /filter\(function \(d\) \{ return d\.who && d\.agreed_days !== null; \}\)/.test(src),
     'storing a blank as 0 would flag every day the actor works as an overrun');
  ok('the days field tolerates "2 days" as well as "2"',
     /replace\(\/\[\^0-9\]\/g, ''\)/.test(src),
     'a PM writing "2 days" has given us the number');
}

console.log('\nFreshness travels with the figure');
{
  const src = APP.slice(APP.indexOf('var prevDeals'),
                        APP.indexOf('var prevDeals') + 1200);
  ok('the timestamp is set only when the agreements actually change',
     /JSON\.stringify\(pd\.cast_deals\) !== prevDeals/.test(src),
     're-saving the hotel address must not make a six-week-old agreement '
     + 'look confirmed this morning');

  // A cast release printed off a stale agreement is a confident wrong
  // answer, and recalling a released actor is a renegotiation from the
  // weakest position a PM occupies.
  ok('the date is printed on the document, not kept in a settings screen',
     /Cast agreements last updated/.test(APP));
  ok('  ...and says what the number is and is not',
     /what was negotiated, not what anyone is free for/.test(APP),
     'an agreed day count is not an availability calendar and must not be '
     + 'read as one');
}

console.log('\nThe overrun is counted once, not once per block of columns');
{
  // The Day Out of Days splits into blocks of day columns. The row mapper
  // runs again for every block, so detection placed inside it would report
  // one problem twice on any schedule longer than one block.
  const dood = APP.slice(APP.indexOf('var slateOverruns = []'),
                         APP.indexOf('var slateOverruns = []') + 1400);
  ok('detection sits outside the row mapper',
     dood.indexOf('roster.forEach') < dood.indexOf('rows = roster.map')
     || dood.indexOf('rows = roster.map') === -1,
     'two problems reported where a production manager has one');
  ok('  ...and the row mapper only reads the number',
     !/slateOverruns\.push/.test(APP.slice(APP.indexOf('rows = roster.map'),
                                            APP.indexOf('rows = roster.map') + 900)));
}

console.log('\nThe grid still fits, and still says the same things');
{
  // The Agreed column is paid for out of the day columns.
  ok('the totals block was widened to pay for the new column',
     /LABEL_W = 47, TOTALS_W = 44, DAY_W = 10/.test(APP),
     'adding a column without paying for it overruns the table width');
  const perBlock = Math.max(1, Math.floor((180 - 47 - 44) / 10));
  ok('  ...leaving a readable number of day columns per block',
     perBlock >= 8, perBlock + ' day columns');

  // The arithmetic that keeps the table on the paper. The widest block is
  // label + every day column + totals, drawn from x=15 on a 210mm page
  // with a 15mm margin.
  const widest = 47 + (perBlock * 10) + 44;
  ok('  ...and the widest block still fits inside the margins',
     15 + widest <= 195,
     'table would run to ' + (15 + widest) + 'mm on a page that ends at 195mm');

  ['W', 'Agr', 'H', 'Tot'].forEach(function (c) {
    ok("the '" + c + "' column is still in the grid",
       new RegExp("label: '" + c + "'").test(APP));
  });

  ok('a character with no agreement prints a dot, not a zero',
     /agreed == null \? '·' : agreed/.test(APP),
     'a zero in the Agreed column reads as "booked for no days"');
}

console.log('\nNothing is said when there is nothing to say');
ok('the overrun sentences print only when there are overruns',
   /if \(slateOverruns\.length\) \{/.test(APP),
   'a standing "no overruns" line is one nobody reads by the third '
   + 'schedule, and then they do not read it the day it changes either');

// ── The deal is kept and the actor is still tied up ──
//
// Agreed two days, scheduled on days 1 and 4: two working days, so the
// fee is honoured and nothing is owed. But the actor holds four days open
// for a production they are fitting around two others, and the days
// between are days they cannot sell. That is how a cast member is lost
// between the deal and the shoot — not over money, over time.
//
// Needs no new input. The span is already computed and the agreement is
// already entered; the H column has been showing this all along in a
// notation that does not say why it matters.
console.log('\nAn actor can be tied up without being owed anything');
{
  const dood = APP.slice(APP.indexOf('var slateOverruns = [], slateSpreads = []'),
                         APP.indexOf('var totalDays = days.length;'));

  ok('the spread is measured from first day to last',
     /dr\[dr\.length - 1\] - dr\[0\] \+ 1/.test(dood),
     'span is the commitment; work is only the part that is paid for');

  ok('it is reported when the span exceeds what was agreed',
     /if \(span > agreed\)/.test(dood));

  // One problem, one sentence. An actor who is OWED days is the bigger
  // problem, and saying both about the same person reads as two faults.
  ok('an overrun returns early, so nobody gets both sentences',
     /slateOverruns\.push\([\s\S]{0,220}?return;/.test(dood),
     'an actor owed days and tied up is one conversation, not two');

  ok('a character with no agreement is skipped before any of it',
     /if \(agreed == null\) return;/.test(dood),
     'there is no basis to call a spread a problem when nobody has '
     + 'negotiated anything');

  ok('the sentence says the money is fine and the time is not',
     /The fee is not affected; their time is/.test(APP),
     'an AD reading this must not think they owe somebody money');

  ok('  ...and it is printed after the overruns, not before',
     APP.indexOf('if (slateOverruns.length) {') < APP.indexOf('if (slateSpreads.length) {'),
     'the expensive problem should be met first');

  ok('  ...and only when there is one', /if \(slateSpreads\.length\) \{/.test(APP));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
