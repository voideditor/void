// Signed in, then an hour without the server (e2e/fakes/cloud.js closed, the kept sign-in's token expired, as after an hour
// offline): still signed in, never the welcome, the team shown as it was kept (cloud.json) and the sign-in kept, till the
// server's reached (the user's call, Dec 23: "why doesnt it say the team in topleft anymore"). A server that refuses the
// sign-in still signs it out: the welcome, the sign-in gone.
// Usage: node e2e/offline-sign-in.js
"use strict";
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(TMP, "offline-sign-in");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(test, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await test()) return true;
  return false;
}

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1);
const ACME = id(100);
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }],
  orgs: [{ id: ACME, name: "Acme" }],
  projects: [],
  org_members: [{ org_id: ACME, user_id: ME, role: "owner" }],
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });

/** The app on this data, its cloud at url: its window, and what its main process prints. */
async function launch(url) {
  const env = { ...process.env, HOME, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: url, VOID_SUPABASE_KEY: "fake-publishable-key" };
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env, timeout: 30000 });
  const said = [];
  quiet(app.process().stderr).on("data", (d) => said.push(String(d)));
  return { app, page: await app.firstWindow(), said: () => said.join("") };
}
const team = (page) => page.locator(".team-switcher .label").textContent({ timeout: 20000 }).catch(() => null);
const kept = () => fs.existsSync(path.join(DATA, "cloud.json"));
const account = () => JSON.parse(fs.readFileSync(path.join(DATA, "account.json"), "utf8"));
const signInKey = (all) => Object.keys(all).find((k) => k.endsWith("-auth-token"));

(async () => {
  const cloud = await fakeCloud(SEED);
  cloud.signIn(DATA, ME);
  const online = await launch(cloud.url);
  check((await team(online.page)) === "Acme", "signed in: its team shown");
  check(await until(kept, 10000), "its teams kept for the next start (cloud.json)");
  await online.app.close();
  cloud.close();

  // An hour offline: the server gone, the kept sign-in's token expired a minute ago.
  const all = account();
  const key = signInKey(all);
  const session = JSON.parse(Buffer.from(all[key], "base64").toString());
  all[key] = Buffer.from(JSON.stringify({ ...session, expires_at: Math.floor(Date.now() / 1000) - 60 })).toString("base64");
  fs.writeFileSync(path.join(DATA, "account.json"), JSON.stringify(all));
  const offline = await launch(cloud.url);
  // Its teams asked of the server, and not reached: when the team went, before.
  check(await until(() => offline.said().includes("couldn't read the account's teams"), 45000), "offline: the server tried, not reached", offline.said().slice(-600));
  const shown = { welcome: await offline.page.locator(".welcome").count(), team: await team(offline.page), kept: kept(), signedIn: !!account()[key] };
  check(same(shown, { welcome: 0, team: "Acme", kept: true, signedIn: true }), "offline, its token expired: still signed in, its team shown as kept, its sign-in kept", shown);
  await offline.app.close();

  // A server that refuses the expired sign-in (this one can't renew it): signed out, as ever.
  const refusing = await fakeCloud(SEED);
  const refused = await launch(refusing.url);
  const welcome = await refused.page.locator(".welcome").first().waitFor({ timeout: 30000 }).then(() => true, () => false);
  check(welcome && !account()[key], "the sign-in refused by the server: signed out, the welcome shown, the sign-in gone", { welcome, signedIn: !!account()[key] });
  const badge = await refused.app.evaluate(({ app }) => app.getBadgeCount());
  check(badge === 0, "and nothing on the icon's badge", badge);
  await refused.app.close();
  refusing.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
