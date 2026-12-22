/** A saved call may predate plugin titles, or come from another client without one. */
const spelling = new Map(["PostHog", "GitHub", "GitLab", "AWS", "OpenAI", "DevTools", "CircleCI", "DigitalOcean", "PagerDuty", "PlanetScale"].map((brand) => [brand.toLowerCase(), brand]));

const displayName = (name: string) => name.split(/[-_]+/).map((word) => spelling.get(word.toLowerCase()) ?? word.replace(/^./, (s) => s.toUpperCase())).join(" ").trim() || "plugin";

/** use_plugin takes a title, a slug or a registry name (com.posthog/mcp, io.github.upstash/context7). */
export function pluginProvider(name: string) {
  const [publisher, slug] = name.trim().split("/");
  if (!slug) return displayName(name);
  const service = slug.replace(/(^|[-_])mcp(?:[-_]server)?$/i, "") || publisher?.replace(/\.mcp$/, "").split(".").at(-1);
  return displayName(service ?? "");
}

/** A proposal's result names the actual registry entry, which may differ from the agent's spelling. */
export function proposalLabel(name: string, result: Record<string, unknown>) {
  const title = typeof result.title === "string" ? result.title : pluginProvider(name);
  if (result.shown === false) return `Checked for ${title}`;
  if (result.alreadyAdded) return `${title} already added`;
  if (result.skipped) return `Skipped setup for ${title}`;
  return result.added ? `Added ${title}` : `Suggested ${title}`;
}

/** Void names calls mcp__server__tool; a CLI's own MCP calls arrive as "server: tool". */
export function pluginCall(name: string, title: string | undefined) {
  const parts = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+): ([\w.-]+)$/.exec(name);
  const server = parts?.[1];
  const tool = parts?.[2];
  if (!server || !tool) return null;
  // PluginHub supplies "Plugin title: Tool title". Keep that exact action for approvals and exports.
  const colon = title?.indexOf(": ") ?? -1;
  if (title && colon > 0) return { provider: title.slice(0, colon), action: title };
  const provider = displayName(server);
  return { provider, action: `${provider}: ${tool}` };
}
