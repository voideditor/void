import { useQuery } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { siGithub } from "simple-icons";
import type { CodeKind, GitHubAccount, SetupState } from "../../shared/types";
import { api, errorMessage } from "../api";
import { useErrorPopup } from "../ui/ErrorPopups";
import { accountQuery } from "../queries";
import { useGitHubSignIn } from "../SignIn";
import { drawHalftone } from "./halftone";
import "../SignIn.css";
import "./Welcome.css";

type Connect = ComponentType<{ onDone: () => void }>;
/** Step 3, AI connections: the Plugins page's ConnectStep, where the app's built with it. */
const connectStep = Object.values(import.meta.glob<{ ConnectStep: Connect }>("../plugins/ConnectStep.tsx")).at(0);

/** The first step not done; null while that's not known yet (GitHub's account, or step 3, loading). */
function firstStep(state: SetupState, github: GitHubAccount | undefined, connect: Connect | null) {
  if (!state.email) return "account";
  if (!github) return null;
  if (!github.signedIn) return "github";
  if (!connectStep || state.connectionsDone) return "done";
  return connect ? "connections" : null;
}

/** Getting started: 1, a Void account; 2, GitHub; 3, AI connections; each step done skipped. */
export function Welcome({ state: first, onDone }: { state: SetupState; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLElement>(null);
  const [state, setState] = useState(first);
  const github = useQuery(accountQuery).data;
  const [Connect, setConnect] = useState<Connect | null>(null);
  useEffect(() => {
    if (!connectStep || first.connectionsDone) return;
    connectStep().then(
      (loaded) => setConnect(() => loaded.ConnectStep),
      // Not loaded, it's skipped this time rather than holding up the rest.
      () => setState((now) => ({ ...now, connectionsDone: true })),
    );
  }, [first.connectionsDone]);
  const step = firstStep(state, github, Connect);
  const [shown, setShown] = useState(step);
  useEffect(() => {
    if (step === "done") void api.finishSetup().finally(onDone);
  }, [step, onDone]);
  useEffect(() => {
    if (step !== "done" && step !== shown) fade(() => setShown(step));
  }, [step, shown]);

  // Drawn before it's first shown, and again as the window's resized or the theme's colors (its inks) change.
  useLayoutEffect(() => {
    const el = root.current;
    const canvas = art.current;
    if (!el || !canvas) return;
    let drawn = "";
    let frame = 0;
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const draw = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio;
      if (drawn === `${w}×${h}@${dpr} ${scheme.matches}`) return;
      drawn = `${w}×${h}@${dpr} ${scheme.matches}`;
      drawHalftone(canvas, { w, h, dpr, copyRight: copy.current?.getBoundingClientRect().right ?? 0 });
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const resized = new ResizeObserver(later);
    resized.observe(el);
    scheme.addEventListener("change", later);
    return () => {
      resized.disconnect();
      scheme.removeEventListener("change", later);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={root} className="welcome">
      <div className="titlebar" />
      <canvas ref={art} className="welcome-art" aria-hidden />
      <main ref={copy} className="welcome-copy">
        {shown === "account" && <AccountStep suggestedEmail={state.suggestedEmail} onSignedIn={setState} />}
        {shown === "github" && github && <GitHubStep account={github} />}
        {shown === "connections" && Connect && (
          <div className="welcome-connections">
            <Connect onDone={() => void api.finishConnections().then(setState, () => setState({ ...state, connectionsDone: true }))} />
          </div>
        )}
      </main>
    </div>
  );
}

/** The screen before fades out, then the next in (Welcome.css). */
function fade(change: () => void) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) change();
  // Another begun before it's done skips it, the change still made.
  else document.startViewTransition(() => flushSync(change)).ready.catch(() => {});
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

/** The account step's fields, where it is, and what it does: each change of screen fades; what's sent waits while one's going. */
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
  const go = (next: AccountView) =>
    fade(() => {
      setError(null);
      if (next === "sign up" || next === "log in") setForm(next);
      setView(next);
    });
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
      (err: unknown) =>
        fade(() => {
          setView(from);
          setError(errorMessage(err));
        }),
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
      <p className="sign-in-waiting welcome-waiting"><LoaderCircle size={14} className="spin" />Waiting for Google</p>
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
    <Step title="Welcome to Void" words={`${shape.verb} to start working with specs, swarms, and dispatch agents.`}>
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

/** GitHub's mark (Simple Icons, CC0), in the button's own color. */
function GitHubMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d={siGithub.path} />
    </svg>
  );
}

function GitHubStep({ account }: { account: GitHubAccount }) {
  const { starting, code, signIn, cancel, copyAndOpen, retry } = useGitHubSignIn();
  const yourGitHub = <>Your<br />GitHub</>;
  if (!account.gh) {
    return (
      <Step title={yourGitHub} words="Void signs in with the GitHub CLI, which isn’t installed. Install it, then try again.">
        <code className="sign-in-command welcome-command">brew install gh</code>
        <div className="welcome-links"><button type="button" className="button large" onClick={retry}>Try again</button></div>
      </Step>
    );
  }
  if (code) {
    return (
      <Step title="Enter this code on GitHub">
        <p className="sign-in-code welcome-code">{code.code}</p>
        <div className="welcome-links">
          <button type="button" className="button primary large" onClick={() => copyAndOpen(code)}>Copy code and open GitHub</button>
          <button type="button" className="button ghost large" onClick={cancel}>Cancel</button>
        </div>
        <p className="sign-in-waiting welcome-waiting"><LoaderCircle size={14} className="spin" />Waiting for you to approve it</p>
      </Step>
    );
  }
  return (
    <Step title={yourGitHub} words="We only use this to listen to your PRs and help set up any new projects.">
      <div className="welcome-links welcome-actions">
        <button type="button" className="button primary large" disabled={starting} onClick={signIn}>{starting ? <LoaderCircle size={14} className="spin" /> : <GitHubMark />}Sign in with GitHub</button>
      </div>
    </Step>
  );
}
