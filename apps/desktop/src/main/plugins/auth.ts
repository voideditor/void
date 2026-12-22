import { randomUUID } from "node:crypto";
import http from "node:http";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { OAuthClientInformationFullSchema, OAuthClientInformationSchema, OAuthTokensSchema } from "@modelcontextprotocol/sdk/shared/auth.js";
import { shell } from "electron";
import { z } from "zod";
import { APP_WEBSITE } from "../identity";
import type { PluginStore } from "./store";

/** The first of these that's free; the site's oauth/client-metadata.json lists them. */
const PORTS = [38317, 38318, 38319] as const;
const callbackUrl = (port: number) => `http://127.0.0.1:${port}/callback`;
const ClientSchema = z.union([OAuthClientInformationFullSchema, OAuthClientInformationSchema]);

export const cancelled = () => Object.assign(new Error("Signing in was cancelled."), { name: "AbortError" });

/** A sign-in going: its page opens in the browser, which comes back to `redirectUrl` with the `code` for its `state`. */
export interface SignIn {
  redirectUrl: string;
  state: string;
  open: (url: URL) => Promise<void>;
  code: () => Promise<string>;
}

/**
 * Its client_id is Void's Client ID Metadata Document's address where the authorization server takes one; else it registers
 * (DCR). Not signing in (no `signIn`), a server that wants the user to sign in is only noted: nothing opens on its own.
 */
export function pluginOAuth(id: string, store: PluginStore, signIn: SignIn | undefined) {
  const read = async <T>(what: string, schema: z.ZodType<T>) => (await store.json(id, `oauth-${what}`, schema)) ?? undefined;
  const save = (what: string) => (value: unknown) => store.setJson(id, `oauth-${what}`, value);
  const oauth: OAuthClientProvider & { needsSignIn: boolean } = {
    needsSignIn: false,
    clientMetadataUrl: `${APP_WEBSITE}/oauth/client-metadata.json`,
    clientMetadata: {
      client_name: "Void",
      client_uri: APP_WEBSITE,
      logo_uri: `${APP_WEBSITE}/oauth/cube.png`,
      redirect_uris: PORTS.map(callbackUrl),
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    redirectUrl: signIn?.redirectUrl ?? callbackUrl(PORTS[0]),
    state: () => signIn?.state ?? randomUUID(),
    clientInformation: () => read("client", ClientSchema),
    saveClientInformation: save("client"),
    tokens: () => read("tokens", OAuthTokensSchema),
    saveTokens: save("tokens"),
    saveCodeVerifier: save("verifier"),
    codeVerifier: async () => {
      const verifier = await read("verifier", z.string());
      if (!verifier) throw new Error("Sign in again: the sign-in that was started is gone.");
      return verifier;
    },
    redirectToAuthorization: async (url: URL) => {
      oauth.needsSignIn = true;
      if (!signIn) throw new Error("Sign in to use this plugin.");
      await signIn.open(url);
    },
    invalidateCredentials: async (scope: "all" | "client" | "tokens" | "verifier" | "discovery") => {
      const gone = { all: ["client", "tokens", "verifier"], client: ["client"], tokens: ["tokens"], verifier: ["verifier"], discovery: [] }[scope];
      for (const what of gone) await save(what)(null);
    },
  };
  return oauth;
}

/** A sign-in, the browser coming back to the first of PORTS that's free: its code rejects with the error it brings, or as `signal` aborts. */
export async function listenForCallback(signal: AbortSignal): Promise<SignIn & { close: () => void }> {
  let arrived: (url: URL) => void = () => {};
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") return void res.writeHead(404).end();
    const failed = url.searchParams.get("error");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(failed ? "Couldn’t sign in" : "Signed in", failed ? (url.searchParams.get("error_description") ?? failed) : "You can close this tab and go back to Void."));
    arrived(url);
  });
  const listening = (port: number) =>
    new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
  let port = 0;
  for (const candidate of PORTS) if (!port && (await listening(candidate))) port = candidate;
  if (!port) throw new Error(`Another app is using the ports Void signs in on (${PORTS.join(", ")}).`);
  const state = randomUUID();
  const code = () =>
    new Promise<string>((resolve, reject) => {
      const stop = () => reject(cancelled());
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      arrived = (url) => {
        if (url.searchParams.get("state") !== state) return;
        const [given, error] = [url.searchParams.get("code"), url.searchParams.get("error")];
        if (given && !error) resolve(given);
        else reject(new Error(url.searchParams.get("error_description") || error || "The sign-in brought back no code."));
      };
    });
  return { redirectUrl: callbackUrl(port), state, open: (url) => shell.openExternal(url.href), code, close: () => server.close() };
}

function page(title: string, line: string): string {
  const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Void</title><meta name="color-scheme" content="light dark"><body style="font: 15px/1.5 system-ui, sans-serif; display: grid; place-content: center; height: 100vh; margin: 0; text-align: center"><h1 style="font-size: 18px; margin: 0 0 8px">${escape(title)}</h1><p style="margin: 0; opacity: 0.7">${escape(line)}</p></body>`;
}
