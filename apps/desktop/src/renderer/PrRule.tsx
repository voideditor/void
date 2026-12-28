import { Check, ChevronDown } from "lucide-react";
import { Checkbox, RadioGroup } from "radix-ui";
import { useState, type ReactElement, type ReactNode } from "react";
import { PR_EVENTS, ruleFrom, ruleText, type PrEvent, type PrRule } from "../shared/triggers";
import { useAppState } from "./queries";
import { Dropdown } from "./RightClickMenu";
import { Caret } from "./ui/Caret";
import { Chips } from "./ui/Chips";
import { FieldsLine, ownKeys } from "./ui/Fields";
import { Switch } from "./ui/Switch";

/**
 * Which pull requests set off a trigger (docs/design.md, Which pull requests), as a GitHub Actions workflow says it (the user's call,
 * Dec 26: "ok copy gh actions"), in words: the branch it's to be merged into and what happens to it, the two most rules are; the rest
 * (a draft made ready, one reopened, the files it changes, drafts) under More options.
 */
const EVENTS: Record<PrEvent, string> = { opened: "Opened", synchronize: "New commits", ready_for_review: "Ready for review", reopened: "Reopened" };
/** What most rules are about, there at once; and the rest, under More options. */
const FIRST: PrEvent[] = ["opened", "synchronize"];
const ALSO: PrEvent[] = ["ready_for_review", "reopened"];

type Files = "any" | "only" | "not";
const FILES: [Files, string][] = [["any", "Any"], ["only", "Only"], ["not", "All but"]];
/** What each does with the files typed under it (the user, Dec 27, of Files: "only run when these files changed?"). */
const FILES_DO = { only: "Runs if any of these change.", not: "Skips one that only changes these." };

/** Some of what happens to a pull request, a checkbox each; of all of them, one at least on (with none, it'd never run). */
function Events({ of, rule, onChange }: { of: PrEvent[]; rule: PrRule; onChange: (rule: PrRule) => void }) {
  const set = (event: PrEvent, on: boolean) => {
    const types = PR_EVENTS.filter((e) => (e === event ? on : rule.types.includes(e)));
    if (types.length > 0) onChange({ ...rule, types });
  };
  return (
    <div className="pr-rule-events">
      {of.map((event) => (
        <label key={event} className="pr-rule-event">
          <Checkbox.Root className="checkbox" aria-label={EVENTS[event]} checked={rule.types.includes(event)} onCheckedChange={(on) => set(event, on === true)}>
            <Checkbox.Indicator><Check size={11} strokeWidth={3} /></Checkbox.Indicator>
          </Checkbox.Root>
          {EVENTS[event]}
        </label>
      ))}
    </div>
  );
}

/** Whether a rule has something set that's under More options: it starts open then, nothing set out of sight. */
const hasMore = ({ types, paths, pathsIgnore, drafts }: PrRule) => !!drafts || !!paths?.length || !!pathsIgnore?.length || ALSO.some((event) => !types.includes(event));

/** `projectId`: whose pull requests they are, its main branch offered while no branch is typed (most rules are into it). */
export function PrRuleFields({ rule, projectId, onChange }: { rule: PrRule; projectId?: string | null | undefined; onChange: (rule: PrRule) => void }) {
  const base = useAppState()?.projects.find((p) => p.id === projectId)?.defaultBranch;
  const { paths, pathsIgnore, drafts, ...rest } = rule;
  const said = paths ? "only" : "not";
  const [files, setFiles] = useState<Files>(paths ?? pathsIgnore ? said : "any");
  const [more, setMore] = useState(() => hasMore(rule));
  const globs = paths ?? pathsIgnore ?? [];
  // As it's saved (ruleFrom: each glob once, trimmed), so what's shown is what comes back.
  const change = (next: PrRule) => onChange(ruleFrom(next));
  /** The files' globs, as the way picked has them: one or the other, as GitHub has it. */
  const withFiles = (how: Files, to: string[]): PrRule => ({ ...rest, ...(drafts && { drafts }), ...(how === "only" && to.length > 0 && { paths: to }), ...(how === "not" && to.length > 0 && { pathsIgnore: to }) });
  return (
    <div className="fields pr-rule" role="group" aria-label="Which pull requests" onKeyDown={ownKeys}>
      <FieldsLine label="Into">
        <Chips label="Branches" placeholder="Any branch" suggest={base} value={rule.branches} onValue={(branches) => change({ ...rule, branches })} />
      </FieldsLine>
      <FieldsLine label="When">
        <Events of={FIRST} rule={rule} onChange={change} />
      </FieldsLine>
      <button type="button" className="fields-more" aria-expanded={more} onClick={() => setMore(!more)}>
        More options
        <Caret />
      </button>
      {more && (
        <>
          <FieldsLine label="Also">
            <Events of={ALSO} rule={rule} onChange={change} />
          </FieldsLine>
          <FieldsLine label="Files">
            <RadioGroup.Root
              className="segmented"
              orientation="horizontal"
              aria-label="Files"
              value={files}
              onValueChange={(next) => {
                const how = FILES.find(([id]) => id === next)?.[0] ?? "any";
                setFiles(how);
                change(withFiles(how, globs));
              }}
            >
              {FILES.map(([id, label]) => <RadioGroup.Item key={id} className="tab" value={id}>{label}</RadioGroup.Item>)}
            </RadioGroup.Root>
          </FieldsLine>
          {files !== "any" && (
            <FieldsLine label="" top>
              <div className="pr-rule-files">
                <Chips label="Which files" placeholder="src/**, docs/" value={globs} onValue={(to) => change(withFiles(files, to))} />
                <span className="fields-about">{FILES_DO[files]}</span>
              </div>
            </FieldsLine>
          )}
          <FieldsLine label="Drafts">
            <Switch label="Include drafts" checked={!!drafts} onChange={(on) => change({ ...rest, ...(paths && { paths }), ...(pathsIgnore && { pathsIgnore }), ...(on && { drafts: true as const }) })} />
            <span className="fields-words">Include drafts</span>
          </FieldsLine>
        </>
      )}
    </div>
  );
}

/** A few of something, in words: "a", "a or b", "a, b or c". */
const orList = (all: readonly string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} or ${all.at(-1) ?? ""}`);

/** What happens to a pull request that a rule takes, as a sentence's start: "When one is opened or gets new commits". */
function eventsWords(types: readonly PrEvent[]): string {
  // Every one of them: said by the two most know.
  if (types.length === PR_EVENTS.length) return "When one is opened or gets new commits";
  const is = [types.includes("opened") && "opened", types.includes("ready_for_review") && "marked ready for review", types.includes("reopened") && "reopened"].filter((word) => typeof word === "string");
  const parts = [is.length > 0 && `is ${orList(is)}`, types.includes("synchronize") && "gets new commits"].filter((word) => typeof word === "string");
  // A comma before the last only where what's before it has an "or" of its own.
  return `When one ${parts.join(is.length > 1 ? ", or " : " or ")}`;
}

/**
 * What a rule takes past its branches (ruleText says those), under them in a trigger's row, in whole words: what happens to a pull
 * request, then its files and drafts where it has them: "When one is opened or gets new commits · only if it changes src/** · drafts too".
 */
export function ruleAbout({ types, paths, pathsIgnore, drafts }: PrRule): string {
  const globs = paths ?? pathsIgnore ?? [];
  const which = globs.length > 2 ? `${globs.length} paths` : orList(globs);
  const files = paths ? `only if it changes ${which}` : `not if it only changes ${which}`;
  return [eventsWords(types), globs.length > 0 ? files : "", drafts ? "drafts too" : ""].filter(Boolean).join(" · ");
}

type RuleMenuProps = { rule: PrRule; projectId?: string | null | undefined; align?: "start" | "end"; onChange: (rule: PrRule) => void };

/** Which pull requests, changed in a menu from `trigger`. */
export const PrRuleMenu = ({ rule, projectId, align = "end", trigger, onChange }: RuleMenuProps & { trigger: ReactElement }) => (
  <Dropdown align={align} entries={[{ id: "pr-rule", panel: <PrRuleFields rule={rule} projectId={projectId} onChange={onChange} /> }]} trigger={trigger} />
);

/** A pull request trigger's pill: a picker saying which (ruleText), its menu its fields. The task box's, and a PR bot's at its page's foot. */
export function PrRulePill({ icon, ...menu }: RuleMenuProps & { icon?: ReactNode }) {
  return (
    <PrRuleMenu
      {...menu}
      trigger={
        <button type="button" className="pill" aria-label="Which pull requests">
          {icon}
          <span className="pill-label">{ruleText(menu.rule)}</span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      }
    />
  );
}
