import { useState, type ReactNode } from "react";
import type { ImportScan } from "../../shared/imports";
import { api } from "../api";
import { afterImport, memoryRowCount, MemoryRows, ProjectRows, SettingRows, usePicks, type Part, type Picks } from "../imports/ImportList";
import { showError } from "../ui/ErrorPopups";

/**
 * Getting started's Your work (docs/design.md, The Welcome screen): what's in the user's other apps, every row checked, as the
 * plugins step's are (ConnectStep, whose look and parts it has): the projects with their sessions, the memories (those for every
 * project, then each project's), then the instructions for every project and the settings. Continue brings over what's checked
 * (the sessions behind the app, so the flow goes on at once) and goes on; nothing checked, it just goes on.
 */
export function ImportStep({ scan, onDone }: { scan: ImportScan; onDone: () => void }) {
  const picks = usePicks(scan);
  const [going, setGoing] = useState(false);
  const memories = memoryRowCount(scan);
  const bulk = scan.projects.length > 5 || memories > 5;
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
          <Part label="Projects" part="project" rows={scan.projects.length} picks={picks} going={going}>
            <ProjectRows scan={scan} picks={picks} disabled={going} />
          </Part>
        )}
        {memories > 0 && (
          <Part label="Memories" part="memories" rows={memories} picks={picks} going={going}>
            <MemoryRows scan={scan} picks={picks} disabled={going} />
          </Part>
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

/** A part under its label, its rows' list; past five rows, Deselect all (Select all when none is checked) at the label's right. */
function Part({ label, part, rows, picks, going, children }: { label: string; part: Part; rows: number; picks: Picks; going: boolean; children: ReactNode }) {
  const picked = picks.picked(part);
  return (
    <section className="connect-step-part connect-step-imports" data-import-part={part}>
      <div className="connect-step-head">
        <h2 className="section-label">{label}</h2>
        {rows > 5 && (
          <button type="button" className="button ghost small" onClick={() => picks.all(part, picked === 0)} disabled={going}>
            {picked ? "Deselect all" : "Select all"}
          </button>
        )}
      </div>
      <div className="plugins-list plugin-imports">{children}</div>
    </section>
  );
}
