// The way back, and an empty list, rendered.
//
//   node tests/workspace-nav-browser.js
//
// A text probe can prove the markup is in app.html and the handler is wired.
// It cannot prove the link is VISIBLE, that it sits above the fold, that the
// empty state is reachable, or that anything happens when the link is
// clicked. Three wrong diagnoses on 26 December came from measuring one thing
// and reporting on another, so these are measured in a browser at the two
// sizes filmmakers actually use.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const __p = require('path');
const ROOT = __p.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
                '.svg': 'image/svg+xml', '.png': 'image/png' };

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

(async () => {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
    const file = __p.join(ROOT, rel || 'index.html');
    const inside = file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile();
    const served = inside ? file : __p.join(ROOT, '404.html');
    res.writeHead(inside ? 200 : 404,
      { 'Content-Type': TYPES[__p.extname(served)] || 'application/octet-stream' });
    res.end(fs.readFileSync(served));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const ORIGIN = 'http://127.0.0.1:' + server.address().port;
  const b = await chromium.launch();

  for (const view of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'phone', width: 390, height: 844 }
  ]) {
    console.log('\napp.html — ' + view.name);
    const page = await b.newPage({ viewport: { width: view.width, height: view.height } });
    await page.route('**', r =>
      r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
    await page.goto(ORIGIN + '/app.html');
    await page.waitForLoadState('domcontentloaded');

    const back = page.locator('#wsBackToProductions');

    ok('the way back is hidden before they have been to Productions',
       !(await back.isVisible()),
       'an exit from a screen they did not enter is noise');

    await page.evaluate(() => slateShowWorkspaceBack());

    ok('  ...and visible once they arrive from there', await back.isVisible());

    const box = await back.boundingBox();
    ok('  ...on screen, not off the edge',
       !!box && box.x >= 0 && box.y >= 0 && box.x < view.width,
       JSON.stringify(box));
    ok('  ...above the fold, where someone leaving would look',
       !!box && box.y < view.height,
       'y=' + (box && Math.round(box.y)) + ' viewport=' + view.height);

    // Above the page title: a way out belongs before the thing it leaves.
    const titleBox = await page.locator('[data-view="home"] .page-title').boundingBox();
    ok('  ...above the page title', !!box && !!titleBox && box.y < titleBox.y,
       JSON.stringify([box && box.y, titleBox && titleBox.y]));

    // Big enough to hit with a thumb. 24px is well under the usual 44px
    // guidance, but this is a text link among text, and a link that fails
    // this is one a phone user cannot reliably tap at all.
    ok('  ...big enough to tap', !!box && box.height >= 24,
       'height=' + (box && Math.round(box.height)));

    ok('  ...and it says where it goes',
       (await back.innerText()).trim().toLowerCase().includes('productions'));

    // THE ASSERTION THAT MATTERS. A link that looks right and does nothing
    // is worse than no link: the filmmaker taps it, stays put, and concludes
    // the app is broken.
    await back.click();
    await page.waitForTimeout(120);
    ok('clicking it actually reaches Productions',
       await page.locator('[data-view="productions"]').evaluate(
         el => el.classList.contains('active')),
       'the view did not change');
    ok('  ...and the Workspace is no longer showing',
       !(await page.locator('[data-view="home"]').evaluate(
         el => el.classList.contains('active'))));

    // The empty state. Rendered directly rather than waited for, because the
    // list needs a signed-in session and a server, and what is under test is
    // the markup and the styling, not the fetch.
    await page.evaluate(() => {
      document.getElementById('prodListOut').innerHTML =
        '<div class="prod-empty">'
        + '<p class="pe-title">No productions yet</p>'
        + '<p class="pe-body">A production is one screenplay and everything Slate builds from it.</p>'
        + '<button class="prod-open">Break down your first script</button>'
        + '</div>';
    });
    const empty = page.locator('.prod-empty');
    ok('the empty list renders as a panel', await empty.isVisible());

    const eb = await empty.boundingBox();
    ok('  ...within the viewport, not overflowing it',
       !!eb && eb.x >= 0 && eb.x + eb.width <= view.width + 1,
       JSON.stringify(eb));

    const cta = page.locator('.prod-empty .prod-open');
    ok('  ...and carries something to do about it', await cta.isVisible());
    const cb = await cta.boundingBox();
    ok('  ...tappable', !!cb && cb.height >= 32,
       'height=' + (cb && Math.round(cb.height)));
    ok('  ...and the text names the next step, not the absence',
       (await cta.innerText()).trim().toLowerCase().includes('script'));

    // ── Set lighting ──
    //
    // Every one of these is a decoration that fails SILENTLY. A selector
    // that matches nothing renders nothing and throws nothing: the clap
    // stripe was written against .nav when the element is
    // <nav class="sidebar">, and it simply never appeared. Nothing in a
    // text probe or a page-load check would ever have said so.

    const lit = await page.evaluate(() => {
      const main = document.querySelector('.main');
      const sb = document.querySelector('.sidebar');
      const act = document.querySelector('.nav-item.active');
      const g = (el, pe) => el ? getComputedStyle(el, pe) : null;
      return {
        wash:     g(main, '::before').backgroundImage,
        script:   g(main, '::after').backgroundImage,
        falloff:  g(document.body, '::after').backgroundImage,
        vigClicks: g(document.body, '::after').pointerEvents,
        clap:     g(sb, '::before').backgroundImage,
        clapW:    g(sb, '::before').width,
        marker:   act ? g(act, '::before').backgroundColor : null,
        markerW:  act ? g(act, '::before').width : null,
        soon:     g(document.querySelector('.nav-item.soon'), null).opacity,
        navW:     getComputedStyle(document.documentElement).getPropertyValue('--nav-w').trim()
      };
    });

    ok('the gold wash is on the field', /gradient/.test(lit.wash), lit.wash);
    ok('the screenplay texture is there', /url\(/.test(lit.script), lit.script.slice(0, 40));
    ok('the corners fall away', /gradient/.test(lit.falloff), lit.falloff);
    ok('  ...and the falloff can never eat a click', lit.vigClicks === 'none',
       'it covers the whole viewport at z-index 2');
    ok('the clap stripe is attached to the sidebar', /gradient/.test(lit.clap),
       'written against .nav once, which matches nothing — the element is .sidebar');
    ok('  ...and is short, not a band across the top', parseFloat(lit.clapW) < 140,
       lit.clapW);
    ok('the active marker is lit gold', /rgb/.test(lit.marker || ''), lit.marker);
    ok('  ...and is a marker, not a whole row', parseFloat(lit.markerW) <= 4, lit.markerW);
    ok('Coming Soon sits back', parseFloat(lit.soon) <= 0.5, lit.soon);
    // The wash is offset by --nav-w so it starts where the sidebar ends. If
    // that token and the real sidebar ever disagree, the light either spills
    // over the nav or leaves a dark band beside it.
    const realNav = await page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().width);
    ok('the light starts exactly where the sidebar ends',
       view.width < 900 || Math.abs(parseFloat(lit.navW) - realNav) < 2,
       '--nav-w ' + lit.navW + ' vs measured ' + Math.round(realNav));

    // Icon accents: one element tinted, the outline left neutral.
    //
    // RESTING state, measured by lifting .active off every row first and
    // putting it back after. The back-link assertions above navigate to
    // Productions, which makes Productions ACTIVE — and an active item's
    // accent is deliberately currentColor, so measuring it there reads the
    // active gold and says nothing about how the icon rests. The first run
    // asserted a resting colour against an active element and failed on
    // correct CSS.
    //
    // Done in the page rather than by clicking Home, because on a phone the
    // sidebar is behind the hamburger and the click times out off-viewport.
    const acc = await page.evaluate(() => {
      const wasActive = [...document.querySelectorAll('.nav-item.active')];
      wasActive.forEach(el => el.classList.remove('active'));
      const pick = m => {
        const a = document.querySelector('.nav-item[data-mod="' + m + '"]');
        if (!a) return null;
        const el = a.querySelector('svg .ac');
        return { accent: el ? getComputedStyle(el).stroke : null,
                 outline: getComputedStyle(a.querySelector('svg')).stroke };
      };
      const out = { productions: pick('productions'), scheduling: pick('scheduling'),
                    callsheets: pick('callsheets') };
      wasActive.forEach(el => el.classList.add('active'));
      return out;
    });
    ok('Productions carries a gold accent',
       /212, *166, *74|rgb\(212/.test(acc.productions.accent || ''), JSON.stringify(acc.productions));
    ok('  ...on a neutral outline, so gold still means "you are here"',
       acc.productions.outline !== acc.productions.accent,
       JSON.stringify(acc.productions));
    ok('Scheduling carries the steel accent',
       /126, *147, *171|rgb\(126/.test(acc.scheduling.accent || ''), JSON.stringify(acc.scheduling));
    // Call Sheets has no .ac element at all, which is why accent comes back
    // null. That is the decision, not an oversight: cream IS the resting
    // icon colour, so a "cream accent" would have changed nothing on screen.
    // The portrait-page silhouette is what separates it.
    ok('Call Sheets carries no accent element at all',
       acc.callsheets === null || acc.callsheets.accent === null,
       JSON.stringify(acc.callsheets));

    // ── Scheduling and Call Sheets are steps, not destinations ──
    //
    // Both point at #home, because both are built INSIDE the Workspace. The
    // highlight moved and the page did not, so clicking Scheduling showed the
    // same upload box and left the filmmaker unable to tell whether the
    // feature was broken or simply somewhere they had not found.
    //
    // Clicked through the DOM rather than with a real click: on a phone the
    // sidebar is a drawer behind the hamburger and a viewport click times out.
    const clickNav = label => page.evaluate(l => {
      const a = [...document.querySelectorAll('.nav-item')]
        .find(x => x.textContent.trim().toLowerCase().startsWith(l));
      if (a) a.click();
      const n = document.getElementById('wsNavNote');
      return { active: (document.querySelector('.nav-item.active') || {}).textContent?.trim(),
               note: n && n.style.display !== 'none' ? n.textContent : null };
    }, label);

    const sch = await clickNav('scheduling');
    ok('Scheduling lights Scheduling, not Home', /scheduling/i.test(sch.active || ''), sch.active);
    ok('  ...and says what has to happen first', !!sch.note && /breakdown/i.test(sch.note),
       JSON.stringify(sch.note));

    const cs = await clickNav('call sheets');
    ok('Call Sheets names the step before it', !!cs.note && /schedule/i.test(cs.note),
       JSON.stringify(cs.note));
    ok('  ...which is a different answer from Scheduling\'s', cs.note !== sch.note);

    const home = await clickNav('home');
    ok('the note clears when you go elsewhere', home.note === null, JSON.stringify(home.note));

    // When the section DOES exist, it should take you there rather than
    // explain itself. Filled directly: generating a real schedule needs a
    // credit and a model.
    const reached = await page.evaluate(() => {
      const r = document.getElementById('wsResults');
      r.style.display = 'block';
      r.innerHTML = '<div style="height:1400px"></div>'
                  + '<div id="wsScheduleOut">A schedule</div>';
      const a = [...document.querySelectorAll('.nav-item')]
        .find(x => x.textContent.trim().toLowerCase().startsWith('scheduling'));
      a.click();
      const n = document.getElementById('wsNavNote');
      return { note: n && n.style.display !== 'none' ? n.textContent : null,
               hasDest: !!document.getElementById('wsScheduleOut') };
    });
    ok('with a schedule on the page it goes there instead of explaining',
       reached.hasDest && reached.note === null, JSON.stringify(reached));

    // Indented, so the sidebar reads as one destination with stages under it.
    const indent = await page.evaluate(() => {
      const pad = l => {
        const a = [...document.querySelectorAll('.nav-item')]
          .find(x => x.textContent.trim().toLowerCase().startsWith(l));
        return a ? parseFloat(getComputedStyle(a).paddingLeft) : null;
      };
      return { home: pad('home'), sch: pad('scheduling'), cs: pad('call sheets') };
    });
    ok('the steps sit in from the destinations',
       indent.sch > indent.home && indent.cs > indent.home, JSON.stringify(indent));

    // ── The three that used to be dead ──
    //
    // Roadmap, Settings and Help pointed at views that were never built.
    // The handler bails before preventDefault() when the view is missing,
    // so clicking them did nothing at all — not even the highlight moved.
    // The markup probe guards the wiring; this guards the behaviour, which
    // is the half that renders perfectly and does nothing.
    for (const [label, want] of [['Help','help'], ['Roadmap','roadmap'], ['Settings','settings']]) {
      const got = await page.evaluate(l => {
        const a = [...document.querySelectorAll('.nav-item')]
          .find(x => x.textContent.trim().replace(/\s+/g,' ') === l);
        a.click();
        const v = [...document.querySelectorAll('[data-view]')]
          .find(x => x.classList.contains('active'));
        return { view: v && v.dataset.view,
                 cards: v ? v.querySelectorAll('.sv-card').length : 0,
                 text: v ? v.innerText.replace(/\s+/g,' ').trim().length : 0 };
      }, label);
      ok(label + ' actually goes to its own view', got.view === want,
         'landed on ' + got.view);
      ok('  ...with something on it', got.cards >= 3 && got.text > 200,
         JSON.stringify(got));
    }

    // Settings reads the stored account. Signed out it must say so rather
    // than showing an empty panel or a stale name.
    const acct = await page.evaluate(() => {
      const e = document.getElementById('setAccount');
      return e ? e.innerText.replace(/\s+/g,' ').trim() : null;
    });
    ok('Settings says plainly when nobody is signed in',
       /not signed in/i.test(acct || ''), JSON.stringify(acct));

    await page.close();
  }

  await b.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
