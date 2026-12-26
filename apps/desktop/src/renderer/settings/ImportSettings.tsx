import { useQuery } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { isEmptyScan, type ImportScan } from "../../shared/imports";
import { api } from "../api";
import { afterImport, memoryRowCount, MemoryRows, ProjectRows, scanAgain, SettingRows, useImportProgress, usePicks } from "../imports/ImportList";
import { DialogClose } from "../ui/DialogClose";
import { showError } from "../ui/ErrorPopups";
import { PageLoading } from "../ui/PageLoading";
import { Setting } from "./ProjectSettings";
import "./Settings.css";

/**
 * Settings › Import (docs/design.md, Your work): one row, what it does under its name (how the sessions coming over are doing,
 * while they are), and Import…, which looks in the user's other apps only then (never as Settings opens: its looking would hold
 * up what's clicked first) and shows what's new since in a dialog, getting started's rows.
 */
export function ImportSettings() {
  const [open, setOpen] = useState(false);
  const progress = useImportProgress();
  const tip = progress?.running ? `Bringing sessions over… ${progress.done} of ${progress.total}` : "Bring over sessions, memories and settings from Claude Code, Codex, Cursor and more.";
  return (
    <Setting label="Your other apps" tip={tip}>
      <button type="button" className="button" onClick={() => setOpen(true)}>Import…</button>
      {open && <ImportDialog onClose={() => setOpen(false)} />}
    </Setting>
  );
}

/** What's new in the user's other apps, looked for as it opens; Import brings what's checked over, and closes it. */
function ImportDialog({ onClose }: { onClose: () => void }) {
  const scan = useQuery({ queryKey: ["import-scan", "dialog"], queryFn: () => scanAgain(), staleTime: 0, gcTime: 0 });
  const picks = usePicks(scan.data);
  const [going, setGoing] = useState(false);
  const empty = !!scan.data && isEmptyScan(scan.data);
  const bring = () => {
    setGoing(true);
    api.importWork(picks.pick).then(
      () => {
        afterImport();
        onClose();
      },
      (err: unknown) => {
        setGoing(false);
        showError("Couldn’t bring your work over", err);
      },
    );
  };
  return (
    <Dialog.Root open onOpenChange={(next) => !next && !going && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content className="alert import-dialog">
          <Dialog.Title className="alert-title">Import from your other apps</Dialog.Title>
          <Dialog.Description className="alert-description">{empty ? "Nothing new in your other apps." : "Sessions, memories and settings found on this computer."}</Dialog.Description>
          <div className="alert-body import-dialog-body">
            {!scan.data && !scan.isError && <PageLoading label="Looking in your other apps" />}
            {scan.data && !empty && <Found scan={scan.data} picks={picks} going={going} />}
          </div>
          <div className="alert-buttons">
            {empty || scan.isError ? (
              <Dialog.Close className="button primary">Done</Dialog.Close>
            ) : (
              <>
                <Dialog.Close className="button" disabled={going}>Cancel</Dialog.Close>
                <button type="button" className="button primary" disabled={!scan.data || going || picks.count === 0} onClick={bring}>{going ? "Importing…" : "Import"}</button>
              </>
            )}
          </div>
          <Dialog.Close asChild><DialogClose /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Its projects, its memories, then its instructions and settings, each part under its name, as getting started has them. */
function Found({ scan, picks, going }: { scan: ImportScan; picks: ReturnType<typeof usePicks>; going: boolean }) {
  return (
    <>
      {scan.projects.length > 0 && (
        <section className="connect-step-part">
          <h2 className="connect-step-head section-label">Projects</h2>
          <div className="plugins-list plugin-imports"><ProjectRows scan={scan} picks={picks} disabled={going} /></div>
        </section>
      )}
      {memoryRowCount(scan) > 0 && (
        <section className="connect-step-part">
          <h2 className="connect-step-head section-label">Memories</h2>
          <div className="plugins-list plugin-imports"><MemoryRows scan={scan} picks={picks} disabled={going} /></div>
        </section>
      )}
      {(scan.instructions || scan.settings.length > 0) && (
        <section className="connect-step-part">
          <h2 className="connect-step-head section-label">Settings</h2>
          <div className="plugins-list plugin-imports"><SettingRows scan={scan} picks={picks} disabled={going} /></div>
        </section>
      )}
    </>
  );
}
