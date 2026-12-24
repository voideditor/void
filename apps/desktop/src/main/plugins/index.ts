import { app } from "electron";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { tool } from "../agent/context";
import { emit, type Handlers } from "../ipc";
import { PluginHub, type Approver } from "./hub";
import { findServers } from "./imports";
import { modelOutput } from "./listing";
import { aboutOf, iconData, planFor, proposedListing, registryPage, serverNamed } from "./registry";
import type { PluginStore, SavedPlugin } from "./store";

// Checks (--mock-ai): secrets skip the keychain (whose first use can prompt), and other apps' servers are only those in the home
// they give (VOID_PLUGIN_HOME), Codex's there too whatever CODEX_HOME says.
const mock = process.argv.includes("--mock-ai");

let hub: PluginHub | undefined;

export const pluginState = async (name: string) => hub?.stateOf(name);

/** A stable entry point even for CLI sessions that cannot register new tools while a reply is running. */
export async function pluginTools(approve: Approver, signal: AbortSignal) {
  const plugins = hub;
  const direct = await plugins?.forReply(approve, signal);
  const lookup = tool({
    description:
      "Use one of the user's plugins. Call it with just the plugin's name to see its tools and what each one takes, then call it again with the tool and its input. If a plugin has too many tools to show in full, you get a line about each, and you can call it with a tool's name and no input to see what that one takes.\n\n" +
      "It works as soon as a plugin is connected, even partway through your reply. Void asks the user for permission when a tool needs it.",
    inputSchema: z.object({
      name: z.string().trim().min(1).describe("The plugin's name, as it's listed in your instructions."),
      tool: z.string().min(1).optional().describe("The tool's exact name, from what the plugin listed."),
      input: z.record(z.string(), z.unknown()).optional().describe("What to give the tool, in the form it asks for ({} if it takes nothing). Without this, the tool isn't run, and you see what it takes."),
    }),
    execute: (request, options) => {
      if (!plugins) throw new Error("Plugins are unavailable.");
      return plugins.use(request, options, approve, signal);
    },
    toModelOutput: modelOutput,
  });
  return { tools: { use_plugin: lookup, ...direct?.tools }, lookups: direct?.lookups ?? [], release: () => direct?.release() };
}

function foundServers() {
  const home = mock ? process.env.VOID_PLUGIN_HOME : os.homedir();
  return home ? findServers(home, process.platform, mock ? { ...process.env, CODEX_HOME: undefined, APPDATA: undefined } : process.env) : Promise.resolve([]);
}

export function pluginHandlers(store: PluginStore) {
  const plugins = new PluginHub(store);
  hub = plugins;
  app.on("will-quit", () => void plugins.closeAll());
  const find = async (id: string) => {
    const plugin = await store.get(id);
    if (!plugin) throw new Error("That plugin isn’t added.");
    return plugin;
  };
  /** `act` done to the plugin, then how it is. */
  const after = async (id: string, act: (plugin: SavedPlugin) => Promise<unknown>) => {
    await act(await find(id));
    return plugins.info(await find(id));
  };
  // Connected (or found to need signing in) before it's shown added, a while at most: a package's first run may download it.
  const connected = (plugin: SavedPlugin) => Promise.race([plugins.connect(plugin), sleep(plugin.kind === "remote" ? 30_000 : 15_000)]);

  return {
    pluginRegistry: registryPage,
    pluginIcon: iconData,
    // Each one not tried yet is connected to, to show how it is and list its tools.
    plugins: async () => {
      const all = await store.list();
      for (const plugin of all) if (!plugins.tried(plugin.id)) void plugins.connect(plugin);
      return all.map((plugin) => plugins.info(plugin));
    },
    addPlugin: async (name, values, listing) => {
      const server = listing === undefined ? await serverNamed(name) : proposedListing(name, listing);
      const plan = planFor(server);
      if (!plan) throw new Error("This server can’t be added: it has no address, and no package that runs here.");
      const plugin = await store.add({ ...aboutOf(server), kind: plan.kind, where: plan.where, inputs: plan.inputs }, plan.build(values), values);
      emit("plugins:changed");
      return after(plugin.id, () => connected(plugin));
    },
    signInPlugin: (id) => after(id, (plugin) => plugins.signIn(plugin)),
    cancelPluginSignIn: (id) => plugins.cancelSignIn(id),
    setPluginKeys: (id, given) =>
      after(id, async (plugin) => {
        const plan = planFor(await serverNamed(plugin.name, plugin.kind));
        if (!plan) throw new Error("This server can’t be added any more.");
        // A newer listing must not send keys to a different address or run a different command.
        if (plan.kind !== plugin.kind || plan.where !== plugin.where) throw new Error("This plugin has changed. Remove it and add it again to review the new settings.");
        const values = { ...(await store.values(id)), ...given };
        await store.setJson(id, "connection", plan.build(values));
        await store.setJson(id, "values", values);
        await plugins.reconnect(plugin);
      }),
    reconnectPlugin: (id) => after(id, (plugin) => plugins.reconnect(plugin)),
    removePlugin: async (id) => {
      await plugins.forget(id);
      await store.remove(id);
      emit("plugins:changed");
    },
    setToolPermission: (id, tool, permission) => after(id, () => plugins.setPermission(id, tool, permission)),
    importableServers: async () => (await foundServers()).map(({ key, name, app, alsoIn, where }) => ({ key, name, app, alsoIn, where })),
    importServers: async (keys, wait) => {
      const added = await store.list();
      const imported: SavedPlugin[] = [];
      for (const { key, name, where, transport, headers, env } of await foundServers()) {
        if (!keys.includes(key) || added.some((p) => p.name === key || p.where === where)) continue;
        const kind = transport.kind === "stdio" ? "package" : "remote";
        imported.push(await store.add({ name: key, title: name, description: "", icon: null, kind, where, inputs: [] }, { transport, headers, env }));
      }
      emit("plugins:changed");
      const connecting = imported.map(connected);
      if (wait !== false) await Promise.all(connecting);
      return imported.map((plugin) => plugins.info(plugin));
    },
  } satisfies Partial<Handlers>;
}
