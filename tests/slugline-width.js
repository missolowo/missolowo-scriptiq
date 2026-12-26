// A slugline cannot run off the page.
//
//   node tests/slugline-width.js   (needs jspdf installed locally)
//
// Found in a real breakdown on 26 December. Scene 8 of WHEN LOVE FINDS YOU
// printed:
//
//   INT. Sikira's Sitting Room — NIGHT (BACK TO PRESENT)  p.5  0 3/8
//     Story Day 1  [BACK TO P
//
// cut off mid-word. jsPDF's doc.text() with no width does not clip or
// complain — it draws past the right margin and the rest is simply not on
// the paper. Nothing reported a fault, the PDF looked finished, and a
// breakdown sheet that loses information at the right margin is worse than
// one that wraps because the crew cannot tell anything is gone.
//
// Two causes, both fixed:
//   1. The type label was printed even when the script's own heading
//      already said it, so "BACK TO PRESENT" appeared twice on one line.
//   2. slugline() had no width at all, so anything long was lost rather
//      than wrapped.
//
// A flashback scene fits only because it carries no story day. The RETURN
// carries one, and "BACK TO PRESENT" is the longest label in the
// vocabulary — so the scene that proves the flashback fix works is the
// exact scene that overflows.
const { jsPDF } = require('jspdf');
const fs = require('fs');
const APP = fs.readFileSync(require('path').join(__dirname, '..', 'app.html'), 'utf8');

const doc = new jsPDF();
doc.setFontSize(9);
doc.setFont('courier', 'bold');

const LEFT = 34, RIGHT = 195, USABLE = RIGHT - LEFT;

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

console.log('\nThe line that was cut in half');

const head = "INT. Sikira's Sitting Room — NIGHT (BACK TO PRESENT)";
const meta = '   p.5' + '   0 3/8' + '   Story Day 1';

const before = head + meta + '   [BACK TO PRESENT]';
const after  = head + meta;   // the label dropped, because the heading says it

ok('the old line really did overflow — the bug was not imagined',
   doc.getTextWidth(before) > USABLE,
   doc.getTextWidth(before).toFixed(1) + 'mm into ' + USABLE + 'mm');

ok('  ...and by roughly the width of the duplicate',
   doc.getTextWidth(before) - doc.getTextWidth(after) > 20,
   'the duplicate label was '
   + (doc.getTextWidth(before) - doc.getTextWidth(after)).toFixed(1) + 'mm of it');

ok('without the duplicate it fits on one line',
   doc.getTextWidth(after) <= USABLE,
   doc.getTextWidth(after).toFixed(1) + 'mm into ' + USABLE + 'mm');

ok('  ...and the flashback it returns from still fits too',
   doc.getTextWidth("INT. Sikira's Sitting Room — NIGHT (FLASHBACK)   p.4   0 3/8") <= USABLE);

console.log('\nAnd if something is long anyway, it wraps rather than vanishes');

// A location name long enough to overflow on its own, with no duplicate to
// blame. Wrapping is the only thing standing between this and lost text.
const monster = 'INT. The Long Room Above The Generator Workshop On Surulere Street — NIGHT'
              + '   p.12   1 3/8   Story Day 4   [FLASHBACK]';
const wrapped = doc.splitTextToSize(monster, USABLE);
ok('a line too long for the page becomes more than one line',
   wrapped.length > 1, wrapped.length + ' line(s)');
ok('  ...and every line of it fits',
   wrapped.every(l => doc.getTextWidth(l) <= USABLE),
   JSON.stringify(wrapped.map(l => +doc.getTextWidth(l).toFixed(1))));

console.log('\nThe code does what the measurements assume');

const fn = APP.slice(APP.indexOf('function slugline(text, x)'),
                     APP.indexOf('function slugline(text, x)') + 600);

ok('slugline measures before it draws',
   /splitTextToSize/.test(fn), 'no width means no wrapping and no warning');
ok('  ...and reports how many lines it drew',
   /return lines\.length/.test(fn),
   'the caller owns the gap; without the count a wrapped line is drawn '
   + 'through by whatever comes next');

// The overlap this prevents is already described in two comments in the
// file, both written after it happened. Every caller must honour it.
const callers = APP.split('pdf.slugline(').length - 1;
const counted = (APP.match(/\w+Lines = pdf\.slugline\(/g) || []).length
              + (APP.match(/\wLines = pdf\.slugline\(/g) || []).length;
ok('every caller captures the line count', callers === 5,
   'found ' + callers + ' call sites; if this changed, check each one adds '
   + 'the extra gap');
ok('  ...and each adds the extra gap',
   (APP.match(/pdf\.gap\(9 \+ \(\w+Lines - 1\) \* 4\)/g) || []).length === 5,
   'found ' + (APP.match(/pdf\.gap\(9 \+ \(\w+Lines - 1\) \* 4\)/g) || []).length
   + ' of 5 — a caller left on a fixed gap(9) prints the line below '
   + 'through a wrapped slugline');

ok('the breakdown drops a label its heading already carries',
   /bdSaysItAlready/.test(APP),
   'printing "BACK TO PRESENT" twice is what pushed the line off the page');

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
