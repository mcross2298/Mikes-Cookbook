#!/usr/bin/env node
'use strict';
/* ==========================================================================
   test-mc-sync-merge.js — regression coverage for mc-sync.js's real
   sync-conflict merge functions (roadmap B5, cookbook-bridge-roadmap.md in
   4-Weeks-to-Open-). mc-sync.js is a browser IIFE guarded by
   `if (window.__mcSync) return;` etc., so it can't be require()'d directly
   in plain Node (no `window` global -> ReferenceError on that guard line,
   which would abort evaluation before module.exports could be read).

   Instead this sandboxes the ACTUAL source file with vm (same technique as
   4-Weeks-to-Open-'s test-mc-bridge.js / test-mc-sync-merge.js), providing a
   fake window/localStorage/MC_SB so the guards resolve to an early return,
   plus a real `module` object. The file's own module.exports hook (added
   right before the guards, exploiting function-declaration hoisting) runs
   first and captures the merge functions — so these tests exercise the real
   implementation, never a duplicated copy that could drift.

   Run: node tools/test-mc-sync-merge.js
   ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.resolve(__dirname, '../mc-sync.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; } else { fail++; console.error('::error::' + name); } }
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b)); }

function loadMerge() {
  const sandbox = {
    module: { exports: {} },
    window: { __mcSync: false, MC_SB: null },
    document: { addEventListener: function () {} },
    localStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} },
    setInterval: function () {},
    location: {}
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return sandbox.module.exports;
}

const flush = () => new Promise((r) => setImmediate(r));

// C2 regression: a failed local write during pull() must never advance that
// key's snapshot, and push() must never upload the stale local value over
// what the server already has for a blocked key. Unlike loadMerge() above,
// this needs the module past its `MC_SB.configured` guard — pull/push/
// snapshot/blocked only exist once that guard passes — so it supplies a
// working fake MC_SB + Supabase client instead of loadMerge()'s
// `MC_SB: null` short-circuit, and drives the module's own real init chain
// (MC_SB.ready -> currentUser -> start() -> pull().then(push)) rather than
// calling pull()/push() itself, so this exercises the actual startup path.
async function loadSyncCycle(remoteRows, throwOnKeys, initialStore) {
  const store = Object.assign({}, initialStore); // fake localStorage backing
  const pushedOps = [];
  const fakeClient = {
    from: function () {
      return {
        select: function () {
          return { eq: function () { return Promise.resolve({ data: remoteRows, error: null }); } };
        },
        // putRow(): insert when the row is new, else update only if the row
        // still carries the stamp this device read.
        upsert: function (row) {
          return { select: function () { pushedOps.push(row); return Promise.resolve({ data: [{ store_key: row.store_key }], error: null }); } };
        },
        update: function (patch) {
          const where = {};
          const q = {
            eq: function (k, v) { where[k] = v; return q; },
            select: function () {
              const row = remoteRows.find((r) => r.store_key === where.store_key);
              if (!row || row.updated_at !== where.updated_at) return Promise.resolve({ data: [], error: null });
              row.updated_at = patch.updated_at;
              pushedOps.push(Object.assign({ store_key: where.store_key }, patch));
              return Promise.resolve({ data: [{ store_key: where.store_key }], error: null });
            }
          };
          return q;
        }
      };
    }
  };
  // mc-sync.js reads both `window.MC_SB` and the bare `MC_SB` (true in a
  // real page, since `window` IS the global object there — assigning
  // window.MC_SB also creates the bare binding). This sandbox's `window` is
  // just a plain object, not the actual global, so both need to point at
  // the same object explicitly or the bare reference throws.
  const mcSB = {
    configured: true,
    ready: Promise.resolve(fakeClient),
    currentUser: function () { return Promise.resolve({ id: 'u1' }); }
  };
  const sandbox = {
    module: { exports: {} },
    MC_SB: mcSB,
    window: { __mcSync: false, MC_SB: mcSB, addEventListener: function () {} },
    document: { addEventListener: function () {} },
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) {
        if (throwOnKeys.indexOf(k) >= 0) throw new Error('QuotaExceededError');
        store[k] = v;
      },
      removeItem: function (k) { delete store[k]; }
    },
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} },
    setInterval: function () { return 0; },
    setTimeout: setTimeout, clearTimeout: clearTimeout,
    console: console,
    location: {}
  };
  sandbox.window.MC_SB.client = fakeClient;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  // Let the module's own MC_SB.ready -> currentUser -> start() ->
  // pull().then(push) chain fully settle — every link is an already-
  // resolved Promise, so a handful of ticks is enough (mirrors the `flush`
  // pattern tools/test-sw-strategy.js uses for the same reason).
  for (let i = 0; i < 20; i++) await flush();
  return { M: sandbox.module.exports, store: store, pushedOps: pushedOps };
}

const M = loadMerge();
ok('module.exports captured all 9 merge fns', !!(M && M.mergeMacros && M.mergeArrayByField &&
  M.mergePlan && M.mergeMealsByUid && M.mergeStringSet && M.mergeHistoryBySavedAt &&
  M.mergeCookedByRecipe && M.mergeReplaceByTs && M.mergeMapByTs));

// ---- whitelist membership (audit C-02) ------------------------------------
// The merge functions were never the problem for favorites and pantry — the
// gap was that neither store was in STORES at all, so nothing ever called a
// merge on them. STORES is a private closure var, so assert against the real
// source text: a future edit that drops one of these should fail here rather
// than quietly un-sync a cook's hearts again.
{
  const stores = SRC.slice(SRC.indexOf('var STORES = {'), SRC.indexOf('var CONSUME = {'));
  [
    'mc_macros_v1', 'mc-cookbook:mealplan', 'mc-cookbook:mealplan:grocery',
    'mc-cookbook:mealplan:history', 'mc-cookbook:mealplan:custom',
    'mc-cookbook:mealplan:macrohistory', 'mc-cookbook:userrecipes',
    'mc-cookbook:cooked', 'mc-cookbook:favorites', 'mc-cookbook:pantry',
    'mc-cookbook:timecheck', 'mc-cookbook:pantryqty'
  ].forEach((key) => ok('STORES whitelist includes ' + key, stores.includes("'" + key + "'")));
  // Never push a store this app only consumes — one writer per store.
  ok('STORES excludes the workout app\'s mc_activity', !stores.includes("'mc_activity'"));
  ok('STORES excludes the workout app\'s mc_workout_log_v1', !stores.includes("'mc_workout_log_v1'"));
  // Image data has no business in a jsonb sync row.
  ok('STORES excludes mc-cookbook:photos', !stores.includes("'mc-cookbook:photos'"));
}

// ---- mergeMacros: scalar by top-level ts; per-day entries union by id,
//      greater entry.ts wins (identical contract to the workout app's copy,
//      since mc_macros_v1 is the one store both apps write) ----------------
{
  const local = {
    ts: 100, profile: { local: true }, goals: { kcal: 2000 },
    days: { '2026-01-01': { entries: [{ id: 'e1', kcal: 500, ts: 1 }] } }
  };
  const remote = {
    ts: 200, profile: { remote: true }, goals: { kcal: 2400 },
    days: { '2026-01-01': { entries: [{ id: 'e1', kcal: 600, ts: 2 }, { id: 'e2', kcal: 300, ts: 1 }] } }
  };
  const out = M.mergeMacros(local, remote);
  eq('macros: scalar goals from newer top-level ts (remote)', out.goals, { kcal: 2400 });
  const day = out.days['2026-01-01'].entries;
  eq('macros: same-id entry resolved by greater entry.ts', day.find(e => e.id === 'e1').kcal, 600);
  ok('macros: remote-only entry unioned in', day.some(e => e.id === 'e2'));
}

// ---- mergeMacros: favorites survive a merge; what was removed stays removed
//      unless it was added again later (MC Training #626) -------------------
{
  const now = Date.now(), day = '2026-01-01';
  const a = { favorites: [{ name: 'Rice', ts: now - 50 }, { name: 'Steak bowl', kind: 'recipe' }], days: {}, gone: { e1: now - 10, 'f:n:oats': now - 10 } };
  const b = { favorites: [{ name: 'Oats', ts: now - 90 }], days: { [day]: { entries: [{ id: 'e1', ts: now - 90 }, { id: 'e2', ts: now - 90 }] } } };
  [M.mergeMacros(a, b), M.mergeMacros(b, a)].forEach((out) => {
    eq('macros: favorites kept, a removed one stays removed', (out.favorites || []).map((f) => f.name).sort(), ['Rice', 'Steak bowl']);
    eq('macros: a removed food stays removed', out.days[day].entries.map((e) => e.id), ['e2']);
  });
  const again = M.mergeMacros(a, { days: { [day]: { entries: [{ id: 'e1', ts: now }] } } });
  eq('macros: logged again after the removal, it stays', again.days[day].entries.length, 1);
}

// ---- tracker-store.js records the removal the merge reads -----------------
{
  const store = {}, win = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'tracker-store.js'), 'utf8'), {
    window: win, console, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } }
  });
  const T = win.MCTrackerStore, at = Date.now();
  T.addEntry({ name: 'Eggs', qty: 1, per: {} }, at, 'plan-1');
  const other = T.read();   // the other phone's copy, synced before the removal
  T.removeEntry(T.todayKey(), 'plan-1');
  eq('tracker: a removed food stays removed after a sync', M.mergeMacros(T.read(), other).days[T.todayKey()].entries.length, 0);
  T.addEntry({ name: 'Eggs', qty: 1, per: {} }, at, 'plan-1');
  eq('tracker: the same planned meal logged again stays', M.mergeMacros(T.read(), other).days[T.todayKey()].entries.length, 1);
}

// ---- mergeArrayByField: generic union-by-field, first occurrence wins ----
{
  const local = [{ uid: 'a', v: 1 }, { uid: 'b', v: 1 }];
  const remote = [{ uid: 'b', v: 2 }, { uid: 'c', v: 1 }];
  const out = M.mergeArrayByField(local, remote, 'uid');
  eq('arrayByField: union of ids', out.map(e => e.uid), ['a', 'b', 'c']);
  eq('arrayByField: local copy wins on conflict', out.find(e => e.uid === 'b').v, 1);
}

// ---- mergePlan: meals array merged by uid ---------------------------------
{
  const local = { meals: [{ uid: 'm1', day: 'Mon' }] };
  const remote = { meals: [{ uid: 'm1', day: 'Mon' }, { uid: 'm2', day: 'Tue' }] };
  const out = M.mergePlan(local, remote);
  eq('plan: meals unioned by uid', out.meals.map(m => m.uid), ['m1', 'm2']);
}

// ---- mergePlan: a meal's in-place EDITS have to converge too --------------
// The audit finding this pins: mealplan was merged with mergeArrayByField's
// "first occurrence of a uid wins" rule, which is right for an append-only
// store but wrong here — completed/completedAt, serving and (via swapMeal) id
// are all edited in place after a meal is created. Local always beat remote,
// so the two devices never agreed: marking Tuesday's dinner cooked on the
// phone left the laptop showing it uncooked forever, each device preferring
// its own copy on every pull. cookbook-home.js stamps `mts` on create and on
// every edit now, and the newer stamp wins — the same per-entry tiebreak
// mergeMacros() already applies to logged food entries.
{
  const meal = (extra) => Object.assign(
    { uid: 'm1', id: 'steak', serving: 2, day: 'Tue', slot: 'Dinner', completed: false, completedAt: null },
    extra);

  // The real scenario: phone completed it at mts 2000, laptop's copy is older.
  const phone = { meals: [meal({ completed: true, completedAt: '2026-09-12T18:00:00Z', mts: 2000 })] };
  const laptop = { meals: [meal({ mts: 1000 })] };
  const onLaptop = M.mergePlan(laptop, phone);
  const onPhone = M.mergePlan(phone, laptop);
  ok('plan: the newer edit reaches the other device',
    onLaptop.meals[0].completed === true);
  ok('plan: and the device that made it keeps it',
    onPhone.meals[0].completed === true);
  ok('plan: both devices converge on the same meal (order-independent)',
    JSON.stringify(onLaptop) === JSON.stringify(onPhone));

  // Backward compatibility: two pre-`mts` meals must behave EXACTLY as before
  // (local-first), so upgrading can't reshuffle a plan already on disk.
  const a = { meals: [meal({ serving: 4 })] };
  const b = { meals: [meal({ serving: 2 })] };
  eq('plan: two unstamped copies keep the old local-first rule (A)', M.mergePlan(a, b).meals[0].serving, 4);
  eq('plan: two unstamped copies keep the old local-first rule (B)', M.mergePlan(b, a).meals[0].serving, 2);

  // A stamped edit beats an unstamped one either way round — only one side
  // has any information about when it last changed.
  const stamped = { meals: [meal({ serving: 8, mts: 5000 })] };
  const unstamped = { meals: [meal({ serving: 2 })] };
  eq('plan: a stamped edit beats an unstamped copy (remote)', M.mergePlan(unstamped, stamped).meals[0].serving, 8);
  eq('plan: a stamped edit beats an unstamped copy (local)', M.mergePlan(stamped, unstamped).meals[0].serving, 8);

  // Equal stamps are a genuine tie — keep local, don't thrash.
  const t1 = { meals: [meal({ serving: 3, mts: 7000 })] };
  const t2 = { meals: [meal({ serving: 9, mts: 7000 })] };
  eq('plan: an exact stamp tie keeps the local copy', M.mergePlan(t1, t2).meals[0].serving, 3);

  // The union behavior the old rule already had must survive.
  eq('plan: distinct uids still union',
    M.mergePlan({ meals: [meal({ uid: 'x', mts: 1 })] }, { meals: [meal({ uid: 'y', mts: 2 })] }).meals.length, 2);
  eq('plan: uid-less entries are passed through, never collapsed',
    M.mergePlan({ meals: [{ id: 'a' }, { id: 'b' }] }, { meals: [] }).meals.length, 2);
  eq('plan: a missing/!array meals field degrades to empty', M.mergePlan({}, {}).meals, []);
}

// ---- mergeStringSet: union + dedupe ---------------------------------------
{
  const out = M.mergeStringSet(['a', 'b'], ['b', 'c']);
  eq('stringSet: union+dedupe preserves first-seen order', out, ['a', 'b', 'c']);
}

// ---- audit C-02: favorites + pantry now ride the same stringSet strategy.
//      Both are Array.from(Set) id lists, so a true cross-device conflict
//      (each phone favorited something different while offline) has to
//      resolve as a union — losing either side would be the bug. --------------
{
  const phoneA = ['chili-verde', 'steak-bowl'];
  const phoneB = ['steak-bowl', 'carnitas'];
  const out = M.mergeStringSet(phoneA, phoneB);
  eq('favorites: divergent devices union, no favorite lost',
    out.sort(), ['carnitas', 'chili-verde', 'steak-bowl']);
}
{
  // First sync from a device that has never pushed: remote is absent/empty.
  eq('favorites: empty remote keeps every local favorite',
    M.mergeStringSet(['chili-verde'], []), ['chili-verde']);
  eq('favorites: empty local adopts the whole remote set',
    M.mergeStringSet([], ['chili-verde']), ['chili-verde']);
  eq('favorites: a non-array store degrades to empty, never throws',
    M.mergeStringSet(null, undefined), []);
}
{
  // Pantry keys are lowercased free text, not slugs — make sure spaces and
  // duplicates across devices behave.
  const out = M.mergeStringSet(['salt', 'olive oil'], ['olive oil', 'black pepper']);
  eq('pantry: staples union without duplicating a multi-word key',
    out, ['salt', 'olive oil', 'black pepper']);
}

// ---- mergeHistoryBySavedAt: archival snapshots, union by savedAt ----------
{
  const local = [{ savedAt: 1, label: 'Week 1' }];
  const remote = [{ savedAt: 1, label: 'Week 1' }, { savedAt: 2, label: 'Week 2' }];
  const out = M.mergeHistoryBySavedAt(local, remote);
  eq('historyBySavedAt: unioned, no dup for same savedAt', out.map(h => h.savedAt), [1, 2]);
}

// ---- mergeCookedByRecipe: normalizes legacy string entries, unions by `at` --
{
  const local = { 'r1': ['2026-01-01T00:00:00Z'] }; // legacy bare-string entry
  const remote = { 'r1': [{ at: '2026-01-01T00:00:00Z', photo: null }, { at: '2026-01-02T00:00:00Z', photo: 'p.jpg' }] };
  const out = M.mergeCookedByRecipe(local, remote);
  eq('cookedByRecipe: legacy string normalized + deduped against object form', out.r1.length, 2);
  ok('cookedByRecipe: remote-only entry with photo present', out.r1.some(e => e.photo === 'p.jpg'));
}
{
  const local = {};
  const remote = { 'r2': [{ at: '2026-01-01T00:00:00Z', photo: null }] };
  const out = M.mergeCookedByRecipe(local, remote);
  ok('cookedByRecipe: remote-only recipe id added', out.r2 && out.r2.length === 1);
}

// ---- mergeReplaceByTs: mc-cookbook:timecheck — whole-object last-write-wins
{
  const local = { scopeKey: 'all', days: { Mon: 'quick' }, ts: 100 };
  const remote = { scopeKey: 'all', days: { Mon: 'standard', Tue: 'none' }, ts: 200 };
  eq('replaceByTs: newer remote replaces local wholesale',
    M.mergeReplaceByTs(local, remote), remote);
  eq('replaceByTs: newer local wins over stale remote',
    M.mergeReplaceByTs(remote, local), remote);
}
{
  // Equal ts (e.g. two devices racing the same instant) — remote wins by
  // convention, same tie-break direction mergeMacros uses (rts > lts keeps
  // local only on a strict loss, so a tie already favors remote there too).
  const local = { scopeKey: 'all', days: { Mon: 'quick' }, ts: 100 };
  const remote = { scopeKey: 'all', days: { Mon: 'none' }, ts: 100 };
  eq('replaceByTs: a tie favors remote', M.mergeReplaceByTs(local, remote), remote);
}
{
  // Pre-migration data with no ts at all defaults to 0, so any real write —
  // even one with ts 0 explicitly — is treated as at least as new.
  const local = { scopeKey: 'all', days: { Mon: 'quick' } }; // no ts field
  const remote = { scopeKey: 'all', days: { Mon: 'standard' }, ts: 0 };
  eq('replaceByTs: a ts-less local loses to any ts\'d remote',
    M.mergeReplaceByTs(local, remote), remote);
}
{
  eq('replaceByTs: missing local/remote degrade to {}, never throw',
    M.mergeReplaceByTs(null, undefined), {});
}

// ---- mergeMapByTs: mc-cookbook:pantryqty — per-KEY last-write-wins on a
//      flat map, unlike replaceByTs's whole-object rule above. The real
//      scenario this exists for: two devices each set a DIFFERENT staple's
//      quantity while offline — a whole-object strategy would have
//      whichever device happened to sync last silently discard the other's
//      edit to an entirely unrelated ingredient. --------------------------
{
  const local = { salt: { qty: 1, unit: 'box', ts: 100 }, eggs: { qty: 6, unit: '', ts: 300 } };
  const remote = { salt: { qty: 2, unit: 'box', ts: 200 }, garlic: { qty: 1, unit: 'clove', ts: 150 } };
  const out = M.mergeMapByTs(local, remote);
  eq('mapByTs: a key touched only locally survives untouched', out.eggs, local.eggs);
  eq('mapByTs: a key touched only remotely is adopted', out.garlic, remote.garlic);
  eq('mapByTs: a key on both sides resolves by the newer ts (remote here)', out.salt, remote.salt);
}
{
  // The mirror case: local has the newer ts for the conflicting key.
  const local = { flour: { qty: 5, unit: 'cup', ts: 500 } };
  const remote = { flour: { qty: 2, unit: 'cup', ts: 100 } };
  eq('mapByTs: a key on both sides resolves by the newer ts (local here)',
    M.mergeMapByTs(local, remote).flour, local.flour);
}
{
  eq('mapByTs: missing local/remote degrade to {}, never throw',
    M.mergeMapByTs(null, undefined), {});
  eq('mapByTs: empty remote keeps every local entry',
    M.mergeMapByTs({ salt: { qty: 1, unit: null, ts: 1 } }, {}),
    { salt: { qty: 1, unit: null, ts: 1 } });
}

// ---- C2: a failed local write during pull() must not clobber good remote
// data on the next push() -----------------------------------------------
(async () => {
  // Two owned stores come back from the server. Favorites' local write will
  // succeed; pantry's is rigged to throw QuotaExceededError, simulating a
  // full quota mid-pull.
  // Local has a recipe id ("z") the server doesn't have yet, so the union
  // merge genuinely differs from the raw remote value — otherwise cur would
  // equal snapshot post-merge and push() would (correctly) no-op, which
  // would make "push() uploaded favorites" pass for the wrong reason.
  const remoteRows = [
    { store_key: 'mc-cookbook:favorites', data: ['a', 'b'] },
    { store_key: 'mc-cookbook:pantry', data: ['salt', 'pepper'] }
  ];
  const { store, pushedOps } = await loadSyncCycle(
    remoteRows, ['mc-cookbook:pantry'],
    { 'mc-cookbook:favorites': '["a","z"]', 'mc-cookbook:pantry': '["salt"]' }
  );

  ok('C2: the un-blocked key (favorites) did get its merge written locally',
    store['mc-cookbook:favorites'] != null && store['mc-cookbook:favorites'] !== '["a","z"]');
  ok('C2: the blocked key (pantry) keeps its exact pre-pull value — the failed write never partially applied',
    store['mc-cookbook:pantry'] === '["salt"]');
  ok('C2: push() uploaded the successfully-merged favorites store',
    pushedOps.some((op) => op.store_key === 'mc-cookbook:favorites'));
  ok('C2 (the actual bug): push() never uploads the blocked key — the un-merged local value ' +
     'must not overwrite the remote merge that failed to apply on this device',
    !pushedOps.some((op) => op.store_key === 'mc-cookbook:pantry'));

  // ---- Fleet audit FLEET-F2-001: shared origin ----
  {
    const serverLog = [{ id: 'w-old', date: '2026-12-01' }];
    const localLog = JSON.stringify([{ id: 'w-new', date: '2026-12-11' }, { id: 'w-old', date: '2026-12-01' }]);
    const rows = [{ store_key: 'mc_workout_log_v1', data: serverLog }];
    let r = await loadSyncCycle(rows, [], { 'mc_workout_log_v1': localLog, 'mc_setlog_v1': '{}' });
    ok('F2-001: a consumer pull never overwrites MC Training\'s unsynced workout log on the shared origin',
      r.store['mc_workout_log_v1'] === localLog, r.store['mc_workout_log_v1']);
    r = await loadSyncCycle(rows, [], {});
    ok('F2-001: with nothing local the consumer pull fills the key',
      JSON.parse(r.store['mc_workout_log_v1'] || 'null')[0].id === 'w-old', r.store['mc_workout_log_v1']);
    ok('F2-001: the consumer mark lives outside the backed-up mc-cookbook: prefix',
      r.store['mc-cookbook-consume-marks'] != null);
    const mark = r.store['mc-cookbook-consume-marks'];
    const rows2 = [{ store_key: 'mc_workout_log_v1', data: [{ id: 'w-2', date: '2026-12-12' }] }];
    r = await loadSyncCycle(rows2, [], { 'mc_workout_log_v1': JSON.stringify(serverLog), 'mc-cookbook-consume-marks': mark, 'mc_setlog_v1': '{}' });
    ok('F2-001: a value the consumer itself wrote last time is refreshed',
      JSON.parse(r.store['mc_workout_log_v1'])[0].id === 'w-2', r.store['mc_workout_log_v1']);
    ok('F2-001: consumeWriteAllowed truth table',
      M.consumeWriteAllowed(null, undefined, true) && !M.consumeWriteAllowed('x', undefined, true) &&
      M.consumeWriteAllowed('x', undefined, false) && M.consumeWriteAllowed('x', M.hashStr('x'), true) &&
      !M.consumeWriteAllowed('y', M.hashStr('x'), true));
  }

  // Fleet audit C-DATA-004: malformed entries never survive a merge.
  {
    const merged = M.mergeArrayByField([null, { recipe_id: 'a' }, 'x'], [{ recipe_id: 'b' }, null, 7], 'recipe_id');
    ok('C-DATA-004: mergeArrayByField drops null/scalar entries', JSON.stringify(merged.map((e) => e.recipe_id)) === '["a","b"]');
    let cooked, threw = false;
    try { cooked = M.mergeCookedByRecipe({ a: [{ at: '2026-01-01' }], b: 'x' }, { a: { at: 1 }, c: null }); } catch (e) { threw = true; }
    ok('C-DATA-004: mergeCookedByRecipe takes a non-list value as empty, never throws', !threw && cooked.a.length === 1 && cooked.b.length === 0);
  }

  // Fleet audit C-S3-002: a deletion on one device reaches the other.
  // Phone replaces week 1 with week 2 and deletes a recipe, a custom item and
  // a cook-log entry; a laptop still holding all of it syncs next.
  {
    const server = {};
    const rows = () => Object.keys(server).map((k) => ({ store_key: k, data: server[k] }));
    const land = (ops) => ops.forEach((o) => { server[o.store_key] = JSON.parse(JSON.stringify(o.data)); });
    const week1 = { meals: [{ uid: 'm1', id: 'soup', day: 'Mon' }, { uid: 'm2', id: 'salmon', day: 'Tue' }] };
    const week2 = { meals: [{ uid: 'm3', id: 'chili', day: 'Mon' }, { uid: 'm4', id: 'tacos', day: 'Tue' }] };
    const recipes = [{ recipe_id: 'my-pie', title: 'Pie' }, { recipe_id: 'my-stew', title: 'Stew' }];
    const custom = [{ uid: 'c1', text: 'foil' }, { uid: 'c2', text: 'ice' }];
    const cooked = { soup: [{ at: '2026-12-01T18:00:00Z' }, { at: '2026-12-05T18:00:00Z' }] };
    server['mc-cookbook:mealplan'] = week1; server['mc-cookbook:userrecipes'] = recipes;
    server['mc-cookbook:mealplan:custom'] = custom; server['mc-cookbook:cooked'] = cooked;
    const S = (o) => JSON.stringify(o);
    const holding = { 'mc-cookbook:mealplan': S(week1), 'mc-cookbook:userrecipes': S(recipes), 'mc-cookbook:mealplan:custom': S(custom), 'mc-cookbook:cooked': S(cooked) };

    // Phone: in sync, then edits and pushes.
    const phone = await loadSyncCycle(rows(), [], holding);
    land(phone.pushedOps); phone.pushedOps.length = 0;
    phone.store['mc-cookbook:mealplan'] = S(week2);
    phone.store['mc-cookbook:userrecipes'] = S([recipes[1]]);
    phone.store['mc-cookbook:mealplan:custom'] = S([custom[1]]);
    phone.store['mc-cookbook:cooked'] = S({ soup: [cooked.soup[1]] });
    await phone.M.push();
    land(phone.pushedOps);
    const log = server['mc-cookbook:setlog'] || {};
    ok('C-S3-002: the phone\'s push records each removal', log['meal:m1'] && log['meal:m1'].on === 0 && log['urc:my-pie'] && log['cus:c1'] && log['ck:soup|2026-12-01T18:00:00Z']);

    // Laptop: still holds week 1 and everything the phone deleted.
    const laptop = await loadSyncCycle(rows(), [], Object.assign({}, holding));
    land(laptop.pushedOps);
    const plan = JSON.parse(laptop.store['mc-cookbook:mealplan']);
    ok('C-S3-002: the laptop ends with week 2 only, not 4 dinners for 2 slots', S(plan.meals.map((m) => m.uid).sort()) === '["m3","m4"]');
    ok('C-S3-002: the deleted recipe stays deleted on the laptop', S(JSON.parse(laptop.store['mc-cookbook:userrecipes']).map((r) => r.recipe_id)) === '["my-stew"]');
    ok('C-S3-002: the removed custom item stays removed', S(JSON.parse(laptop.store['mc-cookbook:mealplan:custom']).map((c) => c.uid)) === '["c2"]');
    ok('C-S3-002: the removed cook-log entry stays removed', JSON.parse(laptop.store['mc-cookbook:cooked']).soup.length === 1);
    ok('C-S3-002: the server never gets week 1 back', S(server['mc-cookbook:mealplan'].meals.map((m) => m.uid).sort()) === '["m3","m4"]');

    // Adding back an id the log says is off wins over the old removal.
    const edits = phone.M.inferRemovals('urc', [], [recipes[0]], { 'urc:my-pie': { on: 0, ts: 1 } }, 5);
    ok('C-S3-002: re-adding a deleted recipe records it as back on', edits['urc:my-pie'] && edits['urc:my-pie'].on === 1);
  }

  // Value stream audit, December 2026.
  {
    const S = (o) => JSON.stringify(o);
    const A = { meals: [{ uid: 'a', mts: 1 }], startedAt: '2026-12-15T00:00:00Z', weekOf: '2026-12-14' };
    const B = { meals: [{ uid: 'b', mts: 1 }], startedAt: '2026-12-14T00:00:00Z', weekOf: '2026-12-14' };
    const C = { meals: [{ uid: 'c', mts: 1 }], weekOf: '2026-12-21' };
    const ab = M.mergePlan(A, B);
    ok('plan: the same week unions, and keeps its week and first start', S([ab.meals.map((m) => m.uid), ab.weekOf, ab.startedAt]) === S([['a', 'b'], '2026-12-14', '2026-12-14T00:00:00Z']));
    ok('plan: two weeks never mix; the later one stands', S(M.mergePlan(A, C)) === S(C) && S(M.mergePlan(C, A)) === S(C));
    ok('plan: a phone on the older app takes the dated week', M.mergePlan({ meals: [{ uid: 'a' }] }, B).weekOf === '2026-12-14');
    const wk = (meals, groc, auto) => ({ savedAt: '2026-12-20T12:00:00.000Z', label: 'x', meals: meals, grocery: groc, auto: auto });
    const h = M.mergeHistoryBySavedAt([wk([{ uid: 'a', mts: 1 }], ['x'], true)], [wk([{ uid: 'a', mts: 2, completed: true }, { uid: 'b' }], ['y'], true)]);
    ok('history: one week filed on two phones is one entry with both phones\' meals', h.length === 1 && h[0].meals.length === 2 && h[0].meals[0].completed === true && h[0].grocery.length === 2);
    const ck = M.mergeCookedByRecipe({ r: [{ at: '2', photo: null, meal: 'a' }, { at: '9' }] }, { r: [{ at: '1', photo: null, meal: 'a' }] });
    ok('cooked: one planned meal logged twice is one cook', S(ck.r.map((e) => e.at)) === S(['9', '1']));
    const pic = M.mergeCookedByRecipe({ r: [{ at: '2', photo: true, meal: 'a' }] }, { r: [{ at: '1', photo: null, meal: 'a' }] });
    ok('cooked: the entry with a photo is the one kept', pic.r.length === 1 && pic.r[0].at === '2');
    ok('sameData ignores key order, not content', M.sameData('{"a":1,"b":[{"x":1,"y":2}]}', '{"b":[{"y":2,"x":1}],"a":1}') && !M.sameData('{"a":1}', '{"a":2}'));

    // A row another phone wrote since this one read it is not overwritten.
    const rows = [{ store_key: 'mc-cookbook:mealplan', data: { meals: [{ uid: 'a', mts: 1 }], weekOf: '2026-12-14' }, updated_at: 't1' }];
    const p = await loadSyncCycle(rows, [], {});
    rows[0].data = { meals: [{ uid: 'a', mts: 5, completed: true }], weekOf: '2026-12-14' }; rows[0].updated_at = 't2';
    p.pushedOps.length = 0;
    p.store['mc-cookbook:mealplan'] = S({ meals: [{ uid: 'a', mts: 1 }, { uid: 'z', mts: 4 }], weekOf: '2026-12-14' });
    await p.M.push();
    const last = p.pushedOps.filter((o) => o.store_key === 'mc-cookbook:mealplan').pop();
    ok('push: a lost row is read again, merged and sent', !!last && last.data.meals.length === 2 && last.data.meals[0].completed === true);

    // Removed with no signal, then the app is closed.
    const held = { 'mc-cookbook:mealplan:custom': S([{ uid: 'c2' }]), 'mc-cookbook-sync-base': S({ u: 'u1', ids: { cus: ['c1', 'c2'] } }) };
    const cloud = [{ store_key: 'mc-cookbook:mealplan:custom', data: [{ uid: 'c1' }, { uid: 'c2' }], updated_at: 't1' }];
    const q = await loadSyncCycle(cloud, [], held);
    ok('a removal made before the app closed is still a removal', S(JSON.parse(q.store['mc-cookbook:mealplan:custom']).map((c) => c.uid)) === '["c2"]');
    const other = await loadSyncCycle(cloud, [], Object.assign({}, held, { 'mc-cookbook-sync-base': S({ u: 'someone-else', ids: { cus: ['c1', 'c2'] } }) }));
    ok('another account\'s list is never read as removals', JSON.parse(other.store['mc-cookbook:mealplan:custom']).length === 2);
  }

  if (fail) { console.error(`\ntest-mc-sync-merge: ${pass} passed, ${fail} FAILED`); process.exit(1); }
  console.log(`test-mc-sync-merge: all ${pass} assertions passed`);
})();
