# Mike's Cookbook — Continuous Improvement Roadmap (v2)

> **Audience:** solo dev (you). Every item is a ticket: problem → approach → acceptance criteria → effort.
> **Constraints:** vanilla HTML/CSS/JS, no framework, no build step. PWA additions allowed.
> **Sequencing:** quick wins first. Items already shipped are marked ✅ so we don't re-litigate.
> **Supersedes v1.** Everything v1 called Pillars 1–4 (persistent nav, wake lock, Cooking Mode,
> arbitrary serving scaling, app-wide search, visual polish) is **done** — see §0. This version
> replaces those with the next set of tickets, chosen from a July 2026 codebase evaluation.
> **Process rule going forward:** the last step of any phase that ships user-visible or
> architectural change is a short pass over this file and `CLAUDE.md` to keep them truthful.
> Doc drift is what made v1 stale (see §0) — don't repeat it.

---

## 0b. Value stream audit (2026-12-25)

Every figure followed from the tap it starts as to each screen that shows it,
the method used in the workout and finance apps. Decisions, fixes and what is
left are in `value-stream-roadmap.md`.

---

## 0a. End-to-end engine audit (2026-09-12) — shipped

A full-stack pass over the five core engines (serving/macro scaling, grocery +
unit conversion, Cooking Mode + timers, Plan-my-Week + cross-app bridge,
tracker + offline sync). Four confirmed defects fixed, three suspected ones
reconciled as false positives. Baseline for the pass: all 21 `verify` gates
green before any change, so nothing below is pre-existing breakage.

**Fixed**

- **F-01 (high) — a real ingredient amount rendered as `"0"`.** `prettyNumber()`
  returned `String(whole)` for any scaled quantity under its 0.06 fraction
  floor, and `whole` is 0 when scaling a batch-yield recipe *down*. Measured on
  the real corpus: **25 ingredient lines across 12 recipes** at some serving
  count in 1–12 — "1/2 tsp Vanilla bean paste" at 1 serving of the 24-serving
  cheesecake became "0 tsp", shown in the mise-en-place list and **read aloud**
  by Cooking Mode. Duplicated verbatim in `user-recipes.js`, so both copies
  were fixed. New blocking gate `tools/test-scaling-format.js`, proven to fail
  on the pre-fix tree. → `cookbook.js`, `user-recipes.js`
- **F-02 (medium) — the timer ticker never stopped.** `ensureTicking()` treated
  "not paused" as "running", but a fired-and-alerted timer stays in the store
  until dismissed, so the 250 ms interval ran forever after any expiry —
  contradicting `mc-timers.js`'s own documented property 3. Replaced with
  `needsTick()`, which keeps the one case that genuinely still needs a tick (a
  timer that expired while the app was closed is ringing but un-alerted, and
  its alert has yet to fire). → `mc-timers.js`, `tools/test-mc-timers.js`
- **F-03 (medium) — the meal plan never converged across devices.**
  `mc-cookbook:mealplan` was merged by `mergeArrayByField`'s "first uid wins",
  but a meal's `completed`/`serving`/`id` are edited in place, so local always
  beat remote and two signed-in devices disagreed permanently. Meals now carry
  an `mts` mutation stamp and `mergeMealsByUid()` prefers the newer one;
  unstamped legacy meals keep the old behavior exactly. → `mc-sync.js`,
  `cookbook-home.js`, `cookbook.js`, `tools/test-mc-sync-merge.js`
- **F-04 (low) — macro-target mode had no bound.** The Servings half of the
  same control clamps to 1–12; the macro-target half would happily solve a
  900 g protein target to ~22 servings and scale every amount to match. The
  math is correct, so it isn't clamped — it now says plainly that the result is
  outside the range the recipe's amounts were written for. → `cookbook.js`
- **F-05 (low) — doc drift.** `CLAUDE.md` said both "20 blocking gates" and
  "Twenty-one" (actual: 21, now 22); `cookbook-home.js` was described as
  ~186 KB / ~4.2k lines against an actual 216 KB / 4,770 — still inside
  `check-docs.js`'s ±20% tolerance, but only just, which is how a size claim
  goes stale without the gate noticing.

**Reconciled as false positives** (checked, no defect — recorded so the next
audit doesn't re-open them)

- *Week generation looked deterministic* — both scorers carry a deliberate
  `Math.random()` jitter (±10 balanced, ±2 macro, scaled not to swamp real
  signal), so "Plan my week" does vary between taps.
- *The cross-app training-day bias looked like a key mismatch* — `mc-bridge.js`
  and `cookbook-home.js` independently define `DAYS` as `Mon…Sun` and use the
  identical `(getDay()+6)%7` mapping. The bias lands.
- *`macro_profiles` looked like it could go stale per tier* — verified constant
  across every authored tier for all 318 recipes, and every recipe with macros
  has a `serving_<native>` key, so `macrosFor()` never falls through to `{}`.

**Follow-up wave shipped the same day (A-04, A-05)** — the two anomaly-log
items that needed no device verification:

- **A-04 — the edge function had zero test coverage.** `fetch-recipe-source`
  is the app's only server-side code and its largest abuse surface, and
  nothing checked it. `tools/test-fetch-recipe-source.js` is now a blocking
  gate: 73 assertions over the real private-range tables (v4 and v6, including
  the `::ffff:127.0.0.1` mapped form), `validateUrl`'s scheme/port/credential
  rejections, `hostIsSafe`'s fail-closed paths (unresolvable host; a host
  answering with one public *and* one private record — the DNS-rebinding
  shape), the CORS allow-list's lookalike-domain rejections, and
  `safeFetchHtml`'s manual redirect loop. The assertion that matters: **a
  public URL that 302s onto `169.254.169.254` is blocked, and the metadata
  address is never fetched at all.** Runs under Node (nothing here runs Deno)
  by lifting the guards from the file's own text with counted annotation
  strips; the function exports nothing, so the committed file still matches
  the deployed one. Proven to fail on two planted regressions — dropping the
  `169.254.0.0/16` check, and hoisting the host check out of the redirect loop
  so hops stop being re-validated.
- **A-05 — Quick Tour touch targets.** Both Quick Tour routes are completely
  clean now and the a11y ratchet drops **84 → 62**. The twelve 8×8px pager
  dots keep their exact appearance and gain a 28×44 invisible floor sized to
  tile the row's new 20px gap — twelve 44px-wide targets would need 528px
  against a 390px measurement viewport, so the width carries a reasoned
  `TARGET_EXEMPT` entry with a numeric predicate instead of raising the
  ceiling (proven to have teeth: stripping the floor takes the count to 76).
  `.qt-back`/`.es-back` (38×38) and `.qt-skip` (34×43) took real 44px boxes;
  `.es-jump` grew vertically, which costs a horizontally scrolling row
  nothing.

**Quick Tour content review (same wave)** — the audit had touched the tour only
for touch-target sizes; nobody had checked whether what it *says* is true.
Five shipped copy errors, every one invisible to every gate then in place:

- **Two told a cook to tap a Home card that doesn't exist.** "From Home, tap
  📖 Recipes … or 🍽️ Categories" — the module is labelled **Browse**, and
  Categories stopped being a separate module when the audit merged it into
  Browse. "From Home, tap 📊 Macro Tracker" — the Tracker is the second button
  in the *bottom bar*, not a module. Both steps also contradicted their own
  slide's tagline.
- **One stated a false fact about the corpus:** "Recipes are authored at 2 and
  4 servings exactly" — true of 162 of 318. This is the same wrong premise that
  produced F-01.
- **One used two retired feature names:** "Let Smart Week or Time Check pick
  meals for you". Both were replaced by the single "Plan my week" door; they
  survive only in code comments, so a cook will never see either string.
- **One named a button wrongly:** "Search food database" — the real label is
  "Search foods & recipes", and it searches the cook's own cookbook first, which
  the old wording hid.

Fixed, and now gated two ways. `tools/test-quick-tour.js` enforces that **every
UI label the tour says to tap exists where the tour says to look** — a step
saying "from Home" is checked against Home's tap targets *derived from the code
that builds them*, because a source-wide substring check demonstrably misses
these (proven: restoring the two worst errors sailed straight through it, since
"Recipes", "Categories" and "Macro Tracker" all occur somewhere in the source).
All five errors were re-introduced one at a time and confirmed to fail.
`tools/smoke-test.js` gained a Quick Tour scenario for the other half — all 12
slides render, the pager and dots work, `quick-tour-full.html` does not collapse
into empty boxes (removing its `display:block` override now fails the gate, which
is the exact bug CLAUDE.md documents as having really happened), and Export PDF
produces a real 22 KB `%PDF-`.

**Logged, deliberately not fixed**

- `prettyNumber` duplication (17 lines, two files): extracting it needs a
  script-order change on all three page types, since `user-recipes.js` loads
  before `mc-units.js` and `collection.html` omits `mc-units.js` entirely.
  Guarded by a drift assertion instead. Revisit if a third copy appears.
- `mergeArrayByField`'s local-first rule for the *other* stores that use it:
  documented v1 tradeoff, and those stores have no in-place edit path.
- Time mode still applies no training-day protein bias: a documented product
  asymmetry, not a refactor gap.
- `user_sync_put` (the server-side half of F-03's race): written and reviewed,
  **not applied**. It changes backend behavior for two live apps and nothing
  calls it yet — the client change routing `mc-sync.js`'s push through it has
  to land with it, and that is a decision, not a cleanup.
- Deletion propagation across the union merge strategies (A-02): needs
  tombstones with an expiry. Real design work, deliberately not squeezed in.
- `mc-timers.js`'s two `localStorage` parses per tick (A-06): bounded by a cook
  actually having a timer running, now that F-02 removed the unbounded case.
  Worth folding into a future pass over that file, not worth its own change.

---

## 0. Architecture Reality Check (refreshed)

Ground truth as of this evaluation — read the code, not the last roadmap:

- **318 recipes** across **11 dish categories** (Breakfast, Salads & Slaws, Soups/Stews/Chilis,
  Casseroles & Bakes, Skillets & Stir-Fries, Grilled & Sheet-Pan, Sandwiches, Desserts, Salsas &
  Dips, Sauces, Marinades) — up from the 41 recipes / 7 categories the previous docs described.
- **7 shell screens**, not 5: Home, Planner, Categories, Recipes, Favorites, **Mike's Favorites**,
  and a full **macro Tracker** (`tracker.js` + 5 supporting modules — food search via Open Food
  Facts, barcode scan, goal calculator, recipe-to-log bridge).
- **`user-recipes.js`** ("My Recipes") lets Mike add his own recipes from the Home hub; they're
  stored in `localStorage` and merged into the same data layer everything else reads, so they
  behave like built-in recipes everywhere (search, planner, favorites, categories).
- **v1's Pillars 1–3 are shipped:** persistent nav (`cookbook-nav.js`), screen wake lock +
  full-screen Cooking Mode (`cookbook.js`), arbitrary 1–12 serving scaling (`scaleQuantity`, now
  wired in, not dead code), app-wide search. The meal planner has grown well past what v1
  described: **Smart Week** (scope-driven 7-day generator), a **Macro Smart Generator** (opt-in
  macro-targeted variant), **batch-prep day suggestion**, meal-completion → **cook log**, and
  **macro history** feeding back into generation.
- ~~**Zero automated verification.**~~ **Superseded.** As of Pillar A + Pillar E phase 1, CI is a
  `verify` job (7 gates at that point) running on pull requests *and* `main`, with `deploy` gated
  behind it — see Pillar E, C-16 for how that job grew. ~~There is still no UI smoke test —
  that remains the open gap.~~ **Resolved 2026-08-02:** `tools/smoke-test.js` is now one of
  `verify`'s 14 blocking gates (Playwright installed ad hoc for that one step, so the repo's
  npm-free footprint is unchanged) — see CLAUDE.md's CI section for the current, authoritative
  gate count and list.

**Implication:** the app is materially ahead of what its own docs described. The risk this round
isn't a missing feature, it's that **the planner's smart features are all pull-based** — Mike has
to open the app and tap a button for any of them to do something. Pillars B and C below target
that directly, per the alignment discussion for this roadmap.

---

## Pillar A — Data & Doc Integrity ✅ (validation script shipped)

**Status:** ✅ **Shipped.** `tools/validate-recipes.js` loads `recipes-data.js` the same way the
browser does (vm-executes it with `window` pointed at the sandbox, no parser dependency) and
checks: unique/slug-shaped `recipe_id`s, required fields, `dish_category` against the known
11-value enum, ingredient `category` against Meat/Dairy/Produce/Pantry, every `COLLECTIONS`
`source_match` actually resolving to a recipe (a `live` collection can't render empty), and
`MIKES_FAVORITES` slugs resolving to real recipes. Wired into `.github/workflows/pages.yml` as a
**hard-fail** gate (per Mike's call) right after the `node --check` step, before the SW regen.

Building it surfaced something CLAUDE.md's data-model section doesn't mention: recipes aren't all
on the classic `serving_2`/`serving_4` ladder — batch-yield items (a whole cheesecake, a
single-tray dessert) author **one** `serving_N` tier matching `native_serving`/`scaling_options`
instead (`cookbook.js`'s `nativeServing()`/`ingredientsFor()`/`macrosFor()` already handle this
generically). The validator requires *at least one* `serving_N` tier rather than specifically 2
and 4, and only enforces macro-equality *across whichever tiers a recipe actually has*. Verified
against a mutated copy of the real data (typo'd `dish_category`, mismatched macro tiers, a bad
ingredient category, a duplicated `recipe_id`) to confirm it actually catches these classes of
bug, not just passes vacuously.

- A CLAUDE.md/ROADMAP.md freshness check folded into the "process rule" above rather than a new
  tool — i.e. discipline, not automation, for now.

**Effort:** Low–Med · **Impact:** Med (protective, not user-visible).

---

## Pillar B — Proactive Scheduling & Reminders ✅ (tier 1 + tier 2 shipped)

### Problem
Every smart feature in the app — Smart Week, the Macro Smart Generator, batch-prep suggestions,
the macro tracker's goal tracking — only acts when Mike opens the app and taps something. Nothing
reaches out to him. There's no backend and no accounts, so this can't be "the app pushes a
notification" in the traditional sense without new infrastructure.

### Approach
This session's environment (Claude Code Remote) already has a scheduling primitive that's
**independent of the app's codebase**: a cron-style trigger can fire into a Claude session on a
schedule and message Mike directly. That's the mechanism this pillar uses — it's automation
*around* the cookbook, not a new app feature.

Two tiers, in order of how soon they're buildable:

1. **"Dumb" reminders (buildable now, no data bridge needed).** A weekly trigger (e.g. Sunday
   evening) that messages Mike a nudge — "plan/batch-prep for the week," "log today's macros if
   you haven't." No awareness of his actual plan or tracker state; a templated prompt.
2. **"Informed" reminders — ✅ shipped as "ask-when-it-fires."** Rather than build a data bridge
   out of `localStorage` (which would risk the "no backend" constraint), the trigger's prompt
   was changed so the weekly check-in **asks Mike a specific question** ("is next week's plan
   set?", "want a fresh Smart Week draft?", "hitting your macro goals lately?") instead of
   guessing at his state or sending a generic blast. If Mike replies, the session uses his actual
   answer to respond usefully (batch-prep timing, recipe suggestions, etc.). Zero new app code,
   zero new infrastructure — the informedness comes from asking, not from reading state
   remotely. A real data-bridge/export/sync mechanism remains **un-built and un-scoped**; revisit
   only if ask-when-it-fires proves insufficient, and still not without a separate go-ahead.

### Acceptance (first slice — tier 1 only)
- A recurring trigger fires on a chosen cadence and delivers a specific, useful reminder message
  (not generic "don't forget to eat healthy" filler).
- No app code changes required to ship this slice.
- Mike can adjust or cancel the cadence without touching code (trigger update/delete).

**Status (2026-12-08): ⏸ Off.** The scheduled task (named "Cookbook Sunday planning check-in", not
"nudge") was turned off on 2026-11-02, and the owner's Sunday week-ahead brief is told to skip the
Cookbook while it is still in development. Owner decision 2026-12-08: no weekly cue for now. The
original shipped note follows for the record.

**Was:** ✅ **Shipped** — a weekly Claude Code Remote trigger ("Cookbook Sunday planning
nudge") fires `0 23 * * 0` (cron, UTC — 18:00 **EST**) and sends a push notification varying its
wording each week, per the acceptance criteria above. Note: the cron clock is a fixed UTC offset,
so it holds 18:00 EST (UTC−5) exactly but drifts to 19:00 during EDT (UTC−4, roughly
mid-March–early November) since cron doesn't observe DST. Not corrected for automatically —
nudge it another hour via `update_trigger` for the summer half of the year if that 1-hour drift
matters.

**Effort:** Low (tier 1) / Med–High (tier 2, blocked on the data-bridge decision).
**Impact:** Med–High.

---

## Pillar C — Smarter, Proactive Meal Planning ✅ (auto-draft + macro-trend bias both shipped)

### Problem
Smart Week and the Macro Smart Generator are Mike's most differentiated features and they're
push-button only — opening Home to an empty planner on a Monday shows silence, not a suggestion.
Macro history is already tracked (`mc-cookbook:mealplan:macrohistory`) but doesn't feed back into
generation automatically.

### Approach (client-side only — no backend needed for any of this)
- **Auto-drafted week on Home.** ✅ **Shipped.** If the planner is empty (and the offer isn't on a
  ~7-day dismissal cooldown), Home now runs the existing Smart Week scoring path automatically
  and surfaces the result as a **draft to review/accept/discard** (Use this week / Regenerate /
  Not now), instead of requiring Mike to find and tap the button first. A UX trigger change on
  top of code that already existed (`smw*` scoring in `cookbook-home.js`), not new generation
  logic. New `mc-cookbook:mealplan:autodraft-dismissed` key backs the cooldown; it clears the
  moment a real plan is built. **Dinners only since 2026-12-08** (owner decision): the draft used the
  planner's "all" scope, so one tap planned 21 meals and a ~160-row grocery list on a fresh phone.
  It now drafts the seven dinners; the planner's scope chips still add breakfast and lunch.
- **Macro-trend bias.** ✅ **Shipped (2026-07-15, via bridge roadmap B2).** Reads
  `mc-cookbook:mealplan:macrohistory` (last 14 days, needs ≥4 days of real data to trust a trend)
  and bumps the Macro Smart Generator's per-day protein target +12g when the trailing average is
  clearly under goal (<85%). Surfaced as a visible reason line ("📈 Trending under on protein
  lately — meals biased +12g") in the Smart Week overlay's Macro-Targeted mode — never silent,
  absent entirely with no real trend to report. Additive with (not a replacement for) B2's
  training-day protein bump on the same target.
- **Pairs with Pillar B:** the shipped weekly check-in already asks whether Mike wants a fresh
  Smart Week draft, which naturally points at this feature — not formally wired together (the
  trigger's question is templated, not aware the auto-draft card exists), but conceptually
  aligned.

### Acceptance
- Opening Home on/after the start of a new week with an empty plan shows a ready-to-review draft,
  not an empty state. ✅
- Accepting a draft behaves like the existing "commit" flow; discarding it clears cleanly with no
  orphaned state. ✅ (verified in a headless-browser pass: accept/regenerate/dismiss/reload/re-empty
  all behave as specified)
- Any macro-trend bias is visible in the UI (a short reason string), not silent. ✅ (the
  Macro-Targeted overlay's trend callout, present only when a real trend is detected)
- No regression to the existing on-demand Smart Week / Macro Smart Generator flows — this adds an
  automatic trigger for the same code path, it doesn't replace manual use. ✅

**Effort:** Med · **Impact:** High (this is the app's most differentiated feature, currently
under-surfaced because it's opt-in only).

---

## Sequenced phases

| Phase | Ticket | Why this order | Effort | Impact |
|------:|--------|----------------|:------:|:------:|
| **1** | ✅ This roadmap + `CLAUDE.md` refresh | Align before building (done as part of this pass) | — | — |
| **2** | ✅ **Pillar B, tier 1** — dumb weekly reminder trigger | No app-code risk, ships immediately, gives fast feedback on whether reminders are actually useful before investing further | Low | Med–High |
| **3** | ✅ **Pillar C** — auto-drafted week | Builds on code that already exists; biggest differentiation payoff | Med | High |
| **4** | ✅ **Pillar B, tier 2** — informed reminders, shipped as "ask-when-it-fires" | Sidesteps the data-bridge question entirely by asking Mike directly instead of reading his state remotely | Low | Med–High |
| **5** | ✅ **Pillar A** — recipe-data validation script | Greenlit alongside Phase 4; hard-fail gate in CI, `tools/validate-recipes.js` | Low–Med | Med |
| **6** | ✅ **Pillar C fast-follow** — macro-trend bias | Shipped via bridge roadmap B2, once real cross-app training signal existed to bias alongside it | Med | Med–High |
| **Backlog** | A real data-bridge/export/sync mechanism for Pillar B | Only if ask-when-it-fires proves insufficient — still requires a separate go-ahead per the "no backend" constraint | Med–High | Med–High |

**Already done (no work):** persistent nav, screen wake lock, Cooking Mode, arbitrary serving
scaling, app-wide search, visual/motion polish (all v1 Pillars 1–4), Smart Week, Macro Smart
Generator, batch-prep suggestion, cook log, macro tracker (goals/food search/barcode scan),
"My Recipes", PWA install + offline service worker + CI regen, favorites store, collections,
design-token system.

## Pillar G — Training-fuel companion (owner decision 2026-12-08)

**Why:** the workout app is in weekly use (synced 2 days before the audit); the Cookbook isn't (0 synced
Cookbook accounts active in 30 days; signed-out use is invisible). The bridge already reads the training
log on the same device without sign-in, since both apps share the `mcross2298.github.io` origin. So the
Cookbook's job is to answer one question for someone who trains: **"what do I eat tonight?"**

**Scope (Cookbook side only — the workout app's "Refuel" link is a later item in that repo):**

| # | Item | Files | Status |
|---|---|---|---|
| G1 | **Refuel pick** — on a day the training log shows a session and no dinner is planned, Home's one suggestion slot shows one dinner sized to the protein still left today, with the reason, and one tap adds it to tonight. Outranks Today/auto-draft/recap only in that case (C-09). | `cookbook-home.js`, `cookbook.css`, `tools/smoke-test.js`, Quick Tour | ✅ |
| G2 | **Your kitchen** — an on-device panel: cooks in the last 30 days, all time, distinct recipes, weeks planned, most-cooked. Derived from `:cooked` and `:mealplan:history`; nothing new stored, nothing sent. | `cookbook-home.js`, `cookbook.css`, `tools/smoke-test.js`, Quick Tour | ✅ |
| G3 | **Recipe standard: a macro panel adds up** — already enforced (`ATWATER_KNOWN`); #183 asks the owner to verify the 8 named recipes against their sources. | `recipes-data.js` (owner-confirmed only) | ⏳ owner |
| G4 | Workout app links to the Refuel pick after a session | 4-Weeks-to-Open- | later |
| G5 | **Today leads Home, every day** (owner decision 2026-12-08, round 3). The Today card renders daily and comes first: today's planned meals with Cook/Log, and when no dinner is planned, a pick sized to the protein left today — "Refuel tonight" on a training day, "Tonight" otherwise. Home becomes a daily answer, not a weekly planner. | `cookbook-home.js`, `tools/smoke-test.js`, Quick Tour | ✅ |
| G6 | **Home trimmed + purpose rewritten.** The draft folds into the This Week card (planning shows once, not twice); the header says what the app is for now; Backup & Restore leaves Home for the 👤 account sheet (which already exports/imports and now shows the last backup), with the stale-backup nudge opening that sheet. Home keeps the full card only if the account sheet can't load. | `cookbook-home.js`, `mc-account.js`, `cookbook.css`, smoke test, Quick Tour | ✅ |
| G7 | **Photos for the top 20 dinners** — the owner shoots them as he cooks; each lands per the photo hand-off rule. Shot list in the tracking issue. | `images/recipes/`, `recipes-data.js` | ⏳ owner |

**Not in scope:** heritage content (added as the owner hands recipes off), sharing (solo), any reminder (no cue).

## Pillar D — Cookbook ↔ Workout data bridge (governed by the joint roadmap)

**Status:** 🔄 In progress — **B0 (foundation & data contract)**, **B1 (cookbook→workout:
meals inform training)**, **B2 (workout→cookbook: training informs meals)**, **B3
(unified "Today" view & reciprocal nav)**, and **B4 (suite UI/UX unification)** shipped
2026-07-15; **B5 (joint launch hardening)**'s session-verifiable half shipped 2026-07-16
— real-device QA and production Supabase reconciliation remain, and only the owner can
close those. Approved 2026-07-15 as a phased,
two-way bridge toward a **joint launch** of the cookbook and 4 Weeks to Open as **two linked
PWAs**. B0 added a pull-only `CONSUME` map to `mc-sync.js` (this app pulls `mc_activity` +
`mc_workout_log_v1` read-only from the workout app; never pushed) and `mc-bridge.js`, the
shared read-only cross-app view. B1 added `cookbook-home.js`'s `mealSnapshot()` — every meal
added to the plan (`addMeal`, `commitSmartWeek`, and the plan-history "Reuse" flow) now
denormalizes `{title, icon, macros}` onto the meal entry itself, since the workout app never
loads `recipes-data.js` and has no other way to resolve a bare `recipe_id`; this is what makes
the workout app's new "Today's Planned Meals" card (in `4-Weeks-to-Open-/mc-macros.js`) able
to show a real title and macros instead of a bare id. Purely additive to the plan's data shape
— no cookbook UI changed, so no Quick Tour update was needed for B1. This resolves the
"real data bridge" open question below: the bridge is the signed-in Supabase sync layer both
apps already share (`user_sync` table, `mc_macros_v1` already reconciled), widened so each app
*pulls* the other's stores read-only. It is **not** a way for a scheduled trigger to read
`localStorage` — that idea stays retired; ask-when-it-fires (Pillar B tier 2) remains the
reminder mechanism.

The full phased plan (B0 foundation/data-contract → B1 cookbook→workout → B2 workout→cookbook
→ B3 unified "Today" view → B4 suite UI/UX → B5 joint launch hardening) lives in the master
repo: **`4-Weeks-to-Open-/cookbook-bridge-roadmap.md`**. Cookbook-side phases (B0 sync-whitelist
widening + `mc-bridge.js`, B2 training-aware Smart Week, B3 Today strip + reciprocal nav, B4
docs) land here in `Mikes-Cookbook` on their own branch; each needs its own executive summary
and owner approval before code, same gate as every phase here.

**B2 shipped (2026-07-15) — training informs meals.** `mc-bridge.js` gained
`likelyTrainingDays()` (a real historical weekday-training pattern from `mc_workout_log_v1`,
not a fabricated future schedule) feeding a protein-up/kcal-lighter bias into both Smart Week's
`smw*` scoring and the Macro Smart Generator's per-day protein target. **Also absorbed the
deferred macro-trend-bias fast-follow** (Pillar C backlog below) into the same
`msgDayProteinGoal()` seam — biasing on real cross-app training signal turned out to be the
natural home for both. The cookbook Home hero also gained a workout-aware nudge (specific line
when trained today or on a real streak, e.g. "Legs today — plan meals that fuel the recovery"),
and the "Past 7 Days" recap card now fuses in workouts completed the same week. All verified
live in headless Chromium against the real app + real recipe data (statistically confirmed
protein bias, Home-nudge branches, recap fusion, and the trend-bias callout's presence/absence).

**B3 shipped (2026-07-15) — unified "Today" view & reciprocal nav.** A real architecture
finding first: the two apps are actually **same-origin** (`mcross2298.github.io`, different
path — not two separate origins as B0 assumed), so same-device `localStorage` and the Supabase
session are already shared by the browser natively; the sync bridge (B0–B2) remains necessary
for cross-device use and isn't made redundant by this. The existing "Today" card
(`renderTodayCard()`) gained a real workout-status badge (`todayWorkoutBadge()`) and now
renders even on a day with a workout logged but no meals planned — previously it returned
`null` in that case, silently dropping the signal. Home's topbar gained a persistent,
reciprocal nav link to the workout app (`.home-workout-btn`), `MARKET:STRIP`/`MARKET:ADD`-gated
the same way the workout app's own cookbook-nav link already is (absolute URL in the standalone
build, relative `../dashboard.html` when mounted in the Rolodex market build) — verified by
running the actual market-build regex transform against the file, confirming clean toggling.
Sign-in continuity across the new link needed zero extra code, per the same-origin finding.

**B4 shipped (2026-07-15) — suite UI/UX unification.** An audit-first pass: checked what
already existed before building, and found two real parity gaps plus one real defect rather
than doing a purely cosmetic pass. This app had **no install-prompt mechanism at all** —
`mc-install.js` (fully app-agnostic) ported byte-identical from the workout repo and wired into
`mc-account.js`'s new Install section. Also had **no ambient sync-status indicator** — the
workout app's persistent "☁️ Backed up · Nm ago" line on Home had no cookbook equivalent;
`mc-backup-status.js` ported too, but adapted at the shared-module level first: the original
cached its target element once at load, which would have gone stale after this app's very first
Home re-render (this is a hub-and-spoke SPA that rebuilds Home's whole DOM on every visit) — now
re-queries the DOM on every `render()` call, plus a new `refresh()` hook this app calls
immediately after each Home render instead of waiting up to 15s for the interval. **A real
defect found and fixed:** the new `.home-workout-btn` from B3 silently overlapped the
pre-existing `.home-account-btn` at the identical position — since the account button mounts
after it in Home's render order, it fully occluded the workout-nav icon. Moved to its own slot,
verified via an actual bounding-rect check in headless Chromium. Sign-in copy is now symmetric
in both directions (this app's copy already mentioned the workout app; the workout app's own
copy didn't mention this one — now it does). `quick-tour-overview.html` gained an explicit
suite-framing sentence and stat chip (previously the workout app was only ever mentioned
feature-by-feature); fixed a stale recipe count noticed in the same paragraph (144 → 318).

**B5 shipped (2026-07-16) — joint launch hardening, session-verifiable half.** `mc-sync.js`
gained a `module.exports` hook (before its `window.__mcSync`/`MC_SB` guards, exploiting that
the merge functions are hoisted `function` declarations further down the same closure) so
`tools/test-mc-sync-merge.js` can regression-test the real merge logic — `mergeMacros`,
`mergePlan`, `mergeStringSet`, `mergeHistoryBySavedAt`, `mergeArrayByField`,
`mergeCookedByRecipe` — via a `vm`-sandboxed real file, not a duplicated copy. A real CI gap
was found: this repo never ran `test-mc-bridge.js` at all (no copy of the file even existed
here, despite this repo owning a byte-identical `mc-bridge.js`) and neither repo's CI ran
either bridge test before now — both fixed, both test files now blocking steps in
`pages.yml`. A full cross-app QA loop was verified headlessly end-to-end for the first time
(prior phases were each tested in isolation) — seeded workout activity into this app and
confirmed the Home Today card's workout-badge-with-zero-planned-meals path (the exact B3 fix)
renders correctly, cross-checked against `MCBridge.todaysWorkout()` directly, zero console
errors. Offline behavior verified live in headless Chromium: kill the network, reload, the
shell **and** the bridge modules still work from the SW cache. `mc-export.js` reconfirmed to
already exclude the CONSUME-only workout stores (`mc_activity`, `mc_workout_log_v1`) from both
export and import, zero code changes needed — one-writer-per-store holds through a manual
backup round-trip too. **Not done, and can't be from a headless session:** the real-device QA
matrix (iOS Safari, Android Chrome, installed-PWA mode) and confirming actual Supabase row
reconciliation across two signed-in physical devices. Full breakdown in
`4-Weeks-to-Open-/cookbook-bridge-roadmap.md`'s B5 section.

**Effort:** Med–High (phased) · **Impact:** High (this is the joint-launch product).

## Pillar E — Cookbook-interior waste audit (findings C-01 – C-15)

**Source:** a Lean Six Sigma waste audit of this repo's interior, 2026-07-31, weighted to the
cook's own value stream. Distinct from the 2026-07-21 suite-level audit (`W-01`–`W-23`, of which
`LS-1` and `LS-4` shipped here) — that one measured the cookbook from the outside as the small
side of a two-app suite and never opened `cookbook-home.js` or walked the cook's journey.
16 findings: 4 high, 9 medium, 3 low — C-16 was found while watching phase 1's own PR.
All six phases are shipped (C-01 – C-16).

### Phase 1 ✅ (shipped 2026-07-31) — the findings that were broken for a real cook

- **C-01 · Two backup systems, incompatible formats.** The app shipped two complete backup
  implementations, both reachable from Home, both writing `mikes-cookbook-backup-<date>.json`
  stamped `app:"mikes-cookbook"`. Neither could read the other's files: the account-sheet file
  was rejected outright by Home's importer (no `version` field), and the Home file was *accepted*
  by the account-sheet importer and silently corrupted — it `JSON.stringify`-ed values that were
  already JSON strings, so favorites restored as the string `"[\"a\",\"b\"]"`. Reproduced, not
  inferred. Consolidated into `mc-export.js`; `cookbook-home.js` keeps only thin adapters and its
  `confirm()` step. **Found while fixing:** the old `mc-export.js` also corrupted bare-string
  stores round-tripping its *own* file — `:lastBackupAt` (ISO stamp) and
  `:mealplan:recap-dismissed` (week key) aren't JSON, so parse-then-stringify re-quoted them.
  Format v2 therefore stores **raw localStorage strings**, the only round trip correct for every
  store. v1 and unversioned legacy files still import, so no backup already on a phone is
  orphaned.
- **C-03 · Home's backup omitted the entire macro tracker.** It prefix-scanned `mc-cookbook:`
  and the tracker is deliberately `mc_macros_v1`. Fixed by the consolidation (this is why
  `mc-export.js` was the copy to keep); card copy now names the tracker.
- **C-02 · Favorites and pantry never synced.** Neither was in `mc-sync.js`'s `STORES`, so a
  signed-in cook watching "☁️ Backed up · 2m ago" wasn't having their hearts backed up. Both are
  `Array.from(Set)` id lists, so the existing `stringSet` union strategy applied unchanged. The
  still-excluded stores (`:photos`, `:timecheck`, and the device-local preferences) now carry
  written reasons in the file so the omissions read as decisions. `:timecheck` specifically needs
  a `ts` field on the store before it can sync honestly — logged below.

- **C-16 · CI never ran on pull requests** — found while watching this phase's own PR, not in the
  original audit sweep. `pages.yml` triggered on `push: branches: ["main"]` alone, so a PR got
  **zero checks**: all six gates fired only on the merge commit, by which point a failure was
  already live on the production origin. The gates were real, they just ran one step too late to
  protect anything. Split into `verify` (7 gates, runs on pull requests **and** `main`) and
  `deploy` (`needs: verify`, gated to `main`, never runs from a PR branch). `build-sw.py --check`
  was promoted to a real gate in the process — the deploy job regenerates `sw.js` anyway, so a
  stale precache list had never been able to fail anything, and on a PR it's the only signal that
  a new top-level asset was never wired in. This is the developer stream's counterpart to C-01:
  a safety net that existed but wasn't positioned where it could catch a fall.

**Verification:** `tools/test-mc-export.js` (new, 39 assertions, blocking CI step) pins the format
contract — round trip, both legacy shapes, every rejection path, and the exact C-01 corruption.
`tools/test-mc-sync-merge.js` gained favorites/pantry conflict fixtures plus a source-level
assertion on `STORES` membership, since the merge logic was never the problem — the whitelist was.
The whole flow was then driven end-to-end in headless Chromium against the real app: export from
Home's card, wipe the device, re-import, and confirm the app reads real arrays back (20/20).

**Not verified from this session:** actual Supabase row reconciliation for the two newly-synced
stores across two signed-in physical devices — same owner-only gate B5 documented.

### Phase 2 ✅ (shipped 2026-08-01) — stop the drift, reach every recipe

- **C-11 · The docs described an app that no longer existed.** CLAUDE.md and ROADMAP.md said
  160 recipes and quick-tour.html said 144; there were **318**. CLAUDE.md also had
  `cookbook-home.js` at "~140 KB, ~3.2k lines" (220 KB / 4.9k), `recipes-data.js` at "~600 KB"
  (1.04 MB), `cookbook.css` at "~50 KB" (108 KB), the service worker as network-first two rounds
  after LS-4 made it stale-while-revalidate, and "there is **no bottom tab bar**" while
  `index.html` shipped one. **README.txt was the worst of it** — it still described a three-tab
  shell (Home · Recipes · Favorites) that hasn't existed for several releases, and put Two Meals
  a Day at 10 recipes (41). All corrected, and README.txt rewritten against the real code.
  The durable half is **`tools/check-docs.js`** (new, blocking CI gate): counts checked exactly,
  file sizes with a ±20% tolerance so normal churn doesn't fail CI, and structural claims checked
  *against the source they describe* — the "no bottom tab bar" line fails only while
  `index.html` actually has a `.tab-bar`, so it stays correct if the app changes. Mutation-tested
  against five seeded drifts: four caught, and the deliberately-small size drift correctly passed.
  The repo's answer to doc drift until now was the "process rule" — discipline. Discipline is what
  produced the numbers above; `build-sw.py --check` already proved the automated version of this
  idea works for the precache list.
- **C-10 · Ten recipes were unreachable from the Recipes browse path.** Four sources
  (*Eating Healthy Mag* 5, *Simple High-Protein Recipes* 3, *Family Recipes* 1,
  *Clean Eat Guide* 1) had recipes but no collection, so they could only be found via Categories
  or search — never from the collection cards Home points at. *Family Recipes* was the sharpest
  case: a single handed-down lasagna, in the app whose whole premise is hand-me-downs, with no way
  to browse to it. **Provenance was deliberately not rewritten** — re-`source`ing those recipes
  into an existing collection would have been a one-line fix and would have destroyed where they
  actually came from — so each origin got its own card, including the two holding one recipe
  today. `validate-recipes.js` now checks **both** directions (an empty collection *and* a
  stranded recipe); mutation-tested by deleting a collection and confirming it fails.
- **C-12 · Eleven stores were undocumented; fourteen writers swallowed quota failures.** All
  eleven are now in CLAUDE.md's state section. **Correction to the audit's own claim:**
  `mc-cookbook:photos` was described as uncapped *and* silent — only the first half was right.
  Each image was already downscaled and a failed write already alerted; what was missing was a
  ceiling on *how many* recipes could hold a cover photo (318 possible, against a 5–10 MB shared
  quota). `MAX_RECIPE_PHOTOS = 24` applies the cook log's own evict-oldest pattern. The real
  silent-failure finding was elsewhere: fourteen `try { setItem } catch (e) {}` blocks in
  `cookbook-home.js` — favorites, plan, grocery, cook log, pantry, history — meaning a full quota
  looked like changes just not saving. All routed through one `writeStore()` helper that keeps the
  swallow (correct — a full disk shouldn't throw a cook out of a recipe) but surfaces one toast
  per session.

**Verification:** every gate green, plus a live headless-Chromium pass (15/15): all four new
collection cards render on the Recipes screen, each collection page lists exactly its recipes, all
318 recipes resolve to a live collection, a formerly-orphaned recipe opens and renders, and a
simulated `QuotaExceededError` produces exactly one visible toast — not zero, and not one per
write.

### Phase 3 ✅ (shipped 2026-08-01) — stop maintaining the same code twice

- **C-04 · Three near-verbatim week generators → one.** `smw*` (Balanced), `msg*` (Macro-Targeted)
  and `tcw*` (Time Check) were three implementations of one algorithm: same eligible pool, same
  `excludeId` filter, same `SMW_HARD_EXCLUDE_DAYS` freshness filter with the same fallback, same
  argmax loop. Time Check already called Balanced's own scorer — that's what proved the seam was
  there. Now one `wkPickForSlot` + `wkGenerateWeek` + `wkRegenerateSlot`, with the three biases
  declared in a `WEEK_MODES` table (`prepare` / `skipDay` / `narrow` / `score` / `track`).
  **A deliberate asymmetry was preserved, not "fixed":** Time Check passes no `dayBias`, so it has
  never had Balanced's training-day protein bias. Changing that is a product decision.
  **Honest accounting:** this removed **31 code lines**, not the ~235 the audit projected. That
  estimate counted the whole 375-line span, most of which was genuinely mode-specific logic
  (`msgMacroFit`, `msgDayConsumed`, `macroTrendBias`, `smwTrainBias`, the scorers) that had to
  stay. The real win is structural — 9 functions became 3 plus a declarative table, so a fix to
  repeat-avoidance or seasonality now lands in one place instead of up to three.
- **C-07 · The recipe card was maintained twice.** ~300 duplicated lines per file: a byte-identical
  121-line icon-SVG table, `CARD_PATTERNS`, `clampAccent` (triplicated — `cookbook.js` too),
  `rgbFromHex`, `hashStr`, `cardPatternFor`, `cardSheenDelay`, `macroStatsHtml`, and the card
  itself — which had **already drifted**: collection pages had grown a user-recipe delete control
  while the shell had grown a pantry badge, serving override, owner double-tap curation and a
  favorites-screen removal path. New `mc-cards.js` (one card, per-call `opts` for what a card
  shows + `configure(hooks)` for how a page behaves) and `mc-fav.js` (the favorites store, which
  `CLAUDE.md` already described as `window.MCFav` even though two of the three files never used
  it). `cookbook-home.js` 4,953 → 4,662 lines; `collection.js` 629 → 377 (−40%).

**Verification — this phase was the riskiest so far, so both halves were proved, not argued:**

- **C-04, golden-output diff.** Generation carries deliberate `Math.random` jitter, so a seeded
  PRNG made it comparable. A harness captured **54 cases / 600 grid cells** (3 modes × 3 state
  variants × 6 scopes, plus regenerate calls and the macro-fit readout) from the *pre-refactor*
  code, seeding every input the scorers read — cook log, favorites, macro goals, macro history,
  and a stubbed training pattern. Two baseline runs were byte-identical first, so the comparison
  meant something. Post-refactor output: **byte-identical across all 54 cases.**
- **C-07, DOM snapshot diff.** 13 card-rendering surfaces captured before and after (shell
  Recipes / Favorites / Mike's / Categories / category detail / Low-shopping filter / Home, four
  collection pages, and both heart-tap paths, which behave differently by design). **12 of 13
  byte-identical.** The 13th, Home, differs *run-to-run on identical code* — the For You
  carousel's own jitter — confirmed with a control run; masking the carousel makes Home identical
  too.
- The C-04 golden set was re-run **after** the card extraction and still matched, so the two
  changes don't interact.
- Every writer's assumption was checked against real source rather than inferred: a first draft of
  `mc-cards.js` written from memory got `clampAccent`, `macroStatsHtml`, `recipeIconHtml`,
  `rgbFromHex`, `hashStr` and `CARD_PATTERNS` **all wrong**, and `recipeIconHtml` turned out to
  depend on a 121-line SVG table that wasn't in the plan. The shipped file moves the real bytes.

### Phase 4 ✅ (shipped 2026-08-01) — one decision instead of four

- **C-05 · Four ways to fill a week became one.** The Plan pane had two sibling buttons — *✨ Smart
  Week* and *⏱️ Time Check* — and Smart Week carried its own Balanced/Macro-Targeted toggle on top.
  Four entry points, one `{day, slot, id}` grid, and the choice was **irreversible in the UI**:
  seeing a Balanced week and wondering what Time Check would give meant cancelling out and starting
  from a different button. Now one *✨ Plan my week* button opens one overlay whose bias is a chip
  row (**Balanced · Macro · Time**) that regenerates in place — the cook picks *after* there's a
  result to compare. Macro still only appears with real goals set. Time keeps its day-budget quiz,
  shown inline until a day is assigned, with an "‹ Adjust days" way back; assignments still persist.
  The two overlays also carried a near-identical ~60-line day-grid renderer — now `pwDayBlocks`.
- **C-09 · Home ranks instead of stacking.** At most one nudge banner (tour ▸ stale-backup) and at
  most one suggestion card (Today ▸ auto-draft ▸ recap). Each was appended independently before.

**Verification (23/23 in headless Chromium):** every bias chip renders and regenerates in place
without opening a second overlay; Macro shows its per-day protein readout and is absent without
goals; Time gates "Generate" until a day is assigned, produces a grid covering only assigned days,
returns to the quiz, and persists buckets; committing writes a plan whose meals carry the roadmap-B1
bridge snapshot.

**A note on how C-09 was verified, because the first attempt was wrong.** The initial test asserted
"≤1 nudge, ≤1 suggestion" and passed — but a control run against the *pre-change* code passed too,
so it proved nothing. The scenario couldn't stack: `hasCookData()` needs favorites or a plan (the
cook log alone doesn't count), and the recap card **only renders on Sunday or Monday** — the test
ran on a Saturday. Rebuilt with favorites seeded, a meal planned for today, and `Date` pinned to a
Monday before any app script runs, the pre-change code produces **2 banners and 2 cards** and the
post-change code produces **1 and 1**. That is the assertion that ships.

**Screen rationalization — decided 2026-08-01, and the audit's own recommendation changed.** The
audit proposed 7→5: merge Categories + Recipes into one faceted Browse, *and* fold Mike's Favorites
into Favorites. Reading the code changed that call, and the owner agreed:

- **Categories + Recipes merged ✅ (7 → 6 screens).** These were two top-level screens over the same
  318 recipes, and the Recipes screen **already carried every dish category as a filter chip** — so
  Categories was a second, prettier door to a facet that already lived there. One **Browse** screen
  now, with a taxonomy switch (*By collection* / *By dish type*); tapping a dish-type card sets the
  category facet instead of navigating. Both taxonomies collapse to the same result grid the moment
  a search or facet is active, so the switch hides rather than sitting there doing nothing.
  `#categories` still resolves as a deep link (`SCREEN_ALIASES`) and lands on *By dish type*. Home's
  Explore section drops from two modules to one.
- **Mike's Favorites kept ❌ (not merged).** The audit called for folding it in; that was a call made
  at a distance. It holds 11 curated recipes, hosts the owner publishing toolbar, and is the app's
  editorial voice — "recipes Mike has actually made and loved" — which is plausibly what makes the
  cookbook read as authored rather than generic for the joint launch. Against that, the waste it
  represents is ~25 lines of render code and one Home module. Poor trade. The ⭐ "Mike's pick" badge
  in `mc-cards.js` already surfaces his picks on every card app-wide, so his taste reads across the
  app whether or not the screen exists.

**Verification (15/15 headless):** Home offers one Browse module and no Categories module while
keeping Mike's Favorites; the taxonomy switch shows both axes; *By dish type* renders all 11
category cards; tapping one filters in place without navigating; the switch hides once a facet is
active; `#screen-categories` no longer exists; the `#categories` deep link still works and lands on
the dish-type view; app-wide search still works; Mike's Favorites still renders. Phase 4's own 23
assertions were re-run and still pass.

**`tools/check-docs.js` gained three assertions** while fixing the docs for this, because the Quick
Tour turned out to be independently stale again — it claimed "5 live collections · 9 categories"
against a real 13 and 11. Both counts are now gated, plus a structural check that CLAUDE.md's
shell screen-count matches the number of `<section class="screen">` panels `index.html` ships. All
three mutation-tested.

### Phase 5 ✅ (shipped 2026-08-01) — measure first, then split where there's actually a seam

- **C-06 · `recipes-data.js`: measured, and left alone.** The audit extrapolated "28 ms here × 5 ≈
  140 ms on a phone" from a Node `new Function()` compile — which is not how a browser loads a
  script (V8 lazily compiles, and a mark at the top of the file measures execution *after* parse,
  missing it entirely). Measured properly instead, with CDP CPU throttling and an A/B against the
  same page with the file stubbed to an empty array:

  | CPU | page | parse+exec | file's cost to DOMContentLoaded |
  |---|---|---:|---:|
  | 1× | index.html | 27 ms | 81 ms |
  | 4× | index.html | 45 ms | 136 ms |
  | 6× | index.html | 69 ms | 244 ms |
  | 4× | recipe.html | 41 ms | 73 ms |
  | 6× | recipe.html | 48 ms | 73 ms |

  4× ≈ a good mid-range Android, 6× ≈ a slow one. **Decision: do not split.** Three reasons. The
  shell genuinely needs all 318 recipes — app-wide search, Smart Week generation, Browse's
  taxonomies and favorites all iterate the whole set, so a per-collection split would defer the
  load and then pull everything back on the first search. `recipe.html` — the case the audit called
  out as most wasteful — turns out to be the *cheapest* at a flat ~73 ms, because it parses the
  data and uses one record. And the service worker serves it cache-first, so the download is once
  per deploy; only the parse recurs. A one-line `window.__mcBoot` instrument now ships on all three
  pages so a **real** device number can be read from a console rather than modelled — that was the
  audit's own acceptance criterion and it's now satisfiable.
- **C-08 · Split `cookbook-home.js` — but not where the audit said.** The audit named the planner
  as "the first and cleanest extraction: ~1,500 contiguous lines that only `setTab()` calls into."
  Measuring the coupling before moving anything showed that's wrong: the planner region references
  **66** names defined elsewhere in the file. Extracting it would have replaced one big file with
  one big file plus a 66-entry context object. **Contiguous is not separable.** The dependency
  counts across candidate regions:

  | region | lines | needs from outside | hands back |
  |---|---:|---:|---:|
  | Planner + overlays | 1,347 | **66** | 12 |
  | "For You" carousel | 247 | 36 | 1 |
  | Grocery quantity math | 257 | **5** | 6 |
  | Add-recipe form | 233 | **6** | 1 |

  The bottom two moved: **`mc-grocery.js`** (quantity parsing/summing/pretty-printing, purchase
  units, and the ingredient-identity keying the grocery merge *and* Smart Week's overlap scoring
  both read) and **`mc-recipe-form.js`**. `cookbook-home.js` 4,615 → 4,183 lines, 230 → 208
  top-level functions. The planner stays put, with the reason written into `CLAUDE.md` so the next
  pass doesn't re-litigate it.

**Verification (20/20 headless):** the quantity math is checked against exact expectations
(`"1 1/2"` → 1.5, `"3/4"` → 0.75, `"to taste"` → null so it's listed rather than summed, and
plural/singular merge-names collapsing together); the Grocery tab still builds aisle-grouped rows
from a real plan; the ingredient keys still feed Plan my week; the Add Recipe form opens, populates
its category dropdown from `CATEGORY_ORDER`, saves to `mc-cookbook:userrecipes`, and the saved
recipe appears in the live data layer. Two new top-level assets → SW regenerated, cache **v26**.

*(One note on that run: three assertions failed at first and it was the harness, not the code — it
was filling the form by guessing at placeholder text. Confirmed by reading the real validation path
rather than assuming a regression.)*

### Phase 6 ✅ (shipped 2026-08-02) — hygiene

- **C-13 · Photo-precedence note.** `mc-cards.js`'s `photoFor(r)` is the one resolution chain
  every photo surface (cards, `recipe.html`'s hero, the eyebrow cover widget) must stay on — but
  the function itself carried no comment stating the precedence, only CLAUDE.md did. Added
  directly above the function: authored `r.photo` > explicit cover > most-recent cook-log photo
  > none.
- **C-14 · Migration expiry date.** `mc-cookbook:tracker:v1`'s one-time migration
  (`tracker-store.js`'s `migrateOldKey()`) had no removal date, just "slated for removal." It
  shipped 2026-07-08 (Phase 1.2, the `mc_macros_v1` unification); dated the removal window in the
  file's header comment and in CLAUDE.md — safe to delete `migrateOldKey()`/`OLD_KEY` on or after
  2027-01-08 (six months, conservative for a no-analytics app to be sure a returning cook has
  loaded it at least once since the rename).
- **C-15 · Dead CSS classes.** The audit estimated 13; a real dependency check (every class
  selector in `cookbook.css` grepped against every `*.js`/`*.html` reference, then hand-verified
  against the current markup to rule out false positives) found **18** with zero live reference,
  each superseded by a rename that never got its old CSS cleaned up: `home-header` /
  `home-eyebrow` / `home-title` / `home-tagline` (→ the `home-hero*` family), `home-section-head` /
  `home-section-link` (no replacement found — feature removed), `collection-head` /
  `collection-name` / `collection-count` (→ `col-*`), `browse-chips` / `filter-chips` (→
  `recipe-filter-bar` / `pantry-filter-toggle`), `card-grid` (unreferenced — the one "hit" during
  detection was the substring "multi-card-grid" inside a code comment, not a class use),
  `rc-last-cooked` (→ the `rc-stat` family), `r-photo-img` / `r-photo-edit` / `r-photo-remove`
  (→ `r-hero-img` / `r-hero-edit` / `r-hero-remove`, once the hero-photo work in CI initiative 3
  replaced the old eyebrow-tag cover photo), `plan-time-btn` and `bwq-body` (plus `bwq-body`'s
  three now-orphaned descendant rules) — not superseded, just never wired to any element. Honest
  accounting per this repo's own convention (see C-04's note above): the audit's estimate was off
  by 5, not a contradiction of the finding. 2,692 → 2,583 lines in `cookbook.css`, brace-balance
  and full-repo reference-check both clean after removal.
- **`/favicon.ico`.** Rather than add a new binary asset (which would need an SW precache bump),
  every page's `<head>` now also declares `<link rel="icon" href="icon.svg" type="image/svg+xml">`
  — reusing the icon the manifest and apple-touch-icon already point at. `icon.svg` was already
  precached, so `tools/build-sw.py --check` stayed green with no version bump needed.

**Verification:** `cookbook.css` open/close brace counts match (716/716) after every removal: none
of the 18 classes has any remaining selector in the file, and a full-repo grep confirms zero
surviving references in any `*.js`/`*.html`. No visual regression is possible for classes that were
never applied to a live element to begin with.

**Effort:** Phase 1 Low, Phase 2 Low · **Impact:** Critical (phase 1, disaster recovery) then High
(phase 2 — doc drift is the developer stream's highest-frequency waste, and it now can't recur
silently).

### Phase 7 ✅ (shipped 2026-08-30) — VOC/VOA Kaizen audit, Waves 5–6: kitchen ergonomics

**Source:** the 2026-08-30 VOC/VOA Kaizen audit — a separate, later exercise than Pillar E's own
2026-07-31 waste audit above, this one driving all five repos of the fleet (this cookbook plus the
workout app and the two finance apps) in a real browser at 390px and 320px, then handing each
repo a numbered sequence of "waves." Waves 0–4 belong to the workout repo, 5–8 to this one, 9–16 to
the finance pair; this phase covers Waves 5–6, the initiatives tagged `C-I1`–`C-I5` in that audit
(a distinct numbering from this pillar's own `C-01`–`C-16` findings above — same letter, different
audit, kept as the source names them). Wave 8 (the a11y CI gate itself) and the rest are tracked in
`4-Weeks-to-Open-`'s `MASTER_ROADMAP_VOC_VOA_KAIZEN.md`, the authoritative copy.

The audit's headline finding for this repo: of the fleet's four pushable apps, the cookbook is the
one used with the worst hands (kitchen, grease, divided attention) and carries the *least*
ergonomic enforcement — 0 of 14 blocking CI gates measure a touch target, a contrast ratio, or a
viewport width, versus 100% route coverage on both seated desk-use finance apps. **Closed by Wave
8 below**, which adds a 15th gate that measures exactly the first of those three. Wave 5's own
content was to document that inversion, not to invent a fix for it — a re-walk of `quick-tour.html`
and a fresh offline reload both came back clean (the tour's 12 slides all render, matching
`SLIDES`; a cold-cache reload still painted the app shell), so nothing there needed a code change.
Wave 6 is the fix, scoped to the specific controls the audit measured under the 44px touch floor:

- **C-I2 · Cooking Mode ergonomic refit.** Counter Mode exists specifically because this screen is
  read at arm's length in bad light with wet or greasy hands — and three of its own top-bar
  controls measured under the floor anyway: `.cook-exit` (53×18), `.cook-voice-btn` (40×32), and
  `.cook-counter-btn` — the daylight toggle itself — at 32×32. Extended the invisible-floor pattern
  Phase 3 already established for `.cook-font-btn` (a centered 44×44 `::before`, real visual size
  untouched) to all three; the 16px+ clearance each already has from its nearest sibling in
  `.cook-top`'s flex row (confirmed by measuring the actual gaps, not assumed) means none of the
  three new floors overlaps another and steals its neighbor's edge taps.
- **C-I5 · High-frequency card controls.** `.fav-toggle` and `.plan-toggle` render through the one
  shared `mc-cards.js`, so one fix reaches every card surface (shell, collection pages, Favorites).
  Both measured 34×34 on cards. They're stacked 40px apart center-to-center, so a full 44×44 floor
  on each would have overlapped by 4px and let one button steal the other's edge taps — the same
  failure mode Phase 3's own comment warned about for the 2/4 serving toggle. Capped both to 40px
  tall (touching, not overlapping) while staying the full 44px wide, since nothing flanks them
  horizontally. The header pills (`.r-fav` / `.r-plan`) were already excluded by Phase 3 and stay
  excluded — they're a comfortable static 38px pill, not a compact absolutely-positioned icon.
- **The serving stepper.** Also 40×40 and already covered by Phase 3's invisible floor, but the
  audit called it out by name as "the most-tapped control during actual cooking," and unlike the
  Cooking Mode cluster it has genuine room: the count display between the two buttons is
  `flex: 1` and simply absorbs whatever width the buttons stop using. Bumped `.serving-step` to a
  real 44×44 (not just an invisible floor) rather than leave the fleet's highest-frequency control
  behind a trick when a straightforward fix was free.
- **A regression caught before it shipped, not after.** The first pass added
  `.fav-toggle:not(.r-fav) { position: relative; }` alongside the new `::before` rule, following
  the letter of Phase 3's pattern without checking that `.fav-toggle` already declares
  `position: absolute` on its own — the `:not()` selector's extra specificity let the new rule
  silently override that and knock the heart out of its corner. Caught by screenshotting the real
  Browse screen before and after in headless Chromium and comparing them side by side, not by
  reasoning about the CSS; the two toggles don't need `position: relative` at all, since an
  `absolute`-positioned element already anchors its own `::before`. Left as a comment on the fixed
  rule so the same mistake isn't repeated the next time a control gets this treatment.

**Verification:** `tools/smoke-test.js` (40 assertions, including `?cook=1` opening Cooking Mode,
the counter-mode toggle, and card rendering) passes unchanged before and after. `cookbook.css`
brace-balance holds (717/717). No JS, data, or service-worker files touched, so
`tools/check-docs.js`, `tools/build-sw.py --check`, and `tools/build-data.js --check` all stayed
green with nothing to regenerate — this phase is CSS-only.

**Not done in this phase — carried to later waves:** `C-I1` (the cookbook's first accessibility
gate, so this fix stays enforced instead of silently regressing — that's Wave 8), `C-I3` (vendoring
the Supabase SDK so cold offline sign-in stops depending on a CDN the service worker can't
precache), and `C-I4` (a `features.js`-style registry plus a tour-coverage `--check`, mirrored from
the finance apps' pattern). All three are effort M, none is blocked by this phase's changes, and
none is invented here per the same "don't pad a wave with unrelated work" discipline the source
audit itself calls out for Wave 1.

**Effort:** Small (reused an existing CSS pattern; no new mechanism). **Impact:** High — the
controls fixed are the ones tapped most often, in the one screen this app's kitchen-use positioning
depends on, with zero risk to any other surface (the touch-floor changes are additive and pass the
existing smoke suite unchanged).

### Phase 8 ✅ (shipped 2026-08-30) — VOC/VOA Kaizen audit, Waves 7–8: the silent write path and the first a11y gate

**Wave 7 — "no search defect found; the real content is the quota path."** The audit's own framing
for this wave explicitly ruled out re-litigating search (already fixed, CI initiative 4) and pointed
at a specific, narrower gap instead. Audit C-12 (Phase 4 above) had already fixed *silent* full-quota
writes on the shell — `MCFav.onWriteFail` / `MCTimers.onWriteFail` wired to a one-toast-per-session
warning — but only on `cookbook-home.js`. `recipe.html` (`cookbook.js`) and `collection.html`
(`collection.js`) both toggle favorites through the same `mc-fav.js`, and `recipe.html`'s Cooking
Mode is where the app's kitchen timers actually get started, yet neither page ever set the hook:
`mc-fav.js`'s own header comment said as much — *"pages that don't set it behave exactly as they
always did"* — which, read plainly, meant a full quota on either page failed exactly as silently as
the pre-C-12 shell did. Fixed by giving each page the identical one-shot `warnStorageFull()` its own
existing `toast()` helper already supported, and wiring `MCFav.onWriteFail` / `MCTimers.onWriteFail`
in each page's init — same fix, same shape, two more places it was missing. `mc-fav.js`'s header
comment now says all three hosts wire it, rather than describing the pre-fix gap as still current.

**Verification, not assumption:** `tools/smoke-test.js` gained two new checks — monkeypatch
`Storage.prototype.setItem` to throw `QuotaExceededError` on the `mc-cookbook:favorites` key, tap
the heart on `recipe.html`'s `.r-fav` and on a `collection.html` card, and assert the storage-full
toast actually renders. Confirmed these fail on the pre-fix tree (stashed the JS changes, reran —
both new checks failed exactly as expected) before restoring the fix, the same fail-then-pass
discipline Wave 8's own instruction asks for on its own gate below.

**Wave 8 — "the cookbook's first accessibility gate, with Cooking Mode as an explicit route."**
`tools/check-a11y.mjs`, loosely ported from Cross-Household-'s script of the same name (initiative
C-I1). Two deliberate departures from a literal port, both explained in the script's own header:

- **Touch targets only, no contrast check.** The source audit's own "Method & limits" section says
  outright that a session like this one runs in a sandbox with webfonts blocked at the browser
  level, and *"no contrast or visual ratchet was re-baselined here, and none should be."* Building
  and tuning a contrast gate in exactly that kind of sandbox, then shipping it as if verified,
  would be the opposite of this repo's own "measure, don't assume" standard — the numbers could
  look clean here and still be wrong against the real CI runner. Touch targets are unaffected (they
  come from explicit CSS px, not font metrics), so they're gated now; contrast is left as an
  explicitly-named follow-up rather than silently dropped.
- **A ratchet, not zero-tolerance — same shape as `tools/test-mc-units.js`'s fragmentation count.**
  A comprehensive first pass across the shell's six screens plus every standalone page found **84**
  controls under the 44px floor — far more than waves 6/7 touched: shell topbar icons, the planner's
  segmented toggles, Browse's category chips, the tracker's own icon row, both Quick Tour pages'
  nav dots and jump chips, and more. Fixing all of it is a separate, much larger effort than what
  waves 6–8 scoped, and a gate that immediately fails on 84 pre-existing findings unrelated to this
  work would either block unrelated PRs or get disabled — neither protects anything. `KNOWN_FAILURES
  = 84` records today's count as a ceiling: the gate fails only when a **new** control regresses
  under the floor, and may only improve (lower the constant) from here, mirroring the exact ratchet
  shape `mc-units.js`'s corpus-fragmentation count already established in this repo.

**The measurement problem a literal port would have had.** A raw `el.getBoundingClientRect()` is
the wrong measurement for this codebase specifically: `cookbook.css`'s own Phase 3 pass (and Wave
6 above) already gives the serving stepper, Cooking Mode's exit/font/voice/daylight buttons, and
the card heart/plan-toggle pair a real 44px+ hit area via a centered, invisible `::before` —
*visual* size deliberately unchanged. A gate that only read the real element's box would report
every one of those as broken the day it landed: a false failure on a control that was already
fixed, which is worse than no gate at all (the source audit's own W-I4 finding, about a green gate
measuring the wrong thing, is the mirror image of this — here a naive gate would be *red* for the
wrong reason). So a control's effective size is computed as `max(its own box, its ::before's
rendered box)` when that `::before` has real content and `position: absolute` — exactly what the
CSS pattern produces — rather than a hand-maintained per-selector exemption list that would drift
out of sync the next time a control gets the same treatment. One exemption remains, and it's
numeric rather than name-based on purpose: the card heart/plan-toggle pair's intentional 40px-tall
cap (Wave 6 — a full 44 on each would overlap its stacked sibling) is only exempted when it
actually measures `height >= 40 && width >= 44`, so a regression back to the pre-Wave-6 shape
(34×34, no floor at all) still fails rather than being masked by matching the same class name.

**Proven to have teeth before landing, per the wave's own instruction:** ran the gate against the
pre-Wave-6 `cookbook.css` (the commit before Wave 6's PR) and confirmed it reports **88** failures
— over the ceiling, correctly catching `.cook-exit` / `.cook-voice-btn` / `.cook-counter-btn`
newly under the floor and the card `.plan-toggle` losing its exemption because it no longer has a
floor at all — then restored the current tree, where it reports exactly **84**, at the ceiling.

**Not done in this phase:** the 84 pre-existing failures the ratchet currently tolerates (shell
topbar icons, planner/browse segmented controls and chips, the tracker's icon row, both Quick Tour
pages) are real and worth a future pass, but are out of scope for what waves 6–8 asked for —
recorded as the ratchet's own baseline rather than fixed here. Contrast checking is deferred for
the sandbox reason above. `.r-fav` / `.r-plan` (the recipe-page header pills) turned out to
measure 38px tall, not the "comfortable 38px pill" the Phase 3 comment assumed made them safe to
exclude from the floor treatment — a real, newly-surfaced finding, also left in the ratchet rather
than fixed here, since it wasn't part of what either wave named.

**Effort:** Wave 7 Small (reused the existing C-12 mechanism, two more call sites), Wave 8 Medium
(a new script, plus the ::before-aware measurement it needed to avoid false failures). **Impact:**
Wave 7 High relative to its size — closes a completely silent failure mode on the app's two busiest
standalone pages, one of which is Cooking Mode. Wave 8 is this repo's first ergonomic CI coverage
at all, on the exact axis (kitchen-use touch targets) the whole VOC/VOA Kaizen exercise found this
app weakest on.

## Pillar F — Flagship roadmap: the four proposals in `FLAGSHIP_COOKBOOK_ROADMAP.md`

**Status: three of four shipped (partial on two), one not started; a second follow-up pass closed
both of the §2.2/§2.4 loose ends this pillar originally left open.** `FLAGSHIP_COOKBOOK_ROADMAP.md`
(2026-09-02) proposed four features after a competitive audit found this app's biggest real gaps
versus Paprika/Pestle/Crouton. This pillar tracks what actually landed, per that doc's own §2.1–§2.4
numbering, so a reader doesn't have to diff the roadmap doc against the codebase to find out.

### §2.1 Recipe Capture & Import Pipeline — partial ✅

**Shipped** (PRs #146–148, before this pillar): the JSON-LD/heuristic parser (`mc-import.js`), the
`fetch-recipe-source` Supabase edge function (SSRF-hardened, JWT-gated), and the full "Paste a link"
flow wired into Home's Add Recipe chooser. **Shipped in this pass:** the form's Nutrition section
(`mc-recipe-form.js`) went from read-only ("detected, not saved — this form doesn't have a macros
field") to a real, editable, optional per-serving Calories/Protein/Fat/Carbs section that
`user-recipes.js`'s `build()` now actually persists onto `macro_profiles` — closing a real gap: an
imported recipe with structured JSON-LD nutrition data used to show its macros and then silently
drop them on save.

**Not done, deliberately:** the "Photograph a page" / OCR capture path. The roadmap's own
architecture called for vendoring a client-side OCR library (Tesseract.js, WASM-based) — a multi-
megabyte binary asset (the WASM runtime plus at least one language's trained-data file) that isn't
practical to fetch, vet, and commit inside this pass. Building the surrounding chooser UI without a
working OCR engine behind it would mean shipping a button that doesn't do anything, which is worse
than not shipping it — this app's own honesty ethic (informational, not silent) cuts against that.
Left for a follow-up with the library actually in hand.

### §2.2 Real Pantry Inventory + Dynamic Substitution — partial ✅

**Shipped** (PR #149–150, before this pass): `mc-pantry.js`'s quantity comparison engine and
`mc-cookbook:pantryqty` wired into the This Week planner's grocery list. **Shipped in this pass:**
the tri-state substitution slice on `recipe.html`'s Grocery tab that `mc-pantry.js`'s own header
used to say was left for later — "have enough" now drops the "Don't have it on hand?" note entirely
(reduces noise), "have some, short" names both amounts before suggesting the swap, and "unquantified"
/ "not in the pantry at all" fall back to the original generic note. Deliberately scoped to the
substitution card only, not the shopping list itself, which stays a pure list per Phase 3 §3.1.

**Follow-up pass — quantity-aware now:** `pantryMatchInfo()` (the Recipes-screen "cook what you have"
filter + the low-shopping recipe-card badge) and `groceryItemCount()` (Home's grocery-count badge)
both now call `MCPantry.compare()` when a staple has a recorded quantity — a staple flagged but
genuinely **short** of what a recipe/the week's plan needs no longer silently counts as "have," the
same tri-state honesty already shipped for the Grocery tab's substitution card. An unquantified
staple, or a row `mc-grocery.js` itself can't reduce to one comparable `need` (its own documented
multi-bucket-fragment case), falls straight back to the original binary "any staple flag suppresses
it" behavior — never guessed at. Covered by new assertions in `tools/test-mc-grocery.js`.

**Investigated and left alone, correctly:** `pantryCandidates()` (the "you keep buying this — mark it
a staple?" nudge) only ever considers items **not already** in the pantry Set at all — quantity is
out of scope for it by construction, not a gap. Forcing a "quantity-aware" change onto it would have
been busywork for its own sake.

### §2.3 Multi-Dish Cook Timeline Synchronizer — shipped ✅

New in this pass, end to end: `mc-timeline.js`'s pure `computeTimeline(dishes, targetTime)` (a real
critical-path solver — the longest dish anchors the target and starts soonest; a dish with no usable
`prep_time_mins + cook_time_mins` is routed to "manual, start whenever" rather than dropped or
guessed at) plus a self-contained overlay UI, entered from Home's "Today" card via a new "⏱ Time it
together" button once 2+ of today's planned meals have real timing. Each dish's "Start" button links
straight into `recipe.html?...&cook=1`. Session data (`mc-cookbook:timeline`) is device-local and not
synced, same reasoning as `mc-timers.js`. Pinned by `tools/test-mc-timeline.js`.

**Scope note versus the original proposal:** durations come from `prep_time_mins + cook_time_mins`
(already-structured, CI-validated fields present on every recipe), not from re-parsing `cookbook.js`'s
step-embedded-duration regex (`parseDurations()`/`DUR_RE`) as the roadmap doc sketched — that parser
is tied to Cooking Mode's per-step timer chips, a different, DOM-adjacent job, and duplicating or
cross-wiring it for this feature wasn't worth the coupling for a first slice. The entry point is
Home's Today card (today's plan only), not a picker inside the planner's own ~1,350-line contiguous
block — that block references 66 names defined elsewhere in `cookbook-home.js` (see that file's own
header), and threading a new feature through it carried real risk for no benefit the Today card
doesn't already provide for a v1.

### §2.4 Bi-Directional Macro/Ingredient Scaling — shipped ✅

New in this pass: `mc-scale.js`'s pure `solveScaleForTarget(recipe, servingBase, target)` (protein-
first priority when multiple targets are given, honest `exact: false` + real achieved numbers when a
target combination can't all be hit by one linear scale factor — never silently presented as a match)
wired into `recipe.html`'s serving stepper as a **Servings / Hit a macro target** toggle, shown only
when the recipe has real macro data. The solved scale reuses `cookbook.js`'s existing
`ingredientsFor(r, serving)` unmodified — it already scales any count, fractional included, with no
authored tier — so this didn't need a second ingredient-scaling code path. Check-off state stays keyed
by the nominal serving count regardless of which mode is active. Pinned by `tools/test-mc-scale.js`.

**Follow-up pass — shipped:** the planner recipe-picker's tracker-goal on-ramp. `pickCard()` (the
result card inside `openPicker()`, the "Add to This Week" overlay) now shows an opt-in **"🎯 fit your
goal · N×"** chip whenever the tracker has real daily goals set (`loadMacroGoals()`) and the recipe
has usable macro data — `pickerMacroSuggestion()` runs the same `MCScale.solveScaleForTarget()` §2.4
ships, targeted at a flat one-third split of the day's kcal/protein goals across the "All" scope's
three named slots (the same divisor `msgBudgetFor()` lands on for an even split — a fuller
remaining-budget-across-today's-actual-slots computation would mean threading grid/state into
`pickCard`, exactly the kind of coupling this file's own header warns is real risk for a small,
separable seam). Deliberately a **separate tap target**, not a change to the card's existing
click behavior: tapping the card body still adds at the recipe's normal default serving with zero
behavior change for a cook who's never touched the macro tracker (no goals set → the chip never
renders at all); the chip is the only path to the scaled add. Suggestions outside a sane real-world
portion range (0.25×–8×) are suppressed rather than shown as a nonsense scale. Required converting
`pickCard`'s root element from a `<button>` to a `<div role="button">` — a `<button>` can't legally
contain the chip's own `<button>` — with a `keydown` handler keeping it keyboard-operable.

### What's still open

- **OCR/photo recipe capture** (§2.1) — needs a vendored client-side OCR library in hand first.
  Investigated in the follow-up pass (see below) — feasible, but a real product tradeoff, not
  purely an engineering one.
- **Owner-only, two-device verification** of the pantry-quantity sync path (see the dedicated
  checklist below) — CI structurally cannot do this; needs a human with two physical devices, same
  as the existing C-02 favorites/pantry check.

**Effort:** §2.1/§2.2 completions Small each (closing a documented gap in an existing file, not new
architecture). §2.3/§2.4 Medium each (new pure module + new UI surface + new test file); §2.2's/§2.4's
follow-up items Small each. **Impact:** High — closes this app's two most-cited competitive gaps
(recipe import, pantry depth) further, and ships two genuinely differentiated capabilities (§2.3,
§2.4) the roadmap's own competitive research found no evidence either named competitor has.

### OCR/photo capture — investigated, not shipped (a product call, not a technical one)

The original assessment ("not practical to fetch, vet, and commit inside this pass") undersold it —
retested directly: `registry.npmjs.org` **is** reachable from this environment, and the actual
package sizes are known now, not estimated:

| Asset | Source | Size |
|---|---|---|
| `tesseract.js` main bundle (`dist/tesseract.min.js` + `dist/worker.min.js`) | `tesseract.js@5` | ~190 KB |
| ONE core WASM variant (`tesseract-core-simd-lstm.js` + `.wasm`; LSTM-only, SIMD — modern mobile browsers) | `tesseract.js-core@5` | ~2.99 MB |
| ONE trained-data file (`eng.traineddata.gz`, the `best_int` LSTM-only variant matching the core above — NOT the 10.9 MB legacy+LSTM combined file) | `@tesseract.js-data/eng@1` | ~2.95 MB |
| **Total new vendored weight** | | **~6.1 MB** |

That's a real number to weigh, not a blocker in itself — but it roughly **triples** this app's total
precached footprint (the whole rest of the site, `recipes-index.js` + 16 detail shards + every JS/CSS
file combined, is a few MB). Three further reasons this stayed a "bring it to the user" call rather
than a unilateral ship, on top of the size:
1. **Accuracy is genuinely unverified.** This session has no way to source or photograph a real
   handwritten heirloom recipe card — the app's own founding use case for this feature, and the
   hardest OCR target there is. Shipping it as "reliable" without that test would be exactly the
   kind of unverified claim this app's own honesty ethic argues against.
2. **No real-device timing check.** `FLAGSHIP_COOKBOOK_ROADMAP.md`'s own Phase D explicitly calls
   for measuring OCR-in-a-worker cost on a mid-range Android device under CPU throttling — this
   session can run a synthetic Playwright smoke test, not a real phone.
3. **A one-way UX door once shipped.** Once "Photograph a page" is a real, working entry point,
   removing it later (if accuracy turns out to be poor in practice) is a worse experience than never
   having offered it — the safer sequencing is: vendor it, test it against real samples, THEN wire
   the UI, not the reverse.

Not built for this reason, not a network/size limitation as previously stated. If wanted, the actual
next step is small and concrete: fetch the three packages above (all confirmed reachable), wire a
`mc-ocr.js` worker wrapper + heuristic segmenter per §2.1's own spec, and test against a handful of
real photographed cards before wiring the chooser UI — a separate, focused pass.

## Executive Summary audit ✅ (2026-09-13) — the surface no gate was watching

The Quick Tour content review (2026-09-13) fixed five shipped copy errors in
`quick-tour-data.js`. It did not touch `quick-tour-overview.html`, and nothing
else did either — so this audit asked the obvious follow-up question: is the
**Executive Summary** telling the truth?

It was not, and the reason is structural. `tools/check-tour-coverage.js`
deliberately excludes this file (see its own header, and CLAUDE.md's gate 4),
and `tools/test-quick-tour.js` reads the tour's prose. Both decisions are
defensible on their own terms, but together they leave the Executive Summary as
the one user-facing description of the app that **no gate reads at all** — and
it drifted exactly where you'd predict.

**Two claims were false**, both the same errors the tour had just had corrected:

- *"Modules — Browse, Macro Tracker, Mike's Favorites, Favorites, Add Recipe."*
  The Macro Tracker is not a Home module. Derived from the code that builds
  them, `homeModule()`'s real titles are Browse, Mike's Favorites, Favorites,
  Add Recipe and Quick Tour; the Tracker is the second button in the bottom
  bar. The summary both named a module that doesn't exist and omitted one that
  does.
- *"Recipes are authored at 2 and 4 servings."* Measured against the real
  corpus: true of **162 of 318**. 55 author only `serving_4`, 49 only
  `serving_1`, and the tail runs to `serving_24`. This is the same wrong
  premise that produced the `"0 tsp"` scaling bug.

**Five shipped capabilities were absent entirely** — every one of them in
`features.js`, mentioned in the tour, and verified present in code:
recipe import by link (`mc-import.js`), the Web Share Target
(`manifest.json`'s `share_target`), pantry quantities (`mc-pantry.js`),
bi-directional macro-target scaling (`mc-scale.js`, Pillar F §2.4) and the
multi-dish cook timeline (`mc-timeline.js`, §2.3). §2.3 and §2.4 are both
recorded as **shipped** two sections above in this very file and the app's
own summary of itself had never mentioned either.

One more was understated rather than wrong: the tracker's food search was
described as "a large database", hiding that **Search foods & recipes**
searches the cook's own cookbook first.

All eight are fixed. Verified by re-running the feature-coverage logic against
the Executive Summary (14 of 15 features now match by keyword; the last,
`recipe-detail`, is a phrasing artifact — section 3 covers scaling, macros,
grocery and method in full under different wording), by a real headless render,
and by driving the Export PDF button, which still produces a valid
`application/pdf` (27 KB, up from 22 KB with the added content).

**Not fixed, and worth a decision:** the gap that let this happen is still
open. `features.js` coverage is not asserted against
`quick-tour-overview.html`, on purpose. That decision was about not forcing the
page into an array-driven renderer (roadmap `F6`'s reversal in the sibling
app), which a *coverage* check would not do — but it is a documented decision,
so extending the gate is its own change rather than a side effect of an audit.

## Cookbook PWA re-audit (2026-09-13/14) — engines, parsers and sync integrity

Re-ran the updated Executive Summary against the shipped tree, then exercised the
scaling, ingredient-parsing, grocery-merge, macro and sync engines directly rather
than reading them. All 23 runnable CI gates passed (gate 24, shared-module drift,
needs the sibling repo and was marked not-run rather than assumed). Seven of the
nine bullets commit `06082e3` changed verify cleanly; two are now numerically
honest but keep an explanation the data doesn't support. Full findings live in the
re-audit artifact; what follows is what's been acted on and what hasn't.

### Critical gap #01 ✅ (shipped 2026-09-14) — removals now propagate across devices

**The bug.** `mc-cookbook:favorites`, `mc-cookbook:pantry` and
`mc-cookbook:mealplan:grocery` are all `Array.from(Set)` id lists synced with
`mc-sync.js`'s `stringSet` strategy — a pure **union**. Union carries additions and
cannot express a removal, so every deletion on any of the three was undone by the
next pull from a second device. Measured against the real merge function, not
theorised:

```
phone un-checks milk:  local ["eggs"]  remote ["milk","eggs"]
mergeStringSet      →  ["eggs","milk"]          ← milk is back in the cart
un-favourite r9:       local ["r1"]    remote ["r1","r9"]
mergeStringSet      →  ["r1","r9"]              ← r9 resurrects
```

This was ranked first of the five critical gaps because it is the only one that
**destroys a deliberate user action** rather than misreporting a number, and because
it is unrecoverable by design: the id is gone from the local store before sync ever
runs, so no retry, reconnect or re-sync can tell "never had it" from "deleted it."
Meanwhile the Executive Summary promised favourites and pantry "follow you across
devices."

**The fix** — `mc-setlog.js`, a per-item last-write-wins register in a **separate,
sparse companion store** (`mc-cookbook:setlog` → `{ "<kind>:<id>": {on,ts} }`),
reconciled against the three unions by `mc-sync.js`'s `reconcileSetStores()` at the
end of every `pull()`, before `push()`.

Four decisions worth recording, because each had a plausible-looking alternative:

1. **A companion store, not a new shape for the three arrays.** Changing
   `:favorites` to an object would touch `MCFav.load()`, `loadPantry()`,
   `loadGroc()`, `pantryMatchInfo()`, `pantryCandidates()`, the low-shopping
   filter, the grocery-row suppression, `mc-grocery.js`'s `configure()` hooks and
   `mc-export.js` — and would leave a not-yet-updated device reading its own
   favourites as empty. Same call `:pantryqty` made against `:pantry`, for the same
   measured reason. An id with no entry behaves exactly as it always has.
2. **`on:1` is load-bearing, not bookkeeping.** A bare tombstone map cannot express
   remove-then-re-add: the stale tombstone strips the item again the instant it
   comes back. Recording both states makes each entry an ordinary LWW register.
   `tools/test-mc-setlog.js` test 5 is precisely this case, and the simpler design
   fails it.
3. **No new merge function.** `{on,ts}` per key is exactly what the shipped
   `mapByTs` strategy already resolves. Reused unchanged.
4. **Written by diffing at each store's `save()`, not at every toggle.** All three
   saves take a whole `Set`, so a caller-side hook would have to be threaded
   through every toggle, every bulk clear and anything added later. Diffing the set
   being written against the one on disk catches all of them, including callers
   that don't know the file exists. Only changed ids get an entry, so the log stays
   a record of edits rather than a mirror of the three stores.

**Two limits, both deliberate and documented in the file header.** `prune()` drops
entries past 90 days, so a device offline longer than that can still resurrect an
id — the old behaviour, now *bounded* instead of permanent and unconditional. And
two devices editing the same id in the same millisecond resolve by `mapByTs`'s
`>=` tiebreak and can disagree; inherited from that strategy, not introduced here.

**Proven before landing.** `tools/test-mc-setlog.js` (46 assertions, new blocking
gate) exercises the real `reconcileSetStores()` against a fake `localStorage`, not
just the pure helpers, and was confirmed to fail on four planted regressions: the
bare-tombstone design (3 fail), an inert `applyRemovals()` (5), reconciliation
moved after `push()` (1), and a reconcile that rewrites an unchanged store (2).

Not a Quick Tour change: this restores behaviour the tour and Executive Summary
already describe, which the Documentation currency rule explicitly exempts.

### Critical gap #02 ✅ (shipped 2026-09-14) — ranged amounts scale

**The bug.** `scaleQuantity()` returned any string `parseQtyNumber()` couldn't
read verbatim. That is correct for `"to taste"` and `"pinch"` — a pinch does not
quadruple — and a silent arithmetic failure for a range. Cook a 2-serving recipe
for eight and every line quadrupled except `"2-3 cloves garlic"`, which stayed
`"2-3"`: no warning, no styling difference, and Cooking Mode's
`speakIngredients()` read the unscaled figure aloud as though it were right. The
cook had no way to notice short of doing the arithmetic themselves, which is the
job the app exists to do.

**Scope, measured rather than assumed.** 18 authored range lines in the base
tiers (24 across all authored tiers). The earlier audit figure of "29 corpus
lines" was every *non-blank unparseable* line — that set also contains 3 compound
amounts (`"1/4 cup + 1 tbsp"`) and 2 pan dimensions, which are not ranges and are
deliberately left alone. Small today, but it grows with every URL import: range
notation is common on recipe sites and `mc-import.js` passes ingredient strings
through unexamined.

**The fix.** Both endpoints scale; the guard is that **both sides must parse as
real numbers**, which is exactly what keeps `"8-inch"` and `"4-inch"` — pan
dimensions mis-keyed into `quantity` — out of the range path, alongside
`"to taste"` and `"pinch"`.

Two decisions worth recording:

1. **The join is `" to "`, not a hyphen.** A scaled range frequently lands on a
   mixed number, and the corpus sweep found 66 renders shaped like `"1 1/2-3"` —
   ambiguous on screen, and spoken as nonsense by `speakIngredients()`, which
   reads the quantity string verbatim through `speechSynthesis`. `"1 1/2 to 3
   cups"` reads correctly both ways, and is how a recipe writes a range in prose
   anyway. This was found by sweeping the real corpus *after* the first working
   version, not predicted.
2. **The grocery merge was deliberately left alone.** `mc-grocery.js`'s
   `parseQty()` also returns null for a range, but `buildGrocery()` already routes
   an unparseable-but-non-empty amount into the row's `texts` — so a range shows
   on the shopping list as honest text (`"2-3 cloves"`) rather than being dropped.
   Teaching `parseQty` to collapse a range to one number would replace an honest
   text with a guess and could move `test-mc-units.js`'s fragmentation ratchet.
   `buildGrocery()` also reads **only authored tiers**, so `scaleQuantity`'s output
   never reaches it in the first place.

**Also unified the duplication.** `user-recipes.js` inlined the three parse
patterns inside its own `scaleQuantity`; it carries the same `parseQtyNumber` now,
so both copies of `scaleQuantity` are byte-identical and the gate can compare
their **source text**. That mattered: the pre-existing drift check only compared
`prettyNumber`'s output, and a one-sided range fix passed it.

**Proven before landing.** `tools/test-scaling-format.js` grew from 18 to 35
assertions — a second corpus sweep over the 18 range lines (193 renders, each
asserted to move and to render `"lo to hi"`), the pan-dimension guard, and the
source-text drift assertions. Confirmed to fail on four planted regressions: the
pre-fix pass-through (8 fail), a one-sided fix (2), the separator regressed to a
bare hyphen (6), and the both-sides-numeric guard weakened so `"8-inch"` scales
(2). Also verified in a real browser: `honey-buffalo-chicken-rice-bowls` shows
`"2-3 cloves"` at its authored 2-serving tier and `"3 to 3 3/4 cloves"` at 3
servings (scaled from the 4-serving tier at 0.75×).

Not a Quick Tour change: the tour and Executive Summary already claim every
ingredient quantity rescales on the fly. That claim was false for ranges and is
now true.

### Critical gap #03 ✅ (shipped 2026-09-14) — an inert 📏 now says so

**The bug.** `mc-grocery.js`'s `buildGrocery()` only produces a row's `need`
when every planned meal using that ingredient reduces to ONE comparable unit
bucket — the same, correct, "leave it fragmented rather than guess" rule
`mc-units.js` itself uses. Measured at **235 of 854 merged rows (27.5%)**
across the real corpus: any staple a cook measures one way in one recipe and
another way in a second (a cup in one dish, a pound in another) leaves its
merged row `need: null`. That math was never wrong. What was wrong sat
entirely in the caller: `cookbook-home.js`'s 📏 control rendered identically
whether or not a row's `need` existed, so a cook could tap it, type a real
amount, watch it save as "Have 2 lb" — and `pantryShortfall()` bails on
`!row.need` before ever reading that entry, so the recorded amount could
never move the item on or off the buy list. Recording an amount looked like
it did something. It didn't.

**Scope, corrected from the original audit.** The audit's own suggested
second fix — "route `MCPantry.compare()`'s cross-family case through the
existing DENSITY table" — turned out not to apply. `mc-units.js`'s DENSITY
table only ever bridges a COUNT WORD to a weight (`"3 cloves"` → grams), and
`resolveUnit()` already applies that bridge automatically, before
`compare()` ever runs. A genuine volume-vs-weight mismatch (2 cups of
something against a pantry recorded in grams) would need a real
ingredient-specific cup→gram density table this app has never curated —
inventing one now would be real, separate, speculative data work, not a
logic fix, and would contradict this file's own established discipline of
leaving a genuine unit-family mismatch honestly incomparable rather than
guessing. **Declined**, same as the audit itself declines to guess anywhere
else. `MCPantry.compare()` is untouched by this fix.

**The fix.** `pantryQtyDisabledReason(row)` (`cookbook-home.js`, next to
`pantryShortfall()`) returns a one-line reason whenever `row.need` is null.
The 📏 control renders dimmed (CSS `.grocery-setqty.disabled`) with that
reason as its `aria-label` plus "Tap to learn more," and a tap shows the same
reason as a toast instead of opening the amount editor. Nothing is deleted —
a stale amount recorded before a row lost its comparable `need` (e.g. a
newly added meal introduced a second unit family for the same staple) still
shows as "Have X" in the row's own quantity text; only the record/change
action is what's disabled, with a reason, never silently.

**One real accessibility mistake, caught by the test that verifies this,**
not review: the first draft marked the disabled control `aria-disabled="true"`,
reasoning it would keep the control "tappable to explain itself" for
keyboard/AT users while still being visually dimmed. It does the opposite —
`aria-disabled` communicates "currently unavailable," and both Playwright's
own actionability check and (per the WAI-ARIA spec's intent) many real
screen readers decline to activate a control in that state, which would have
made the explanation unreachable for exactly the users who'd need it read
aloud. Writing `tools/smoke-test.js`'s scenario against a real browser is
what surfaced this — a plain code read did not. Fixed to a real, fully
enabled button, dimmed by CSS class alone, matching this file's own existing
`.grocery-qty.has-derived` precedent (also never `aria-disabled`).

**Proven before landing.** `tools/smoke-test.js` gained a new scenario that
searches the live corpus at test time — never a hardcoded recipe ID — for two
real recipes that fragment a shared ingredient across unit families, plans
exactly those two, then self-verifies against the real
`MCGrocery.buildGrocery()` output that the seeded plan actually reproduces
`need: null` before asserting anything about the DOM (so a future corpus
edit that happens to un-fragment this specific pair skips the scenario
instead of failing on a stale premise). Confirmed to fail on three planted
regressions: the disclosure removed entirely (3 assertions fail), and the
`aria-disabled` mistake reintroduced (1, the same one the real draft caught).
Also confirmed a same-scenario regression check: an ordinary, non-fragmented
pantry item's 📏 stays fully functional — unaffected.

Not a Quick Tour change: the tour's own pantry-quantity copy already avoids
claiming this works for every ingredient ("if that's less than the week's
recipes need, the item comes back on the list…") — it neither promised nor
now un-promises universal coverage. This is an honesty fix to an existing
control's edge case, not a new capability or an altered gesture; falls under
the Documentation currency rule's own "bug fixes that restore documented
behavior, CSS/copy tweaks" exemption.

### Critical gap #04 ✅ (shipped 2026-09-14) — photos moved off localStorage, into IndexedDB

**The bug.** Every recipe cover photo (`mc-cookbook:photos`) and every
cook-log photo (`mc-cookbook:cooked[id][].photo`) has always been a base64
JPEG **string** living in `localStorage` — the one storage primitive in this
app that is synchronous, string-only, and shares a single ~5–10 MB origin
budget with sixteen other stores. `MAX_RECIPE_PHOTOS` (24) and `MAX_PHOTOS`
(12) were never product decisions about how many photos a cook should keep;
they were that budget worked backward into a count. A cook who photographs
their cooking has always eventually lost their oldest photo, silently, to a
limit that exists only because the bytes were in the wrong place.

**Scope, corrected from the original audit.** The audit's own framing named
only `mc-cookbook:photos` (recipe covers, capped at 24). Investigating it
surfaced a second, worse instance of the identical root cause: `mc-sync.js`'s
`STORES` whitelist includes `mc-cookbook:cooked` for the planned-vs-cooked
adherence stat, and `push()` sends whatever
`JSON.parse(localStorage.getItem(key))` returns, unmodified — including each
entry's full base64 `.photo`. That file's own header comment claimed
cook-log photos "sit alongside [`:photos`] and are already device-local by
design"; untrue of the code as shipped. Every cook-log photo's full body was
pushed to Supabase's `user_sync` table on every sync cycle, for every
signed-in cook who ever attached one — a real, previously undocumented data
exfiltration surface, not a quota nuisance. Fixing only the audit's named
store would have left this leak in place. Both stores share one root cause
(everything persists in the wrong primitive) and one fix (move the bytes to
IndexedDB) that closes the quota ceiling and the sync leak in the same
change, with **no change to `mc-sync.js` itself** — the leak closes because
the bytes are simply no longer in the JSON `push()` reads.

**The fix.** New `mc-photos.js`: IndexedDB database `mc-cookbook-photos`, one
object store `photos` (keyPath `id`), records keyed `cover:<recipeId>` /
`cook:<recipeId>:<at>`, `bytes` stored as an `ArrayBuffer` rather than a
`Blob` (sidesteps a documented old-WebKit/pre-iOS 14 bug storing Blobs
directly via structured clone — cheap insurance on exactly the platform this
PWA targets most). No item cap on either kind of photo — the ceiling existed
only because localStorage's shared quota demanded one.

`mc-cards.js`'s `photoFor()` is called synchronously, deep inside every
card-render loop across three page controllers, so it could not become
async without making every render path that builds N cards async too — the
same architectural cost `mc-data.js`'s own index/shard split explicitly
chose to avoid for the recipe corpus. `mc-photos.js` instead opens IndexedDB
and warms an in-memory `Map<id, objectURL>` once, as early as possible;
`urlFor()` reads that warm map synchronously (`null` while still warming or
genuinely absent — exactly the "no photo" case the existing fallback chain
already handles). A `ready` Promise and an `mc:photosready` DOM event exist
for the same reason `mc-data.js`'s `ensureAll()`/`fireDetailReady()` pattern
does: first paint shows whatever's already warm, then each of the three
controllers re-runs its own existing, narrowly-scoped repaint entry point
once the cache warms — `cookbook.js`'s `renderHero()` (+ the new
`refreshPhotoWidget()`, see below), `cookbook-home.js`'s new
`wirePhotoSync()` (re-renders whichever shell screen is active — broader
than `wireFavSync()`'s two-screen list, since a photo can appear on a card
on every screen, not just the two that care about favorite status),
`collection.js`'s existing `detailRepaint` slot. No new repaint mechanism
invented anywhere.

**Migration never lets a photo go dark mid-transition.** `runMigration()` is
one-time, flag-gated (`mc-cookbook:photosMigratedV1`): moves whatever legacy
base64 is still in either store into real IndexedDB records, then strips the
base64 back out (a cook-log entry's `.photo` becomes the boolean `true` — a
marker, not the photo — so every existing truthy check on `e.photo` keeps
working unchanged). `photoFor()` checks for a still-present raw legacy
string FIRST and uses it directly if found, falling through to the warm
IndexedDB cache only once that string is actually gone — so an existing
cook's photos render exactly as before at every point in the transition,
never blocked on IndexedDB warming up. Also called **unconditionally** (not
flag-gated) by `mc-export.js`'s restore path: an old backup file reintroduces
raw base64 even on a device whose own migration flag is already set, since
that flag only tracks this device's localStorage, not whatever a restore
just wrote over it — `runMigration()` is idempotent, so calling it
unconditionally is simpler than detecting whether a given restore needs it.

**The backup decision, made deliberately.** `mc-export.js`'s JSON export
already only ever captured raw localStorage strings; it now naturally
captures an empty cover map and boolean-only cook-log markers, since that's
what those keys hold on disk once migrated. Re-inflating every IndexedDB
blob back into the backup file — the "complete" alternative — was declined:
it would mean base64-encoding every photo back into a JSON document, undoing
the entire point of the move for exactly the file a cook is most likely to
keep several copies of. A restored OLD backup still gets every photo it was
made with (via the unconditional `runMigration()` call above); a NEW photo
taken after that backup was made is never in it, same as it never was for
any other reason either.

**One real regression, caught by the test that verifies this, not review.**
`renderPhotoWidget()` (the small eyebrow "add a photo" button) decides
visibility by calling `photoFor(r)` at `renderHeader()`'s first, synchronous
call — which can run before `mc-photos.js`'s IndexedDB cache has warmed.
`renderHero()` alone (the only thing the first draft's `mc:photosready`
listener called, deliberately narrow to avoid a full header rebuild
resetting state a cook may have already changed) correctly updates the hero
image once warm, but nothing repainted the eyebrow — so a recipe that
already had a cover could show a stale "add a photo" button indefinitely,
not just for a beat. `tools/smoke-test.js`'s extended photo scenario (below)
caught this directly; `refreshPhotoWidget()` is the fix, same narrow-scope
reasoning as `renderHero()` itself: it swaps only the eyebrow widget in
place, touching nothing else in the header.

**Proven before landing.** `tools/test-mc-photos.js` (new) pins the pure id
scheme and `isLegacyPhotoValue()`'s length-floor detection via the same
`module.exports`-before-the-window-guard convention `mc-sync.js`/
`mc-setlog.js` established; confirmed to fail on a planted floor-value
regression (2 of 22 assertions) before landing. `tools/smoke-test.js`'s
existing photo-resolution-chain scenario was extended to run in a fresh,
isolated browser context (needed because the shared `page` used by every
earlier scenario would already have this device's migration flag set from
its own prior visits — seeding the legacy photo via `addInitScript` guarded
on that same flag, so re-seeding stops the moment a real migration has run,
was itself a real timing bug caught and fixed while writing this scenario)
and now verifies: the legacy base64 string is actually stripped from
localStorage and the record actually lands in IndexedDB; a brand-new cover
write (`MCPhotos.setCover()`) never touches `mc-cookbook:photos` at all; a
cook-log photo attach/remove round-trips and cleans up its objectURL on
removal; and a backup export contains no base64 image data. All pass against
the real app, twice consecutively (101 assertions, 0 failures each run).

Not a Quick Tour change: adding/viewing a recipe or cook-log photo behaves
identically from a cook's point of view — same buttons, same taps, same
result on screen. This is a storage-architecture change a cook cannot
observe, not a new capability, gesture, or interaction pattern; falls under
the Documentation currency rule's own "data-model additions that don't
change behavior a user notices" exemption.

### Critical gap #05 ✅ (shipped 2026-09-14) — recipes can carry fiber, and net carbs follows honestly where it can

**The bug, corrected from the original audit's framing.** The audit described
"two nutrition models summing into one daily total": the tracker reads fibre
from Open Food Facts, recipes have no fibre field, so a recipe logged to the
day "adds zero" and "the day's fibre figure measures how much of it came
from barcodes" — implying a day-level fibre/net-carbs total already existed
and was silently wrong. Investigating found **no such total exists anywhere
in the shipped app.** Fibre only ever appeared in `tracker.js`'s single-item
Nutrition Facts sheet (`openFacts()`), and even there a recipe-sourced entry
already rendered an honest "—", not "0" — its `nutr` was always the literal
empty object `{}`, and every existing `!= null` check correctly treated that
as "unknown," never as zero. The real, closeable gap was structural, not a
display bug: `recipes-data.js`'s `macro_profiles` schema had no field to
carry fibre **at all**, so it could never reach a recipe-logged entry even
in the one case where the number was genuinely available — an imported
page's own schema.org `nutrition` block commonly publishes `fiberContent`,
and `mc-import.js` was reading the other four fields off it while dropping
that one on the floor.

**The fix, across the data model and every read path.**
- `recipes-data.js`'s `macro_profiles` gains an **optional** `fiber_g` field
  — required: `calories`/`protein_g`/`fat_g`/`carbs_g`; `fiber_g` only when
  actually known. **Never backfilled** for the 318 built-in recipes (this
  app has no curated fiber data for them) — same "leave it honestly absent
  rather than guess" discipline `mc-units.js`'s DENSITY table and the
  `photo` field already follow. `tools/validate-recipes.js`'s
  `macroProfileShapeOk()`/`macroProfilesEqual()` validate it (a real number
  when present) and require tier-equality only when at least one tier
  authors it — proven against six hand-verified cases (both-tiers-agree,
  one-tier-missing-it, neither-has-it, non-numeric-rejected,
  numeric-accepted, absent-still-valid) before landing.
- `mc-import.js` now parses `nutrition.fiberContent` into `macros.fiber_g`
  alongside the other four fields — a free win, since real recipe pages
  already publish it in the same structured block this file was already
  reading.
- `mc-recipe-form.js`'s optional Nutrition section gains a 5th,
  independently-optional **Fiber (g)** field (own `.rf-macro-row` layout,
  wrapping to 3+2 rather than squeezing 5 fields onto one line under a
  narrow phone) — a cook typing in their own recipe can supply it even from
  a package label, same as the other four. `user-recipes.js`'s
  `macroProfile()` writes it through.
- `cookbook.js`'s recipe-page macro card shows a **Fiber** cell and a
  **Net Carbs** cell (`carbs_g - fiber_g`, clamped at 0 rather than a
  nonsensical negative number) whenever a recipe actually authors
  `fiber_g` — invisible for all 318 built-ins today, purely additive the
  moment a cook or an import supplies real data.
- `tracker.js`'s `foodFromRecipe()` looks up `fiber_g` and carries it into
  `nutr.fiber` — the exact shape every other food source (Open Food Facts,
  a barcode scan) already uses, so a recipe with real fiber data logs to
  the tracker with genuine parity, not a fabricated zero. `openFacts()`
  gained a **Net Carbs** row next to Fiber, shown only when that item's
  fiber is actually known.
- `tracker-recipe.js` — the recipe page's own "Log to tracker" FAB, a
  third, separate near-duplicate of the same tier-extraction logic
  `tracker.js` and `cookbook.js` each already have — gained the identical
  Fiber/Net Carbs chip pair and now passes `nutr:{fiber}` into its own
  `addEntry()` call, which used to omit `nutr` entirely regardless of
  source.

**Deliberately declined: a day-level fiber/net-carbs total.** This is the
audit's own implied fix, and it was investigated and rejected on purpose.
Zero of the 318 built-in recipes author `fiber_g` today, so a "today's net
carbs" figure summed across a day's entries would be silently wrong — or
would need a much heavier "N items missing data" caveat — for virtually
every real day of use right now. Building that feature now would manufacture
the exact silently-wrong trap the audit warned about, not close it. Declined
for the same reason gap #03 declined routing `MCPantry.compare()`'s
cross-family mismatch through the DENSITY table: an honest per-item figure
that's sometimes absent is worth more than a day total that's sometimes
lying. If the corpus ever accumulates enough curated `fiber_g` data to make
a day total meaningful, that's real, separate, future work — not a
mechanical follow-up to this fix.

**Proven before landing.** `tools/test-mc-import.js` gained two cases
(`fiberContent` present and absent) proving `fiber_g` comes back correctly
in both directions — confirmed to fail on a planted regression (the
extraction line stubbed to always return `null`) before landing.
`tools/smoke-test.js` gained an 18-assertion scenario that hand-types a
recipe with a real Fiber value (nothing in the corpus has one to test
against otherwise), then follows that number through the recipe page's
macro card, the "Log to tracker" sheet, and the tracker's own Nutrition
Facts sheet for the entry logging creates — confirmed to fail (isolated to
exactly the four macro-card assertions) against a planted regression
(the Fiber/Net Carbs cells removed from `renderMacros()`) before landing.

Not a Quick Tour change: adding or viewing a recipe behaves identically to
a cook whether or not it happens to carry fiber data — an optional field on
an existing form, not a new screen, gesture, or capability. Falls under the
Documentation currency rule's own "data-model additions that don't change
behavior a user notices" exemption, same as gap #04.

### Executive Summary CI gap ✅ (closed 2026-09-14) — the page now has real coverage

**The gap.** All five critical gaps from the 2026-09-13 re-audit shipped
(#01–#05; see their own entries above), leaving one open item: the Executive
Summary (`quick-tour-overview.html`) was read by no CI gate at all. Both false
claims the original Quick Tour audit found — the ones the tour itself later
got machinery for — would have shipped invisibly on this page too, because
nothing checked it.

**Why it stayed open this long.** `tools/check-tour-coverage.js` and
`tools/test-quick-tour.js` both deliberately skip `quick-tour-overview.html` —
see their own headers — because forcing it into `features.js`'s array-driven
coverage contract risks the exact failure mode roadmap `F6` already reversed
once in the sibling workout app: an inlining pipeline that made the target
page longer and harder to keep accurate than editing it directly. That's a
real, documented trade-off, not an oversight, and it stands unchanged. What
it left unresolved is a narrower question — not "should this page be
data-driven" (no) but "should ANYTHING check whether it's telling the
truth" (yes, and nothing did).

**The fix.** `tools/test-executive-summary.js` is a new, independent gate,
sibling to `tools/test-quick-tour.js` rather than a rewrite of it — verifies
specific, real claims on the page against the app's own source and data,
never against a copy of the page's own prose:
- the hero's `318 recipes` and `1–12 serving scaling` chips, against
  `RECIPES.length` and `cookbook.js`'s real `SERVING_MIN`/`SERVING_MAX`;
- the Home module list ("Browse, Mike's Favorites, your saved Favorites, Add
  Recipe, and the Quick Tour") — parsed as a sentence, not just checked as
  five known-good strings, so an item added to the sentence that doesn't
  resolve to a real module (a stray "Tracker," say) fails outright rather
  than being silently ignored; and separately, that Tracker is correctly
  excluded from the app's real Home module set, since the page explicitly
  claims it isn't one ("it is the second button in the bottom bar") — this
  is the exact shape of two of the five errors the original tour audit found;
- the bottom tab bar is really `["Cookbook", "Tracker"]`, in that order;
- the "Eleven dish types" list, matched exactly (order and content) against
  `CATEGORY_ORDER` in `cookbook-home.js`;
- every collection card the page actually shows — matched to its real
  `COLLECTIONS` entry — has the right Live/Coming-soon status, and (for a
  Live card) that its `source_match` really resolves to at least one recipe;
  a card claiming "Sub-tabs" is checked against the real `subsections` array.
  **Deliberately not exhaustive**: the page's seven cards are a curated
  highlight reel and never claim to list all 13 live collections, so this
  gate doesn't require that either — it only requires that whichever cards
  are shown aren't lying;
- the serving-ladder honesty claim (not "every recipe is authored at 2 and 4
  servings exactly") and the underlying corpus sanity check, same false
  premise `test-quick-tour.js` already pins for the tour;
- the retired `Smart Week`/`Time Check` names don't resurface;
- the tracker's real "Search foods & recipes" button label, quoted verbatim;
- the footer's three CTA links resolve to real files on disk.

**Proven before landing.** Eight planted regressions, each confirmed to fail
the gate before it was wired in: a wrong recipe count, a collection card's
status flipped against its real data, a retired name reintroduced, "Tracker"
added to the Home module sentence, a dish dropped from the "Eleven dish
types" list, a wrong serving-scaling range, the tracker search label
drifted, and a broken footer link.

**Wired into `.github/workflows/pages.yml`** as gate 16b, immediately after
the Quick Tour truth gate — 26 blocking gates on `verify` now, up from 25.

Not a Quick Tour change under the Documentation currency rule: this closes a
CI-coverage gap, not a user-facing feature — nothing a cook sees changed.

## Owner-only verification — how to actually close it

Two items have sat open since phase 1 because CI can't do them. Most of both is now
automated; what's left is a few minutes of tapping.

### Supabase cross-device reconciliation (audit C-02)

**Server side: verified 2026-08-01.** `user_sync` has exactly the documented shape
(`user_id`, `store_key`, `data jsonb`, `updated_at`, `device_id`) with PK `(user_id, store_key)` —
which is what `mc-sync.js`'s `onConflict` upsert depends on — and RLS is a single `own_rows`
policy, `auth.uid() = user_id` on both USING and WITH CHECK. Correct isolation, correct
cross-device behavior.

**Found while checking:** of 13 rows, **`mc-cookbook:favorites` and `mc-cookbook:pantry` are
absent**, and every cookbook row was last written 2026-07-17/18 — before C-02 shipped. Nothing is
broken; the app simply hasn't been opened signed-in since the change deployed. But it means C-02
is unverified in production, exactly as flagged.

To close it:
1. **Device A** — open the cookbook, sign in, heart two recipes, add a pantry staple, then
   background the app (`pagehide` flushes immediately; otherwise the 30 s timer).
2. Confirm two new rows appear for those store keys with a fresh `device_id`.
3. **Device B** — sign in, confirm the hearts arrive.
4. **The union test** (this is the one that exercises `stringSet`): with A closed, heart a
   *different* recipe on B, then reopen A. The server row must hold the **union**, not one side
   overwriting the other.

### Pantry-quantity sync (Pillar F — `mc-cookbook:pantryqty`'s `mapByTs` strategy)

Same category of gap as C-02 above, for a store C-02 predates: `mc-cookbook:pantryqty` syncs via
`mc-sync.js`'s `mapByTs` strategy (per-key last-write-wins, not whole-object) — `tools/test-mc-sync-merge.js`
covers the merge function in isolation with synthetic fixtures, but nothing has exercised it against
the real Supabase round trip on two physical devices, the one thing CI structurally cannot do.

To close it:
1. **Device A** — open the cookbook, sign in, record a quantity for one pantry staple (e.g. "2 cups"
   flour via the 📏 button on any pantry-footer row in the This Week grocery list), then background
   the app so `mc-sync.js` flushes.
2. **Device B** — sign in, confirm that staple's recorded amount arrives.
3. **The per-key test** (this is the one `mapByTs` exists for, distinct from C-02's whole-Set union):
   with A closed, record a DIFFERENT staple's quantity on B, then reopen A. Both staples' amounts
   must be present afterward — neither device's edit should clobber the other's, since they touched
   different keys in the same map.
4. **The same-key conflict case:** on A, change staple X's quantity; without syncing A yet, also
   change staple X's quantity to something different on B; sync both. The device with the later
   `ts` should win for that one key — confirm the surviving value matches whichever edit happened
   last, not whichever device happened to sync first.
5. **The clear-back-to-unquantified case** (a known, documented limitation, not a bug to chase):
   clearing a staple's amount on one device does NOT propagate as a removal to the other. This used
   to read "the same limitation `stringSet` already has" — that is no longer true. Re-audit critical
   gap #01 gave the three set-shaped stores real removal propagation via `mc-setlog.js`, and fleet
   audit C-S3-002 did the same for the meal plan, custom items, your recipes, saved weeks and the
   cook log (`RECORD_KINDS` in `mc-sync.js`). Two stores still carry this limitation: `:pantryqty`,
   and `:mealplan:macrohistory`, where un-logging a planned meal removes its entry on this device
   only and another device brings it back (it is not in `RECORD_KINDS`; open item, fleet audit
   C-S4-003). Fixing `:pantryqty` the same way is real
   work rather than a follow-on: it needs an equivalent "cleared" state, since the entry's absence
   is what currently means unquantified. Confirm the old amount still shows on the other device so
   this doesn't get "discovered" as a surprise later.

### PWA device matrix

**`diagnostics.html` ships as of phase 5.** Open it on each device and mode and it self-tests
install state, service-worker registration and control, precache completeness, app-shell-from-
cache, every shared module, storage quota and the photo cap, sync status, and the kitchen
capabilities (wake lock, barcode, camera) — plus the real `window.__mcBoot` number, which closes
C-06's last loop. "Copy report" gives a plain-text summary.

Four runs fill the matrix: iOS Safari (browser), iOS installed, Android Chrome (browser), Android
installed. Anything red is a real finding; warnings are usually platform limits (iOS withholds
`storage.estimate` and has no `BarcodeDetector`, both expected).

## Open questions (backlog only)
- ~~`mc-cookbook:timecheck` isn't in the sync whitelist (C-02)~~ **Resolved** — shipped
  2026-08-02. `saveTimeCheck()` writes a `ts` field, and the store is now in `mc-sync.js`'s
  `STORES` under a new `replaceByTs` strategy (whole-object last-write-wins on `ts`): the shape is
  a flat per-weekday scalar map, so there's no meaningful per-day union the way `stringSet` unions
  an array — two devices disagreeing on Monday's bucket is one cook re-answering the quiz, not two
  facts to combine. `tools/test-mc-sync-merge.js` covers newer-remote, newer-local, a tied-`ts`
  tie-break (remote wins, matching `mergeMacros`'s existing direction), and pre-migration data with
  no `ts` at all.
- ~~`/favicon.ico` 404s on every cold load~~ **Resolved** — shipped 2026-08-02 via Phase 6:
  every page's `<head>` now declares `<link rel="icon" href="icon.svg" type="image/svg+xml">`.
- ~~Macro-trend bias (Pillar C fast-follow)~~ **Resolved** — shipped 2026-07-15 via bridge
  roadmap B2, biased on real training signal per the note above, not as a standalone tweak.
- ~~How should app state get from `localStorage` to a scheduled trigger / a real data bridge?~~
  **Resolved** by Pillar D: the bridge is signed-in Supabase sync, not trigger-readable
  `localStorage`. See `4-Weeks-to-Open-/cookbook-bridge-roadmap.md`.
