// ── The rating card, driven in a browser ──
//
// Slate had no idea when it read a script badly. What this guards is not
// the stars — it is the consent box beside them, because a consent control
// that is wrong is worse than no consent at all: it produces a record that
// LOOKS like permission.
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const p = require('path');
const ROOT = p.join(__dirname, '..');
const T = { '.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml' };

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail ? '\n         ' + detail : '')); }
}

(async () => {
  const srv = http.createServer((rq, rs) => {
    const rel = decodeURIComponent(rq.url.split('?')[0]).replace(/^\/+/, '');
    const f = p.join(ROOT, rel || 'index.html');
    const o = f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile();
    rs.writeHead(o ? 200 : 404, { 'Content-Type': T[p.extname(f)] || 'text/plain' });
    rs.end(o ? fs.readFileSync(f) : 'x');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const O = 'http://127.0.0.1:' + srv.address().port;
  const b = await chromium.launch();

  async function card(stars, opts) {
    opts = opts || {};
    const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
    await page.goto(O + '/app.html');
    await page.waitForTimeout(400);
    const out = await page.evaluate(async (a) => {
      localStorage.setItem('scriptiq_user', JSON.stringify({
        full_name: 'Ayomide Oladipupo', film_role: 'Script Supervisor' }));
      localStorage.removeItem('slate_rated:prod-A');
      // Capture what would be posted instead of posting it.
      const posted = [];
      // Both are stubbed so the probe can tell which one was used. A bare
      // fetch carries no access token, slateAuthenticate refuses it, and
      // every rating would vanish with nothing on screen to say so — which
      // is exactly how this was first written.
      let viaSlateFetch = 0;
      window.fetch = function (url, init) {
        posted.push({ url: String(url), via: 'fetch',
                      body: JSON.parse((init && init.body) || '{}') });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      };
      const realSlateFetch = window.slateFetch;
      window.slateFetch = function (url, init) {
        viaSlateFetch++;
        posted.push({ url: String(url), via: 'slateFetch',
                      body: JSON.parse((init && init.body) || '{}') });
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      };
      window.__viaSlateFetch = () => viaSlateFetch;
      document.getElementById('wsResults').style.display = 'block';
      window.slateRenderRating('prod-A');

      const box = document.getElementById('wsRating');
      const visible = box && box.style.display !== 'none';
      // Document order, not pixels: wsResults is empty in this harness, so
      // comparing positions would prove nothing.
      const results = document.getElementById('wsResults');
      const belowResults = !!(results && box
        && (results.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING));
      const star = box && box.querySelector('.rate-star[data-n="' + a.stars + '"]');
      if (star) star.click();

      const consentBox = document.getElementById('rateConsent');
      const creditWrap = document.getElementById('rateCreditWrap');
      const beforeTick = {
        exists: !!consentBox,
        checkedByDefault: !!(consentBox && consentBox.checked),
        creditHidden: !!(creditWrap && creditWrap.style.display === 'none'),
        label: box ? (box.innerText || '') : ''
      };
      if (a.tick && consentBox) { consentBox.checked = true; consentBox.dispatchEvent(new Event('change')); }
      const creditShown = creditWrap && creditWrap.style.display !== 'none';
      const creditValue = (document.getElementById('rateCredit') || {}).value;
      if (a.credit) document.getElementById('rateCredit').value = a.credit;
      if (a.scene) document.getElementById('rateScene').value = a.scene;

      const send = document.getElementById('rateSend');
      if (send) send.click();

      return { visible, belowResults, beforeTick, creditShown, creditValue,
               posted, viaSlateFetch, after: box ? box.innerText : '',
               remembered: localStorage.getItem('slate_rated:prod-A') };
    }, { stars, tick: opts.tick, credit: opts.credit, scene: opts.scene });
    await page.close();
    return out;
  }

  console.log('\nFive stars, consent given');
  {
    const r = await card(5, { tick: true, credit: 'Ayomide Oladipupo, Assistant Director' });
    ok('the card appears when a run completes', r.visible);
    ok('  ...below the documents, not above them', r.belowResults,
       '"how did Slate read your script?" is a question somebody can only '
       + 'answer after they have read the breakdown');
    ok('the consent box exists', r.beforeTick.exists);
    ok('  ...and is NOT ticked by default', !r.beforeTick.checkedByDefault,
       'a pre-ticked consent box is not consent, and for anyone in the EU '
       + 'or UK it is void');
    ok('  ...and names what would be published',
       /publish this on missolowo\.com/i.test(r.beforeTick.label)
       && /with my name/i.test(r.beforeTick.label),
       '"can we quote you?" is not informed consent');
    ok('the credit line is hidden until they agree', r.beforeTick.creditHidden);
    ok('  ...then shown, prefilled from the account', r.creditShown
       && /Ayomide Oladipupo, Script Supervisor/.test(r.creditValue || ''), r.creditValue);

    const body = r.posted[0] && r.posted[0].body;
    ok('a rating is posted', !!body && body.rating === 5, JSON.stringify(body && body.rating));
    ok('  ...with consent recorded as a real true', body && body.quote_consent === true);
    ok('  ...carrying the EDITED credit, not the prefill',
       body && body.quote_credit === 'Ayomide Oladipupo, Assistant Director',
       body && body.quote_credit);
    ok('  ...and the production it is about',
       body && body.context && body.context.production_id === 'prod-A');
    ok('it is not asked again for this production', r.remembered === '5');
    ok('it is sent through the authenticated fetch, not a bare one',
       r.viaSlateFetch === 1 && r.posted[0] && r.posted[0].via === 'slateFetch',
       'a bare fetch carries no token, slateAuthenticate refuses it, and the '
       + 'rating disappears with nothing on screen to say so');
  }

  console.log('\nFive stars, consent declined');
  {
    const r = await card(5, { tick: false });
    const body = r.posted[0] && r.posted[0].body;
    ok('the rating still goes', body && body.rating === 5);
    ok('  ...consent recorded as false, not missing',
       body && body.quote_consent === false,
       'null means never asked; false means asked and declined, and the two '
       + 'must stay tellable apart');
    ok('  ...and NO credit line is kept',
       body && (body.quote_credit === null || body.quote_credit === undefined),
       'a credit stored against a refusal is a quote waiting to be '
       + 'published by accident');
  }

  console.log('\nTwo stars — a different question, and no ask to quote');
  {
    const r = await card(2, { scene: '12, 48' });
    ok('there is no consent box at all', !r.beforeTick.exists,
       'asking to quote somebody who has just told you their script came '
       + 'out wrong is tone-deaf, and fills a page with lukewarm quotes');
    ok('it asks which scene', /which scene did slate get wrong/i.test(r.beforeTick.label),
       '"what went wrong?" returns prose nobody can act on');
    const body = r.posted[0] && r.posted[0].body;
    ok('the scene number is carried', body && /12, 48/.test(body.feedback_text || ''),
       body && body.feedback_text);
    ok('  ...and consent is false, never true', body && body.quote_consent === false);
    ok('the thank-you does not pretend it was good',
       !/thank you — that helps/i.test(r.after) && /scene number/i.test(r.after), r.after);
  }

  console.log('\nAsked once, and once only');
  {
    const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route('**', r => r.request().url().startsWith(O) ? r.continue() : r.abort());
    await page.goto(O + '/app.html'); await page.waitForTimeout(400);
    const again = await page.evaluate(() => {
      localStorage.setItem('slate_rated:prod-A', '5');
      const box = document.getElementById('wsRating');
      box.style.display = 'none'; box.innerHTML = '';
      window.slateRenderRating('prod-A');
      const shownAgain = box.style.display !== 'none';
      box.style.display = 'none'; box.innerHTML = '';
      window.slateRenderRating(null);
      return { shownAgain, shownWithoutProduction: box.style.display !== 'none' };
    });
    ok('a production already answered for is not asked again', !again.shownAgain,
       'asking the same person the same question twice is worse than never '
       + 'hearing the answer');
    ok('nothing is asked without a production to attach it to',
       !again.shownWithoutProduction);
    await page.close();
  }

  await b.close(); srv.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed\n');
  process.exit(fail ? 1 : 0);
})();
