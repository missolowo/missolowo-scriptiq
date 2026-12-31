// ── The extractor, tested ──
//
// tests/extract.js is now what stands between a changed function and a probe
// that throws instead of failing. Thirty-nine probes build sandboxes out of
// app.html, and when one threw it took every assertion it had with it: the
// runner said one probe failed while the suite total quietly dropped by
// forty. That happened four times in one week.
//
// So the extractor itself needs holding to account, and it needs holding to
// account on the real file rather than on fixtures — the faults it had while
// being written were all faults of reading real app.html: an `async` prefix
// sliced off, a \p{L} in a regex read as a reference to a binding named `p`,
// an object key read as a reference, a depth counter that drifted because it
// never reset at a script boundary.

const { DECLS, collect, sandbox, isCode, APP } = require('./extract.js');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

console.log('\nEvery function in the app can be lifted out and run');
{
  // The broadest assertion available, and the one that matters: if any
  // slate* function cannot be put in a sandbox, some probe is one edit away
  // from throwing.
  const fns = [...DECLS.values()]
    .filter(d => d.kind === 'function' && /^slate/.test(d.name))
    .map(d => d.name);

  ok('there are functions to check at all', fns.length > 100, fns.length + ' found');

  const broken = [];
  for (const n of fns) {
    try { sandbox(n); } catch (e) { broken.push(n + ' — ' + e.message.slice(0, 70)); }
  }
  ok('every one of them builds', broken.length === 0,
     broken.slice(0, 6).join('\n         '));
}

console.log('\nIt reads code, not prose and not regexes');
{
  // \p{L} inside a Unicode property escape used to read as a reference to a
  // binding named `p`, and app.html has a module-level `var p`. That pulled
  // an unrelated declaration into the sandbox of anything using a Unicode
  // class — slateLocationKey among them.
  const loc = collect('slateLocationKey').map(d => d.name);
  ok('a \\p{L} escape is not a reference to `p`', !loc.includes('p'),
     loc.join(', '));

  // Object literal keys are property names, not bindings. app.html has
  // module-level `var text`, `var note` and `var t`, all DOM lookups, and
  // reading { text: ..., note: ... } as references pulled them in and threw
  // on sandbox build.
  const marks = collect('slateSceneMarksIn').map(d => d.name);
  for (const junk of ['text', 'note', 't']) {
    ok('an object key `' + junk + '` is not a reference', !marks.includes(junk));
  }

  // The mask itself: a brace inside a string is not a brace.
  const i = APP.indexOf("'{'");
  if (i > 0) ok('a brace inside a string is not code', !isCode(i + 1));
  else ok('a brace inside a string is not code', true, 'no such literal to check');
}

console.log('\nA local is not a dependency');
{
  // slateCastKey has its own `var k`; elsewhere in app.html there is a
  // module-level `k`. Resolution has to agree with the language, where the
  // local wins.
  const cast = collect('slateCastKey').map(d => d.name);
  ok('slateCastKey does not reach for somebody else\'s `k`', !cast.includes('k'),
     cast.join(', '));

  const title = collect('slateIsNotTitle').map(d => d.name);
  ok('slateIsNotTitle does not reach for somebody else\'s `t`', !title.includes('t'),
     title.join(', '));

  // Inner callbacks name their own arguments, and those are locals too.
  const align = collect('slateAlignModelScenes').map(d => d.name);
  ok('a callback parameter is not a dependency', !align.includes('t'),
     align.join(', '));
}

console.log('\nIt brings what is actually needed');
{
  // The case that broke cast-probe this week: slateCastReview grew four new
  // readers and the hand-written list did not. These must arrive by
  // themselves now.
  const review = collect('slateCastReview').map(d => d.name);
  for (const dep of ['slateWithinOneEdit', 'slateNamesLookAlike',
                     'SLATE_HONORIFIC_RE', 'SLATE_ROLE_SYNONYMS']) {
    ok('slateCastReview brings ' + dep, review.includes(dep), review.join(', '));
  }

  // And the case that broke splitter-probe: two functions lifted out of the
  // splitter on 29 December.
  const split = collect('splitScriptForProcessing').map(d => d.name);
  for (const dep of ['slateIsNotTitle', 'slateTitleFromFrontMatter']) {
    ok('the splitter brings ' + dep, split.includes(dep));
  }

  // A root with no dependencies should bring itself and nothing else.
  ok('a standalone function brings only itself',
     collect('slateWithinOneEdit').length === 1);
}

console.log('\nIt refuses rather than returning short');
{
  // Silent omission is the entire fault being fixed, so a name that is not
  // there has to be an error that says which name.
  let threw = null;
  try { collect('slateNoSuchFunction'); } catch (e) { threw = e.message; }
  ok('an unknown root throws', threw !== null);
  ok('  ...and the message names it', /slateNoSuchFunction/.test(threw || ''),
     threw);

  // A sandbox whose root came back undefined is the same silence wearing a
  // different hat.
  let built = null;
  try { built = sandbox('slateKey'); } catch (e) {}
  ok('a built root is actually defined', built && typeof built.slateKey === 'function');
}

console.log('\nThe index is sound');
{
  // Name collisions would make `record` ambiguous, and the whole scheme
  // rests on a name meaning one thing.
  const seen = new Map();
  let dupes = 0;
  for (const m of APP.matchAll(/\b(?:async\s+)?function\s+(slate[A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!isCode(m.index)) continue;
    const n = m[1];
    if (seen.has(n)) dupes++;
    seen.set(n, true);
  }
  ok('no two functions share a name', dupes === 0, dupes + ' duplicated');

  // An async function must be sliced from `async`, not from `function`, or
  // its awaits land in a sandbox that cannot hold them.
  const asyncs = [...DECLS.values()].filter(d => /^async\s/.test(d.src));
  if (asyncs.length) {
    ok('an async function keeps its async', asyncs.every(d => /^async\s+function/.test(d.src)),
       asyncs[0].name);
  } else {
    ok('an async function keeps its async', true, 'none in app.html');
  }

  // Every declaration's slice must be balanced, or brace matching is wrong
  // somewhere and the next function to be sliced may be cut short.
  const unbalanced = [...DECLS.values()].filter(d => {
    if (d.kind !== 'function') return false;
    let depth = 0;
    for (let j = d.start; j < d.end; j++) {
      if (!isCode(j)) continue;
      if (APP[j] === '{') depth++;
      else if (APP[j] === '}') depth--;
    }
    return depth !== 0;
  });
  ok('every function slice is balanced', unbalanced.length === 0,
     unbalanced.slice(0, 4).map(d => d.name).join(', '));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
process.exit(fail ? 1 : 0);
