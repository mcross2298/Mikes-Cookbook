#!/usr/bin/env node
/* Accessibility gate — renders every screen and standalone page and fails
   on a touch-target, spacing or text-size regression (48px controls, 8px
   apart, 13px text: the owner's standard since CK1, docs/design-roadmap.md).

   Loosely ported from Cross-Household-'s scripts/check-a11y.mjs (VOC/VOA
   Kaizen audit, initiative C-I1) — same "measure, don't assume"
   philosophy, adapted to this app's shape: a hub-and-spoke shell
   (index.html#<screen>) plus standalone pages (recipe.html,
   collection.html, the Quick Tour) instead of a single hash-routed SPA, so
   the route list below is hand-maintained rather than parsed out of a
   routing table. Cooking Mode (recipe.html?...&cook=1) is deliberately its
   own route, not just something incidentally reached while walking
   recipe.html — it's the screen this gate exists for (wave 6 fixed three
   of its controls; this gate is what keeps them fixed).

   Touch targets only — no contrast check, unlike the finance apps'
   version. The source audit's own "Method & limits" section is explicit
   about why: this kind of session runs in a sandbox with webfonts blocked
   at the browser level, so "no contrast or visual ratchet was re-baselined
   here, and none should be" — a threshold tuned against sandbox rendering
   could read cleanly here and still be wrong against the real CI runner
   that will actually enforce it. Touch targets are unaffected (they come
   from explicit CSS px, not font metrics) so they're safe to gate now;
   contrast is left for a follow-up initiative that can baseline it from a
   real CI run instead of this sandbox.

   A raw getBoundingClientRect() on the element itself is the wrong
   measurement for this codebase, though. cookbook.css's own Phase 3 pass
   already gives several compact controls (the serving stepper, Cooking
   Mode's font/exit/voice/daylight buttons, the card heart/plan toggle) a
   real 44px+ hit area via a centered, invisible ::before — visual size
   unchanged, so the VISIBLE box stays under 44px on purpose. A gate that
   only reads the real element's box would report every one of those as
   broken the day it lands — a false failure on a control that's already
   fixed, which is worse than no gate at all (see the source audit's own
   W-I4 finding about a green gate measuring the wrong thing). So a
   control's effective size here is max(own box, its ::before's rendered
   box) when that ::before has real content and is absolutely positioned —
   which is exactly what the CSS pattern produces, no per-selector
   exemption list to keep in sync with it.

   Serves the repo itself, so there is nothing to start first.
   Run:  npm i --no-save playwright && npx playwright install --with-deps chromium
         node tools/check-a11y.mjs
   Set CHROMIUM_PATH to point at an existing browser build when running locally. */

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const PORT = +(process.env.PORT || 8098);
const ROOT = process.cwd();

/* The owner's standard (Dec 13, 2026, "Beyond the fixes"): controls 48px
   with 8px between them, text 13px. Raised from a 44px floor with no spacing
   or text check by docs/design-roadmap.md's CK1; every ceiling below was
   re-seeded at the count measured that day and may only fall. */
const FLOOR = 48;
const GAP = 8;
const TEXT_FLOOR = 13;

/* Pairs closer than 8px that are known-good, each with a reason. */
const SPACING_EXEMPT = [];

/* Known-good exemptions, each with a reason and a numeric check — not just
   a class-name match, so an exemption can't accidentally hide a REAL
   regression that happens to share a class with an intentional one. */
const TARGET_EXEMPT = [
  {
    // The card heart/add-to-plan pair (cookbook.css's Phase 3 + wave-6
    // comment above the shared floor rule): stacked 40px apart center to
    // center, so each is deliberately capped to 40px tall (not the full
    // 44) to avoid a floor overlap that would steal the other's edge
    // taps. Excludes the recipe-page header pills (.r-fav/.r-plan), which
    // aren't part of that pair and have no such cap — a genuine miss on
    // those, or a plan-toggle that regresses back to having NO floor at
    // all (its pre-wave-6 shape, real 34x34 with nothing to catch it),
    // still fails: only the exact intentional 40x44 shape passes.
    match: /\b(fav|plan)-toggle\b/,
    ok: (t) => !/\br-(fav|plan)\b/.test(t.cls) && t.h >= 40 && t.w >= 44,
    why: 'card heart/add-to-plan pair capped to 40px tall by design — a full 44 floor on each would overlap its stacked sibling'
  },
  {
    // The Quick Tour's 12-step pager dots (end-to-end audit, anomaly A-05).
    // Twelve 44px-wide targets need 528px; this gate measures at 390px, so
    // they cannot all be 44 wide — that's arithmetic, not a missed fix. They
    // carry the full 44px HEIGHT and a 28px-wide floor that exactly tiles the
    // 20px row gap, so adjacent floors touch without overlapping and no tap
    // between two dots lands on nothing. See quick-tour.css's own comment.
    // The predicate is deliberately tight: a dot that loses its floor
    // entirely (back to a real 8x8) or whose row gap shrinks below the floor
    // width still fails, because only >=44 tall AND >=28 wide passes.
    match: /\bqt-dot\b/,
    ok: (t) => t.h >= 44 && t.w >= 28,
    why: 'a 12-step pager cannot give every dot a 44px width at 390px; height is full and the 28px floors tile the row with no dead space'
  }
];

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
               '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = createServer(async (req, res) => {
  try {
    const rel = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const file = join(ROOT, rel === '/' ? 'index.html' : rel);
    const body = await readFile(file);   // read first — writing headers before this
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);                       // makes a miss unrecoverable
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise(r => server.listen(PORT, r));

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}
);

// Pick a real recipe/collection id from the live data rather than hardcoding
// one — the same approach tools/smoke-test.js already uses.
const idPage = await browser.newPage();
await idPage.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle' });
const sampleId = await idPage.evaluate(() => {
  const RE = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/i;
  const withTimer = window.RECIPES.find(r => (r.instructions || []).length &&
    RE.test((r.instructions[0] || {}).detail || ''));
  return (withTimer || window.RECIPES.find(r => (r.instructions || []).length)).recipe_id;
});
const sampleCollection = await idPage.evaluate(() =>
  window.COLLECTIONS.find(c => c.status === 'live').id);
await idPage.close();

// Hub-and-spoke shell screens (mirrored to location.hash — cookbook-home.js's
// setTab() reads it on init()), then the standalone pages. Cooking Mode is
// its own explicit entry, not folded into the recipe.html row above it.
const routes = [
  { name: 'shell#home',          url: '/index.html#home' },
  { name: 'shell#planner',       url: '/index.html#planner' },
  { name: 'shell#recipes',       url: '/index.html#recipes' },
  { name: 'shell#favorites',     url: '/index.html#favorites' },
  { name: 'shell#mikes',         url: '/index.html#mikes' },
  { name: 'shell#tracker',       url: '/index.html#tracker' },
  { name: 'recipe',              url: `/recipe.html?id=${sampleId}` },
  { name: 'recipe cooking-mode', url: `/recipe.html?id=${sampleId}&cook=1` },
  { name: 'collection',          url: `/collection.html?c=${sampleCollection}` },
  { name: 'quick-tour',          url: '/quick-tour.html' },
  { name: 'quick-tour-full',     url: '/quick-tour-full.html' },
  { name: 'quick-tour-overview', url: '/quick-tour-overview.html' }
];

const failures = [];
const spacingFailures = [];
const textFailures = [];
const jsErrors = [];
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
page.on('pageerror', e => jsErrors.push(e.message));

for (const route of routes) {
  await page.goto(`http://localhost:${PORT}${route.url}`, { waitUntil: 'networkidle' });
  // Hash-only navigations within the shell don't re-run init(), and a fresh
  // load is what actually exercises setTab() reading location.hash — same
  // reload tools/smoke-test.js already relies on for this reason.
  if (route.url.includes('#')) await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(200);

  const { targets, spacing, smallText } = await page.evaluate(({ FLOOR, TEXT_FLOOR, GAP }) => {
    const found = [];
    document.querySelectorAll('button,a[href],input,select,[role=button]').forEach(el => {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;

      // A control's effective hit area includes its own invisible ::before
      // floor when cookbook.css's Phase 3 pattern applies — see this
      // file's header comment.
      const before = getComputedStyle(el, '::before');
      const hasFloor = before.content !== 'none' && before.position === 'absolute';
      const effW = hasFloor ? Math.max(r.width, parseFloat(before.width) || 0) : r.width;
      const effH = hasFloor ? Math.max(r.height, parseFloat(before.height) || 0) : r.height;
      // A text field is tapped anywhere along its width, so only its height has a floor.
      const isField = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(checkbox|radio)$/.test(el.type);
      if (effH < FLOOR - 0.5 || (!isField && effW < FLOOR - 0.5)) {
        found.push({ cls: (el.className.toString() || el.tagName).slice(0, 40),
          h: Math.round(effH), w: Math.round(effW),
          label: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 30) });
      }
    });

    /* 8px spacing: two controls side by side, or stacked where either is
       narrower than a list row, sit at least GAP apart (the same rule as
       Cross-Household-'s scripts/check-a11y.mjs). Nested controls, off-screen
       and hidden ones are skipped, and a control on a fixed or sticky bar is
       never paired with the page scrolling under it. */
    const ctl = [...document.querySelectorAll('button,a[href],input,select,textarea,[role=button]')].filter(e => {
      if (!e.checkVisibility({ visibilityProperty: true })) return false;
      const r = e.getBoundingClientRect();
      return r.width && r.height && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom > 0 && r.top < innerHeight * 4;
    });
    const box = ctl.map(e => e.getBoundingClientRect());
    const fixedOf = e => { for (let n = e; n && n !== document.body; n = n.parentElement) {
      const p = getComputedStyle(n).position; if (p === 'fixed' || p === 'sticky') return n; } return null; };
    const bar = ctl.map(fixedOf);
    const name = e => (e.className.toString() || e.tagName).slice(0, 40);
    const spacing = [];
    for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) {
      if (ctl[i].contains(ctl[j]) || ctl[j].contains(ctl[i]) || bar[i] !== bar[j]) continue;
      const a = box[i], b = box[j];
      const vo = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      const ho = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      let gap = null;
      if (vo > 4) gap = Math.max(b.left - a.right, a.left - b.right);
      else if (ho > 4 && Math.min(a.width, b.width) < Math.min(200, innerWidth * 0.5)) gap = Math.max(b.top - a.bottom, a.top - b.bottom);
      if (gap !== null && gap >= -0.5 && gap < GAP - 0.5) spacing.push({ a: name(ctl[i]), b: name(ctl[j]), gap: +gap.toFixed(1) });
    }

    /* 13px text: an element holding its own text, visible, set smaller than
       the floor. Computed font-size is exact on every runner. */
    const smallText = [];
    for (const e of document.body.querySelectorAll('*')) {
      if (e.closest('svg') || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)) continue;
      const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/[\s\u200b]/g, '');
      if (!own) continue;
      const px = parseFloat(getComputedStyle(e).fontSize) || 0;
      if (px >= TEXT_FLOOR - 0.01 || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      smallText.push({ cls: (e.className.toString() || e.tagName).slice(0, 40), px, label: own.slice(0, 24) });
    }
    return { targets: found, spacing, smallText };
  }, { FLOOR, TEXT_FLOOR, GAP });

  for (const t of targets) {
    if (TARGET_EXEMPT.some(e => e.match.test(t.cls) && (!e.ok || e.ok(t)))) continue;
    failures.push(`[target] ${route.name} .${t.cls} — ${t.h}x${t.w}px, needs ${FLOOR} ("${t.label}")`);
  }
  // Counted per (route, class pair) and (route, class, size), not per
  // element: a grid of 318 cards is one finding, not 318.
  for (const p of spacing) {
    if (SPACING_EXEMPT.some(e => e.match.test(p.a) && e.match.test(p.b))) continue;
    spacingFailures.push(`[spacing] ${route.name} .${p.a} / .${p.b} — under ${GAP}px apart`);
  }
  const seenText = new Set();
  for (const t of smallText) {
    const key = `${t.cls}|${t.px}`;
    if (seenText.has(key)) continue;
    seenText.add(key);
    textFailures.push(`[text] ${route.name} .${t.cls} — ${t.px}px ("${t.label}")`);
  }
}
await ctx.close();

/* ── Overlay pass (issue #175) ───────────────────────────────────────────
   The routes above are measured at rest, and no route opens a sheet, so
   every defect that lives inside an overlay was outside this gate: Plan my
   week's 27 under-floor controls (#168) and the pantry amount editor's Unit
   field running 118-188px off screen (#173) were both found by Live QA, not
   here. This opens each overlay reachable from Home, the Planner and a
   recipe, at 390 and 320 wide, and counts two things inside the overlay:
   controls under the 44px floor (same measurement as above) and controls
   whose right edge is past the screen. Overlays that need state (a planned
   meal, a pantry staple) are seeded the way tools/smoke-test.js seeds them.
   Its own ratchet, OVERLAY_KNOWN below, because it measures new ground. */
const overlayFailures = [];
const overlays = [
  { name: 'Add Recipe form', root: '.recipe-form', open: async (p) => {
      await shellAt(p, '#home');
      await p.locator('.home-mod', { hasText: 'Add Recipe' }).click();
      await p.locator('.rf-chooser .home-mod', { hasText: 'Type it in' }).click();
  } },
  { name: 'Paste a link', root: '.import-dialog', open: async (p) => {
      await shellAt(p, '#home');
      await p.locator('.home-mod', { hasText: 'Add Recipe' }).click();
      await p.locator('.rf-chooser .home-mod', { hasText: 'Paste a link' }).click();
  } },
  { name: 'Plan my week', root: '.smw-overlay', open: async (p) => {
      await shellAt(p, '#planner');
      await p.locator('.plan-smart-btn').first().click();
  } },
  { name: 'pantry amount editor', root: '.pantry-qty-overlay', open: async (p) => {
      await seedPlan(p, true);
      await shellAt(p, '#planner');
      await p.locator('#screen-planner').getByRole('button', { name: 'Grocery' }).first().click().catch(() => {});
      await p.waitForTimeout(300);
      await p.locator('.pantry-foot-head').click().catch(() => {});
      await p.waitForTimeout(200);
      await p.locator('.pantry-foot-list .grocery-setqty:not(.disabled)').first().click();
  } },
  { name: 'cook timeline', root: '.timeline-overlay', open: async (p) => {
      await shellAt(p, '#home');
      await p.evaluate(() => {
        const two = window.RECIPES.filter(r => r.prep_time_mins + r.cook_time_mins > 0).slice(0, 2);
        window.MCTimeline.open(two.map(r => ({ recipeId: r.recipe_id, title: r.title, icon: r.icon,
          totalMins: r.prep_time_mins + r.cook_time_mins })));
      });
  } }
];

async function shellAt(p, hash) {
  await p.goto(`http://localhost:${PORT}/index.html${hash}`, { waitUntil: 'networkidle' });
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(200);
}
async function seedPlan(p, withPantry) {
  await p.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle' });
  await p.evaluate(async (withPantry) => {
    await window.MCData.ensureAll();
    const r = window.RECIPES.find(x => {
      const by = x.ingredients_by_serving || {};
      return (by['serving_' + (x.native_serving || 2)] || by[Object.keys(by)[0]] || []).length > 0;
    });
    const by = r.ingredients_by_serving;
    const tier = by['serving_' + (r.native_serving || 2)] || by[Object.keys(by)[0]];
    localStorage.setItem('mc-cookbook:tourSeen', '1');
    localStorage.setItem('mc-cookbook:mealplan', JSON.stringify({ meals: [{ uid: 'a11y', id: r.recipe_id,
      serving: r.native_serving || 2, day: 'Mon', slot: 'Dinner', completed: false, completedAt: null }] }));
    if (withPantry) localStorage.setItem('mc-cookbook:pantry',
      JSON.stringify(tier.map(i => (i.item || '').trim().toLowerCase())));
  }, withPantry);
}

for (const width of [390, 320]) {
  for (const ov of overlays) {
    const octx = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 844 } });
    const p = await octx.newPage();
    p.on('pageerror', e => jsErrors.push(`${ov.name} @${width}: ${e.message}`));
    let opened = false;
    try {
      await ov.open(p);
      await p.waitForSelector(ov.root, { timeout: 4000 });
      await p.waitForTimeout(250);
      opened = true;
    } catch (e) {
      overlayFailures.push(`[open] ${ov.name} @${width} — could not be opened (${String(e.message).split('\n')[0]})`);
    }
    if (opened) {
      const found = await p.evaluate(({ rootSel, FLOOR }) => {
        const root = document.querySelector(rootSel);
        const out = [];
        root.querySelectorAll('button,a[href],input,select,textarea,[role=button]').forEach(el => {
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none') return;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          const before = getComputedStyle(el, '::before');
          const hasFloor = before.content !== 'none' && before.position === 'absolute';
          const effW = hasFloor ? Math.max(r.width, parseFloat(before.width) || 0) : r.width;
          const effH = hasFloor ? Math.max(r.height, parseFloat(before.height) || 0) : r.height;
          const cls = (el.className.toString() || el.tagName).slice(0, 40);
          const label = (el.textContent || el.getAttribute('aria-label') || el.placeholder || el.id || '').trim().slice(0, 30);
          // A text field is tapped anywhere along its width, so only its height has a floor.
          const isField = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
          if (effH < FLOOR - 0.5 || (!isField && effW < FLOOR - 0.5)) out.push({ kind: 'target', cls, label, h: Math.round(effH), w: Math.round(effW) });
          if (r.right > innerWidth + 0.5) out.push({ kind: 'offscreen', cls, label, over: Math.round(r.right - innerWidth) });
        });
        return out;
      }, { rootSel: ov.root, FLOOR });
      // Counted per (overlay, width, kind, control class), not per label:
      // Plan my week fills its grid at random, so a per-title count would
      // move between runs of the same tree. The first label is kept for
      // the printout.
      const seen = new Set();
      for (const t of found) {
        const key = `${t.kind}|${t.cls}`;
        if (seen.has(key)) continue;
        if (t.kind === 'target' && TARGET_EXEMPT.some(e => e.match.test(t.cls) && (!e.ok || e.ok(t)))) continue;
        seen.add(key);
        if (t.kind === 'target') {
          overlayFailures.push(`[target] ${ov.name} @${width} .${t.cls} — ${t.h}x${t.w}px, needs ${FLOOR} ("${t.label}")`);
        } else {
          overlayFailures.push(`[offscreen] ${ov.name} @${width} .${t.cls} — ${t.over}px past the screen edge ("${t.label}")`);
        }
      }
    }
    await octx.close();
  }
}

await browser.close();
server.close();

if (jsErrors.length) {
  console.error(`\ncheck-a11y: ${jsErrors.length} JS error(s) while walking the routes\n`);
  for (const e of new Set(jsErrors)) console.error('  • ' + e);
  console.error('');
  process.exit(1);
}

/* This is a ratchet, not a zero-tolerance gate (same shape as mc-units.js's
   corpus-fragmentation check): the fleet-wide VOC/VOA audit measured real
   under-floor controls across nearly every screen (topbar icons, the
   planner's segmented toggles, category chips, the tracker's own icon
   row…), and fixing all of them is much more than waves 6/8's scope. This
   gate's job is narrower — be the first thing in this repo that can even
   SEE a touch-target regression, and make sure it can never regress past
   today's count. KNOWN_FAILURES is that count, recorded on the tree wave 6
   left behind; it may only fall from here, never rise. A jump above it
   (e.g. wave 6's Cooking Mode fix, or the exemption above, silently
   regressing) fails the build; a drop is fine without touching this
   number — nothing here enforces the exact count stays in sync. */
/* Lowered 84 -> 62 by the end-to-end audit's A-05 pass. Both Quick Tour routes
   are now completely clean: the twelve pager dots, the step tour's back button
   and Skip link, and the Executive Summary's back button and seven jump links
   all clear the floor (see quick-tour.css / quick-tour-overview.html). A
   ratchet only means something if it is actually ratcheted when work lands.
   Lowered 62 -> 59 by #168 (main measured 60; #168 fixed the shell's 43px
   "Plan my week" button).
   Lowered 59 -> 8 by fleet audit C-PLAT-003 (main measured 55): the back
   links, banner dismiss, Home's top-bar chips, the floating Home/Back pills,
   the tracker's search bar and icons, and the segmented toggles and chips. */
/* Re-seeded 8 -> 95 by CK1 (docs/design-roadmap.md) when the floor rose from
   44px to the owner's 48px: the same tree measured 8 at 44. */
const KNOWN_FAILURES = 95;

const unique = [...new Set(failures)];
console.log(`check-a11y: ${unique.length} touch-target problem(s) across ${routes.length} routes ` +
  `(ratchet ceiling: ${KNOWN_FAILURES})`);
for (const f of unique) console.log('  • ' + f);
if (unique.length > KNOWN_FAILURES) {
  console.error(`\ncheck-a11y: ${unique.length} exceeds the recorded ceiling of ${KNOWN_FAILURES} — ` +
    `a control regressed under the ${FLOOR}px floor. ` + ' Fix it, or if it\'s a deliberate, reasoned ' +
    'exception, add it to TARGET_EXEMPT above rather than raising this number.\n');
  process.exit(1);
}

/* Measured when this pass landed: 46 on the tree before #173's fix (it names
   that bug: the pantry editor's Unit field 118px / 188px past a 390 / 320
   screen), 44 on main @ 6a9ddcd, 32 once .picker-close got its 44px floor in
   the same change, and 24 once the Add Recipe / Paste a link fields got a
   44px min-height (CI's fonts put four of them at 43px, which a sandbox
   run at 44px could not see). Like KNOWN_FAILURES, it may only fall. An overlay that
   cannot be opened at all counts as a failure, so a renamed button can't
   quietly turn this pass into a no-op. Lowered 24 -> 6 by #168, which
   cleared every Plan my week control; what's left is Add Recipe's accent
   swatches and its "+ Add ingredient" button. */
/* Re-seeded 6 -> 65 by CK1 when the floor rose from 44px to 48px. */
const OVERLAY_KNOWN = 65;
const overlayUnique = [...new Set(overlayFailures)];
console.log(`\ncheck-a11y: ${overlayUnique.length} overlay problem(s) across ${overlays.length} overlays x 2 widths ` +
  `(ratchet ceiling: ${OVERLAY_KNOWN})`);
for (const f of overlayUnique) console.log('  • ' + f);
if (overlayUnique.length > OVERLAY_KNOWN) {
  console.error(`\ncheck-a11y: ${overlayUnique.length} overlay problems exceeds the recorded ceiling of ${OVERLAY_KNOWN} — ` +
    `a control inside a sheet regressed under the ${FLOOR}px floor or off the screen edge.\n`);
  process.exit(1);
}
/* CK1 (docs/design-roadmap.md): 8px spacing and the 13px text floor, each
   its own ratchet, counted per route and control class. */
const SPACING_KNOWN = 19;
const TEXT_KNOWN = 94;
let extraFail = false;
for (const [label, list, ceiling] of [['spacing', spacingFailures, SPACING_KNOWN], ['text', textFailures, TEXT_KNOWN]]) {
  const u = [...new Set(list)];
  console.log(`\ncheck-a11y: ${u.length} ${label} problem(s) across ${routes.length} routes (ratchet ceiling: ${ceiling})`);
  for (const f of u) console.log('  • ' + f);
  if (u.length > ceiling) {
    console.error(`\ncheck-a11y: ${u.length} ${label} problems exceeds the recorded ceiling of ${ceiling}.\n`);
    extraFail = true;
  }
}
if (extraFail) process.exit(1);
console.log('check-a11y: within every ratchet ceiling, no JS errors.');
