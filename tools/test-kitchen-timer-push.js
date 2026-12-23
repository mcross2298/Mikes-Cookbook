#!/usr/bin/env node
'use strict';
/* test-kitchen-timer-push.js: kitchen timer alerts on a locked phone
   (docs/timer-alerts-roadmap.md). Runs the real Edge Function, mc-timers.js +
   mc-timer-push.js, and sw.js's push handlers, with only the database, the
   push service and the clock replaced.
   Run: node tools/test-kitchen-timer-push.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let pass = 0, fail = 0;
function eq(name, a, b) {
  if (JSON.stringify(a) === JSON.stringify(b)) pass++;
  else { fail++; console.error('::error::' + name + '\n   got ' + JSON.stringify(a) + '  want ' + JSON.stringify(b)); }
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };

async function server() {
  let rows = [], now = 1e12, handler, sleeps = [], sent = [];
  function from() {
    let op = 'select', head = false, val; const tests = [];
    const q = {
      select(_, o) { if (o && o.head) head = true; return q; },
      delete() { op = 'delete'; return q; },
      upsert(v) { op = 'upsert'; val = v; return q; },
      eq(k, v) { tests.push(r => r[k] === v); return q; },
      neq(k, v) { tests.push(r => r[k] !== v); return q; },
      maybeSingle() { return Promise.resolve({ data: rows.find(r => tests.every(t => t(r))) || null }); },
      then(res) {
        const hit = rows.filter(r => tests.every(t => t(r)));
        if (op === 'delete') rows = rows.filter(r => !hit.includes(r));
        if (op === 'upsert') { rows = rows.filter(r => !(r.user_id === val.user_id && r.timer_id === val.timer_id)); rows.push(val); }
        return Promise.resolve(head ? { count: hit.length } : { data: hit, error: null }).then(res);
      }
    };
    return q;
  }
  const D = class extends Date { static now() { return now; } constructor(...a) { super(...(a.length ? a : [now])); } };
  vm.runInNewContext(src('supabase/functions/kitchen-timer-push/index.ts').replace(/^import .*$/gm, ''), {
    console, URL, Response, crypto: globalThis.crypto, Date: D, EdgeRuntime: { waitUntil() {} },
    setTimeout: (fn, ms) => sleeps.push({ fn, ms }),
    webpush: { setVapidDetails() {}, sendNotification: async (sub, msg) => { sent.push([sub.endpoint, JSON.parse(msg)]); } },
    createClient: () => ({ from, auth: { getUser: async t => ({ data: { user: /^u\d$/.test(t) ? { id: t } : null } }) } }),
    Deno: { env: { get: () => 'x' }, serve: h => { handler = h; } }
  });
  const post = async (body, jwt) => {
    const r = await handler({ method: 'POST', headers: { get: () => (jwt ? 'Bearer ' + jwt : null) }, json: async () => body });
    await settle(); return [r.status, await r.json()];
  };
  const sub = (endpoint = 'https://web.push.apple.com/abc') => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } });
  const sched = (over, jwt = 'u1') => post(Object.assign({ action: 'schedule', timer_id: 't1', delay_ms: 20 * 60000, subscription: sub(), title: '20 minutes is up', body: 'Bake · Step 3', url: 'recipe.html?id=bake&cook=1', tag: 'g' }, over), jwt);

  eq('signed out: refused', (await sched({}, null))[0], 401);
  for (const bad of ['http://web.push.apple.com/x', 'https://169.254.169.254/', 'https://evil.com/push.apple.com', 'https://push.apple.com.evil.com/', 'https://evilpush.apple.com.co/', 'https://xpush.apple.com/', 'https://web.push.apple.com:8443/', 'nope'])
    eq('not a push service: ' + bad, (await sched({ subscription: sub(bad) }))[1].reason, 'subscription');
  for (const good of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/w/x', 'https://wns2-bl2p.notify.windows.com/w/x'])
    eq('a push service: ' + good, (await sched({ subscription: sub(good) }))[0], 200);
  for (const d of [-1, 25 * 3600e3, null, '5']) eq('delay ' + d, (await sched({ delay_ms: d }))[0], 400);

  await sched({}); eq('a long timer waits for the scheduler', [rows.length, sleeps.length], [1, 0]);
  const old = rows[0].token;
  eq('woken too early: does nothing', [(await post({ action: 'fire', token: old }))[0], sleeps.length], [200, 0]);
  await sched({ delay_ms: 25 * 60000 }); eq('rescheduling replaces the row', [rows.length, rows[0].token === old], [1, false]);
  now += 24 * 60000;
  await post({ action: 'fire', token: old }); eq('a replaced timer never fires', sleeps.length, 0);
  await post({ action: 'fire', token: rows[0].token }); await post({ action: 'fire', token: rows[0].token });
  eq('sleeps to the exact moment', sleeps.map(s => s.ms), [60000, 60000]);
  now += 60000; sleeps.forEach(s => s.fn()); await settle();
  eq('woken twice, alerts once', sent, [['https://web.push.apple.com/abc', { title: '20 minutes is up', body: 'Bake · Step 3', url: 'recipe.html?id=bake&cook=1', tag: 'g' }]]);
  eq('and the row is gone', rows.length, 0);

  sleeps = []; sent = [];
  await sched({ delay_ms: 30000 }); eq('a short timer is not left to the scheduler', sleeps.length, 1);
  await post({ action: 'cancel', timer_id: 't1' }, 'u2'); eq('another account cannot cancel it', rows.length, 1);
  await post({ action: 'cancel', timer_id: 't1' }, 'u1'); now += 30000; sleeps[0].fn(); await settle();
  eq('cancelled: silent', sent.length, 0);
  await sched({ url: 'https://evil.com/' }); eq('only this app’s pages open', rows[0].url, 'index.html');
  await sched({ delay_ms: 0 }); const t = rows[0]; eq('due now: sent now', rows.length, 0);
  rows = [Object.assign({}, t, { timer_id: 'x', token: '00000000-0000-4000-8000-000000000000', fire_at: new Date(now - 11 * 60000).toISOString() })]; sent = [];
  await post({ action: 'fire', token: rows[0].token }); eq('ten minutes late: dropped', [rows.length, sent.length], [0, 0]);
  rows = Array.from({ length: 20 }, (_, i) => ({ user_id: 'u1', timer_id: 'r' + i })); eq('at most 20 a person', (await sched({}))[0], 429);
}

async function client() {
  let now = 1e12, calls = [], online = true, asked = 0;
  const store = { 'sb-x-auth-token': '{}' }, noop = () => {};
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; }, key: i => Object.keys(store)[i], get length() { return Object.keys(store).length; } };
  const sub = { unsubscribe: async () => {}, toJSON: () => ({ endpoint: 'e' }) };
  const N = { permission: 'default', requestPermission: async () => { asked++; return (N.permission = 'granted'); } };
  const w = { addEventListener: noop, setInterval: () => 1, clearInterval: noop, PushManager: 1, Notification: N,
    MC_SB: { callFunction: async (_, b) => { calls.push(b); if (!online) throw new Error('offline'); return { ok: true }; } } };
  const sb = { window: w, document: { hidden: false, addEventListener: noop, body: null, querySelector: () => null }, Notification: N, console: { warn: noop }, atob, localStorage: ls, Date: { now: () => now },
    navigator: { serviceWorker: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe: async () => sub } }) } } };
  vm.createContext(sb);
  vm.runInContext(src('mc-timers.js'), sb); sb.MCTimers = w.MCTimers;
  vm.runInContext(src('mc-timer-push.js'), sb); sb.MCTimerPush = w.MCTimerPush;
  const T = w.MCTimers, P = w.MCTimerPush, get = id => T.list().find(t => t.id === id);
  const start = () => T.start({ seconds: 1200, label: '20 minutes', recipeId: 'bake', recipeTitle: 'Bake', stepNumber: 3, stepTitle: 'Top it' });

  const a = start(); await settle();
  eq('first timer: the app asks, the system prompt waits, nothing is sent', [P.statusFor(get(a.id)), asked, calls.length], ['ask', 0, 0]);
  await P.enable(); await settle();
  eq('turned on: the running timer is armed', [P.statusFor(get(a.id)), calls.length], ['armed', 1]);
  eq('the alert says what and where', [calls[0].delay_ms, calls[0].title, calls[0].body, calls[0].url], [1200000, '20 minutes is up', 'Bake · Step 3, Top it', 'recipe.html?id=bake&cook=1']);
  T.tick(); T.tick(); await settle(); eq('a tick sends nothing more', calls.length, 1);
  T.pause(a.id); await settle(); eq('paused: taken back', calls[1].action, 'cancel');
  now += 5000; T.resume(a.id); await settle(); eq('resumed: armed for the new moment', calls[2].action, 'schedule');
  now += 5000; T.restart(a.id); await settle(); eq('restarted: replaced', [calls[3].action, calls[3].delay_ms], ['schedule', 1200000]);
  online = false; const b = start(); await settle(); T.tick(); await settle();
  eq('offline: says so, and does not hammer', [P.statusFor(get(b.id)), calls.length], ['failed', 5]);
  online = true; now += 21000; T.tick(); await settle(); eq('back online: armed', P.statusFor(get(b.id)), 'armed');
  P.disable(); await settle(); eq('turned off: every alert is taken back', calls.slice(-2).map(c => c.action), ['cancel', 'cancel']);
  const n = calls.length; start(); await settle(); eq('and none is made', [calls.length, P.state()], [n, 'off']);
  await P.enable(); await settle(); now += 1300000; const m = calls.length; T.tick(); await settle();
  eq('a finished timer is not cancelled out from under its alert', [calls.length, JSON.parse(store['mc-cookbook:timerpush']).armed], [m, {}]);
  delete store['sb-x-auth-token']; eq('signed out', P.state(), 'signed-out');
}

async function worker() {
  const on = {}, shown = []; let closed = 0, wins = [], opened = null;
  const self = { addEventListener: (t, f) => { on[t] = f; }, skipWaiting() {}, location: { origin: 'https://x.io' },
    registration: { scope: 'https://x.io/Mikes-Cookbook/', showNotification: async (t, o) => { shown.push([t, o]); }, getNotifications: async () => [{ close() { closed++; } }] },
    clients: { matchAll: async () => wins, openWindow: u => { opened = u; } } };
  vm.runInNewContext(src('sw.js'), { self, caches: {}, URL, console, setTimeout });
  const run = async (t, e) => { let p; on[t](Object.assign({ waitUntil: x => { p = x; } }, e)); await p; };
  const push = { data: { json: () => ({ title: 'T', body: 'B', url: 'recipe.html?id=a&cook=1', tag: 'g' }) } };
  const win = (url, visibilityState) => ({ url, visibilityState, focused: false, focus() { this.focused = true; } });
  await run('push', push); eq('locked: shown aloud', [shown[0][0], shown[0][1].tag, !!shown[0][1].silent, closed], ['T', 'g', false, 0]);
  wins = [win('https://x.io/4-Weeks-to-Open-/', 'visible')]; await run('push', push); eq('the workout app being open does not hush it', closed, 0);
  const note = { notification: { close() {}, data: shown[0][1].data } };
  await run('notificationclick', note); eq('a tap opens the recipe, not the workout app', [opened, wins[0].focused], ['./recipe.html?id=a&cook=1', false]);
  wins = [win('https://x.io/Mikes-Cookbook/recipe.html', 'visible')]; await run('push', push); eq('app open: silent, taken down', [shown[2][1].silent, closed], [true, 1]);
  opened = null; await run('notificationclick', note); eq('a tap focuses the open cookbook', [wins[0].focused, opened], [true, null]);
}

(async () => {
  await server(); await client(); await worker();
  const training = path.join(__dirname, '../../4-Weeks-to-Open-/mc-push.js');
  if (fs.existsSync(training)) eq('same push key as MC Training', fs.readFileSync(training, 'utf8').includes(src('mc-timer-push.js').match(/VAPID = "([^"]+)"/)[1]), true);
  console.log('test-kitchen-timer-push: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
