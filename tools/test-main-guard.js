#!/usr/bin/env node
/* Does main-guard tell a merged PR from a direct push?
   Runs tools/main-guard.sh against a stub `gh` (put first on PATH) that
   replays scripted GitHub answers call by call, and records any issue it
   would open. MG_WAIT=0 so the retries cost nothing here.

   The first scenario is the real false alarm, #184: merging PR #180 put
   seven commits on main and, at push time, GitHub's commit-to-PR index
   answered [] for one of them. The guard that shipped in #180 looked once
   and opened an issue; this one must not. */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(ROOT, "tools", "main-guard.sh");
let pass = 0, fail = 0;
function ok(name, cond) { if (cond) pass++; else { fail++; console.error("::error::" + name); } }

// The stub: answers `gh api <path> [--jq <expr>] [-f k=v]...` from a JSON
// script. Each path maps to a list of answers, consumed one per call; the
// last answer repeats. POSTs to /issues are recorded instead of answered.
const STUB = `#!/usr/bin/env node
const fs = require("fs");
const st = JSON.parse(fs.readFileSync(process.env.GH_STUB, "utf8"));
const a = process.argv.slice(2);
const p = a[1]; const jq = a[a.indexOf("--jq") + 1];
st.calls = st.calls || {};
if (/\\/issues$/.test(p)) {
  const f = {}; a.forEach((x, i) => { if (x === "-f") { const s = a[i + 1]; f[s.slice(0, s.indexOf("="))] = s.slice(s.indexOf("=") + 1); } });
  st.issues = (st.issues || []).concat([f]);
  fs.writeFileSync(process.env.GH_STUB, JSON.stringify(st));
  console.log("https://example.invalid/issues/1"); process.exit(0);
}
const key = p.replace(/\\?.*$/, "");
const list = st.answers[key] || [[]];
const n = st.calls[key] || 0; st.calls[key] = n + 1;
const ans = list[Math.min(n, list.length - 1)];
fs.writeFileSync(process.env.GH_STUB, JSON.stringify(st));
if (jq === "length") console.log(ans.length);
else if (jq === ".[].number") ans.forEach(x => console.log(x.number));
else if (jq === ".[].sha") ans.forEach(x => console.log(x.sha));
else { console.error("stub: unhandled jq " + jq); process.exit(2); }
`;

function run(name, { commits, head, answers }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mg-"));
  fs.writeFileSync(path.join(dir, "gh"), STUB, { mode: 0o755 });
  const state = path.join(dir, "state.json");
  fs.writeFileSync(state, JSON.stringify({ answers }));
  const r = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: Object.assign({}, process.env, {
      PATH: dir + ":" + process.env.PATH, GH_STUB: state, MG_WAIT: "0", MG_TRIES: "4",
      REPO: "o/r", PUSHER: "someone", HEAD_SHA: head,
      COMMITS: JSON.stringify(commits.map(id => ({ id })))
    })
  });
  const st = JSON.parse(fs.readFileSync(state, "utf8"));
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.status !== 0) console.error(name + " stderr: " + r.stderr);
  return { status: r.status, issues: st.issues || [], out: r.stdout };
}

const R = "repos/o/r";

// 1. The #184 case: a merge commit whose PR lists every commit, and one
//    commit whose own lookup lags. No issue.
let r = run("lagging index", {
  head: "m1", commits: ["a1", "a2", "m1"],
  answers: {
    [R + "/commits/m1/pulls"]: [[{ number: 180 }]],
    [R + "/pulls/180/commits"]: [[{ sha: "a1" }, { sha: "a2" }]],
    [R + "/commits/a1/pulls"]: [[]],                 // the lag: never caught up in time
    [R + "/commits/a2/pulls"]: [[{ number: 180 }]],
    [R + "/commits/m1/pulls"]: [[{ number: 180 }]]
  }
});
ok("1a. a PR merge whose commit lookup lags exits cleanly", r.status === 0);
ok("1b. ...and opens no issue (the #184 false alarm)", r.issues.length === 0);

// 2. Head not linked yet either: the index catches up on the second look.
r = run("index catches up", {
  head: "m2", commits: ["b1", "m2"],
  answers: {
    [R + "/commits/m2/pulls"]: [[], [{ number: 7 }]],
    [R + "/pulls/7/commits"]: [[{ sha: "b1" }]],
    [R + "/commits/b1/pulls"]: [[], [{ number: 7 }]]
  }
});
ok("2. a lookup that answers [] once, then the PR, opens no issue", r.status === 0 && r.issues.length === 0);

// 3. A real direct push: nothing ever links. One issue, naming the commit.
r = run("direct push", {
  head: "c1", commits: ["c1"],
  answers: { [R + "/commits/c1/pulls"]: [[]] }
});
ok("3a. a direct push still opens exactly one issue", r.status === 0 && r.issues.length === 1);
ok("3b. ...titled for what happened", r.issues[0] && r.issues[0].title === "Commit on main without a pull request");
ok("3c. ...naming the commit and the pusher", r.issues[0] && /- c1\n/.test(r.issues[0].body) && /pushed by someone/.test(r.issues[0].body));

// 4. Mixed: a PR merge plus a stray direct commit in the same push. Only the stray is named.
r = run("mixed", {
  head: "m4", commits: ["d1", "x9", "m4"],
  answers: {
    [R + "/commits/m4/pulls"]: [[{ number: 9 }]],
    [R + "/pulls/9/commits"]: [[{ sha: "d1" }]],
    [R + "/commits/x9/pulls"]: [[]]
  }
});
ok("4. a stray commit beside a PR merge is the only one named",
  r.issues.length === 1 && /- x9\n/.test(r.issues[0].body) && !/d1/.test(r.issues[0].body));

// 5. The workflow actually runs this script (a fix here is worthless if the
//    YAML still carries its own inline copy).
const wf = fs.readFileSync(path.join(ROOT, ".github", "workflows", "main-guard.yml"), "utf8");
ok("5a. main-guard.yml runs tools/main-guard.sh", /bash tools\/main-guard\.sh/.test(wf));
ok("5b. ...after checking the repo out", /actions\/checkout@v4/.test(wf));
ok("5c. ...and passes the pushed head", /HEAD_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/.test(wf));

if (fail) { console.error("test-main-guard: " + fail + " failed, " + pass + " passed"); process.exit(1); }
console.log("test-main-guard: all " + pass + " assertions passed");
