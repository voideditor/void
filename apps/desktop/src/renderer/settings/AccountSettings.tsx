import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorMessage } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { showGettingStarted } from "../gettingStarted";
import { Tip } from "../Tip";
import { Setting } from "./ProjectSettings";
import "./Settings.css";

/** Why Void asks for access to the user's repos, and which to give it. */
const ACCESS = "We use this to listen to PR changes. We recommend All repos.";
/** Where void-swarm, the PR reviewers' GitHub App, is put on repositories, or its access to them changed. */
const BOTS_ACCESS = "https://github.com/apps/void-swarm/installations/new";

/** Settings › Account: the Void account; the GitHub account linked to it, which PR reviewers go by; and void-swarm's repositories. */
export function AccountSettings() {
  const confirm = useConfirm();
  const client = useQueryClient();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup }).data;
  const login = useQuery({ queryKey: ["github-linked"], queryFn: api.gitHubLinked }).data;
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, "Couldn’t connect GitHub");
  const connect = () => {
    setConnecting(true);
    setError(null);
    api
      .connectGitHub()
      .then(
        (linked) => linked && client.setQueryData(["github-linked"], linked),
        (err: unknown) => setError(errorMessage(err)),
      )
      .finally(() => setConnecting(false));
  };
  const signOut = () =>
    void confirm({ title: "Sign out of Void?", description: "You sign in again before you go on.", action: "Sign out" }).then((yes) => {
      if (yes) api.signOut().then(showGettingStarted, (err: unknown) => showError("Couldn’t sign out", err));
    });
  const linked = login ? `@${login}` : "";
  return (
    <>
      <Setting label="Email">
        {/* Its row from the first frame, the email once it's read: nothing under it moves as it comes. */}
        <span className="setting-value">{setup ? (setup.email ?? "Signed in") : ""}</span>
        <button type="button" className="button" disabled={!setup} onClick={signOut}>Sign out</button>
      </Setting>
      <Setting label="GitHub">
        <span className="setting-value">{connecting && !login ? "Waiting for GitHub…" : linked}</span>
        {connecting ? (
          <button type="button" className="button" onClick={() => void api.cancelGitHub()}>Cancel</button>
        ) : (
          login === null && <button type="button" className="button" onClick={connect}>Connect</button>
        )}
      </Setting>
      {/* What the GitHub App (void-swarm) may see: its words cut short on a narrow page, said whole on hover. */}
      <Setting label="GitHub Access">
        <Tip label={ACCESS} cut>
          <span className="setting-value">{ACCESS}</span>
        </Tip>
        <button type="button" className="button" onClick={() => void api.openExternal(BOTS_ACCESS).catch((err: unknown) => showError("Couldn’t open GitHub", err))}>
          Configure
        </button>
      </Setting>
    </>
  );
}
