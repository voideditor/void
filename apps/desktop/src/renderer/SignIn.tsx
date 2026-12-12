import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GitHubAccount } from "../shared/types";
import { api, errorMessage, on } from "./api";
import { useErrorPopup } from "./ui/ErrorPopups";
import { accountQuery, queryClient } from "./queries";
import "./SignIn.css";

type Code = { code: string; url: string };

/** The GitHub CLI's sign-in: a code to enter on GitHub's page, then approving it there. Here and in getting started. */
export function useGitHubSignIn() {
  const [going, setGoing] = useState<"starting" | Code | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Cancelled, its call ends in an error that isn't one.
  const cancelled = useRef(false);
  useEffect(() => on("github:code", (code, url) => setGoing({ code, url })), []);
  useErrorPopup(error, "Couldn’t sign in to GitHub");
  const signIn = () => {
    cancelled.current = false;
    setError(null);
    setGoing("starting");
    api.signInToGitHub().then(
      (next) => queryClient.setQueryData(accountQuery.queryKey, next),
      (err: unknown) => {
        if (!cancelled.current) setError(errorMessage(err));
        setGoing(null);
      },
    );
  };
  const cancel = () => {
    cancelled.current = true;
    void api.cancelGitHubSignIn();
  };
  const copyAndOpen = (shown: Code) => {
    void navigator.clipboard.writeText(shown.code).catch(() => {});
    void api.openExternal(shown.url);
  };
  // Looks for the GitHub CLI again, once it's installed.
  const retry = () => void queryClient.refetchQueries({ queryKey: accountQuery.queryKey });
  return { starting: going === "starting", code: typeof going === "object" ? going : null, signIn, cancel, copyAndOpen, retry };
}

/** The app until there's a GitHub account (each new project is a private repository on it). */
export function SignIn({ account }: { account: GitHubAccount }) {
  const { starting, code, signIn, cancel, copyAndOpen, retry } = useGitHubSignIn();
  if (!account.gh) {
    return (
      <main className="sign-in">
        <h1 className="sign-in-title">Sign in to GitHub</h1>
        <p className="sign-in-text">Void signs in with the GitHub CLI, which isn’t installed. Install it, then try again.</p>
        <code className="sign-in-command">brew install gh</code>
        <button type="button" className="button large" onClick={retry}>
          Try again
        </button>
      </main>
    );
  }
  if (code) {
    return (
      <main className="sign-in">
        <h1 className="sign-in-title">Enter this code on GitHub</h1>
        <p className="sign-in-code">{code.code}</p>
        <button type="button" className="button primary large" onClick={() => copyAndOpen(code)}>
          Copy code and open GitHub
        </button>
        <p className="sign-in-waiting">
          <LoaderCircle size={14} className="spin" />
          Waiting for you to approve it
        </p>
        <button type="button" className="button ghost" onClick={cancel}>
          Cancel
        </button>
      </main>
    );
  }
  return (
    <main className="sign-in">
      <h1 className="sign-in-title">Sign in to GitHub</h1>
      <p className="sign-in-text">Each project you make is a private repository on your GitHub.</p>
      <button type="button" className="button primary large" disabled={starting} onClick={signIn}>
        {starting && <LoaderCircle size={14} className="spin" />}
        Sign in with GitHub
      </button>
    </main>
  );
}
