// subscribe.js, actually run.
//
//   node tests/subscribe-run.js
//
// subscribe-probe proves the code is SHAPED right. This runs the handler
// with Supabase and MailerLite both stubbed, and reads what comes out: the
// status it answers, and the exact body it would have sent.
//
// The case worth the whole file is the second one. MailerLite is made to
// fail, and the handler must still answer 200 — because the browser does
// not await this, and a filmmaker who has just created an account must
// never see a failure that belongs to our email provider. Asserting that
// from the source alone is asserting about a regex; here it is observed.
const __p = require('path');
const Module = require('module');

const ROOT = __p.resolve(__dirname, '..');
const FNDIR = __p.join(ROOT, 'netlify', 'functions');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// ── Stubs ──
// A Supabase client that answers only what subscribe.js asks of it: who
// the token belongs to, and that user's name and signup time.
const ACCOUNT_CREATED = '2026-11-07T14:18:00.000Z';
function stubSupabase(profile) {
  const chain = {
    select() { return chain; },
    eq() { return chain; },
    single() { return Promise.resolve({ data: profile }); },
    upsert() { return Promise.resolve({ data: null }); },
    insert() { return Promise.resolve({ data: null }); },
    update() { return chain; },
    is() { return chain; }
  };
  return {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u-1' } }, error: null }) },
    from: () => chain
  };
}

// Intercept the two modules subscribe.js and rate-limiter.js load, so no
// network or database is touched by this test.
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@supabase/supabase-js') {
    return { createClient: () => stubSupabase(global.__profile) };
  }
  if (request === './rate-limiter') {
    return {
      checkRateLimit: () => Promise.resolve({ allowed: true }),
      getClientIP: () => '102.89.23.7',
      rateLimitResponse: () => ({ statusCode: 429, body: '{}' })
    };
  }
  if (request === './lib/slate-core') {
    return {
      slateAuthenticate: () => Promise.resolve({
        ok: true, user: { id: 'u-1', email: 'test@example.com', role: 'free' }
      })
    };
  }
  return realLoad(request, parent, isMain);
};

const EVENT = {
  httpMethod: 'POST',
  headers: { authorization: 'Bearer fake-token' },
  body: JSON.stringify({ email: 'attacker@example.com', name: 'Someone Else' })
};

function freshHandler() {
  delete require.cache[__p.join(FNDIR, 'subscribe.js')];
  return require(__p.join(FNDIR, 'subscribe.js')).handler;
}

(async () => {
  // ══════════════════════════════════════════════════
  console.log('\nWith no MailerLite key configured');
  {
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_SEGMENT_ID;
    global.__profile = { full_name: 'Ada Obi', created_at: ACCOUNT_CREATED };
    global.fetch = () => { throw new Error('fetch must not be called'); };

    const res = await freshHandler()(EVENT);
    ok('answers 200', res.statusCode === 200, String(res.statusCode));
    ok('  ...and reports that nothing was sent',
       JSON.parse(res.body).sent === false, res.body);
  }

  // ══════════════════════════════════════════════════
  console.log('\nWith a key, and MailerLite accepting');
  let sentBody = null;
  {
    process.env.RESEND_API_KEY = 'test-key-not-real';
    delete process.env.RESEND_SEGMENT_ID;   // the optional half, off here
    global.__profile = { full_name: 'Ada Obi', created_at: ACCOUNT_CREATED };
    global.fetch = (url, opts) => {
      sentBody = { url: url, headers: opts.headers, body: JSON.parse(opts.body) };
      return Promise.resolve({ ok: true, status: 201 });
    };

    const res = await freshHandler()(EVENT);
    ok('answers 200', res.statusCode === 200, String(res.statusCode));
    ok('  ...and reports it sent', JSON.parse(res.body).sent === true, res.body);

    ok('it called the MailerLite subscribers endpoint',
       sentBody.url === 'https://api.resend.com/emails', sentBody.url);
    ok('the key went in the Authorization header',
       sentBody.headers.Authorization === 'Bearer test-key-not-real');

    console.log('\n  the body it sent:\n  ' + JSON.stringify(sentBody.body, null, 2)
      .split('\n').join('\n  '));

    ok('THE EMAIL IS THE TOKEN HOLDER, not the one in the request body',
       Array.isArray(sentBody.body.to) && sentBody.body.to.length === 1
       && sentBody.body.to[0] === 'test@example.com',
       JSON.stringify(sentBody.body.to)
       + ' \u2014 the request asked for attacker@example.com');
    // The stored profile here is "Ada Obi" and the request body asks for
    // "Someone Else". Neither the address nor the name may come from the
    // request; the name comes from the profile, as its first name.
    ok('  ...greeted by their first name, not their whole name',
       /^Hi Ada,/.test(sentBody.body.text), sentBody.body.text.slice(0, 40));
    ok('  ...from the address that actually receives mail',
       sentBody.body.from === 'Missolowo Slate <hello@missolowo.com>',
       sentBody.body.from + ' \u2014 support@ has never been routed');
    ok('  ...and a reply goes there too',
       sentBody.body.reply_to === 'hello@missolowo.com', sentBody.body.reply_to);

    // The email is in the repository now, so these are assertions about
    // content rather than about a dashboard nobody could see.
    ok('  ...telling them the first step, not the price',
       /drop a script into the box/i.test(sentBody.body.text),
       sentBody.body.text.slice(0, 160));
    ok('  ...naming the three documents in order',
       sentBody.body.text.indexOf('1. Script Breakdown') <
       sentBody.body.text.indexOf('2. Shooting Schedule') &&
       sentBody.body.text.indexOf('2. Shooting Schedule') <
       sentBody.body.text.indexOf('3. Call Sheet'));
    ok('  ...and selling them nothing',
       !/credit pack|buy more|upgrade|#billing/i.test(sentBody.body.text),
       'nobody who has not used the product yet needs to be sold more of it');
    ok('  ...claiming only what one credit covers',
       /the breakdown, the schedule and the call sheet/i.test(sentBody.body.text)
       && !/revise as often|unlimited/i.test(sentBody.body.text),
       'a fresh upload is charged again, so this must not promise otherwise');
    ok('  ...never asking for their script',
       /never need to send us your script/i.test(sentBody.body.text),
       'the same promise every error message makes');
    ok('  ...and saying how to stop hearing from us',
       /unsubscribe/i.test(sentBody.body.text),
       'the signup notice promises they can');

    ok('a plain-text part is sent, not HTML alone',
       typeof sentBody.body.text === 'string' && sentBody.body.text.length > 200,
       'images-off on a phone must still get the whole thing');
    ok('  ...and the HTML carries no images to be stripped',
       !/<img/i.test(sentBody.body.html));
  }

  // ══════════════════════════════════════════════════
  console.log('\nWith MailerLite REFUSING — the case that matters');
  {
    global.fetch = () => Promise.resolve({ ok: false, status: 422 });
    const res = await freshHandler()(EVENT);
    ok('still answers 200', res.statusCode === 200, String(res.statusCode));
    ok('  ...and says it did not send', JSON.parse(res.body).sent === false, res.body);
  }

  console.log('\nWith MailerLite unreachable');
  {
    global.fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    const res = await freshHandler()(EVENT);
    ok('still answers 200', res.statusCode === 200, String(res.statusCode));
    ok('  ...and says it did not send', JSON.parse(res.body).sent === false, res.body);
  }

  console.log('\nWith MailerLite hanging for ever');
  {
    global.fetch = (url, opts) => new Promise((resolve, reject) => {
      if (opts.signal) opts.signal.addEventListener('abort',
        () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    const started = Date.now();
    const res = await freshHandler()(EVENT);
    const took = Date.now() - started;
    ok('still answers 200', res.statusCode === 200, String(res.statusCode));
    ok('  ...and gives up inside six seconds', took < 6000, took + 'ms');
  }

  // ══════════════════════════════════════════════════
  console.log('\nA filmmaker who gave no name');
  {
    global.__profile = { full_name: '', created_at: ACCOUNT_CREATED };
    global.fetch = (url, opts) => {
      sentBody = { body: JSON.parse(opts.body) };
      return Promise.resolve({ ok: true, status: 201 });
    };
    const res = await freshHandler()(EVENT);
    ok('answers 200', res.statusCode === 200);
    ok('the greeting reads "Hi," and never "Hi ,"',
       /^Hi,\n/.test(sentBody.body.text),
       JSON.stringify(sentBody.body.text.slice(0, 20)));
    ok('  ...and the rest of the email is unchanged',
       /drop a script into the box/i.test(sentBody.body.text));
  }

  console.log('\nA name with only spaces is the same as no name');
  {
    global.__profile = { full_name: '   ', created_at: ACCOUNT_CREATED };
    await freshHandler()(EVENT);
    ok('still a plain "Hi,"', /^Hi,\n/.test(sentBody.body.text),
       JSON.stringify(sentBody.body.text.slice(0, 20)));
  }

  // ══════════════════════════════════════════════════
  // THE GREETING, run rather than inspected.
  //
  // MailerLite prints this field straight after the word "Hi", so these
  // are not string-handling curiosities — each one is a sentence a
  // filmmaker reads. The first real signup stored their name as "muideen
  // adewole ibrahim", which is what prompted the whole change.
  //
  // The handler is executed for each and the body it would have sent to
  // MailerLite is read back, so what is asserted is the real JSON and not
  // a regex opinion about the source.
  console.log('\nThe greeting, through the real handler');
  {
    const greetingFor = async (storedName) => {
      global.__profile = { full_name: storedName, created_at: ACCOUNT_CREATED };
      global.fetch = (url, opts) => {
        sentBody = { body: JSON.parse(opts.body) };
        return Promise.resolve({ ok: true, status: 201 });
      };
      const res = await freshHandler()(EVENT);
      if (res.statusCode !== 200) return '<<status ' + res.statusCode + '>>';
      const m = String(sentBody.body.text).match(/^Hi (.+),\n/);
      return m ? m[1] : null;
    };

    const cases = [
      ['muideen adewole ibrahim', 'Muideen', 'the signup that prompted this'],
      ['muideen',                 'Muideen', 'a single-word name'],
      ['  muideen   adewole  ',   'Muideen', 'leading, doubled and trailing spaces'],
      ['MUIDEEN ADEWOLE',         'Muideen', 'written in capitals'],
      ['Elizabeth Olalere',       'Elizabeth', 'already correct, left alone'],
      ['ade-bayo tunde',          'Ade-Bayo', 'a hyphen'],
      ["o'brien kelechi",         "O'Brien",  'a straight apostrophe'],
      ['o’brien kelechi',         'O’Brien',  'the curly apostrophe Word substitutes'],
      ['àdùké fáyẹmí',            'Àdùké',    'a Yorùbá name, diacritics intact'],
      ['ADÉBÁYỌ̀ OGUNDIMU',        'Adébáyọ̀',  'Yorùbá in capitals, tone mark intact'],
      ['김민준',                   '김민준',    'a script with no capitals, untouched'],
      ['a',                       'A',        'a single character']
    ];

    for (const [stored, want, why] of cases) {
      const got = await greetingFor(stored);
      ok('"Hi ' + want + ',"  ← ' + JSON.stringify(stored) + '   (' + why + ')',
         got === want, 'got ' + JSON.stringify(got));
    }

    // And the four bodies the Automation Specialist asked to see in full.
    console.log('\n  The exact JSON body, for the four she asked for:');
    for (const stored of ['muideen adewole ibrahim', '', 'àdùké fáyẹmí', '김민준']) {
      await greetingFor(stored);
      console.log('\n  stored full_name: ' + JSON.stringify(stored));
      console.log('  ' + JSON.stringify(sentBody.body, null, 2).split('\n').join('\n  '));
    }
  }

  console.log('\nA GET is refused');
  {
    const res = await freshHandler()({ httpMethod: 'GET', headers: {} });
    ok('405, not 200', res.statusCode === 405, String(res.statusCode));
  }

  Module._load = realLoad;
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
