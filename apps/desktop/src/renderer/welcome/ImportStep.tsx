import { useState } from "react";
import type { ImportScan } from "../../shared/imports";
import { api } from "../api";
import { afterImport, ProjectRows, SettingRows, usePicks } from "../imports/ImportList";
import { showError } from "../ui/ErrorPopups";

/**
 * Getting started's Your work (docs/design.md, The Welcome screen): what's in the user's other apps, every row checked, as the
 * plugins step's are (ConnectStep, whose look and parts it has): the projects, each with its sessions and memories, then the
 * instructions for every project and the settings. Continue brings over what's checked (the sessions behind the app, so the
 * flow goes on at once) and goes on; nothing checked, it just goes on.
 */
export function ImportStep({ scan, onDone }: { scan: ImportScan; onDone: () => void }) {
  const picks = usePicks(scan);
  const [going, setGoing] = useState(false);
  const bulk = scan.projects.length > 5;
  const projectsPicked = picks.pick.projects.length;
  const others = !!scan.instructions || scan.settings.length > 0;

  const go = () => {
    setGoing(true);
    (picks.count > 0 ? api.importWork(picks.pick).then(afterImport) : Promise.resolve()).then(onDone, (err: unknown) => {
      setGoing(false);
      showError("Couldn’t bring your work over", err);
    });
  };

  return (
    <div className="connect-step import-step">
      <h1 className="connect-step-title">Your <br />work</h1>
      <p className="connect-step-about">Bring over your sessions, memories and settings.</p>
      <div className="connect-step-list">
        {scan.projects.length > 0 && (
          <section className="connect-step-part connect-step-imports">
            <div className="connect-step-head">
              <h2 className="section-label">Projects</h2>
              {bulk && (
                <button type="button" className="button ghost small" onClick={() => picks.allProjects(projectsPicked === 0)} disabled={going}>
                  {projectsPicked ? "Deselect all" : "Select all"}
                </button>
              )}
            </div>
            <div className="plugins-list plugin-imports"><ProjectRows scan={scan} picks={picks} disabled={going} /></div>
          </section>
        )}
        {others && (
          <section className="connect-step-part connect-step-imports">
            <h2 className="connect-step-head section-label">Settings</h2>
            <div className="plugins-list plugin-imports"><SettingRows scan={scan} picks={picks} disabled={going} /></div>
          </section>
        )}
      </div>
      <div className="connect-step-actions">
        <button type="button" className="button primary large connect-step-go" disabled={going} onClick={go}>{going ? "Bringing it over…" : "Continue"}</button>
        {bulk && <span role="status">{picks.count} selected</span>}
      </div>
    </div>
  );
}
