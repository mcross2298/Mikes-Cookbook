#!/usr/bin/env node
'use strict';
/* test-mc-rehearsal.js — a made-up cook's weeks, on real pages, with a stand-in
   cloud (tools/fake-cloud.js) under the app's real sync code. After each step the
   screen, the phone's stores and the synced copy have to tell the same story.
   Each case is a fault the value stream audit found (value-stream-roadmap.md).

     node tools/test-mc-rehearsal.js <baseUrl> [--only case]                    */
const { chromium } = require('playwright');
const { FakeCloud } = require('./fake-cloud');
const base = process.argv[2];
if (!base) { console.error('usage: node tools/test-mc-rehearsal.js <baseUrl> [--only case]'); process.exit(2); }
const oi = process.argv.indexOf('--only'), only = oi > 0 ? process.argv[oi + 1] : '';

let pass = 0, fail = 0, browser;
const ok = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; return; }
  fail++; console.error('  ✗ ' + name + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, want, ms) {
  const end = Date.now() + (ms || 6000); let v;
  do { v = await fn().catch(() => null); if (JSON.stringify(v) === JSON.stringify(want)) return v; await sleep(150); } while (Date.now() < end);
  return v;
}
// December 2026: the 14th and the 21st are Mondays.
const ET = (d, t) => '2026-12-' + d + 'T' + (t || '19:30') + ':00-05:00';
const PLAN = 'mc-cookbook:mealplan', HIST = PLAN + ':history', MACRO = PLAN + ':macrohistory', COOKED = 'mc-cookbook:cooked', GROC = PLAN + ':grocery';
const CHILI = 'chicken-fajita-sweet-potato-bowl', BOWL = 'buffalo-ranch-turkey-burrito-bowl';   // one serving_1 tier each
const phone = (cloud, when, seed, signedIn) => cloud.device(browser, { base, at: when, seed, signedIn });
const meal = (uid, id, day, slot, more) => Object.assign({ uid, id, serving: 1, day, slot, completed: false, completedAt: null }, more);
const plan = (weekOf, ...meals) => ({ [PLAN]: JSON.stringify({ meals, startedAt: weekOf + 'T12:00:00.000Z', weekOf }) });
const goals = { mc_macros_v1: JSON.stringify({ v: 1, ts: 1, goals: { kcal: 2400, p: 150, f: 80, c: 220 }, days: {} }) };
const home = (d) => d.open('index.html');
const text = (d, sel) => d.page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), sel);
const tap = (d, name) => d.page.getByRole('button', { name, exact: true }).first().click();
const meals = async (d) => ((await d.get(PLAN)) || {}).meals || [];
const cooks = (o) => Object.values(o || {}).reduce((n, l) => n + l.length, 0);
const eaten = async (d, day) => (((((await d.get('mc_macros_v1')) || {}).days || {})[day] || {}).entries || []).length;
const push = async (d) => { await d.page.evaluate(() => MC_SYNC.push()); await sleep(200); };
const cookedIt = (d) => d.page.locator('.cook-log-btn').click();

const CASES = {
  // One dinner a night, logged from three different places, counted once each
  // and on the evening it was eaten.
  async week() {
    const d = await phone(new FakeCloud(), ET(14, '08:00'), {}, false);
    await home(d);
    await tap(d, 'Use this week');
    ok('Monday: the draft fills the week', (await meals(d)).map((m) => m.day), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const p = await d.get(PLAN);
    ok('Monday: the plan is for this week', p.weekOf, '2026-12-14');
    await d.at(ET(14)); await home(d); await tap(d, 'Log');
    ok('Monday 7:30 pm: the tracker has it on Monday', await eaten(d, '2026-12-14'), 1);
    ok('Monday 7:30 pm: so does the macro history', (await d.get(MACRO)).map((e) => e.date), ['2026-12-14']);
    ok('one dinner, one-day streak', await text(d, '.home-streak'), ['🔥 1-day streak']);

    await d.at(ET(15)); await d.open('recipe.html?id=' + p.meals[1].id);
    await cookedIt(d); await sleep(300);
    ok('Tuesday: Cooked it ticks the planned dinner', (await meals(d))[1].completed, true);
    ok('Tuesday: and puts it in the tracker', await eaten(d, '2026-12-15'), 1);
    ok('Tuesday: the button knows', await text(d, '.cook-log-btn'), ['🍳 Cooked it again']);
    await home(d);
    ok('Tuesday: Home has nothing left to log', await text(d, '.today-meal-check'), ['✓ Logged']);

    await d.at(ET(16)); await d.open('recipe.html?id=' + p.meals[2].id);
    await d.page.locator('.ckr-fab').click();
    await d.page.locator('.ckr-sheet .ckr-btn').first().click(); await sleep(400);
    await home(d); await tap(d, 'Log');
    ok('Wednesday: logged to the tracker, then on Home, is one plate', await eaten(d, '2026-12-16'), 1);
    ok('Wednesday: three evenings, three cooks', cooks(await d.get(COOKED)), 3);
    ok('Wednesday: a 3-day streak', await text(d, '.home-streak'), ['🔥 3-day streak']);

    await d.at(ET(17, '08:00')); await d.open('recipe.html?id=' + p.meals[2].id);
    ok('last night was yesterday', (await text(d, '.cook-log-last'))[0], 'Last cooked yesterday · 1 time');
    // Taking the entry back opens the meal again.
    d.page.once('dialog', (x) => x.accept());
    await d.page.locator('.cook-entry-del').click(); await sleep(300);
    ok('removing the cook un-ticks the meal', (await meals(d))[2].completed, false);
    ok('nothing broke', d.errors, []);
  },

  // Sunday and Monday recap the same week, and the plan does not come back.
  async monday() {
    const d = await phone(new FakeCloud(), ET(20, '10:00'), Object.assign({
      [GROC]: '["Pantry|olive oil"]',
      [COOKED]: JSON.stringify({ [CHILI]: [{ at: new Date(ET(14)).toISOString(), photo: null }], [BOWL]: [{ at: new Date(ET(13)).toISOString(), photo: null }] })
    }, plan('2026-12-14', meal('a', CHILI, 'Mon', 'Dinner', { completed: true }), meal('b', BOWL, 'Sun', 'Dinner'))), false);
    await home(d);
    const line = '1 of 7 days active · 1 meal cooked · 1/2 planned meals cooked';
    ok('Sunday: the recap is this week only', await text(d, '.recap-card .home-hero-eyebrow, .recap-line'), ['YOUR WEEK · DEC 14–20', line]);
    await d.at(ET(21, '08:00')); await home(d);
    ok('Monday: the same week, same numbers', await text(d, '.recap-line'), [line]);
    ok('Monday: last Sunday’s plan is gone', await meals(d), []);
    ok('Monday: it is in Past weeks', (await d.get(HIST)).map((w) => [w.weekOf, w.meals.length, w.grocery]), [['2026-12-14', 2, ['Pantry|olive oil']]]);
    ok('Monday: a fresh shopping list', await d.get(GROC), []);
    ok('Monday: a new draft is offered', await d.page.getByRole('button', { name: 'Use this week' }).count(), 1);
    ok('Monday: no dinner reads as logged', await text(d, '.today-meal-check'), []);
    await home(d);
    ok('opening again files nothing twice', (await d.get(HIST)).length, 1);
    // Reuse, from Past weeks.
    await d.open('index.html#planner'); await d.page.reload();
    await d.page.locator('.plan-history-head').click();
    d.page.once('dialog', (x) => x.accept());
    await tap(d, 'Reuse');
    ok('Reuse brings it back for this week, unlogged', [(await d.get(PLAN)).weekOf, (await meals(d)).map((m) => m.completed)], ['2026-12-21', [false, false]]);
    // Dismissed on Sunday stays dismissed on Monday.
    const e = await phone(new FakeCloud(), ET(20, '10:00'), { [COOKED]: JSON.stringify({ [CHILI]: [new Date(ET(15)).toISOString()] }) }, false);
    await home(e); await tap(e, 'Dismiss');
    await e.at(ET(21, '08:00')); await home(e);
    ok('one dismissal covers both days', await e.page.locator('.recap-card').count(), 0);
    ok('nothing broke', d.errors.concat(e.errors), []);
  },

  // An app left open over Sunday night.
  async midnight() {
    const d = await phone(new FakeCloud(), ET(20, '23:59'), plan('2026-12-14', meal('a', CHILI, 'Sun', 'Dinner')), false);
    await home(d);
    ok('Sunday: dinner is up', await text(d, '.today-meal-title'), ['Chicken Fajita Sweet Potato Bowl']);
    await d.page.evaluate((c) => localStorage.setItem('__clock', c), JSON.stringify([Date.parse(ET(21, '07:00')), Date.now()]));
    await d.page.evaluate((t) => { const R = Object.getPrototypeOf(Date), off = t - R.now(); window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }; document.dispatchEvent(new Event('visibilitychange')); }, Date.parse(ET(21, '07:00')));
    ok('back on Monday, without a reload: a new week', await until(() => text(d, '.today-meal-title'), []), []);
    ok('and the old one is filed', ((await d.get(HIST)) || []).length, 1);
  },

  async midweek() {
    const d = await phone(new FakeCloud(), ET(17, '10:00'), {}, false);
    await home(d);
    ok('Thursday: the draft says which days', (await text(d, '.autodraft-card .home-hero-eyebrow')), ['THIS WEEK · THURSDAY TO SUNDAY']);
    await tap(d, 'Use this week');
    ok('Thursday to Sunday only', (await meals(d)).map((m) => m.day), ['Thu', 'Fri', 'Sat', 'Sun']);
    // A dinner eaten tonight survives a new draft, and is not planned twice.
    await tap(d, 'Log');
    const before = (await meals(d))[0];
    await d.open('index.html#planner'); await d.page.reload();
    await d.page.locator('.plan-smart-btn').click();
    await d.page.locator('.smw-scope-select').selectOption('dinner');
    await d.page.locator('.smw-confirm-btn').click();
    const after = await meals(d);
    ok('Plan my week keeps the logged dinner and refills the rest', [after.length, after[0].uid === before.uid, after[0].completed], [4, true, true]);
    ok('nothing broke', d.errors, []);
  },

  async weekend() {
    const d = await phone(new FakeCloud(), ET(19, '10:00'), {}, false);
    await home(d);
    ok('Saturday: the draft is for next week', await text(d, '.autodraft-card .home-hero-eyebrow'), ['NEXT WEEK · DEC 21–27']);
    await tap(d, 'Use for next week');
    ok('seven dinners from Monday', [(await meals(d)).length, (await d.get(PLAN)).weekOf], [7, '2026-12-21']);
    ok('Saturday: next Saturday’s dinner is not tonight’s', await text(d, '.today-meal-title'), []);
    ok('Saturday: tonight still gets a pick, to open', await text(d, '.refuel-add'), ['Open recipe']);
    await d.at(ET(20, '10:00')); await home(d);
    ok('Sunday: still there', (await meals(d)).length, 7);
    await d.at(ET(21, '08:00')); await home(d);
    ok('Monday: it is this week, with tonight’s dinner to log', [(await meals(d)).length, (await text(d, '.today-meal')).length, (await text(d, '.today-meal-check')).length], [7, 1, 0]);
    // Tonight's pick on an empty Saturday is for tonight.
    const e = await phone(new FakeCloud(), ET(19), {}, false);
    await home(e); await tap(e, 'Add to tonight');
    ok('Add to tonight is tonight', [(await e.get(PLAN)).weekOf, (await text(e, '.today-meal-title')).length], ['2026-12-14', 1]);
    ok('nothing broke', d.errors.concat(e.errors), []);
  },

  async swap() {
    const d = await phone(new FakeCloud(), ET(15), plan('2026-12-14', meal('a', CHILI, 'Tue', 'Dinner')), false);
    await home(d); await tap(d, 'Log');
    ok('logged', [await eaten(d, '2026-12-15'), cooks(await d.get(COOKED))], [1, 1]);
    await d.open('index.html#planner'); await d.page.reload();
    await d.page.getByRole('button', { name: 'Replace this meal' }).first().click();
    await d.page.locator('.sre-overlay .rc-pick, .sre-overlay button.sre-pick, .sre-overlay [role=button]').first().click(); await sleep(300);
    const m = (await meals(d))[0];
    ok('a different dish, not logged', [m.id !== CHILI, m.completed], [true, false]);
    ok('the old dish’s plate and cook are taken back', [await eaten(d, '2026-12-15'), cooks(await d.get(COOKED)), (await d.get(MACRO)).length], [0, 0, 0]);
    const want = await d.page.evaluate((id) => { const r = RECIPES.find((x) => x.recipe_id === id); return [r.title, Math.round(MCPlan.macroTier(r).calories)]; }, m.id);
    ok('the copy the workout app shows is the new dish', [m.title, m.macros.kcal], want);
  },

  async protein() {
    const d = await phone(new FakeCloud(), ET(15, '09:00'), Object.assign({}, goals, plan('2026-12-14', meal('a', CHILI, 'Tue', 'Lunch'))), false);
    await home(d);                                     // 150 g goal, a 48 g lunch still to eat
    ok('sized to what lunch leaves', /^102 g protein left after your planned lunch · this has \d+ g$/.test((await text(d, '.refuel-reason'))[0]), true);
    await tap(d, 'Log');
    ok('once eaten it is simply today', /^102 g protein left today · /.test((await text(d, '.refuel-reason'))[0]), true);
  },

  // Monday's dinner, ticked on Wednesday, was Monday's.
  async late() {
    const d = await phone(new FakeCloud(), ET(16, '09:00'), Object.assign({}, goals, plan('2026-12-14', meal('a', CHILI, 'Mon', 'Dinner'), meal('b', BOWL, 'Wed', 'Dinner'))), false);
    await d.open('index.html#planner');
    await d.page.locator('.plan-complete').first().click();
    ok('the toast names the day', await until(async () => (await d.page.evaluate(() => document.body.innerText)).includes('Logged for Monday.'), true), true);
    ok('tracker and macro history have it on Monday', [await eaten(d, '2026-12-14'), await eaten(d, '2026-12-16'), (await d.get(MACRO)).map((e) => e.date)], [1, 0, ['2026-12-14']]);
    await d.open('recipe.html?id=' + CHILI);
    ok('so does the cook log', (await text(d, '.cook-log-last'))[0], 'Last cooked 2 days ago · 1 time');
    await d.open('index.html#planner'); await d.page.reload();
    await d.page.locator('.plan-complete').first().click(); await sleep(200);
    ok('un-ticking takes it back from Monday', [await eaten(d, '2026-12-14'), cooks(await d.get(COOKED)), (await d.get(MACRO)).length], [0, 0, 0]);
    // Already in Monday's tracker: the same plate.
    await d.page.evaluate((t) => MCTrackerStore.addEntry({ name: 'Chicken Fajita Sweet Potato Bowl', source: 'recipe', unit: 'serving', qty: 1, per: { kcal: 472, p: 48, f: 9, c: 42 } }, t), Date.parse(ET(14)));
    await d.page.locator('.plan-complete').first().click(); await sleep(200);
    ok('logged on Monday, ticked on Wednesday: one plate', await eaten(d, '2026-12-14'), 1);
    await d.page.getByRole('button', { name: 'Grocery', exact: true }).click(); await sleep(600);
    ok('the goal bar compares two dinners with two dinners\u2019 share', await d.page.evaluate(() => [...document.querySelectorAll('.macro-goals-card .card-label, .macro-goals-card .macro-goal-nums')].slice(0, 2).map((e) => e.textContent)), ['Planned nutrition · 2 meals', '923 / 1600 kcal']);
    ok('nothing broke', d.errors, []);
  },

  async shopping() {
    const d = await phone(new FakeCloud(), ET(14, '09:00'), plan('2026-12-14', meal('a', CHILI, 'Mon', 'Dinner')), false);
    const pane = async () => { await d.open('index.html#planner'); await d.page.reload(); await d.page.getByRole('button', { name: 'Grocery', exact: true }).click(); await sleep(900); };
    await d.open('index.html#planner');
    ok('the Plan tab counts the list', await until(() => text(d, '.plan-payoff-counts'), ['1 meal · 7 grocery items']), ['1 meal · 7 grocery items']);
    await pane();
    const all = await d.page.locator('.grocery-cat .grocery-row').count();
    for (let i = 0; i < all; i++) { await d.page.locator('.grocery-cat .grocery-row:not(.done) .check-box').first().click(); await sleep(60); }
    ok('everything is in the cart', await d.page.locator('.grocery-cat .grocery-row:not(.done)').count(), 0);
    await d.open('recipe.html?id=' + CHILI);
    await d.page.locator('.r-plan').click(); await sleep(200);
    await pane();
    ok('a second batch opens every row it needs more of', [all > 3, await d.page.locator('.grocery-cat .grocery-row:not(.done)').count()], [true, all]);
    await d.page.locator('.grocery-cat .grocery-row .check-box').first().click(); await sleep(500);
    await pane();
    ok('and ticking one again holds', await d.page.locator('.grocery-cat .grocery-row.done').count(), 1);
  },

  // Two phones, one account.
  async phones() {
    const cloud = new FakeCloud();
    const a = await phone(cloud, ET(15, '18:00'), plan('2026-12-14', meal('a', CHILI, 'Tue', 'Dinner'), meal('b', BOWL, 'Wed', 'Dinner')));
    await home(a); await push(a);
    const b = await phone(cloud, ET(15, '18:01'), {});
    await home(b);
    ok('B has the plan, dated', await until(async () => [(await meals(b)).length, (await b.get(PLAN) || {}).weekOf], [2, '2026-12-14']), [2, '2026-12-14']);
    // B stays open with the old plan while A logs dinner; then B changes Wednesday.
    await tap(a, 'Log'); await push(a);
    await b.page.evaluate(() => { const p = MCPlan.load(); p.meals[1].serving = 3; MCPlan.stamp(p.meals[1]); MCPlan.save(p); });
    await push(b);
    const cm = cloud.store(PLAN).meals;
    ok('B’s old copy does not undo A’s dinner', cm.map((m) => [m.uid, m.completed, m.serving]), [['a', true, 1], ['b', false, 3]]);
    ok('the plan keeps its week in the cloud', cloud.store(PLAN).weekOf, '2026-12-14');
    // Un-ticked on A: gone from B's macro history too.
    await a.page.evaluate(() => MC_SYNC.pull());
    await a.page.evaluate(() => MCPlan.uncomplete('a')); await push(a);
    await b.page.evaluate(() => MC_SYNC.pull()); await push(b);
    ok('an un-tick stays un-ticked on both', [cloud.store(MACRO), cooks(cloud.store(COOKED))], [[], 0]);
    // No signal on either, and both log the same dinner.
    a.signal = b.signal = false;
    await home(a); await home(b);
    await tap(a, 'Log'); await tap(b, 'Log');
    a.signal = b.signal = true;
    await home(a); await push(a); await home(b); await push(b); await home(a); await push(a);
    const day = cloud.store('mc_macros_v1').days['2026-12-15'].entries;
    ok('one dinner logged on two phones is one plate and one cook', [day.length, cooks(cloud.store(COOKED)), cloud.store(MACRO).length], [1, 1, 1]);
    // Both open on Monday before either has synced.
    a.signal = b.signal = false;
    await a.at(ET(21, '07:00')); await b.at(ET(21, '07:05'));
    await home(a); await home(b);
    a.signal = b.signal = true;
    await home(a); await push(a); await home(b); await push(b);
    ok('Monday on both: one past week, an empty plan', [cloud.store(HIST).map((w) => [w.weekOf, w.meals.length]), cloud.store(PLAN).meals], [[['2026-12-14', 2]], []]);
    ok('nothing broke', a.errors.concat(b.errors), []);
  },

  // The log survives a dead app and a dead connection.
  async signal() {
    const cloud = new FakeCloud();
    const d = await phone(cloud, ET(15), plan('2026-12-14', meal('a', CHILI, 'Tue', 'Dinner')));
    await home(d); await push(d);
    d.signal = false;
    await home(d); await tap(d, 'Log'); await push(d).catch(() => {});
    ok('no signal: the cloud still has it open', cloud.store(PLAN).meals[0].completed, false);
    await d.kill();
    d.signal = true;
    await home(d); await push(d);
    ok('back on: it arrives, once', [cloud.store(PLAN).meals[0].completed, cooks(cloud.store(COOKED)), cloud.store('mc_macros_v1').days['2026-12-15'].entries.length], [true, 1, 1]);
  },

  // News from the other phone waits for a half-typed recipe (#217).
  async typing() {
    const cloud = new FakeCloud();
    const a = await phone(cloud, ET(15, '18:00'), {});
    await home(a); await push(a);
    const b = await phone(cloud, ET(15, '18:00'), plan('2026-12-14', meal('a', CHILI, 'Tue', 'Dinner')));
    await home(b); await push(b);
    await a.page.evaluate(() => MCRecipeForm.open({ title: 'Gran’s pie' }));
    let reloaded = 0; a.page.on('load', () => reloaded++);
    await a.page.evaluate(() => { const real = Date.now, t0 = real(); Date.now = () => real() + 120000; document.dispatchEvent(new Event('visibilitychange')); });
    await until(async () => (await meals(a)).length, 1); await sleep(700);
    ok('the plan arrived and the form is still open', [(await meals(a)).length, reloaded, await a.page.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Gran’s pie'))], [1, 0, true]);
  },

  // A plan saved by the version before this one has no week on it.
  async upgrade() {
    const old = { [PLAN]: JSON.stringify({ meals: [meal('a', CHILI, 'Tue', 'Dinner', { mts: Date.parse(ET(14, '09:00')) })], startedAt: new Date(ET(14, '09:00')).toISOString(), day7Dismissed: false }) };
    const d = await phone(new FakeCloud(), ET(15), old, false);
    await home(d);
    ok('this week’s plan is dated and kept', [(await d.get(PLAN)).weekOf, (await text(d, '.today-meal-title')).length], ['2026-12-14', 1]);
    const e = await phone(new FakeCloud(), ET(29), old, false);
    await home(e);
    ok('one from two weeks ago is filed, not shown', [(await meals(e)).length, (await e.get(HIST)).length], [0, 1]);
  }
};

(async () => {
  browser = await chromium.launch();
  const names = Object.keys(CASES).filter((n) => !only || n === only);
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < names.length) {
      const n = names[next++];
      try { await CASES[n](); console.log('  ' + n); } catch (e) { fail++; console.error('  ✗ ' + n + ' stopped: ' + e.message.split('\n').slice(0, 3).join(' ')); }
    }
  }));
  await browser.close();
  console.log('test-mc-rehearsal: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
