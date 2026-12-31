#!/usr/bin/env node
'use strict';
/* ==========================================================================
   smoke-test.js — drives the REAL app in a real browser.

   ROADMAP.md names "no UI smoke test" as this repo's standing CI gap: every
   other gate reasons about source text or runs a module in a vm sandbox, so
   nothing has ever actually opened a page and clicked something. That gap is
   why the two changes this file covers were worth verifying rather than
   assuming — CI initiative 1 moved timer state out of the DOM, and initiative
   5 made recipe detail load asynchronously, and neither is visible to a
   static check.

   **Wired into CI as of 2026-08-02** (this comment used to say the opposite
   — pages.yml's `verify` job now installs Playwright + Chromium ad hoc for
   this one step and cleans up afterward, so the repo's real, committed
   footprint stays npm-free; see that workflow's own comment on the step).
   Still worth running locally before pushing anything that touches load
   order, Cooking Mode, the timers, or a write path — CI catches a
   regression either way, but locally is faster to iterate on.

   Usage:
     python3 -m http.server 8765 &
     node tools/smoke-test.js [base-url]     # default http://localhost:8765
   ========================================================================== */
const { chromium } = require('playwright');
// The base URL is optional (issue #170): .github/workflows/live-qa.yml passes
// the live site's address so the same scenarios run against what cooks load.
const B = (process.argv[2] || 'http://localhost:8765').replace(/\/+$/, '');
let fails = 0;
const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  // Only real JS exceptions count. Network failures here are the sandbox's
  // egress proxy refusing the optional Supabase/CDN calls, not app bugs.
  page.on('console', m => {
    const t = m.text();
    if (m.type() === 'error' && !/net::|Failed to load resource/.test(t)) errors.push('console: ' + t);
  });

  // ── shell ──────────────────────────────────────────────────────────
  await page.goto(B + '/index.html', { waitUntil: 'networkidle' });
  ok('shell: no JS errors', errors.length === 0 || (console.log(errors), false));
  ok('shell: Home rendered', (await page.locator('#screen-home').innerHTML()).length > 500);
  ok('shell: index built RECIPES', await page.evaluate(() => window.RECIPES.length) === 318);
  ok('shell: detail shards all loaded', await page.evaluate(() => window.MCData.allReady()) === true);
  ok('shell: ingredients hydrated in place',
    await page.evaluate(() => !!window.RECIPES[0].ingredients_by_serving));
  const boot = await page.evaluate(() => window.__mcBoot.data);
  console.log('     __mcBoot.data (index parse) = ' + boot.toFixed(1) + ' ms');

  // Browse: search by an INGREDIENT, which only works once shards landed.
  // A same-document hash change does not re-run init(), so force a real load.
  await page.goto(B + '/index.html#recipes', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  const box = page.locator('#screen-recipes .search-box');
  await box.fill('broccoli');
  await page.waitForTimeout(300);
  const hits = await page.locator('#screen-recipes .rc').count();
  ok('shell: ingredient search returns hits (' + hits + ')', hits > 0);

  // ── Web Share Target (manifest.json share_target → handleSharedRecipe) ──
  // manifest.json registers index.html as a share target with these three
  // GET params. A share carrying a link opens the link importer with it
  // filled in (issue #174) — one tap from an imported recipe — with a way
  // back to the hand-typed form the share used to open. A share with no link
  // still opens that form prefilled.
  errors.length = 0;
  await page.goto(B + '/index.html?shared_title=' + encodeURIComponent('Grandma\'s Chili') +
    '&shared_text=' + encodeURIComponent('so good') +
    '&shared_url=' + encodeURIComponent('https://example.com/chili'),
    { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  ok('share target: no JS errors', errors.length === 0 || (console.log(errors), false));
  ok('share target: a shared link opens the link importer', await page.locator('.import-dialog').count() === 1);
  ok('share target: the shared link is filled in',
    await page.locator('.import-dialog .rf-input').inputValue().catch(() => '') === 'https://example.com/chili');
  ok('share target: the shared_* params are stripped from the URL after opening',
    !/shared_title=/.test(page.url()));
  await page.locator('.import-dialog .rf-secondary').click();
  await page.waitForTimeout(300);
  ok('share target: "Type it in instead" opens the Add Recipe form', await page.locator('.recipe-form').count() === 1);
  const sharedTitleVal = await page.locator('.recipe-form .rf-body input').first().inputValue().catch(() => '');
  ok('share target: title prefilled from shared_title', sharedTitleVal === "Grandma's Chili");
  const sharedDescVal = await page.locator('.recipe-form .rf-body textarea').first().inputValue().catch(() => '');
  ok('share target: description carries the shared text and URL',
    sharedDescVal.indexOf('so good') >= 0 && sharedDescVal.indexOf('https://example.com/chili') >= 0);

  // Android's Chrome leaves `url` empty and puts the link in `text`.
  errors.length = 0;
  await page.goto(B + '/index.html?shared_title=' + encodeURIComponent('Smash Burgers') +
    '&shared_text=' + encodeURIComponent('Try these https://example.com/burgers?x=1.'),
    { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  ok('share target (Android shape): link found in text opens the importer with it filled in',
    await page.locator('.import-dialog .rf-input').inputValue().catch(() => '') === 'https://example.com/burgers?x=1');

  // A share with no link at all keeps the old path.
  errors.length = 0;
  await page.goto(B + '/index.html?shared_title=' + encodeURIComponent('Nana\'s Pie') +
    '&shared_text=' + encodeURIComponent('from the recipe card'),
    { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  ok('share target (no link): opens the Add Recipe form, not the importer',
    await page.locator('.recipe-form').count() === 1 && await page.locator('.import-dialog').count() === 0);

  // ── Recipe capture: "Paste a link" (#146 mc-import.js + #147 the edge
  // function + the chooser/dialog wiring that connects them) ─────────────
  // Real network calls to Supabase are blocked by this environment's own
  // egress policy (the same limitation #147's PR description documents), so
  // only the network boundary — MC_SB.currentUser()/MC_SB.callFunction() —
  // is stubbed here. Everything else runs for real: the chooser, the
  // dialog, mc-import.js's actual parser against a real JSON-LD fixture,
  // and MCRecipeForm's prefill handling.
  errors.length = 0;
  // goto() alone can land on a URL identical to the one the share-target
  // scenario just replaceState'd to, which Chromium treats as a same-
  // document navigation (no reload) — the exact hazard the ingredient-
  // search section above already works around; force a real reload the
  // same way so the previous scenario's .recipe-form doesn't linger.
  await page.goto(B + '/index.html#home', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(300);

  await page.locator('.home-mod', { hasText: 'Add Recipe' }).click();
  await page.waitForTimeout(200);
  ok('import: chooser opens with both entry points',
    await page.locator('.rf-chooser .home-mod', { hasText: 'Type it in' }).count() === 1 &&
    await page.locator('.rf-chooser .home-mod', { hasText: 'Paste a link' }).count() === 1);

  await page.locator('.rf-chooser .home-mod', { hasText: 'Paste a link' }).click();
  await page.waitForTimeout(200);
  ok('import: paste-a-link dialog opens', await page.locator('.import-dialog').count() === 1);

  // Offline is caught client-side before any network attempt.
  await page.evaluate(() => { window.MCNet.isOffline = () => true; });
  await page.locator('.import-dialog input[type="url"]').fill('https://example.com/recipe');
  await page.locator('.import-dialog .rf-save').click();
  await page.waitForTimeout(150);
  ok('import: offline is blocked before any network attempt',
    /offline/i.test(await page.locator('.import-dialog .rf-error').innerText()));
  await page.evaluate(() => { window.MCNet.isOffline = () => false; });

  // A signed-out cook gets a clear, actionable prompt, not a raw failure.
  await page.evaluate(() => { window.MC_SB.currentUser = () => Promise.resolve(null); });
  await page.locator('.import-dialog .rf-save').click();
  await page.waitForTimeout(150);
  ok('import: signed-out shows a sign-in prompt, not a raw error',
    /sign in/i.test(await page.locator('.import-dialog .rf-error').innerText()));

  // The real success path: stub only currentUser()/callFunction(), run the
  // real parser on real (fixture) JSON-LD, land on the real Add Recipe form.
  const fixtureHtml = '<html><head><script type="application/ld+json">' +
    JSON.stringify({ '@context': 'https://schema.org', '@type': 'Recipe',
      name: 'Smoke-Test Skillet Hash', recipeYield: ['4'],
      recipeIngredient: ['2 cups diced potato', '1 lb ground beef'],
      recipeInstructions: [{ '@type': 'HowToStep', text: 'Brown the beef.' }] }) +
    '</' + 'script></head><body></body></html>';
  await page.evaluate((html) => {
    window.MC_SB.currentUser = () => Promise.resolve({ id: 'smoke-test-user' });
    window.MC_SB.callFunction = () => Promise.resolve({ ok: true, html: html, finalUrl: 'https://example.com/hash' });
  }, fixtureHtml);
  await page.locator('.import-dialog .rf-save').click();
  await page.waitForTimeout(300);
  ok('import: a successful fetch closes the dialog and opens Add Recipe prefilled',
    await page.locator('.import-dialog').count() === 0 && await page.locator('.recipe-form').count() === 1);
  const importedTitle = await page.locator('.recipe-form .rf-body input').first().inputValue().catch(() => '');
  ok('import: title comes from the real mc-import.js parse of the fixture', importedTitle === 'Smoke-Test Skillet Hash');
  const importedIngItem = await page.locator('.recipe-form .rf-ing-item').first().inputValue().catch(() => '');
  ok('import: first ingredient parsed into the item field correctly', importedIngItem === 'diced potato');
  const viaNote = await page.locator('.recipe-form .rf-via-hint').innerText().catch(() => '');
  ok('import: "Imported from" attribution note shown', /example\.com/.test(viaNote));
  ok('import: no JS errors across the whole capture flow', errors.length === 0 || (console.log(errors), false));
  await page.locator('.recipe-form .rf-cancel').click();

  // ── Fiber / Net Carbs (re-audit critical gap #05) ──────────────────────
  // Nothing in the real 318-recipe corpus authors fiber_g (this app has no
  // curated data for it), so the only way to exercise the whole chain for
  // real is to hand-type a recipe that supplies it, exactly as a cook would
  // via the optional Nutrition section's new Fiber field, then follow that
  // number through every place gap #05 wired it: the recipe page's own
  // macro card, the "Log to tracker" sheet on that same page, and the
  // tracker's per-item Nutrition Facts sheet for the entry logging creates.
  errors.length = 0;
  await page.waitForTimeout(200);
  await page.locator('.home-mod', { hasText: 'Add Recipe' }).click();
  await page.waitForTimeout(200);
  await page.locator('.rf-chooser .home-mod', { hasText: 'Type it in' }).click();
  await page.waitForTimeout(200);
  ok('fiber: hand-type form opened', await page.locator('.recipe-form').count() === 1);

  const fiberTitle = 'Smoke-Test Fiber Bowl ' + Date.now();
  await page.locator('.recipe-form .rf-body input').first().fill(fiberTitle);
  await page.selectOption('.recipe-form .rf-select', { index: 1 });
  await page.locator('.recipe-form .rf-ing-item').first().fill('Black beans');
  await page.locator('.recipe-form .rf-step textarea').first().fill('Combine everything in a bowl.');
  const macroInputs = page.locator('.recipe-form .rf-macro-row .rf-input');
  await macroInputs.nth(0).fill('400');   // Calories
  await macroInputs.nth(1).fill('20');    // Protein
  await macroInputs.nth(2).fill('10');    // Fat
  await macroInputs.nth(3).fill('50');    // Carbs
  await macroInputs.nth(4).fill('15');    // Fiber
  await page.locator('.recipe-form .rf-save').click();
  await page.waitForTimeout(300);
  ok('fiber: form closed after save', await page.locator('.recipe-form').count() === 0);
  ok('fiber: no JS errors saving the hand-typed recipe', errors.length === 0 || (console.log(errors), false));

  const fiberRecipeId = await page.evaluate((title) => {
    var r = (window.RECIPES || []).find(function (x) { return x.title === title; });
    return r ? r.recipe_id : null;
  }, fiberTitle);
  ok('fiber: the new recipe is findable in window.RECIPES', !!fiberRecipeId);

  errors.length = 0;
  await page.goto(B + '/recipe.html?id=' + fiberRecipeId, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  ok('fiber: no JS errors on the new recipe\'s detail page', errors.length === 0 || (console.log(errors), false));
  // allInnerTexts() reflects .macro-key's own text-transform:uppercase CSS
  // (unlike textContent, which would give back the raw "Fiber"/"Net Carbs"
  // the DOM actually holds) — compare against the rendered case.
  const macroKeys = await page.locator('.macro-grid .macro-key').allInnerTexts();
  ok('fiber: macro card includes a Fiber cell', macroKeys.includes('FIBER'));
  ok('fiber: macro card includes a Net Carbs cell', macroKeys.includes('NET CARBS'));
  const macroNums = await page.locator('.macro-grid .macro-num').allInnerTexts();
  ok('fiber: macro card shows the authored fiber_g', macroNums[4] === '15');
  ok('fiber: macro card computes net carbs (50 carbs - 15 fiber)', macroNums[5] === '35');

  errors.length = 0;
  await page.locator('.ckr-fab').click();
  await page.waitForTimeout(200);
  ok('fiber: log-to-tracker sheet opened', await page.locator('.ckr-ov.open').count() === 1);
  const ckrChipLabels = await page.locator('.ckr-chip-l').allInnerTexts();
  ok('fiber: log-to-tracker sheet includes FIBER and NET CARBS chips',
    ckrChipLabels.includes('FIBER') && ckrChipLabels.includes('NET CARBS'));
  const ckrChipVals = await page.locator('.ckr-chip-v').allInnerTexts();
  ok('fiber: log-to-tracker fiber chip value', ckrChipVals[4] === '15');
  ok('fiber: log-to-tracker net carbs chip value', ckrChipVals[5] === '35');
  await page.locator('#ckrAdd').click();
  await page.waitForTimeout(300);
  ok('fiber: no JS errors logging the recipe to the tracker', errors.length === 0 || (console.log(errors), false));

  errors.length = 0;
  await page.goto(B + '/index.html#tracker', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  const fcard = page.locator('.ckt-fcard', { hasText: fiberTitle });
  ok('fiber: the logged entry appears on today\'s tracker timeline', await fcard.count() === 1);
  await fcard.click();
  await page.waitForTimeout(200);
  const factsLabels = await page.locator('.ckt-nrow span').allInnerTexts();
  ok('fiber: Nutrition Facts sheet includes Fiber and Net Carbs rows',
    factsLabels.includes('Fiber') && factsLabels.includes('Net Carbs'));
  const factsVals = await page.locator('.ckt-nrow b').allInnerTexts();
  ok('fiber: Nutrition Facts sheet fiber value', factsVals[0] === '15 g');
  ok('fiber: Nutrition Facts sheet net carbs value', factsVals[1] === '35 g');
  ok('fiber: no JS errors viewing the logged entry\'s Nutrition Facts', errors.length === 0 || (console.log(errors), false));

  // ── recipe page ────────────────────────────────────────────────────
  errors.length = 0;
  // Pick a recipe whose FIRST step names a duration, so the timer-chip tests
  // below actually run — they cover the regression this work exists to fix.
  const id = await page.evaluate(() => {
    const RE = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/i;
    const hit = window.RECIPES.find(r => (r.instructions||[]).length &&
      RE.test(r.instructions[0].detail || ''));
    return (hit || window.RECIPES.find(r => (r.instructions||[]).length)).recipe_id;
  });
  await page.goto(B + '/recipe.html?id=' + id, { waitUntil: 'networkidle' });
  ok('recipe: no JS errors', errors.length === 0 || (console.log(errors), false));
  ok('recipe: header painted', (await page.locator('#header').innerHTML()).length > 200);
  ok('recipe: only ONE shard loaded (not the corpus)',
    await page.evaluate(() => window.MCData.allReady()) === false);
  ok('recipe: detail present for this recipe',
    await page.evaluate((i) => window.MCData.hasDetail(i), id) === true);
  await page.click('#tab-recipe');
  ok('recipe: steps rendered', await page.locator('.step-row, .steps .step').count() > 0);
  await page.click('#tab-grocery');
  ok('recipe: grocery rendered', (await page.locator('#pane-grocery').innerHTML()).length > 200);

  // ── audit VOC/VOA wave 7: a full quota must not fail silently here ───
  // cookbook-home.js's C-12 fix only wired MCFav.onWriteFail on the shell;
  // this page (and collection.html, below) toggle favorites too and had
  // shipped without it, so a full quota tapping a heart here used to do
  // nothing visible at all.
  errors.length = 0;
  await page.evaluate(() => {
    window.__origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'mc-cookbook:favorites') {
        Storage.prototype.setItem = window.__origSetItem;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return window.__origSetItem.call(this, k, v);
    };
  });
  await page.click('.r-fav');
  await page.waitForTimeout(200);
  const recipeQuotaToast = await page.locator('.mc-toast-msg').first().textContent().catch(() => null);
  ok('recipe: a full quota on a heart tap surfaces the storage-full toast',
    !!recipeQuotaToast && /storage is full/i.test(recipeQuotaToast));
  ok('recipe: no JS errors from the simulated quota failure', errors.length === 0 || (console.log(errors), false));

  // ── ▸ Cook in the header (issue #172) ────────────────────────────────
  // Cooking Mode used to be reachable only from the Method card on the third
  // sub-tab, below the ingredient list. The header button is on screen at
  // 390x844 and at 320x568, and one tap enters Cooking Mode.
  for (const vp of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    errors.length = 0;
    await page.setViewportSize(vp);
    await page.goto(B + '/recipe.html?id=' + id, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const cookBox = await page.locator('#header .r-cook').boundingBox().catch(() => null);
    ok('header cook (' + vp.width + '): Start cooking is above the fold on the default tab',
      !!cookBox && cookBox.y >= 0 && cookBox.y + cookBox.height <= vp.height && cookBox.x + cookBox.width <= vp.width);
    await page.locator('#header .r-cook').click();
    await page.waitForTimeout(300);
    ok('header cook (' + vp.width + '): one tap enters Cooking Mode', await page.locator('#cook').count() === 1);
    ok('header cook (' + vp.width + '): no JS errors', errors.length === 0 || (console.log(errors), false));
  }
  await page.setViewportSize({ width: 1280, height: 720 });   // Playwright's default, which the scenarios below were written against

  // ── ?cook=1 deep link ──────────────────────────────────────────────
  errors.length = 0;
  await page.goto(B + '/recipe.html?id=' + id + '&cook=1', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  ok('cook=1: no JS errors', errors.length === 0 || (console.log(errors), false));
  ok('cook=1: Cooking Mode opened', await page.locator('#cook').count() === 1);

  // ── gesture containment (B1) ─────────────────────────────────────────
  // A downward drag at the top of the page must never trigger the OS's
  // pull-to-refresh — on Android standalone that reloads the whole app out
  // from under a cook mid-recipe. overscroll-behavior is what stops it;
  // this asserts the computed style actually landed, on both the page body
  // and Cooking Mode's own scroll container.
  ok('gesture: body has overscroll-behavior-y: none',
    await page.evaluate(() => getComputedStyle(document.body).overscrollBehaviorY) === 'none');
  ok('gesture: Cooking Mode\'s scroll container contains its own overscroll',
    await page.evaluate(() => {
      var el = document.querySelector('.cook-body');
      return !!el && getComputedStyle(el).overscrollBehaviorY === 'contain';
    }));

  // ── timers ─────────────────────────────────────────────────────────
  const chip = page.locator('#cook .timer-chip').first();
  if (await chip.count()) {
    await chip.click();
    await page.waitForTimeout(200);
    ok('timer: rail shows a pill', await page.locator('.mc-rail .mc-pill').count() === 1);
    ok('timer: persisted to the store',
      await page.evaluate(() => JSON.parse(localStorage.getItem('mc-cookbook:timers')).timers.length) === 1);
    // THE regression: advance a step, which blanks the cook overlay.
    await page.click('#cook .cook-nav.primary');
    await page.waitForTimeout(200);
    ok('timer: SURVIVES a step advance (the original bug)',
      await page.locator('.mc-rail .mc-pill').count() === 1);
    // And a full navigation to a different page.
    await page.goto(B + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    ok('timer: survives a full navigation to the shell',
      await page.locator('.mc-rail .mc-pill').count() === 1);
    ok('timer: on the shell it is a chip inside the tab bar, between Cookbook and Tracker (CK4)',
      await page.evaluate(() => {
        var r = document.querySelector('#app-tab-bar > .mc-rail.in-tabbar');
        return !!r && r.previousElementSibling && r.previousElementSibling.id === 'tab-cookbook' &&
          r.nextElementSibling && r.nextElementSibling.id === 'tab-tracker';
      }));
    ok('timer: the chip takes no room above the tab bar',
      await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mc-rail-h').trim()) === '0px');
    await page.evaluate(() => MCTimers.start({ label: 'Second', seconds: 600 }));
    await page.waitForTimeout(300);
    ok('timer: two timers show one chip (the soonest) and +1',
      await page.locator('#app-tab-bar .mc-pill').count() === 1 &&
      (await page.locator('#app-tab-bar .mc-pill-more').innerText()).trim() === '+1');
    await page.evaluate(() => { var t = MCTimers.list().find(x => x.label === 'Second'); if (t) MCTimers.cancel(t.id); });
  } else {
    console.log('SKIP timer chip tests — no duration in this recipe\'s steps');
  }

  // ── …and while a recipe is half typed (#217) ───────────────────────────
  errors.length = 0;
  await page.goto(B + '/index.html', { waitUntil: 'networkidle' });
  if (await page.evaluate(() => !!navigator.serviceWorker.controller)) {
    await page.evaluate(() => MCRecipeForm.open());
    const field = page.locator('.picker input[type=text]:visible, .picker input:not([type]):visible').first();
    await field.fill('Half a recipe');
    let left = false;
    const nav = () => { left = true; };
    page.on('framenavigated', nav);
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
    await page.waitForTimeout(1500);
    ok('sw-reload: an update does not reload over a half-typed recipe',
      left === false && (await field.inputValue()) === 'Half a recipe');
    page.off('framenavigated', nav);
    await Promise.all([page.waitForNavigation({ timeout: 6000 }).then(() => { left = true; }).catch(() => {}),
      (page.once('dialog', (d) => d.accept()), page.locator('.rf-cancel').click())]);
    await page.waitForLoadState('networkidle');
    ok('sw-reload: and applies once the form is closed', left === true);
  } else {
    console.log('SKIP sw-reload form test — SW not controlling');
  }

  // ── Cooking Mode voice control ────────────────────────────────────────
  // Headless Chromium has no speech engine, so both halves are stand-ins: the
  // real recognition handler gets a transcript, and what it says is recorded.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => {
      window.__said = [];
      window.SpeechRecognition = window.webkitSpeechRecognition = class { constructor() { window.__sr = this; } start() {} stop() {} };
      Object.defineProperty(window, 'speechSynthesis', { value: { speak: (u) => window.__said.push(u.text), cancel() {} } });
    });
    const v = await ctx.newPage();
    await v.goto(B + '/recipe.html?id=' + id + '&cook=1', { waitUntil: 'networkidle' });
    await v.locator('#cookVoiceBtn').click();
    const say = (text) => v.evaluate((t) => {
      window.__said.length = 0;
      window.__sr.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: t } }] });
      return window.__said.join(' ');
    }, text);
    await say('set a timer for 90 minutes');
    const left = await say('how much time is left');
    ok('voice: 90 minutes left is said in hours and minutes (' + left + ')', /^1 hour (30|29) minutes( \d+ seconds?)? left on 90 minutes$/.test(left));
    await say('done cooking');
    ok('voice: "done cooking" closes Cooking Mode', await v.locator('#cook').count() === 0);
    await ctx.close();
  }

  // ── SW update reload deferred while Cooking Mode is active (A3) ────────
  // A deploy landing mid-cook used to reload the page out from under the
  // cook — wake lock released, voice control stopped, dropped back on
  // Overview. Rather than installing a second SW version (real, but the
  // slowest and flakiest way to prove this), this dispatches the exact
  // event cookbook-sw.js's own controllerchange listener reacts to on the
  // REAL, already-active navigator.serviceWorker — indistinguishable to
  // that listener from a genuine update taking control. Needs the SW to
  // already be controlling this client (clients.claim() on activate, from
  // the earlier navigations in this file) so the "update" branch runs
  // rather than the "first install" branch — skips gracefully if the SW
  // hasn't taken control in time rather than flaking CI on real-world SW
  // registration timing.
  // Observed via a REAL navigation event rather than mocking
  // window.location.reload — that property is non-configurable in
  // Chromium, so a page.evaluate() assignment to it silently no-ops
  // (caught for real while writing this test: it made the "deferred"
  // assertion pass for the wrong reason, then let a genuine reload tear
  // down the execution context on the very next assertion).
  errors.length = 0;
  await page.goto(B + '/recipe.html?id=' + id + '&cook=1', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const swControlling = await page.evaluate(() => !!navigator.serviceWorker.controller);
  if (swControlling && await page.locator('#cook').count() === 1) {
    let navigatedWhileCooking = false;
    page.once('framenavigated', () => { navigatedWhileCooking = true; });
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
    await page.waitForTimeout(400);
    ok('sw-reload: an update while Cooking Mode is active does not reload immediately',
      !navigatedWhileCooking);

    const exitNav = page.waitForEvent('framenavigated', { timeout: 3000 }).catch(() => null);
    await page.click('.cook-exit');
    const navigatedOnExit = await exitNav;
    ok('sw-reload: exiting Cooking Mode applies the deferred reload', !!navigatedOnExit);
    if (navigatedOnExit) {
      await page.waitForLoadState('networkidle');
      // The URL is stripped of ?cook=1 BEFORE the deferred reload fires
      // (see exitCook()'s own comment on the ordering) — otherwise the
      // fresh load would see ?cook=1 again and immediately re-enter
      // Cooking Mode, undoing the exit the reload was supposed to honor.
      ok('sw-reload: the reload does not land back in Cooking Mode',
        await page.locator('#cook').count() === 0);
    }
    ok('sw-reload: no JS errors', errors.length === 0 || (console.log(errors), false));
  } else {
    console.log('SKIP sw-reload tests — service worker had not taken control of this client in time');
  }

  // ── Initiative 2: aisle grouping + provenance underdot on the grocery pane ─
  errors.length = 0;
  await page.goto(B + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  // Plan a meal that carries a density-derived ingredient (onion is in
  // mc-units.js's DENSITY table), then open the planner's Grocery pane.
  await page.evaluate(async () => {
    await window.MCData.ensureAll();
    var withOnion = window.RECIPES.find(function (r) {
      var by = r.ingredients_by_serving || {};
      var tier = by['serving_' + (r.native_serving || 2)] || by[Object.keys(by)[0]] || [];
      return tier.some(function (i) { return /onion/i.test(i.item || ''); });
    });
    if (!withOnion) return;
    var p = { meals: [{ uid: 'smoke1', id: withOnion.recipe_id,
      serving: withOnion.native_serving || 2, day: 'Mon', slot: 'Dinner',
      completed: false, completedAt: null }] };
    localStorage.setItem('mc-cookbook:mealplan', JSON.stringify(p));
  });
  await page.goto(B + '/index.html#planner', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  // Land on the Grocery sub-view of the planner if there's a view toggle.
  const groceryTab = page.locator('text=Grocery').first();
  if (await groceryTab.count()) { await groceryTab.click(); await page.waitForTimeout(300); }
  ok('grocery: no JS errors', errors.length === 0 || (console.log(errors), false));
  const aisleHeads = await page.locator('.grocery-cat-head').allTextContents();
  console.log('     aisle headers found: ' + JSON.stringify(aisleHeads));
  ok('grocery: at least one real aisle header rendered (not blank)',
    aisleHeads.length > 0 && aisleHeads.every(h => h.trim().length > 0));
  const derivedCount = await page.locator('.grocery-qty.has-derived').count();
  console.log('     rows with a density-derived quantity: ' + derivedCount);
  if (derivedCount > 0) {
    await page.locator('.grocery-qty.has-derived').first().click();
    await page.waitForTimeout(200);
    const toastText = await page.locator('.mc-toast-msg').first().textContent().catch(() => null);
    ok('grocery: tapping a derived quantity shows its provenance', !!toastText && /≈/.test(toastText));
    console.log('     provenance toast: ' + toastText);
  } else {
    console.log('SKIP provenance-tap test — no density-derived row landed in this plan');
  }

  // ── Re-audit critical gap #03: an inert 📏 says so instead of accepting
  // an amount that can never move the buy list ─────────────────────────
  // mc-grocery.js's buildGrocery() only produces a row's `need` when every
  // planned meal using this ingredient bucketed to the SAME unit family —
  // measured at 27.5% of merged rows across the real corpus, not a rare
  // edge case. Before this fix, cookbook-home.js's 📏 control looked
  // identical whether or not that held: a cook could record an amount for
  // a `need: null` row and MCPantry.compare() would simply never be called
  // with it — the item would sit on/off the buy list exactly as the binary
  // 🧂 toggle alone already decided, with no sign the recorded amount had
  // done nothing.
  //
  // Reproduced with two REAL recipes found by searching the live corpus at
  // test time (never hardcoded IDs — same "search for a matching recipe"
  // idiom as the onion scenario above, so this stays correct however
  // recipes-data.js changes), and self-verified against the real
  // buildGrocery() output before any DOM assertion runs, rather than
  // trusting this file's own copy of the bucketing rule to still match
  // mc-grocery.js's.
  errors.length = 0;
  await page.goto(B + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  const gap03Plan = await page.evaluate(async () => {
    await window.MCData.ensureAll();
    var R = window.RECIPES, U = window.MCUnits, G = window.MCGrocery;
    function bucketKey(mergeName, unit, num) {
      var res = U.resolveUnit(mergeName, unit, num);
      return res.kind === 'conv' ? 'cls:' + res.cls : res.kind === 'count' ? 'u:__count__' : 'u:' + res.unit;
    }
    // First merge-name whose first-seen bucket keys come from TWO DIFFERENT
    // recipes and differ from each other.
    var seen = {}, fragmented = null;
    for (var i = 0; i < R.length && !fragmented; i++) {
      var r = R[i];
      var by = r.ingredients_by_serving || {};
      var tier = by['serving_' + (r.native_serving || 2)] || by[Object.keys(by)[0]] || [];
      for (var j = 0; j < tier.length; j++) {
        var ing = tier[j], item = (ing.item || '').trim();
        if (!item) continue;
        var mergeName = G.groceryMergeName(item);
        var num = G.parseQty(ing.quantity);
        if (num == null) continue;
        var bk = bucketKey(mergeName, ing.unit, num);
        if (!seen[mergeName]) seen[mergeName] = {};
        if (!seen[mergeName][bk]) seen[mergeName][bk] = { recipeId: r.recipe_id, serving: r.native_serving || 2 };
        var keys = Object.keys(seen[mergeName]);
        if (keys.length >= 2) {
          var ids = keys.map(function (k) { return seen[mergeName][k].recipeId; });
          if (ids[0] !== ids[1]) { fragmented = { mergeName: mergeName, item: item, a: seen[mergeName][keys[0]], b: seen[mergeName][keys[1]] }; break; }
        }
      }
    }
    if (!fragmented) return null;
    // A second, ORDINARY ingredient (different merge-name, resolves to one
    // real bucket on its own) as a same-scenario regression check that a
    // working 📏 still opens the editor exactly as before this fix.
    var normal = null;
    for (var k = 0; k < R.length && !normal; k++) {
      var rk = R[k];
      if (rk.recipe_id === fragmented.a.recipeId || rk.recipe_id === fragmented.b.recipeId) continue;
      var byk = rk.ingredients_by_serving || {};
      var tierk = byk['serving_' + (rk.native_serving || 2)] || byk[Object.keys(byk)[0]] || [];
      for (var m = 0; m < tierk.length; m++) {
        var ik = tierk[m], itemk = (ik.item || '').trim();
        if (!itemk) continue;
        var mergeK = G.groceryMergeName(itemk);
        if (mergeK === fragmented.mergeName) continue;
        var numK = G.parseQty(ik.quantity);
        if (numK == null) continue;
        var resK = U.resolveUnit(mergeK, ik.unit, numK);
        if (resK.kind === 'count') continue; // bare count, no density — would also leave need:null
        normal = { item: itemk, recipeId: rk.recipe_id, serving: rk.native_serving || 2 };
        break;
      }
    }
    var meals = [
      { uid: 'gap03a', id: fragmented.a.recipeId, serving: fragmented.a.serving, day: 'Mon', slot: 'Dinner', completed: false, completedAt: null },
      { uid: 'gap03b', id: fragmented.b.recipeId, serving: fragmented.b.serving, day: 'Tue', slot: 'Dinner', completed: false, completedAt: null }
    ];
    if (normal) meals.push({ uid: 'gap03c', id: normal.recipeId, serving: normal.serving, day: 'Wed', slot: 'Dinner', completed: false, completedAt: null });
    localStorage.setItem('mc-cookbook:mealplan', JSON.stringify({ meals: meals }));
    function pantryKey(s) { return (s || '').trim().toLowerCase(); }
    var pantrySet = [pantryKey(fragmented.item)];
    if (normal) pantrySet.push(pantryKey(normal.item));
    localStorage.setItem('mc-cookbook:pantry', JSON.stringify(pantrySet));
    return { fragItem: fragmented.item, normalItem: normal ? normal.item : null };
  });

  if (gap03Plan) {
    await page.goto(B + '/index.html#planner', { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    // Self-verify against the REAL, freshly-configured buildGrocery() output
    // before trusting the plan actually reproduces what this test needs —
    // if the corpus shifts under this pair in a way that changes the
    // bucketing, skip rather than assert on a premise that's gone stale.
    const gap03Verify = await page.evaluate((items) => {
      var cats = window.MCGrocery.buildGrocery();
      var rows = [];
      cats.forEach(function (c) { rows = rows.concat(c.rows); });
      var frag = rows.find(function (row) { return row.item === items.fragItem; });
      var normal = items.normalItem ? rows.find(function (row) { return row.item === items.normalItem; }) : null;
      return {
        fragNeedIsNull: !!frag && frag.need == null,
        normalNeedIsSet: items.normalItem ? (!!normal && normal.need != null) : null
      };
    }, gap03Plan);
    console.log('     gap #03 test fixture: ' + JSON.stringify({ item: gap03Plan.fragItem, normalItem: gap03Plan.normalItem, verify: gap03Verify }));

    if (gap03Verify.fragNeedIsNull) {
      const gap03Tab = page.locator('text=Grocery').first();
      if (await gap03Tab.count()) { await gap03Tab.click(); await page.waitForTimeout(300); }
      const pantryHead = page.locator('.pantry-foot-head');
      if (await pantryHead.count()) { await pantryHead.click(); await page.waitForTimeout(300); }
      ok('gap #03: no JS errors', errors.length === 0 || (console.log(errors), false));

      const fragRow = page.locator('.pantry-foot-list .grocery-row', { hasText: gap03Plan.fragItem }).first();
      const fragBtn = fragRow.locator('.grocery-setqty');
      ok('gap #03: the fragmented item is rendered as a pantry row', await fragRow.count() === 1);
      ok('gap #03: its 📏 control is marked disabled (CSS only — see cookbook-home.js on why not aria-disabled)',
        await fragBtn.evaluate(el => el.classList.contains('disabled')).catch(() => false));
      ok('gap #03: it stays a real, enabled button (no aria-disabled, no disabled attribute) so a tap still reaches the explanation',
        (await fragBtn.getAttribute('aria-disabled')) == null && !(await fragBtn.isDisabled()));
      const fragLabel = await fragBtn.getAttribute('aria-label');
      ok('gap #03: the reason names the item', !!fragLabel && fragLabel.indexOf(gap03Plan.fragItem) >= 0);
      console.log('     disabled aria-label: ' + fragLabel);
      await fragBtn.click();
      await page.waitForTimeout(250);
      ok('gap #03: tapping the disabled control does NOT open the amount editor',
        await page.locator('.pantry-qty-overlay').count() === 0);
      const gap03Toast = await page.locator('.mc-toast-msg').first().textContent().catch(() => null);
      ok('gap #03: it explains why, as a toast, instead of silently doing nothing',
        !!gap03Toast && gap03Toast.indexOf(gap03Plan.fragItem) >= 0);
      console.log('     disabled toast: ' + gap03Toast);

      if (gap03Plan.normalItem && gap03Verify.normalNeedIsSet) {
        const normalRow = page.locator('.pantry-foot-list .grocery-row', { hasText: gap03Plan.normalItem }).first();
        const normalBtn = normalRow.locator('.grocery-setqty');
        if (await normalBtn.count()) {
          ok("gap #03: an ORDINARY item's 📏 is NOT disabled (no regression)",
            !(await normalBtn.evaluate(el => el.classList.contains('disabled'))));
          await normalBtn.click();
          await page.waitForTimeout(250);
          ok('gap #03: and it still opens the real amount editor',
            await page.locator('.pantry-qty-overlay').count() === 1);
        } else {
          console.log('SKIP gap #03 regression half — comparison item did not land as its own pantry row');
        }
      } else {
        console.log('SKIP gap #03 regression half — no comparable ordinary item found in this plan');
      }
    } else {
      console.log('SKIP gap #03 pantry-disclosure test — the found pair no longer reproduces need:null against the live buildGrocery()');
    }
  } else {
    console.log('SKIP gap #03 pantry-disclosure test — no fragmenting pair found in the current corpus');
  }

  // ── One-tap draft is dinners only (owner decision 2026-12-08) ──────────
  // Home's "Use this week" used the planner's "all" scope: 21 meals and a
  // ~160-row grocery list on a fresh phone. Fresh, isolated context so no
  // earlier scenario's plan suppresses the draft card.
  {
    const dctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const dp = await dctx.newPage();
    await dp.goto(B + '/index.html', { waitUntil: 'networkidle' });
    // Today to Sunday, or on a weekend all of next week (owner decision
    // 2026-12-25). Fixed dates are test-mc-rehearsal.js's job.
    const dow = (new Date().getDay() + 6) % 7, wantN = dow >= 5 ? 7 : 7 - dow;
    const use = dp.getByRole('button', { name: /^Use (this|for next) week$/ });
    if (!(await use.count())) {
      ok('one-tap draft: the "Use this week" card shows on a fresh phone', false);
    } else {
      await use.click();
      await dp.waitForTimeout(400);
      const meals = await dp.evaluate(() => (JSON.parse(localStorage.getItem('mc-cookbook:mealplan') || '{}').meals || []));
      ok('one-tap draft: fills ' + wantN + ' dinners, the days still ahead (got ' + meals.length + ')', meals.length === wantN);
      ok('one-tap draft: every drafted meal is a dinner', meals.length > 0 && meals.every(m => m.slot === 'Dinner'));
      ok('one-tap draft: one dinner per day', new Set(meals.map(m => m.day)).size === meals.length);
    }
    await dctx.close();
  }

  // ── Pillar G (owner decision 2026-12-08): training-fuel companion ───────
  // G1: a day the workout log shows a session, with no dinner planned, puts
  // ONE dinner in the Today card sized to the protein left today, says why,
  // and adds it to tonight in one tap. G2: "Your Kitchen" shows the cook's
  // own on-device numbers, including training days that also had a cook.
  // Fresh context, seeded the way the workout app writes the same origin.
  {
    const gctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const gp = await gctx.newPage();
    await gp.goto(B + '/index.html', { waitUntil: 'networkidle' });

    // Before any history: the Kitchen panel explains itself, no refuel pick.
    ok('kitchen: empty state on a fresh phone',
      /Nothing logged yet/.test(await gp.locator('.kitchen-card').innerText().catch(() => '')));
    // G5: the pick shows every day a dinner isn't planned — "Tonight" on a
    // rest day, "Refuel tonight" once the workout log shows a session.
    ok('tonight: a rest day with no dinner planned still gets one pick',
      (await gp.locator('.today-card .refuel').count()) === 1);
    ok('tonight: on a rest day it reads "Tonight", not "Refuel tonight"',
      (await gp.locator('.refuel-eyebrow').innerText().catch(() => '')).trim().toUpperCase() === 'TONIGHT');

    await gp.evaluate(() => {
      const d = new Date(), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      localStorage.setItem('mc-cookbook:tourSeen', '1');
      localStorage.setItem('mc_activity', JSON.stringify({ days: { [k]: true }, last: null }));
      localStorage.setItem('mc_workout_log_v1', JSON.stringify([{ id: 'w1', workoutName: 'Push Day', date: d.toISOString() }]));
      const days = {}; days[k] = { entries: [{ name: 'Oats', qty: 1, per: { kcal: 600, p: 90, f: 10, c: 80 } }] };
      localStorage.setItem('mc_macros_v1', JSON.stringify({ goals: { kcal: 2600, p: 140, f: 80, c: 260 }, days: days }));
    });
    await gp.reload({ waitUntil: 'networkidle' });

    const refuel = gp.locator('.today-card .refuel');
    ok('refuel: once the workout log shows a session it reads "Refuel tonight"',
      (await refuel.locator('.refuel-eyebrow').innerText().catch(() => '')).trim().toUpperCase() === 'REFUEL TONIGHT');
    ok('refuel: the Today card offers one dinner on a training day', (await refuel.count()) === 1);
    const reason = await refuel.locator('.refuel-reason').innerText().catch(() => '');
    ok('refuel: the reason is the protein left today (140 goal - 90 logged = 50 g), got "' + reason + '"',
      /^50 g protein left today · this has \d+ g$/.test(reason));
    const picked = (await refuel.count()) ? await refuel.getAttribute('data-recipe') : null;
    const p = await gp.evaluate(id => {
      const r = window.RECIPES.find(x => x.recipe_id === id);
      const m = r && (r.macro_profiles['serving_' + (r.native_serving || 2)] || Object.values(r.macro_profiles)[0]);
      return m ? m.protein_g : null;
    }, picked);
    ok('refuel: the pick is sized to the gap (30-70 g protein, got ' + p + ')', p >= 30 && p <= 70);

    if (picked) await refuel.getByRole('button', { name: 'Add to tonight' }).click();
    await gp.waitForTimeout(300);
    const meals = await gp.evaluate(() => (JSON.parse(localStorage.getItem('mc-cookbook:mealplan') || '{}').meals || []));
    const code = await gp.evaluate(() => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(new Date().getDay() + 6) % 7]);
    ok('refuel: "Add to tonight" plans exactly that dinner for today',
      !!picked && meals.length === 1 && meals[0].id === picked && meals[0].day === code && meals[0].slot === 'Dinner');
    ok('refuel: steps aside once tonight\'s dinner is planned', !!picked && (await gp.locator('.refuel').count()) === 0);
    ok('refuel: Home still has a single suggestion card (C-09)', (await gp.locator('.today-card').count()) === 1);

    // G2 with history: one cook today on the training day.
    await gp.evaluate(id => {
      localStorage.setItem('mc-cookbook:cooked', JSON.stringify({ [id]: [{ at: new Date().toISOString(), photo: null }] }));
    }, picked || 'shepherds-pie');
    await gp.reload({ waitUntil: 'networkidle' });
    const kt = await gp.locator('.kitchen-card').innerText().catch(() => '');
    ok('kitchen: counts the cook and the refuelled training day, got "' + kt.replace(/\s+/g, ' ') + '"',
      /1\s*COOKED · 30 DAYS/i.test(kt) && /1\/1\s*TRAINING DAYS REFUELLED/i.test(kt));
    ok('kitchen: says where the numbers live', /stays on this device, and in your account if you sign in/.test(kt));
    await gctx.close();
  }

  // ── G5/G6: Today leads Home; planning shows once; backup left Home ──────
  // First open used to stack a tour banner, "Plan your week" AND "Drafted for
  // you" (one decision, two cards), with a ~380px Backup & Restore card at the
  // bottom on every visit. Fresh phone, isolated context.
  {
    const hctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const hp = await hctx.newPage();
    await hp.goto(B + '/index.html', { waitUntil: 'networkidle' });
    const order = await hp.evaluate(() => [...document.querySelectorAll('#screen-home > *')].map(e => e.className.split(' ')[0]));
    const ti = order.indexOf('today-card') >= 0 ? order.indexOf('today-card') : order.indexOf('home-hero-card');
    ok('home: Today comes before This Week (order: ' + order.join(' > ') + ')',
      order.indexOf('home-hero') > 0 && order.some(c => c === 'home-hero-card' || c === 'today-card') && ti < order.indexOf('home-hero'));
    ok('home: planning shows once — the draft IS the This Week card',
      (await hp.locator('#screen-home .home-hero .autodraft-card').count()) === 1 &&
      (await hp.locator('#screen-home > .autodraft-card').count()) === 0 &&
      (await hp.getByRole('button', { name: /^Use (this|for next) week$/ }).count()) === 1);
    ok('home: the draft still offers a way to plan by hand',
      (await hp.locator('.autodraft-card a', { hasText: 'Plan it myself' }).count()) === 1);
    ok('home: the header states the training-fuel purpose',
      /sized to your training/.test(await hp.locator('.home-premise').innerText().catch(() => '')));
    ok('home: Backup & Restore is not on Home when the account sheet can open',
      (await hp.locator('#home-backup').count()) === 0 &&
      (await hp.evaluate(() => !!(window.MCAccount && typeof MCAccount.open === 'function'))));
    await hp.locator('.home-account-btn').click();
    await hp.waitForTimeout(300);
    const sheet = await hp.locator('.acct-sheet').innerText().catch(() => '');
    ok('home: the 👤 sheet has Export and Import, and says when the last backup was',
      /Export data/.test(sheet) && /Import data/.test(sheet) && /No backup yet\./.test(sheet));
    await hctx.close();
  }

  // ── Recipe page: one floating row, nothing covered on open ──────────────
  // "＋ Log to tracker" used to float in its own row above Back/Home, so it
  // covered a second band of content: 30% of "Cooked it" at 390px on open,
  // the Grocery/Recipe sub-tabs at 320px. It now shares the bottom row.
  for (const [vw, vh] of [[390, 844], [320, 568]]) {
    const fctx = await browser.newContext({ viewport: { width: vw, height: vh }, hasTouch: true, isMobile: true });
    const fp = await fctx.newPage();
    await fp.goto(B + '/recipe.html?id=honey-garlic-chicken-rice', { waitUntil: 'networkidle' });
    await fp.waitForTimeout(300);
    const g = await fp.evaluate(() => {
      const box = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
      const pills = ['.back-fab', '.home-fab', '.ckr-fab'].map(box);
      const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
                                Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      const fixed = [...document.querySelectorAll('a,button')].filter(e => getComputedStyle(e).position === 'fixed');
      const covered = [];
      [...document.querySelectorAll('a,button')].forEach(t => {
        if (fixed.includes(t)) return;
        const q = t.getBoundingClientRect();
        if (!q.width || !q.height || q.bottom <= 0 || q.top >= innerHeight) return;
        fixed.forEach(f => {
          const a = f.getBoundingClientRect(), ix = overlap(a, q);
          if (ix / (q.width * q.height) > 0.10) covered.push((t.innerText || '').trim().slice(0, 20));
        });
      });
      return {
        found: pills.every(Boolean),
        oneRow: pills.every(Boolean) && Math.max(...pills.map(r => r.top)) - Math.min(...pills.map(r => r.top)) < 6,
        apart: pills.every(Boolean) && overlap(pills[0], pills[2]) === 0 && overlap(pills[1], pills[2]) === 0,
        onScreen: pills.every(r => r && r.left >= 0 && r.right <= innerWidth),
        logName: (document.querySelector('.ckr-fab') || {}).getAttribute ? document.querySelector('.ckr-fab').getAttribute('aria-label') : null,
        covered
      };
    });
    ok('recipe @' + vw + ': Back, Home and Log share one floating row', g.found && g.oneRow);
    ok('recipe @' + vw + ': the three pills don\'t overlap each other', g.apart);
    ok('recipe @' + vw + ': all three are fully on screen', g.onScreen);
    ok('recipe @' + vw + ': the Log pill keeps its full name for screen readers', g.logName === 'Log to tracker');
    ok('recipe @' + vw + ': no floating pill covers a button on open' + (g.covered.length ? ' (covers: ' + g.covered.join(', ') + ')' : ''),
      g.covered.length === 0);
    await fctx.close();
  }

  // ── Add Recipe: a validation error is on screen where Save was tapped ──
  // Live QA 2026-W49/W50: the header Save with no ingredient (or no step)
  // wrote its message into .rf-error at the foot of the form, ~800px below
  // the viewport at 390x844, and moved nothing, so the tap looked dead.
  for (const [vw, vh] of [[390, 844], [320, 568]]) {
    const rctx = await browser.newContext({ viewport: { width: vw, height: vh }, hasTouch: true, isMobile: true });
    const rp = await rctx.newPage();
    await rp.addInitScript(() => { try { localStorage.setItem('mc-cookbook:tourSeen', '1'); } catch (e) {} });
    await rp.goto(B + '/index.html', { waitUntil: 'networkidle' });
    await rp.locator('.home-mod', { hasText: 'Add Recipe' }).tap();
    await rp.waitForTimeout(200);
    await rp.locator('.rf-chooser .home-mod', { hasText: 'Type it in' }).tap();
    await rp.waitForTimeout(200);
    await rp.locator('.recipe-form .rf-body input').first().fill('Smoke-Test Error Check');
    await rp.selectOption('.recipe-form .rf-select', { index: 1 });
    const errOnScreen = () => rp.evaluate(() => {
      const e = document.querySelector('.recipe-form .rf-error');
      const r = e.getBoundingClientRect();
      return { text: e.textContent, seen: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight };
    });
    await rp.locator('.recipe-form .rf-save-top').tap();
    await rp.waitForTimeout(500);
    const noIng = await errOnScreen();
    ok('add recipe @' + vw + ': header Save with no ingredient shows its error on screen (' + noIng.text + ')',
      /ingredient/i.test(noIng.text) && noIng.seen);
    await rp.locator('.recipe-form .rf-body').evaluate(b => { b.scrollTop = 0; });
    await rp.evaluate(() => window.scrollTo(0, 0));
    await rp.locator('.recipe-form .rf-ing-item').first().fill('Black beans');
    await rp.locator('.recipe-form .rf-save-top').tap();
    await rp.waitForTimeout(500);
    const noStep = await errOnScreen();
    ok('add recipe @' + vw + ': header Save with no step shows its error on screen (' + noStep.text + ')',
      /step/i.test(noStep.text) && noStep.seen);
    ok('add recipe @' + vw + ': the form stays open after a refused save', await rp.locator('.recipe-form').count() === 1);
    await rctx.close();
  }

  // ── "Trained today" chip is readable in both themes ─────────────────────
  // Its pale violet text was a literal, so the light theme couldn't reach it.
  // Measured, not computed from CSS: the card behind it is a gradient over a
  // token, so hide the text, screenshot the chip, average the real pixels in
  // a canvas, then take the WCAG contrast against the text colour. 4.5:1 is
  // AA for text this size (12px bold is not "large text").
  for (const scheme of ['dark', 'light']) {
    const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
    const tp = await tctx.newPage();
    await tp.goto(B + '/index.html', { waitUntil: 'networkidle' });
    await tp.evaluate(() => {
      const d = new Date(), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      localStorage.setItem('mc-cookbook:tourSeen', '1');
      localStorage.setItem('mc_activity', JSON.stringify({ days: { [k]: true } }));
    });
    await tp.reload({ waitUntil: 'networkidle' });
    const badge = tp.locator('.today-workout-badge');
    if (!(await badge.count())) { ok('trained-today chip (' + scheme + '): shows on a training day', false); await tctx.close(); continue; }
    const fg = await badge.evaluate(e => getComputedStyle(e).color);
    await badge.evaluate(e => { e.style.color = 'transparent'; });
    const shot = (await badge.screenshot()).toString('base64');
    const ratio = await tp.evaluate(async ({ shot, fg }) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + shot; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      // Inner pixels only: the 1px border and rounded corners aren't behind the text.
      const px = g.getImageData(4, 4, c.width - 8, c.height - 8).data;
      let r = 0, gr = 0, b = 0, n = 0;
      for (let i = 0; i < px.length; i += 4) { r += px[i]; gr += px[i + 1]; b += px[i + 2]; n++; }
      const lum = (R, G, B) => [R, G, B].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); })
        .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const m = fg.match(/\d+(\.\d+)?/g).map(Number);
      const L1 = lum(m[0], m[1], m[2]), L2 = lum(r / n, gr / n, b / n);
      return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    }, { shot, fg });
    ok('trained-today chip (' + scheme + '): text contrast >= 4.5:1, measured ' + ratio.toFixed(2) + ':1', ratio >= 4.5);
    await tctx.close();
  }

  // ── Live QA 2026-W49: the 📏 amount editor fits a phone ─────────────────
  // Both inputs are flex items, and a flex item's automatic minimum width is
  // an <input>'s intrinsic width (~242px at 14px), so `flex: 0 0 34%` / `1`
  // could not shrink them: the Unit field started at x=266 and ran to x=508,
  // half off a 390px screen and mostly off a 320px one. Measured on a
  // touch-emulated phone at both widths, its own context so nothing earlier
  // in this file decides which plan/pantry it sees.
  for (const [vw, vh] of [[390, 844], [320, 568]]) {
    const qtyCtx = await browser.newContext({ viewport: { width: vw, height: vh }, hasTouch: true, isMobile: true });
    const qp = await qtyCtx.newPage();
    await qp.goto(B + '/index.html', { waitUntil: 'networkidle' });
    const seeded = await qp.evaluate(async () => {
      await window.MCData.ensureAll();
      var r = window.RECIPES.find(function (x) {
        var by = x.ingredients_by_serving || {};
        var tier = by['serving_' + (x.native_serving || 2)] || by[Object.keys(by)[0]] || [];
        return tier.length > 0;
      });
      if (!r) return null;
      var by = r.ingredients_by_serving;
      var tier = by['serving_' + (r.native_serving || 2)] || by[Object.keys(by)[0]];
      localStorage.setItem('mc-cookbook:tourSeen', '1');
      localStorage.setItem('mc-cookbook:mealplan', JSON.stringify({ meals: [{ uid: 'qtyfit', id: r.recipe_id,
        serving: r.native_serving || 2, day: 'Mon', slot: 'Dinner', completed: false, completedAt: null }] }));
      localStorage.setItem('mc-cookbook:pantry', JSON.stringify(tier.map(function (i) { return (i.item || '').trim().toLowerCase(); })));
      return r.recipe_id;
    });
    await qp.goto(B + '/index.html#planner', { waitUntil: 'networkidle' });
    await qp.reload({ waitUntil: 'networkidle' });
    await qp.locator('#screen-planner').getByRole('button', { name: 'Grocery' }).first().click().catch(() => {});
    await qp.waitForTimeout(300);
    await qp.locator('.pantry-foot-head').click().catch(() => {});
    await qp.waitForTimeout(200);
    const qtyBtn = qp.locator('.pantry-foot-list .grocery-setqty:not(.disabled)').first();
    if (!seeded || !(await qtyBtn.count())) {
      console.log('SKIP 📏 editor fit at ' + vw + 'px — no recipe/pantry row to open it from');
    } else {
      await qtyBtn.click();
      await qp.waitForTimeout(200);
      const fit = await qp.evaluate(() => {
        var body = document.querySelector('.pantry-qty-body');
        var rect = function (s) { var e = document.querySelector(s); return e ? e.getBoundingClientRect() : null; };
        var q = rect('.pantry-qty-input'), u = rect('.pantry-qty-unit-input');
        return { vw: innerWidth, qtyRight: q && q.right, unitLeft: u && u.left, unitRight: u && u.right,
          bodyScroll: body ? body.scrollWidth - body.clientWidth : null };
      });
      ok('📏 editor at ' + vw + 'px: the Unit field is entirely on screen (right edge ' + Math.round(fit.unitRight) + ' <= ' + fit.vw + ')',
        fit.unitRight != null && fit.unitRight <= fit.vw);
      ok('📏 editor at ' + vw + 'px: the editor does not scroll sideways (overflow ' + fit.bodyScroll + 'px)',
        fit.bodyScroll === 0);
      ok('📏 editor at ' + vw + 'px: Amount and Unit sit side by side without overlapping',
        fit.qtyRight != null && fit.unitLeft != null && fit.qtyRight <= fit.unitLeft);
    }
    await qtyCtx.close();
  }


  // ── Initiative 4: ranked search + typo tolerance + substitution note ────
  errors.length = 0;
  await page.goto(B + '/index.html#recipes', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  const searchBox = page.locator('#screen-recipes .search-box');
  await searchBox.fill('chiken');
  await page.waitForTimeout(300);
  ok('search: no JS errors', errors.length === 0 || (console.log(errors), false));
  const typoHits = await page.locator('#screen-recipes .rc').count();
  console.log('     "chiken" (typo) hits: ' + typoHits);
  ok('search: typo query returns real results (the documented old-search failure)', typoHits > 0);

  await searchBox.fill('chicken broccoli');
  await page.waitForTimeout(300);
  const multiHits = await page.locator('#screen-recipes .rc').count();
  console.log('     "chicken broccoli" hits: ' + multiHits);
  ok('search: multi-word AND query returns real results (the other documented failure)', multiHits > 0);

  const matchBadges = await page.locator('.rc-match-badge').count();
  console.log('     cards showing a "matched: field" badge: ' + matchBadges);
  ok('search: at least one result shows match provenance', matchBadges > 0);

  // Substitution note on a recipe that uses a curated ingredient.
  errors.length = 0;
  const subId = await page.evaluate(async () => {
    await window.MCData.ensureAll();
    var hit = window.RECIPES.find(function (r) {
      var by = r.ingredients_by_serving || {};
      return Object.values(by).some(function (tier) {
        return (tier || []).some(function (i) { return /sour cream|buttermilk|heavy cream/i.test(i.item || ''); });
      });
    });
    return hit ? hit.recipe_id : null;
  });
  if (subId) {
    await page.goto(B + '/recipe.html?id=' + subId, { waitUntil: 'networkidle' });
    await page.click('#tab-grocery');
    await page.waitForTimeout(300);
    ok('substitution: no JS errors', errors.length === 0 || (console.log(errors), false));
    const subText = await page.locator('.sub-card .sub-row').first().textContent().catch(() => null);
    ok('substitution: "Don\'t have it on hand?" note rendered', !!subText);
    console.log('     substitution note: ' + subText);
  } else {
    console.log('SKIP substitution test — no recipe in the corpus uses a curated ingredient');
  }


  // ── Initiative 3: photo resolution chain + hero + light theme + Counter Mode ─
  // ── + re-audit critical gap #04: base64-in-localStorage -> IndexedDB ─────
  // mc-photos.js's one-time migration is gated on a flag that gets set the
  // FIRST TIME its boot() ever runs on a device — including a run that finds
  // nothing to migrate. The main `page` above has already loaded index.html
  // several times before this point, which already set that flag on an
  // empty photo library. Seeding a legacy photo into the SAME page/context
  // now would test nothing: boot() would see the flag already set and
  // correctly skip migration, same as it would on a real device that
  // finished migrating years ago. To actually exercise "a device that has
  // never booted this module before, with pre-existing legacy photos" — the
  // real-world upgrade case this module exists for — this needs a genuinely
  // fresh browser context (same technique the offline-shard scenario below
  // uses to avoid contamination from earlier scenarios' warmed SW cache),
  // with the legacy photo seeded via addInitScript so it's on disk BEFORE
  // mc-photos.js's own <script> tag ever executes.
  const DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const photoRecipe = await page.evaluate(() => {
    var r = window.RECIPES[0];
    return { id: r.recipe_id, title: r.title };
  });
  const noPhotoId = await page.evaluate(() => window.RECIPES[5].recipe_id);

  const photoCtx = await browser.newContext();
  const photoPage = await photoCtx.newPage();
  let errs2 = [];
  photoPage.on('pageerror', (e) => errs2.push('pageerror: ' + e.message));
  photoPage.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/net::|Failed to load resource/.test(t)) errs2.push('console: ' + t);
  });
  // addInitScript re-runs before EVERY navigation on this page, not just the
  // first — so it must be idempotent itself, or every later goto() in this
  // scenario would re-plant the legacy string right after mc-photos.js just
  // finished stripping it. Gating on its own migration flag (rather than,
  // say, a one-shot counter) is exactly the real-world condition that
  // decides whether a device still needs seeding: once migrated, never
  // reseed.
  await photoPage.addInitScript(([id, dataUrl]) => {
    try {
      if (localStorage.getItem('mc-cookbook:photosMigratedV1') === '1') return;
      var map = {}; map[id] = dataUrl;
      localStorage.setItem('mc-cookbook:photos', JSON.stringify(map));
    } catch (e) {}
  }, [photoRecipe.id, DATA_URL]);

  errs2.length = 0;
  await photoPage.goto(B + '/index.html#recipes', { waitUntil: 'networkidle' });
  await photoPage.waitForTimeout(500);
  await photoPage.locator('#screen-recipes .search-box').fill(photoRecipe.title);
  await photoPage.waitForTimeout(300);
  ok('cards: no JS errors', errs2.length === 0 || (console.log(errs2), false));
  ok('cards: planted cover photo renders in the card band',
    await photoPage.locator('.rc-band.has-photo').count() > 0);
  await photoPage.locator('#screen-recipes .search-box').fill('chicken');
  await photoPage.waitForTimeout(300);
  ok('cards: recipes without a photo show their dish category\'s food art (CK3)',
    await photoPage.locator('.rc-band.has-art svg.food-art').count() > 0 &&
    await photoPage.locator('.rc-band.has-art .rc-icon').count() === 0);

  // The seeded photo above was a raw legacy base64 string, and the goto()
  // just above was mc-photos.js's FIRST-EVER boot on this fresh context, so
  // its one-time migration should have run as a side effect. The card
  // rendering above proves A url resolved — it can't tell WHICH source it
  // came from, since photoFor() deliberately keeps a still-present legacy
  // string usable during the migration window. Check the underlying stores
  // directly instead.
  errs2.length = 0;
  const migrationState = await photoPage.evaluate(async (id) => {
    var raw = localStorage.getItem('mc-cookbook:photos');
    var stillLegacy = raw ? JSON.parse(raw)[id] : null;
    var idbCount = await new Promise(function (resolve) {
      var req;
      try { req = indexedDB.open('mc-cookbook-photos'); } catch (e) { resolve(-1); return; }
      req.onerror = function () { resolve(-1); };
      req.onsuccess = function () {
        var db = req.result;
        var c = db.transaction('photos', 'readonly').objectStore('photos').count();
        c.onsuccess = function () { db.close(); resolve(c.result); };
        c.onerror = function () { db.close(); resolve(-1); };
      };
    });
    return {
      stillLegacy: !!stillLegacy,
      migratedFlag: localStorage.getItem('mc-cookbook:photosMigratedV1'),
      idbCount: idbCount
    };
  }, photoRecipe.id);
  ok('migration: legacy base64 string stripped from mc-cookbook:photos after migrating',
    !migrationState.stillLegacy);
  ok('migration: mc-cookbook:photosMigratedV1 flag set', migrationState.migratedFlag === '1');
  ok('migration: the migrated cover photo landed in IndexedDB', migrationState.idbCount >= 1);
  ok('migration: no JS errors', errs2.length === 0 || (console.log(errs2), false));

  errs2.length = 0;
  await photoPage.goto(B + '/recipe.html?id=' + photoRecipe.id, { waitUntil: 'networkidle' });
  await photoPage.waitForTimeout(300);
  ok('hero: no JS errors', errs2.length === 0 || (console.log(errs2), false));
  ok('hero: renders the cover photo', await photoPage.locator('#hero .r-hero-img').count() === 1);
  ok('hero: the header\'s "add photo" icon is hidden once the hero owns display',
    await photoPage.locator('.r-quiet .r-photo').count() === 0);

  await photoPage.goto(B + '/recipe.html?id=' + noPhotoId, { waitUntil: 'networkidle' });
  await photoPage.waitForTimeout(300);
  ok('hero: a recipe with no photo opens on its dish category\'s art (CK5)',
    await photoPage.evaluate(() => {
      var h = document.getElementById('hero');
      return h.offsetHeight >= 200 && !!h.querySelector('.r-hero-art svg.food-art') && !h.querySelector('.r-hero-img');
    }));
  ok('hero: Back, the heart and the title sit on the hero',
    await photoPage.locator('#hero .r-back').count() === 1 &&
    await photoPage.locator('#hero .r-fav').count() === 1 &&
    await photoPage.locator('#hero h1.r-title').count() === 1);
  ok('hero: the header no longer sticks; only the sub-tabs do',
    await photoPage.evaluate(() => getComputedStyle(document.getElementById('header')).position !== 'sticky' &&
      getComputedStyle(document.querySelector('.subtabs')).position === 'sticky'));

  // A NEW cover write (as opposed to the migrated one above) goes straight
  // to IndexedDB and never touches mc-cookbook:photos at all — and a
  // cook-log photo attach/remove round-trips through the same store,
  // cleaning up its objectURL on removal rather than leaving an orphaned
  // blob cached forever.
  errs2.length = 0;
  const writeResult = await photoPage.evaluate(async (id) => {
    var px = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    var bytes = Uint8Array.from(atob(px), function (c) { return c.charCodeAt(0); });
    var blob = new Blob([bytes], { type: 'image/png' });
    var setOk = await window.MCPhotos.setCover(id, blob);
    var rawAfter = localStorage.getItem('mc-cookbook:photos');
    var coverUrl = window.MCPhotos.urlFor('cover', id);
    var at = Date.now();
    var addOk = await window.MCPhotos.addCookPhoto(id, at, blob);
    var cookUrlBefore = window.MCPhotos.urlFor('cook', id, at);
    var removeOk = await window.MCPhotos.removeCookPhoto(id, at);
    var cookUrlAfter = window.MCPhotos.urlFor('cook', id, at);
    return {
      setOk: setOk,
      rawTouched: !!(rawAfter && JSON.parse(rawAfter)[id]),
      coverUrlPresent: !!coverUrl,
      addOk: addOk,
      cookUrlBefore: !!cookUrlBefore,
      removeOk: removeOk,
      cookUrlAfter: !!cookUrlAfter
    };
  }, noPhotoId);
  ok('write: setCover() succeeds', writeResult.setOk);
  ok('write: a new cover never touches mc-cookbook:photos (straight to IndexedDB)',
    !writeResult.rawTouched);
  ok('write: urlFor() resolves the new cover synchronously from the warm cache',
    writeResult.coverUrlPresent);
  ok('write: addCookPhoto() succeeds', writeResult.addOk);
  ok('write: cook-log photo resolves before removal', writeResult.cookUrlBefore);
  ok('write: removeCookPhoto() succeeds', writeResult.removeOk);
  ok('write: cook-log photo url gone after removal (orphaned blob cleaned up)',
    !writeResult.cookUrlAfter);
  ok('write: no JS errors', errs2.length === 0 || (console.log(errs2), false));

  // Backup export no longer contains base64 image data — the whole point of
  // moving bytes out of localStorage (mc-export.js's own comment documents
  // this as a deliberate decision, not an oversight: re-inflating IndexedDB
  // blobs back into the backup file would undo it). mc-export.js only loads
  // on index.html/diagnostics.html, not recipe.html, so this needs its own
  // navigation back.
  await photoPage.goto(B + '/index.html', { waitUntil: 'networkidle' });
  await photoPage.waitForTimeout(300);
  const exportCheck = await photoPage.evaluate(() => {
    var payload = window.MCExport.buildPayload(localStorage);
    return { hasDataUri: JSON.stringify(payload).indexOf('data:image') >= 0 };
  });
  ok('export: backup JSON contains no base64 image data', !exportCheck.hasDataUri);

  await photoCtx.close();

  // Light theme
  {
    const lightPage = await browser.newPage({ colorScheme: 'light' });
    await lightPage.goto(B + '/index.html', { waitUntil: 'networkidle' });
    await lightPage.waitForTimeout(300);
    const bg = await lightPage.evaluate(() => getComputedStyle(document.body).backgroundColor);
    ok('light theme: body background flips to the paper tone', bg === 'rgb(247, 245, 241)');
    const tabBarBg = await lightPage.evaluate(() => {
      var el = document.querySelector('.tab-bar');
      return el ? getComputedStyle(el).backgroundColor : null;
    });
    ok('light theme: floating chrome (tab bar) flips too, not just the page bg',
      tabBarBg === 'rgba(247, 245, 241, 0.96)');
    await lightPage.close();
  }

  // Counter Mode
  errors.length = 0;
  const counterRid = await page.evaluate(async () => {
    await window.MCData.ensureAll();
    return window.RECIPES.find(r => (r.instructions || []).length).recipe_id;
  });
  await page.goto(B + '/recipe.html?id=' + counterRid + '&cook=1', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const counterBtn = page.locator('.cook-counter-btn');
  ok('counter mode: toggle button present in Cooking Mode', await counterBtn.count() === 1);
  await counterBtn.click();
  await page.waitForTimeout(200);
  const cookBg = await page.evaluate(() => getComputedStyle(document.getElementById('cook')).backgroundColor);
  ok('counter mode: background forces to white on toggle', cookBg === 'rgb(255, 255, 255)');
  ok('counter mode: no JS errors', errors.length === 0 || (console.log(errors), false));

  // ── collection page ────────────────────────────────────────────────
  errors.length = 0;
  const cid = await page.evaluate(() => window.COLLECTIONS.find(c => c.status === 'live').id);
  await page.goto(B + '/collection.html?c=' + cid, { waitUntil: 'networkidle' });
  ok('collection: no JS errors', errors.length === 0 || (console.log(errors), false));
  ok('collection: grid rendered', await page.locator('#grid .rc').count() > 0);

  // ── audit VOC/VOA wave 7: same quota check, collection.html's card heart ─
  errors.length = 0;
  await page.evaluate(() => {
    window.__origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'mc-cookbook:favorites') {
        Storage.prototype.setItem = window.__origSetItem;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return window.__origSetItem.call(this, k, v);
    };
  });
  await page.locator('#grid .fav-toggle').first().click();
  await page.waitForTimeout(200);
  const collectionQuotaToast = await page.locator('.mc-toast-msg').first().textContent().catch(() => null);
  ok('collection: a full quota on a card heart tap surfaces the storage-full toast',
    !!collectionQuotaToast && /storage is full/i.test(collectionQuotaToast));
  ok('collection: no JS errors from the simulated quota failure', errors.length === 0 || (console.log(errors), false));

  // ── a shard that fails to load shows the honest error, not an empty pane ──
  // Initiative 5 split recipes-data.js into an index + 16 on-demand detail
  // shards; ensureDetail()'s onerror handler already resolves false rather
  // than hanging, and cookbook.js's init() already renders an explicit
  // "Couldn't load this recipe's ingredients" message rather than a blank
  // pane on that failure — this pins both. A fresh, ISOLATED browser
  // context (no SW registration, no Cache Storage) is used deliberately:
  // every scenario above this one already warmed all 16 shards into the
  // shared page's SW cache via MCData.ensureAll(), so re-using that page
  // would make this indistinguishable from a real cache hit no matter what
  // the network does. Blocking the shard URL here forces a genuine network
  // miss on a cold cache, the exact "captive portal / dead network" case
  // the audit named. Also pins mc-net.js's automatic recovery (finding C3):
  // once the network is genuinely back, the shard reloads and the pane
  // repaints on its own — no manual reload — and the browser's own `online`
  // event (not the route unblock, which Chromium never ties to that event)
  // is what mc-net.js listens for, so this dispatches it directly rather
  // than trying to fake real connectivity loss via routing.
  {
    const freshCtx = await browser.newContext();
    const freshPage = await freshCtx.newPage();
    const freshErrors = [];
    freshPage.on('pageerror', (e) => freshErrors.push('pageerror: ' + e.message));
    freshPage.on('console', (m) => {
      const t = m.text();
      if (m.type() === 'error' && !/net::|Failed to load resource/.test(t)) freshErrors.push('console: ' + t);
    });

    const shardPattern = /\/recipes-detail-\d\d\.js(\?.*)?$/;
    await freshPage.route(shardPattern, (route) => route.abort('failed'));

    await freshPage.goto(B + '/recipe.html?id=' + id, { waitUntil: 'networkidle' });
    await freshPage.waitForTimeout(500);
    const groceryText = await freshPage.locator('#pane-grocery').innerText().catch(() => '');
    ok('offline shard: the honest "couldn\'t load" message renders instead of an empty pane',
      /couldn.t load/i.test(groceryText));

    // Network's back: unblock the shard, then fire the real event mc-net.js
    // listens for — no navigation happens here at all.
    await freshPage.unroute(shardPattern);
    let navigatedOnRecover = false;
    freshPage.once('framenavigated', () => { navigatedOnRecover = true; });
    await freshPage.evaluate(() => window.dispatchEvent(new Event('online')));
    await freshPage.waitForTimeout(600);
    const groceryTextAuto = await freshPage.locator('#pane-grocery').innerText().catch(() => '');
    ok('offline shard: recovers automatically on the online event, no reload',
      !navigatedOnRecover && groceryTextAuto.length > 50 && !/couldn.t load/i.test(groceryTextAuto));

    ok('offline shard: no unexpected JS errors', freshErrors.length === 0 || (console.log(freshErrors), false));

    await freshCtx.close();
  }

  /* ── Quick Tour: it renders, it pages, and Export PDF produces a PDF ─────
     A Quick Tour content review found five shipped copy errors at once, which
     tools/test-quick-tour.js now gates. This covers the other half — that the
     three tour pages actually WORK — and in particular the one failure
     CLAUDE.md documents as having really happened: quick-tour-full.html renders
     every slide as an empty box if it forgets to undo the step tour's
     `.qt-slide { display: none }`, with no error anywhere. Nothing guarded it. */
  {
    const tourCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const tourErrors = [];
    tourCtx.on('page', (p) => {
      p.on('pageerror', (e) => tourErrors.push('pageerror: ' + e.message));
      p.on('console', (m) => {
        const t = m.text();
        if (m.type() === 'error' && !/net::|Failed to load resource/.test(t)) tourErrors.push('console: ' + t);
      });
    });

    // — the step tour —
    const tp = await tourCtx.newPage();
    await tp.goto(B + '/quick-tour.html', { waitUntil: 'networkidle' });
    const nSlides = await tp.evaluate(() => window.MC_TOUR.SLIDES.length);
    ok('quick tour: a .qt-slide and a dot per slide (' + nSlides + ')',
      (await tp.locator('.qt-slide').count()) === nSlides &&
      (await tp.locator('.qt-dot').count()) === nSlides);
    ok('quick tour: exactly one slide active at rest',
      (await tp.locator('.qt-slide.active').count()) === 1);

    // Walk every slide with Next; each one has to render real text.
    const thin = [];
    for (let i = 0; i < nSlides; i++) {
      const txt = (await tp.locator('.qt-slide.active').innerText()).trim();
      if (txt.length < 80) thin.push('slide ' + (i + 1) + ' rendered ' + txt.length + ' chars');
      if (i < nSlides - 1) { await tp.locator('.qt-nav-btn.primary').click(); await tp.waitForTimeout(90); }
    }
    ok('quick tour: every slide renders real content when paged to',
      thin.length === 0 || (console.log('     ' + thin.join('\n     ')), false));
    ok('quick tour: Next reached the last slide',
      await tp.evaluate((n) => document.querySelectorAll('.qt-slide')[n - 1].classList.contains('active'), nSlides));
    await tp.locator('.qt-dot').nth(5).click();
    await tp.waitForTimeout(90);
    ok('quick tour: a dot jumps straight to its slide',
      await tp.evaluate(() => document.querySelectorAll('.qt-slide')[5].classList.contains('active')));

    // — the one-page view: the documented collapse trap —
    const fp = await tourCtx.newPage();
    await fp.goto(B + '/quick-tour-full.html', { waitUntil: 'networkidle' });
    const secs = await fp.evaluate(() => {
      const out = [];
      // The one-page view builds one <section class="qtf-sec" id="qtf-N"> per
      // slide (quick-tour-full.html's own renderer). Count assertion first, so
      // a selector that matches nothing FAILS here instead of making the
      // "no empty box" check below pass vacuously — which is exactly what a
      // wrong selector did on the first run of this scenario.
      document.querySelectorAll('section.qtf-sec').forEach((el) => {
        const r = el.getBoundingClientRect();
        out.push({ h: Math.round(r.height), len: (el.innerText || '').trim().length });
      });
      return out;
    });
    ok('quick tour (one page): rendered every step section (' + secs.length + ')', secs.length >= nSlides);
    const collapsed = secs.filter((x) => x.h < 40 || x.len < 80);
    ok('quick tour (one page): NO section is an empty box (the documented trap)',
      collapsed.length === 0 || (console.log('     collapsed: ' + JSON.stringify(collapsed.slice(0, 4))), false));
    const dangling = await fp.evaluate(() => {
      const bad = [];
      document.querySelectorAll('a[href^="#"]').forEach((a) => {
        const id = a.getAttribute('href').slice(1);
        if (id && !document.getElementById(id)) bad.push(id);
      });
      return bad;
    });
    ok('quick tour (one page): every contents anchor resolves',
      dangling.length === 0 || (console.log('     dangling: ' + dangling.join(', ')), false));

    // — the Executive Summary's Export PDF, driven for real —
    const op = await tourCtx.newPage();
    await op.goto(B + '/quick-tour-overview.html', { waitUntil: 'networkidle' });
    const pdf = await op.evaluate(async () => {
      const btn = [...document.querySelectorAll('button,a')].find((b) => /export pdf/i.test(b.textContent || ''));
      if (!btn) return { err: 'no Export PDF control' };
      // Catch the blob on its way to the download anchor instead of downloading.
      let blob = null;
      const realCreate = URL.createObjectURL;
      const realClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = (b) => { blob = b; return 'blob:stub'; };
      HTMLAnchorElement.prototype.click = function () {};
      try { btn.click(); } catch (e) { return { err: 'click threw: ' + e.message }; }
      await new Promise((r) => setTimeout(r, 600));
      URL.createObjectURL = realCreate;
      HTMLAnchorElement.prototype.click = realClick;
      if (!blob) return { err: 'no file produced' };
      return { size: blob.size, head: await blob.slice(0, 5).text() };
    });
    ok('quick tour: Export PDF produces a real PDF' + (pdf.size ? ' (' + pdf.size + ' bytes)' : ''),
      !pdf.err && pdf.size > 1000 && pdf.head === '%PDF-');
    if (pdf.err) console.log('     ' + pdf.err);

    ok('quick tour: no JS errors across all three pages',
      tourErrors.length === 0 || (console.log(tourErrors), false));
    await tourCtx.close();
  }

  // #186: in winter the one-tap dinner draft was half soup. The soup bonus
  // applied on every slot and the repeat penalty only looked at the day
  // before, so soups alternated. The engine is private to cookbook-home.js,
  // so this serves that file with a one-line hook (keep_fnames keeps the
  // name in the minified copy too) and drafts 40 weeks on a pinned December
  // date. main measured: 55% soup, 4 of one category every week.
  {
    const wkCtx = await browser.newContext();
    await wkCtx.addInitScript(() => {
      const D = Date; const off = new D('2026-12-08T18:00:00').getTime() - D.now();
      globalThis.Date = class extends D {
        constructor(...a) { if (a.length) super(...a); else super(D.now() + off); }
        static now() { return D.now() + off; }
      };
    });
    let hooked = false;
    await wkCtx.route('**/cookbook-home.js*', async (route) => {
      const r = await route.fetch(); const t = await r.text();
      hooked = t.includes('function wkGenerateWeek(');
      route.fulfill({ response: r, body: t.replace('function wkGenerateWeek(',
        'window.__wk = function () { return wkGenerateWeek.apply(null, arguments); }; function wkGenerateWeek(') });
    });
    const wp = await wkCtx.newPage();
    await wp.goto(B + '/index.html', { waitUntil: 'networkidle' });
    const wk = await wp.evaluate(() => {
      if (!window.__wk || !window.RECIPES) return null;
      const byId = {}; RECIPES.forEach((r) => { byId[r.recipe_id] = r; });
      let soup = 0, slots = 0, maxSum = 0;
      for (let i = 0; i < 40; i++) {
        const cats = {};
        __wk('dinner', 'balanced').grid.forEach((g) => {
          const c = byId[g.id].dish_category; cats[c] = (cats[c] || 0) + 1; slots++;
          if (c === 'Soups, Stews & Chilis') soup++;
        });
        maxSum += Math.max(...Object.values(cats));
      }
      // Fleet audit C-ENG-010: a No rush night is not narrowed to the
      // recipes over an hour; it draws on every recipe.
      const mins = (r) => (r.prep_time_mins || 0) + (r.cook_time_mins || 0);
      let rushPicks = 0, rushShort = 0;
      for (let i = 0; i < 20; i++) {
        __wk('dinner', 'time', { dayBuckets: { Fri: 'none', Sat: 'none', Sun: 'none' } }).grid.forEach((g) => {
          rushPicks++; if (mins(byId[g.id]) <= 60) rushShort++;
        });
      }
      return { soupShare: soup / slots, avgMax: maxSum / 40, rushPicks, rushShort };
    });
    ok('week draft: the engine hook attached', hooked && !!wk);
    if (wk) {
      ok('week draft: a December dinner draft is not half soup (' + Math.round(wk.soupShare * 100) + '%, max 40%)',
        wk.soupShare <= 0.40);
      ok('week draft: no category fills a week (avg most-of-one ' + wk.avgMax.toFixed(1) + ', max 3)',
        wk.avgMax <= 3);
      ok('time check: No rush nights draw on every recipe (' + wk.rushShort + ' of ' + wk.rushPicks + ' picks an hour or less)',
        wk.rushPicks > 0 && wk.rushShort > wk.rushPicks / 2);
    }
    await wkCtx.close();
  }

  // Fleet audit C-DATA-004: one malformed entry in a stored list (a synced
  // wrong shape) used to blank Home, the Planner and the Tracker.
  {
    const shapes = {
      'a null in your recipes': { 'mc-cookbook:userrecipes': JSON.stringify([null, 1, 'x', {}]) },
      'a cook log that is not a list': { 'mc-cookbook:cooked': JSON.stringify({ a: 'x', b: { at: 1 }, c: null }) },
      'a null workout from MC Training': { 'mc_workout_log_v1': JSON.stringify([null, { id: 'w1', ts: 1, sets: [] }]) },
    };
    for (const [label, seed] of Object.entries(shapes)) {
      const ctx = await browser.newContext();
      await ctx.addInitScript((sd) => { for (const k in sd) localStorage.setItem(k, sd[k]); localStorage.setItem('mc-cookbook:tourSeen', '1'); }, seed);
      const bp = await ctx.newPage();
      const errs = [];
      bp.on('pageerror', (e) => errs.push(e.message));
      await bp.goto(B + '/index.html', { waitUntil: 'networkidle' });
      const homeLen = await bp.evaluate(() => (document.querySelector('#screen-home') || {}).innerText.length || 0);
      ok('bad store (' + label + '): Home renders with no error (' + homeLen + ' chars' + (errs.length ? ', ' + errs[0] : '') + ')', homeLen > 500 && !errs.length);
      await ctx.close();
    }
  }

  // Typing a macro target used to rebuild the field being typed in, so focus
  // (and a phone's keyboard) went after one digit: "120" was read as 1 g.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mp = await ctx.newPage();
    await mp.goto(B + '/recipe.html?id=lemon-garlic-shrimp-rice-bowl', { waitUntil: 'networkidle' });
    await mp.locator('.scale-mode-tab', { hasText: 'Hit a macro target' }).tap();
    await mp.locator('.scale-target-input').first().tap();
    await mp.keyboard.type('123', { delay: 40 });
    const typed = await mp.evaluate(() => ({
      value: document.querySelector('.scale-target-input').value,
      focused: document.activeElement === document.querySelector('.scale-target-input'),
      result: (document.querySelector('.scale-result') || {}).textContent || '',
    }));
    ok('macro target: every digit typed lands in the field (' + typed.value + ')', typed.value === '123');
    ok('macro target: the field keeps focus while typing', typed.focused);
    ok('macro target: the result follows the whole number', typed.result.indexOf('123g protein') >= 0);
    await ctx.close();
  }

  // Device Check loads every module it lists (fleet audit C-CART-002: it
  // loaded mc-grocery.js without mc-units.js and threw on load).
  {
    const ctx = await browser.newContext();
    const dp = await ctx.newPage();
    const errs = [];
    dp.on('pageerror', (e) => errs.push(e.message));
    await dp.goto(B + '/diagnostics.html', { waitUntil: 'networkidle' });
    await dp.waitForTimeout(500);
    const grocery = await dp.evaluate(() => !!window.MCGrocery);
    ok('Device Check loads with no error' + (errs.length ? ' (' + errs[0] + ')' : ''), !errs.length && grocery);
    await ctx.close();
  }

  await browser.close();
  console.log(fails ? '\n' + fails + ' SMOKE FAILURES' : '\nsmoke: all checks passed');
  process.exit(fails ? 1 : 0);
})();
