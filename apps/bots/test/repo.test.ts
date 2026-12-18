import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeRepo, repoPath } from "../src/repo";

test("a GitHub repository's remotes all come to github.com/owner/name", () => {
  for (const remote of [
    "https://github.com/Acme/App.git",
    "https://github.com/acme/app",
    "http://github.com/acme/app/",
    "git@github.com:Acme/App.git",
    "github.com:acme/app",
    "ssh://git@github.com/acme/app.git",
    "ssh://git@github.com:22/acme/app.git",
    "git+ssh://git@github.com/acme/app.git",
    "https://x-access-token:abc123@github.com/acme/app.git",
    "https://www.github.com/acme/app",
    "github.com/Acme/App",
    "  github.com/acme/app.git  ",
    "https://github.com/acme/app/pull/12",
    "https://github.com/acme/app/tree/main/src",
  ]) {
    assert.equal(normalizeRepo(remote), "github.com/acme/app", remote);
  }
});

test("other hosts keep their whole path, groups and all", () => {
  assert.equal(normalizeRepo("https://gitlab.com/Group/Sub/Proj.git"), "gitlab.com/group/sub/proj");
  assert.equal(normalizeRepo("git@gitlab.com:group/sub/proj.git"), "gitlab.com/group/sub/proj");
  assert.equal(normalizeRepo("https://git.example.com:8443/team/my_repo.js"), "git.example.com/team/my_repo.js");
});

test("what isn't a remote is null", () => {
  for (const remote of ["", "   ", "acme/app", "/Users/me/app", "file:///Users/me/app", "C:\\code\\app", "https://github.com/acme", "https://github.com", "not a remote", "https://github.com/acme/app name"]) {
    assert.equal(normalizeRepo(remote), null, remote);
  }
});

test("the API's path drops the host", () => {
  assert.equal(repoPath("github.com/acme/app"), "/repos/acme/app");
});
