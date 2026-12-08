#!/usr/bin/env node
'use strict';
/* ==========================================================================
   check-docs.js — fail CI when the docs describe an app that no longer exists
   (audit C-11).

   Why this exists. At audit time CLAUDE.md and ROADMAP.md both claimed 160
   recipes and quick-tour.html claimed 144; there were 318. CLAUDE.md described
   cookbook-home.js as "~140 KB, ~3.2k lines" when it was 217 KB / 4,928, put
   recipes-data.js at "~600 KB" when it was 1.04 MB, said the service worker
   was network-first for HTML two rounds after LS-4 made it
   stale-while-revalidate, and stated "there is no bottom tab bar" while
   index.html shipped one. README.txt still described a three-tab shell
   (Home / Recipes / Favorites) that hasn't existed for several releases.

   That matters more here than in most projects: these files are the first
   thing read at the start of every session, human or AI, so stale context
   gets re-injected into every piece of work. The repo's answer so far was a
   "process rule" — discipline. Discipline is what produced the numbers above.
   build-sw.py --check already solved this exact class of problem for the
   precache list; this is the same idea for prose.

   Design notes:
     • Counts are checked exactly. A recipe count is either right or wrong.
     • File sizes are checked with a tolerance (SIZE_TOLERANCE), because a
       doc saying "~217 KB" shouldn't fail CI over a 200-byte edit. The
       tolerance is wide enough to ignore normal churn and narrow enough to
       catch the 2x drift that actually happened.
     • Structural claims are checked against the source they describe, not
       against a hardcoded expectation, so they stay true if the app changes.
     • Every check names the file and line so the fix is obvious.

   Run: node tools/check-docs.js
   ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SIZE_TOLERANCE = 0.20;          // ±20% before a size claim is "stale"

function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function kb(rel) { return fs.statSync(path.join(ROOT, rel)).size / 1024; }
function lines(rel) { return read(rel).split('\n').length; }

// Load the data layer the same way the browser does (and the same way
// validate-recipes.js does) — vm-execute it with window pointed at a sandbox.
function loadData() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(read('recipes-data.js'), sandbox);
  return sandbox.window;
}

const D = loadData();
const RECIPES = D.RECIPES || [];
const COLLECTIONS = D.COLLECTIONS || [];
const LIVE = COLLECTIONS.filter((c) => c.status === 'live');
const CATEGORIES = new Set(RECIPES.map((r) => r.dish_category)).size;

const problems = [];

function lineOf(src, matchText) {
  const idx = src.indexOf(matchText);
  if (idx < 0) return 0;
  return src.slice(0, idx).split('\n').length;
}

// A claim whose captured number must equal `expected` exactly.
function exact(file, re, expected, label) {
  const src = read(file);
  const m = src.match(re);
  if (!m) {
    problems.push(`${file}: expected to find a ${label} claim matching ${re} — did the wording change? Update this check or restore the claim.`);
    return;
  }
  const got = Number(m[1]);
  if (got !== expected) {
    problems.push(`${file}:${lineOf(src, m[0])}: ${label} says ${got}, actual is ${expected}`);
  }
}

// A claim whose captured number must be within SIZE_TOLERANCE of `expected`.
function approx(file, re, expected, label, unit) {
  const src = read(file);
  const m = src.match(re);
  if (!m) {
    problems.push(`${file}: expected to find a ${label} claim matching ${re} — did the wording change? Update this check or restore the claim.`);
    return;
  }
  const got = Number(m[1]);
  const drift = Math.abs(got - expected) / expected;
  if (drift > SIZE_TOLERANCE) {
    problems.push(`${file}:${lineOf(src, m[0])}: ${label} says ~${got}${unit}, actual is ${expected.toFixed(0)}${unit} (${(drift * 100).toFixed(0)}% off)`);
  }
}

// A claim that must not be present when the thing it denies is actually true.
function contradicted(file, phrase, isActuallyTrue, explanation) {
  const src = read(file);
  if (!isActuallyTrue) return;
  const idx = src.indexOf(phrase);
  if (idx >= 0) {
    problems.push(`${file}:${lineOf(src, phrase)}: says "${phrase}" — ${explanation}`);
  }
}

/* The tour's prose lives in quick-tour-data.js now, not in the page — it moved
   there when quick-tour-full.html started rendering the same slides as one
   document. Every claim below that used to name quick-tour.html names this
   instead; the rule is about the tour's copy, not about which file holds it.
   (tools/check-tour-coverage.js made the same move for the same reason.) */
const TOUR_TEXT = 'quick-tour-data.js';

/* CLAUDE.md became a short index on 2026-12-08 (owner decision; the same
   split both sibling apps made). The full file map moved, unchanged, to
   docs/reference/files.md, so every claim that lived in a file-map row is
   read THERE now — a claim moved to a file a gate isn't reading is a gate
   that silently passes. Structural claims that must never come back are
   checked in CLAUDE.md and in every reference doc. */
const FILES_REF = 'docs/reference/files.md';
const ALL_GUIDES = ['CLAUDE.md', 'docs/reference/files.md', 'docs/reference/state.md', 'docs/reference/ci.md'];

/* ── Recipe / collection counts ───────────────────────────────────────── */
exact(FILES_REF, /`RECIPES` array \((\d+) recipes\)/, RECIPES.length, 'recipe count');
exact('ROADMAP.md', /- \*\*(\d+) recipes\*\* across/, RECIPES.length, 'recipe count');
exact('ROADMAP.md', /across \*\*(\d+) dish categories\*\*/, CATEGORIES, 'dish-category count');
exact(TOUR_TEXT, /(\d+) recipes · serving scaling/, RECIPES.length, 'recipe count');
exact('quick-tour-overview.html', /📖 (\d+) recipes/, RECIPES.length, 'recipe count');
// The tour's own collection/dish-type counts. These were "5 live collections ·
// 9 categories" when the app had 13 and 11 — the same drift C-11 found in the
// recipe counts, one paragraph over, so they get the same treatment.
exact(TOUR_TEXT, /(\d+) live collections · \d+ dish types/, LIVE.length, 'live-collection count');
exact(TOUR_TEXT, /\d+ live collections · (\d+) dish types/, CATEGORIES, 'dish-type count');
exact('README.txt', /RECIPES: (\d+) recipes/, RECIPES.length, 'recipe count');
exact('README.txt', /COLLECTIONS: (\d+) live/, LIVE.length, 'live-collection count');
exact('CLAUDE.md', /\*\*Collections\*\* \(`COLLECTIONS`, (\d+) live\)/, LIVE.length, 'live-collection count');

/* ── File-size claims (tolerance) ─────────────────────────────────────── */
approx(FILES_REF, /\*\*The data layer\*\* \(~([\d.]+)k lines/, lines('recipes-data.js') / 1000, 'recipes-data.js line count', 'k lines');
approx(FILES_REF, /\*\*The data layer\*\* \(~[\d.]+k lines \/ ~([\d.]+) MB\)/, kb('recipes-data.js') / 1024, 'recipes-data.js size', ' MB');
approx(FILES_REF, /Shell controller \(~(\d+) KB/, kb('cookbook-home.js'), 'cookbook-home.js size', ' KB');
approx(FILES_REF, /Shell controller \(~\d+ KB, ~([\d.]+)k lines\)/, lines('cookbook-home.js') / 1000, 'cookbook-home.js line count', 'k lines');
approx(FILES_REF, /all component styles \(~(\d+) KB\)/, kb('cookbook.css'), 'cookbook.css size', ' KB');

/* ── Structural claims ────────────────────────────────────────────────── */
ALL_GUIDES.forEach((f) => contradicted(f, 'There is **no bottom tab bar**.',
  /class="tab-bar"/.test(read('index.html')),
  'index.html ships a persistent tab bar (`<nav class="tab-bar">`). Describe what it actually is.'));
contradicted(TOUR_TEXT, "There's no bottom tab bar",
  /class="tab-bar"/.test(read('index.html')),
  'index.html ships a persistent tab bar. Update the tour copy.');
contradicted('quick-tour-overview.html', 'no bottom tab bar',
  /class="tab-bar"/.test(read('index.html')),
  'index.html ships a persistent tab bar. Update the overview copy.');
// The shell's screen count is a structural claim: it must match the number of
// <section class="screen"> panels index.html actually ships.
{
  const html = read('index.html');
  const panels = (html.match(/class="screen[^"]*" id="screen-/g) || []).length;
  const md = read('CLAUDE.md');
  const m = md.match(/It holds (\w+) `<section/);
  const WORDS = { four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
  if (!m) {
    problems.push("CLAUDE.md: couldn't find the shell screen-count claim (\"It holds <n> `<section\")");
  } else if (WORDS[m[1]] !== panels) {
    problems.push(`CLAUDE.md:${lineOf(md, m[0])}: says the shell holds ${m[1]} screen panels, index.html ships ${panels}`);
  }
}

ALL_GUIDES.forEach((f) => contradicted(f, 'network-first for HTML',
  /stale-while-revalidate/.test(read('sw.js')),
  'sw.js uses stale-while-revalidate for HTML (audit LS-4), not network-first.'));

/* ── The index points at every reference doc, and stays an index ─────── */
{
  const md = read('CLAUDE.md');
  ALL_GUIDES.slice(1).forEach((f) => {
    if (md.indexOf('`' + f + '`') < 0) problems.push(`CLAUDE.md: no longer points at ${f}, so its detail is orphaned`);
  });
  // Both sibling apps' splits had a size budget in mind; this one is ~31 KB.
  // A file creeping back toward 140 KB is a changelog regrowing, not a rule.
  const kbNow = Buffer.byteLength(md) / 1024;
  if (kbNow > 45) problems.push(`CLAUDE.md is ${kbNow.toFixed(0)} KB; put detail in docs/reference/ (budget 45 KB)`);
}

/* ── Report ───────────────────────────────────────────────────────────── */
if (problems.length) {
  const inCI = !!process.env.GITHUB_ACTIONS;
  problems.forEach((p) => {
    if (inCI) console.log('::error::' + p);
    else console.error('FAIL: ' + p);
  });
  console.error(`\ncheck-docs: ${problems.length} stale doc claim(s). ` +
    'Fix the prose (or the check, if the wording legitimately changed).');
  process.exit(1);
}
console.log(`check-docs: docs match the code — ${RECIPES.length} recipes, ` +
  `${LIVE.length} live collections, ${CATEGORIES} dish categories.`);
