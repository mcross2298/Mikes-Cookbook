# CI decision log — Mike's Cookbook

Read by every CI agent before proposing anything for this repo. Two parts:
standing principles the owner has set, and a log of decided ideas. Agents
never edit the principles. The critic appends to the log through its
rolling draft PR (`claude/ci-decision-log`).

## Standing principles

- The app is used in the kitchen on a phone: hands-free and readable at
  arm's length beat feature density.
- Vanilla HTML/CSS/JS, no framework, no build pipeline (CLAUDE.md).
- Shared modules with MC Training change there first, never here alone.
- Nothing reaches `main` without the owner merging it.
- Ideas must be backed by evidence or carry a measurement plan
  (`hypothesis`).
- The repository is public: no personal data on GitHub, ever.

## Log

<!-- Newest first. One entry per decided idea:
- YYYY-MM-DD — #<issue> <title> — APPROVED | REJECTED | DEFERRED — <owner's reason>
-->

- 2026-12-25 — #217 CI idea: an app update never throws away a recipe you are typing — APPROVED (shipped) — no reason given
- 2026-12-09 — #181 Sign-in parity: email-code sign-in like MC Training — APPROVED (shipped) — no reason given
- 2026-12-09 — #182 Grocery: 'Garlic' and 'Garlic cloves' merge as separate rows — APPROVED (shipped) — "rows that show a volume next to a weight for the same item stay as written"
- 2026-12-09 — #186 One-tap draft leans on 8 soups: 25 distinct dinners across 40 drafts — APPROVED (shipped) — no reason given
- 2026-12-09 — #171 CI idea: Home is usable sooner on a cook's first visit over a weak signal — APPROVED (shipped) — no reason given (replaces the 2026-12-08 deferral)
- 2026-12-08 — (audit round 3, no issue) Today leads Home every day (G5) — APPROVED — the daily reason to open the app: today's meals, or one pick for tonight sized to the protein left.
- 2026-12-08 — (audit round 3, no issue) Trim Home + rewrite its stated purpose (G6) — APPROVED — the draft folds into This Week; the header says "high-protein dinners sized to your training"; Backup & Restore moves to the 👤 sheet.
- 2026-12-08 — #185 Photos for the 20 dinners the app shows most (G7) — APPROVED — "You shoot top dinners": owner photographs them as he cooks; measured shot list in the issue.
- 2026-12-08 — #184 main-guard false alarm — APPROVED (fixed) — retry + PR-commit coverage; the deploy artifact is now named per attempt so a re-run can deploy.
- 2026-12-08 — (audit round 3, no issue) Recipe page: Log to tracker joins the Back/Home row — APPROVED (fixed) — it covered "Cooked it" on open.
- 2026-12-08 — (audit round 2, no issue) The Cookbook's core job is a training-fuel companion to the workout app — APPROVED — the workout app is in weekly use and the Cookbook isn't (0 synced Cookbook accounts active in 30 days); build on the habit that exists. Cookbook side first; a workout-app "Refuel" link is a later item in that repo.
- 2026-12-08 — (audit round 2, no issue) Home leads with a "Refuel pick" on a day you trained — APPROVED — one dinner that closes today's protein gap, one tap to add to tonight; takes the existing single suggestion slot (C-09), nothing stacks.
- 2026-12-08 — (audit round 2, no issue) On-device "Your kitchen" stats — APPROVED — derived from stores already on the device, nothing sent anywhere; the way to see signed-out use, which Supabase can't.
- 2026-12-08 — (audit round 2, no issue) Recipe standard: a macro panel must add up — APPROVED — already enforced by validate-recipes.js's ATWATER_KNOWN (named list, max(60 kcal, 12%)), which is stricter than the 15% count ratchet the interview offered; kept as is.
- 2026-12-08 — #183 Verify the 8 recipes whose calories don't match their macros — APPROVED — "Flag, you verify": owner checks each against its source; only confirmed numbers change.
- 2026-12-08 — (audit round 2, no issue) Heritage collections (Kelli Cross' Recipes, Family Recipes) — DEFERRED — keep them; add family recipes as the owner hands them off; no engineering effort there.
- 2026-12-08 — #171 CI idea: Home is usable sooner on a cook's first visit over a weak signal — DEFERRED — owner audit interview: keep the no-build-pipeline rule for now; it helps only first visits and the first open after an update. No review date set.
- 2026-12-08 — (audit, no issue) Two-person sharing with Bri — DEFERRED — "Solo for now": build for one cook; revisit sharing once the app is in weekly use.
- 2026-12-08 — (audit, no issue) A weekly Sunday cue to plan meals — REJECTED — "No cue": neither the Sunday brief nor an in-app card.
- 2026-12-08 — (audit, no issue) Home's one-tap draft fills dinners only — APPROVED — the 21-meal draft produced a grocery list too long to shop.
- 2026-12-08 — (audit, no issue) Grocery amounts read "as you'd buy" — APPROVED — counts stay counts, weights round up; no "0" or decimal amounts.
- 2026-12-08 — (audit, no issue) Split CLAUDE.md into an index plus reference docs — APPROVED — same split both sibling apps made on Dec 1–2.
- 2026-12-08 — (audit, no issue) main-guard alert workflow — APPROVED — ported from Cross-Household-.
- 2026-12-04 — #175 CI idea: every overlay's way out is a full-size tap, and the touch gate opens overlays — APPROVED (shipped) — no reason given
- 2026-12-04 — #174 CI idea: a recipe shared from another app imports in one tap — APPROVED (shipped) — no reason given
- 2026-12-04 — #172 CI idea: Cooking Mode is one tap from opening a recipe — APPROVED (shipped) — no reason given
- 2026-12-04 — #170 CI idea: a broken live deploy is noticed within a day — APPROVED (shipped) — no reason given
- 2026-12-04 — #169 CI idea: a swapped-letter typo still finds the recipe — APPROVED (shipped) — "build it" (approved 2026-11-30)
