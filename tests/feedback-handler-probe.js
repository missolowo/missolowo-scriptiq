// ── The feedback function's own logic, run without a deploy ──
//
// rating-browser.js proves what the browser SENDS. This proves what the
// function would WRITE when it arrives — the half that only a deploy would
// otherwise exercise, and the half that decides whether a filmmaker's
// consent is recorded correctly or not at all.
//
// It matters most for the consent tri-state. Null means never asked, false
// means asked and declined — or withdrawn later — and true means agreed.
// Collapse any two of those and the record stops being able to answer the
// question it exists to answer, which is the whole reason this was built
// tonight: "confirmed by the founder" could not say when, how, or to what.
//
// The handler is loaded with its three dependencies stubbed at require
// time, so nothing reaches Supabase, no row is written to the live
// database, and no build is spent. What is NOT proven here is the network
// itself; that still needs one real deploy.

const path = require('path');
const Module = require('module');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// What the function tried to insert, captured instead of sent.
let inserted = null;
let insertError = null;

const FN = path.join(__dirname, '..', 'netlify', 'functions', 'feedback.js');

const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@supabase/supabase-js') {
    return {
      createClient() {
        return {
          from() {
            return {
              insert(row) {
                inserted = row;
                return Promise.resolve({ data: [row], error: insertError });
              }
            };
          }
        };
      }
    };
  }
  if (/slate-core$/.test(request)) {
    return {
      slateAuthenticate: async () => ({
        ok: true, authId: 'user-123', email: 'filmmaker@example.com',
        user: { id: 'user-123' }
      })
    };
  }
  if (/rate-limiter$/.test(request)) {
    return {
      getClientIP: () => '127.0.0.1',
      checkRateLimit: async () => ({ allowed: true }),
      rateLimitResponse: () => ({ statusCode: 429, body: '{}' })
    };
  }
  return realLoad.apply(this, arguments);
};

process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'stub-not-a-real-key';
const { handler } = require(FN);
Module._load = realLoad;

const call = async (body) => {
  inserted = null;
  const res = await handler({
    httpMethod: 'POST',
    headers: { authorization: 'Bearer stub' },
    body: JSON.stringify(body)
  }, {});
  return { res, row: inserted };
};

(async () => {
  console.log('\nA five-star rating with consent');
  {
    const { res, row } = await call({
      rating: 5, kind: 'script_rating', feedback_text: 'Read it perfectly.',
      quote_consent: true, quote_credit: 'Ayomide Oladipupo, Assistant Director',
      context: { production_id: 'prod-A' }
    });
    ok('the function accepts it', res.statusCode === 200, String(res.statusCode));
    ok('the rating is stored as a number', row && row.rating === 5, JSON.stringify(row && row.rating));
    ok('consent is stored as true', row && row.quote_consent === true);
    ok('  ...with the credit line they agreed to',
       row && row.quote_credit === 'Ayomide Oladipupo, Assistant Director', row && row.quote_credit);
    ok('  ...and a timestamp for when they agreed',
       !!(row && row.quote_consent_at) && !isNaN(Date.parse(row.quote_consent_at)),
       row && row.quote_consent_at);
    ok('the production it is about is kept',
       row && row.context && row.context.production_id === 'prod-A');
  }

  console.log('\nThe same rating with consent refused');
  {
    const { row } = await call({
      rating: 5, kind: 'script_rating', feedback_text: 'Good.',
      quote_consent: false, quote_credit: 'Somebody, Director'
    });
    ok('consent is stored as false, not null', row && row.quote_consent === false,
       'null means never asked and false means declined; collapsing them '
       + 'loses the difference between somebody who said no and somebody '
       + 'who was never asked');
    ok('  ...and NO credit line is kept, even though one was sent',
       row && row.quote_credit === null,
       'a credit stored against a refusal is a quote waiting to be '
       + 'published by accident');
    ok('  ...and no consent timestamp', row && row.quote_consent_at === null);
  }

  console.log('\nFeedback from before any of this existed');
  {
    const { row } = await call({ rating: 4, feedback_text: 'Nice work.' });
    ok('a submission that never mentions consent stores null', row && row.quote_consent === null,
       'the nine rows already in the table are exactly this, and they must '
       + 'not read as refusals');
    ok('  ...and no credit', row && row.quote_credit === null);
    ok('  ...and no timestamp', row && row.quote_consent_at === null);
  }

  console.log('\nOnly a real true is a yes');
  {
    // A truthy value is not consent. Anybody can post to this endpoint.
    for (const sneaky of ['true', 1, 'yes', {}, [], 'on']) {
      const { row } = await call({
        rating: 5, feedback_text: 'x',
        quote_consent: sneaky, quote_credit: 'Somebody, Director'
      });
      ok('"' + JSON.stringify(sneaky) + '" is not consent',
         row && row.quote_consent === null && row.quote_credit === null,
         JSON.stringify(row && { c: row.quote_consent, cr: row.quote_credit }));
    }
  }

  console.log('\nThe credit line is bounded');
  {
    const { row } = await call({
      rating: 5, feedback_text: 'x', quote_consent: true,
      quote_credit: '  ' + 'A'.repeat(400) + '  '
    });
    ok('a very long credit is clamped, not rejected',
       row && row.quote_credit && row.quote_credit.length === 120,
       row && row.quote_credit && row.quote_credit.length);
    ok('  ...and trimmed', row && !/^\s/.test(row.quote_credit));

    const empty = await call({
      rating: 5, feedback_text: 'x', quote_consent: true, quote_credit: '   '
    });
    ok('an empty credit with a yes stores null rather than blank',
       empty.row && empty.row.quote_credit === null,
       'a blank credit line published verbatim is a quote attributed to '
       + 'nobody');
  }

  console.log('\nIt still refuses an empty submission');
  {
    const { res } = await call({ quote_consent: true });
    ok('consent alone is not feedback', res.statusCode === 400, String(res.statusCode));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
