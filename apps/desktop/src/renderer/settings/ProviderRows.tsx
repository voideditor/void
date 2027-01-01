import { Trash2, UserPlus } from "lucide-react";
import { offWords, type SUGGESTED } from "../../shared/providers";
import type { ProviderStatus } from "../../shared/types";
import { ProviderIcon } from "../ProviderIcon";
import { UsageLimits } from "../ui/UsageLimits";
import { IconAction } from "./ProjectSettings";
import { SignInButton, useSignIn } from "./SignIn";
import { SignInTerminal } from "./SignInTerminal";

/**
 * A provider connected: its logo, its name, whose account it is and how it's signed in by its name, and under it how much of
 * its plan's used, where it says; at its right, its trash (asked first), and for an agent that can have several, another
 * account's Sign in (`adds`), which goes on in a row under it. Lost since (signed out, say), it stays where it was (Andrew's
 * call, Dec 24: "just gets disabled instead of disappearing"), never faded (Mathew's call, Dec 31: "in place never
 * disabled"): its words say why, its Sign in rightmost, where signing in brings it back, its terminal under it where it signs
 * in in one. `title`: its name, and whose it is where there are several of its, as a link to its Sign in says it.
 */
export function ProviderRow({ provider, title, adds, onRemove }: { provider: ProviderStatus; title: string; adds: boolean; onRemove: () => void }) {
  const { id, name, off, usage } = provider;
  const again = useSignIn({ id, name });
  const another = useSignIn({ id, name, another: true });
  const signsIn = !!off && !!provider.agent && off !== "missing";
  return (
    <>
      <div className="setting provider-row" data-provider={id} data-agent={name} data-off={off} data-sign-in={signsIn ? title : undefined}>
        <span className="setting-label">
          <ProviderIcon provider={provider} />
          <span className="setting-name">{name}</span>
          <span className="setting-value provider-how">{[provider.account, provider.how].filter(Boolean).join(" · ")}</span>
          {off ? <span className="setting-about provider-off">{offWords(provider)}</span> : usage && <UsageLimits limits={usage} />}
        </span>
        {adds && <IconAction label="Add another account" busy={!!another.going} onClick={another.start}><UserPlus size={14} /></IconAction>}
        <IconAction label="Remove provider" onClick={onRemove}><Trash2 size={14} /></IconAction>
        {signsIn && <SignInButton {...again} />}
      </div>
      {again.going === "terminal" && <div className="connect"><SignInTerminal /></div>}
      {another.going && (
        <div className="setting provider-row">
          <span className="setting-label">
            <ProviderIcon provider={provider} />
            <span className="setting-name">{name}</span>
            <span className="setting-value">Another account</span>
            <span className="setting-about">Switch accounts in your browser first.</span>
          </span>
          <SignInButton {...another} />
        </div>
      )}
    </>
  );
}

/** Claude Code's and Codex's, till they're connected: what they're for, and Sign in. */
export function SuggestedRow({ agent: { id, name, account } }: { agent: (typeof SUGGESTED)[number] }) {
  const signIn = useSignIn({ id, name });
  return (
    <div className="setting provider-row" data-provider={id} data-sign-in={name}>
      <span className="setting-label">
        <ProviderIcon provider={{ id, name }} />
        <span className="setting-name">{name}</span>
        <span className="setting-about">Free with your {account} account.</span>
      </span>
      <SignInButton {...signIn} />
    </div>
  );
}
