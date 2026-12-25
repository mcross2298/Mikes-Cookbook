# CLAUDE.md

Guidance for AI assistants (and humans) working in **Mike's Cookbook**.

## Planning rule — artifact + roadmap is sufficient to proceed

For long, extensive coding sessions and builds — e.g. new features or UI
screens spanning many files, multi-phase refactors, or major
service-worker/PWA overhauls — produce a short artifact and/or roadmap
covering scope, affected files, and approach before implementing. Creating
that artifact/roadmap is itself sufficient evidence and direction to
proceed directly to implementation; it replaces the old executive-summary
approval step, so no separate "approved"/"go" reply is required before
writing or editing files.

**Skip the artifact/roadmap step for everything else,** including:
data-model additions (new recipes, collections, or dish categories),
isolated bug fixes, single-line corrections, copy/wording tweaks, and CSS
adjustments.

## Documentation currency rule — keep the Quick Tour current

**Permanent rule.** Any time a change adds or meaningfully alters a
**user-facing feature** — something a cook would need to discover or learn how
to use (a new screen, a new Smart Week/tracker capability, a new sub-tab,
a new gesture or interaction pattern, etc.) — update **`quick-tour.html`**
and/or **`quick-tour-overview.html`** in the same piece of work so the
walkthrough never drifts out of date with what's actually shipped.

- Purely internal changes (refactors, data-model additions that don't change
  behavior a user notices, bug fixes that restore documented behavior, CSS/copy
  tweaks) don't require a Quick Tour update.
- If a feature is removed or changed enough that existing Quick Tour copy is
  now wrong, update or remove that section rather than leaving stale copy.
- This is independent of the planning rule above — even a change small
  enough to skip the artifact/roadmap step still needs its Quick Tour entry
  if it's user-facing.

**Partially mechanized (C-I4, VOC/VOA Kaizen audit).** `features.js`'s
`MC_FEATURES` array names every real top-level screen/capability, and
`tools/check-tour-coverage.js --check` (a blocking CI gate) fails if any
entry isn't mentioned anywhere in `quick-tour.html`'s real text. **Adding a
genuinely new top-level capability means adding it to `features.js` too, in
the same change** — the gate catches "shipped a screen, forgot the tour,"
it does not replace judgment about *what* to say or catch a stale
`quick-tour-overview.html` (that page, and the tour's own prose, stay
hand-authored and reviewed like any other copy).

## Recipe photo hand-off rule

**Permanent rule.** Any time a user hands off a photo for a recipe (a new
recipe or an existing one), upload the photo into the cookbook and update
that recipe's data so the photo actually renders — don't just drop the file
in the repo.

- Save the image under `images/recipes/`, named by `recipe_id` (e.g.
  `images/recipes/jalapeno-chicken-bake.jpg`). Create the `images/recipes/`
  folder the first time this happens.
- Add a `photo` field to that recipe's object in `recipes-data.js` holding
  the relative path (e.g. `photo: "images/recipes/jalapeno-chicken-bake.jpg"`).
  Leave `photo` absent on recipes that don't have one — don't backfill
  placeholders for the rest of `RECIPES`.
- A photo is a new top-level asset: run `tools/build-sw.py` (bump the
  version) afterward per the Service worker & caching rules below —
  `tools/build-sw.py` scans `images/` recursively for exactly this.
- `tools/validate-recipes.js` fails CI if `photo` doesn't resolve to a real
  file on disk, so a typo'd or moved path is caught in review, not shipped.
- **Rendering is already wired (CI initiative 3)** — `mc-cards.js`'s
  `photoFor()` resolution chain (authored `photo` → user cover → most-recent
  cook-log photo) already renders an authored photo on every card and as
  `recipe.html`'s hero the moment `r.photo` is set. Nothing else to wire up;
  this step exists only so a *future* rendering surface (added for some
  other reason) remembers to feed itself through the same chain rather than
  reading `r.photo` directly and creating a second, drifting definition.
- Adding a recipe's first real photo doesn't itself need a Quick Tour
  update — the feature and its copy already describe this; only a genuinely
  new *capability* (not just new content) triggers the Documentation
  currency rule above.

## What this is

A premium, tactile **mobile cookbook PWA** that bridges cherished heirloom
recipes ("Hand-Me-Downs") and performance nutrition (Primal / Carnivore /
Heritage). It is an installable, offline-capable web app designed to be used
in the kitchen on a phone.

**Stack: vanilla HTML / CSS / JS. No framework. No build step. No bundler, no
npm, no transpiler.** The only "build" tool is a small Python script that
regenerates the service-worker precache list. Keep it this way — do not
introduce a framework, package manager, or build pipeline without explicit
direction. The one exception is deploy-only (owner approval 2026-12-09, #171):
the `deploy` job minifies the JavaScript it publishes with
`tools/minify-deploy.js` (terser pinned at 5.36.0 in a scratch prefix, the same
pin as 4-Weeks-to-Open-). The repository and the dev loop are never minified.

## Running it

It's a static site. To develop locally, serve the folder root with any static
server and open `index.html`, e.g.:

```bash
python3 -m http.server 8000   # then visit http://localhost:8000/
```

Opening `index.html` directly via `file://` mostly works, but the service
worker and PWA install require an `http(s)` origin.

## Architecture: hybrid SPA shell + standalone deep pages

The app is **hub-and-spoke**, with **one persistent 2-tab bar** at the bottom
of the shell (`<nav class="tab-bar">` in `index.html`) that switches between
**Cookbook** and **Tracker** — nothing else. The six screens are *not* tabs:
they sit behind the Cookbook tab as hub-and-spoke, reached from Home and
returned to with a "‹ Home" anchor. (This section used to say "there is no
bottom tab bar," which stopped being true when the Tracker shipped;
`tools/check-docs.js` now fails CI if that claim comes back while
`index.html` still has the element.)

- **`index.html`** is a single-page **shell**. It holds six `<section
  class="screen">` panels (`#screen-home`, `#screen-planner`,
  `#screen-recipes`, `#screen-favorites`, `#screen-mikes`,
  `#screen-tracker`); only the `.active` one is visible. It held seven until
  the audit merged Categories into `#screen-recipes` (now "Browse") — the two
  were separate top-level screens over the same 318 recipes, and Browse
  already carried every dish category as a filter chip. `#categories` still
  resolves as a deep link via `SCREEN_ALIASES` and lands on the "By dish
  type" taxonomy. **Mike's Favorites deliberately kept its own screen** — it
  is the app's editorial surface and hosts the owner publishing toolbar, so
  it was not folded into Favorites.
  `cookbook-home.js` swaps screens via `display` toggles and mirrors the
  active screen to `location.hash` (e.g. `#recipes`) so it survives reloads
  and deep links. **Home is the hub**; each spoke screen has a "‹ Home" anchor
  back.
- **`recipe.html`** and **`collection.html`** are **standalone pages** with
  their own `<main>`. They live outside the shell and get a single persistent
  floating **🏠 Home** button rendered by `cookbook-nav.js`.

A page declares its role with `data-tabbar` on `<main class="app">`:
- `data-tabbar="shell"` → the `index.html` hub (`cookbook-nav.js` renders
  nothing).
- `data-tabbar="page"` → a standalone deep page (gets the Home button).

## Reference docs (read the one for the area you're changing)

This file is the short version. On 2026-12-08 the owner approved the same
split Cross-Household- and 4-Weeks-to-Open- made on Dec 1–2: the rules stay
here, the detail moved unchanged to `docs/reference/`.

| Area | Read |
|---|---|
| Every file's full role, history and the reasoning behind it | `docs/reference/files.md` |
| Every `localStorage` store: shape, sync strategy, why | `docs/reference/state.md` |
| Every CI gate in full, what each was proven against | `docs/reference/ci.md` |

`ROADMAP.md`, and `.github/ci-agents/DECISIONS.md`'s log, hold the owner's
decisions on record; they win over anything here.

## File map (one line each — full rows in `docs/reference/files.md`)

| File | Role |
| --- | --- |
| `index.html` | App shell — the six hub/spoke screens (Home, Planner, Browse, Favorites, Mike's Favorites, Tracker) |
| `cookbook-home.js` | Shell controller: Home hub, the This Week planner (Plan my week, grocery list, cook log), Browse + search, Favorites, Mike's Favorites. Owns meal-plan and pantry logic; all writes go through `writeStore()` |
| `collection.html` / `collection.js` | One collection's recipe list (`collection.html?c=<id>`) + live search — ranked via `MCSearch.search()` (CI initiative 4), replacing a local… |
| `mc-data.js` | The recipe data layer: a small index now, detail on demand |
| `mc-fav.js` | The ❤ favorites store |
| `mc-plan.js` | The This Week plan: which week it is for, the Monday rollover, and the one way to log, un-log, swap or remove a planned meal |
| `mc-photos.js` | The photo library: cover and cook-log photo bytes in IndexedDB, not localStorage (re-audit gap #04) |
| `mc-setlog.js` | Per-item add/remove states for the three set-shaped stores |
| `mc-net.js` | The one shared online/offline signal |
| `mc-timers.js` | The kitchen timer store + the rail that shows it |
| `mc-timer-push.js` | Timer alerts on a locked phone: hands running timers to the `kitchen-timer-push` Edge Function |
| `mc-timeline.js` | Multi-Dish Cook Timeline Synchronizer — `FLAGSHIP_COOKBOOK_ROADMAP.md` §2.3 |
| `mc-cards.js` | The recipe card |
| `mc-units.js` | The ingredient truth layer: unit normalization, a metric bridge, a curated count→weight density table, and a real aisle model |
| `mc-search.js` | Tokenized, field-weighted, bounded-fuzz recipe search + a curated substitution table |
| `mc-pantry.js` | The pantry quantity comparison engine — first slice of `FLAGSHIP_COOKBOOK_ROADMAP.md`'s "Real Pantry Inventory + Dynamic Substitution." |
| `mc-grocery.js` | The merged grocery list's quantity math |
| `mc-scale.js` | Bi-directional macro/ingredient scaling — `FLAGSHIP_COOKBOOK_ROADMAP.md` §2.4 |
| `mc-recipe-form.js` | The "Add Recipe" overlay |
| `mc-import.js` | Recipe capture parsing — `FLAGSHIP_COOKBOOK_ROADMAP.md`'s "Recipe Capture & Import Pipeline," now wired end to end for the URL path |
| `supabase/functions/fetch-recipe-source/index.ts` | The server-side half of the capture pipeline's URL path — live and now called by the app |
| `recipe.html` / `cookbook.js` | Unified recipe detail: fixed header (title/tags/times/serving stepper) + swipeable sub-tabs (Overview & Macros · Grocery · Recipe) |
| `cookbook-nav.js` | Renders the floating 🏠 Home button on `data-tabbar="page"` pages |
| `recipes-data.js` | The single source of truth for recipes and collections — the only file you edit to add one. No page loads it: run `node tools/build-data.js` after any change |
| `user-recipes.js` | "My Recipes" — lets a cook add their own recipes from the Home hub; stored in `localStorage` (`mc-cookbook:userrecipes`) and merged into… |
| `tracker.js` / `tracker-store.js` / `tracker-calc.js` / `tracker-foodapi.js` / `tracker-barcode.js` / `tracker-recipe.js` | The in-app macro tracker (`#screen-tracker`): week calendar strip, hour-by-hour food log, calorie/macro goals from a suggest-then-adjust… |
| `mc-supabase.js` / `mc-sync.js` / `mc-account.js` | Optional login + cross-device sync, ported from 4-Weeks-to-Open- (same Supabase project — one account works in both apps) |
| `mc-bridge.js` | Shared cross-app READ layer (cookbook ↔ workout), roadmap B0–B2 |
| `mc-export.js` | The app's one manual backup |
| `mc-install.js` | Captures the Android install prompt (`window.MC_INSTALL`). Byte-identical to 4-Weeks-to-Open- — edit there |
| `mc-backup-status.js` | Home's "☁️ Backed up · Nm ago" line. Byte-identical to 4-Weeks-to-Open- — edit there |
| `cookbook.css` | The entire design system + all component styles (~136 KB) |
| `cookbook-sw.js` | Shared service-worker **registration** + update toasts; included on every page |
| `sw.js` | The service worker itself. `CACHE_URLS` is auto-generated by `tools/build-sw.py` — never hand-edit |
| `manifest.json` / `icon.svg` | PWA manifest + app icon |
| `diagnostics.html` | Device Check — the real-device self-test CI can't do (install, SW, offline, storage, sync) |
| `quick-tour.html` / `quick-tour-full.html` / `quick-tour-overview.html` | Standalone, cookbook-styled walkthroughs of the app's features (Smart Week, Time Check, sub-tabs, etc.); not linked from the shell nav, used for… |
| `quick-tour-data.js` / `quick-tour.css` | The tour's content and its look, extracted so two pages can share them |
| `mc-pdf.js` | A self-contained PDF writer behind the Executive Summary's Export PDF button (no library). Byte-identical to 4-Weeks-to-Open- — edit there |
| `features.js` | The feature registry (`MC_FEATURES`); `check-tour-coverage.js` fails if an entry has no Quick Tour mention |
| `recipes-index.js` / `recipes-detail-NN.js` | Generated — never hand-edit |
| `tools/build-sw.py` | Regenerates `sw.js`'s precache list and (optionally) bumps the cache version |
| `tools/test-mc-rehearsal.js` / `tools/fake-cloud.js` | A made-up cook's weeks on real pages, two phones, a stand-in cloud, fixed dates (blocking CI gate) |
| `tools/smoke-test.js` | Drives the real app in Playwright/Chromium (blocking CI gate); takes an optional base URL for the nightly live run |
| `tools/test-scaling-format.js` | The serving-scaling quantity formatter, measured against the real corpus |
| `tools/test-quick-tour.js` | Does the Quick Tour tell the truth? |
| `tools/test-executive-summary.js` | Does the Executive Summary (`quick-tour-overview.html`) tell the truth? |
| `tools/test-fetch-recipe-source.js` | The first CI coverage of any server-side code here |
| `tools/check-a11y.mjs` | The cookbook's first accessibility gate |
| `.github/workflows/pages.yml` | CI: `verify` (every blocking gate, on PRs and `main`) and `deploy` (`main` only, after `verify`) to GitHub Pages |
| `.github/workflows/live-qa.yml` | Live QA after every deploy of `main`, plus a daily backstop: runs the smoke test against the deployed site and opens a `live-qa` issue on failure |
| `.github/workflows/main-guard.yml` | Opens an issue when a commit reaches `main` without a pull request (blocks nothing) |
| `ROADMAP.md` | Phased improvement roadmap; kept current with what's actually shipped — re-read it before proposing new work so you don't re-litigate a finished… |
| `README.txt` | Short human-facing overview |

**Rules that live in those rows — keep them even when you only read this file:**
- **Home ranks, it doesn't stack (C-09):** at most one nudge banner, then
  **Today** (always first, G5), then **This Week** (which *is* the one-tap draft
  when the week is empty, G6), then at most one suggestion card (today: the
  Sun/Mon recap). Add a new Home card to the ranking in `renderHome()`, not after it.
  Backup & Restore lives in the 👤 sheet; Home shows it only if that sheet can't open.
- **The Cookbook's core job is a training-fuel companion** (owner decision
  2026-12-08, `ROADMAP.md` Pillar G). The Tonight/Refuel pick lives *inside* the
  Today card, not as a new Home card, and "Your Kitchen" stores nothing new — keep both true.
- **Week generation is one engine (C-04):** `wkGenerateWeek` over `WEEK_MODES`
  (`balanced`, `macro`, `time`). Time passes no `dayBias` on purpose — changing
  that is a product decision. Home's one-tap draft uses the `dinner` scope
  (owner decision 2026-12-08). Balanced and Time charge each repeat of a dish
  category within a slot's week (`SMW_WEEK_CATEGORY_PENALTY`, owner approval
  2026-12-09, #186): the day-before penalty alone let winter's soup bonus fill
  half the week. `smoke-test.js` holds a December draft under 40% soup.
- **One plan, one week, one engine (`value-stream-roadmap.md`, owner decisions
  2026-12-25):** a plan carries `weekOf`, a Monday. Planned meals are logged,
  un-logged, swapped and removed through `MCPlan` only, so the plan, cook log,
  tracker and macro history never disagree. A day is the phone's own date
  (`MCPlan.dayKey()`), never `toISOString().slice(0, 10)`.
- **An open form holds a reload:** `window.MC_BUSY` (`cookbook-sw.js`) is asked
  by the update reload and by sync. Give a new typing overlay one of its classes.
- **Don't extract the planner** without first counting the names it uses from
  the rest of `cookbook-home.js` (66 at C-08). Contiguous is not separable.
- **Duplicated on purpose:** `prettyNumber`/`smallAmount`/`parseQtyNumber`/
  `scaleQuantity` exist in both `cookbook.js` and `user-recipes.js` — fix both
  or neither (`tools/test-scaling-format.js` compares their source text).
- **Generated or shared — never hand-edit here:** `recipes-index.js`,
  `recipes-detail-NN.js` (`tools/build-data.js`); `sw.js`'s `CACHE_URLS`
  (`tools/build-sw.py`); `tracker-foodapi.js`/`tracker-calc.js`/
  `tracker-barcode.js`, `mc-bridge.js`, `mc-install.js`, `mc-backup-status.js`,
  `tools/test-mc-bridge.js`, `mc-pdf.js`, `supabase-vendor.js` (edited in
  4-Weeks-to-Open-, drift-gated in CI).
- **Sign-in is copied, not shared whole (#181):** the sign-in functions in
  `mc-supabase.js` and `mc-account.js` match 4-Weeks-to-Open-'s, and
  `tools/check-auth-parity.js` fails CI when they drift. Change them there first.
  It also holds `mergeMacros()` in `mc-sync.js`, and `mc_macros_v1`'s `macros`
  strategy, to the workout app's: the one store both apps write (FLEET-F2-006).
- **`fetch-recipe-source` exports nothing.** Its test reads the source text;
  an `export` would make the committed file differ from the deployed one.
- **Photos render through `MCCards.photoFor()` only** — never read `r.photo`
  directly in a new surface.
- **No photo shows the dish category's art** (`MCCards.artFor()`,
  `docs/design-roadmap.md`). It never writes a `photo` field and never
  outranks a photo.
- **The touch standard is 48px, 8px apart, 13px text** (owner, Dec 13);
  `cookbook.css`'s `--tap` is the 48. `check-a11y.mjs` gates all three.
- **Grocery amounts read "as you'd buy"** (owner decision 2026-12-08): never
  "0", never a decimal, counts stay counts. `need` keeps the exact amount.
- `index.html` loads `mc-fav.js` and `mc-cards.js` before any page controller;
  `user-recipes.js` loads after the recipe index, before the controllers.

## Data model (`recipes-data.js`)

This is the single source of truth. **To add a recipe, append an object to
`RECIPES`; to add a collection, append to `COLLECTIONS`.** No rendering changes
are required — everything else derives from the data.

A `RECIPES` entry includes (see the file header for full notes):
- `recipe_id` (slug, used in `recipe.html?id=<recipe_id>`), `title`,
  `category`, `tags`, `description`.
- `source` — the origin cookbook/collection; **this string is how recipes are
  matched into a collection** (a collection's `source_match` must equal it).
- `dish_category` — exactly **one** of the categories below; drives the
  Categories screen.
- `icon`, `accent` (per-recipe accent color, also themes the detail screen),
  `prep_time_mins`, `cook_time_mins`, `native_serving`, `scaling_options`.
- `photo` — **optional**, absent on recipes without one (never backfilled).
  A relative path (`images/recipes/<recipe_id>.<ext>`) — see the Recipe
  photo hand-off rule and `mc-cards.js`'s row above for how one gets
  added and rendered. `tools/validate-recipes.js` fails CI if a present
  `photo` doesn't resolve to a real file.
- `macro_profiles` — **per single serving**, identical across every tier a
  recipe authors (all `serving_N` keys present are equal copies). Macros
  never scale with serving count. Required: `calories`/`protein_g`/`fat_g`/
  `carbs_g`. `fiber_g` is **optional** (re-audit critical gap #05) — none of
  the 318 recipes below author it (no curated fiber data exists for them),
  and it is never backfilled; when a future recipe does author it, it must
  be present and equal across every tier, same as the four required fields
  (`tools/validate-recipes.js` enforces both).
- `ingredients_by_serving` — one or more authored `serving_N` tiers (see
  "Serving ladder" below — not every recipe has both `serving_2` and
  `serving_4`). Each ingredient separates `item` (clean shopping-list name →
  Grocery tab) from `prep` (mise-en-place instruction → Recipe tab only),
  plus `quantity`, `unit`, and `category` (one of **Meat · Dairy · Produce ·
  Pantry** — a four-value data-integrity enum enforced by
  `tools/validate-recipes.js`, never edited or extended for display purposes;
  `mc-units.js`'s `aisleFor()` derives the grocery list's actual on-screen
  grouping from it, see that file's row below).
- `instructions` — array of `{ step_number, title, detail }`.

**Serving ladder.** Most recipes (the 2-meals-a-day style) author a 2-serving
and a 4-serving tier explicitly. **Batch-yield recipes don't** — a whole
cheesecake or a single-tray dessert instead authors **one** `serving_N` tier
matching its `native_serving`/`scaling_options` (e.g. `serving_12` only, for a
12-serving cheesecake). `cookbook.js`'s `nativeServing()` / `ingredientsFor()`
/ `macrosFor()` already read whichever `serving_N` keys exist generically —
don't assume `serving_2`/`serving_4` are always both present. Any requested
count without an authored tier (1–12, via the stepper in `cookbook.js`) is
generated on the fly by scaling the **native** tier (`native_serving`), not the
nearest one (fleet audit C-ENG-001). Some recipes' authored tiers are out of
proportion, so a line can step down as servings rise; `test-scaling-format.js`
holds that count to a ratchet (9 lines in 6 recipes) until the amounts are
re-authored. Macros are
constant per serving and never scale. `tools/validate-recipes.js` enforces
this shape in CI (see `ROADMAP.md` Pillar A).

**Categories** (`CATEGORY_ORDER` in `cookbook-home.js`, 11 total): Breakfast ·
Salads & Slaws · Soups, Stews & Chilis · Casseroles & Bakes · Skillets &
Stir-Fries · Grilled & Sheet-Pan · Sandwiches · Desserts · Salsas & Dips ·
Sauces · Marinades. A category only appears on the Categories screen once a
recipe uses it (`categoriesWithRecipes()`), so adding a 12th needs an entry in
both `CATEGORY_ORDER` and `CATEGORY_META`.

**Collections** (`COLLECTIONS`, 13 live): each is a flagship card with `status:
"live" | "coming-soon"`. A `live` collection lists every recipe whose `source`
matches its `source_match` and links to `collection.html?c=<id>`. Live
sources today: *Two Meals a Day*, *Chipotle Copycats*, *High-Protein Meal
Prep*, *Desserts*, *Salsas*, *Sauces*, *Pasta Sauces*, *Marinades*, *Flexible
Dieting*, *Eating Healthy Mag*, *Simple High-Protein Recipes*, *Family
Recipes*, *Clean Eat Guide*, plus the user-authored *My Recipes* collection
(`user-recipes.js`). Coming soon: *Kelli Cross' Recipes* (Heritage),
*Carnivore*.

**Every recipe must be reachable.** The last four live collections above were
added by audit C-10: their sources had recipes but no collection, so ten
recipes were reachable only via Categories or search, never from the
collection cards Home points at. `tools/validate-recipes.js` checks both
directions now — a `source_match` that resolves to nothing (empty collection)
*and* a recipe `source` that no live collection matches (stranded recipe).
Adding a recipe with a brand-new `source` fails CI until it has a home.

## Client-side state (summary — every store in `docs/reference/state.md`)

All persistence is `localStorage`, namespaced `mc-cookbook:`, except
`mc_macros_v1` (deliberately the workout app's own key, so one signed-in
trainee has one tracker store). Rules:

- **Sets are serialized with `Array.from()`** before `JSON.stringify` (a Set
  does not JSON-serialize — this was a real bug; keep the pattern).
- **Writes go through `writeStore()`** in `cookbook-home.js`, which surfaces a
  quota failure once per session. `tools/check-write-paths.js` fails a new
  `setItem()` inside an empty `catch`.
- **Every new store goes into `docs/reference/state.md`** and gets a decision:
  synced (with which `mc-sync.js` strategy) or device-local (and why).
  Undocumented is how favorites ended up outside sync and backup (C-02).
- **The three set-shaped stores** (`:favorites`, `:pantry`,
  `:mealplan:grocery`) sync by union; removals travel via `:setlog`
  (`mc-setlog.js`). Don't change their array shape.
- Sync is per signed-in account; there is **no household sharing** (owner
  decision 2026-12-08: solo for now).

Keys today: `mc-cookbook:favorites` `mc-cookbook:pantry` `mc-cookbook:setlog` `mc-cookbook:pantryqty` `mc-cookbook:mealplan` `mc-cookbook:mealplan:grocery` `mc-cookbook:mealplan:history` `mc-cookbook:mealplan:custom` `mc-cookbook:mealplan:macrohistory` `mc_macros_v1` `mc-cookbook:userrecipes` `mc-cookbook:cooked` `mc-cookbook:<recipe_id>:s<serving>:<kind>` `mc-cookbook:photos` `mc-cookbook:photosMigratedV1` `mc-cookbook:timers` `mc-cookbook:timerpush` `mc-cookbook:timecheck` `mc-cookbook:lastBackupAt` `mc-cookbook:mealplan:autodraft-dismissed` `mc-cookbook:mealplan:recap-dismissed` `mc-cookbook:tourSeen` `mc-cookbook:authCodePending` `mc-cookbook:owner` `mc-cookbook:mikesFavorites:draft` `mc-cookbook:lastScreen` `mc-cookbook:tourStep` `mc-cookbook:cookfont` `mc-cookbook:countermode` `mc-cookbook:timeline` `mc-cookbook:tracker:v1`. `mc-cookbook:authCodePending`, `:owner`, `:timerpush` and `:__diag` stay on the device: never in a backup (`mc-export.js` `isDeviceOnly()`).

Favorites re-render across tabs by listening to the `storage` event.

## Service worker & caching

- `sw.js` uses **stale-while-revalidate for HTML** (audit LS-4 — serve the
  cached page instantly, refresh it behind for next load, fall back to the app
  shell on a cold cache) and **cache-first for everything else**. It was
  network-first with a 3s timeout until LS-4; `tools/test-sw-strategy.js`
  pins the current behavior and `tools/check-docs.js` fails if this paragraph
  drifts back.
- `CACHE_URLS` is delimited by `/* AUTOGEN:URLS START/END */` markers and is
  **generated by `tools/build-sw.py` — never edit it by hand.**
- The SW self-activates (`skipWaiting` + `clients.claim`) and the page reloads
  on `controllerchange`, so fixes reach users without a manual refresh.
- It also shows the **kitchen timer notification**, two ways with one tag per
  timer. `MC_TIMER_DONE` comes from the page and only works while the document
  is alive (a backgrounded tab, typically Android). A `push` comes from the
  `kitchen-timer-push` Edge Function when the phone has locked and suspended the
  page, for a signed-in cook who turned alerts on (`mc-timer-push.js`,
  `docs/timer-alerts-roadmap.md`). Without it, the timer reports itself as
  already finished on reopening, because `endsAt` is an absolute instant.
  Clicks and pushes look only at windows inside this app's own scope.

**After adding, removing, or renaming any top-level asset, run:**

```bash
python3 tools/build-sw.py            # refresh the precache list
python3 tools/build-sw.py --version v9   # also bump the cache name
python3 tools/build-sw.py --check    # CI-style: fail if sw.js is stale
```

CI regenerates the SW with a version of `ci-<run_number>` on deploy, so the
committed `CACHE_NAME` is informational, but keep the precache list current.

## Conventions

- **Vanilla, no framework, no build step.** IIFE-wrapped modules with
  `"use strict"`. Common helpers are re-declared per file: `$` (querySelector),
  `el(tag, cls, html)`, `esc()` (HTML-escape — **always escape user/data text
  inserted via `innerHTML`**), `rgbFromHex()`, `pop()` (retrigger animation).
- **Accent theming.** Many components are themed by a hex `accent` converted to
  an `r,g,b` CSS variable for glows/borders.
- **Styling lives in `cookbook.css`.** Design tokens are in `:root`;
  `prefers-reduced-motion` and `env(safe-area-inset-*)` are already honored —
  respect them.
- **Light theme (CI initiative 3).** `@media (prefers-color-scheme: light)`
  overrides ~7 tokens right after `:root` — no in-app toggle, it tracks the
  OS/browser preference (a kitchen app's daylight need is about the room, not
  a taste setting). Style through the tokens, never a literal dark-mode color
  inline — that's exactly what broke before this shipped: four floating
  "frosted chrome" elements (the tab bar, both FABs, the header's fade) were
  hardcoded to `rgba(30,32,34,…)` instead of reading a variable, so the light
  override couldn't reach them. They read `rgba(var(--chrome-rgb), …)` now;
  keep new translucent-dark-chrome styling on that token, not a repeated
  literal, or it'll silently stay dark-only again the next time this needs
  to flip. **Repo-wide sweep (2026-08-02):** a follow-up grep for the same
  literal across every `*.js`/`cookbook.css` found one the original CI
  initiative 3 pass missed — `tracker-recipe.js`'s `.ckr-toast` (the "logged
  to tracker" confirmation pill) had the identical asymmetric bug, themed
  `color`/`border` paired with a hardcoded `background:rgba(30,32,34,0.97)`.
  Fixed the same way. No other instance found; `.acct-overlay`,
  `.ckr-ov`/`.ckt-overlay` (modal scrims) and `.bc-overlay`/`.bc-laser`
  (the barcode scanner's camera view) are deliberately theme-independent
  black, not token drift.
- **Mobile-first, portrait, touch-friendly.** This is a phone app used in a
  kitchen; keep tap targets large and interactions tactile.

## CI / deploy (summary — every gate in full in `docs/reference/ci.md`)

`.github/workflows/pages.yml` has two jobs. **`verify`** runs on pull requests
and on `main`; every gate in it is blocking. **`deploy`** runs only on `main`,
only after `verify` passes, and publishes the app to GitHub Pages: the repo
root minus `tools/`, `docs/`, `GO_LIVE/`, `supabase/`, the `.md` docs,
`recipes-data.js` and `features.js`, which no page loads (fleet audit
C-S3-008). So **every merge to `main` is a production release.** Pages
permissions sit on the deploy job only, Playwright is pinned in one
`PLAYWRIGHT_VERSION` per workflow (C-S3-010), and live QA fails if the
live `sw.js` isn't the gated build's `mc-cookbook-ci-N` (C-S3-007). `live-qa.yml` runs the smoke
test against the deployed site after every deploy of `main`, with a daily
backstop that GitHub may start hours late (C-S3-009); `main-guard.yml` opens an issue for a
commit that reached `main` without a pull request.

The gates: syntax (`node --check`), recipe data, doc claims (`check-docs.js`),
Quick Tour coverage and truth, Executive Summary truth, bridge + sync merge,
set-store removals, timers, split data layer + generated-data freshness, units,
search, import parser, pantry + grocery, scale + timeline, scaling formatter,
photos, the edge function's SSRF guards, SW strategy, backup format, silent
write paths, manifest, the Playwright smoke test (run twice: on the source and
on a minified copy, since deploy minifies), the week rules (`test-mc-plan.js`)
and the two-phone rehearsal, the touch-target ratchet
(`check-a11y.mjs`), precache freshness, and shared-module drift. Several are
**ratchets** (units fragmentation, touch targets, silent writes): a number may
fall, never rise — lower it when you fix something, never raise it.

Before pushing, run the same gates locally:

```bash
for f in $(git ls-files '*.js'); do node --check "$f" || echo "FAIL $f"; done
node tools/validate-recipes.js
node tools/check-docs.js
node tools/check-tour-coverage.js --check
node tools/test-mc-bridge.js && node tools/test-mc-sync-merge.js
node tools/test-mc-setlog.js
node tools/test-mc-plan.js
node tools/test-kitchen-timer-push.js
node tools/test-mc-timers.js && node tools/test-mc-data.js
node tools/test-mc-units.js
node tools/test-mc-search.js
node tools/test-mc-import.js
node tools/test-mc-pantry.js && node tools/test-mc-grocery.js
node tools/test-mc-scale.js && node tools/test-mc-timeline.js
node tools/test-scaling-format.js
node tools/test-mc-photos.js
node tools/test-quick-tour.js
node tools/test-executive-summary.js
node tools/test-fetch-recipe-source.js
node tools/test-sw-strategy.js && node tools/test-mc-export.js
node tools/test-main-guard.js && node tools/test-gated-sw.js
node tools/check-write-paths.js && node tools/test-manifest.js
node tools/check-auth-parity.js --canonical <dir with 4-Weeks-to-Open-'s mc-supabase.js + mc-account.js + mc-sync.js>
python3 tools/build-sw.py --check && node tools/build-data.js --check
```

Also run `tools/smoke-test.js` (Playwright, needs a local server — `python3 -m
http.server 8765 &` then `node tools/smoke-test.js`), and
`node tools/test-mc-rehearsal.js http://localhost:8765` for the plan or sync, before pushing anything
that touches load order, Cooking Mode, or the timers, and `tools/check-a11y.mjs`
(Playwright, starts its own server — no `http.server` needed) before pushing
anything that touches a touch target's size or position; both are blocking CI
gates now too, but they're faster to catch locally.

## Git workflow

- **Develop on a feature branch, land via pull request.** Recent history is
  entirely PR-based (`claude/<slug>` branches merged into `main`) — this
  section used to say "work from `main` only, don't open PRs," which stopped
  matching practice once audit C-16 put `verify` on pull requests as well as
  `main` specifically so a branch's checks run before merge, not after.
- The `verify` job runs on both the PR and `main`; `deploy` only fires on
  `main` after `verify` passes, so nothing publishes straight from a branch.
- Merging to `main` triggers the GitHub Pages deploy — every merge is a
  production release. Make sure the `node --check` gate and the rest of the
  CI gates above pass, and the SW precache list is current, before merging.

## Quick reference

- Add a recipe → append to `RECIPES` in `recipes-data.js`, then **run
  `node tools/build-data.js`** — no page loads `recipes-data.js` any more, so a
  recipe that isn't regenerated into the index simply won't exist in the app
  (CI fails on it). `python3 tools/build-sw.py` is still not needed for a
  recipe (no new file), but bump the SW version if you want returning users to
  refetch.
- Add/remove a top-level file → **always** run `tools/build-sw.py` and bump the
  cache version.
- Deep links: `recipe.html?id=<recipe_id>`, `collection.html?c=<collection_id>`,
  shell screens via `index.html#<screen>` (e.g. `#favorites`).
- Recipe photo handed off → save to `images/recipes/<recipe_id>.<ext>`, add a
  `photo` field to that recipe in `recipes-data.js`, and run
  `tools/build-sw.py` (bump version). See the Recipe photo hand-off rule above.
