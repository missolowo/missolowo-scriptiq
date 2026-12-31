// ── A first-party record of product events ──
//
// Until now every product event in Slate went to GA4 and nowhere else. On
// 29 December 2026 GA4 was measured against the database and found to be
// reporting 2 monthly active users where the database showed 15. So the two
// signals that matter most — whether a filmmaker opens the sample documents
// before signing up, and whether they actually export the documents they
// generate — existed only in the system we had just established not to
// trust.
//
// This endpoint is the second destination. GA4 keeps firing alongside it;
// this simply stops it being the only record.
//
// IT ACCEPTS UNAUTHENTICATED WRITES, and that is deliberate: a sample
// document is read BEFORE anyone has an account, which is the entire point
// of publishing it. Everything below exists because of that.
//
//   Event names are allowlisted. Two of them.
//   The payload is allowlisted. document_type must be one of three known
//     words, and production_id must look like a uuid.
//   NO FREE TEXT FROM THE BROWSER IS EVER STORED. The client can say that
//     one of a small set of known things happened, and nothing else. There
//     is no injection surface because there is nothing to inject into.
//   Rate-limited per IP.
//
// The worst a determined person can do is inflate a count, bounded by the
// rate limit. That is a cost worth paying for a number we can trust more
// than the one we have.

const { createClient } = require('@supabase/supabase-js');
const { slateAuthenticate } = require('./lib/slate-core');
const { checkRateLimit, getClientIP, rateLimitResponse } = require('./rate-limiter');

const SUPABASE_URL    = 'https://ilkwsanblbsabtgipbom.supabase.co';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY;

// Everything the browser is allowed to say happened.
const ALLOWED_EVENTS = {
  sample_opened:     ['breakdown', 'schedule', 'callsheet'],
  document_exported: ['breakdown', 'schedule', 'callsheet']
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  try {
    // A body far larger than this is not a product event.
    if ((event.body || '').length > 2000) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Too large' }) };
    }

    let payload = {};
    try { payload = JSON.parse(event.body || '{}'); } catch (e) { payload = {}; }

    // typeof, not String(). Coercing is how an object whose toString is not
    // a function throws inside the conversion and falls through to the
    // outer catch, which answers 200 to something that should be a 400.
    // An event name that is not a string is not an event name.
    const name = typeof payload.name === 'string' ? payload.name : '';
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_EVENTS, name)) {
      // Refused quietly and specifically. A new event name is a code change
      // here, deliberately: an endpoint that stores whatever it is told is
      // how a product-metrics table becomes a free text dump.
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown event' }) };
    }

    const docType = typeof payload.document_type === 'string' ? payload.document_type : '';
    if (!ALLOWED_EVENTS[name].includes(docType)) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown document type' }) };
    }

    const productionId = typeof payload.production_id === 'string'
      && UUID.test(payload.production_id)
      ? payload.production_id
      : null;

    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET, {
      auth: { persistSession: false }
    });

    // A token is read if one happens to be there, and never required. A
    // sample reader has none; somebody exporting from the Workspace does,
    // and knowing which of the two it is matters.
    let userId = null;
    try {
      const auth = await slateAuthenticate(event, supabase);
      if (auth && auth.ok) userId = auth.authId || null;
    } catch (e) { /* anonymous, which is a valid answer here */ }

    const clientIP = getClientIP(event);
    const rateLimit = await checkRateLimit(clientIP, 'event', 120, SUPABASE_SECRET, userId);
    if (!rateLimit.allowed) return rateLimitResponse(rateLimit.resetAt, 'event');

    const { error } = await supabase.from('events').insert({
      name:          name,
      user_id:       userId,
      production_id: productionId,
      // Built here from values already checked against the allowlist above,
      // never spread from the request. Nothing the browser sent reaches the
      // database except by passing through one of those lists.
      detail:        { document_type: docType },
      created_at:    new Date().toISOString()
    });

    if (error) {
      console.error('[Slate] Event insert failed:', name, error.message);
      // Never surfaced to the browser. A counter that fails is not a reason
      // to interrupt somebody reading a call sheet.
      return { statusCode: 200, headers, body: JSON.stringify({ ok: false }) };
    }

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };

  } catch (err) {
    console.error('[Slate] Event error:', err.message);
    return { statusCode: 200, headers, body: JSON.stringify({ ok: false }) };
  }
};
