import { Check } from "lucide-react";
import { Checkbox } from "radix-ui";
import { useState } from "react";
import { api } from "../api";
import { showError } from "../ui/ErrorPopups";
import { importedIcon } from "./logos";
import { addedAs, Logo, RegistryRow, useAdding, useImportable, usePlugins, useRegistry } from "./PluginsPage";
import { PluginSources } from "./PluginSources";

/** The first run's AI connections step (docs/design.md, Layouts): the other apps' servers, checked, to bring over; six curated ones. */
export function ConnectStep({ onDone }: { onDone: () => void }) {
  const plugins = usePlugins();
  const found = useImportable();
  const registry = useRegistry("");
  const adding = useAdding();
  const [unchecked, setUnchecked] = useState(() => new Set<string>());
  const [going, setGoing] = useState(false);
  const offered = (found ?? []).filter((server) => !addedAs(plugins, server.key, server.where));
  const popular = (registry.data?.pages.at(0)?.servers ?? []).slice(0, 6);
  const keys = offered.map((server) => server.key).filter((key) => !unchecked.has(key));
  const bulk = offered.length > 5;
  const check = (key: string, on: boolean) => setUnchecked((previous) => {
    const next = new Set(previous);
    if (on) next.delete(key);
    else next.add(key);
    return next;
  });
  const toggleAll = () => setUnchecked(new Set(keys.length ? offered.map((server) => server.key) : []));

  // While they're brought over, nothing's dimmed or off (Mathew's call, Dec 31: "in place never disabled"): Continue, the
  // checkboxes and Select all look as ever, a click on them doing nothing more.
  const go = () => {
    if (going) return;
    setGoing(true);
    // Brought over, the flow goes on: they connect meanwhile, each showing how it went on the Plugins page.
    (keys.length > 0 ? api.importServers(keys, false) : Promise.resolve()).then(onDone, (err: unknown) => {
      setGoing(false);
      showError("Couldn’t add the plugins", err);
    });
  };

  return (
    <div className="connect-step">
      <h1 className="connect-step-title">Your tools</h1>
      <p className="connect-step-about">Plugins let you connect your agents to your tools and third-party accounts. You can always do this later.</p>
      <div className="connect-step-list">
        {offered.length > 0 && (
          <section className="connect-step-part connect-step-imports">
            <div className="connect-step-head">
              <h2 className="section-label">In your other apps</h2>
              {bulk && (
                <button type="button" className="button ghost small" aria-busy={going || undefined} onClick={() => !going && toggleAll()}>
                  {keys.length ? "Deselect all" : "Select all"}
                </button>
              )}
            </div>
            <div className="plugins-list plugin-imports" aria-busy={going || undefined}>
              {offered.map((server) => (
                <label key={server.key} className="option" data-plugin={server.key}>
                  <Checkbox.Root
                    className="checkbox"
                    checked={!unchecked.has(server.key)}
                    onCheckedChange={(on) => !going && check(server.key, on === true)}
                    aria-label={server.name}
                    aria-description={[server.app, ...server.alsoIn].join(", ")}
                  >
                    <Checkbox.Indicator><Check size={11} strokeWidth={3} /></Checkbox.Indicator>
                  </Checkbox.Root>
                  <Logo url={importedIcon(server.name)} />
                  <span className="label">{server.name}</span>
                  <PluginSources server={server} />
                </label>
              ))}
            </div>
          </section>
        )}
        {popular.length > 0 && (
          <section className="connect-step-part">
            <h2 className="connect-step-head section-label">Popular</h2>
            <div className="plugins-list">{popular.map((server) => <RegistryRow key={server.name} server={server} added={addedAs(plugins, server.name)} adding={adding} />)}</div>
          </section>
        )}
      </div>
      <div className="connect-step-actions">
        <button type="button" className="button primary large connect-step-go" aria-busy={going || undefined} onClick={go}>Continue</button>
        {bulk && <span role="status">{keys.length} selected</span>}
      </div>
      {adding.dialog}
    </div>
  );
}
