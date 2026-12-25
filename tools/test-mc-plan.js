#!/usr/bin/env node
'use strict';
/* test-mc-plan.js — mc-plan.js's calendar and week rules (value stream audit,
   December 2026). The pages that use them are driven by test-mc-rehearsal.js;
   this pins the pure half, in the time zones where a UTC day is the wrong one.

     node tools/test-mc-plan.js                                               */
if (!process.env.TZ) {
  const { spawnSync } = require('child_process');
  const bad = ['America/New_York', 'America/Los_Angeles', 'UTC', 'Pacific/Auckland'].filter((tz) =>
    spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { TZ: tz }), stdio: 'inherit' }).status !== 0);
  process.exit(bad.length ? 1 : 0);
}
const P = require('../mc-plan.js');
let pass = 0, fail = 0;
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; return; }
  fail++; console.error('::error::' + process.env.TZ + ': ' + name + ' (got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want) + ')');
}
// Local wall-clock times: the 14th and 21st of December 2026 are Mondays.
const at = (day, h, m) => new Date(2026, 11, day, h || 12, m || 0);
const uid = (d) => (+d).toString(36) + 'abcd';

eq('an evening is its own day, whatever UTC says', P.dayKey(at(16, 19, 30).toISOString()), '2026-12-16');
eq('9 pm last night is yesterday at 8 am', P.daysAgo(at(15, 21), at(16, 8)), 1);
eq('11:59 pm to 12:01 am is a day', P.daysAgo(at(15, 23, 59), at(16, 0, 1)), 1);
eq('this morning is today', P.daysAgo(at(16, 7), at(16, 22)), 0);
eq('a clock change is not a day', P.daysAgo(new Date(2026, 10, 1, 0, 30), new Date(2026, 10, 2, 0, 15)), 1);
eq('no date', [P.dayKey('nonsense'), P.daysAgo('nonsense', at(16))], ['', null]);
eq('Sunday belongs to the week before Monday', [P.mondayOf(at(20, 23)), P.mondayOf(at(21, 0, 5))], ['2026-12-14', '2026-12-21']);
eq('across a year', [P.mondayOf(new Date(2027, 0, 1, 12)), P.addDays('2026-12-28', 7)], ['2026-12-28', '2027-01-04']);
eq('week labels', [P.weekLabel('2026-12-14'), P.weekLabel('2026-12-28')], ['Dec 14–20', 'Dec 28–Jan 3']);

eq('a plan made Monday to Friday is for this week', [14, 15, 16, 17, 18].map((d) => P.newPlanWeek(at(d))), Array(5).fill('2026-12-14'));
eq('made on Saturday or Sunday, for the next', [19, 20].map((d) => P.newPlanWeek(at(d))), ['2026-12-21', '2026-12-21']);
eq('days left: Thursday', P.daysLeft('2026-12-14', at(17)), ['Thu', 'Fri', 'Sat', 'Sun']);
eq('days left: Sunday, and a week not started', [P.daysLeft('2026-12-14', at(20)), P.daysLeft('2026-12-21', at(20)).length], [['Sun'], 7]);

const meal = (d, more) => Object.assign({ uid: uid(d), id: 'x', day: 'Mon' }, more);
eq('a dated plan is its date', P.weekOf({ meals: [meal(at(1))], weekOf: '2026-12-21' }, at(15)), '2026-12-21');
eq('an empty plan is for no week', [P.weekOf({ meals: [], weekOf: '2026-12-14' }, at(15)), P.weekOf(null, at(15))], [null, null]);
eq('an older plan: dated by its start', P.weekOf({ meals: [meal(at(8))], startedAt: at(8).toISOString() }, at(15)), '2026-12-07');
eq('an older plan still being edited is not filed', P.weekOf({ meals: [meal(at(8), { mts: +at(15, 9) })], startedAt: at(8).toISOString() }, at(16)), '2026-12-14');
eq('an older plan started on Sunday was for the next week', P.weekOf({ meals: [meal(at(13))], startedAt: at(13).toISOString() }, at(14)), '2026-12-14');
eq('unless some of it was already cooked', P.weekOf({ meals: [meal(at(12), { completed: true, mts: +at(13) })], startedAt: at(12).toISOString() }, at(13)), '2026-12-07');
eq('nothing to go on: this week', P.weekOf({ meals: [{ uid: 'smoke1' }] }, at(19)), '2026-12-14');

const next = { meals: [meal(at(19), { day: 'Sun' })], weekOf: '2026-12-21' };
eq('next Sunday\'s dinner is not today\'s', [P.todaysMeals(next, at(20)).length, P.todaysMeals(next, at(27)).length], [0, 1]);
eq('last Monday\'s dinner is not today\'s', P.todaysMeals({ meals: [meal(at(14))], weekOf: '2026-12-14' }, at(21)).length, 0);

const when = (day, slot, now) => { const d = P.eatenAt({ day, slot }, '2026-12-14', now); return [P.dayKey(d), d.getHours()]; };
eq('ticked late: its planned day, at its slot', [when('Mon', 'Dinner', at(16, 9)), when('Tue', 'Breakfast', at(16, 9)), when('Mon', null, at(16, 9))], [['2026-12-14', 18], ['2026-12-15', 8], ['2026-12-14', 12]]);
eq('ticked on the day, or early: now', [when('Wed', 'Dinner', at(16, 9)), when('Fri', 'Dinner', at(16, 9)), when(null, 'Dinner', at(16, 9))], Array(3).fill(['2026-12-16', 9]));
const G = { kcal: 2400, p: 150, f: 80, c: 220 }, din = P.DAYS.map((day) => ({ day, slot: 'Dinner' }));
eq('seven dinners: a third of seven days', P.goalShare(G, din), { meals: 7, kcal: 5600, p: 350, f: 187, c: 513 });
eq('three meals a day: the whole goal', P.goalShare(G, din.concat(din.map((m) => ({ day: m.day, slot: 'Lunch' })), din.map((m) => ({ day: m.day, slot: 'Breakfast' })))).kcal, 2400 * 7);
eq('two dishes in one dinner are one meal; no day counts by itself', P.goalShare(G, [din[0], din[0], {}, {}]).meals, 3);

const m = (kcal) => ({ calories: kcal, protein_g: 30.4, fat_g: 10, carbs_g: 20 });
eq('macros: the tier asked for, then the native one, then any', [
  P.macrosOf({ native_serving: 4, macro_profiles: { serving_2: m(1), serving_4: m(2) } }, 2).kcal,
  P.macrosOf({ native_serving: 4, macro_profiles: { serving_2: m(1), serving_4: m(2) } }, 7).kcal,
  P.macrosOf({ native_serving: 6, macro_profiles: { serving_12: m(3) } }, 6).kcal], [1, 2, 3]);
eq('macros: an empty tier is unknown, never 0 kcal', P.macrosOf({ macro_profiles: { serving_2: {}, serving_4: {} } }, 2), null);

const wk = (n, auto) => ({ savedAt: 's' + n, auto: auto || undefined });
const full = Array.from({ length: P.HISTORY_MAX }, (_, i) => wk(i, i === 5));
eq('a full history drops the oldest week filed by itself first', P.capHistory([wk('new', true)].concat(full)).map((w) => w.savedAt).indexOf('s5'), -1);
eq('and stays at its size', P.capHistory([wk('new', true)].concat(full)).length, P.HISTORY_MAX);
eq('a filed week\'s name in the sync comes from the week', P.autoWeek(next, '2026-12-21', [], 'x').savedAt, '2026-12-27T12:00:00.000Z');

console.log('test-mc-plan (' + process.env.TZ + '): ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
