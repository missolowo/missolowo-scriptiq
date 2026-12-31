// ── Pulling code out of app.html, with its dependencies ──
//
// Most probes test real functions by slicing their source out of app.html
// and evaluating it in a sandbox. Each probe hand-listed what to slice. Miss
// one name and the sandbox throws at call time, and a probe that throws takes
// ALL of its assertions with it: the runner reports one failing probe while
// the suite total quietly drops by forty. That happened four times in one
// week — merge-probe, montage-schedule-probe, cast-probe and splitter-probe —
// and the only reason it was caught each time was somebody noticing the
// total had moved.
//
// So the probe should not have to know. Ask for the function you are
// testing; this works out what it needs and brings that too, transitively.
//
// Two things this deliberately does NOT do:
//
//   It does not parse JavaScript properly. It tokenizes well enough to know
//   code from strings, comments and regexes — which is what naive brace
//   counting got wrong, since a quotation mark inside a prose comment or a
//   brace inside a string throws the count off. Anything beyond that (scope
//   analysis, shadowing) is out of reach, and the self-check below is what
//   stands in for it.
//
//   It does not guess. A name it cannot find is an error that names the
//   missing symbol, never a silent omission — silent omission is the whole
//   fault being fixed.

const fs = require('fs');
const path = require('path');

const APP_PATH = path.join(__dirname, '..', 'app.html');
const APP = fs.readFileSync(APP_PATH, 'utf8');

// ── Which characters are live code ──
//
// Only inside <script> blocks: running this over the whole file would read
// apostrophes in prose comments and braces in CSS as JavaScript, which is
// how a tokenizer that looks right goes wrong on a file that is mostly not
// JavaScript.
const CODE = new Uint8Array(APP.length);

// A '/' after one of these starts a regex, not a division.
const REGEX_PRECEDERS = new Set(['return', 'typeof', 'case', 'in', 'of', 'new',
  'delete', 'void', 'do', 'else', 'instanceof', 'yield', 'await']);

function markScript(from, to) {
  let i = from;
  let lastCode = '';      // last live-code character seen
  let lastWord = '';      // last identifier seen, for the regex heuristic
  while (i < to) {
    const c = APP[i];
    const two = APP.substr(i, 2);

    if (two === '//') {
      while (i < to && APP[i] !== '\n') i++;
      continue;
    }
    if (two === '/*') {
      i += 2;
      while (i < to && APP.substr(i, 2) !== '*/') i++;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < to) {
        if (APP[i] === '\\') { i += 2; continue; }
        if (APP[i] === quote) { i++; break; }
        i++;
      }
      lastCode = quote; lastWord = '';
      continue;
    }
    if (c === '/') {
      const divides = /[\w$)\]]/.test(lastCode) && !REGEX_PRECEDERS.has(lastWord);
      if (!divides) {
        i++;
        let inClass = false;
        while (i < to) {
          if (APP[i] === '\\') { i += 2; continue; }
          if (APP[i] === '[') inClass = true;
          else if (APP[i] === ']') inClass = false;
          else if (APP[i] === '/' && !inClass) { i++; break; }
          else if (APP[i] === '\n') break;   // not a regex after all
          i++;
        }
        while (i < to && /[a-z]/.test(APP[i])) i++;   // flags
        lastCode = '/'; lastWord = '';
        continue;
      }
    }

    CODE[i] = 1;
    if (!/\s/.test(c)) {
      lastCode = c;
      if (/[\w$]/.test(c)) {
        let j = i;
        while (j > from && /[\w$]/.test(APP[j - 1])) j--;
        lastWord = APP.slice(j, i + 1);
      } else {
        lastWord = '';
      }
    }
    i++;
  }
}

const SCRIPTS = [];
for (const m of APP.matchAll(/<script\b[^>]*>/gi)) {
  const from = m.index + m[0].length;
  const close = APP.toLowerCase().indexOf('</script>', from);
  const to = close < 0 ? APP.length : close;
  SCRIPTS.push({ from, to });
  markScript(from, to);
}

const isCode = i => CODE[i] === 1;

// ── Finding where a declaration ends ──

function matchBraces(start) {
  let i = APP.indexOf('{', start);
  while (i !== -1 && !isCode(i)) i = APP.indexOf('{', i + 1);
  if (i === -1) return -1;
  let depth = 0;
  for (let j = i; j < APP.length; j++) {
    if (!isCode(j)) continue;
    if (APP[j] === '{') depth++;
    else if (APP[j] === '}') { depth--; if (depth === 0) return j + 1; }
  }
  return -1;
}

// A declaration ends at its semicolon, not at the end of its first line.
// An earlier helper sliced to the newline, which silently returned "var X ="
// for any constant whose value sits on the line below — a SyntaxError in the
// sandbox, reported as one failing probe while all of its assertions left
// the suite total.
function endOfStatement(start) {
  let depth = 0;
  for (let j = start; j < APP.length; j++) {
    if (!isCode(j)) continue;
    const c = APP[j];
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth--;
    else if (c === ';' && depth === 0) return j + 1;
  }
  return -1;
}

// ── The index of everything that can be asked for ──

const DECLS = new Map();   // name -> { name, start, end, src, kind }

function record(name, start, end, kind) {
  if (end <= start) return;
  // Names are unique across app.html today, and the probe below asserts it
  // stays that way. First one wins rather than last, so a nested helper of
  // the same name could never quietly replace a top-level one.
  if (DECLS.has(name)) return;
  DECLS.set(name, { name, start, end, src: APP.slice(start, end), kind });
}

// ── What counts as a declaration worth indexing ──
//
// Not everything. Indexing every `var` inside every function body gave 904
// entries, and then a local named `out` or `raw` in one function matched a
// local of the same name in another and dragged a whole unrelated body into
// the sandbox. Dependency resolution on locals is noise.
//
// Two things are indexed, and the union matters:
//
//   Anything named slateX or SLATE_X, at any depth. This codebase prefixes
//   everything shared that way, and eleven real functions — slateReadHeadings,
//   slateBoardColumns, slateDayEighths among them — sit two or three braces
//   deep inside an IIFE. A depth cutoff alone would lose exactly those.
//
//   Anything at all at depth 0 or 1, which is script-block top level and the
//   inside of the one IIFE the app is wrapped in. That catches a shared
//   helper that does not follow the naming convention.
//
// Depth is counted over live code only, so a brace in CSS or in a prose
// comment does not move it.
const SHARED_NAME = /^(slate[A-Z_]|SLATE_)/;

// Each <script> starts at top level. A single counter run across the whole
// file drifts — and once it has drifted, a loop counter buried four braces
// deep reads as depth 1 and gets indexed as a shared binding. That is how
// `i`, `t`, `out` and `back` ended up being pulled into sandboxes as though
// they were dependencies.
function depthOf(pos) {
  const region = SCRIPTS.find(r => pos >= r.from && pos < r.to);
  if (!region) return Infinity;
  let d = 0;
  for (let j = region.from; j < pos; j++) {
    if (!isCode(j)) continue;
    const c = APP[j];
    if (c === '{') d++;
    else if (c === '}') d--;
  }
  return d;
}

{
  const found = [];
  // `async function` must be sliced from `async`, not from `function`, or the
  // body's awaits land in a sandbox that cannot hold them. That cost a whole
  // round of confusing "await is only valid in async functions" errors.
  for (const m of APP.matchAll(/\b(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!isCode(m.index)) continue;
    const start = m.index;
    found.push({ name: m[2], start, end: matchBraces(start), kind: 'function' });
  }
  for (const m of APP.matchAll(/\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=/g)) {
    if (!isCode(m.index)) continue;
    found.push({ name: m[1], start: m.index, end: endOfStatement(m.index), kind: 'binding' });
  }
  found.sort((a, b) => a.start - b.start);
  for (const f of found) {
    if (SHARED_NAME.test(f.name) || depthOf(f.start) <= 1) {
      record(f.name, f.start, f.end, f.kind);
    }
  }
}

// ── What a piece of source needs ──

// Only identifiers in LIVE CODE count. Scanning the raw text instead meant
// the \p{L} in a Unicode property escape read as a reference to a binding
// named `p`, and a name mentioned in a prose comment read as a dependency.
// Both pulled whole unrelated declarations into the sandbox, and one of them
// was a DOM lookup that threw the moment the sandbox was built.
//
// And a name DECLARED INSIDE the function is a local, not a dependency. This
// is the rule that removes the need for any heuristic about which names look
// shared: slateCastKey has its own `var k`, slateIsNotTitle its own `var t`,
// and elsewhere in app.html there happen to be module-level bindings of the
// same single letters. Without this, every such function dragged an
// unrelated declaration — sometimes a DOM lookup — into its sandbox, and the
// sandbox threw on the way up. Shadowing in the real page already means the
// local wins; resolution here should agree with the language.
function localNamesIn(decl) {
  const local = new Set();
  // Every parameter list in the source, not just the outer one. Inner
  // callbacks — .map(function (t) {...}), .forEach(function (note) {...}) —
  // name their own arguments, and those are locals too. Missing them was
  // what still dragged `t`, `note`, `text`, `i` and `k` in from elsewhere
  // in app.html after the outer parameters were handled.
  function addParams(listSrc) {
    for (const raw of listSrc.split(',')) {
      const n = raw.trim().replace(/^\.\.\./, '').replace(/[^\w$].*$/, '');
      if (n) local.add(n);
    }
  }
  for (const m of decl.src.matchAll(/\bfunction\s*[A-Za-z_$\w]*\s*\(([^)]*)\)/g)) {
    if (isCode(decl.start + m.index)) addParams(m[1]);
  }
  // Arrow functions, both shapes: (a, b) => and a =>
  for (const m of decl.src.matchAll(/\(([^()]*)\)\s*=>/g)) {
    if (isCode(decl.start + m.index)) addParams(m[1]);
  }
  for (const m of decl.src.matchAll(/\b([A-Za-z_$][\w$]*)\s*=>/g)) {
    if (isCode(decl.start + m.index)) local.add(m[1]);
  }
  for (const m of decl.src.matchAll(
      /\b(?:var|let|const|function)\s+([A-Za-z_$][\w$]*)/g)) {
    if (!isCode(decl.start + m.index)) continue;
    if (m[1] !== decl.name) local.add(m[1]);
  }
  // A catch binding is local too.
  for (const m of decl.src.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g)) {
    if (isCode(decl.start + m.index)) local.add(m[1]);
  }
  return local;
}

function referencesIn(decl) {
  const out = new Set();
  const local = localNamesIn(decl);
  for (const m of decl.src.matchAll(/[A-Za-z_$][\w$]*/g)) {
    const name = m[0];
    if (name === decl.name) continue;
    if (local.has(name)) continue;
    if (!DECLS.has(name)) continue;
    const abs = decl.start + m.index;
    if (!isCode(abs)) continue;
    // A property access (obj.name) is not a reference to a declaration.
    if (decl.src[m.index - 1] === '.') continue;
    // Nor is a key in an object literal: { text: x, note: y } names
    // properties, not bindings. Elsewhere in app.html there are module-level
    // `var text`, `var note` and `var t` that are DOM lookups, and reading
    // those keys as references pulled them in and threw on sandbox build.
    // A key is an identifier preceded by { or , and followed by :, which
    // separates it from the middle branch of a ternary.
    const before = decl.src.slice(0, m.index).replace(/\s+$/, '').slice(-1);
    const after = decl.src.slice(m.index + name.length).replace(/^\s+/, '').slice(0, 1);
    if (after === ':' && (before === '{' || before === ',')) continue;
    out.add(name);
  }
  return out;
}

/**
 * Collect `roots` and everything they reach, in source order.
 * Throws naming the symbol if a root is unknown — never returns short.
 */
function collect(roots, supplied) {
  // A name the caller supplies as a global must NOT also be lifted out of
  // app.html, or the file's own declaration shadows the stand-in and the
  // code under test quietly mutates app.html's copy instead of the one the
  // probe is holding. That looks exactly like the function not working.
  const given = new Set(supplied || []);
  const want = new Set();
  const stack = [];
  for (const r of [].concat(roots)) {
    if (!DECLS.has(r)) {
      throw new Error(
        'extract: no declaration named ' + r + ' in app.html. ' +
        'Check the spelling, or that it is still a top-level function.');
    }
    stack.push(r);
  }
  // A declaration that reaches for the DOM can never stand up in a sandbox,
  // so it is never pulled in as a dependency. This is a safety net rather
  // than the main mechanism — the resolution above should not be asking for
  // one — but it means a future gap in that resolution shows up as a probe
  // assertion failing on a missing value rather than the whole sandbox
  // throwing on the way up and taking every assertion with it, which is the
  // precise failure this module exists to end.
  const skipped = [];
  const TOUCHES_DOM = /\b(?:document|window|localStorage|navigator)\b/;
  while (stack.length) {
    const name = stack.pop();
    if (want.has(name)) continue;
    const decl = DECLS.get(name);
    if (decl.kind === 'binding' && TOUCHES_DOM.test(decl.src)) {
      skipped.push(name);
      continue;
    }
    want.add(name);
    for (const dep of referencesIn(decl)) {
      if (!want.has(dep) && !given.has(dep)) stack.push(dep);
    }
  }
  collect.lastSkipped = skipped;
  return [...want]
    .map(n => DECLS.get(n))
    .sort((a, b) => a.start - b.start);
}

/**
 * Build a sandbox holding `roots` and their dependencies.
 * Returns the named values, plus `_included` (what came along) so a probe
 * can assert on it, and `_source` for debugging.
 */
function sandbox(roots, opts) {
  // A string second argument is extra source, which is how this started.
  const o = typeof opts === 'string' ? { extra: opts } : (opts || {});
  const globalNamesEarly = Object.keys(o.globals || {});
  const list = collect(roots, globalNamesEarly);
  const src = list.map(d => d.src).join('\n\n')
            + (o.extra ? '\n\n' + o.extra : '');
  const names = list.map(d => d.name);
  // Some of app.html reaches for window or console. A probe can hand in
  // whatever stand-ins it wants to watch; anything not handed in stays
  // genuinely absent, so a function quietly depending on the real browser
  // still fails loudly rather than appearing to work.
  const globalNames = globalNamesEarly;
  const globalValues = globalNames.map(k => o.globals[k]);
  let made;
  try {
    made = new Function(...globalNames,
      src + '\nreturn {' + names.join(',') + '};')(...globalValues);
  } catch (e) {
    throw new Error('extract: the sandbox for [' + [].concat(roots).join(', ')
      + '] would not build — ' + e.message);
  }
  // The self-check. Without it a root that came back undefined would only
  // show up as a confusing assertion failure much later, which is close to
  // the silence this module exists to remove.
  for (const r of [].concat(roots)) {
    if (made[r] === undefined) {
      throw new Error('extract: ' + r + ' came out of the sandbox undefined.');
    }
  }
  made._included = names;
  made._source = src;
  return made;
}

module.exports = { APP, APP_PATH, DECLS, collect, sandbox, isCode };
