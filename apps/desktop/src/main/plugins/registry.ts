import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import type { PluginIcons, PluginInfo, PluginInput, RegistryPage, RegistryServer } from "../../shared/types";

/** GitHub's mirror of the official MCP Registry: sorted by its repositories' stars. */
const REGISTRY = (process.env.VOID_MCP_REGISTRY || "https://api.mcp.github.com").replace(/\/$/, "");
const OFFICIAL = "io.modelcontextprotocol.registry/official";
/** A {variable} in a value: its name. */
const VARIABLE = /\{([^{}]+)\}/g;

const Text = z.string().optional();
const Flag = z.boolean().optional();
const InputSchema = z.object({
  name: Text, description: Text, isRequired: Flag, isSecret: Flag, value: Text, default: Text, type: Text, valueHint: Text,
  get variables() {
    return z.record(z.string(), InputSchema).optional();
  },
});
type Input = z.infer<typeof InputSchema>;
const Inputs = z.array(InputSchema).optional();
const PackageSchema = z.object({
  registryType: z.string(),
  identifier: z.string(),
  version: Text,
  transport: z.object({ type: Text }).optional(),
  environmentVariables: Inputs,
  packageArguments: Inputs,
  runtimeArguments: Inputs,
});
const RemoteSchema = z.object({ type: z.string(), url: Text, headers: Inputs, variables: z.record(z.string(), InputSchema).optional() });
/** server.json, as far as the app reads it; `logo`: a curated one's bundled logo's slug (renderer/plugins/logos.ts). */
const ServerJsonSchema = z.object({
  name: z.string().min(1),
  title: Text,
  description: Text,
  logo: Text,
  icons: z.array(z.object({ src: Text, theme: Text })).optional(),
  remotes: z.array(RemoteSchema).optional(),
  packages: z.array(PackageSchema).optional(),
});
type ServerJson = z.infer<typeof ServerJsonSchema>;
const ListingSchema = z.object({
  servers: z.array(z.object({ server: z.unknown(), _meta: z.object({ [OFFICIAL]: z.object({ status: Text }).optional() }).optional() })).default([]),
  metadata: z.object({ nextCursor: z.string().nullish() }).optional(),
});

export const BuiltSchema = z.object({
  transport: z.discriminatedUnion("kind", [
    z.object({ kind: z.enum(["http", "sse"]), url: z.string() }),
    z.object({ kind: z.literal("stdio"), command: z.string(), args: z.array(z.string()), cwd: z.string().exactOptional() }),
  ]),
  headers: z.record(z.string(), z.string()),
  env: z.record(z.string(), z.string()),
});
export type Built = z.infer<typeof BuiltSchema>;

interface AddPlan {
  kind: "remote" | "package";
  inputs: PluginInput[];
  where: string;
  build: (values: Record<string, string>) => Built;
}

/**
 * Each maker's own server, picked by hand: one on the web whose sign-in the app can do (auth.ts), that takes a key, or needs
 * none; or one that runs on the user's computer ("npm:", its package, run with npx, and its arguments). Its bundled logo's
 * slug (Simple Icons', or its own, like Exa's), or its icon's address; the headers it takes.
 */
const CURATED = (
  [
    ["app.linear/linear", "Linear", "Issues, projects and cycles", "https://mcp.linear.app/mcp", "linear"],
    ["com.notion/mcp", "Notion", "Pages, databases and comments", "https://mcp.notion.com/mcp", "notion"],
    ["io.github.getsentry/sentry-mcp", "Sentry", "Errors, traces and releases", "https://mcp.sentry.dev/mcp", "sentry"],
    ["com.supabase/mcp", "Supabase", "Databases, auth, storage and edge functions", "https://mcp.supabase.com/mcp", "supabase"],
    // Asked to, it answers that the user should sign in (AWS's sign-in, in the browser); else it lets anyone start.
    ["io.github.aws/aws-mcp", "AWS", "AWS services and docs", "https://aws-mcp.us-east-1.api.aws/mcp?oauth=initialize", { src: "https://a0.awsstatic.com/libra-css/images/site/touch-icon-ipad-144-smile.png" }],
    ["com.vercel/vercel-mcp", "Vercel", "Projects, deployments and their logs", "https://mcp.vercel.com", "vercel"],
    ["com.stripe/mcp", "Stripe", "Payments, customers and subscriptions", "https://mcp.stripe.com", "stripe"],
    ["com.atlassian/atlassian-mcp-server", "Atlassian", "Jira and Confluence", "https://mcp.atlassian.com/v2/mcp", "atlassian"],
    ["com.posthog/mcp", "PostHog", "Analytics, feature flags and experiments", "https://mcp.posthog.com/mcp", "posthog"],
    ["com.cloudflare.mcp/mcp", "Cloudflare", "Workers, KV, R2 and D1", "https://bindings.mcp.cloudflare.com/mcp", "cloudflare"],
    ["com.neon/mcp", "Neon", "Postgres projects and branches", "https://mcp.neon.tech/mcp", "neon"],
    ["io.github.upstash/context7", "Context7", "Up-to-date library docs", "https://mcp.context7.com/mcp", { src: "https://raw.githubusercontent.com/upstash/context7/master/public/icon.png" }],
    // The user's own Chrome (144 and later), once they've turned on remote debugging at chrome://inspect/#remote-debugging:
    // Chrome asks them before it lets it in. Google's usage statistics, off.
    ["io.github.ChromeDevTools/chrome-devtools-mcp", "Chrome DevTools", "Pages, console, network and performance in your Chrome", "npm:chrome-devtools-mcp --autoConnect --no-usage-statistics", "googlechrome"],
    // The user's own Chrome, through the Playwright Extension they add to it.
    ["microsoft/playwright-mcp", "Playwright", "Your Chrome, through the Playwright extension", "npm:@playwright/mcp --extension", { src: "https://playwright.dev/img/playwright-logo.svg" }],
    ["com.datadoghq/mcp", "Datadog", "Logs, metrics, traces and monitors", "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp", "datadog"],
    ["co.huggingface/hf-mcp-server", "Hugging Face", "Models, datasets and Spaces", "https://huggingface.co/mcp?login", "huggingface"],
    ["com.gitlab/mcp", "GitLab", "Projects, issues and merge requests", "https://gitlab.com/api/v4/mcp", "gitlab"],
    ["io.prisma/mcp", "Prisma", "Prisma Postgres databases", "https://mcp.prisma.io/mcp", "prisma"],
    ["io.github.planetscale/mcp-server", "PlanetScale", "Databases, branches and queries", "https://mcp.pscale.dev/mcp/planetscale", "planetscale"],
    ["com.clerk/mcp", "Clerk", "Users, organizations and sign-in", "https://mcp.clerk.com/mcp", "clerk"],
    ["com.resend/mcp", "Resend", "Emails, contacts and domains", "https://mcp.resend.com/mcp", "resend"],
    ["io.github.Atomic-Mail/mcp", "Atomic Mail", "Search email in your inbox, read threads and reply", "https://mcp.atomicmail.ai/mcp", "atomicmail"],
    ["io.github.upstash/upstash-mcp-server", "Upstash", "Redis, QStash and Vector", "https://mcp.upstash.com/mcp", "upstash"],
    ["com.postman/postman-mcp-server", "Postman", "APIs, collections and tests", "https://mcp.postman.com/mcp", "postman"],
    ["com.railway/mcp", "Railway", "Projects, services and deployments", "https://mcp.railway.com/", "railway"],
    ["com.netlify/mcp", "Netlify", "Sites, deploys and forms", "https://netlify-mcp.netlify.app/mcp", "netlify"],
    ["com.digitalocean/mcp", "DigitalOcean", "Droplets, apps and databases", "https://mcp.digitalocean.com/mcp", "digitalocean"],
    ["io.github.grafana/mcp-grafana", "Grafana", "Dashboards, alerts and queries", "https://mcp.grafana.com/mcp", "grafana", [
      { name: "X-Grafana-URL", value: "{Grafana address}", description: "Your Grafana Cloud stack’s, as https://you.grafana.net", isRequired: true },
    ]],
    ["io.github.PagerDuty/pagerduty-mcp", "PagerDuty", "Incidents, on-call and services", "https://mcp.pagerduty.com/mcp", "pagerduty"],
    ["com.circleci/mcp", "CircleCI", "Pipelines, jobs and test results", "https://mcp.circleci.com/v1/mcp", "circleci"],
    ["io.github.buildkite/buildkite-mcp-server", "Buildkite", "Pipelines, builds and test runs", "https://mcp.buildkite.com/mcp", "buildkite"],
    ["com.airtable/mcp", "Airtable", "Bases, tables and records", "https://mcp.airtable.com/mcp", "airtable"],
    ["com.zapier/mcp", "Zapier", "Actions in thousands of apps", "https://mcp.zapier.com/api/v1/connect", "zapier"],
    ["ai.exa/exa", "Exa", "Web search and page contents", "https://mcp.exa.ai/mcp", "exa"],
  ] satisfies [name: string, title: string, description: string, where: string, look: string | { src: string }, headers?: Input[]][]
).map(([name, title, description, where, look, headers]): ServerJson => {
  const [, identifier, args = ""] = /^npm:(\S+)(.*)$/.exec(where) ?? [];
  const packageArguments = args.split(" ").filter(Boolean).map((arg) => ({ type: "named", name: arg }));
  const runs =
    identifier === undefined
      ? { remotes: [{ type: "streamable-http", url: where, ...(headers && { headers }) }] }
      : { packages: [{ registryType: "npm", identifier, transport: { type: "stdio" }, packageArguments }] };
  return { name, title, description, ...runs, ...(typeof look === "string" ? { logo: look } : { icons: [look] }) };
});

/** The curated list: the checks give their own (VOID_CURATED_PLUGINS). */
let loaded: ServerJson[] | undefined;
function curated(): ServerJson[] {
  const file = process.env.VOID_CURATED_PLUGINS;
  loaded ??= file ? z.array(ServerJsonSchema).parse(JSON.parse(fs.readFileSync(file, "utf8"))) : CURATED;
  return loaded;
}
const curatedNamed = (name: string) => curated().find((server) => server.name === name);

/** What the page shows is what's added. */
const listed = new Map<string, ServerJson>();

async function get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(`${REGISTRY}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new Error("Couldn’t reach the plugin registry.");
  });
  if (!response.ok) throw new Error(`The plugin registry answered ${response.status}.`);
  return schema.parse(await response.json());
}

/** The curated plugins that match, then (searched) the registry's that can be added, but the deleted, the curated, and any twice. */
export async function registryPage(search: string, cursor: string | null): Promise<RegistryPage> {
  const words = search.trim().toLowerCase();
  const matches = (server: ServerJson) => [server.name, server.title ?? "", server.description ?? ""].some((text) => text.toLowerCase().includes(words));
  const picked = cursor === null ? curated().filter(matches) : [];
  if (!words) return { servers: picked.flatMap(shown), next: null };
  const { found, next } = await searched(search, cursor);
  // Cache a page search here, not in searched: looking up a proposal must not change what another Add button will install.
  for (const server of found) listed.set(server.name, server);
  return { servers: [...picked, ...found].flatMap(shown), next };
}

async function searched(search: string, cursor: string | null, exact = false) {
  const page = await get(`/v0.1/servers?${new URLSearchParams({ limit: "30", search: search.trim(), ...(cursor && { cursor }) })}`, ListingSchema);
  const urls = new Set(curated().flatMap((s) => (s.remotes ?? []).map((r) => r.url)));
  const addable = (server: ServerJson | undefined, status?: string): server is ServerJson =>
    !!server && status !== "deleted" && !curatedNamed(server.name) && !server.remotes?.some((r) => urls.has(r.url)) && planFor(server) !== null;
  const found: ServerJson[] = [];
  for (const { server, _meta } of page.servers) {
    const parsed = ServerJsonSchema.safeParse(server).data;
    const status = _meta?.[OFFICIAL]?.status;
    if (exact && (parsed?.name !== search || (status && status !== "active"))) continue;
    if (!addable(parsed, status) || found.some((s) => s.name === parsed.name)) continue;
    found.push(parsed);
  }
  return { found, next: page.metadata?.nextCursor || null };
}

/** An agent can name a curated plugin, or supply a registry id. Never search for its free text, URLs or commands. */
const REGISTRY_ID = /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+\/[a-zA-Z0-9_][a-zA-Z0-9._-]*$/;
const proposals = new Map<string, ServerJson>();

export async function pluginProposal(name: string) {
  const picked = curatedNamed(name) ?? curated().find((s) => s.title?.trim().toLowerCase() === name.toLowerCase());
  if (!picked && !REGISTRY_ID.test(name)) return;
  const server = picked ?? (await searched(name, null, true)).found[0];
  if (!server) return;
  const item = shown(server)[0];
  if (!item) return;
  // A new search can replace the cached listing while the user reads the card or confirms a package's command.
  const listing = randomUUID();
  proposals.set(listing, server);
  return { server: { ...item, listing }, release: () => proposals.delete(listing) };
}

/** Add from a chat uses only the listing that pending card showed. */
export function proposedListing(name: string, listing: string): ServerJson {
  const server = proposals.get(listing);
  if (server?.name !== name) throw new Error("This plugin proposal is no longer available.");
  if (!curatedNamed(name)) listed.set(name, server);
  return server;
}

function shown(server: ServerJson): RegistryServer[] {
  const plan = planFor(server);
  if (!plan) return [];
  const about = { ...aboutOf(server), inputs: plan.inputs };
  return [plan.kind === "package" ? { ...about, add: "package", command: plan.where } : { ...about, add: "remote" }];
}

/** A curated one, unless what was added of it is another `kind` (added from the registry before it was curated); else the registry's. */
export async function serverNamed(name: string, kind?: AddPlan["kind"]): Promise<ServerJson> {
  const picked = curatedNamed(name);
  if (picked && (!kind || planFor(picked)?.kind === kind)) return picked;
  const known = listed.get(name);
  if (known) return known;
  const latest = await get(`/v0.1/servers/${encodeURIComponent(name)}/versions/latest`, z.object({ server: z.unknown() }));
  const server = ServerJsonSchema.safeParse(latest.server).data;
  if (!server) throw new Error(`The registry has no server named ${name}.`);
  return server;
}

/** As a plugin shows it: its title (else its name's last part), its description, and its icon (lookOf). */
export function aboutOf(server: ServerJson): Pick<PluginInfo, "name" | "title" | "description"> & PluginIcons {
  return { name: server.name, title: server.title?.trim() || server.name.split("/").pop() || server.name, description: server.description?.trim() ?? "", ...lookOf(server) };
}

/**
 * A curated one's bundled logo ("logo:" and its slug, its own for dark in it), else an http(s) icon: one for any theme (else
 * light's) first, and its icon for dark, where it gives one of its own.
 */
function lookOf(server: ServerJson): PluginIcons {
  if (server.logo) return { icon: `logo:${server.logo}` };
  const icons = (server.icons ?? []).filter((icon) => /^https?:\/\//.test(icon.src ?? ""));
  const icon = icons.find((i) => !i.theme) ?? icons.find((i) => i.theme === "light") ?? icons.at(0);
  const dark = icons.find((i) => i.theme === "dark" && i !== icon)?.src;
  return { icon: icon?.src ?? null, ...(dark !== undefined && { iconDark: dark }) };
}

/** A curated one's look as the list has it now, though it was added before that changed (Exa's logo, now bundled). */
export function curatedLook(name: string): PluginIcons | undefined {
  const server = curatedNamed(name);
  return server && lookOf(server);
}

type Command = (id: string, version: string | null, runtime: string[], env: string[]) => string[];
const COMMANDS = new Map<string, Command>([
  ["npm", (id, version, runtime) => ["npx", "-y", ...runtime, version ? `${id}@${version}` : id]],
  ["pypi", (id, version, runtime) => ["uvx", ...runtime, version && !runtime.includes("--from") ? `${id}==${version}` : id]],
  // An image named with its tag or digest already is run as it's named.
  ["oci", (id, version, runtime, env) => ["docker", "run", "-i", "--rm", ...env.flatMap((name) => ["-e", name]), ...runtime, /[:@][^/]*$/.test(id) || !version ? id : `${id}:${version}`]],
]);

/** On the web (streamable HTTP first, then SSE), else its first package that runs here. */
export function planFor(server: ServerJson): AddPlan | null {
  const remote = server.remotes?.find((r) => r.type === "streamable-http") ?? server.remotes?.find((r) => r.type === "sse");
  if (remote?.url) return remotePlan(remote.url, remote.type === "sse" ? "sse" : "http", remote);
  for (const pkg of server.packages ?? []) {
    const command = COMMANDS.get(pkg.registryType);
    if (command && pkg.identifier && (pkg.transport?.type || "stdio") === "stdio") return packagePlan(pkg, command);
  }
  return null;
}

/** What a server's values ask for, each input once with its default; and those values filled in with what's typed. */
class Form {
  readonly inputs: PluginInput[] = [];
  private readonly defaults = new Map<string, string>();

  ask(id: string, name: string, of: Input, required: boolean): void {
    if (this.inputs.some((i) => i.id === id)) return;
    this.inputs.push({ id, name, description: of.description ?? "", secret: of.isSecret ?? false, required });
    if (of.default !== undefined) this.defaults.set(id, of.default);
  }

  /** Each {variable} in `value`, as `of` (or its own entry in `of.variables`) describes it. */
  variables(value: string, of: Input): void {
    for (const [, name = ""] of value.matchAll(VARIABLE)) {
      const v = of.variables?.[name] ?? {};
      this.ask(`var:${name}`, name, { description: v.description ?? of.description, isSecret: v.isSecret ?? of.isSecret, default: v.default }, v.isRequired ?? of.isRequired ?? true);
    }
  }

  /** Headers or env: one with a value has its {variables} asked for; one without is asked for itself ("<prefix>:<name>"). */
  named(list: Input[] | undefined, prefix: "header" | "env"): [string, string][] {
    return (list ?? []).flatMap((item): [string, string][] => {
      if (!item.name) return [];
      if (item.value) {
        this.variables(item.value, item);
        return [[item.name, item.value]];
      }
      this.ask(`${prefix}:${item.name}`, item.name, item, item.isRequired ?? false);
      return [];
    });
  }

  /** The values typed (else defaults), all that's required there: `fill` fills a template (null if a variable's empty); `entries` a header's or env's, empty ones left out. */
  filled(values: Record<string, string>) {
    const value = (id: string) => values[id]?.trim() || this.defaults.get(id) || "";
    const missing = this.inputs.find((input) => input.required && !value(input.id));
    if (missing) throw new Error(`${missing.name} is needed.`);
    const given = (template: string) => [...template.matchAll(VARIABLE)].every(([, name = ""]) => value(`var:${name}`));
    const fill = (template: string) => (given(template) ? template.replace(VARIABLE, (_, name: string) => value(`var:${name}`)) : null);
    const entries = (fixed: [string, string][], prefix: string) => {
      const asked = this.inputs.filter((i) => i.id.startsWith(`${prefix}:`)).map((i): [string, string] => [i.name, value(i.id)]);
      return Object.fromEntries([...fixed.map(([name, template]): [string, string] => [name, fill(template) ?? ""]), ...asked].filter(([, v]) => v));
    };
    return { fill, entries };
  }
}

function remotePlan(url: string, kind: "http" | "sse", remote: Pick<z.infer<typeof RemoteSchema>, "headers" | "variables">): AddPlan {
  const form = new Form();
  form.variables(url, { isRequired: true, variables: remote.variables });
  const headers = form.named(remote.headers, "header");
  const build = (values: Record<string, string>): Built => {
    const { fill, entries } = form.filled(values);
    const address = fill(url);
    if (!address || !/^https?:\/\//.test(address)) throw new Error("That address isn’t a web address.");
    return { transport: { kind, url: address }, headers: entries(headers, "header"), env: {} };
  };
  return { kind: "remote", inputs: form.inputs, where: url, build };
}

function packagePlan(pkg: z.infer<typeof PackageSchema>, command: Command): AddPlan {
  const form = new Form();
  const env = form.named(pkg.environmentVariables, "env");
  // A named one's name, then its value (if it has one); a positional one's value. One whose value isn't written, and has no
  // default, is asked for if it's required, else left out.
  const argument = (arg: Input, i: number): string[] => {
    const value = arg.value ?? arg.default;
    if (value !== undefined) form.variables(value, arg);
    if (arg.type === "named") return arg.name ? [arg.name, ...(value === undefined ? [] : [value])] : [];
    if (value !== undefined) return [value];
    if (!arg.isRequired) return [];
    const name = arg.valueHint || arg.name || `argument ${i + 1}`;
    form.ask(`var:${name}`, name, arg, true);
    return [`{${name}}`];
  };
  const runtime = (pkg.runtimeArguments ?? []).flatMap(argument);
  const after = (pkg.packageArguments ?? []).flatMap(argument);
  const envNames = [...env.map(([name]) => name), ...form.inputs.filter((i) => i.id.startsWith("env:")).map((i) => i.name)];
  const argv = [...command(pkg.identifier, pkg.version && pkg.version !== "latest" ? pkg.version : null, runtime, envNames), ...after];
  const build = (values: Record<string, string>): Built => {
    const { fill, entries } = form.filled(values);
    const filled = argv.flatMap((arg) => fill(arg) ?? []);
    if (filled.length < argv.length) throw new Error("A value the command needs isn’t given.");
    const [run = "", ...args] = filled;
    return { transport: { kind: "stdio", command: run, args }, headers: {}, env: entries(env, "env") };
  };
  return { kind: "package", inputs: form.inputs, where: commandLine(argv), build };
}

/** As a shell would take it. */
export function commandLine(argv: string[]): string {
  return argv.map((arg) => (/^[\w@%+=:,./{}-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`)).join(" ");
}

/** As data: URLs, for the page loads no images from the web; null for one unreadable, or not a small image it shows. */
const icons = new Map<string, Promise<string | null>>();
export function iconData(url: string): Promise<string | null> {
  if (!/^https?:\/\//.test(url)) return Promise.resolve(null);
  const icon =
    icons.get(url) ??
    fetch(url, { signal: AbortSignal.timeout(10_000) })
      .then(async (response) => {
        const type = /^\s*(image\/(?:png|svg\+xml|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon))\s*(?:;|$)/.exec(response.headers.get("content-type") ?? "")?.[1];
        const bytes = response.ok && type ? Buffer.from(await response.arrayBuffer()) : null;
        return type && bytes && bytes.length <= 512 * 1024 ? `data:${type};base64,${bytes.toString("base64")}` : null;
      })
      .catch(() => null);
  icons.set(url, icon);
  return icon;
}
