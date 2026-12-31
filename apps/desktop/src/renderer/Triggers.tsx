import { Webhook, X } from "lucide-react";
import { Fragment } from "react";
import { nextRun } from "../shared/schedule";
import { ruleText, type NewTrigger, type Trigger } from "../shared/triggers";
import { ownsSession, type Schedule, type ThreadInfo } from "../shared/types";
import { useNow } from "./clock";
import type { Align } from "./popups";
import { setTriggers, useAppState } from "./queries";
import { Dropdown, type MenuEntry } from "./RightClickMenu";
import { ScheduleFields, SchedulePill } from "./Schedule";
import { nextWords, scheduleText } from "./scheduleWords";
import { ScheduleIcon } from "./stateIcons";
import { Tip } from "./Tip";
import { TriggerButton, TriggerSign } from "./ui/TriggerButton";

/**
 * What a session runs on by itself (docs/design.md, Triggers): a schedule, any session's or agent's alike, set in one place, Schedule,
 * that opens its fields right there (Mathew's calls, Dec 31: "no nested hierarchy in menu, it should just say Schedule instead of
 * Triggers"). Only PR bots run on pull requests ("triggers for running after PR shouldn't exist in sessions"): a session's pull request
 * triggers of before then aren't run or shown, but kept as they are.
 */

/** As many as a session can have (main/triggers.ts). */
const MOST = 20;
/** A session's mark's tooltip and name, its Schedule's in its menus. */
const SCHEDULE = "Schedule";

type Scheduled = Trigger & { kind: "schedule" };
/** A session's schedules: those of its triggers that run. */
export const schedulesOf = (triggers: readonly Trigger[] | null | undefined): Scheduled[] => (triggers ?? []).filter((t): t is Scheduled => t.kind === "schedule");

/** When, in a few words: "Every day at 9:00 AM", "PRs into main". */
export const triggerText = (trigger: NewTrigger): string => (trigger.kind === "schedule" ? scheduleText(trigger.schedule) : ruleText(trigger.rule));

/** The same within a sentence: "every day at 9:00 AM", "on PRs into main". */
export const triggerPhrase = (trigger: NewTrigger): string => {
  const said = triggerText(trigger).replace(/^(?:Every|Weekdays|Weekends|All)\b/, (word) => word.toLowerCase());
  return trigger.kind === "schedule" ? said : `on ${said}`;
};

/**
 * A schedule as it'll be saved, set at `now` (main/triggers.ts keptTrigger, which has the last word): one changed counts from now, next
 * due by that; one as it was is as it was. So what's shown at once is what comes back.
 */
function kept(id: string, schedule: Schedule, was: Scheduled | undefined, now: number): Scheduled {
  const { from: _, ...asked } = schedule;
  if (was) {
    const { from: __, ...before } = was.schedule;
    if (JSON.stringify(before) === JSON.stringify(asked)) return was;
  }
  const set = { ...asked, from: now };
  return { id, ...(was?.text && { text: was.text }), kind: "schedule", schedule: set, nextAt: nextRun(set, now) };
}

/** When a schedule next runs, in words, from `now`: the time it's saved with, or with none yet (the box's), the one it'll have. */
const nextOf = (schedule: Schedule, nextAt: number | undefined, now: number) => nextWords(nextAt !== undefined && nextAt > now ? nextAt : nextRun({ ...schedule, from: schedule.from ?? now }, now), now);

/**
 * A session's schedule, in its menus (its mark's, Schedule in its row's, its chat's +): its fields, each change saved as it's made, when
 * it next runs under them; with none, How often at Never, a way picked making one. Several (an agent's), each its own, a line between.
 * Its pull request triggers of before Dec 31 go on being kept, as they were.
 */
function SessionSchedule({ chatId }: { chatId: string }) {
  const now = useNow();
  const all = useAppState()?.threads.find((t) => t.id === chatId)?.triggers ?? [];
  const schedules = schedulesOf(all);
  const save = (next: Trigger[]) => setTriggers(chatId, next.slice(0, MOST));
  const change = (was: Scheduled | null, to: Schedule | null) => {
    if (was) save(to ? all.map((one) => (one.id === was.id ? kept(was.id, to, was, Date.now()) : one)) : all.filter((one) => one.id !== was.id));
    else if (to) save([...all, kept(crypto.randomUUID(), to, undefined, Date.now())]);
  };
  // The first in one place, made or not: its fields as they were picked (Custom, from Never) as it's made.
  const shown: (Scheduled | null)[] = schedules.length > 0 ? schedules : [null];
  return (
    <div className="schedules">
      {shown.map((one, i) => (
        <Fragment key={i === 0 ? "first" : one?.id}>
          {i > 0 && <div role="separator" className="menu-separator" />}
          <ScheduleFields schedule={one?.schedule ?? null} next={one ? `Next run ${nextOf(one.schedule, one.nextAt, now)}` : undefined} onChange={(to) => change(one, to)} />
        </Fragment>
      ))}
    </div>
  );
}

/** A session's Schedule, in its row's menu (S) and its chat's +: what it opens is its schedule's fields, right there in the menu. */
export const scheduleEntry = (chat: Pick<ThreadInfo, "id">, key?: string): MenuEntry => ({
  label: SCHEDULE,
  ...(key ? { key } : { icon: <ScheduleIcon size={14} /> }),
  opens: <SessionSchedule chatId={chat.id} />,
});

/** What's coming to set a session off by itself besides its schedule, said as it was before Dec 31. */
const COMING = "Slack, Datadog and webhooks are coming soon.";

/**
 * A session's Triggers, beside its Schedule wherever that is (its row's menu, T; its chat's + and the box's): what sets it off besides
 * the clock, nothing to set yet, so what it opens in the menu's place says what's coming, a quiet line (Mathew's call, Dec 31: "the
 * triggers thing for sessions should still exist but be different from schedule, and they should just say coming soon"). Never pull
 * requests: those are PR bots'.
 */
export const triggersEntry = (key?: string): MenuEntry => ({
  label: "Triggers",
  ...(key ? { key } : { icon: <Webhook size={14} /> }),
  opens: (
    <div className="menu-item empty">
      <span className="label">{COMING}</span>
    </div>
  ),
});

/** The box's, for the session it makes: when it'll run, "Starts when sent, then tomorrow at 9:00 AM". */
const boxNext = (schedule: Schedule, now: number) => `Starts when sent, then ${nextOf(schedule, undefined, now)}`;

/** The task box's schedule's fields: its own, for the session it makes (none to start: Never). */
function BoxScheduleFields({ trigger, onChange }: { trigger: NewTrigger | null; onChange: (trigger: NewTrigger | null) => void }) {
  const now = useNow();
  const schedule = trigger?.kind === "schedule" ? trigger.schedule : null;
  return <ScheduleFields schedule={schedule} next={schedule ? boxNext(schedule, now) : undefined} onChange={(to) => onChange(to && { kind: "schedule", schedule: to })} />;
}

/** The task box's Schedule, in its +: the schedule of the session it makes, its fields right there. One a box. */
export const boxScheduleEntry = (trigger: NewTrigger | null, onChange: (trigger: NewTrigger | null) => void): MenuEntry => ({
  label: SCHEDULE,
  icon: <ScheduleIcon size={14} />,
  opens: <BoxScheduleFields trigger={trigger} onChange={onChange} />,
});

/** The task box's schedule, once one's picked in its + (boxScheduleEntry): its icon, its pill, and a × that takes it off. */
export function BoxTrigger({ trigger, onChange }: { trigger: NewTrigger; onChange: (trigger: NewTrigger | null) => void }) {
  const now = useNow();
  if (trigger.kind !== "schedule") return null;
  return (
    <span className="box-trigger">
      <ScheduleIcon size={14} aria-hidden />
      <SchedulePill schedule={trigger.schedule} next={boxNext(trigger.schedule, now)} onChange={(to) => onChange(to && { ...trigger, schedule: to })} />
      <Tip label="Remove schedule">
        <button type="button" className="icon-button small" aria-label="Remove schedule" onClick={() => onChange(null)}>
          <X size={12} />
        </button>
      </Tip>
    </span>
  );
}

/**
 * A session's schedule's mark, wherever it's named (its board row, its title bar), only with one: its icon, its tooltip Schedule, when it
 * runs said to a screen reader; clicked, its schedule's fields, if they're yours to change (`canChange`).
 */
export function TriggerMark({ chat, canChange, align = "start" }: { chat: ThreadInfo; canChange: boolean; align?: Align }) {
  const schedules = schedulesOf(chat.triggers);
  if (schedules.length === 0) return null;
  const words = schedules.map(triggerText).join(", ");
  const icon = <ScheduleIcon size={12} />;
  if (!canChange) return <TriggerSign label={SCHEDULE} words={words} icon={icon} />;
  return <Dropdown align={align} tip={SCHEDULE} entries={() => [{ id: "schedule", panel: <SessionSchedule chatId={chat.id} /> }]} trigger={<TriggerButton label={SCHEDULE} words={words} icon={icon} />} />;
}

/** Whether a session's schedule is the user's to change: its own or an agent's, not a side chat's. */
export const canTrigger = (chat: Pick<ThreadInfo, "creator" | "role">, accountId: string | undefined): boolean => ownsSession(chat, accountId) && chat.role === undefined;
