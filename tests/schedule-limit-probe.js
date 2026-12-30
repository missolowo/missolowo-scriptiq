// ── What the schedule endpoint rations, and what it must not ──
//
// /schedule serves three different acts: the first build of a schedule, a
// rebuild after the filmmaker corrects her breakdown, and dragging one scene
// from one day to another. All three post the same body to the same handler,
// and until today all three drew on one bucket of five an hour.
//
// Five is not a lot of drags. A production manager rearranging a week moves
// more than five scenes before lunch, and the sixth would be told to come
// back at the top of the hour — mid-plan, with no credit spent and nothing
// gained by anybody.
//
// Two accounts have already reached that ceiling. One had a single breakdown
// and five schedule calls inside one hour: a person planning, not a person
// abusing. Neither ever paid.
//
// Corrections did not cause this, but they sharpen it. A rebuild is now a
// normal step, it costs nothing, and the stale-export guard tells her in so
// many words to do it. Telling somebody to rebuild and then refusing the
// rebuild is worse than never offering.
//
// So the buckets are split and sized to stop a runaway loop rather than to
// ration planning. These assertions hold that shape in place, because the
// easy regression is somebody tidying three lines back into one.

'use strict';

const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

const HANDLER = fs.readFileSync(
  path.join(__dirname, '..', 'netlify', 'functions', 'schedule.js'), 'utf8');
const LIMITER = fs.readFileSync(
  path.join(__dirname, '..', 'netlify', 'functions', 'rate-limiter.js'), 'utf8');

// The block that decides the bucket, read once so each assertion is about
// one thing rather than about the whole file.
const BLOCK = (HANDLER.match(/if \(!isAdminEmail\) \{[\s\S]{0,700}?\n    \}/) || [''])[0];

console.log('\nA move and a build are counted separately');
{
  ok('the handler picks its bucket from day_assignment',
     /const isMove = !!day_assignment/.test(BLOCK),
     'day_assignment is the only thing that distinguishes a move from a '
     + 'build, and the limiter runs before the handler branches on it');

  ok('  ...a move counts against schedule-move', /'schedule-move'/.test(BLOCK));

  ok('  ...and a build still counts against schedule',
     /isMove \? 'schedule-move' : 'schedule'/.test(BLOCK),
     'the existing bucket keeps its name, so the rows already in '
     + 'rate_limits stay meaningful');

  ok('  ...and the 429 names the bucket that actually filled',
     /rateLimitResponse\(rateLimit\.resetAt, bucket\)/.test(BLOCK),
     'it said "schedule" for a refused drag, which is not what the person '
     + 'was doing');
}

console.log('\nThe limits leave room for planning');
{
  const limits = (BLOCK.match(/const limit = isMove \? (\d+) : (\d+)/) || []);
  const moveLimit = Number(limits[1]);
  const buildLimit = Number(limits[2]);

  ok('both limits are stated in one place', limits.length === 3,
     'two numbers in two branches is one number too many to find later');

  ok('  ...a move is allowed far more often than a build',
     moveLimit >= 30 && moveLimit > buildLimit * 2,
     'moving scenes is the most ordinary act in the workspace; got '
     + moveLimit + ' vs ' + buildLimit);

  ok('  ...and a rebuild is no longer capped at five',
     buildLimit >= 12,
     'five was the old shared ceiling, and the guard now asks her to '
     + 'rebuild; got ' + buildLimit);

  // The ceiling still has to exist. Free and uncapped is a loop waiting to
  // be written, and every call spends a model call on production notes.
  ok('  ...but a ceiling still exists on both',
     moveLimit > 0 && buildLimit > 0 && moveLimit <= 200 && buildLimit <= 60,
     'a runaway client is the thing this guards, and it still does');
}

console.log('\nWhat the limiter does when it cannot reach the database');
{
  // Worth stating next to the numbers above: on error the limiter lets the
  // request through. A schedule nobody can build is a worse failure than a
  // schedule built twice, and this is deliberate.
  ok('it fails open, deliberately',
     /catch \(err\)[\s\S]{0,200}allowed: true/.test(LIMITER),
     'the alternative is a filmmaker locked out of her own planning because '
     + 'a counter table was unreachable');

  ok('  ...and it counts per account, not per address',
     /user_\$\{userId\}__\$\{functionName\}/.test(LIMITER),
     'a shared office or a phone on mobile data would otherwise share a '
     + 'ceiling with strangers');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
