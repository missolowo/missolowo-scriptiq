// ── The middle link of the chain ──
//
// breakdown → schedule → call sheets. Each document carries the run stamp
// of the breakdown it descends from, and slateCallsheetOutOfDate() has
// guarded the last link since November. The middle link had no guard at
// all: slateExportSchedule would hand somebody a schedule built from a
// different run of the script and say nothing.
//
// That matters more than it sounds. A call sheet is one day. A schedule is
// what a whole unit plans around — locations booked, cast called, vehicles
// hired. It is the document where being quietly wrong is most expensive.
//
// The bar this probe holds is the one the Script Health Check holds: one
// missed warning costs less than one false accusation. A guard that cries
// wolf on a perfectly current schedule is worse than none, because the
// filmmaker learns to click through it.

const { sandbox, APP } = require('./extract.js');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

// The function reads slateBreakdown and slateSchedule from its scope, so
// each case gets its own sandbox with those two supplied.
//
// Getters were tried first and silently did the wrong thing: the extractor
// reads each global's value once, when it builds, so a getter returns null
// then and the function sees null for every case afterwards. Three
// assertions passed by accident before that was found — a reminder that a
// test which only ever sees one answer is not testing anything.

const scenesOf = (...idx) => idx.map(i => ({ scene_index: i, scene_number: String(i) }));
const sched = (runId, days) => ({
  slate_run_id: runId,
  schedule: days.map(d => ({ day: d.day, scenes: d.scenes.map(i => ({ scene_index: i })) }))
});

let current = { breakdown: null, schedule: null };
function set(breakdown, schedule) { current = { breakdown: breakdown, schedule: schedule }; }
function stale() {
  return sandbox('slateScheduleOutOfDate', {
    globals: { slateBreakdown: current.breakdown, slateSchedule: current.schedule }
  }).slateScheduleOutOfDate();
}

console.log('\nA schedule that matches its breakdown');
{
  set({ slate_run_id: 'run-1', scenes: scenesOf(1, 2, 3) },
      sched('run-1', [{ day: 1, scenes: [1, 2] }, { day: 2, scenes: [3] }]));
  ok('is not called out of date', stale() === false);

  // Order is not meaning. A schedule exists to put scenes in a different
  // order from the script; comparing them in sequence would flag every
  // schedule ever built.
  set({ slate_run_id: 'run-1', scenes: scenesOf(1, 2, 3) },
      sched('run-1', [{ day: 1, scenes: [3] }, { day: 2, scenes: [2, 1] }]));
  ok('  ...whatever order the days put the scenes in', stale() === false,
     'a schedule reorders by design; flagging that would cry wolf on every '
     + 'schedule Slate has ever produced');

  // A montage is several rows on a day and one scene in the script.
  set({ slate_run_id: 'run-1', scenes: scenesOf(1, 2) },
      sched('run-1', [{ day: 1, scenes: [1, 1, 2] }]));
  ok('  ...and when a montage puts one scene on a day twice', stale() === false,
     'the same distinct-index rule the call sheet guard uses, so the two '
     + 'agree about what "the same scenes" means');
}

console.log('\nA schedule from a different run of the script');
{
  set({ slate_run_id: 'run-2', scenes: scenesOf(1, 2, 3) },
      sched('run-1', [{ day: 1, scenes: [1, 2] }, { day: 2, scenes: [3] }]));
  ok('is out of date even though every scene matches', stale() === true,
     'this is the case that looks right until somebody counts: the old '
     + 'schedule can agree scene for scene and describe another run');
}

console.log('\nA breakdown that has gained or lost scenes');
{
  set({ slate_run_id: 'run-1', scenes: scenesOf(1, 2, 3, 4) },
      sched('run-1', [{ day: 1, scenes: [1, 2, 3] }]));
  ok('a scene missing from the schedule is out of date', stale() === true,
     'a scene nobody scheduled is a scene nobody shoots');

  set({ slate_run_id: 'run-1', scenes: scenesOf(1, 2) },
      sched('run-1', [{ day: 1, scenes: [1, 2, 3] }]));
  ok('a scheduled scene that no longer exists is out of date', stale() === true,
     'a unit called to shoot a scene that is gone');
}

console.log('\nWhat it refuses to guess about');
{
  set(null, sched('run-1', [{ day: 1, scenes: [1] }]));
  ok('no breakdown is not an accusation', stale() === false);
  set({ slate_run_id: 'run-1', scenes: scenesOf(1) }, null);
  ok('no schedule is not an accusation', stale() === false);

  // A production saved before run stamps existed has neither. That is
  // unknown, not wrong — the same rule the call sheet guard follows.
  set({ scenes: scenesOf(1, 2) }, sched(null, [{ day: 1, scenes: [1, 2] }]));
  ok('a production older than run stamps is left alone', stale() === false,
     'unknown is not wrong, and telling somebody their schedule is stale '
     + 'when we cannot know is exactly the false accusation this must avoid');

  set({ slate_run_id: 'run-1', scenes: [] },
      sched('run-1', [{ day: 1, scenes: [1, 2] }]));
  ok('a breakdown with no scene indexes tells us nothing', stale() === false);
}

console.log('\nWhere a breakdown\'s run stamp actually comes from');
{
  // Worth stating here, because getting it wrong costs an afternoon: the
  // cases above set slateBreakdown.slate_run_id directly, which is what
  // the function reads. But a REAL breakdown never arrives that way.
  // slateAdoptRunStamp overwrites that field from
  // production_elements.slate_run.id on every restore, so a fixture that
  // sets the top-level field alone ends up with an empty stamp — and this
  // guard then correctly declines to guess, which is indistinguishable
  // from the guard not working.
  ok('slateAdoptRunStamp is where the breakdown gets its stamp',
     /function slateAdoptRunStamp[\s\S]{0,400}bd\.slate_run_id\s*=\s*\(run && run\.id\)/
       .test(APP),
     'if this moves, every fixture that sets slate_run_id at the top level '
     + 'quietly stops testing anything');
  ok('  ...reading it from production_elements.slate_run',
     /slateAdoptRunStamp[\s\S]{0,200}production_elements && bd\.production_elements\.slate_run/
       .test(APP));
}

console.log('\nAnd the refusal is wired to the export');
{
  ok('slateExportSchedule checks before it builds a PDF',
     /async function slateExportSchedule[\s\S]{0,1200}if \(slateScheduleOutOfDate\(\)\)[\s\S]{0,400}return;/
       .test(APP),
     'the check has to sit before the document is made, not after');
  ok('  ...and says it costs no credit to rebuild',
     /slateScheduleOutOfDate\(\)\)[\s\S]{0,600}costs no credit/.test(APP),
     'the fear of spending one is what would make somebody send the stale '
     + 'document instead');
  ok('  ...matching the call sheet, which has guarded its link since November',
     /slateCallsheetOutOfDate\(\)\)[\s\S]{0,300}out of date/i.test(APP));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
