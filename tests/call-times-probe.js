// Call times an AD has changed by hand.
//
// Slate staggers call times from the shooting order. That is a good first
// answer and never the last one: an actor is in makeup for an hour,
// another is driving from Ibadan, a third is wanted early because the
// director wants to rehearse. The AD knows; the scheduler cannot.
//
// Until now Slate's first answer was also its only one. The product
// testing intern reported this as "can users edit their Call Sheets after
// generating them?" — the call time is the thing they meant.
//
// Most of this file is about two failures that would both be silent:
// an edit that does not survive a rebuild, and an undo that does not undo.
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

// slateProductionDetails stands in for the real one; localStorage and
// slateDetailsKey are stubbed because what is under test is the override
// logic, not the browser.
// The sandbox builds itself — see tests/extract.js. This probe threw once
// already, when slateSetCallOverride stopped writing to localStorage
// directly and started going through slatePersistDetails: the hand-written
// list below did not know, and a probe that throws takes all of its
// assertions with it.
//
// The stand-ins stay: this is about what an AD's edit does to the override
// record, not about storage, and counting saves is how the probe knows the
// write happened at all.
const { sandbox: build } = require('./extract.js');

// Stand-ins handed in as globals, so this file keeps the references and can
// read what the code under test did to them. This is about what an AD's
// edit does to the override record, not about storage; counting setItem is
// how the probe knows the write happened at all.
const details = { cast_call_overrides: {} };
let saves = 0;
const store = {
  setItem() { saves++; },
  getItem() { return null; },
  removeItem() {}
};
const sandbox = build(
  ['slateCallOverrideKey', 'slateApplyCallOverrides', 'slateSetCallOverride'],
  { globals: {
      slateProductionDetails: details,
      localStorage: store,
      window: { slateProductionId: 'prod-A' },
      slateDetailsKey: () => 'k'
    } });
sandbox.key = sandbox.slateCallOverrideKey;
sandbox.apply = sandbox.slateApplyCallOverrides;
sandbox.set = sandbox.slateSetCallOverride;
sandbox.pd = () => details;
sandbox.saves = () => saves;

const { key, apply, set, pd } = sandbox;

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// A freshly generated call sheet, as the server returns one.
const sheet = (day) => ({
  shoot_day: day,
  cast_call_times: [
    { character: 'Adunni', cast_number: 1, call_time: '07:00', on_set: '08:30' },
    { character: 'Kunle',  cast_number: 2, call_time: '10:00', on_set: '11:30' }
  ]
});
const who = (cs, name) => cs.cast_call_times.filter(c => c.character === name)[0];

console.log('\nAn edit reaches the call sheet');
{
  set(1, 'Adunni', 'call_time', '06:00');
  const cs = apply(sheet(1));
  ok('the edited time is used', who(cs, 'Adunni').call_time === '06:00');
  ok('  ...and is marked as a person\'s decision',
     who(cs, 'Adunni').slate_call_edited === true,
     'an AD checking their own work before sending needs to see which '
     + 'times are theirs');
  ok('  ...while the untouched field keeps Slate\'s figure',
     who(cs, 'Adunni').on_set === '08:30');
  ok('  ...and another actor is not affected',
     who(cs, 'Kunle').call_time === '10:00'
     && who(cs, 'Kunle').slate_call_edited === undefined);
}

console.log('\nAn edit belongs to ONE day');
{
  // An actor's call differs from one day to the next. Keying on the
  // character alone would put Monday's six o'clock on Friday's sheet,
  // and a unit would arrive four hours early on the wrong morning.
  const friday = apply(sheet(3));
  ok('Monday\'s six o\'clock does not appear on Friday',
     who(friday, 'Adunni').call_time === '07:00',
     JSON.stringify(who(friday, 'Adunni')));
  ok('  ...and the key carries the day',
     key(1, 'Adunni') !== key(3, 'Adunni'));
  ok('  ...and is not confused by capitals',
     key(1, 'Adunni') === key(1, 'ADUNNI'),
     'a PM typing a name should not have to match our capitals');
}

console.log('\nAn edit survives a rebuild');
{
  // The one that decides whether this feature is used twice. A production
  // manager who adjusts six call times, rebuilds after a schedule change
  // and loses all six does not adjust them again — they go back to the
  // spreadsheet they were using before Slate.
  const rebuilt = apply(sheet(1));
  ok('a freshly generated sheet still carries the edit',
     who(rebuilt, 'Adunni').call_time === '06:00',
     'the override lives in production details, not on the generated sheet');
}

console.log('\nAnd an undo actually undoes');
{
  // The bug this nearly shipped with. apply() runs on every render, and
  // the first version overwrote cast_call_times with the overridden
  // values — so the second render applied overrides on top of overrides
  // and the generated time was gone. Clearing the box then left the
  // edited value in place: an undo that does not undo, visible only to
  // someone who tried it.
  const cs = sheet(1);
  apply(cs); apply(cs); apply(cs);
  ok('applying three times does not lose Slate\'s own answer',
     cs.slate_cast_generated
     && cs.slate_cast_generated.filter(c => c.character === 'Adunni')[0].call_time === '07:00',
     JSON.stringify(cs.slate_cast_generated));

  set(1, 'Adunni', 'call_time', '');
  apply(cs);
  ok('clearing the box puts Slate\'s figure back',
     who(cs, 'Adunni').call_time === '07:00',
     'got ' + who(cs, 'Adunni').call_time);
  ok('  ...and the "changed" marker goes with it',
     who(cs, 'Adunni').slate_call_edited === undefined);
}

console.log('\nNothing is left behind in storage');
{
  set(2, 'Kunle', 'on_set', '09:15');
  ok('an override is recorded', !!pd().cast_call_overrides[key(2, 'Kunle')]);
  set(2, 'Kunle', 'on_set', '');
  ok('clearing the last field removes the record entirely',
     pd().cast_call_overrides[key(2, 'Kunle')] === undefined,
     'empty objects accumulating per day per actor is a slow leak in '
     + 'storage a filmmaker never clears');
}

console.log('\nThe screen and the paper cannot disagree');
{
  // The worst version of this feature: the AD checks the screen, sends
  // the PDF, and the unit arrives at the one time nobody chose.
  ok('the renderer applies overrides',
     /slateApplyCallOverrides\(cs\)/.test(APP));
  ok('the PDF export applies them too, through the same function',
     /slateApplyCallOverrides\(slateCallsheet\)/.test(APP));

  const s = APP.indexOf('async function slateExportCallsheet');
  let d = 0, body = '';
  for (let j = APP.indexOf('{', s); j < APP.length; j++) {
    if (APP[j] === '{') d++;
    else if (APP[j] === '}') { d--; if (!d) { body = APP.slice(s, j + 1); break; } }
  }
  ok('  ...after the refusals, not before them',
     body.indexOf('slateCallsheetOutOfDate()') < body.indexOf('slateApplyCallOverrides')
     && body.indexOf('slateCallsheetAddress(slateCallsheet)') < body.indexOf('slateApplyCallOverrides'),
     'no sense editing a document we are about to refuse to export');
  ok('  ...and before the document is drawn',
     body.indexOf('slateApplyCallOverrides') < body.indexOf('slateDoc('));
}

console.log('\nSaved as they are typed, not on a button');
{
  // This used to look for localStorage.setItem(slateDetailsKey()) inside
  // slateSetCallOverride itself. The write now goes through
  // slatePersistDetails, which also uploads it — so the assertion follows
  // both links of the chain rather than one call site, and checks the part
  // that actually matters: the local write happens FIRST and synchronously,
  // before anything touches the network.
  ok('every change is written straight to storage',
     /slateSetCallOverride[\s\S]{0,900}slatePersistDetails\(/.test(APP),
     'an AD adjusting call times at eleven at night closes the tab, and a '
     + 'Save they did not press is six times they have to do again');
  ok('  ...and that write is local, synchronous, and before the upload',
     /function slatePersistDetails[\s\S]{0,300}localStorage\.setItem\(slateDetailsKey\(\)[\s\S]{0,600}slateSaveDetails/.test(APP),
     'a network call cannot promise what a synchronous local write can: if '
     + 'the upload is what saves, a closed tab on a bad connection loses '
     + 'the evening');
  ok('  ...on change, not on every keystroke',
     /addEventListener\('change', function \(ev\) \{[\s\S]{0,400}cs-time/.test(APP),
     '"0", "06", "06:" and "06:3" are all written on the way to 06:30, '
     + 'and a half-typed time briefly IS the call time');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
