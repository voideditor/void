import { app, shell } from "electron";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { createClient, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import type { MessageDirection } from "../shared/teams";
import type { Database, Device } from "./cloudRows";
import { NO_PROJECT, type CodeKind, type SetupState, type TeammateMessages } from "../shared/types";
import { identify, installId, onPrivacyChange, privacyMode, track, usageAsked } from "./analytics";
import { holdDark } from "./appearance";
import { gitHubHandlers, signOutOurCli } from "./github";
import { appWindow, emit, type Handlers } from "./ipc";
import { fakeEncryptor, safeStorageEncryptor, type Encryptor } from "./secrets";
import { jsonFile, readJson, writeJson } from "./store";

/** The Supabase project "void". Its publishable key is public: row level security keeps each person to their own rows. */
const SUPABASE_URL = "https://mehuvnuwnhrvuirpuipr.supabase.co";
const SUPABASE_KEY = "sb_publishable_iOU8OSq5qCafYZJcCgXBhA_89EBMZ-b";
/** Sign-ins in the browser come back to a page served on 127.0.0.1: a void-desktop:// link would reach only the packaged app. */
const CALLBACK_PATH = "/auth/callback";
const backPage = (done: string) =>
  `<!doctype html><meta charset="utf-8"><title>Void</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#141416;color:#ececf0;font:15px/22px system-ui,sans-serif"><p>${done} You can close this tab and go back to Void.</p>`;

export type { MemoryRow, TaskRow } from "./cloudRows";

export type Cloud = SupabaseClient<Database>;
type Account = { id: string; email: string | null };
/** Supabase's, or for the checks (--mock-ai) a stand-in that keeps the account in a file. */
type Backend = Omit<ReturnType<typeof supabase>, "client"> & { client: Cloud | null };

const SAID: Partial<Record<string, string>> = {
  invalid_credentials: "Wrong email or password.",
  user_already_exists: "There’s already an account with that email. Log in instead.",
  otp_expired: "That code is wrong or has expired.",
  over_email_send_rate_limit: "Email limit reached. Wait at least a minute before trying again. If the hourly limit is full, try later.",
  over_request_rate_limit: "Too many sign-in requests. Wait a few minutes and try again.",
  email_address_invalid: "That isn’t an email address.",
  identity_already_exists: "That GitHub account is connected to another Void account.",
  single_identity_not_deletable: "It’s how you sign in to Void, so it can’t be disconnected.",
};
/** In words a person knows if it's one of SAID's; its code, and what Supabase said, kept on it. */
const said = (code: string | undefined, message = "") => Object.assign(new Error((code && SAID[code]) || message), { code, supabase: message });

/** A Supabase answer's data; its error thrown, in words a person knows if it's one of SAID's. */
export function ok<T>(response: { data: T; error: null } | { error: { message: string; code?: string | undefined; details?: string | null }; status?: number }): T {
  if (response.error) {
    const { code, message, details } = response.error;
    throw Object.assign(said(code, message), { status: response.status, details });
  }
  return response.data;
}

type MessageColumn = "teammate_messages" | "outgoing_agent_messages";
type MessagePreferences = Partial<Record<MessageColumn, TeammateMessages>>;

/** Read or change one direction at a time, so changing it never overwrites a choice made on another device. */
export async function profileMessages(client: Cloud, account: string, column: MessageColumn, value?: TeammateMessages): Promise<TeammateMessages> {
  const profiles = client.from("profiles");
  const change: MessagePreferences | undefined = value && { [column]: value };
  const query = change ? profiles.update(change).eq("id", account).select(column) : profiles.select(column).eq("id", account);
  const row: MessagePreferences = ok(await query.single());
  return row[column] === "immediate" ? "immediate" : "ask";
}

const device = () => ({ install: installId(), platform: process.platform, arch: process.arch, os_version: process.getSystemVersion(), app_version: app.getVersion() });

let backend: Backend;
/** The checks' stand-in on data used before (seeded): getting started counts as gone through, so they open on the app. */
let seeded = false;
let accountChanged: (account: string | null) => void = () => {};
let stopBrowser = (): void => {};
/** The page a sign-in in the browser waits on, to open again (GitHub's Open GitHub). */
let browserPage: string | null = null;
/** Resolves once Cancel, or another sign-in begun in its place, ends the one going in the browser. */
const cancelled = () => {
  stopBrowser();
  return new Promise<"cancelled">((resolve) => (stopBrowser = () => resolve("cancelled")));
};

/** A sign-in at the page `start` gives, coming back to the page served here: true once it's back and its code exchanged; false, cancelled. */
async function inBrowser(start: (redirectTo: string) => Promise<{ url: string }>, exchange: (code: string) => Promise<unknown>, done: string, failed: string): Promise<boolean> {
  const cancel = cancelled();
  const server = createServer();
  const back = new Promise<URL>((resolve) =>
    server.on("request", (request, response) => {
      const at = new URL(request.url ?? "/", "http://127.0.0.1");
      if (at.pathname !== CALLBACK_PATH) return void response.writeHead(404).end();
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(backPage(done));
      resolve(at);
    }),
  );
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const page = await Promise.race([start(`http://127.0.0.1:${typeof address === "object" ? address?.port : address}${CALLBACK_PATH}`), cancel]);
    if (page === "cancelled") return false;
    browserPage = page.url;
    void shell.openExternal(page.url);
    const at = await Promise.race([back, cancel]);
    if (at === "cancelled") return false;
    const win = appWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      app.focus({ steal: true });
    }
    const error = at.searchParams.get("error_description") ?? at.searchParams.get("error");
    const code = at.searchParams.get("code");
    if (error || !code) throw said(at.searchParams.get("error_code") ?? undefined, error ?? failed);
    await exchange(code);
    return true;
  } finally {
    browserPage = null;
    server.close();
  }
}

/** The GitHub account picked on GitHub's page is this Void account's already (Supabase: "Identity is already linked"): nothing to link. */
function linkedHere(err: unknown): true {
  const words = err instanceof Error && "supabase" in err ? String(err.supabase) : "";
  if (err instanceof Error && "code" in err && err.code === "identity_already_exists" && /already linked/i.test(words) && !/another/i.test(words)) return true;
  throw err;
}

/** The user of a session as Supabase keeps it (its JSON): null for anything else. */
function keptUser(kept: string | null): { id: string; email?: string } | null {
  const session: unknown = kept ? JSON.parse(kept) : null;
  const u = session && typeof session === "object" && "user" in session ? session.user : null;
  if (!u || typeof u !== "object" || !("id" in u) || typeof u.id !== "string") return null;
  return "email" in u && typeof u.email === "string" ? { id: u.id, email: u.email } : { id: u.id };
}

/** Its session kept in account.json, encrypted, so it survives restarts. */
function supabase(dir: string, encryptor: Encryptor) {
  const kept = jsonFile<Partial<Record<string, string>>>(() => path.join(dir, "account.json"), () => ({}));
  const url = process.env.VOID_SUPABASE_URL || SUPABASE_URL;
  // The name Supabase gives the session by default (sb-<project>-auth-token), given here to read it back (user).
  const storageKey = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  const storage = {
    getItem: async (key: string) => {
      const value = (await kept.read())[key];
      return value ? (await encryptor.decrypt(Buffer.from(value, "base64"))).result : null;
    },
    setItem: async (key: string, value: string) => {
      const encrypted = (await encryptor.encrypt(value)).toString("base64");
      await kept.change((all) => ({ ...all, [key]: encrypted }));
    },
    removeItem: async (key: string) => {
      await kept.change(({ [key]: _gone, ...rest }) => rest);
    },
  };
  const client = createClient<Database>(url, process.env.VOID_SUPABASE_KEY || SUPABASE_KEY, {
    auth: { storageKey, storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce" },
  });
  const { auth } = client;
  /**
   * Who's signed in. One whose token can't be renewed for want of the server (offline, or it down) still is, as it's kept
   * here, till it's renewed: the app and its team shown as they were, never the welcome (the user's call, Dec 23: "why doesnt
   * it say the team in topleft anymore", after an hour without the server). Signed out only by the user, or by the server's no.
   */
  const user = async (): Promise<{ id: string; email?: string } | null> => {
    const { data, error } = await auth.getSession();
    if (data.session || !isAuthRetryableFetchError(error)) return data.session?.user ?? null;
    return keptUser(await storage.getItem(storageKey));
  };
  const exchange = async (code: string) => ok(await auth.exchangeCodeForSession(code));
  // Once Supabase is done with it: it says so partway, and what follows asks it who's signed in.
  auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") setImmediate(signedOut);
  });
  return {
    // As it's kept here, never waiting for its token (an hour's) to be renewed: the window opens at once, slow network or none.
    current: async (): Promise<Account | null> => {
      const u = keptUser(await storage.getItem(storageKey));
      return u ? { id: u.id, email: u.email ?? null } : null;
    },
    // Its email not confirmed yet: the code to confirm it, sent again.
    signIn: async (email: string, password: string): Promise<"signed in" | "unconfirmed"> => {
      const { error } = await auth.signInWithPassword({ email, password });
      if (!error) return "signed in";
      if (error.code !== "email_not_confirmed") throw said(error.code, error.message);
      ok(await auth.resend({ type: "signup", email }));
      return "unconfirmed";
    },
    signUp: async (email: string, password: string) => {
      // An email with an account already gets an account that isn't one, and no email (Supabase doesn't say which).
      if (ok(await auth.signUp({ email, password })).user?.identities?.length === 0) throw said("user_already_exists");
    },
    verify: async (email: string, code: string, kind: CodeKind): Promise<void> => void ok(await auth.verifyOtp({ email, token: code, type: kind === "signup" ? "email" : "recovery" })),
    resend: async (email: string): Promise<void> => void ok(await auth.resend({ type: "signup", email })),
    forgot: async (email: string): Promise<void> => void ok(await auth.resetPasswordForEmail(email)),
    newPassword: async (password: string): Promise<void> => void ok(await auth.updateUser({ password })),
    google: () => inBrowser(async (redirectTo) => ok(await auth.signInWithOAuth({ provider: "google", options: { redirectTo, skipBrowserRedirect: true } })), exchange, "Signed in.", "Google didn’t sign you in."),
    /**
     * Links a GitHub account to the account (its GitHub identity: verified, as the GitHub CLI's login isn't): GitHub's account
     * picker first, `hint` (the GitHub CLI's) suggested on it.
     */
    gitHub: (hint: string | null) =>
      inBrowser(async (redirectTo) => ok(await auth.linkIdentity({ provider: "github", options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account", ...(hint ? { login: hint } : {}) } } })), exchange, "GitHub connected.", "GitHub didn’t connect."),
    /** Its GitHub identities unlinked: all, or (`keepNewest`) all but the one linked last, so there's one at a time. */
    unlinkGitHub: async (keepNewest: boolean) => {
      const linked = (ok(await auth.getUserIdentities())?.identities ?? []).filter((i) => i.provider === "github");
      linked.sort((a, b) => Date.parse(b.created_at ?? "") - Date.parse(a.created_at ?? ""));
      for (const identity of keepNewest ? linked.slice(1) : linked) ok(await auth.unlinkIdentity(identity));
    },
    signOut: async () => {
      const { error } = await auth.signOut();
      if (error) throw said(error.code, error.message);
    },
    analytics: async (enabled: boolean) => {
      const u = await user();
      if (u) ok(await client.from("profiles").update({ analytics_enabled: enabled }).eq("id", u.id));
    },
    teammateMessages: async (column: MessageColumn, value?: TeammateMessages) => {
      const u = await user();
      if (!u) throw new Error("Sign in to change message permissions.");
      return profileMessages(client, u.id, column, value);
    },
    /** Its login copied to the profile, where PR reviewers find whose pull requests are whose. */
    linkGitHub: async () => ((await user()) ? ok(await client.rpc("link_github")) : null),
    deviceSeen: async () => {
      if (await user()) ok(await client.rpc("device_seen", device()));
    },
    client,
  };
}

/**
 * For the checks (--mock-ai): no network, the account kept in fake-account.json for them to read. Signed in to start with on
 * data used before (theirs is seeded), GitHub linked (void-tester). Any password but "wrong" signs in; the emailed code is
 * 123456; Google signs in at once, or with VOID_FAKE_GOOGLE=wait never comes back (but for Cancel), or with =fail fails.
 * GitHub links at once the account suggested (the GitHub CLI's) or another the checks `pick`; with VOID_FAKE_GITHUB=wait,
 * once they `approve` it (or Cancel); =fail fails; one `taken` is another Void account's.
 */
function standIn(dir: string, setUpBefore: boolean): Backend {
  interface Fake {
    user: Account | null;
    profile: { analytics_enabled?: boolean } & MessagePreferences;
    devices: Device[];
    pending?: { email: string; kind: CodeKind };
    known?: string[];
    github?: string;
    pick?: string;
    approve?: boolean;
    taken?: string;
  }
  const fake = jsonFile<Fake>(() => path.join(dir, "fake-account.json"), () => ({ user: setUpBefore ? { id: randomUUID(), email: "someone@example.com" } : null, profile: {}, devices: [], ...(setUpBefore ? { github: "void-tester" } : {}) }));
  const edit = async (change: (f: Fake) => Fake): Promise<void> => {
    await fake.change(change);
  };
  const signedIn = (email: string) => ({ pending: _done, ...f }: Fake): Fake => ({ ...f, user: { id: f.user?.email === email ? f.user.id : randomUUID(), email }, known: [...new Set([...(f.known ?? []), email])] });
  const pending = (kind: CodeKind) => (email: string) => edit((f) => ({ ...f, pending: { email, kind } }));
  /** GitHub's page, waiting: true once the checks approve it, false once it's cancelled. */
  const approved = async () => {
    const cancel = cancelled();
    while (!(await fake.read()).approve) if ((await Promise.race([cancel, new Promise((wait) => setTimeout(wait, 100))])) === "cancelled") return false;
    stopBrowser = () => {};
    return true;
  };
  return {
    current: async () => (await fake.read()).user,
    signIn: async (email, password) => {
      if (password === "wrong") throw said("invalid_credentials");
      if ((await fake.read()).pending?.email === email) return "unconfirmed";
      await edit(signedIn(email));
      return "signed in";
    },
    signUp: async (email) => {
      if ((await fake.read()).known?.includes(email)) throw said("user_already_exists");
      await pending("signup")(email);
    },
    verify: async (email, code, kind) => {
      const waiting = (await fake.read()).pending;
      if (code !== "123456" || waiting?.email !== email || waiting.kind !== kind) throw said("otp_expired");
      await edit(signedIn(email));
    },
    resend: async () => {},
    forgot: pending("recovery"),
    newPassword: async () => {},
    google: async () => {
      if (process.env.VOID_FAKE_GOOGLE === "fail") throw new Error("Google didn’t sign you in.");
      if (process.env.VOID_FAKE_GOOGLE === "wait") {
        await cancelled();
        return false;
      }
      await edit(signedIn("google-user@example.com"));
      return true;
    },
    gitHub: async (hint) => {
      if (process.env.VOID_FAKE_GITHUB === "fail") throw new Error("GitHub didn’t connect.");
      if (process.env.VOID_FAKE_GITHUB === "wait" && !(await approved())) return false;
      const { pick, taken } = await fake.read();
      const login = pick ?? hint ?? "void-tester";
      if (login === taken) throw said("identity_already_exists", "Identity is already linked to another user");
      await edit(({ pick: _picked, approve: _approved, ...f }) => ({ ...f, github: login }));
      return true;
    },
    unlinkGitHub: (keepNewest) => (keepNewest ? Promise.resolve() : edit(({ github: _gone, ...f }) => f)),
    signOut: () => edit((f) => ({ ...f, user: null })),
    analytics: (enabled) => edit((f) => ({ ...f, profile: { ...f.profile, analytics_enabled: enabled } })),
    teammateMessages: async (column, value) => {
      if (value) await edit((f) => ({ ...f, profile: { ...f.profile, [column]: value } }));
      return (await fake.read()).profile[column] ?? (column === "outgoing_agent_messages" ? "immediate" : "ask");
    },
    linkGitHub: async () => (await fake.read()).github ?? null,
    deviceSeen: () => edit((f) => ({ ...f, devices: [...f.devices.filter((d) => d.install !== installId()), device()] })),
    client: null,
  };
}

/** Offline, the one kept from last time. */
export const currentAccount = (): Promise<Account | null> => backend.current().catch(() => null);

export const cloudClient = (): Cloud | null => backend.client;
export const registerDevice = (): Promise<void> => backend.deviceSeen();
export function teammateMessages(direction: MessageDirection = "incoming", value?: TeammateMessages): Promise<TeammateMessages> {
  if (!["incoming", "outgoing"].includes(direction)) throw new Error("Unknown message direction.");
  return backend.teammateMessages(direction === "outgoing" ? "outgoing_agent_messages" : "teammate_messages", value);
}

export const onAccountChange = (listener: (account: string | null) => void): void => void (accountChanged = listener);

/**
 * The app's usage data goes to the account's person in PostHog. Kept on the account, not waited for (offline, next time):
 * this computer, whether it shares analytics, its GitHub account.
 */
async function signedIn(): Promise<void> {
  const account = await currentAccount();
  identify(account);
  if (!account) return;
  accountChanged(account.id);
  void Promise.all([backend.deviceSeen(), backend.analytics(!privacyMode()), backend.linkGitHub()]).catch((err: unknown) =>
    console.error("couldn't update the account:", err instanceof Error ? err.message : err),
  );
}

/**
 * By Sign out, or by the server, its token refused as it's renewed (signed out everywhere from another computer, say): the
 * page is told, to show getting started.
 */
function signedOut(): void {
  identify(null);
  accountChanged(null);
  emit("account:signed-out");
}

const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const email = (value: string): string => {
  if (!isEmail(value.trim())) throw new Error("That isn’t an email address.");
  return value.trim();
};
const password = (value: string): string => {
  if (!value) throw new Error("Type a password.");
  return value;
};

/** Given on the Welcome screen before there were accounts. */
async function emailGiven(dir: string): Promise<string | null> {
  const saved = await readJson<{ email?: unknown }>(path.join(dir, "setup.json")).catch(() => null);
  return typeof saved?.email === "string" && isEmail(saved.email) ? saved.email : null;
}

/** No email given on the Welcome screen, and the app not used before it asked for one (no projects but No project, which it makes itself; no chats). */
export async function firstRun(dir: string): Promise<boolean> {
  if ((await emailGiven(dir)) !== null) return false;
  const projects = await readJson<unknown>(path.join(dir, "projects.json")).catch(() => []);
  if (Array.isArray(projects) && projects.some((p: { id?: unknown }) => p.id !== NO_PROJECT)) return false;
  return !(await readdir(path.join(dir, "threads")).catch((): string[] => [])).some((name) => name.endsWith(".json"));
}

/** Call it once analytics is registered, before the window opens. */
export async function registerAccount(dir: string): Promise<void> {
  const checks = process.argv.includes("--mock-ai");
  const standingIn = checks && !process.env.VOID_SUPABASE_URL;
  seeded = standingIn && !(await firstRun(dir));
  backend = standingIn ? standIn(dir, seeded) : supabase(dir, checks ? fakeEncryptor : safeStorageEncryptor);
  onPrivacyChange((on) => void backend.analytics(!on).catch(() => {}));
  // Not waited for long (the Keychain asking first, say).
  await Promise.race([signedIn(), new Promise((wait) => setTimeout(wait, 1500))]);
}

/** The GitHub account linked to the Void account (its GitHub identity), which PR reviewers go by: one at a time. */
const gitHubLink = {
  gitHubLinked: () => backend.linkGitHub(),
  connectGitHub: async () => {
    if (!(await currentAccount())) throw new Error("Sign in to Void first.");
    if (!(await backend.gitHub((await gitHubHandlers.gitHubAccount()).login).catch(linkedHere))) return null;
    // One GitHub account at a time: the one this replaced, if it did, goes (still linked, it's harmless: the newest counts).
    await backend.unlinkGitHub(true).catch((err: unknown) => console.error("couldn't unlink the GitHub account before:", err instanceof Error ? err.message : err));
    const login = await backend.linkGitHub();
    if (!login) throw new Error("GitHub didn’t connect.");
    return login;
  },
  cancelGitHub: () => stopBrowser(),
  reopenSignIn: async () => {
    if (browserPage) await shell.openExternal(browserPage);
  },
  // The account's GitHub unlinked (its profile cleared: PR reviewers stop going by it), and the GitHub CLI signed out if Void signed it in.
  disconnectGitHub: async () => {
    await backend.unlinkGitHub(false);
    await backend.linkGitHub();
    await signOutOurCli();
  },
} satisfies Partial<Handlers>;

/** Getting started, shown instead of the app, in the dark theme: call it after the saved theme's applied, before the window opens. */
export async function registerSetup(dir: string) {
  const suggestedEmail = await emailGiven(dir);
  // Each done once on this computer; it is where its old last step, usage data, was answered.
  const progress = path.join(dir, "getting-started.json");
  const kept = await readJson<{ connections?: unknown; imports?: unknown; done?: unknown }>(progress).catch(() => null);
  let connectionsDone = kept?.connections === true;
  let done = kept?.done === true || usageAsked();
  let importsDone = kept?.imports === true;
  const save = () => writeJson(progress, { connections: connectionsDone, imports: importsDone, done });
  let dark = false;
  const state = async (): Promise<SetupState> => {
    const account = await currentAccount();
    const needed = !account || !(done || seeded);
    // Dark while it shows; the theme chosen (brought over meanwhile, say) once it's gone.
    if (needed !== dark) holdDark(needed);
    dark = needed;
    return { email: account?.email ?? null, connectionsDone, importsDone, needed, suggestedEmail };
  };
  const signedInState = async () => {
    await signedIn();
    return state();
  };
  await state();

  return {
    setup: state,
    signIn: async (address, typed) => {
      const result = await backend.signIn(email(address), password(typed));
      return { confirm: result === "unconfirmed", state: result === "signed in" ? await signedInState() : await state() };
    },
    signUp: (address, typed) => backend.signUp(email(address), password(typed)),
    verifyCode: async (address, code, kind) => {
      const digits = code.replace(/\s+/g, "");
      if (!/^\d{6,10}$/.test(digits)) throw new Error("That isn’t the code.");
      await backend.verify(email(address), digits, kind);
      return signedInState();
    },
    resendCode: (address, kind) => (kind === "signup" ? backend.resend(email(address)) : backend.forgot(email(address))),
    forgotPassword: (address) => backend.forgot(email(address)),
    newPassword: async (typed) => {
      await backend.newPassword(password(typed));
      return state();
    },
    signInWithGoogle: async () => ((await backend.google()) ? signedInState() : null),
    cancelGoogle: () => stopBrowser(),
    ...gitHubLink,
    signOut: async () => {
      await backend.signOut();
      identify(null);
      accountChanged(null);
      return state();
    },
    finishConnections: async () => {
      connectionsDone = true;
      await save();
      return state();
    },
    // Your work (welcome/ImportStep.tsx), brought over or skipped: not asked again.
    finishImports: async () => {
      importsDone = true;
      await save();
      return state();
    },
    finishSetup: async () => {
      if (!done) {
        done = true;
        await save();
        track("welcome_completed");
      }
      return state();
    },
  } satisfies Partial<Handlers>;
}
