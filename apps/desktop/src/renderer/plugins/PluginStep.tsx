import { LoaderCircle, Plus } from "lucide-react";
import { useEffectEvent, useLayoutEffect } from "react";
import type { PluginInfo, RegistryServer } from "../../shared/types";
import { api } from "../api";
import type { AskOf } from "../Asks";
import { Shell } from "../AskShell";
import { Logo, useAdding, usePlugins } from "./PluginsPage";

type Adding = ReturnType<typeof useAdding>;

const verb = (server: RegistryServer, plugin?: PluginInfo) => !plugin && server.add === "package" ? "Add" : "Connect";

/** No default submit: only a click on this proposal opens setup. While it's on its way, its spinner says so, and a click does nothing. */
function action(server: RegistryServer, plugin: PluginInfo | undefined, adding: Adding) {
  const button = (label: string, run?: () => void) => (
    <button type="button" className="button primary" onClick={run} aria-busy={!run || undefined}>
      {!run && <LoaderCircle size={14} className="spin" />}
      {label === "Add" && <Plus size={14} />}
      {label}
    </button>
  );
  if (adding.busy.length) return button(verb(server, plugin) === "Add" ? "Adding…" : "Connecting…");
  if (!plugin) return button(verb(server), () => adding.add(server));
  switch (plugin.status.state) {
    case "connecting": return button("Connecting…");
    case "signing-in": return button("Signing in…");
    case "sign-in": return button("Connect", () => adding.signIn(plugin));
    case "keys": return button("Enter key", () => adding.keys(plugin));
    case "failed": return button("Retry", () => adding.retry(plugin));
    case "connected": return null;
  }
}

/** A live connection finishes the request, whether setup finished here, in Settings or after a slow download. */
export function PluginStep({ ask, onDone }: { ask: AskOf<"plugin">; onDone: () => void }) {
  const { server } = ask;
  const plugin = usePlugins({ fresh: true })?.find((p) => p.name === server.name);
  const adding = useAdding();
  const answer = (connected: boolean) => {
    ask.answer(connected);
    onDone();
  };
  const connected = plugin?.status.state === "connected";
  const finish = useEffectEvent(() => answer(true));
  useLayoutEffect(() => {
    if (connected) finish();
  }, [connected]);
  if (connected) return null;
  // The main one last, filled; Skip does nothing while a plugin's being added.
  const buttons = (
    <>
      {plugin?.status.state === "signing-in" ? (
        <button type="button" className="button" onClick={() => void api.cancelPluginSignIn(plugin.id)}>Cancel</button>
      ) : (
        <button type="button" className="button" onClick={() => adding.busy.length === 0 && answer(false)}>Skip</button>
      )}
      {action(server, plugin, adding)}
    </>
  );
  const question = `${verb(server, plugin)} ${server.title}?`;
  const title = <span className="asks-plugin-title"><Logo url={server.icon} dark={server.iconDark} /><span>{question}</span></span>;
  return (
    <>
      <Shell what="Needs your permission" about={ask.about} title={title} buttons={buttons}>
        <div className="asks-plugin">
          <span className="asks-plugin-source">{server.add === "package" ? "Local plugin" : "Web plugin"} · <bdi>{server.name}</bdi></span>
          <span>{ask.reason}</span>
          {plugin?.status.state === "failed" && <span className="plugin-failed" role="alert">Couldn’t connect. Try again or check Plugins in Settings.</span>}
        </div>
      </Shell>
      {adding.dialog}
    </>
  );
}
