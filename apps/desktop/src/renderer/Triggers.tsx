import { Clock, Hash, Plus, Webhook } from "lucide-react";
import { useState, type ReactNode } from "react";
import { triggerWorks, type Trigger, type TriggerKind } from "../shared/bots";
import type { Bot } from "../shared/types";
import { changeBot } from "./queries";
import { Dropdown, MoreMenu, type MenuEntry } from "./RightClickMenu";
import { newSchedule, nextText, SchedulePill } from "./Schedule";

/** Each kind of trigger: its icon, and its name in Add trigger's menu. */
const KINDS: Record<TriggerKind, { label: string; icon: ReactNode }> = {
  schedule: { label: "Schedule", icon: <Clock size={14} /> },
  slack: { label: "Slack", icon: <Hash size={14} /> },
  webhook: { label: "Webhook", icon: <Webhook size={14} /> },
};
const isKind = (kind: string): kind is TriggerKind => Object.hasOwn(KINDS, kind);

function newTrigger(kind: TriggerKind): Trigger {
  const id = crypto.randomUUID();
  switch (kind) {
    case "schedule":
      // When it's next due is the main process's to say (main/bots.ts).
      return { id, kind, schedule: newSchedule(), message: "", nextAt: 0 };
    case "slack":
      return { id, kind, channel: "" };
    case "webhook":
      return { id, kind };
  }
}

/** A line of text in a trigger's row, on the row itself (no box), saved as it's left or on Enter. */
function LineField({ label, placeholder, value, onSave }: { label: string; placeholder: string; value: string; onSave: (value: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      className="trigger-field"
      aria-label={label}
      placeholder={placeholder}
      value={typed ?? value}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={() => {
        if (typed !== null && typed.trim() !== value) onSave(typed.trim());
        setTyped(null);
      }}
    />
  );
}

/** What a trigger's row says after its icon: when, and what it sends; for one that doesn't work yet, what it'd listen to. */
function TriggerWords({ trigger, onChange }: { trigger: Trigger; onChange: (trigger: Trigger) => void }) {
  switch (trigger.kind) {
    case "schedule":
      return (
        <>
          <SchedulePill schedule={trigger.schedule} onChange={(schedule) => onChange({ ...trigger, schedule })} />
          <LineField label="Message" placeholder="Message to send (optional)" value={trigger.message} onSave={(message) => onChange({ ...trigger, message })} />
          <span className="list-detail">Next: {nextText(trigger.schedule)}</span>
        </>
      );
    case "slack":
      return (
        <>
          <span className="label">When it’s mentioned in</span>
          <LineField label="Channel" placeholder="#channel" value={trigger.channel && `#${trigger.channel}`} onSave={(channel) => onChange({ ...trigger, channel: channel.replace(/^#+/, "") })} />
        </>
      );
    case "webhook":
      return <span className="label">When something’s sent to its address</span>;
  }
}

/**
 * What triggers a bot (docs/design.md, Triggers): anything that sends it a message, each starting a session of its own. A row
 * each, changed in place, its ⋯ to remove it, then Add trigger. Only schedules work: Slack's and a webhook's rows say they're
 * not connected.
 */
export function Triggers({ bot }: { bot: Bot }) {
  const { triggers } = bot;
  const save = (next: Trigger[]) => changeBot(bot.id, { triggers: next });
  const add: MenuEntry[] = Object.keys(KINDS).filter(isKind).map((kind) => ({ label: KINDS[kind].label, icon: KINDS[kind].icon, ...(!triggerWorks(kind) && { detail: "Not connected yet" }), run: () => save([...triggers, newTrigger(kind)]) }));
  return (
    <section className="triggers" aria-label="Triggers">
      <h2 className="triggers-head">Triggers</h2>
      {triggers.map((trigger) => (
        <div key={trigger.id} className="trigger" data-trigger={trigger.kind}>
          {KINDS[trigger.kind].icon}
          <TriggerWords trigger={trigger} onChange={(next) => save(triggers.map((t) => (t.id === next.id ? next : t)))} />
          {!triggerWorks(trigger.kind) && <span className="list-detail">Not connected yet</span>}
          <span className="row-buttons">
            <MoreMenu entries={[{ label: "Remove", key: "r", danger: true, run: () => save(triggers.filter((t) => t.id !== trigger.id)) }]} align="end" />
          </span>
        </div>
      ))}
      <Dropdown
        align="start"
        entries={add}
        trigger={
          <button type="button" className="button ghost small add-trigger">
            <Plus size={14} />
            Add trigger
          </button>
        }
      />
    </section>
  );
}
