import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { isEmptyScan } from "../../shared/imports";
import { api } from "../api";
import { afterImport, importScanQuery, ProjectRows, scanAgain, SettingRows, useImportProgress, usePicks } from "../imports/ImportList";
import { PageLoading } from "../ui/PageLoading";
import { showError } from "../ui/ErrorPopups";
import "./Settings.css";

/**
 * Settings › Import (docs/design.md, Your work): what's in the user's other apps that isn't here yet, looked for again as it's
 * shown, each row checked as getting started's are; Import, at its title's right, brings what's checked over, its sessions
 * behind the app (how many have come, there meanwhile). Nothing new: a line saying so.
 */
export function ImportSettings() {
  const scan = useQuery(importScanQuery);
  const picks = usePicks(scan.data);
  const progress = useImportProgress();
  const [going, setGoing] = useState(false);
  // Looked for again as it's shown: another app used since, its work's offered.
  useEffect(() => void scanAgain().catch(() => {}), []);
  const bring = () => {
    setGoing(true);
    api.importWork(picks.pick).then(
      () => {
        afterImport();
        return scanAgain();
      },
      (err: unknown) => showError("Couldn’t bring your work over", err),
    ).finally(() => setGoing(false));
  };
  const status = progress?.running ? `Bringing sessions over… ${progress.done} of ${progress.total}` : null;
  if (!scan.data) return <div className="settings-card"><PageLoading label="Looking in your other apps" /></div>;
  const { data } = scan;
  return (
    <>
      <div className="settings-heading-action import-actions">
        {status && <span className="import-status" role="status">{status}</span>}
        {!isEmptyScan(data) && <button type="button" className="button primary" disabled={going || picks.count === 0} onClick={bring}>{going ? "Importing…" : "Import"}</button>}
      </div>
      {isEmptyScan(data) && <div className="settings-card"><p>Nothing new in your other apps</p></div>}
      {data.projects.length > 0 && <div className="plugins-list import-list"><ProjectRows scan={data} picks={picks} disabled={going} /></div>}
      {(data.instructions || data.settings.length > 0) && <div className="plugins-list import-list"><SettingRows scan={data} picks={picks} disabled={going} /></div>}
    </>
  );
}
