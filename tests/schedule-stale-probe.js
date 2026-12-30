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

console.log('\nA correction, and the rebuild that answers it');
{
  // THE BUG THIS BLOCK EXISTS FOR.
  //
  // slate_built_from_edit was read by the guard and written by nothing. The
  // guard was built first, and the field it compares against on the schedule
  // side was never filled in. Before any correction both sides read empty,
  // so every existing test passed and the gap stayed invisible. The moment a
  // filmmaker corrected anything, the two sides could never agree again:
  // rebuild, and the guard still called the fresh schedule stale. Her only
  // way out was a new breakdown, at one credit — the exact cost the warning
  // promises her she does not have to pay.
  const corrected = {
    slate_run_id: 'run-1',
    slate_edited_at: '2026-12-30T14:00:00.000Z',
    scenes: scenesOf(1, 2, 3)
  };

  set(corrected, sched('run-1', [{ day: 1, scenes: [1, 2] }, { day: 2, scenes: [3] }]));
  ok('a schedule built before the correction is out of date', stale() === true,
     'the case the guard was written for');

  const rebuilt = sched('run-1', [{ day: 1, scenes: [1, 2] }, { day: 2, scenes: [3] }]);
  rebuilt.slate_built_from_edit = corrected.slate_edited_at;
  set(corrected, rebuilt);
  ok('  ...and the rebuild clears it', stale() === false,
     'without the stamp this stayed true forever and the export never opened');

  // A second correction after the rebuild starts the cycle again.
  const twice = Object.assign({}, corrected,
    { slate_edited_at: '2026-12-30T15:00:00.000Z' });
  set(twice, rebuilt);
  ok('  ...then a further correction marks it stale again', stale() === true,
     'the stamp records WHICH correction, not merely that one happened');

  // An uncorrected breakdown must not be dragged in by this: a schedule built
  // before corrections existed has no stamp, and neither side has an edit to
  // compare. Crying wolf there would hit every schedule in the database.
  set({ slate_run_id: 'run-1', scenes: scenesOf(1, 2, 3) },
      sched('run-1', [{ day: 1, scenes: [1, 2] }, { day: 2, scenes: [3] }]));
  ok('  ...while a schedule from before corrections existed is left alone',
     stale() === false,
     'both sides empty is not a mismatch; it is a schedule built from an '
     + 'uncorrected breakdown, which is every schedule Slate built before today');
}

console.log('\nThe stamp reaches the schedule from the server');
{
  const fs = require('fs');
  const path = require('path');
  const handler = fs.readFileSync(
    path.join(__dirname, '..', 'netlify', 'functions', 'schedule.js'), 'utf8');

  // Built, not read. slateDeriveSchedule is the function that assembles the
  // object the client receives, so this calls it with a corrected breakdown
  // and an uncorrected one and looks at what comes back. A regex over the
  // handler source would pass just as happily against a line that never runs.
  const S = require(path.join(__dirname, '..', 'netlify', 'functions', 'schedule.js'));
  const twoScenes = [
    { scene_index: 1, scene_number: '1', location: 'LODGE', int_ext: 'INT', time_of_day: 'DAY', cast: [] },
    { scene_index: 2, scene_number: '2', location: 'LODGE', int_ext: 'INT', time_of_day: 'DAY', cast: [] }
  ];
  const built = (bd) => S.slateDeriveSchedule(
    [{ day: 1, scenes: [{ scene_index: 1 }, { scene_index: 2 }] }],
    bd, twoScenes, [], [], '2027-01-10');

  const fromCorrected = built({ title: 'T', slate_run_id: 'run-1', slate_run_at: 'x',
                                slate_edited_at: '2026-12-30T14:00:00.000Z', scenes: twoScenes });
  const fromPlain     = built({ title: 'T', slate_run_id: 'run-1', slate_run_at: 'x',
                                scenes: twoScenes });

  ok('a schedule built from a corrected breakdown carries that correction',
     fromCorrected.slate_built_from_edit === '2026-12-30T14:00:00.000Z',
     'got ' + JSON.stringify(fromCorrected.slate_built_from_edit));

  ok('  ...and one built from an uncorrected breakdown carries nothing',
     fromPlain.slate_built_from_edit === '',
     'empty is the honest answer, and the one every schedule before today gives');

  ok('  ...while the run stamp is untouched by all of this',
     fromCorrected.slate_run_id === 'run-1' && fromPlain.slate_run_id === 'run-1');

  // The guard reads both sides, so drive it with what the server actually
  // produced rather than a hand-built schedule shaped like one.
  const real = Object.assign({}, fromCorrected,
    { schedule: [{ day: 1, scenes: [{ scene_index: 1 }, { scene_index: 2 }] }] });
  set({ slate_run_id: 'run-1', slate_edited_at: '2026-12-30T14:00:00.000Z',
        scenes: scenesOf(1, 2) }, real);
  ok('  ...and the guard accepts the server\'s own output after a correction',
     stale() === false,
     'the end of the cycle: correct, rebuild, export opens');

  ok('the stamp appears in the handler source too',
     /slate_built_from_edit:\s*breakdown\.slate_edited_at/.test(handler),
     'so a refactor that moves the assembly cannot quietly drop it');

  ok('  ...echoed from the breakdown, never minted here',
     !/slate_built_from_edit:\s*(new Date|Date\.now)/.test(handler),
     'a schedule has no identity of its own, and a stamp it mints itself '
     + 'would always agree with itself');

  // Both build paths — generate, and move-a-scene — post through
  // slateBreakdownForSchedule. If that dropped the field the server would
  // stamp empty and the guard would nag forever, which is the failure this
  // whole block exists to close. It spreads the breakdown; this holds it to that.
  ok('  ...and slateBreakdownForSchedule carries slate_edited_at through',
     /function slateBreakdownForSchedule[\s\S]{0,400}Object\.assign\(\{\}, bd,/.test(APP),
     'the one assumption the server stamp rests on');

  // The move path reshapes an existing schedule by rebuilding it from the
  // same breakdown, so it receives a fresh stamp rather than preserving one.
  // Worth asserting, because a move that cleared the stamp would re-trigger
  // the guard on a schedule nobody had corrected since.
  ok('  ...so moving a scene rebuilds through the same endpoint',
     (APP.match(/slateFetch\('\/\.netlify\/functions\/schedule'/g) || []).length >= 2,
     'one stamp on the server covers both paths; two client stamps would '
     + 'have been two places to forget');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
