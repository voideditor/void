import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useConnectGitHub, useGitHub, VOID_SWARM } from "../ConnectGitHub";
import { showError } from "../ui/ErrorPopups";
import { showGettingStarted } from "../gettingStarted";
import { accountQuery, linkedQuery, queryClient } from "../queries";
import { Setting } from "./ProjectSettings";
import { Tip } from "../Tip";
import "./Settings.css";

/** Why Void asks for access to the user's repos, and which to give it. */
const ACCESS = "We use this to listen to PR changes. We recommend All repos.";

const DISCONNECT = {
  title: "Disconnect GitHub?",
  description: "PR reviewers stop reviewing your pull requests until you connect it again.",
  action: "Disconnect",
  danger: true,
};

/** Settings › Account: the Void account; GitHub (the GitHub CLI here and the account linked, as one); and void-swarm's repositories. */
export function AccountSettings() {
  const confirm = useConfirm();
  const connect = useConnectGitHub();
  const { cli, linked, connected, known } = useGitHub();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup }).data;
  const signOut = () =>
    void confirm({ title: "Sign out of Void?", description: "You sign in again before you go on.", action: "Sign out" }).then((yes) => {
      if (yes) api.signOut().then(showGettingStarted, (err: unknown) => showError("Couldn’t sign out", err));
    });
  const disconnect = () =>
    void confirm(DISCONNECT).then(async (yes) => {
      if (!yes) return;
      await api.disconnectGitHub().then(
        () => queryClient.setQueryData(linkedQuery.queryKey, null),
        (err: unknown) => showError("Couldn’t disconnect GitHub", err),
      );
      // The GitHub CLI too, if Void signed it in.
      await queryClient.refetchQueries({ queryKey: accountQuery.queryKey });
    });
  const login = linked ?? cli?.login;
  const shown = login ? `@${login}` : "Connected";
  return (
    <>
      <Setting label="Email">
        {/* Its row from the first frame, the email once it's read: nothing under it moves as it comes. */}
        <span className="setting-value">{setup ? (setup.email ?? "Signed in") : ""}</span>
        <button type="button" className="button" disabled={!setup} onClick={signOut}>Sign out</button>
      </Setting>
      <Setting label="GitHub">
        {/* Its row from the first frame, what it is once both are read: it never says one thing, then another. */}
        <span className="setting-value">{known && (connected ? shown : "Not connected")}</span>
        {known && (connected ? <button type="button" className="button" onClick={disconnect}>Disconnect</button> : <button type="button" className="button" onClick={() => void connect()}>Connect</button>)}
      </Setting>
      {/* What the GitHub App (void-swarm) may see: its words cut short on a narrow page, said whole on hover. */}
      <Setting label="GitHub Access">
        <Tip label={ACCESS} cut>
          <span className="setting-value">{ACCESS}</span>
        </Tip>
        <button type="button" className="button" onClick={() => void api.openExternal(VOID_SWARM).catch((err: unknown) => showError("Couldn’t open GitHub", err))}>Configure</button>
      </Setting>
    </>
  );
}
