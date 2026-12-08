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
