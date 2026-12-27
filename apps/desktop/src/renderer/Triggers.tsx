import { ChartNoAxesColumn, Clock, GitPullRequest, Hash, Play, Plus, Trash2, Webhook, X, type LucideIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { anyPullRequest, NEXT_RUN, ruleText, type NewTrigger, type Trigger, type TriggerKind } from "../shared/triggers";
import { ownsSession, type ThreadInfo } from "../shared/types";
import { api } from "./api";
import { PrRulePill } from "./PrRule";
import { setTriggers, updateState } from "./queries";
import { Dropdown, type MenuEntry } from "./RightClickMenu";
import { newSchedule, nextText, SchedulePill, scheduleText } from "./Schedule";
import { IconAction } from "./settings/ProjectSettings";
import type { Shell } from "./shell";
import { TriggerIcon } from "./stateIcons";
import { Tip } from "./Tip";
import { DialogClose } from "./ui/DialogClose";
import { report } from "./ui/ErrorPopups";

/* What sends a session messages (docs/design.md, Triggers): a schedule, or its project's pull requests. Any session's, an agent's alike. */

const KINDS: Record<TriggerKind, { name: string; icon: LucideIcon }> = { schedule: { name: "Schedule", icon: Clock }, pull_request: { name: "PR changes", icon: GitPullRequest } };

/** What else will: named where it'll be added, nothing to pick yet (the user's calls, Dec 24: "leave placeholders for webhooks and slack"; Dec 26, Datadog too). */
const COMING: [string, LucideIcon][] = [["Slack", Hash], ["Datadog", ChartNoAxesColumn], ["Webhook", Webhook]];

/** Add trigger's entries, each `pick`ed as a new one: every day at now's time, or every pull request but drafts. */
export const newTriggerEntries = (pick: (trigger: NewTrigger) => void): MenuEntry[] => [
  { label: "Schedule", icon: <Clock size={14} />, run: () => pick({ kind: "schedule", schedule: newSchedule() }) },
  { label: "PR changes", icon: <GitPullRequest size={14} />, run: () => pick({ kind: "pull_request", rule: anyPullRequest() }) },
  ...COMING.map(([label, Icon]): MenuEntry => ({ label, icon: <Icon size={14} />, detail: "Coming soon", disabled: true, run: () => {} })),
];

/** When, in a few words: "Every day at 9:00 AM", "PRs into main". */
export const triggerText = (trigger: NewTrigger): string => (trigger.kind === "schedule" ? scheduleText(trigger.schedule) : ruleText(trigger.rule));

/** What changes when one runs: its schedule's picker, or its pull requests'. */
export function TriggerPill<T extends NewTrigger>({ trigger, onChange }: { trigger: T; onChange: (trigger: T) => void }) {
  if (trigger.kind === "schedule") return <SchedulePill schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />;
  return <PrRulePill rule={trigger.rule} onChange={(rule) => onChange({ ...trigger, rule })} />;
}

/** A box's +'s Add trigger ›, what's picked in it `pick`ed once its menu's shut and has let the focus go. */
export const addTriggerEntry = (pick: (trigger: NewTrigger) => void): MenuEntry => ({
  label: "Add trigger",
  icon: <TriggerIcon size={14} />,
  submenu: newTriggerEntries((trigger) => void window.setTimeout(() => pick(trigger))),
});

/** The task box's trigger, once one's picked in its +: its pill, and a × that takes it off. */
export function BoxTrigger({ trigger, onChange }: { trigger: NewTrigger; onChange: (trigger: NewTrigger | null) => void }) {
  return (
    <span className="box-trigger">
      <TriggerIcon size={14} aria-hidden />
      <TriggerPill trigger={trigger} onChange={onChange} />
      <Tip label="Remove trigger">
        <button type="button" className="icon-button small" aria-label="Remove trigger" onClick={() => onChange(null)}>
          <X size={12} />
        </button>
      </Tip>
    </span>
  );
}

/** How long typing rests before what's typed is saved (as it is when the field's left). */
const SAVE_AFTER = 500;

/** What a trigger says each time, typed under it: none, the app's words for it, which its placeholder gives. */
function Says({ trigger, onSave }: { trigger: Trigger; onSave: (text: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const latest = useRef({ typed, onSave });
  useEffect(() => {
    latest.current = { typed, onSave };
  });
  useEffect(() => {
    if (typed === null) return;
    const timer = window.setTimeout(() => latest.current.onSave(typed), SAVE_AFTER);
    return () => window.clearTimeout(timer);
  }, [typed]);
  // Its dialog closed as it's typed: saved then.
  useEffect(() => () => {
    if (latest.current.typed !== null) latest.current.onSave(latest.current.typed);
  }, []);
  const placeholder = trigger.kind === "schedule" ? NEXT_RUN : "Which pull request it is, and what happened to it";
  const leave = () => {
    if (typed !== null) onSave(typed);
    setTyped(null);
  };
  return <textarea className="input trigger-says" aria-label="Message" rows={1} placeholder={placeholder} value={typed ?? trigger.text ?? ""} onChange={(e) => setTyped(e.target.value)} onBlur={leave} />;
}

function TriggerRow({ trigger, onChange, onRemove, onRun }: { trigger: Trigger; onChange: (trigger: Trigger) => void; onRemove: () => void; onRun: () => void }) {
  const { name, icon: Icon } = KINDS[trigger.kind];
  const about = trigger.kind === "schedule" ? `Next: ${nextText(trigger.schedule)}` : "PRs opened from your sessions on this computer";
  return (
    <div className="setting trigger" data-trigger={trigger.kind}>
      <div className="trigger-head">
        <Icon size={14} />
        <span className="setting-label">
          <span className="setting-name">{name}</span>
          <span className="setting-about">{about}</span>
        </span>
        {trigger.kind === "schedule" && <IconAction label="Run now" onClick={onRun}><Play size={14} fill="currentColor" /></IconAction>}
        <IconAction label="Remove" onClick={onRemove}><Trash2 size={14} /></IconAction>
        <TriggerPill trigger={trigger} onChange={onChange} />
      </div>
      <Says trigger={trigger} onSave={(text) => text.trim() !== (trigger.text ?? "") && onChange({ ...trigger, text: text.trim() })} />
    </div>
  );
}

/** One more for a session. When it's next due is the main process's to say (main/triggers.ts). */
export function addTrigger(chat: Pick<ThreadInfo, "id" | "triggers">, asked: NewTrigger): void {
  const id = crypto.randomUUID();
  setTriggers(chat.id, [...(chat.triggers ?? []), asked.kind === "schedule" ? { id, kind: asked.kind, schedule: asked.schedule, nextAt: 0 } : { id, kind: asked.kind, rule: asked.rule, since: 0 }]);
}

/**
 * A session's triggers, over whatever page they were opened from (its row's ⋯ › Triggers…, its title bar's mark; the user's call, Dec
 * 26: "Triggers should be a new option in settings for a session"), each a row: what kind it is, when it's next due, what changes, runs and removes it, and
 * under them what it says. Each change is saved as it's made.
 */
export function TriggersDialog({ chat, onClose }: { chat: ThreadInfo; onClose: () => void }) {
  const done = useRef<HTMLButtonElement>(null);
  const triggers = chat.triggers ?? [];
  const save = (next: Trigger[]) => setTriggers(chat.id, next);
  const run = (id: string) => {
    onClose();
    void updateState(() => api.runTrigger(chat.id, id)).catch(report);
  };
  const rows: ReactNode[] = triggers.map((trigger) => (
    <TriggerRow
      key={trigger.id}
      trigger={trigger}
      onChange={(next) => save(triggers.map((t) => (t.id === trigger.id ? next : t)))}
      onRemove={() => save(triggers.filter((t) => t.id !== trigger.id))}
      onRun={() => run(trigger.id)}
    />
  ));
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className="alert triggers"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            done.current?.focus();
          }}
        >
          <Dialog.Title className="alert-title">Triggers</Dialog.Title>
          <Dialog.Description className="alert-description">Send “{chat.title}” a message by itself, while Void is open.</Dialog.Description>
          <div className="triggers-body">
            <div className="settings-card">
              {rows}
              <div className="setting">
                <Dropdown
                  align="start"
                  entries={newTriggerEntries((asked) => addTrigger(chat, asked))}
                  trigger={
                    <button type="button" className="button add-row">
                      <Plus size={14} />
                      Add trigger
                    </button>
                  }
                />
              </div>
            </div>
          </div>
          <div className="alert-buttons">
            <Dialog.Close ref={done} className="button primary">Done</Dialog.Close>
          </div>
          <Dialog.Close asChild><DialogClose /></Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A session's triggers' mark, wherever it's named (its board row, its title bar): its tooltip when each runs; clicked, them (TriggersDialog). None with none. */
export function TriggerMark({ chat, onOpen }: { chat: ThreadInfo; onOpen: (() => void) | undefined }) {
  if (!chat.triggers?.length) return null;
  const words = chat.triggers.map(triggerText);
  return (
    <Tip label={<>{words.map((text, i) => <span key={i} className="trigger-tip">{text}</span>)}</>}>
      <button type="button" className="row-button trigger-mark" aria-label="Triggers" aria-description={words.join(", ")} disabled={!onOpen} onClick={onOpen}>
        <TriggerIcon size={12} />
      </button>
    </Tip>
  );
}

/** Whether a session's triggers are the user's to change: its own or an agent's, not a side chat's. */
export const canTrigger = (chat: Pick<ThreadInfo, "creator" | "role">, accountId: string | undefined): boolean => ownsSession(chat, accountId) && chat.role === undefined;

/** The triggers open over the page, if any are (shell.ts triggersFor): gone with their session. */
export function Triggers({ shell }: { shell: Pick<Shell, "state" | "triggersFor" | "setTriggersFor"> }) {
  const chat = shell.state.threads.find((t) => t.id === shell.triggersFor && !t.archivedAt);
  return chat ? <TriggersDialog key={chat.id} chat={chat} onClose={() => shell.setTriggersFor(null)} /> : null;
}
