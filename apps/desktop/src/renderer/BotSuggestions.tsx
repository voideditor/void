import { Check, Copy, Lightbulb, Sparkles, type LucideIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { Fragment, useRef, useState, type KeyboardEvent } from "react";
import type { RepoReviewer } from "../shared/types";
import { BOT_EXAMPLES } from "./botExamples";
import { makeTask } from "./boxTasks";
import type { Shell } from "./shell";
import { projectTarget } from "./target";
import { DialogClose } from "./ui/DialogClose";
import { report, showError } from "./ui/ErrorPopups";

declare module "react" {
  interface CSSProperties {
    "--part"?: number;
  }
}

/**
 * A bot's Instructions' suggestions (docs/design.md, A bot; the user's calls, Dec 18: "add suggestions ... like Create with
 * session and See examples ... in a good looking subtle way", then "above where the text starts ... without line between
 * with icon next to them ... the way grok build would do", then "make them only appear on hover or on active text ... fancy
 * left to right fade-in", "create with ai, examples should be text too", "transition in on active not on hover", "each
 * individual thing should fade in in groups not just one line"): text buttons right over its instructions' words, in their
 * column, as Notion's Add icon and Add cover are over a page's title: their icon and words in --muted, no border or fill, a
 * background only while pointed at; shown while the instructions are active (typed in), while they're pointed at
 * themselves, or while their dialog's open (data-open), faded in piece by piece (Parts; panels.css), out otherwise. Create with AI (Sparkles, the
 * app's mark for what an agent
 * does: Running's, a tool call's): a session in the bot's project, its first message asking its Main agent to write the
 * bot's instructions with you, and to save them to it once you're happy with them (set_reviewer_instructions), as Claude's
 * Create with Claude starts a chat. Examples: instructions to start from, in a dialog, to copy (BotExamples).
 */
export function BotSuggestions({ bot, shell }: { bot: RepoReviewer; shell: Shell }) {
  const [examples, setExamples] = useState(false);
  const createWithSession = () => {
    const target = projectTarget(bot.projectId);
    makeTask(shell, { target, send: null, files: [] }, target, { text: sessionAsk(bot), task: { title: "", visibility: "shared", kind: "run" } }).catch(report);
  };
  return (
    <div className="bot-suggestions" data-open={examples || undefined}>
      <button type="button" className="button ghost small" onClick={createWithSession}>
        <Parts icon={Sparkles} words="Create with AI" from={0} />
      </button>
      <button type="button" className="button ghost small" onClick={() => setExamples(true)}>
        <Parts icon={Lightbulb} words="Examples" from={4} />
      </button>
      {examples && <BotExamples onClose={() => setExamples(false)} />}
    </div>
  );
}

/**
 * A suggestion's icon, then its words, each a piece of its own that fades in on its own, numbered (--part) from `from` in
 * the order they come in, so the row comes in piece by piece, left to right (panels.css). Its words keep their spaces.
 */
function Parts({ icon: Icon, words, from }: { icon: LucideIcon; words: string; from: number }) {
  return (
    <>
      <Icon size={14} className="bot-suggestion-part" style={{ "--part": from }} />
      <span>
        {words.split(" ").map((word, i) => (
          <Fragment key={word}>
            {i > 0 && " "}
            <span className="bot-suggestion-part" style={{ "--part": from + 1 + i }}>
              {word}
            </span>
          </Fragment>
        ))}
      </span>
    </>
  );
}

/** The session's first message: the bot by its name, what it does, what's asked, and its instructions now, if it has any. */
function sessionAsk(bot: RepoReviewer): string {
  const now = bot.instructions.trim();
  return [
    `Help me write the instructions for the review bot “${bot.name}”. It checks each session's commits as the session finishes, against its instructions.`,
    "Look through this project to see what matters here, ask me what I want it to check, then draft them. Once I'm happy with them, save them to the bot with set_reviewer_instructions.",
    ...(now ? [`Its instructions now:\n\n${now}`] : []),
  ].join("\n\n");
}

/**
 * See examples: a dialog, as a template picker is (a short task of its own; its names listed at its left, the one picked's
 * at its right, what it checks in a line and its instructions; its button saying what it does: Supabase's, GitHub's license
 * picker), the first picked as it opens. Up and Down pick another, Escape or × closes it. Copy (Enter's) puts the one picked
 * on the clipboard, never in the bot's instructions (the user's call, Dec 18: "make the user copy the example and not
 * auto-put it in ... that way they feel like they own it"), Copied a moment after; closed after a copy, the bot's
 * instructions have the focus at their end, ready for it to be pasted.
 */
function BotExamples({ onClose }: { onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [copied, setCopied] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const picked = BOT_EXAMPLES[at] ?? BOT_EXAMPLES[0];
  const copy = () => {
    if (!picked) return;
    navigator.clipboard.writeText(picked.instructions).then(
      () => setCopied(at),
      (err: unknown) => showError("Couldn’t copy the example", err),
    );
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + BOT_EXAMPLES.length) % BOT_EXAMPLES.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      copy();
    }
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content
          className="alert bot-examples"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            list.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            if (copied === null) return;
            // Copied: its instructions ready for it, the caret at their end.
            e.preventDefault();
            const box = [...document.querySelectorAll<HTMLTextAreaElement>(".bot-page .bot-instructions-box")].find((el) => el.getClientRects().length > 0);
            box?.focus();
            box?.setSelectionRange(box.value.length, box.value.length);
          }}
        >
          <Dialog.Title className="alert-title">Examples</Dialog.Title>
          <Dialog.Description className="alert-description">Copy one, paste it into your instructions, then make it yours.</Dialog.Description>
          <div className="alert-body bot-examples-body">
            <div ref={list} className="bot-examples-list" role="listbox" aria-label="Examples" tabIndex={0} aria-activedescendant={`bot-example-${at}`} onKeyDown={keys}>
              {BOT_EXAMPLES.map((example, i) => (
                <div key={example.name} id={`bot-example-${i}`} className="bot-example" role="option" aria-selected={i === at} onClick={() => setAt(i)}>
                  {example.name}
                </div>
              ))}
            </div>
            <div className="bot-examples-preview" aria-live="polite">
              <p className="bot-examples-says">{picked?.says}</p>
              <p className="bot-examples-text">{picked?.instructions}</p>
            </div>
          </div>
          <div className="alert-buttons">
            <button type="button" className="button primary bot-examples-copy" onClick={copy}>
              {copied === at ? <Check size={14} /> : <Copy size={14} />}
              {copied === at ? "Copied" : "Copy"}
            </button>
          </div>
          <Dialog.Close asChild>
            <DialogClose />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
