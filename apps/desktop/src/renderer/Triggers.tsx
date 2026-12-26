import { Clock, GitPullRequest, Hash, Plus, Trash2, Webhook } from "lucide-react";
import type { Bot, Trigger } from "../shared/types";
import { changeBot } from "./queries";
import { Dropdown, type MenuEntry } from "./RightClickMenu";
import { newSchedule, nextText, SchedulePill } from "./Schedule";
import { IconAction } from "./settings/ProjectSettings";

/**
 * What else will send a bot messages: named where it'll be added, nothing to pick yet (the user's calls, Dec 24: "leave
 * placeholders for webhooks and slack"; "as a trigger add PR Changes and Coming soon").
 */
const COMING: MenuEntry[] = [
  { label: "PR changes", icon: <GitPullRequest size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
  { label: "Slack", icon: <Hash size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
  { label: "Webhook", icon: <Webhook size={14} />, detail: "Coming soon", disabled: true, run: () => {} },
];

/**
 * What triggers a bot (docs/design.md, Triggers): what adds a message to its session. A setting each, as Settings has them: what
 * kind it is, when it's next due under it, and at its right what changes it and what removes it, all of it there pointed at or
 * not (the user's call, Dec 25: "why does the Next: ... disappear on hover"). Then Add trigger: a schedule, the only kind yet.
 */
export function Triggers({ bot }: { bot: Bot }) {
  const { triggers } = bot;
  const save = (next: Trigger[]) => changeBot(bot.id, { triggers: next });
  // When it's next due is the main process's to say (main/bots.ts).
  const add = () => save([...triggers, { id: crypto.randomUUID(), kind: "schedule", schedule: newSchedule(), nextAt: 0 }]);
  return (
    <section aria-label="Triggers">
      <h3 className="bot-settings-head">Triggers</h3>
      <div className="settings-card">
        {triggers.map((trigger) => (
          <div key={trigger.id} className="setting trigger" data-trigger={trigger.kind}>
            <Clock size={14} />
            <span className="setting-label">
              <span className="setting-name">Schedule</span>
              <span className="setting-about">Next: {nextText(trigger.schedule)}</span>
            </span>
            <IconAction label="Remove" onClick={() => save(triggers.filter((t) => t.id !== trigger.id))}>
              <Trash2 size={14} />
            </IconAction>
            <SchedulePill schedule={trigger.schedule} onChange={(schedule) => save(triggers.map((t) => (t.id === trigger.id ? { ...t, schedule } : t)))} />
          </div>
        ))}
        <div className="setting">
          <Dropdown
            align="start"
            entries={[{ label: "Schedule", icon: <Clock size={14} />, run: add }, ...COMING]}
            trigger={
              <button type="button" className="button add-row">
                <Plus size={14} />
                Add trigger
              </button>
            }
          />
        </div>
      </div>
    </section>
  );
}
