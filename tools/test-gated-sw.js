#!/usr/bin/env node
/* Does live QA know the gated deploy when it sees it? (issue #202)
   The deploy stamps sw.js with mc-cookbook-ci-<run> and then minifies it.
   live-qa.yml's gated-build check must accept both spellings, and must
   still refuse a legacy branch build's name. The last case holds the
   workflow to this tool, so the check cannot go back to a private grep. */
"use strict";
const fs = require("fs"), path = require("path");
const { spawnSync } = require("child_process");
const { cacheName, isGated } = require("./gated-sw.js");

const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) pass++; else { fail++; console.error("::error::" + name); } }
function run(src) {
  return spawnSync(process.execPath, [path.join(__dirname, "gated-sw.js")], { input: src, encoding: "utf8" });
}

// The committed sw.js, stamped the way the deploy job stamps it.
const repoSw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const stamped = repoSw.replace(/(CACHE_NAME\s*=\s*')[^']+(')/, "$1mc-cookbook-ci-41$2");
ok("unminified stamp is read", cacheName(stamped) === "mc-cookbook-ci-41");
ok("unminified stamp is gated", run(stamped).status === 0);

// What the live site served on 2026-12-16 (minified by tools/minify-deploy.js).
const minified = 'const CACHE_NAME="mc-cookbook-ci-307",CACHE_SCOPE=0===CACHE_NAME.indexOf("mc-cookbook-market-")?"mc-cookbook-market-":"mc-cookbook-";';
ok("minified stamp is read", cacheName(minified) === "mc-cookbook-ci-307");
ok("minified stamp is gated", run(minified).status === 0);
ok("CLI prints the live name", /live: mc-cookbook-ci-307/.test(run(minified).stdout));

// A legacy branch build serves the committed name; a market copy its own.
ok("committed name is not gated", !isGated(cacheName(repoSw)) && run(repoSw).status === 1);
ok("market build is not gated", run('const CACHE_NAME="mc-cookbook-market-ci-9";').status === 1);
ok("no CACHE_NAME is not gated", run("<html>404</html>").status === 1 && /live: none/.test(run("").stdout));

// The workflow uses this tool rather than its own pattern.
const wf = fs.readFileSync(path.join(ROOT, ".github", "workflows", "live-qa.yml"), "utf8");
const step = (wf.split("- name: The live site is the gated build")[1] || "").split("- name:")[0];
ok("live-qa.yml's gated step pipes sw.js through tools/gated-sw.js", /node tools\/gated-sw\.js/.test(step));
ok("live-qa.yml's gated step has no private CACHE_NAME grep", !/grep[^\n]*CACHE_NAME/.test(step));

if (fail) { console.error(`test-gated-sw: ${fail} failed, ${pass} passed`); process.exit(1); }
console.log(`test-gated-sw: all ${pass} assertions passed`);
