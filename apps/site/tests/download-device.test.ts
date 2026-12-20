import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadFor, isMobileDevice, LATEST } from "../lib/download-device";
import { gitHubStars, latestFiles, NAMED } from "../lib/github";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const linux = "Mozilla/5.0 (X11; Linux aarch64; rv:136.0) Gecko/20100101 Firefox/136.0";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; Touch) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const installer = (name: keyof typeof NAMED) => `${LATEST}/download/${NAMED[name]}`;

test("count stars once and serve installers from the same official repository", async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    return Response.json(url.endsWith("/releases/latest") ? { assets: [{ name: "Void-Setup.exe" }] } : { stargazers_count: 123 });
  });
  assert.equal(await gitHubStars(), 123);
  const files = await latestFiles();
  assert.deepEqual(requests, ["https://api.github.com/repos/voideditor/void", "https://api.github.com/repos/voideditor/void/releases/latest"]);
  assert.equal(downloadFor(windows, null, false, files), "https://github.com/voideditor/void/releases/latest/download/Void-Setup.exe");
});

test("phones, tablets and in-app browsers offer email even without client hints", () => {
  for (const ua of [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPad; CPU OS 15_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    "Instagram 320.0.0.1.76 Android (33/13; 420dpi; 1080x2300; Google/google; Pixel 6)",
    "FBAN/FBIOS;FBAV/492.0.0;FBDV/iPhone15,5;FBMD/iPhone;FBSN/iOS;",
    "Mozilla/5.0 (Windows Phone 10.0; Microsoft; Lumia 950) AppleWebKit/537.36 Mobile Safari/537.36",
  ]) {
    assert.equal(isMobileDevice(ua, false), true, ua);
    assert.equal(downloadFor(ua, "arm64", true, NAMED), LATEST);
  }
});

test("a tablet can report a desktop user agent or a false mobile hint", () => {
  assert.equal(isMobileDevice(mac, true), true);
  assert.equal(downloadFor(mac, "arm64", true, NAMED), LATEST);
  assert.equal(isMobileDevice(linux, true, { platform: "Android", mobile: false }), true);
  assert.equal(isMobileDevice("ExampleBrowser", false, { mobile: true }), true);
});

test("Mac desktops get native installers when available and the universal build otherwise", () => {
  assert.equal(isMobileDevice(mac, false, { platform: "macOS", mobile: false }), false);
  assert.equal(downloadFor(mac, "arm64", false, NAMED), installer("mac-arm64"));
  assert.equal(downloadFor(mac, "x64", false, NAMED), installer("mac-x64"));
  assert.equal(downloadFor(mac, null, false, NAMED), installer("mac"));
});

test("touch and ARM do not make Windows or Linux desktops phones", () => {
  assert.equal(isMobileDevice(windows, true), false);
  assert.equal(isMobileDevice(linux, true), false);
  assert.equal(downloadFor(windows, "arm64", true, NAMED), installer("windows"));
  assert.equal(downloadFor(linux, null, true, NAMED), installer("linux-arm64"));
  assert.equal(downloadFor(linux.replace("aarch64", "x86_64"), null, false, NAMED), installer("linux"));
});

test("unknown desktops retain the GitHub releases fallback", () => {
  assert.equal(isMobileDevice("UnknownBrowser", false), false);
  assert.equal(downloadFor("UnknownBrowser", "arm64", false, NAMED), LATEST);
});

test("a stalled GitHub API leaves the page with working downloads and no star count", async t => {
  const timeout = t.mock.method(AbortSignal, "timeout", () => AbortSignal.abort());
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    options.signal?.throwIfAborted();
    return Response.json({ stargazers_count: 100, assets: [{ name: "Other-arm64.dmg" }] });
  });
  assert.equal(await gitHubStars(), null);
  assert.deepEqual(await latestFiles(), NAMED);
  assert.equal(timeout.mock.callCount(), 2);
});
