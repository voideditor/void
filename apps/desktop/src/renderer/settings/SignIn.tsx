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
  // The one going, started here and not cancelled: what stops hearing how it goes on. Heard only meanwhile, as every provider's
  // row has this.
  const live = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (!live.current) return;
      live.current();
      live.current = null;
      void api.cancelProviderSignIn(id);
    },
    [id],
  );
  const start = () => {
    const stopHearing = on("provider:sign-in", (agent, way) => {
      if (agent === id) setGoing(way);
    });
    live.current = stopHearing;
    setError(null);
    setGoing("checking");
    /** It's over: whether it was still the one going, not cancelled meanwhile. */
    const over = () => {
      stopHearing();
      if (live.current !== stopHearing) return false;
      live.current = null;
      setGoing(null);
      return true;
    };
    api.signInProvider(id, another).then(
      (settings) => {
        showAiSettings(settings);
        if (over()) onDone?.();
      },
      (err: unknown) => {
        const why = errorMessage(err);
        // Another begun for the same agent stops it, which is nothing to say, as Cancel isn't.
        if (over() && why !== SIGN_IN_STOPPED) setError(why);
      },
    );
  };
  const cancel = () => {
    live.current?.();
    live.current = null;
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
