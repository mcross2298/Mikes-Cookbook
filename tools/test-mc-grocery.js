#!/usr/bin/env node
'use strict';
/* ==========================================================================
   test-mc-grocery.js — regression coverage for mc-grocery.js's `need` field,
   the pantry-quantity comparison feed added alongside mc-pantry.js's first
   UI slice (roadmap: "Real Pantry Inventory").

   Pinned here, not left to be discovered later by hand in cookbook-home.js:
   - A merged row with exactly one contributing bucket exposes a
     re-resolvable (qty, unit) `need` pair — for both a real vol/wt
     conversion bucket and a raw-unit bucket.
   - A row this file itself fragments across TWO unit families (the
     "genuinely harder" case mc-grocery.js's own header calls out) comes
     back `need: null` rather than guessing which bucket is "the" need.
   - The `need` pair round-trips through MCUnits.resolveUnit() to the exact
     same bucket buildGrocery() itself computed — asserted directly by
     feeding it straight into MCPantry.compare() end to end, not just
     checked in isolation.

   Run: node tools/test-mc-grocery.js
   ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; } else { fail++; console.error('::error::' + name); } }
function eq(name, a, b) { ok(name + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')', a === b); }
// Value stream audit, December 2026: the list for one made-up week.
function listFor(lists) {
  const by = {}, plan = lists.map((l, i) => { by['v' + i] = { recipe_id: 'v' + i, ingredients_by_serving: { serving_2: l } }; return { uid: 'v' + i, id: 'v' + i, serving: 2 }; });
  const a = loadApp();
  a.MCGrocery.configure({ recipeById: (id) => by[id], planMeals: () => plan });
  return a.MCGrocery.buildGrocery().reduce((o, s) => { s.rows.forEach((r) => { o[r.item] = r.qty; }); return o; }, {});
}
function approx(name, a, b, tol) {
  tol = tol == null ? 1e-6 : tol;
  ok(name + ' (got ' + a + ', want ~' + b + ')', typeof a === 'number' && Math.abs(a - b) < tol);
}

function loadApp() {
  const sb = {};
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'mc-units.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'mc-pantry.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'mc-grocery.js'), 'utf8'), sb);
  return sb;
}
const app = loadApp();
const G = app.MCGrocery;
const P = app.MCPantry;

/* ── Fixtures: fake recipes + a fake planned week ─────────────────────────
   buildGrocery() only calls recipeById() and planMeals() — see this file's
   own header ("five things from the host"), so those are the only two
   hooks this test needs to supply. */
const RECIPES = {
  r1: { recipe_id: 'r1', ingredients_by_serving: { serving_2: [
    { item: 'Olive Oil', quantity: '2', unit: 'tbsp', category: 'Pantry' }
  ] } },
  r2: { recipe_id: 'r2', ingredients_by_serving: { serving_2: [
    { item: 'Taco Seasoning', quantity: '1', unit: 'packet', category: 'Pantry' }
  ] } },
  // Same merge identity (category + "butter"), two different unit families
  // across two planned meals — buildGrocery() must fragment this into two
  // buckets on one row.
  r3a: { recipe_id: 'r3a', ingredients_by_serving: { serving_2: [
    { item: 'Butter', quantity: '2', unit: 'tbsp', category: 'Dairy' }
  ] } },
  r3b: { recipe_id: 'r3b', ingredients_by_serving: { serving_2: [
    { item: 'Butter', quantity: '4', unit: 'oz', category: 'Dairy' }
  ] } }
};
const PLAN = [
  { uid: 'u1', id: 'r1', serving: 2 },
  { uid: 'u2', id: 'r2', serving: 2 },
  { uid: 'u3', id: 'r3a', serving: 2 },
  { uid: 'u4', id: 'r3b', serving: 2 }
];
G.configure({
  recipeById: function (id) { return RECIPES[id] || null; },
  planMeals: function () { return PLAN; }
});

const cats = G.buildGrocery();
function findRow(item) {
  for (const c of cats) {
    const r = c.rows.filter(function (row) { return row.item === item; })[0];
    if (r) return r;
  }
  return null;
}

/* ── 1. Single conv bucket (vol) exposes a re-resolvable need ────────────── */
{
  const row = findRow('Olive Oil');
  ok('1a. Olive Oil row found', !!row);
  ok('1b. need is present for a single-bucket conv row', !!(row && row.need));
  eq('1c. need.unit is the vol base unit (tsp)', row.need.unit, 'tsp');
  approx('1d. need.qty is the base-unit amount (2 tbsp = 6 tsp)', row.need.qty, 6);

  // Round-trips through MCPantry.compare() exactly like the real bucket would.
  const enoughR = P.compare(G.groceryMergeName(row.item), row.need.qty, row.need.unit, 1, 'cup');
  eq('1e. 1 cup on hand covers a 2 tbsp need (round-tripped through `need`)', enoughR.status, 'enough');
  const shortR = P.compare(G.groceryMergeName(row.item), row.need.qty, row.need.unit, 1, 'tbsp');
  eq('1f. 1 tbsp on hand is short of a 2 tbsp need (round-tripped through `need`)', shortR.status, 'short');
}

/* ── 2. Single raw bucket exposes a re-resolvable need ────────────────────── */
{
  const row = findRow('Taco Seasoning');
  ok('2a. Taco Seasoning row found', !!row);
  ok('2b. need is present for a single-bucket raw row', !!(row && row.need));
  eq('2c. need.unit is the raw unit itself', row.need.unit, 'packet');
  eq('2d. need.qty is the summed amount', row.need.qty, 1);

  const shortR = P.compare(G.groceryMergeName(row.item), row.need.qty, row.need.unit, 0.5, 'packet');
  // 0.5 packets isn't a real input a cook would type, but proves the raw
  // family compares on the exact unit `need` carried through.
  eq('2e. round-tripped raw need compares correctly', shortR.status, 'short');
}

/* ── 3. A row fragmented across two unit families -> need: null ──────────── */
{
  const row = findRow('Butter');
  ok('3a. Butter row found', !!row);
  ok('3b. two buckets actually contributed (2 tbsp vol + 4 oz wt)', row && row.qty.indexOf('·') >= 0);
  eq('3c. need is null for a multi-bucket row — never guess which bucket is "the" need', row && row.need, null);
}

/* ── 4. prettyMeasure is exported for formatting a `short` amount ────────── */
{
  ok('4a. prettyMeasure is exported', typeof G.prettyMeasure === 'function');
  eq('4b. prettyMeasure formats a base-unit vol amount', G.prettyMeasure(6, 'vol'), '2 tbsp');
}

/* ── 5. groceryItemCount() is quantity-aware (roadmap §2.2 follow-up) ────── */
{
  const pantryKey = function (s) { return (s || '').trim().toLowerCase(); };

  // No pantry hooks at all -> the documented default ("no recorded
  // quantities") reproduces the original binary behavior: nothing is
  // marked a staple, so every row (Olive Oil, Taco Seasoning, Butter)
  // still needs buying.
  G.configure({ loadPantry: function () { return new Set(); }, loadPantryQty: function () { return {}; }, pantryKey: pantryKey });
  eq('5a. no pantry data at all -> every row counts', G.groceryItemCount(), 3);

  // Olive oil marked a staple with NO recorded quantity -> falls back to
  // the original "any staple flag suppresses the row" behavior.
  G.configure({
    loadPantry: function () { return new Set([pantryKey('Olive Oil')]); },
    loadPantryQty: function () { return {}; }
  });
  eq('5b. staple with no recorded quantity is still suppressed (binary fallback)', G.groceryItemCount(), 2);

  // Olive oil marked a staple WITH a recorded amount that's short of the
  // week's actual need (need is 6 tsp / 2 tbsp; only 1 tsp on hand) ->
  // quantity-aware: still counts, doesn't silently disappear.
  G.configure({
    loadPantry: function () { return new Set([pantryKey('Olive Oil')]); },
    loadPantryQty: function () { return { 'olive oil': { qty: 1, unit: 'tsp' } }; }
  });
  eq('5c. staple recorded SHORT of the need still counts', G.groceryItemCount(), 3);

  // Same staple, but the recorded amount actually covers the week's need
  // (1 cup on hand vs. a 2 tbsp need) -> suppressed, same as the binary case.
  G.configure({
    loadPantry: function () { return new Set([pantryKey('Olive Oil')]); },
    loadPantryQty: function () { return { 'olive oil': { qty: 1, unit: 'cup' } }; }
  });
  eq('5d. staple recorded ENOUGH for the need is suppressed', G.groceryItemCount(), 2);

  // Butter is the multi-bucket row (need: null) — even with a real
  // recorded quantity, there's nothing to compare against, so it falls
  // back to the binary staple check rather than guessing.
  G.configure({
    loadPantry: function () { return new Set([pantryKey('Butter')]); },
    loadPantryQty: function () { return { butter: { qty: 1, unit: 'oz' } }; }
  });
  eq('5e. a need:null row (fragmented across unit families) falls back to binary', G.groceryItemCount(), 2);

  // Reset to the defaults so this file's own module-load-order doesn't leak
  // pantry state into any test appended after this block in the future.
  G.configure({ loadPantry: function () { return new Set(); }, loadPantryQty: function () { return {}; } });
}

/* ── 6. "As you'd buy" (owner decision 2026-12-08) ───────────────────────
   Measured on main before the fix, every recipe's own list at 2 servings:
   132 of 1,738 rows showed a two-decimal amount ("2.15 oz Carrot") and 2
   showed "0 oz"; a merged week showed "17 2/3 oz" of beef and "17 tbsp" of
   oil. Each assertion below fails on that main. */
{
  const M = G.prettyMeasure;
  eq('6a. an authored-clean amount is unchanged', M(6, 'vol'), '2 tbsp');
  eq('6b. 1/4 cup still reads as a quarter cup', M(12, 'vol'), '1/4 cup');
  eq('6c. 17 tbsp rounds up to the next quarter cup, not "17 tbsp"', M(51, 'vol'), '1 1/4 cups');
  eq('6d. 17 2/3 oz rounds up to 1 1/4 lb', M(17 + 2 / 3, 'wt'), '1 1/4 lb');
  eq('6e. 2.82 oz rounds up to a quarter ounce, never two decimals', M(2.82, 'wt'), '3 oz');
  eq('6f. a few grams of basil reads in grams, never "0 oz"', M(3 / 28.349523125, 'wt'), '3 g');
  eq('6g. 0.88 tsp rounds up to 1 tsp', M(0.88, 'vol'), '1 tsp');
  eq('6h. a trace reads as a pinch, never "0 tsp"', M(0.02, 'vol'), 'pinch');
  eq('6i. prettyQty never returns "0" for a real amount', G.prettyQty(0.02), '1/4');
  eq('6j. prettyQty never returns two decimals', G.prettyQty(2.15), '2 1/4');

  // A counted item the density table bridged to weight stays a count.
  const R2 = {
    c1: { recipe_id: 'c1', ingredients_by_serving: { serving_2: [{ item: 'Carrot', quantity: '1', unit: '', category: 'Produce' }] } },
    c2: { recipe_id: 'c2', ingredients_by_serving: { serving_2: [{ item: 'Carrots', quantity: '1', unit: '', category: 'Produce' }] } }
  };
  G.configure({ recipeById: id => R2[id] || null, planMeals: () => [{ uid: 'a', id: 'c1', serving: 2 }, { uid: 'b', id: 'c2', serving: 2 }] });
  const crow = G.buildGrocery().reduce((a, g) => a.concat(g.rows), [])[0];
  eq('6k. two counted carrots read "2", not an ounce estimate', crow && crow.qty, '2');
  ok('6l. the weight estimate is still one tap away (derived note)', crow && crow.derived && crow.derived.length === 1);
  ok('6m. need still carries the exact weight for the pantry comparison', crow && crow.need && crow.need.unit === 'oz' && crow.need.qty > 0);

  // Corpus sweep: every recipe's own list, as the measurement above did.
  const sb = { window: null }; sb.window = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'recipes-data.js'), 'utf8') + ';window.RECIPES=RECIPES;', sb);
  let rows = 0, zero = 0, twoDec = 0; const bad = [];
  sb.RECIPES.forEach(function (r) {
    const tier = r.ingredients_by_serving && (r.ingredients_by_serving.serving_2 ? 2 : Number(Object.keys(r.ingredients_by_serving)[0].split('_')[1]));
    G.configure({ recipeById: () => r, planMeals: () => [{ uid: 'x', id: r.recipe_id, serving: tier }] });
    G.buildGrocery().forEach(function (g) { g.rows.forEach(function (row) {
      rows++;
      if (/(^|· )0 [a-z]/.test(row.qty)) { zero++; bad.push(r.recipe_id + ': ' + row.qty + ' ' + row.item); }
      // An authored package size ("(5.2-oz) package") is a label, not an amount.
      if (/\d\.\d/.test(row.qty.replace(/\([^)]*\)/g, ''))) { twoDec++; bad.push(r.recipe_id + ': ' + row.qty + ' ' + row.item); }
    }); });
  });
  ok('6n. corpus sweep covered real rows (' + rows + ')', rows > 1000);
  eq('6o. no grocery row in the corpus reads "0 <unit>"', zero, 0);
  eq('6p. no grocery row in the corpus reads a decimal amount', twoDec, 0);
  if (bad.length) console.error(bad.slice(0, 10).join('\n'));
  G.configure({ recipeById: function (id) { return RECIPES[id] || null; }, planMeals: function () { return PLAN; } });
}

/* ── 7. Garlic cloves and Garlic are one row (#182) ─────────────────────────
   101 corpus lines author "Garlic cloves" with no unit (a count of cloves);
   44 author "Garlic" in cloves. Same product, so one row, and the count
   reads as cloves, plural only when it is more than one. */
{
  const GR = {
    g1: { recipe_id: 'g1', ingredients_by_serving: { serving_2: [
      { item: 'Garlic cloves', quantity: '3', unit: '', category: 'Produce' } ] } },
    g2: { recipe_id: 'g2', ingredients_by_serving: { serving_2: [
      { item: 'Garlic', quantity: '1', unit: 'clove', category: 'Produce' } ] } },
    g3: { recipe_id: 'g3', ingredients_by_serving: { serving_2: [
      { item: 'Garlic', quantity: '2', unit: 'tsp', category: 'Produce' } ] } },
    g4: { recipe_id: 'g4', ingredients_by_serving: { serving_2: [
      { item: 'Garlic clove', quantity: '1', unit: '', category: 'Produce' } ] } }
  };
  function rowsFor(ids) {
    G.configure({ recipeById: function (id) { return GR[id] || null; },
      planMeals: function () { return ids.map(function (id, i) { return { uid: 'u' + i, id: id, serving: 2 }; }); } });
    const out = [];
    G.buildGrocery().forEach(function (g) { g.rows.forEach(function (r) { if (/garlic/i.test(r.item)) out.push(r); }); });
    return out;
  }
  let rows = rowsFor(['g1', 'g2']);
  eq('7a. "Garlic cloves" and "Garlic" in cloves merge into one row', rows.length, 1);
  eq('7b. ...counted as cloves', rows[0] && rows[0].qty, '4 cloves');
  rows = rowsFor(['g2', 'g1']);
  eq('7c. the plural reads right whichever recipe comes first', rows[0] && rows[0].qty, '4 cloves');
  rows = rowsFor(['g1', 'g2', 'g3']);
  eq('7d. a teaspoon amount joins the same row, not a second one', rows.length, 1);
  rows = rowsFor(['g4']);
  eq('7e. one clove reads singular', rows[0] && rows[0].qty, '1 clove');
  eq('7f. the identity key is shared', G.groceryMergeName('Garlic cloves'), G.groceryMergeName('Garlic'));
  G.configure({ recipeById: function (id) { return RECIPES[id] || null; }, planMeals: function () { return PLAN; } });
}

/* ── 8. Package sizes and counted cuts (#182) ─────────────────────────────
   Measured on main with all 318 recipes planned at once: 141 rows showed two
   amounts side by side. "Boneless, skinless chicken thighs => 28 · 8 oz",
   "Frozen cauliflower rice => 1 bag · 8 oz", "Ground turkey => 3 lb · 1
   package": the recipes wrote the package's weight inside the unit, and the
   comma in "Boneless, skinless" missed the DENSITY row. 8a-8i fail on main. */
{
  const U = app.MCUnits;
  const pk = U.packageSize('(16-oz) bag');
  ok('8a. "(16-oz) bag" is one 16-oz bag', pk && pk.oz === 16 && pk.word === 'bag' && !pk.total);
  const tot = U.packageSize('medium (~1 lb)');
  ok('8b. a size on a counted item is the total ("3 medium (~1 lb)")', tot && tot.oz === 16 && tot.total);
  const each = U.packageSize('large (about 14 oz each)');
  ok('8c. ...unless it says "each"', each && each.oz === 14 && !each.total);
  eq('8d. a plain unit is not a package', U.packageSize('oz'), null);

  const R8 = {
    p1: { recipe_id: 'p1', ingredients_by_serving: { serving_2: [{ item: 'Frozen cauliflower rice', quantity: '1', unit: '(16-oz) bag', category: 'Produce' }] } },
    p2: { recipe_id: 'p2', ingredients_by_serving: { serving_2: [{ item: 'Frozen cauliflower rice', quantity: '8', unit: 'oz', category: 'Produce' }] } },
    p3: { recipe_id: 'p3', ingredients_by_serving: { serving_2: [{ item: 'Frozen cauliflower rice', quantity: '1', unit: '(16-oz) bags', category: 'Produce' }] } },
    t1: { recipe_id: 't1', ingredients_by_serving: { serving_2: [{ item: 'Boneless, skinless chicken thighs', quantity: '4', unit: '', category: 'Meat' }] } },
    t2: { recipe_id: 't2', ingredients_by_serving: { serving_2: [{ item: 'Boneless, skinless chicken thighs', quantity: '8', unit: 'oz', category: 'Meat' }] } },
    b1: { recipe_id: 'b1', ingredients_by_serving: { serving_2: [{ item: 'Boneless skinless chicken breasts', quantity: '4', unit: '(600g total)', category: 'Meat' }] } }
  };
  function rows8(ids) {
    G.configure({ recipeById: id => R8[id] || null, planMeals: () => ids.map((id, i) => ({ uid: 'q' + i, id: id, serving: 2 })) });
    return G.buildGrocery().reduce((a, g) => a.concat(g.rows), []);
  }
  let r = rows8(['p1', 'p3']);
  eq('8e. two same-size bags read as bags, pluralized', r[0] && r[0].qty, '2 (16-oz) bags');
  r = rows8(['p1', 'p2']);
  eq('8f. a bag and a loose weight sum to one weight', r[0] && r[0].qty, '1 1/2 lb');
  r = rows8(['t1', 't2']);
  ok('8g. counted thighs and weighed thighs make one amount, not "4 · 8 oz"', r.length === 1 && !/·/.test(r[0].qty));
  r = rows8(['b1']);
  eq('8h. "4 (600g total)" stays a count of 4', r[0] && r[0].qty, '4');
  ok('8i. ...and keeps the authored 600 g, not 4 x 600 g', r[0] && r[0].derived && r[0].derived[0] === '4 each ≈ 600 g');
  G.configure({ recipeById: function (id) { return RECIPES[id] || null; }, planMeals: function () { return PLAN; } });
}

/* ── Fleet audit C-ENG-006: a serving with no authored tier still shops ──── */
{
  const R9 = { s9: { recipe_id: 's9', native_serving: 2, ingredients_by_serving: {
    serving_2: [{ item: 'Olive Oil', quantity: '2', unit: 'tbsp', category: 'Pantry' }],
    serving_4: [{ item: 'Olive Oil', quantity: '4', unit: 'tbsp', category: 'Pantry' }] } } };
  function oilAt(serving) {
    G.configure({ recipeById: id => R9[id] || null, planMeals: () => [{ uid: 'z', id: 's9', serving: serving }] });
    const rows = G.buildGrocery().reduce((a, g) => a.concat(g.rows), []);
    return rows.filter(r => r.item === 'Olive Oil')[0] || null;
  }
  const at3 = oilAt(3), at118 = oilAt(1.18), at4 = oilAt(4);
  ok('C-ENG-006a. serving 3 (no tier) still lists the ingredient', !!at3);
  approx('C-ENG-006b. ...scaled from the native tier (2 tbsp x 3/2 = 9 tsp)', at3 && at3.need && at3.need.qty, 9);
  ok('C-ENG-006c. a fractional macro-fit serving (1.18) still lists it', !!at118);
  approx('C-ENG-006d. an authored tier is used as written (4 tbsp = 12 tsp)', at4 && at4.need && at4.need.qty, 12);
  G.configure({ recipeById: function (id) { return RECIPES[id] || null; }, planMeals: function () { return PLAN; } });
}

{
  const ing = (item, quantity, unit) => ({ item, quantity, unit, category: 'Pantry' });
  eq('two recipes that each use a packet need two', listFor([[ing('Taco seasoning', '1', 'packet')], [ing('Taco seasoning', '1', 'packet')]])['Taco seasoning'], '2 packets');
  eq('spoonfuls still mean one packet', listFor([[ing('Italian seasoning', '2', 'tsp')], [ing('Italian seasoning', '1', 'tbsp')]])['Italian seasoning'], '1 packet');
  eq('a range buys its high end and adds up', listFor([[ing('Rice', '1-2', 'cups')], [ing('Rice', '1', 'cup')]]).Rice, '3 cups');
  eq('"1/4 cup + 1 tbsp" adds up', listFor([[ing('Honey', '1/4 cup + 1 tbsp', '')], [ing('Honey', '3', 'tbsp')]]).Honey, '1/2 cup');
  eq('words are still listed as words', listFor([[ing('Parsley', '4-inch', 'section')]]).Parsley, '4-inch section');
}

console.log(`test-mc-grocery: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
