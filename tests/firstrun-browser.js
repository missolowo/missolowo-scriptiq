// What a filmmaker meets the first time, run in a real browser.
//
//   node tests/firstrun-browser.js
//
// WHY THIS FILE EXISTS
//
// 28 of 77 signups never created a single production. Another 10 started one
// and stopped before running it. (A further 7 started and were charged with
// nothing to show for it — that was the credit fault, not this.)
//
// Nothing was broken. The workspace opened with eighteen languages and an
// auto-detect above the dropzone, with Auto-detect already selected, so the
// choice was unnecessary and unavoidable-looking at the same time: a row of
// nineteen buttons reads as a form to fill in before you are allowed to
// upload. The
// welcome panel underneath led with how many credits you had and where to
// buy more, before you had done anything at all.
//
// Separately reasonable. Together they said: Slate explains itself before it
// lets you use it.
//
// This runs in a browser because every one of these faults is a layout
// fault, and no sandbox would have seen any of them. The wording bug this
// file now guards — a panel saying "below" while sitting below the thing it
// pointed at — was caught by rendering the page and looking at it.
const { chromium } = require('playwright');
const __p = require('path');
const APP = 'file://' + __p.resolve(__dirname, '..', 'app.html');

let pass = 0, fail = 0;
const ok = (n, c, x) => c ? (pass++, console.log('  PASS  ' + n))
                          : (fail++, console.log('  FAIL  ' + n + (x ? '  -> ' + x : '')));

// Put the page in the state a filmmaker is in the moment they finish
// signing up: signed in, three credits, welcome not yet dismissed.
const asNewUser = async (p) => p.evaluate(() => {
  try {
    localStorage.setItem('scriptiq_user',
      JSON.stringify({ credits_remaining: 3, email: 'new@example.com' }));
    localStorage.removeItem('slate_welcome_seen');
  } catch (e) {}
  const u = document.getElementById('uploadState');
  if (u) u.style.display = 'block';
  const a = document.getElementById('authRequiredState');
  if (a) a.style.display = 'none';
  if (typeof window.renderWelcome === 'function') window.renderWelcome();
});

(async () => {
  const b = await chromium.launch();

  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }],
                                   ['phone', { width: 390, height: 844 }]]) {
    const p = await b.newPage({ viewport });
    const errs = [];
    p.on('pageerror', e => errs.push(String(e)));
    await p.goto(APP, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(600);
    await asNewUser(p);
    await p.waitForTimeout(300);

    console.log('\nThe script comes first  (' + label + ')');
    const m = await p.evaluate(() => {
      const dz = document.getElementById('dropzone');
      const row = document.getElementById('langRow');
      const sum = document.getElementById('langSummary');
      const r = dz && dz.getBoundingClientRect();
      return {
        hasDropzone: !!dz,
        top: r ? r.top : null,
        withinFirstScreen: r ? (r.top >= 0 && r.top < window.innerHeight) : false,
        // Node.DOCUMENT_POSITION_FOLLOWING === 4
        dropzoneBeforeLangRow: !!(dz && row
          && (dz.compareDocumentPosition(row) & 4)),
        rowHidden: row ? row.hidden : null,
        summaryShown: !!(sum && sum.offsetParent !== null)
      };
    });

    ok('the dropzone is on the first screen, no scrolling',
       m.withinFirstScreen, 'top ' + m.top + 'px — the one action this page exists for');
    ok('  ...and comes before the language row in the document',
       m.dropzoneBeforeLangRow,
       'a row of nineteen buttons above the dropzone is what 28 people saw before leaving');
    ok('  ...with the chips folded away by default',
       m.rowHidden === true, JSON.stringify(m.rowHidden));
    ok('  ...and one quiet line in their place',
       m.summaryShown, 'folding them away without saying what will be used is worse');

    if (label === 'phone') {
      console.log('\nThe languages are folded, not removed');
      await p.click('#langToggle');
      await p.waitForTimeout(250);
      const open = await p.evaluate(() => {
        const row = document.getElementById('langRow');
        const t = document.getElementById('langToggle');
        return {
          hidden: row.hidden,
          chips: row.querySelectorAll('.lang-chip').length,
          expanded: t.getAttribute('aria-expanded'),
          label: t.textContent.trim(),
          hasYoruba: !!Array.from(row.querySelectorAll('.lang-chip'))
            .find(c => c.getAttribute('data-lang') === 'yo')
        };
      });
      ok('opening shows every language', open.hidden === false && open.chips === 19,
         JSON.stringify(open));
      ok('  ...including Yor\u00f9b\u00e1', open.hasYoruba === true,
         'these are why Slate exists for this market, not clutter');
      ok('  ...and says so to a screen reader',
         open.expanded === 'true' && open.label === 'Close', JSON.stringify(open));

      // Choosing one must update the line AND fold the row: the summary is
      // now the only place the choice is visible, so a stale summary is a
      // filmmaker believing Slate will read their script as the wrong
      // language.
      await p.click('.lang-chip[data-lang="yo"]');
      await p.waitForTimeout(250);
      const chosen = await p.evaluate(() => ({
        hidden: document.getElementById('langRow').hidden,
        summary: document.getElementById('langSummaryValue').textContent.trim(),
        label: document.getElementById('langToggle').textContent.trim(),
        activeLang: (document.querySelector('.lang-chip.active') || {})
          .getAttribute ? document.querySelector('.lang-chip.active').getAttribute('data-lang') : null
      }));
      ok('choosing a language updates the line',
         chosen.summary === 'Yor\u00f9b\u00e1', JSON.stringify(chosen.summary));
      ok('  ...with no flag left in the sentence',
         !/[\u{1F1E6}-\u{1F1FF}]/u.test(chosen.summary), JSON.stringify(chosen.summary));
      ok('  ...folds the row again', chosen.hidden === true && chosen.label === 'Change',
         JSON.stringify(chosen));
      ok('  ...and the choice actually took',
         chosen.activeLang === 'yo', JSON.stringify(chosen.activeLang));
    }

    if (label === 'desktop') {
      console.log('\nThe welcome says what to do, not what it costs');
      const w = await p.evaluate(() => {
        const el = document.getElementById('wsWelcome');
        const dz = document.getElementById('dropzone');
        return {
          shown: !!(el && el.style.display !== 'none'),
          text: el ? el.innerText.replace(/\s+/g, ' ').trim() : '',
          html: el ? el.innerHTML : '',
          belowDropzone: !!(el && dz && (dz.compareDocumentPosition(el) & 4))
        };
      });

      ok('it is shown to a new filmmaker', w.shown, w.text.slice(0, 80));
      // "script", not "screenplay": the plainer word, and the one people
       // actually use on set. The instruction has to be the easiest sentence
       // on the screen to read.
      ok('it opens with the first step',
         /Drop your script in the box above to begin/.test(w.text), w.text.slice(0, 120));
      ok('  ...and that direction is true of the layout',
         w.belowDropzone,
         'the panel renders below the dropzone, so it must not say "below"');
      ok('  ...naming the three documents in order',
         /1 Script Breakdown/.test(w.text) && /2 Shooting Schedule/.test(w.text)
         && /3 Call Sheet/.test(w.text), w.text);
      ok('  ...and no right-arrow between them',
         w.html.indexOf('\u2192') < 0,
         'the PDF font does not carry it and this markup may be reused');

      ok('the credits are a footnote, not the headline',
         w.text.indexOf('free credit') > w.text.indexOf('Drop your script'),
         'leading with the price before anyone has used it is what this replaced');
      ok('  ...and nobody is sold more before using any',
         w.html.indexOf('#billing') < 0 && !/credit packs/i.test(w.text),
         'the old panel linked to the credit packs on first sight');
      ok('  ...stating only what one credit truly covers',
         /the breakdown, the schedule and the call sheet together/.test(w.text)
         && !/revised as often/i.test(w.text),
         're-running a paid production is free, but a fresh upload is charged '
         + 'again — the wording must not promise otherwise');
    }

    if (errs.length) { fail++; console.log('  page errors (' + label + '): ' + errs.join(' | ')); }
    await p.close();
  }

  await b.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
