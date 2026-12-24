import { Clock, GitPullRequest, Hash, Plus, Webhook } from "lucide-react";
import { useState } from "react";
import type { Bot, Trigger } from "../shared/types";
import { changeBot } from "./queries";
import { Dropdown, MoreMenu, type MenuEntry } from "./RightClickMenu";
import { newSchedule, nextText, SchedulePill } from "./Schedule";

/**
 * What else will send a bot messages: named where it'll be added, nothing to pick yet (the user's calls, Dec 24: "leave
 * placeholders for webhooks and slack"; "as a trigger add PR Changes and Coming soon").
 */
const COMING: MenuEntry[] = [
  { label: "PR changes", icon: <GitPullRequest size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
  { label: "Slack", icon: <Hash size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
  { label: "Webhook", icon: <Webhook size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
];

/** What a schedule sends, typed on its row (no box), saved as it's left or on Enter. */
function MessageField({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      className="trigger-field"
      aria-label="Message"
      placeholder="Message to send (optional)"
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

/**
 * What triggers a bot (docs/design.md, Triggers): what sends its session a message. A row each, changed in place, its ⋯ to
 * remove it, then Add trigger: a schedule, the only kind there is yet.
 */
export function Triggers({ bot }: { bot: Bot }) {
  const { triggers } = bot;
  const save = (next: Trigger[]) => changeBot(bot.id, { triggers: next });
  // When it's next due is the main process's to say (main/bots.ts).
  const add = () => save([...triggers, { id: crypto.randomUUID(), kind: "schedule", schedule: newSchedule(), message: "", nextAt: 0 }]);
  return (
    <section className="triggers" aria-label="Triggers">
      <h2 className="setup-head">Triggers</h2>
      {triggers.map((trigger) => {
        const change = (to: Partial<Trigger>) => save(triggers.map((t) => (t.id === trigger.id ? { ...t, ...to } : t)));
        return (
          <div key={trigger.id} className="trigger" data-trigger={trigger.kind}>
            <Clock size={14} />
            <SchedulePill schedule={trigger.schedule} onChange={(schedule) => change({ schedule })} />
            <MessageField value={trigger.message} onSave={(message) => change({ message })} />
            <span className="list-detail">Next: {nextText(trigger.schedule)}</span>
            <span className="row-buttons">
              <MoreMenu entries={[{ label: "Remove", key: "r", danger: true, run: () => save(triggers.filter((t) => t.id !== trigger.id)) }]} align="end" />
            </span>
          </div>
        );
      })}
      <Dropdown
        align="start"
        entries={[{ label: "Schedule", icon: <Clock size={14} />, run: add }, ...COMING]}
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
