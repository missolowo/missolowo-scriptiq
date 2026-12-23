// Telling MailerLite about a signup, without letting it near the signup.
//
// Two things in this file could go badly wrong and would look fine:
//
//   1. If the endpoint took an email address from the request body, anyone
//      could post to it and subscribe any address they liked, from
//      Elizabeth's own sending domain. That is a spam relay with her name
//      on it, and the first thing it would cost her is the domain
//      reputation that signup confirmation emails depend on. The address
//      must come from the verified token and from nowhere else.
//
//   2. If a MailerLite failure could reach the signup path, an email
//      provider's bad afternoon would stop filmmakers creating accounts.
//      The product has 52 of those and cannot spare one.
//
// Plus the consent record, which exists to answer a question that is only
// ever asked when it matters: which words did this person actually read.
// A version string that silently covers two different notices is worth
// nothing, so the notice text and the version are asserted together.
const __p = require('path');
const fs = require('fs');
const ROOT = __p.resolve(__dirname, '..');
const FN = __p.join(ROOT, 'netlify', 'functions');
const SUB = fs.readFileSync(__p.join(FN, 'subscribe.js'), 'utf8');
const APP = fs.readFileSync(__p.join(ROOT, 'app.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// ══════════════════════════════════════════════════
console.log('\nThe address comes from the token, never from the request');
{
  ok('the subscriber email is the authenticated user',
     /email:\s*user\.email/.test(SUB), 'anything else is a spam relay');
  ok('the request body is never parsed for an address',
     !/JSON\.parse\(event\.body\)/.test(SUB),
     'this endpoint has no business reading a body at all');
  ok('  ...and no parameter can name who gets subscribed',
     !/body\.email\s*\|\||req\.email|params\.email/.test(SUB));
  ok('it authenticates with the shared verifier',
     /slateAuthenticate\(event, supabase\)/.test(SUB),
     'parsing a JWT here instead is how this class of bug returns');
  ok('  ...and refuses an unauthenticated caller',
     /if \(!auth\.ok\)/.test(SUB));
  ok('it is rate limited', /checkRateLimit\(/.test(SUB));
}

console.log('\nThe key never leaves the server');
{
  ok('the API key is read from the environment',
     /process\.env\.RESEND_API_KEY/.test(SUB));
  ok('the segment id too, so a list can change without a deploy',
     /process\.env\.RESEND_SEGMENT_ID/.test(SUB));
  ok('NO sending key appears in app.html',
     !/RESEND_API_KEY|MAILERLITE_API_KEY|re_[A-Za-z0-9]{8,}/.test(APP),
     'this repository is public');
  ok('  ...and app.html never calls a mail provider directly',
     !/api\.resend\.com|connect\.mailerlite\.com/.test(APP),
     'a browser calling the provider means the key is in the browser');
  ok('  ...and MailerLite is gone from the sending path',
     !/connect\.mailerlite\.com|MAILERLITE_API_KEY/.test(SUB),
     'it blocked the account; a dead call that returns 200 is how this went unnoticed');
  ok('a missing key is a normal state, not an error',
     /if \(!RESEND_API_KEY\)/.test(SUB),
     'until Elizabeth sets it in Netlify, this must look like success');
}

// ══════════════════════════════════════════════════
console.log('\nA MailerLite failure cannot touch a signup');
{
  ok('the client does NOT await the call',
     /slateTellMailerLite\(token\);/.test(APP)
     && !/await slateTellMailerLite/.test(APP),
     'awaiting it puts an email provider in the signup path');
  const fn = APP.slice(APP.indexOf('function slateTellMailerLite'),
                       APP.indexOf('window.handleSignupInline'));
  ok('  ...and swallows a rejected fetch', /\.catch\(function \(\)/.test(fn), fn.slice(0, 200));
  ok('  ...and a thrown one', /catch \(e\) \{/.test(fn));
  ok('it runs AFTER the account exists',
     APP.indexOf("siqTrack('signup_completed'") < APP.indexOf('slateTellMailerLite(token)'),
     'the account is created before this is ever called');
  ok('the function answers 200 even when the provider fails',
     (SUB.match(/statusCode: 200/g) || []).length >= 3,
     'a non-200 surfaces in the browser to somebody who has just joined');
  ok('the send call is aborted on a timeout',
     /AbortController/.test(SUB) && /controller\.abort\(\)/.test(SUB),
     'a hanging provider must not become a hanging function');
  ok('  ...and the timer is always cleared',
     /finally \{\s*clearTimeout/.test(SUB));
  ok('an unexpected throw still answers 200',
     /catch \(e\) \{[\s\S]{0,200}statusCode: 200/.test(SUB));
  ok('a provider error body is never logged',
     !/await res\.text\(\)|await res\.json\(\)/.test(SUB),
     'an error body can echo the address back, and a log is not the place for it');
}

// ══════════════════════════════════════════════════
// A DECISION, NOT AN OVERSIGHT.
//
// This file used to assert the opposite: that the name went to MailerLite
// exactly as stored, commented "the first word is wrong for roughly one in
// five of these filmmakers." That figure could not be substantiated from
// the data and is not repeated here.
//
// What the data said when this was decided, across the 57 accounts then
// held: 47 names were two words, 5 were three or more, 3 were one word and
// 2 were blank; 9 were written entirely in lower or upper case; none
// contained a hyphen, an apostrophe or an accented character.
//
// So the first real signup would have been greeted "Hi muideen adewole
// ibrahim,". The Founder's decision is "Hi" and the first name, accepting
// that where someone writes their surname first the greeting uses their
// surname. That exposure sits in the 5 longer names, and nothing in the
// database says which way round any of them was written.
console.log('\nThe greeting is a first name, or no name at all');
{
  // The fallback used to live in a MailerLite dashboard: send no name
  // field and their default greeting applied. Now it is in
  // slateWelcomeEmail, where it can be read and tested — which is the
  // whole argument for moving the email into code.
  ok('no name gives "Hi," and never "Hi ,"',
     /const hi = firstName \? 'Hi ' \+ firstName \+ ',' : 'Hi,';/.test(SUB),
     'an empty name must not produce a greeting that reads broken');
  ok('  ...and it is the FIRST name, not the whole one',
     /const greeting = slateFirstName\(fullName\);/.test(SUB));
  ok('the first name is derived in one place',
     (SUB.match(/function slateFirstName/g) || []).length === 1
     && (SUB.match(/slateFirstName\(/g) || []).length === 2,
     'one definition, one caller — the shape that stops this drifting');
  ok('it capitalises after a hyphen or an apostrophe too',
     /\[-'’\]/.test(SUB),
     "strict first-letter-only sends O'brien, and misspelling a name is worse "
     + 'than the surname problem');
  ok('  ...counting the curly apostrophe Word substitutes', /’/.test(SUB));
  ok('it is Unicode-aware, not [a-z]',
     /\\p\{L\}/.test(SUB) && /gu/.test(SUB),
     'a Yorùbá name must keep its diacritics and a script with no capitals '
     + 'must pass through untouched');
}

console.log('\nThe consent record says which words they read');
{
  // ── What the consent record is made of now ──
  //
  // It used to be three fields posted to MailerLite: subscribed_at,
  // ip_address and the notice version. Resend's send API has nowhere to
  // put any of them, and adding a column to the users table is a
  // production database change, which is not ours to make unasked.
  //
  // So the record is now the account's own created_at in Supabase (when
  // they agreed) plus the version constant below, pinned in code and dated
  // in git history (which words they read). Those still answer the only
  // question a consent record exists to answer.
  //
  // WHAT WAS LOST, said plainly rather than quietly dropped: the signup IP
  // is no longer recorded anywhere. It was part of the old consent record.
  // Nothing read it, and keeping an address with no use for it is the kind
  // of thing the privacy page promises we do not do — but if a consent
  // record ever needs to stand up formally, the IP is the piece that is
  // missing, and that is a column in the users table and a decision for
  // Elizabeth, not a thing to reinstate silently.
  const version = (SUB.match(/SLATE_SIGNUP_NOTICE_VERSION = '([^']+)'/) || [])[1];
  ok('a notice version still exists', !!version, String(version));

  // The notice itself, in the page, and the version in the function. These
  // two must move together: a version covering two different notices
  // answers the only question a consent record exists to answer, wrongly.
  const NOTICE = "By signing up, you'll get a welcome email and occasional updates from Missolowo Slate. You can unsubscribe at any time.";
  ok('the exact notice is on the signup form', APP.indexOf(NOTICE) > 0,
     'the version above refers to this sentence');
  ok('  ...and the function quotes it, so a change here is visible there',
     SUB.indexOf('occasional updates') > 0,
     'bump the version when the wording changes');

  ok('the welcome email it promises is actually sent',
     /api\.resend\.com\/emails/.test(SUB) && /slateWelcomeEmail/.test(SUB),
     'the notice promised an email that nothing sent for weeks');

  ok('  ...and "occasional updates" has somewhere to come from',
     /audiences\/' \+ SLATE_RESEND_SEGMENT_ID/.test(SUB),
     'promising updates with no list to send them from is the same fault again');

  const SUB_CODE = SUB.split('\n')
    .filter(function (l) { return !/^\s*(\/\/|\*|\/\*)/.test(l); }).join('\n');
  ok('the signup IP is no longer kept',
     !/ip_address/.test(SUB_CODE),
     'removed with the MailerLite fields — see the note above before adding it back');
}

console.log('\nIt is only a signup hook, and only once');
{
  const calls = (APP.match(/slateTellMailerLite\(/g) || []).length;
  ok('called from exactly one place, plus its definition', calls === 2,
     calls + ' occurrences');
  ok('not called on login',
     APP.indexOf('slateTellMailerLite') < APP.indexOf('window.handleLoginInline'),
     'a returning filmmaker has not just consented to anything');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
