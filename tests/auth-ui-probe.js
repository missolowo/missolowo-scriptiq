// The sign-in surface, and the one run-at-a-time guard behind it.
//
// Three changes of 26 December, each with a way of going quietly wrong:
//
//   1. The re-entry guard on runWorkspaceBreakdown. The failure mode of a
//      guard is not that it fails to block — it is that it blocks for ever.
//      A flag raised before a line that throws, with no finally to lower it,
//      locks every future run out of a working product. That is worse than
//      the concurrency it was added to prevent, and it would look like
//      "Slate stopped working" with nothing in any log.
//
//   2. The show/hide password buttons. These sit INSIDE a <form>. A button
//      in a form defaults to type="submit", so a toggle missing its explicit
//      type submits the sign-in form on every tap — the user taps "Show",
//      the form posts a half-typed password, and the failure reads as a
//      wrong password. Nothing in the markup looks wrong.
//
//   3. The line under the Start button saying what Slate produces. Its whole
//      point is that it is always there, so the assertions are about it NOT
//      being hidden, NOT being dismissible, and NOT being behind a flag.
const __p = require('path');
const fs = require('fs');
const ROOT = __p.resolve(__dirname, '..');
const read = f => fs.readFileSync(__p.join(ROOT, f), 'utf8');

const APP = read('app.html');
const RESET = read('reset.html');

const codeOnly = src => src.split('\n')
  .filter(l => !/^\s*(\/\/|\*|\/\*|<!--)/.test(l))
  .join('\n');

// The named function body, braces balanced.
function block(decl, src) {
  const s = src.indexOf(decl);
  if (s < 0) return null;
  let d = 0;
  for (let j = src.indexOf('{', s); j < src.length; j++) {
    if (src[j] === '{') d++;
    else if (src[j] === '}') { d--; if (!d) return src.slice(s, j + 1); }
  }
  return null;
}

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// ── One run at a time ────────────────────────────────────────────────────
console.log('\nOne breakdown at a time, and the lock always comes off');
{
  const fn = block('async function runWorkspaceBreakdown', APP);
  ok('runWorkspaceBreakdown was found', fn !== null);

  ok('the flag exists outside the function',
     /var slateRunInFlight = false;/.test(APP),
     'a flag declared inside the function is a new flag on every call');

  ok('a second call returns early',
     /if \(slateRunInFlight\)[\s\S]{0,160}?return;/.test(fn || ''),
     'three call sites share this function and each disabled only its own button');

  // The ordering assertion. This is the one that matters.
  const atCheck = (fn || '').indexOf('if (slateRunInFlight)');
  const atRaise = (fn || '').indexOf('slateRunInFlight = true');
  const atTry = (fn || '').indexOf('try {');
  const atBtn = (fn || '').indexOf('generateBtn.disabled = true');

  ok('the guard is checked before the flag is raised',
     atCheck !== -1 && atRaise !== -1 && atCheck < atRaise);

  ok('the flag is raised AFTER the lines that can throw',
     atRaise > atBtn && atBtn !== -1,
     'raised at the top of the function, a throw in the setup above leaves it '
     + 'raised with no finally to lower it, and every future run is refused');

  ok('  ...and immediately before the try that lowers it',
     atRaise !== -1 && atTry !== -1 && atRaise < atTry
       && (fn || '').slice(atRaise, atTry).split('\n').length <= 3,
     'anything between the raise and the try is code that can strand the flag');

  ok('the flag is lowered in the finally, not the happy path',
     /finally \{[\s\S]{0,200}?slateRunInFlight = false;/.test(fn || ''),
     'lowering it after a successful run only means a failed run never unlocks');

  ok('  ...alongside the button it used to rely on',
     /finally \{[\s\S]{0,200}?generateBtn\.disabled = false;/.test(fn || ''));

  // codeOnly, because the comment explaining this very property contains
  // the sentence "Nothing above this point awaits" — and the first run of
  // this assertion failed on it. The same trap charge-probe hit in
  // November: a probe reading the prose that justifies the code and
  // reporting it as the fault the prose describes.
  ok('nothing awaits between the guard and the raise',
     !/await/.test(codeOnly((fn || '').slice(atCheck, atRaise))),
     'an await there reopens the very window the guard closes');

  ok('all three callers are still wired',
     (APP.match(/runWorkspaceBreakdown\(/g) || []).length >= 4,
     'the guard replaces per-button disabling, it does not replace the callers');
}

// ── Show / hide password ─────────────────────────────────────────────────
console.log('\nShow / hide password, on every field that asks for one');

[['app.html', APP], ['reset.html', RESET]].forEach(function ([name, src]) {
  const fields = src.match(/<input[^>]*type="password"[^>]*>/g) || [];
  ok(name + ': has password fields to check', fields.length > 0,
     'found ' + fields.length);

  fields.forEach(function (tag) {
    const id = (tag.match(/id="([^"]+)"/) || [])[1];
    ok(name + ': ' + id + ' has a toggle',
       new RegExp('data-pw="' + id + '"').test(src),
       'a field with no toggle is the one someone types blind into');
  });

  const peeks = src.match(/<button[^>]*class="pw-peek"[^>]*>/g) || [];

  // The quiet catastrophe. A button inside a form is type="submit" unless
  // told otherwise, so a toggle without it posts the form on every tap.
  ok(name + ': every toggle is type="button", not a submit',
     peeks.length > 0 && peeks.every(b => /type="button"/.test(b)),
     'a missing type submits the sign-in form when the user taps Show, and '
     + 'the failure arrives as "wrong password"');

  ok(name + ': every toggle says which field it controls',
     peeks.every(b => /aria-controls="/.test(b) && /aria-pressed="false"/.test(b)),
     'the button is a word, not a label — a screen reader needs both');

  ok(name + ': fields start hidden',
     fields.every(t => /type="password"/.test(t)),
     'the markup must ship as password; revealing is the user\'s choice');

  ok(name + ': the toggle flips both ways',
     /field\.type = reveal \? 'text' : 'password'/.test(src),
     'a one-way reveal leaves the password on screen with no way back');

  ok(name + ': the revealed state is not remembered',
     !/localStorage[^\n]*pw[-_]?(peek|show|reveal)/i.test(src),
     'a page that reopens with the password readable exposes someone who '
     + 'never asked for it');

  ok(name + ': the caret is put back after the type changes',
     /setSelectionRange/.test(src),
     'changing an input type jumps the caret to the end, which on a '
     + 'half-typed password reads as the field having eaten the entry');
});

// reset.html styles every <button> as a full-width gold block, which is
// right for "Save my new password" and would be absurd for a word inside
// a field.
ok('reset.html overrides its own full-width button rule for the toggle',
   /\.pw-peek\s*\{[^}]*width:\s*auto/.test(RESET),
   'without it the toggle renders as a second full-width gold button');

// ── What Slate produces, said before the first run ───────────────────────
console.log('\nSlate says what it does before you have made it work');
{
  const promise = (APP.match(/<div class="ws-promise"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';

  ok('the line exists', promise.length > 0);

  ['scene breakdown', 'shooting schedule', 'call sheet'].forEach(function (doc) {
    ok('  ...names the ' + doc, new RegExp(doc, 'i').test(promise));
  });

  ok('  ...says the documents are PDFs',
     /PDF/.test(promise),
     'the tester asked this in writing; the export bar answers it, but only '
     + 'after a breakdown finishes');

  ok('  ...says work is saved',
     /saves? as it goes|carry on where/i.test(promise),
     '"add automatic saving" appeared twice in a report about a product that '
     + 'already does it');

  // The whole point is permanence. These three guard it.
  ok('it is not hidden by default',
     !/<div class="ws-promise"[^>]*style="[^"]*display:\s*none/.test(APP),
     'the export bar and the schedule step are both display:none until a '
     + 'breakdown completes, which is how this gap opened');

  ok('it is not dismissible',
     !/ws-promise[\s\S]{0,400}?aria-label="Dismiss"/.test(APP),
     'the welcome panel already says this and can be closed for good');

  ok('it does not hide itself once seen',
     !/slate_promise_seen|ws_promise_seen/.test(APP),
     'slate_welcome_seen is why the first-run explanation stops explaining');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
