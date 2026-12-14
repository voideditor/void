import { useQuery } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { AlertDialog } from "radix-ui";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { GitHubAccount } from "../shared/types";
import { api, on } from "./api";
import { accountQuery, linkedQuery, queryClient } from "./queries";
import { showError } from "./ui/ErrorPopups";
import { GitHubMark } from "./ui/GitHubMark";

/**
 * GitHub, asked for only where it's used, and only what's used there (docs/design.md, Connect GitHub): the GitHub CLI on this Mac
 * (agents push and open pull requests with it; new projects' repositories are made with it), all a moment here needs; and the
 * GitHub account linked to the Void account (cloud PR reviewers find whose pull requests are whose by it), the same account,
 * asked for only by what runs in the cloud.
 */

/** The GitHub CLI as it is (undefined till it's read): connected once it's signed in. */
export function useGitHub() {
  const cli = useQuery(accountQuery).data;
  return { cli, connected: !!cli?.signedIn, known: !!cli };
}

type Code = { code: string; url: string };
/** The dialog's step: why it asks; the CLI to install; its code to enter on GitHub; Void to authorize there; two accounts. `both`: the code and authorizing both asked, numbered. */
type Step =
  | { kind: "ask"; why: string }
  | { kind: "install" }
  | { kind: "code"; code: Code | null; both: boolean }
  | { kind: "authorize"; both: boolean }
  | { kind: "accounts"; cli: string; linked: string };

/** What's asked for: the GitHub CLI signed in (all a moment here needs); `link`, the Void account's GitHub linked too (cloud PR reviewers). */
type Need = "cli" | "link";
/** Resolves true once what's needed is connected, at once if it is; with `why`, the dialog asks first, saying it. */
type Connect = (why?: string, need?: Need) => Promise<boolean>;
const ConnectContext = createContext<Connect>(async () => false);
const OpenContext = createContext(false);
export const useConnectGitHub = () => useContext(ConnectContext);
/** The dialog's open: the browser, a view drawn over the app, hides meanwhile. */
export const useConnectingGitHub = () => useContext(OpenContext);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const cliNow = () => queryClient.fetchQuery({ ...accountQuery, staleTime: 0 });
/** The account's GitHub as known; undefined when Void's servers can't say, and then nothing waits on it. */
const linkedNow = (): Promise<string | null | undefined> => queryClient.ensureQueryData(linkedQuery).catch((): undefined => {});

/** The CLI signed in, its code shown meanwhile. */
async function signedIn(cli: GitHubAccount, both: boolean, show: (step: Step) => void): Promise<GitHubAccount> {
  if (cli.signedIn) return cli;
  show({ kind: "code", code: null, both });
  const next = await api.signInToGitHub();
  queryClient.setQueryData(accountQuery.queryKey, next);
  return next;
}

/** The account's GitHub as `need` asks: null, to link (`relink`, again); undefined, not asked for (or Void's servers can't say). */
async function linkedFor(need: Need, relink: boolean): Promise<string | null | undefined> {
  if (need === "cli") return undefined;
  return relink ? null : linkedNow();
}

/** The account linked (`known` unless null), in the browser meanwhile: its login; null, cancelled. */
async function linked(known: string | null | undefined, both: boolean, show: (step: Step) => void): Promise<string | null | undefined> {
  if (known !== null) return known;
  show({ kind: "authorize", both });
  const login = await api.connectGitHub();
  if (login) queryClient.setQueryData(linkedQuery.queryKey, login);
  return login;
}

function useConnecting() {
  const [step, setStep] = useState<Step | null>(null);
  const settle = useRef<((done: boolean) => void) | null>(null);
  const need = useRef<Need>("cli");
  // Each going through the steps: one cancelled, or another begun, has what it waited on dropped.
  const run = useRef(0);
  useEffect(() => on("github:code", (code, url) => setStep((now) => (now?.kind === "code" ? { ...now, code: { code, url } } : now))), []);
  const finish = useCallback((done: boolean) => {
    run.current++;
    settle.current?.(done);
    settle.current = null;
    setStep(null);
  }, []);
  /** Each step not done yet, in turn; `relink`, the account linked again (another, picked on GitHub's page). */
  const steps = useCallback(
    async (relink = false) => {
      const id = ++run.current;
      const live = () => id === run.current;
      const show = (next: Step) => {
        if (live()) setStep(next);
      };
      try {
        const cli = await cliNow();
        if (!cli.gh) return show({ kind: "install" });
        const known = await linkedFor(need.current, relink);
        const both = !cli.signedIn && known === null;
        const account = await signedIn(cli, both, show);
        const login = live() ? await linked(known, both, show) : undefined;
        if (!live()) return;
        if (login === null) return finish(false);
        if (login && account.login && !same(login, account.login)) return show({ kind: "accounts", cli: account.login, linked: login });
        finish(true);
      } catch (err) {
        if (!live()) return;
        showError("Couldn’t connect GitHub", err);
        finish(false);
      }
    },
    [finish],
  );
  const connect = useCallback<Connect>(
    async (why, want = "cli") => {
      // Connected as last read: at once (what asked goes on with nothing waiting), the CLI read again for next time.
      if (queryClient.getQueryData(accountQuery.queryKey)?.signedIn && (want === "cli" || typeof queryClient.getQueryData(linkedQuery.queryKey) === "string")) {
        void queryClient.refetchQueries({ queryKey: accountQuery.queryKey });
        return true;
      }
      const [cli, known] = await Promise.all([cliNow().catch(() => null), linkedFor(want, false)]);
      if (cli?.signedIn && known !== null) return true;
      return new Promise<boolean>((resolve) => {
        settle.current?.(false);
        settle.current = resolve;
        need.current = want;
        if (why) setStep({ kind: "ask", why });
        else void steps();
      });
    },
    [steps],
  );
  // Cancel, or Escape: what's going in the browser stops; two accounts, it stays as it is, connected.
  const cancel = () => {
    if (step?.kind === "code") void api.cancelGitHubSignIn();
    if (step?.kind === "authorize") void api.cancelGitHub();
    finish(step?.kind === "accounts");
  };
  return { step, connect, cancel, go: () => void steps(), relink: () => void steps(true), keep: () => finish(true) };
}
type Connecting = ReturnType<typeof useConnecting>;

/** Connect GitHub: a dialog over the app, the steps it needs one after another, then the action that asked goes on. */
export function ConnectGitHubProvider({ children }: { children: ReactNode }) {
  const connecting = useConnecting();
  const { step, connect, cancel } = connecting;
  return (
    <ConnectContext.Provider value={connect}>
      <OpenContext.Provider value={step !== null}>{children}</OpenContext.Provider>
      <AlertDialog.Root open={step !== null} onOpenChange={(open) => !open && cancel()}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay alert-overlay" />
          <AlertDialog.Content className="alert">
            <AlertDialog.Title className="alert-title">Connect GitHub</AlertDialog.Title>
            {step && <StepView step={step} connecting={connecting} />}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConnectContext.Provider>
  );
}

const numbered = (both: boolean, n: number, words: string) => (both ? `${n} of 2 · ${words}` : words);

function copyAndOpen({ code, url }: Code) {
  void navigator.clipboard.writeText(code).catch(() => {});
  void api.openExternal(url).catch((err: unknown) => showError("Couldn’t open GitHub", err));
}

function StepView({ step, connecting: { go, relink, keep } }: { step: Step; connecting: Connecting }) {
  const cancel = <AlertDialog.Cancel className="button">Cancel</AlertDialog.Cancel>;
  switch (step.kind) {
    case "ask":
      return <Words words={step.why}>{cancel}<button type="button" className="button primary" onClick={go}><GitHubMark />Connect GitHub</button></Words>;
    case "install":
      return (
        <Words words="Void connects to GitHub through the GitHub CLI, which isn’t installed. Install it, then try again." body={<code className="code">brew install gh</code>}>
          {cancel}<button type="button" className="button primary" onClick={go}>Try again</button>
        </Words>
      );
    case "code": {
      const { code } = step;
      const body = <><p className="device-code">{code?.code}</p><Waiting words="Waiting for you to approve it" /></>;
      return (
        <Words words={numbered(step.both, 1, "Enter this code on GitHub")} body={body}>
          {cancel}<button type="button" className="button primary" disabled={!code} onClick={() => code && copyAndOpen(code)}>Copy code and open GitHub</button>
        </Words>
      );
    }
    case "authorize":
      return (
        <Words words={numbered(step.both, 2, "Authorize Void on GitHub so we can listen to PRs.")} body={<Waiting words="Waiting for GitHub" />}>
          {cancel}<button type="button" className="button primary" onClick={() => void api.reopenSignIn()}>Open GitHub</button>
        </Words>
      );
    case "accounts":
      return (
        <Words words={`Your pull requests open as @${step.cli}, but Void has @${step.linked}, so reviewers won’t see them.`}>
          <button type="button" className="button" onClick={keep}>Keep @{step.linked}</button>
          <button type="button" className="button primary" onClick={relink}>Use @{step.cli}</button>
        </Words>
      );
  }
}

/** A step's words, what it shows under them, then its buttons at the right (docs/design.md, Dialog). */
function Words({ words, body, children }: { words: string; body?: ReactNode; children: ReactNode }) {
  return (
    <>
      <AlertDialog.Description className="alert-description">{words}</AlertDialog.Description>
      {body && <div className="alert-body">{body}</div>}
      <div className="alert-buttons">{children}</div>
    </>
  );
}

function Waiting({ words }: { words: string }) {
  return <p className="waiting"><LoaderCircle size={14} className="spin" />{words}</p>;
}

/** Why a moment asks for GitHub (docs/design.md, Connect GitHub). */
export const WHY = {
  createPr: "We need access so the agent can open this task’s pull request.",
  mergePr: "We need access so the agent can merge this task’s pull request.",
  newRepo: (name: string) => `We’ll make a new private ${name} repository on your GitHub.`,
};
