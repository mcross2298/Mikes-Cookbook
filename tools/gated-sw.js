#!/usr/bin/env node
/* Is this sw.js the gated deploy's? (fleet audit C-S3-007, issue #202)
   Reads a sw.js on stdin, prints its CACHE_NAME, and exits 0 only when the
   name is the deploy job's stamp, mc-cookbook-ci-<run>. live-qa.yml pipes
   the live sw.js through it.

   The deploy minifies sw.js (#171), which turns
     const CACHE_NAME = 'mc-cookbook-ci-307';
   into
     const CACHE_NAME="mc-cookbook-ci-307",CACHE_SCOPE=...
   The first version of this check grepped for the unminified spelling, so
   every gated deploy read as "no CACHE_NAME found" and #202 reported the
   live site as GitHub's legacy branch build when it was not. Match either
   quote and any spacing. */
"use strict";

function cacheName(src) {
  const m = /\bCACHE_NAME\s*=\s*(["'`])([^"'`]+)\1/.exec(String(src || ""));
  return m ? m[2] : null;
}
function isGated(name) { return /^mc-cookbook-ci-\d+$/.test(name || ""); }

module.exports = { cacheName, isGated };

if (require.main === module) {
  let src = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { src += c; });
  process.stdin.on("end", () => {
    const name = cacheName(src);
    console.log("live: " + (name || "none"));
    process.exit(isGated(name) ? 0 : 1);
  });
}
