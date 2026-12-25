import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SIGN_IN_STOPPED } from "../../shared/settingsWords";
import type { SignInWay } from "../../shared/types";
import { api, errorMessage, on } from "../api";
import { showAiSettings } from "../queries";
import { useErrorPopup } from "../ui/ErrorPopups";

/** What's said beside the spinner while a coding agent's sign-in goes on: first, whether it's signed in here already. */
const SIGNING_IN: Record<"checking" | SignInWay, string> = { checking: "Connecting", browser: "Waiting for your browser", terminal: "Waiting for you to sign in" };

/**
 * A coding agent's sign-in, by its connection's ID: connected at once if it's signed in on this computer already, else once
 * its own sign-in's done, run by the app (its page opened in the browser, or in a terminal Settings shows). `another`: another
 * account of its, beside those connected. `cancel`, or what it's in gone (Back, Settings closed), stops it; why it didn't sign
 * in is said in a popup.
 */
export function useSignIn({ id, name, another = false, onDone }: { id: string; name: string; another?: boolean; onDone?: () => void }) {
  const [going, setGoing] = useState<"checking" | SignInWay | null>(null);
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, `Couldn’t connect ${name}`);
  // One started here, not cancelled: what the main process says of it is this one's.
  const live = useRef(false);
  useEffect(
    () =>
      on("provider:sign-in", (agent, way) => {
        if (agent === id && live.current) setGoing(way);
      }),
    [id],
  );
  useEffect(
    () => () => {
      if (live.current) void api.cancelProviderSignIn(id);
    },
    [id],
  );
  const start = () => {
    live.current = true;
    setError(null);
    setGoing("checking");
    api.signInProvider(id, another).then(
      (settings) => {
        live.current = false;
        setGoing(null);
        showAiSettings(settings);
        onDone?.();
      },
      (err: unknown) => {
        const why = errorMessage(err);
        // Cancelled, or another begun for the same agent.
        const stopped = !live.current || why === SIGN_IN_STOPPED;
        live.current = false;
        setGoing(null);
        if (!stopped) setError(why);
      },
    );
  };
  const cancel = () => {
    live.current = false;
    setGoing(null);
    void api.cancelProviderSignIn(id);
  };
  return { going, start, cancel };
}

/**
 * Sign in; or, while it goes on, what's waited for in its place and Cancel a line under that (the user's call, Dec 24: "one line
 * below the spinner instead of to its right").
 */
export function SignInButton({ going, start, cancel }: ReturnType<typeof useSignIn>) {
  if (!going) return <button type="button" className="button primary" onClick={start}>Sign in</button>;
  return (
    <div className="signing-in">
      <p className="waiting">
        <LoaderCircle size={14} className="spin" />
        {SIGNING_IN[going]}
      </p>
      <button type="button" className="button" onClick={cancel}>Cancel</button>
    </div>
  );
}
