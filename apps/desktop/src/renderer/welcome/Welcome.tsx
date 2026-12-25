import { useQuery } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type ComponentType, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { isEmptyScan, type ImportScan } from "../../shared/imports";
import type { CodeKind, SetupState } from "../../shared/types";
import { api, errorMessage } from "../api";
import { importScanQuery } from "../imports/ImportList";
import { useErrorPopup } from "../ui/ErrorPopups";
import { ImportStep } from "./ImportStep";
import { WelcomeFrame } from "./WelcomeFrame";

type Connect = ComponentType<{ onDone: () => void }>;
/** Step 3, AI connections: the Plugins page's ConnectStep, where the app's built with it. */
const connectStep = Object.values(import.meta.glob<{ ConnectStep: Connect }>("../plugins/ConnectStep.tsx")).at(0);

/**
 * The first step not done; null while that's not known yet (what's in other apps still being looked for, step 3 loading). Your
 * work with nothing to bring over is done unasked. GitHub isn't one: it's asked for where it's used (ConnectGitHub.tsx).
 */
function firstStep(state: SetupState, connect: Connect | null, scan: ImportScan | null | undefined) {
  if (!state.email) return "account";
  if (!state.importsDone) return scan ? "imports" : null;
  if (!connectStep || state.connectionsDone) return "done";
  return connect ? "connections" : null;
}

/** What's in other apps to bring over (Your work), looked for as getting started opens; null, nothing (or it couldn't look). */
function useScan(done: boolean): ImportScan | null | undefined {
  const scan = useQuery({ ...importScanQuery, enabled: !done });
  if (scan.isError) return null;
  if (!scan.data) return undefined;
  return isEmptyScan(scan.data) ? null : scan.data;
}

/** Getting started: a Void account, then your work in other apps, then AI connections; each step done skipped. */
export function Welcome({ state: first, onDone }: { state: SetupState; onDone: () => void }) {
  const [state, setState] = useState(first);
  const [Connect, setConnect] = useState<Connect | null>(null);
  useEffect(() => {
    if (!connectStep || first.connectionsDone) return;
    connectStep().then(
      (loaded) => setConnect(() => loaded.ConnectStep),
      // Not loaded, it's skipped this time rather than holding up the rest.
      () => setState((now) => ({ ...now, connectionsDone: true })),
    );
  }, [first.connectionsDone]);
  const scan = useScan(first.importsDone);
  const step = firstStep(state, Connect, scan);
  const [shown, setShown] = useState(step);
  const finishImports = () => void api.finishImports().then(setState, () => setState({ ...state, importsDone: true }));
  useEffect(() => {
    if (step === "done") void api.finishSetup().finally(onDone);
  }, [step, onDone]);
  // Nothing in other apps to bring over: Your work's done without showing.
  const nothing = !!state.email && !state.importsDone && scan === null;
  useEffect(() => {
    if (nothing) void api.finishImports().then(setState, () => setState((now) => ({ ...now, importsDone: true })));
  }, [nothing]);
  // From one screen to the next at once, as it's rendered: no transition, which drew the two over each other while it ran
  // (the user's call, Dec 21: "the previous and current page overlap in a buggy way"). Done, the last one stays.
  if (step !== "done" && step !== shown) setShown(step);

  return (
    <WelcomeFrame className="welcome">
      {shown === "account" && <AccountStep suggestedEmail={state.suggestedEmail} onSignedIn={setState} />}
      {shown === "imports" && scan && (
        <div className="welcome-connections">
          <ImportStep scan={scan} onDone={finishImports} />
        </div>
      )}
      {shown === "connections" && Connect && (
        <div className="welcome-connections">
          <Connect onDone={() => void api.finishConnections().then(setState, () => setState({ ...state, connectionsDone: true }))} />
        </div>
      )}
    </WelcomeFrame>
  );
}

function Step({ title, words, children }: { title: ReactNode; words?: string | undefined; children: ReactNode }) {
  return (
    <>
      <h1>{title}</h1>
      {words && <p>{words}</p>}
      {children}
    </>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { onSubmit: (event: FormEvent) => void; button: string; ready: boolean; links?: ReactNode };

function Field({ onSubmit, button, ready, links, ...input }: FieldProps) {
  return (
    <>
      <form className="welcome-form" onSubmit={onSubmit} noValidate>
        <input className="input large" aria-label={input.placeholder} autoFocus {...input} />
        <button type="submit" className="button primary large" disabled={!ready}>{button}</button>
      </form>
      {links && <div className="welcome-links">{links}</div>}
    </>
  );
}

type Form = "log in" | "sign up";
type AccountView = Form | "code" | "forgot" | "new password" | "google";

const FAILED: Record<AccountView, string> = {
  "log in": "Couldn’t log in",
  "sign up": "Couldn’t sign up",
  code: "Couldn’t check the code",
  forgot: "Couldn’t send the code",
  "new password": "Couldn’t set the password",
  google: "Couldn’t sign in with Google",
};

const FORMS = {
  "log in": { verb: "Log in", submit: "Continue", password: "current-password", other: "sign up", ask: "Don’t have an account? ", instead: "Sign up" },
  "sign up": { verb: "Sign up", submit: "Create account", password: "new-password", other: "log in", ask: "Already have an account? ", instead: "Log in" },
} as const;

/** The account step's fields, where it is, and what it does: each change of screen at once; what's sent waits while one's going. */
function useAccount(suggestedEmail: string | null, onSignedIn: (state: SetupState) => void) {
  // It opens on signing up; Log in, under the form.
  const [view, setView] = useState<AccountView>("sign up");
  // Where Back and Google's Cancel go back to.
  const [form, setForm] = useState<Form>("sign up");
  const [email, setEmail] = useState(suggestedEmail ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeKind, setCodeKind] = useState<CodeKind>("signup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, FAILED[view]);
  const go = (next: AccountView) => {
    setError(null);
    if (next === "sign up" || next === "log in") setForm(next);
    setView(next);
  };
  const run = (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void work()
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };
  const submit = (work: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault();
    run(work);
  };
  const askForCode = (kind: CodeKind) => {
    setCodeKind(kind);
    setCode("");
    go("code");
  };
  // Cancel ends Google's sign-in, which comes back cancelled (null): back to the form, quietly.
  const google = () => {
    const from = form;
    go("google");
    api.signInWithGoogle().then(
      (state) => (state ? onSignedIn(state) : go(from)),
      (err: unknown) => {
        setView(from);
        setError(errorMessage(err));
      },
    );
  };
  return { view, form, email, setEmail, address: email.trim(), password, setPassword, code, setCode, codeKind, busy, go, run, submit, askForCode, google, onSignedIn };
}
type Account = ReturnType<typeof useAccount>;

/** A new account's email is confirmed with a code emailed to it, as is a new password once it's forgotten. */
function AccountStep({ suggestedEmail, onSignedIn }: { suggestedEmail: string | null; onSignedIn: (state: SetupState) => void }) {
  const account = useAccount(suggestedEmail, onSignedIn);
  const { view } = account;
  if (view === "google") return <GoogleWaiting />;
  if (view === "log in" || view === "sign up") return <Entry account={account} form={view} />;
  return <OneField account={account} view={view} />;
}

function GoogleWaiting() {
  return (
    <Step title="Welcome to Void" words="Sign in with Google in your browser to continue.">
      <p className="waiting welcome-waiting"><LoaderCircle size={14} className="spin" />Waiting for Google</p>
      <div className="welcome-links"><button type="button" className="button ghost" onClick={() => void api.cancelGoogle()}>Cancel</button></div>
    </Step>
  );
}

/** Log in, or Sign up: with Google, or an email and a password. */
function Entry({ account, form }: { account: Account; form: Form }) {
  const { email, setEmail, address, password, setPassword, busy, go, submit, askForCode, google, onSignedIn } = account;
  const shape = FORMS[form];
  const enter = async () => {
    const result = form === "sign up" ? await api.signUp(address, password) : await api.signIn(address, password);
    // Signed in; else a code's been emailed to confirm the email.
    if (result?.confirm === false) onSignedIn(result.state);
    else askForCode("signup");
  };
  return (
    <Step title="Welcome to Void" words={`${shape.verb} to start working with sessions and Void agents.`}>
      <div className="welcome-column">
        <button type="button" className="button primary large" disabled={busy} onClick={google}><GoogleMark />Continue with Google</button>
        <div className="divider middle">or</div>
        <form className="welcome-column" onSubmit={submit(enter)} noValidate>
          <input className="input large" type="email" placeholder="Email" aria-label="Email" autoComplete="email" spellCheck={false} value={email} onChange={(event) => setEmail(event.target.value)} />
          <div className="welcome-row">
            <input className="input large" type="password" placeholder="Password" aria-label="Password" autoComplete={shape.password} value={password} onChange={(event) => setPassword(event.target.value)} />
            <button type="submit" className="button primary large" disabled={!isEmail(address) || !password || busy}>{shape.submit}</button>
          </div>
          {form === "log in" && <button type="button" className="link welcome-forgot" onClick={() => go("forgot")}>Forgot password?</button>}
        </form>
      </div>
      <p className="welcome-switch">
        {shape.ask}
        <button type="button" className="link" onClick={() => go(shape.other)}>{shape.instead}</button>
      </p>
    </Step>
  );
}

/** A step with one field: the code emailed, the email to send one to, or a new password. */
function OneField({ account, view }: { account: Account; view: "code" | "forgot" | "new password" }) {
  const { form, email, setEmail, address, password, setPassword, code, setCode, codeKind, busy, go, run, submit, askForCode, onSignedIn } = account;
  const back = (to: AccountView) => <button type="button" className="button ghost" onClick={() => go(to)}>Back</button>;
  const verify = async () => {
    const state = await api.verifyCode(address, code, codeKind);
    setPassword("");
    if (codeKind === "recovery") go("new password");
    else onSignedIn(state);
  };
  const send = async () => {
    await api.forgotPassword(address);
    askForCode("recovery");
  };
  const resend = <button type="button" className="button ghost" disabled={busy} onClick={() => run(() => api.resendCode(address, codeKind))}>Send it again</button>;
  const steps: Record<typeof view, { title: string; words?: string; field: FieldProps }> = {
    code: {
      title: "Check your email",
      words: `A code is on its way to ${address}.`,
      field: { onSubmit: submit(verify), button: "Continue", ready: code.trim().length >= 6 && !busy, links: <>{resend}{back(codeKind === "recovery" ? "forgot" : form)}</>, inputMode: "numeric", autoComplete: "one-time-code", placeholder: "Code", value: code, onChange: (event) => setCode(event.target.value) },
    },
    forgot: {
      title: "Forgot your password?",
      words: "We’ll email you a code to choose a new one with.",
      field: { onSubmit: submit(send), button: "Send code", ready: isEmail(address) && !busy, links: back("log in"), type: "email", placeholder: "Email", autoComplete: "email", spellCheck: false, value: email, onChange: (event) => setEmail(event.target.value) },
    },
    "new password": {
      title: "Choose a new password",
      field: { onSubmit: submit(async () => onSignedIn(await api.newPassword(password))), button: "Continue", ready: !!password && !busy, type: "password", placeholder: "New password", autoComplete: "new-password", value: password, onChange: (event) => setPassword(event.target.value) },
    },
  };
  const { title, words, field } = steps[view];
  return <Step title={title} words={words}><Field {...field} /></Step>;
}

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function GoogleMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
