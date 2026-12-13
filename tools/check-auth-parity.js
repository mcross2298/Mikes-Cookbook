#!/usr/bin/env node
'use strict';
/* ==========================================================================
   check-auth-parity.js — the Cookbook signs in the way the workout app does
   (#181, owner decision 2026-12-09: "port and drift-gate").

   mc-supabase.js and mc-account.js can't be byte-identical across the two
   apps: each holds its own app's data calls, sync stores and sheet sections.
   The sign-in path can be, so this compares those functions' source text,
   with whole-line comments set aside, against 4-Weeks-to-Open-'s copies. It
   fails on any difference, and on a function missing from either side. Fix a
   difference in 4-Weeks-to-Open- first, then copy it here.

   It also holds mergeMacros() in mc-sync.js to the workout app's copy, and
   both apps to the 'macros' strategy for mc_macros_v1: that is the one store
   both apps write, so a drifted merge would lose one app's entries (fleet
   audit FLEET-F2-006). Each repo's test-mc-sync-merge.js tests only its own.

   Run: node tools/check-auth-parity.js --canonical <dir holding the workout
   app's mc-supabase.js, mc-account.js and mc-sync.js>   (CI downloads them from main)
   ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHARED = {
  'mc-supabase.js': ['loadSDK', 'currentUser', 'signInPassword', 'sendCode', 'verifyCode', 'signOut'],
  'mc-account.js': ['doSignIn', 'readPending', 'writePending', 'clearPending', 'sendErrorText',
    'doSendCode', 'renderCodeEntry', 'startResendCountdown', 'doResendCode', 'doVerifyCode', 'doSignOut'],
  'mc-sync.js': ['mergeMacros']
};
const SHARED_VARS = {
  'mc-supabase.js': ['SUPABASE_URL', 'SUPABASE_ANON_KEY'],
  'mc-account.js': ['PENDING_TTL_MS', 'RESEND_WAIT_S'],
  'mc-sync.js': []
};
// store key -> the sync strategy both apps must give it
const SHARED_STORES = { 'mc-sync.js': { 'mc_macros_v1': 'macros' } };

function fnSource(src, name) {
  const m = new RegExp('\\n[ \\t]*function ' + name + '\\(').exec(src);
  if (!m) return null;
  const open = src.indexOf('{', m.index);
  let depth = 0, quote = null;
  for (let k = open; k < src.length; k++) {
    const ch = src[k];
    if (quote) {
      if (ch === '\\') k++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return src.slice(m.index + 1, k + 1);
  }
  return null;
}
function code(text) {
  return text.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s+\/\/ .*$/, '').trimEnd()).join('\n');
}
function varValue(src, name) {
  const m = new RegExp('var ' + name + '\\s*=\\s*([^;]+);').exec(src);
  return m ? m[1].trim() : null;
}

const i = process.argv.indexOf('--canonical');
if (i < 0 || !process.argv[i + 1]) {
  console.error('usage: node tools/check-auth-parity.js --canonical <dir>');
  process.exit(2);
}
const CANON = path.resolve(process.argv[i + 1]);

let fail = 0, pass = 0;
for (const file of Object.keys(SHARED)) {
  const here = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const there = fs.readFileSync(path.join(CANON, file), 'utf8');
  for (const name of SHARED[file]) {
    const a = fnSource(here, name), b = fnSource(there, name);
    if (!a || !b) { fail++; console.error('::error::' + file + ' ' + name + '() is missing ' + (a ? 'from 4-Weeks-to-Open-' : 'here')); continue; }
    if (code(a) !== code(b)) {
      fail++;
      const al = code(a).split('\n'), bl = code(b).split('\n');
      const n = al.findIndex((l, k) => l !== bl[k]);
      console.error('::error::' + file + ' ' + name + '() differs from 4-Weeks-to-Open-\'s at its line ' + (n + 1) +
        ':\n  here:  ' + (al[n] || '(end)').trim() + '\n  there: ' + (bl[n] || '(end)').trim());
    } else pass++;
  }
  for (const v of SHARED_VARS[file]) {
    const a = varValue(here, v), b = varValue(there, v);
    if (!a || a !== b) { fail++; console.error('::error::' + file + ' var ' + v + ' differs or is missing'); } else pass++;
  }
}
for (const file of Object.keys(SHARED_STORES)) {
  const here = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const there = fs.readFileSync(path.join(CANON, file), 'utf8');
  for (const [key, want] of Object.entries(SHARED_STORES[file])) {
    const re = new RegExp("'" + key + "'\\s*:\\s*'([a-zA-Z]+)'");
    const a = (re.exec(here) || [])[1], b = (re.exec(there) || [])[1];
    if (a !== want || b !== want) { fail++; console.error('::error::' + file + ' syncs ' + key + " as '" + a + "' here and '" + b + "' in 4-Weeks-to-Open-; both must be '" + want + "'"); } else pass++;
  }
}
console.log('check-auth-parity: ' + pass + ' shared pieces (sign-in, mergeMacros) match 4-Weeks-to-Open-, ' + fail + ' differ');
if (fail) process.exit(1);
