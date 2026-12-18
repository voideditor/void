import { Check } from "lucide-react";
import { Checkbox } from "radix-ui";
import { useState } from "react";
import { api } from "../api";
import { showError } from "../ui/ErrorPopups";
import { addedAs, foundIn, RegistryRow, useAdding, useImportable, usePlugins, useRegistry } from "./PluginsPage";

/** The first run's AI connections step (docs/design.md, Layouts): the other apps' servers, checked, to bring over; six curated ones. */
export function ConnectStep({ onDone }: { onDone: () => void }) {
  const plugins = usePlugins();
  const found = useImportable();
  const registry = useRegistry("");
  const adding = useAdding();
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const [going, setGoing] = useState(false);
  const offered = (found ?? []).filter((server) => !addedAs(plugins, server.key, server.where));
  const popular = (registry.data?.pages.at(0)?.servers ?? []).slice(0, 6);
  const check = (key: string, on: boolean) => setUnchecked((all) => (on ? all.filter((k) => k !== key) : [...all, key]));

  const go = () => {
    const keys = offered.filter((server) => !unchecked.includes(server.key)).map((server) => server.key);
    setGoing(true);
    // Brought over, the flow goes on: they connect meanwhile, each showing how it went on the Plugins page.
    (keys.length > 0 ? api.importServers(keys, false) : Promise.resolve()).then(onDone, (err: unknown) => {
      setGoing(false);
      showError("Couldn’t add the plugins", err);
    });
  };

  return (
    <div className="connect-step">
      <h1 className="connect-step-title">Your<br />tools</h1>
      <p className="connect-step-about">Plugins give your agents the tools of the apps you work in.</p>
      {offered.length > 0 && (
        <section className="connect-step-part">
          <h2 className="section-label">In your other apps</h2>
          <div className="plugins-list">
            {offered.map((server) => (
              <label key={server.key} className="option" data-plugin={server.key}>
                <Checkbox.Root className="checkbox" checked={!unchecked.includes(server.key)} onCheckedChange={(on) => check(server.key, on === true)} aria-label={server.name}>
                  <Checkbox.Indicator><Check size={11} strokeWidth={3} /></Checkbox.Indicator>
                </Checkbox.Root>
                <span className="option-text">
                  <span className="option-name">{server.name}</span>
                  <span className="option-detail">{foundIn(server)}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      )}
      {popular.length > 0 && (
        <section className="connect-step-part">
          <h2 className="section-label">Popular</h2>
          <div className="plugins-list">{popular.map((server) => <RegistryRow key={server.name} server={server} added={addedAs(plugins, server.name)} adding={adding} />)}</div>
        </section>
      )}
      <button type="button" className="button primary large connect-step-go" disabled={going} onClick={go}>Continue</button>
      {adding.dialog}
    </div>
  );
}
