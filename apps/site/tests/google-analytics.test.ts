import assert from "node:assert/strict";
import { test } from "node:test";
import { googleClick, googlePageView } from "../lib/google-analytics";
import { siteUrl } from "../lib/site-url";

test("Google counts public navigations once and excludes private URLs and clicks", () => {
  const dataLayer: IArguments[] = [];
  const browser = { location: new URL("https://preview.vercel.app/"), dataLayer };
  Object.assign(globalThis, { window: browser, document: { title: "Void", referrer: "https://example.org/private?code=secret" } });
  Object.assign(process.env, { NODE_ENV: "production" });
  const visit = (path: string) => {
    browser.location = new URL(path, siteUrl);
    return googlePageView();
  };

  assert.equal(googlePageView(), false);
  assert.equal(visit("/login?code=secret"), false);
  assert.equal(visit("/join/secret"), false);
  googleClick("download_clicked");
  assert.equal(dataLayer.length, 0);

  assert.equal(visit("/?code=secret#handoff=secret"), true);
  assert.equal(visit("/"), true);
  googleClick("github_clicked");
  assert.equal(visit("/blogs/spec-driven-development"), true);
  assert.equal(visit("/billing?team=secret"), false);
  assert.equal(window["ga-disable-G-WZTTVZC23S"], true);
  googleClick("github_clicked");
  assert.equal(visit("/pricing"), true);
  assert.equal(window["ga-disable-G-WZTTVZC23S"], undefined);
  googleClick("download_clicked");

  const commands = dataLayer.map(args => Array.from(args));
  assert.equal(commands.filter(([name]) => name === "js").length, 1);
  assert.deepEqual(commands.filter(([name]) => name === "event").map(([, event]) => event),
    ["page_view", "github_clicked", "page_view", "page_view", "download_clicked"]);
  assert.doesNotMatch(JSON.stringify(commands), /secret|private|login|join|billing/);
});
