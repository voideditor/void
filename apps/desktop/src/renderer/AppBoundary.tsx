import { Download, LoaderCircle } from "lucide-react";
import { Component, useState, type ReactNode } from "react";
import { api } from "./api";
import { WelcomeFrame } from "./welcome/WelcomeFrame";

/** The window may still be hidden if the first render failed. Keep recovery independent of the app's providers. */
export class AppBoundary extends Component<{ children: ReactNode; showWindow: () => void }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.showWindow();
  }

  override render() {
    return this.state.failed ? <AppError /> : this.props.children;
  }
}

function AppError() {
  const [status, setStatus] = useState<"idle" | "updating" | "current" | "failed">("idle");
  const busy = status === "updating";
  const update = async () => {
    setStatus("updating");
    try {
      if (!(await api.checkForUpdate())) return setStatus("current");
      await api.installUpdate();
      // It restarts, whatever's running, unless the update's been withdrawn meanwhile (main/updates.ts).
      setStatus("idle");
    } catch {
      setStatus("failed");
    }
  };
  return (
    <WelcomeFrame className="app-error">
      <h1>Something went wrong</h1>
      <p role="status">
        {status === "current" && "Void is up to date. Try reloading the window to get back to your work."}
        {status === "failed" && <>Void couldn’t update automatically. <a className="link" href="https://voideditor.com/" target="_blank" rel="noreferrer">Download Void</a> to update manually.</>}
        {(status === "idle" || busy) && <>Please try updating Void.<br />If that doesn't work, get in touch!</>}
      </p>
      <div className="welcome-form">
        <button type="button" className="button primary large" disabled={busy} aria-busy={busy} onClick={() => void update()}>
          {busy ? <LoaderCircle className="spin" size={14} aria-hidden /> : <Download size={14} aria-hidden />}
          Update Void
        </button>
        <button type="button" className="button large" onClick={() => window.location.reload()}>Reload</button>
      </div>
    </WelcomeFrame>
  );
}
