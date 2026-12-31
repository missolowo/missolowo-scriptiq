// ── The one public endpoint that takes unauthenticated writes ──
//
// Everything else in Slate requires a token. This does not, and cannot: a
// sample document is read BEFORE anyone has an account, which is the entire
// point of publishing it.
//
// So this probe is not really about counting. It is about what a stranger
// can put in Elizabeth's database. The answer has to be: one of a very small
// set of known words, and nothing else.
//
// Run with the function's three dependencies stubbed at require time —
// nothing reaches Supabase, no row is written, no build is spent.

const path = require('path');
const Module = require('module');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

let inserted = null;
let authResult = null;        // what slateAuthenticate will return
let rateAllowed = true;
let rateArgs = null;

const FN = path.join(__dirname, '..', 'netlify', 'functions', 'event.js');

const realLoad = Module._load;
Module._load = function (request) {
  if (request === '@supabase/supabase-js') {
    return { createClient: () => ({
      from: () => ({ insert(row) { inserted = row; return Promise.resolve({ error: null }); } })
    }) };
  }
  if (/slate-core$/.test(request)) {
    return { slateAuthenticate: async () => authResult };
  }
  if (/rate-limiter$/.test(request)) {
    return {
      getClientIP: () => '198.51.100.7',
      checkRateLimit: async (ip, bucket, limit) => {
        rateArgs = { ip, bucket, limit };
        return { allowed: rateAllowed, resetAt: Date.now() + 60000 };
      },
      rateLimitResponse: () => ({ statusCode: 429, body: '{}' })
    };
  }
  return realLoad.apply(this, arguments);
};

process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'stub-not-a-real-key';
const { handler } = require(FN);
Module._load = realLoad;

const post = async (body, opts) => {
  inserted = null;
  authResult = (opts && opts.auth) || null;
  rateAllowed = !(opts && opts.rateLimited);
  const res = await handler({
    httpMethod: 'POST',
    headers: (opts && opts.headers) || {},
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
  return { res, row: inserted };
};

(async () => {
  console.log('\nA visitor with no account opens a sample');
  {
    const { res, row } = await post({ name: 'sample_opened', document_type: 'breakdown' });
    ok('it is accepted without a token', res.statusCode === 200, String(res.statusCode));
    ok('  ...and recorded', !!row && row.name === 'sample_opened');
    ok('  ...with the document named', row && row.detail.document_type === 'breakdown');
    ok('  ...and no user, which is the point',
       row && row.user_id === null,
       'a sample is read before an account exists; a null here is the '
       + 'signal, not a gap');
  }

  console.log('\nA signed-in filmmaker exports a document');
  {
    const { row } = await post(
      { name: 'document_exported', document_type: 'callsheet',
        production_id: '11111111-2222-3333-4444-555555555555' },
      { auth: { ok: true, authId: 'user-123' }, headers: { authorization: 'Bearer x' } });
    ok('the user is attached when a token is present', row && row.user_id === 'user-123');
    ok('  ...and the production it came from', row
       && row.production_id === '11111111-2222-3333-4444-555555555555');
  }

  console.log('\nWhat a stranger cannot put in the database');
  {
    // The endpoint is public. These are the things that must bounce.
    const refused = [
      ['an event name we never defined',   { name: 'free_credits', document_type: 'breakdown' }],
      ['a name that is SQL-shaped',        { name: "'); drop table users; --", document_type: 'breakdown' }],
      ['a document type we never defined', { name: 'sample_opened', document_type: 'invoice' }],
      ['no name at all',                   { document_type: 'breakdown' }],
      ['no document type',                 { name: 'sample_opened' }],
      ['a name that is an object',         { name: { toString: 1 }, document_type: 'breakdown' }]
    ];
    for (const [label, body] of refused) {
      const { res, row } = await post(body);
      ok(label + ' is refused', res.statusCode === 400 && row === null,
         res.statusCode + ' / ' + JSON.stringify(row));
    }
  }

  console.log('\nNo free text from the browser reaches the database');
  {
    const { row } = await post({
      name: 'sample_opened',
      document_type: 'breakdown',
      // Everything below is uninvited.
      note: 'arbitrary text',
      user_id: 'somebody-elses-id',
      detail: { anything: 'at all' },
      created_at: '1999-01-01T00:00:00Z',
      id: 1
    });
    ok('the row carries only the fields we build',
       row && Object.keys(row).sort().join(',')
         === 'created_at,detail,name,production_id,user_id',
       JSON.stringify(row && Object.keys(row)));
    ok('  ...detail holds the allowlisted type and nothing else',
       row && Object.keys(row.detail).join(',') === 'document_type',
       JSON.stringify(row && row.detail));
    ok('  ...a user_id sent by the browser is ignored',
       row && row.user_id === null, row && row.user_id);
    ok('  ...and a created_at sent by the browser is ignored',
       row && !String(row.created_at).startsWith('1999'), row && row.created_at);
  }

  console.log('\nA production_id has to look like one');
  {
    const { row } = await post({
      name: 'document_exported', document_type: 'schedule',
      production_id: 'not-a-uuid; drop table productions'
    });
    ok('anything that is not a uuid is dropped', row && row.production_id === null,
       row && row.production_id);
  }

  console.log('\nThe limits around it');
  {
    const { res } = await post('x'.repeat(2400));
    ok('a body far larger than an event is refused', res.statusCode === 400,
       String(res.statusCode));

    const bad = await post('{not json');
    ok('unparseable json is refused, not thrown', bad.res.statusCode === 400);

    const limited = await post(
      { name: 'sample_opened', document_type: 'breakdown' }, { rateLimited: true });
    ok('the rate limit is honoured', limited.res.statusCode === 429
       && limited.row === null);
    ok('  ...in its own bucket, not another function\'s',
       rateArgs && rateArgs.bucket === 'event', JSON.stringify(rateArgs));

    const wrongMethod = await handler({ httpMethod: 'GET', headers: {}, body: '' });
    ok('GET is refused', wrongMethod.statusCode === 405);
  }

  console.log('\nA counter that fails never interrupts a filmmaker');
  {
    // The browser is told nothing useful on purpose: this fires while
    // somebody is opening a PDF, and an error here must not surface.
    const { res } = await post({ name: 'nope', document_type: 'breakdown' });
    ok('a refusal carries no detail a prober could use',
       !/table|column|supabase|postgres/i.test(res.body || ''), res.body);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
