// Does the page footer still fit on the page?
//
//   node tests/footer-width.js
//
// The footer prints two blocks on one line: the brand and document name
// from x=15 leftwards, and the page number, issue time and run id
// right-aligned at x=195. Nothing in the code stops them meeting in the
// middle, and when they meet they overprint — two greys on top of each
// other at 7pt, which does not look like a bug, it looks like a smudge.
//
// Adding the issue time on 26 December made the right block about 28mm
// wider. This measures the result with the real jsPDF rather than
// estimating it, which is how the section header that ran past the page
// edge was found on the 23rd: by rendering, not by reading.
//
// Not in tests/run.js — it needs jspdf installed. Run it when the footer
// or anything in it changes.
const { jsPDF } = require('jspdf');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

const doc = new jsPDF();
doc.setFontSize(7);
doc.setFont('helvetica', 'normal');

const LEFT_X = 15, RIGHT_X = 195;

// The longest realistic values. A run id is a uuid fragment; the document
// labels are the three Slate produces.
const RUN = 'a7f3b2c1';
const ISSUED = 'Issued 26 Dec 2026 14:05';

const labels = ['Script Breakdown', 'Shooting Schedule', 'Call Sheet'];

labels.forEach(function (label) {
  const left = 'MISSOLOWO SLATE  ·  ' + label
             + '  ·  Built by a Filmmaker. For Filmmakers.';
  // Page 1 is the narrowest; a long document reaches double figures, so
  // measure the wider case.
  const right = 'Page 12  ·  ' + ISSUED + '  ·  Run ' + RUN;

  const leftW = doc.getTextWidth(left);
  const rightW = doc.getTextWidth(right);
  const gap = (RIGHT_X - rightW) - (LEFT_X + leftW);

  ok(label + ': the two footer blocks do not overlap',
     gap > 0,
     'left ends at ' + (LEFT_X + leftW).toFixed(1) + 'mm, right starts at '
     + (RIGHT_X - rightW).toFixed(1) + 'mm \u2014 overlapping by '
     + Math.abs(gap).toFixed(1) + 'mm');

  // Touching is not overlapping, but a footer with no gap reads as one
  // run-on string and the reader cannot tell where the brand ends and the
  // page number begins. Four millimetres is about one space at 7pt.
  ok('  ...with room to read as two things, not one',
     gap >= 4, 'gap is ' + gap.toFixed(1) + 'mm');

  ok('  ...and the right block stays on the page',
     RIGHT_X - rightW > LEFT_X,
     'right block is ' + rightW.toFixed(1) + 'mm wide');
});

// The issue stamp is built by hand rather than taken from toLocaleString,
// because the PDF font does not carry every character a locale might
// choose. An arrow printed as punctuation on a real call sheet in
// November for exactly this reason.
console.log('\nNothing in the stamp the font cannot carry');
ok('the issue stamp is plain ASCII',
   !/[^\x20-\x7E]/.test(ISSUED), JSON.stringify(ISSUED));

const fs = require('fs');
const APP = fs.readFileSync(require('path').join(__dirname, '..', 'app.html'), 'utf8');
const built = APP.slice(APP.indexOf('var slateIssuedAt'),
                        APP.indexOf('var slateIssuedAt') + 700);

ok('  ...and is not built from toLocaleString',
   !/toLocaleString|toLocaleDateString|toLocaleTimeString/.test(built),
   'a locale may return a narrow no-break space or a non-Latin month, '
   + 'and the PDF font prints what it cannot carry as a box or as nothing');

ok('  ...and is built once per document, not once per page',
   APP.indexOf('var slateIssuedAt') < APP.indexOf('function footer()'),
   'pages of one PDF stamped seconds apart invite the reader to compare '
   + 'a document against itself');

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
