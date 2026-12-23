// Does storyday.js actually get past its own front door?
//
//   node tests/storyday-auth.js
//
// WHY THIS FILE EXISTS
//
// For four weeks this function returned 401 to every caller. Not because
// the token was missing, wrong or expired — because the function never
// built a Supabase client and called slateAuthenticate(event) with one
// argument. `supabase` was undefined inside, supabase.auth.getUser threw a
// TypeError, slateAuthenticate's own catch turned that into "Could not
// verify your session", and the browser recorded http_401.
//
// Thirty-one runs, 24 November to 20 December, every single one. The
// feature had never worked in production.
//
// It hid that long because a failure here is deliberately free and silent:
// story days cost the filmmaker nothing, and a breakdown with no continuity
// looks exactly like a script that marks none. Nothing on screen was wrong.
//
// storyday-probe.js asserts the shape — that every function hands over a
// client. This file RUNS the handler. slateAuthenticate is the real one, so
// the original bug reproduces here if it ever comes back; only the Supabase
// client underneath it is stubbed. A text match can be fooled by a rename.
// A 401 cannot.
const Module = require('module');
const path = require('path');

process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-key-not-real';
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-key-not-real';

const ROOT = path.resolve(__dirname, '..');
const SD_PATH = path.join(ROOT, 'netlify', 'functions', 'storyday.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// The admin address, so the rate limiter — which would reach the network —
// is skipped. Taken from slate-core's own list.
const ADMIN = 'missolowoai@gmail.com';

// ── A Supabase stub, standing exactly where the real client stands ──
function makeClient(opts) {
  return {
    auth: {
      getUser: async (token) => (token === 'good-token'
        ? { data: { user: { id: 'u1', email: ADMIN } }, error: null }
        : { data: { user: null }, error: { message: 'bad jwt' } })
    },
    from() {
      const self = {
        select: () => self,
        eq: () => self,
        single: async () => ({
          data: { id: 'u1', email: ADMIN, role: 'admin',
                  credits_remaining: 99, credits_used: 0, is_disabled: false }
        })
      };
      return self;
    }
  };
}

function loadHandler() {
  // Stub ONLY the Supabase package. slate-core, and therefore
  // slateAuthenticate, is the real thing — which is the whole point.
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) {
    if (req === '@supabase/supabase-js') return '@supabase/supabase-js';
    return resolve.call(this, req, ...rest);
  };
  require.cache['@supabase/supabase-js'] = {
    id: '@supabase/supabase-js', filename: '@supabase/supabase-js',
    loaded: true, exports: { createClient: makeClient }
  };
  delete require.cache[SD_PATH];
  const mod = require(SD_PATH);
  Module._resolveFilename = resolve;
  return mod.handler;
}

// Six scenes that all state their own story day: over SLATE_STATED_MIN and
// over SLATE_STATED_SHARE, so the function answers without calling a model.
// Nothing here touches the network.
const SCENES = [1, 2, 3, 4, 5, 6].map(i => ({
  scene_index: i, scene_label: String(i), int_ext: 'INT',
  time_of_day: 'DAY', location: 'Okon House',
  description: 'A scene.', story_day: 'DAY ' + i
}));

function call(authHeader, scenes) {
  return loadHandler()({
    httpMethod: 'POST',
    headers: authHeader ? { authorization: authHeader } : {},
    body: JSON.stringify({ scenes: scenes === undefined ? SCENES : scenes })
  }, {});
}

(async function () {
  console.log('\nA signed-in caller gets through');
  {
    const res = await call('Bearer good-token');
    ok('not a 401',
       res.statusCode !== 401,
       'got ' + res.statusCode + ' ' + res.body
       + ' — this is the exact failure 31 live runs hit');
    ok('  ...it is a 200',
       res.statusCode === 200, 'got ' + res.statusCode + ' ' + res.body);
    const body = JSON.parse(res.body || '{}');
    ok('  ...and the writer\'s own marks won, with no model call',
       body.skipped === 'script_states_its_own' && body.stated === 6,
       res.body);
  }

  console.log('\nAnd the door still shuts on everyone else');
  {
    const none = await call(null);
    ok('no Authorization header is a 401', none.statusCode === 401);

    const bad = await call('Bearer forged-token');
    ok('  a token Supabase rejects is a 401', bad.statusCode === 401);

    const malformed = await call('good-token');
    ok('  a header with no Bearer prefix is a 401', malformed.statusCode === 401,
       'got ' + malformed.statusCode);
  }

  console.log('\nPast the door, the ordinary rules still apply');
  {
    const empty = await call('Bearer good-token', []);
    ok('no scenes is a 400, not a 401', empty.statusCode === 400,
       'got ' + empty.statusCode + ' — a 401 here would mean auth is still failing');
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
