/**
 * Registers the void-swarm GitHub App from github-app-manifest.json (GitHub's manifest flow), and keeps what GitHub gives back for
 * it (its id, private key and webhook secret) in the stack's GitHub App secret, so none of it's copied by hand. Once the stack's
 * deployed, with AWS credentials for it:
 *
 *   pnpm --filter @void/pr-reviewers create-app --webhook <the stack's WebhookUrl> [--org <GitHub organization>] [--secret <secret>]
 *
 * It opens GitHub in the browser, to create the app (under the organization, if one's given); GitHub then comes back to this
 * script, on this computer, which takes it from there.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { PutSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

const arg = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const webhook = arg("webhook");
const org = arg("org");
const secretId = arg("secret") ?? "void-bots/github-app";
if (!webhook) console.warn("No --webhook: the app is made with the manifest's placeholder, to be set to the stack's WebhookUrl in the app's settings.");

const manifest = JSON.parse(readFileSync(path.join(__dirname, "..", "github-app-manifest.json"), "utf8"));
if (webhook) manifest.hook_attributes.url = webhook;
const state = randomBytes(16).toString("hex");
const create = `https://github.com/${org ? `organizations/${encodeURIComponent(org)}/` : ""}settings/apps/new?state=${state}`;
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// Keep service messages on one line and strip terminal controls, including escape sequences' introducers.
const terminalLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
const page = (body: string) => `<!doctype html><meta charset="utf-8"><title>void-swarm</title><body style="font:15px/22px system-ui,sans-serif;margin:40px">${body}`;

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", manifest.redirect_url);
  if (url.pathname === "/") {
    // The manifest goes to GitHub as a form's field, posted as the page opens.
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page(`<form method="post" action="${escape(create)}"><input type="hidden" name="manifest" value="${escape(JSON.stringify(manifest))}"><p>Taking you to GitHub…</p><button>Go on</button></form><script>document.forms[0].submit()</script>`));
    return;
  }
  if (url.pathname !== "/created") return void response.writeHead(404).end();
  const code = url.searchParams.get("code");
  if (url.searchParams.get("state") !== state || !code) return void response.writeHead(400).end("That isn’t GitHub coming back from making the app.");
  try {
    const conversion = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: "POST",
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "void-swarm-setup" },
    });
    // The response can contain credentials. Even a JSON parse error can quote part of it.
    if (!conversion.ok) throw new Error(`GitHub didn’t give the app’s keys (HTTP ${conversion.status}).`);
    const app = (await conversion.json().catch(() => null)) as Record<string, unknown> | null;
    if (!app || !Number.isSafeInteger(app.id) || typeof app.slug !== "string" || !app.slug || typeof app.pem !== "string" || !app.pem) {
      throw new Error("GitHub returned an invalid app registration.");
    }
    if (!app.webhook_secret || typeof app.webhook_secret !== "string") throw new Error(`GitHub gave no webhook secret: set one in the app’s settings, then put it in ${secretId} as webhookSecret.`);
    const install = `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new`;
    await new SecretsManagerClient({}).send(new PutSecretValueCommand({ SecretId: secretId, SecretString: JSON.stringify({ appId: String(app.id), privateKey: app.pem, webhookSecret: app.webhook_secret }) }));
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page(`<p>${escape(app.slug)} is made, and its keys are in ${escape(secretId)}.</p><p><a href="${escape(install)}">Install it on a repository</a>.</p>`));
    console.log(terminalLine(`Made ${app.slug} (app ${app.id}); its id, private key and webhook secret are in ${secretId}. Install it on a repository: ${install}`));
  } catch (error) {
    response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    response.end("App setup failed. See the terminal for details.");
    console.error(terminalLine(error instanceof Error ? error.message : "App setup failed."));
    process.exitCode = 1;
  }
  server.close();
});

server.listen(0, "127.0.0.1", () => {
  const start = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  manifest.redirect_url = `${start}/created`;
  console.log(`Opening ${start} to make the app on GitHub…`);
  execFile(process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open", [start], () => {});
});
