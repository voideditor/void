/** A saved call may predate plugin titles, or come from another client without one. */
const spelling = new Map(["PostHog", "GitHub", "GitLab", "AWS", "OpenAI", "DevTools", "CircleCI", "DigitalOcean", "PagerDuty", "PlanetScale"].map((brand) => [brand.toLowerCase(), brand]));

/** Void names calls mcp__server__tool; a CLI's own MCP calls arrive as "server: tool". */
export function pluginCall(name: string, title: string | undefined) {
  const parts = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+): ([\w.-]+)$/.exec(name);
  const server = parts?.[1];
  const tool = parts?.[2];
  if (!server || !tool) return null;
  // PluginHub supplies "Plugin title: Tool title". Keep that exact action for approvals and exports.
  const colon = title?.indexOf(": ") ?? -1;
  if (title && colon > 0) return { provider: title.slice(0, colon), action: title };
  const provider = server.split(/[-_]+/).map((word) => spelling.get(word.toLowerCase()) ?? word.replace(/^./, (s) => s.toUpperCase())).join(" ").trim() || "plugin";
  return { provider, action: `${provider}: ${tool}` };
}
