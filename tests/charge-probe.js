// The credit is claimed before it is taken, and taken where the breakdown
// is STORED.
//
// ── 17 NOVEMBER 2026 ──
// The database showed ten filmmakers charged twelve credits for breakdowns
// they never received. One had paid three credits for one delivered
// breakdown. Four were left at zero, facing a payment page for a product
// that had just failed them.
//
// The cause was an order of two writes. The code charged the credit, then
// wrote charged_at — with no transaction around them:
//
//     const charge = await slateChargeCredit(...)        // credit gone
//     await slateMarkProduction(..., { charged_at })     // record of it
//
// A run cut off between those lines took the credit and left no trace. And
// because charged_at is also the idempotency key, the next attempt found no
// record and charged again. Claiming first inverted which way an
// interruption falls: worst case became a breakdown nobody was charged for,
// so the cost of the mistake lands on the company rather than on a
// filmmaker who received nothing.
//
// ── 21 DECEMBER 2026 ──
// That fix was right and it was not enough, because it was attached to the
// wrong moment. breakdown.js charged when the last AI call returned. It
// never wrote a breakdown: it RETURNS one, and the browser calls save.js to
// store it. Between those two points sat a gap owned by the filmmaker's
// phone — a lost response, a closed tab, a sleeping handset.
//
// Thirteen of sixty-one paid runs had stored no breakdown, across seven
// filmmakers. Six of the thirteen were in December alone, better than one
// paid run in four that month. Two of the seven were production managers
// who paid three times each and received nothing either time; one was left
// at zero credits eleven days later, having never held a single document.
//
// So the charge moved into save.js, to the line after the breakdowns row is
// written. The claim-before-charge order moved with it unchanged.
//
// These assertions are about ORDER, about one conditional, and about WHICH
// FILE charges. All three are the kind of thing a later edit reverts
// without anything appearing to break: nothing fails, no test goes red, and
// the credits quietly start disappearing again.
const __p = require('path');
const fs = require('fs');
const ROOT = __p.resolve(__dirname, '..');
const SAVE = fs.readFileSync(__p.join(ROOT, 'netlify', 'functions', 'save.js'), 'utf8');
const BD   = fs.readFileSync(__p.join(ROOT, 'netlify', 'functions', 'breakdown.js'), 'utf8');
// app.html too: the credit a filmmaker SEES is as much a part of this as
// the one the server takes.
const APP  = fs.readFileSync(__p.join(ROOT, 'app.html'), 'utf8');
function block(name) {
  const s = APP.indexOf(name);
  if (s < 0) { console.error('NOT FOUND: ' + name); process.exit(1); }
  let d = 0;
  for (let j = APP.indexOf('{', s); j < APP.length; j++) {
    if (APP[j] === '{') d++;
    else if (APP[j] === '}') { d--; if (!d) return APP.slice(s, j + 1); }
  }
  return '';
}

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// "This file must not mention X" has to mean the CODE, not the prose. The
// comment explaining why the charge left breakdown.js names slateChargeCredit
// and charged_at, and on its first run this probe failed on its own
// explanation. Only whole-line comments are stripped, so a '//' inside a URL
// survives.
const codeOnly = (s) => s.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const BD_CODE   = codeOnly(BD);
const SAVE_CODE = codeOnly(SAVE);

// ══════════════════════════════════════════════════
console.log('\nbreakdown.js does not charge at all any more');
{
  ok('it never calls slateChargeCredit', !/slateChargeCredit/.test(BD_CODE),
     'generating a breakdown is not the same as delivering one — that is the '
     + 'whole of December\u2019s bug');
  ok('  ...and does not import it either',
     !/require\([^)]*\)/.test(BD_CODE.split('\n').filter((l) => /slateChargeCredit/.test(l)).join('\n')),
     'an unused import is an invitation to put the charge back');
  ok('it never writes charged_at', !/charged_at/.test(BD_CODE),
     'the claim belongs with the charge, in save.js');
  ok('the no-credits guard is still here, before any AI spend',
     /credits_remaining <= 0/.test(BD) && /NO_CREDITS/.test(BD),
     'only the taking of the credit moved; the gate must stay, or a '
     + 'filmmaker at zero runs the AI for free');
}

// The charging block in save.js, bounded by the breakdown branch so these
// assertions cannot match the schedule or call sheet branches below it.
const bdBranch   = SAVE.indexOf("if (kind === 'breakdown')");
const schedBranch = SAVE.indexOf("if (kind === 'schedule')");
const BLOCK = SAVE.slice(bdBranch, schedBranch > bdBranch ? schedBranch : bdBranch + 6000);

console.log('\nsave.js charges, in the breakdown branch');
{
  ok('the breakdown branch was found', bdBranch > 0 && schedBranch > bdBranch,
     'bdBranch ' + bdBranch + ' schedBranch ' + schedBranch);
  ok('it calls slateChargeCredit', /slateChargeCredit/.test(BLOCK));
  // The call sites, not the import: save.js legitimately destructures the
  // helper at the top, and that mention must not be counted as a charge.
  const charges = (SAVE_CODE.match(/slateChargeCredit\(/g) || []).length;
  ok('exactly one call site in the whole file', charges === 1, charges + ' found');
}

console.log('\nThe charge happens AFTER the breakdown is written');
{
  const wrote  = BLOCK.indexOf("from('breakdowns')");
  const guard  = BLOCK.indexOf('if (!result.error)');
  const charge = BLOCK.indexOf('slateChargeCredit');
  ok('the breakdowns row is written in this branch', wrote > 0);
  ok('the charge sits behind the save-succeeded guard', guard > 0 && guard < charge,
     'charging outside that guard charges for a save that failed');
  ok('and the write comes first', wrote > 0 && charge > wrote,
     'write at ' + wrote + ', charge at ' + charge
     + ' — charging before the row exists is the fault this moved to fix');
}

console.log('\nThe claim still comes before the charge');
{
  const claimAt  = BLOCK.indexOf(".is('charged_at', null)");
  const chargeAt = BLOCK.indexOf('slateChargeCredit');
  ok('charged_at is claimed in the block', claimAt > 0, 'claim not found');
  ok('and the claim happens FIRST', claimAt > 0 && chargeAt > 0 && claimAt < chargeAt,
     'claim at ' + claimAt + ', charge at ' + chargeAt
     + ' — charging first is the bug that cost ten filmmakers twelve credits');
}

console.log('\nThe claim is atomic, so two saves cannot both win it');
{
  ok('it is a conditional update on charged_at being null',
     /\.update\(\{[\s\S]{0,200}?charged_at[\s\S]{0,300}?\.is\('charged_at', null\)/.test(BLOCK),
     'without the is(null) condition, two concurrent saves both charge');
  ok('  ...scoped to this production', /\.eq\('production_id', production_id\)/.test(BLOCK));
  ok('  ...and it reads back whether it won', /\.select\('production_id'\)/.test(BLOCK),
     'an update that does not report what it changed cannot settle who claimed it');
  ok('winning the claim is what permits the charge',
     /claimed = !!\(won && won\.length\)/.test(BLOCK), 'the claim must decide, not a prior read');
}

console.log('\nA re-save of a stored breakdown never charges twice');
{
  ok('a lost claim means the balance is reported, not charged',
     /\} else \{[\s\S]{0,400}?creditsAfter = user\.credits_remaining;/.test(BLOCK),
     're-saving the same production must not take a second credit');
}

console.log('\nAn interruption falls in the filmmaker’s favour');
{
  ok('a failed charge does NOT release the claim', !/charged_at:\s*null/.test(BLOCK),
     'releasing the claim lets a re-save charge for a breakdown already stored');
  ok('  ...and the breakdown is still stored', /stored anyway/.test(BLOCK),
     'refusing to keep a breakdown already written is the worse outcome');
  ok('a claim that throws means no charge', /claimed = false;/.test(BLOCK),
     'if the claim fails, charging anyway reintroduces the unrecorded charge');
}

console.log('\nAdmins are still never charged');
{
  ok('the charge is gated on !isAdmin', /if \(!isAdmin\(auth\.email\)\)/.test(BLOCK),
     'and on the VERIFIED address, never one supplied by the caller');
}

console.log('\nA schedule or call sheet save never charges');
{
  const REST = SAVE.slice(schedBranch > 0 ? schedBranch : 0);
  ok('no charge in the schedule or call sheet branches', !/slateChargeCredit/.test(REST),
     'one credit buys the whole chain — charging again for a schedule would '
     + 'bill a filmmaker three times for one screenplay');
  ok('no charged_at claim there either', !/charged_at/.test(REST));
  ok('the balance is reported only for a breakdown save',
     /kind === 'breakdown' && creditsAfter !== null/.test(SAVE),
     'a number on a schedule save invites a reader to think it charged');
}

console.log('\nThe balance on screen follows the balance that was charged');
{
  // ── A function that succeeded at doing nothing ──
  //
  // slateApplyCreditBalance was written to push the server's balance onto
  // the page after a breakdown saves. It wrote to three elements:
  // sidebarCredits, creditsNum and navCreditsCount. None of them exist.
  //
  // Nothing failed. getElementById returned null three times, the loop ran
  // to completion, and the function reported success. The balance was right
  // in storage and stale on screen until the filmmaker reloaded — which is
  // the worst shape a credit count can take, because a stale number looks
  // exactly like not having been charged.
  //
  // renderAccount is the one place that draws the balance, in the drawer
  // and the phone bar together, and it reads the storage this function has
  // just written. Verified in a browser: with renderAccount called, the
  // count moves 3 -> 2 -> 0; the three invented ids are absent from the
  // page entirely.
  const fn = block('function slateApplyCreditBalance');

  ok('the balance is written to storage first',
     /localStorage\.setItem\('scriptiq_user'/.test(fn));
  ok('  ...then the page is redrawn from it',
     /window\.renderAccount\(\)/.test(fn),
     'storage without a redraw is a number only a reload can reveal');
  ok('  ...guarded, because this runs before some pages finish wiring',
     /typeof window\.renderAccount === 'function'/.test(fn));

  // codeOnly, because the comment above the fix names the three ids in
  // order to explain them — the same trap this file hit in November when a
  // probe failed on its own prose.
  ok('it no longer writes to elements that do not exist',
     !/sidebarCredits|creditsNum|navCreditsCount/.test(codeOnly(fn)),
     'none of those ids are in app.html; writing to them failed silently');

  // The ids are asserted absent from the WHOLE page, not just this
  // function: if one were ever added, the old approach would start half
  // working and the bug would come back wearing a disguise.
  ok('  ...and no such element has appeared since',
     !/id="(sidebarCredits|creditsNum|navCreditsCount)"/.test(APP),
     'the real element is mCredits, drawn by renderAccount');
}

console.log('\nThe optimistic number is drawn the same way as the real one');
{
  // ── The half-fix ──
  //
  // There are TWO functions that move the credit count on screen, and when
  // the invented-element bug was fixed, only one of them was. The fix was
  // aimed at the symptom Elizabeth reported — a balance that stayed stale
  // until she reloaded — and that symptom belongs to slateApplyCreditBalance,
  // which carries the server's figure. updateCreditsAfterRun writes the
  // optimistic decrement a moment earlier and had the identical fault,
  // against the identical three ids that do not exist.
  //
  // It survived because it is almost always invisible: the server's number
  // lands a moment later and redraws the page correctly, so the optimistic
  // write failing silently looks like nothing at all. It would have shown
  // itself the first time a save was slow — exactly when a filmmaker is
  // watching the number hardest.
  //
  // Found by a merge conflict, not by a test. Hence this one.
  const fn = block('function updateCreditsAfterRun');

  ok('the optimistic decrement is written to storage',
     /localStorage\.setItem\('scriptiq_user'/.test(fn));

  ok('  ...then the page is redrawn from it, not written to directly',
     /window\.renderAccount\(\)/.test(fn),
     'the sibling of the bug fixed on 23 December, in the function next to it');

  ok('  ...guarded the same way',
     /typeof window\.renderAccount === 'function'/.test(fn));

  ok('it does not write to elements that do not exist',
     !/sidebarCredits|creditsNum|navCreditsCount/.test(codeOnly(fn)),
     'codeOnly, because the comment names the three ids to explain them');

  // The pair, asserted together. Either one drifting back to direct writes
  // puts the two counts on screen out of step with each other, which is
  // worse than either being wrong alone.
  //
  // Counted inside the two function bodies, not across app.html. The first
  // version of this assertion counted renderAccount() page-wide, where it
  // appears several times for unrelated reasons, so it passed against the
  // broken code it was written to catch. An assertion that cannot fail is
  // worse than no assertion, because it reads like cover.
  const both = [block('function updateCreditsAfterRun'),
                block('function slateApplyCreditBalance')];
  ok('both functions draw the balance through the same one place',
     both.every(b => /window\.renderAccount\(\)/.test(b)),
     'one number, one renderer; two renderers is two numbers waiting to differ');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
