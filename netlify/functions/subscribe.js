// ============================================
// MISSOLOWO SLATE — SUBSCRIBE FUNCTION
// Sends a new filmmaker their welcome email, through Resend.
// ============================================
//
// WHY THIS NO LONGER USES MAILERLITE
//
// MailerLite blocked the account. This function went on calling it, and
// because every failure path here returns 200 by design, nothing said so.
// No welcome email has gone out since. Meanwhile the sentence under the
// signup button went on promising one.
//
// That is the second time a provider has been lost, and it is worth
// naming what actually made it invisible: the welcome email lived in a
// MailerLite dashboard automation. Nothing in this repository could see
// it, test it, or notice it had stopped. The only evidence was an absence.
//
// So the email is written HERE now, in code, and goes out through Resend's
// send API rather than being triggered by a list membership. It can be
// read in a diff, it is covered by subscribe-probe, and it cannot quietly
// stop without something failing.
//
// The cost of that choice, stated plainly: changing the wording is a
// commit and a deploy rather than a dashboard edit. For an email that goes
// to every filmmaker who joins, that is the right way round.
//
// WHY THIS EXISTS AS A FUNCTION AT ALL
//
// Signup does not pass through any Netlify function: the browser posts
// straight to Supabase auth. So there is no server-side step to hang this
// on, and calling the mail provider from the browser is not an option —
// this repository is public, so the API key would be readable by anybody.
//
// THE ADDRESS COMES FROM THE TOKEN, NEVER FROM THE REQUEST
//
// This is the one decision in the file that matters. If the endpoint
// accepted an email address in the body, anybody could post to it and
// subscribe any address they liked, from Elizabeth's own sending domain.
// That is a spam relay with her name on it, and it would cost her the
// domain reputation that her signup confirmation emails depend on.
//
// So the address and name are read from the profile that slateAuthenticate
// resolves out of the verified token. The body is ignored entirely. There
// is deliberately no parameter here to override who gets subscribed.
//
// IT CAN NEVER BLOCK A SIGNUP
//
// Four layers, and the first is the one that actually counts:
//
//   1. Structural. The account exists before this is ever called. Supabase
//      has created it and the person is signed in. Delete this file and
//      signup is unaffected.
//   2. The caller does not await it (see app.html). The workspace loads
//      whether this returns, fails or hangs.
//   3. It returns 200 on every outcome except a bad method or a failed
//      sign-in check. A non-200 would surface in the browser to somebody
//      who has just joined, for a problem that is not theirs.
//   4. A hard timeout on the Resend call, so it cannot sit open.
//
// WHAT IT IS NOT
//
// It does not run a mailing list. It sends one email, once, to somebody who
// has just created an account. Storing them as a contact for later updates
// is a second, optional call that is allowed to fail without affecting the
// first — see SLATE_RESEND_SEGMENT_ID below.
const { createClient } = require('@supabase/supabase-js');
const { slateAuthenticate } = require('./lib/slate-core');
const { checkRateLimit, getClientIP, rateLimitResponse } = require('./rate-limiter');

const SUPABASE_URL    = 'https://ilkwsanblbsabtgipbom.supabase.co';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY;

// Lives only in Netlify's environment variables, like every other secret
// here. Never committed, never reaches the browser — this repository is
// public, which is the whole reason this function exists rather than the
// browser calling the mail provider directly.
const RESEND_API_KEY = process.env.RESEND_API_KEY;

// The address the welcome email comes FROM, and the address a reply goes
// TO. hello@missolowo.com, not support@: support@ has never been routed —
// around two hundred messages have reached hello@ and not one has reached
// support@. An email inviting a reply has to invite it somewhere real.
const SLATE_FROM = 'Missolowo Slate <hello@missolowo.com>';
const SLATE_REPLY_TO = 'hello@missolowo.com';

// OPTIONAL, and deliberately so.
//
// Set it and a new filmmaker is also stored as a Resend contact, so the
// "occasional updates" half of the signup notice has somewhere to come
// from. Leave it unset and only the welcome email goes out.
//
// It is optional because Resend renamed Audiences to Segments, and the
// welcome email must not depend on an endpoint whose shape could move
// under us. The contact call runs AFTER the email and cannot affect it.
const SLATE_RESEND_SEGMENT_ID = process.env.RESEND_SEGMENT_ID;

// Long enough for a normal call, short enough that nobody notices. This is
// the ceiling for the case where the API does not answer at all.
const SLATE_RESEND_TIMEOUT_MS = 5000;

// WHICH NOTICE THEY AGREED TO.
//
// This string is recorded against every subscriber, and it refers to one
// exact sentence under the signup button in app.html:
//
//   "By signing up, you'll get a welcome email and occasional updates
//    from Missolowo Slate. You can unsubscribe at any time."
//
// If that sentence changes, BUMP THIS. The whole value of a consent record
// is being able to say which words a person actually read; a version that
// silently covers two different notices is worth nothing, and the question
// only ever gets asked when it matters.
const SLATE_SIGNUP_NOTICE_VERSION = 'v1-2026-11-17';

// ── WHERE THE CONSENT RECORD LIVES NOW ──
//
// It used to be three fields sent to MailerLite: subscribed_at, ip_address
// and the notice version. Resend's send API has nowhere to put them, and
// inventing a column in the users table is a production database change,
// which is not mine to make.
//
// So the record is the one that was always the most honest anyway: the
// account's own created_at in Supabase is when they agreed, and
// SLATE_SIGNUP_NOTICE_VERSION above — pinned in code, and in git history
// with a date against it — is which words they read. Between them they
// answer "who agreed to what, and when" without a new column.
//
// The IP is no longer recorded at all. It was only ever a consent record,
// nothing read it, and keeping an address we have no use for is the kind
// of thing the privacy page promises we do not do.

// The first name to greet somebody by, from the full name they typed.
// Returns '' when there is nothing usable, and the caller then sends no
// name field at all rather than an empty one.
//
// Everything this has to survive is in the tests; the short version is
// that people type their names in every shape there is, and the result of
// this function is printed directly after the word "Hi".
function slateFirstName(value) {
  const first = String(value == null ? '' : value).trim().split(/\s+/)[0] || '';
  if (!first) return '';
  // Lower-case first so "MUIDEEN" and "muideen" land in the same place,
  // then raise the first letter of the name and of each part after a
  // hyphen or an apostrophe. On a script with no capitals this is a no-op
  // rather than damage, which is why it is \p{L} and not [a-z].
  return first.toLowerCase().replace(
    /(^|[-'’])(\p{L})/gu,
    (whole, separator, letter) => separator + letter.toUpperCase());
}

// ── THE WELCOME EMAIL ──
//
// It says one thing: here is your first step. That is deliberate, and it
// matches what the workspace now says when they arrive — drop your script.
// 28 of the first 77 signups never created a single production, and an
// email that opens by explaining the pricing is not going to change that.
//
// What it does NOT do:
//   - sell anything. Nobody who has not used the product yet needs to be
//     sold more of it, so there is no link to the credit packs.
//   - claim more than one credit covers. The breakdown, the schedule and
//     the call sheet, together — re-running a production already paid for
//     is free, but a fresh upload is charged again, and this does not say
//     otherwise.
//   - ask for their screenplay. Same promise as every error message.
//
// Plain text as well as HTML, because a filmmaker reading this on a phone
// with images off should still get the whole thing, and because a
// text/plain part is the difference between landing in the inbox and
// landing in spam often enough to matter.
function slateWelcomeEmail(firstName) {
  const hi = firstName ? 'Hi ' + firstName + ',' : 'Hi,';

  const text = [
    hi,
    '',
    'Welcome to Missolowo Slate.',
    '',
    'Your first step: open Slate and drop a script into the box. PDF, DOCX',
    'or TXT. Slate reads it and gives you three documents, in this order:',
    '',
    '  1. Script Breakdown',
    '  2. Shooting Schedule',
    '  3. Call Sheet',
    '',
    'A feature-length script takes a few minutes. One credit covers the',
    'whole script — the breakdown, the schedule and the call sheet',
    'together.',
    '',
    'Slate reads 18 languages, including Yoruba, Igbo, Hausa and Kiswahili.',
    'It detects the language on its own, so you only need to tell it if it',
    'gets your script wrong.',
    '',
    'If something breaks or looks wrong, reply to this email. It reaches us',
    'directly, and you never need to send us your script for us to look',
    'into it.',
    '',
    'Happy filmmaking.',
    '',
    'Missolowo Slate',
    'Lagos, Nigeria',
    '',
    'You are getting this because you created an account. To stop hearing',
    'from us, reply with "unsubscribe" and we will take you off by hand.'
  ].join('\n');

  // Inline styles only, and no images. Every mail client strips a <style>
  // block somewhere, and an email that depends on images is an email that
  // arrives blank for the people who need it most.
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = [
    '<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;',
    'font-size:15px;line-height:1.6;color:#1B1D22;max-width:560px">',
    '<p>' + esc(hi) + '</p>',
    '<p>Welcome to Missolowo Slate.</p>',
    '<p><strong>Your first step:</strong> open Slate and drop a script into ',
    'the box. PDF, DOCX or TXT. Slate reads it and gives you three documents, ',
    'in this order:</p>',
    '<p style="margin:0 0 4px"><strong>1</strong> Script Breakdown</p>',
    '<p style="margin:0 0 4px"><strong>2</strong> Shooting Schedule</p>',
    '<p style="margin:0 0 16px"><strong>3</strong> Call Sheet</p>',
    '<p>A feature-length script takes a few minutes. One credit covers the ',
    'whole script &mdash; the breakdown, the schedule and the call sheet ',
    'together.</p>',
    '<p>Slate reads 18 languages, including Yor&ugrave;b&aacute;, Igbo, Hausa ',
    'and Kiswahili. It detects the language on its own, so you only need to ',
    'tell it if it gets your script wrong.</p>',
    '<p>If something breaks or looks wrong, just reply to this email. It ',
    'reaches us directly, and you never need to send us your script for us ',
    'to look into it.</p>',
    '<p>Happy filmmaking.</p>',
    '<p style="color:#6B6B6B">Missolowo Slate<br>Lagos, Nigeria</p>',
    '<p style="color:#8A8A8A;font-size:12px;border-top:1px solid #E5E5E5;',
    'padding-top:12px">You are getting this because you created an account. ',
    'To stop hearing from us, reply with &ldquo;unsubscribe&rdquo; and we ',
    'will take you off by hand.</p>',
    '</div>'
  ].join('');

  return { subject: 'Welcome to Missolowo Slate', text: text, html: html };
}

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS'
      },
      body: ''
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*'
  };

  // Everything below this line answers 200. A filmmaker who has just
  // created an account must never see a failure that belongs to our
  // email provider.
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET);

    // Who is calling. Required: this is how we know whose address to use.
    const auth = await slateAuthenticate(event, supabase);
    if (!auth.ok) {
      return { statusCode: auth.status || 401, headers,
               body: JSON.stringify({ error: auth.error }) };
    }
    const user = auth.user;

    // Signature matches rate-limiter.js as defined, and feedback.js,
    // callsheet.js, schedule.js and both payment functions as called.
    // breakdown.js calls it with a different argument order; that is
    // either a bug there or a second convention, and worth settling
    // separately rather than copying.
    const ip = getClientIP(event);
    const limit = await checkRateLimit(ip, 'subscribe', 20, SUPABASE_SECRET, user.id);
    if (!limit.allowed) return rateLimitResponse(limit.resetAt, 'subscribe');

    if (!RESEND_API_KEY) {
      // Not configured yet. This is the normal state until the key is set
      // in Netlify, and it must look like success to the caller: a person
      // who has just joined should not see an error for something that is
      // not theirs.
      //
      // It is also the state the whole product was silently in while
      // MailerLite was blocked, which is why subscribe-probe asserts that
      // this warning exists and that the response says sent:false. A
      // function that cannot send must at least say so to the logs.
      console.warn('[Slate] subscribe: RESEND_API_KEY not set — no welcome email sent');
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, sent: false }) };
    }

    // The name as stored, or nothing at all. slateWelcomeEmail turns an
    // empty one into a plain "Hi," rather than "Hi ,".
    //
    // slateAuthenticate selects a narrow set of columns and full_name is
    // not among them, so it is read here rather than assumed.
    let fullName = '';
    let createdAt = null;
    try {
      const res = await supabase.from('users')
        .select('full_name, created_at').eq('id', user.id).single();
      fullName = (res && res.data && res.data.full_name) || '';
      createdAt = (res && res.data && res.data.created_at) || null;
    } catch (e) {
      fullName = '';
    }
    fullName = String(fullName).trim();

    // A FIRST NAME, or no greeting at all.
    //
    // This is printed directly after the word "Hi", so what goes in it is
    // read as "Hi <this>,". The first real signup stored their name as
    // "muideen adewole ibrahim" — lower case, three parts — which would
    // have gone out as "Hi muideen adewole ibrahim,". So: the first word
    // only, capitalised.
    //
    // Where there is no usable name, slateWelcomeEmail opens with a plain
    // "Hi," rather than "Hi ,". Under MailerLite this had to be done by
    // omitting the field so a dashboard fallback applied; now the fallback
    // is in slateWelcomeEmail where it can be read and tested.
    //
    // THE KNOWN COST, accepted by the Founder: where someone has written
    // their surname first, the greeting uses their surname. Across the 57
    // accounts held when this was decided, 47 names were two words, 5 were
    // three or more, 3 were one word and 2 were blank, and nothing in the
    // data says which way round any of them was written.
    const greeting = slateFirstName(fullName);
    const mail = slateWelcomeEmail(greeting);

    // The address comes from the verified token, never from the request —
    // see the note at the top of this file. There is deliberately no way
    // to make this send anywhere else.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SLATE_RESEND_TIMEOUT_MS);
    let sent = false;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + RESEND_API_KEY
        },
        body: JSON.stringify({
          from: SLATE_FROM,
          to: [user.email],
          reply_to: SLATE_REPLY_TO,
          subject: mail.subject,
          text: mail.text,
          html: mail.html
        }),
        signal: controller.signal
      });
      sent = res.ok;
      if (!res.ok) {
        // The status, never the response body: an error body can echo the
        // address back, and this log is not the place for it.
        console.error('[Slate] subscribe: Resend returned ' + res.status);
      }
    } catch (e) {
      console.error('[Slate] subscribe: Resend call failed — ' + e.name);
    } finally {
      clearTimeout(timer);
    }

    // ── Storing them as a contact, which is allowed to fail ──
    //
    // This is the "occasional updates" half of the signup notice. It runs
    // only when a segment is configured, it runs AFTER the email, and
    // nothing about its outcome reaches the caller or changes `sent`.
    //
    // Separate on purpose. Resend renamed Audiences to Segments, and the
    // welcome email — the thing a filmmaker actually waits for — must not
    // be able to fail because a list endpoint moved.
    if (SLATE_RESEND_SEGMENT_ID) {
      const c = new AbortController();
      const ct = setTimeout(() => c.abort(), SLATE_RESEND_TIMEOUT_MS);
      try {
        const r = await fetch(
          'https://api.resend.com/audiences/' + SLATE_RESEND_SEGMENT_ID + '/contacts', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + RESEND_API_KEY
            },
            body: JSON.stringify({
              email: user.email,
              first_name: greeting || undefined,
              unsubscribed: false
            }),
            signal: c.signal
          });
        if (!r.ok) console.warn('[Slate] subscribe: contact not stored (' + r.status + ')');
      } catch (e) {
        console.warn('[Slate] subscribe: contact call failed — ' + e.name);
      } finally {
        clearTimeout(ct);
      }
    }

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, sent: sent }) };
  } catch (e) {
    // Including a malformed request. Nothing here is worth failing a
    // signup over.
    console.error('[Slate] subscribe: unexpected — ' + e.message);
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, sent: false }) };
  }
};
