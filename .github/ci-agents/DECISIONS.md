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

- 2026-12-04 — #175 CI idea: every overlay's way out is a full-size tap, and the touch gate opens overlays — APPROVED (shipped) — no reason given
- 2026-12-04 — #174 CI idea: a recipe shared from another app imports in one tap — APPROVED (shipped) — no reason given
- 2026-12-04 — #172 CI idea: Cooking Mode is one tap from opening a recipe — APPROVED (shipped) — no reason given
- 2026-12-04 — #170 CI idea: a broken live deploy is noticed within a day — APPROVED (shipped) — no reason given
- 2026-12-04 — #169 CI idea: a swapped-letter typo still finds the recipe — APPROVED (shipped) — "build it" (approved 2026-11-30)
