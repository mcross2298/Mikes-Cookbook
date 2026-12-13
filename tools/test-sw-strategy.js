#!/usr/bin/env node
'use strict';
/* ==========================================================================
   test-sw-strategy.js — LS-4 (audit W-12) regression test for sw.js's
   stale-while-revalidate HTML strategy, run against the REAL source.

   sw.js self-activates and registers its handlers on the SW global, so it
   can't be required() directly. This sandboxes the real file with `vm` (the
   same technique as tools/test-mc-bridge.js), captures the actual 'fetch'
   listener, and drives it with a fake navigation FetchEvent plus a fake
   fetch/caches — asserting the four cases that matter:

     1. cache HIT            -> serve cache instantly; refresh cache behind
     2. cache MISS, net OK   -> serve network; populate cache
     3. cache MISS, net FAIL -> fall back to the app shell (./index.html)
     4. cache HIT, net FAIL  -> still serve cache instantly (no throw)

   Offline reload on the real SW still wants a device check on the deployed
   origin (see the audit's LS-4 note) — this covers the branch logic.
   ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const key = req => (typeof req === 'string' ? req : (req && req.url) || String(req));

let checks = 0, failures = 0;
function assert(cond, msg) { checks++; if (!cond) { failures++; console.error('  ✗ ' + msg); } }
const flush = () => new Promise(r => setImmediate(r));

// Same-origin base for every test URL below — the fetch handler's origin
// guard (A1) needs `new URL(req.url).origin` to resolve against something,
// exactly like the real SW's `self.location.origin` does on a deployed page.
const ORIGIN = 'https://mikescookbook.example';

function loadFetchHandler(fetchImpl, store) {
    const listeners = {};
    const sandbox = {
        self: {
            addEventListener: (t, fn) => { listeners[t] = fn; },
            registration: {}, clients: {}, skipWaiting() {},
            location: { origin: ORIGIN },
        },
        caches: {
            open: async () => ({ put: async (req, resp) => { store.set(key(req), resp); } }),
            match: async (req, opts) => {
                if (opts && opts.ignoreSearch) { const k = key(req).split('?')[0]; for (const [sk, v] of store) if (sk.split('?')[0] === k) return v; return undefined; }
                return store.get(key(req));
            },
            keys: async () => [], delete: async () => true,
        },
        fetch: fetchImpl,
        Response: class { constructor(b, i) { this.body = b; this.status = (i && i.status) || 200; } clone() { return this; } },
        URL, setTimeout, clearTimeout, console,
    };
    vm.createContext(sandbox);
    vm.runInContext(SRC, sandbox, { filename: 'sw.js' });
    if (typeof listeners.fetch !== 'function') { console.error('FAIL: no fetch listener registered'); process.exit(1); }
    return listeners.fetch;
}

// A navigation request + a fake FetchEvent that captures respondWith/waitUntil.
// `url` is same-origin-relative; resolved against ORIGIN so the SW's own
// `new URL(req.url).origin` check passes it through like a real navigation.
function navEvent(url) {
    const req = { method: 'GET', mode: 'navigate', url: ORIGIN + url, headers: { get: () => 'text/html' } };
    const ev = { request: req, respondWith(p) { this._resp = p; }, waitUntil(p) { this._wait = p; } };
    return ev;
}
const netResp = tag => ({ status: 200, tag, clone() { return this; } });

(async () => {
    // 1. cache HIT
    {
        const store = new Map([[ORIGIN + '/p', { tag: 'CACHED' }]]);
        const fn = loadFetchHandler(async () => netResp('NET'), store);
        const ev = navEvent('/p'); fn(ev);
        const r = await ev._resp;
        assert(r && r.tag === 'CACHED', '1: cache hit serves cached page instantly');
        if (ev._wait) await ev._wait; await flush();
        assert(store.get(ORIGIN + '/p').tag === 'NET', '1: cache refreshed to network copy behind');
    }
    // 2. cache MISS, network OK
    {
        const store = new Map();
        const fn = loadFetchHandler(async () => netResp('NET'), store);
        const ev = navEvent('/q'); fn(ev);
        const r = await ev._resp;
        assert(r && r.tag === 'NET', '2: cache miss serves network');
        if (ev._wait) await ev._wait; await flush();
        assert(store.get(ORIGIN + '/q') && store.get(ORIGIN + '/q').tag === 'NET', '2: network page cached');
    }
    // 3. cache MISS, network FAIL -> app shell
    {
        const store = new Map([['./index.html', { tag: 'SHELL' }]]);
        const fn = loadFetchHandler(async () => { throw new Error('offline'); }, store);
        const ev = navEvent('/r'); fn(ev);
        const r = await ev._resp;
        assert(r && r.tag === 'SHELL', '3: cache miss + net fail falls back to app shell');
    }
    // 4. cache HIT, network FAIL
    {
        const store = new Map([[ORIGIN + '/s', { tag: 'CACHED' }]]);
        const fn = loadFetchHandler(async () => { throw new Error('offline'); }, store);
        const ev = navEvent('/s'); fn(ev);
        const r = await ev._resp;
        assert(r && r.tag === 'CACHED', '4: cache hit + net fail still serves cache');
        let threw = false;
        try { if (ev._wait) await ev._wait; } catch (e) { threw = true; }
        assert(!threw, '4: failed revalidation does not reject');
    }

    // 7. Fleet audit C-PLAT-001: offline, a recipe never opened before is
    // served by the precached recipe.html (it reads ?id= at runtime), not Home.
    {
        const store = new Map([[ORIGIN + '/recipe.html', { tag: 'RECIPE' }], ['./index.html', { tag: 'SHELL' }]]);
        const fn = loadFetchHandler(async () => { throw new Error('offline'); }, store);
        const ev = navEvent('/recipe.html?id=pumpkin-cheesecake-delight'); fn(ev);
        const r = await ev._resp;
        assert(r && r.tag === 'RECIPE', '7: an unvisited recipe.html?id= offline serves recipe.html, not the Home shell');
    }

    // 5. cross-origin GET is never handled by this SW at all (A1) — no
    // respondWith call, so the network owns it directly. Modeled on the real
    // failure: a stable per-user Supabase SELECT URL that must never be
    // served from a stale cache entry.
    {
        const store = new Map();
        const fn = loadFetchHandler(async () => netResp('REMOTE'), store);
        const req = { method: 'GET', mode: 'cors', url: 'https://dhlxmoyjfxohbeiexwnr.supabase.co/rest/v1/user_sync', headers: { get: () => 'application/json' } };
        const ev = { request: req, respondWith(p) { this._resp = p; }, waitUntil(p) { this._wait = p; } };
        fn(ev);
        assert(ev._resp === undefined, '5: cross-origin GET is passed through, not intercepted');
        assert(store.size === 0, '5: cross-origin response is never written into this cache');
    }
    // 6. a non-200 same-origin response is never cached (A2) — a 404/500
    // must not poison the URL for every later request.
    {
        const store = new Map();
        const badResp = { status: 404, tag: 'NOTFOUND', clone() { return this; } };
        const fn = loadFetchHandler(async () => badResp, store);
        const req = { method: 'GET', mode: 'no-cors', url: ORIGIN + '/missing.js', headers: { get: () => '' } };
        const ev = { request: req, respondWith(p) { this._resp = p; }, waitUntil(p) { this._wait = p; } };
        fn(ev);
        const r = await ev._resp;
        assert(r && r.tag === 'NOTFOUND', '6: the 404 itself is still returned to the page');
        assert(!store.has(ORIGIN + '/missing.js'), '6: the 404 is not written into the cache');
    }

    // 7. install precaches past the HTTP cache (fleet audit C-PLAT-002): a
    //    request served from the browser's cache would pair old JS with new HTML.
    {
        const listeners = {}; let added = null;
        const sandbox = {
            self: { addEventListener: (t, fn) => { listeners[t] = fn; }, registration: {}, clients: {}, skipWaiting() {}, location: { origin: ORIGIN } },
            caches: { open: async () => ({ addAll: async (list) => { added = list; } }), match: async () => undefined, keys: async () => [], delete: async () => true },
            Request: class { constructor(u, o) { this.url = u; this.cache = (o && o.cache) || 'default'; } },
            fetch: async () => netResp('NET'), Response: class {}, URL, setTimeout, clearTimeout, console,
        };
        vm.createContext(sandbox);
        vm.runInContext(SRC, sandbox, { filename: 'sw.js' });
        let wait = null;
        listeners.install({ waitUntil(p) { wait = p; } });
        await wait;
        assert(Array.isArray(added) && added.length > 0, '7: install precaches the shell');
        assert(added.every(r => r && r.cache === 'reload'), '7: every precache request bypasses the HTTP cache');
    }

    if (failures) { console.error(`\ntest-sw-strategy: ${failures} FAILED of ${checks}`); process.exit(1); }
    console.log(`test-sw-strategy: all ${checks} assertions passed`);
})();
