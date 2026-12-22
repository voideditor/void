import { LoaderCircle, Plus } from "lucide-react";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import type { PluginInfo, RegistryServer } from "../../shared/types";
import { api } from "../api";
import { Shell, type AskOf } from "../Asks";
import { Logo, useAdding, usePlugins } from "./PluginsPage";

type Adding = ReturnType<typeof useAdding>;

/** No default submit: only the Add on this particular proposal opens setup. */
function action(server: RegistryServer, plugin: PluginInfo | undefined, adding: Adding, proceed: () => void) {
  const button = (label: string, run?: () => void) => (
    <button type="button" className="button primary" onClick={run} disabled={!run}>
      {!run && <LoaderCircle size={14} className="spin" />}
      {label === "Add" && <Plus size={14} />}
      {label}
    </button>
  );
  if (adding.busy.length) return button(plugin ? "Connecting…" : "Adding…");
  if (!plugin) return button("Add", () => adding.add(server));
  switch (plugin.status.state) {
    case "connecting": return button("Connecting…");
    case "signing-in": return button("Signing in…");
    case "sign-in": return button("Sign in", () => adding.signIn(plugin));
    case "keys": return button("Enter key", () => adding.keys(plugin));
    case "failed": return button("Retry", () => adding.retry(plugin));
    case "connected": return button("Continue", proceed);
  }
}

/** Only a successful setup started here answers the proposal. Added elsewhere (including from a different step), ask before continuing. */
export function PluginStep({ ask, count, onDone }: { ask: AskOf<"plugin">; count: string | null; onDone: () => void }) {
  const { server } = ask;
  const plugin = usePlugins()?.find((p) => p.name === server.name);
  const [result, setResult] = useState<PluginInfo>();
  const adding = useAdding(setResult);
  const answer = (added: boolean) => {
    ask.answer(added);
    onDone();
  };
  // A package's first download can outlast addPlugin. In that case wait for plugins:changed.
  const connected = useEffectEvent(() => answer(true));
  useLayoutEffect(() => {
    const delayed = result?.status.state === "connecting" && plugin?.id === result.id && plugin.status.state === "connected";
    if (result?.status.state === "connected" || delayed) connected();
  }, [result, plugin]);
  const buttons = (
    <>
      {action(server, plugin, adding, () => answer(true))}
      {plugin?.status.state === "signing-in" ? (
        <button type="button" className="button" onClick={() => void api.cancelPluginSignIn(plugin.id)}>Cancel</button>
      ) : (
        <button type="button" className="button" disabled={adding.busy.length > 0} onClick={() => answer(false)}>Skip</button>
      )}
    </>
  );
  const question = plugin?.status.state === "connected" ? `${server.title} is connected` : `${plugin ? "Connect" : "Add"} ${server.title}?`;
  const title = <span className="asks-plugin-title"><Logo url={server.icon} dark={server.iconDark} /><span>{question}</span></span>;
  return (
    <>
      <Shell about={ask.about} title={title} count={count} buttons={buttons}>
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
