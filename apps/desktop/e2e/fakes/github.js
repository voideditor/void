// A stand-in for GitHub, for the checks and the demo: a repository git fetches from and pushes to (over a stand-in ssh), and the GitHub
// CLI (gh) over its pull requests, kept in a file: listed (open ones, or all) at their branches' newest commits, viewed, diffed, and
// commented on, a comment written over too, and a commit given a status. Nothing reaches GitHub.
// Usage: const github = fakeGitHub(work, "acme/shop"); launch with github.env and github.bin first on PATH; github.open({ ... }).
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

/** The file changed by `edit`, one process at a time (several gh's write it at once, and the check itself), and never seen half written. */
const change = (db, edit) => {
  const fs = require("fs");
  const lock = db + ".lock";
  for (let tries = 0; ; tries++) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (err) {
      if (err.code !== "EEXIST" || tries > 2000) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    const now = JSON.parse(fs.readFileSync(db, "utf8"));
    const said = edit(now);
    fs.writeFileSync(db + ".new", JSON.stringify(now));
    fs.renameSync(db + ".new", db);
    return said;
  } finally {
    fs.rmdirSync(lock);
  }
};

/** gh, run as its own program: `db`, the file its pull requests are in; `bare`, the repository. */
const GH = (db, bare) => `#!/usr/bin/env node
const fs = require("fs");
const { execFileSync } = require("child_process");
const db = ${JSON.stringify(db)};
const change = ${change};
const read = () => JSON.parse(fs.readFileSync(db, "utf8"));
const args = process.argv.slice(2);
const git = (...a) => execFileSync("git", ["-C", ${JSON.stringify(bare)}, ...a], { encoding: "utf8" }).trim();
const say = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
const headOf = (pr) => { try { return git("rev-parse", "refs/heads/" + pr.headRefName); } catch { return pr.headRefOid ?? "0".repeat(40); } };
const full = (pr) => ({ ...pr, headRefOid: headOf(pr) });
const all = read();
all.calls = (all.calls ?? 0) + 1;
const [what, how] = args;
if (all.down) { process.stderr.write("error connecting to api.github.com"); process.exit(1); }
if (what === "auth" && how === "token") say("gho_fake\\n");
else if (what === "config") say("octo\\n");
else if (what === "pr" && how === "list") say(all.prs.filter((p) => !args.includes("open") || p.state === "OPEN").map(full));
else if (what === "pr" && how === "view") {
  const pr = all.prs.find((p) => String(p.number) === args[2]);
  say({ ...full(pr), body: pr.body ?? "", additions: 1, deletions: 0, comments: (all.comments ?? []).filter((c) => c.pr === pr.number).map((c) => ({ id: String(c.id), author: { login: c.by }, body: c.body, createdAt: c.at, url: "https://github.com/REPO/pull/" + pr.number + "#issuecomment-" + c.id })), reviews: [] });
} else if (what === "pr" && how === "diff") {
  const pr = all.prs.find((p) => String(p.number) === args[2]);
  say(execFileSync("git", ["-C", ${JSON.stringify(bare)}, "diff", pr.baseRefName + "..." + pr.headRefName], { encoding: "utf8" }));
} else if (what === "api" && args.includes("graphql")) say("");
else if (what === "api" && args.some((a) => a.includes("/statuses/"))) {
  const status = { ...JSON.parse(fs.readFileSync(0, "utf8")), sha: args.find((a) => a.includes("/statuses/")).split("/").at(-1) };
  change(db, (now) => void (now.statuses ??= []).push(status));
  say(status);
} else if (what === "api") {
  const { body } = JSON.parse(fs.readFileSync(0, "utf8"));
  const where = args.find((a) => a.startsWith("repos/"));
  const over = /issues\\/comments\\/(\\d+)$/.exec(where);
  const comment = change(db, (now) => {
    now.comments ??= [];
    let comment = over && now.comments.find((c) => c.id === Number(over[1]));
    if (over && !comment) return null;
    if (comment) Object.assign(comment, { body, edited: (comment.edited ?? 0) + 1 });
    else now.comments.push((comment = { id: 9000 + now.comments.length, pr: Number(/issues\\/(\\d+)\\//.exec(where)[1]), by: "octo", body, at: new Date().toISOString() }));
    return comment;
  });
  if (!comment) { process.stderr.write("HTTP 404"); process.exit(1); }
  say({ id: comment.id, html_url: "https://github.com/REPO/pull/" + comment.pr + "#issuecomment-" + comment.id });
} else { process.stderr.write("unknown command: " + args.join(" ")); process.exit(1); }
`;

/** ssh, run by git to reach the repository: what it's asked to run there, run on the folder it's in. */
const SSH = (root) => `#!/bin/sh\nfor last; do :; done\ncd "${root}" && eval "exec $last"\n`;

function fakeGitHub(work, repo) {
  const root = path.join(work, "github");
  const bin = path.join(work, "github-bin");
  const bare = path.join(root, `${repo}.git`);
  const db = path.join(work, "github.json");
  fs.mkdirSync(bare, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const read = () => JSON.parse(fs.readFileSync(db, "utf8"));
  fs.writeFileSync(db, JSON.stringify({ prs: [], comments: [] }));
  fs.writeFileSync(path.join(bin, "gh"), GH(db, bare).replaceAll("com/REPO/", `com/${repo}/`), { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "ssh"), SSH(root), { mode: 0o755 });
  return {
    bin,
    bare,
    env: { GIT_SSH_COMMAND: path.join(bin, "ssh") },
    remote: `git@github.com:${repo}.git`,
    url: (number) => `https://github.com/${repo}/pull/${number}`,
    /** A pull request opened, now unless it says when. */
    open: ({ number, title, branch, base = "main", draft = false, fork = false, state = "OPEN", at = Date.now(), ...more }) => {
      const pr = { number, title, url: `https://github.com/${repo}/pull/${number}`, state, isDraft: draft, author: { login: fork ? "stranger" : "octo" }, baseRefName: base, headRefName: branch, createdAt: new Date(at).toISOString(), isCrossRepository: fork, ...more };
      change(db, (now) => void now.prs.push(pr));
    },
    change: (number, to) => change(db, (now) => void Object.assign(now.prs.find((p) => p.number === number) ?? {}, to)),
    /** GitHub not reached, or reached again. */
    down: (on) => change(db, (now) => void (now.down = on)),
    comments: () => read().comments,
    /** Each status put on a commit, first to last. */
    statuses: () => read().statuses ?? [],
    prs: () => read().prs,
    /** One already there. */
    comment: (comment) => change(db, (now) => void now.comments.push(comment)),
  };
}

module.exports = { fakeGitHub };
