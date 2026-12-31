import { ChevronDown } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import { PR_EVENTS, ruleFrom, ruleText, type PrEvent, type PrRule } from "../shared/triggers";
import { Picker } from "./Picker";
import { useAppState } from "./queries";
import { Dropdown, PanelItem } from "./RightClickMenu";
import { Caret } from "./ui/Caret";
import { Chips } from "./ui/Chips";
import { CheckRow, FieldRow, FieldsHeading } from "./ui/Fields";

/**
 * Which pull requests set off a trigger or a PR bot (docs/design.md, Which pull requests), by what GitHub says of each (its base
 * branch, what happened to it, the files it changes: the user's call, Dec 26), as simply as it can be followed (Mathew's calls,
 * Dec 31: "extremely simple menu that's very easy to follow"): its branches, All till one's added; what starts a run, a choice
 * each; the rest (the files it changes, drafts) under More options.
 */
/** What starts a run, under Run when, in his words (Mathew's call, Dec 31: "on open, on new commit, on ready for review, on reopen"). */
const EVENTS: Record<PrEvent, string> = { opened: "On open", synchronize: "On new commit", ready_for_review: "On ready for review", reopened: "On reopen" };

type Files = "any" | "only" | "not";
const FILES: [Files, string][] = [["any", "Any"], ["only", "Only"], ["not", "All but"]];
/** What each does with the files typed under it (the user, Dec 27, of Files: "only run when these files changed?"). */
const FILES_DO = { only: "Runs if any of these change.", not: "Skips one that only changes these." };

/** Whether a rule has something set that's under More options: it starts open then, nothing set out of sight. */
const hasMore = ({ paths, pathsIgnore, drafts }: PrRule) => !!drafts || !!paths?.length || !!pathsIgnore?.length;

/** The files it goes by and drafts, under More options: how its files are taken, a picker; their globs, with either of the last two; drafts, a choice. */
function MoreFields({ rule, change }: { rule: PrRule; change: (rule: PrRule) => void }) {
  const { paths, pathsIgnore, drafts, ...rest } = rule;
  const said = paths ? "only" : "not";
  const [files, setFiles] = useState<Files>(paths ?? pathsIgnore ? said : "any");
  const globs = paths ?? pathsIgnore ?? [];
  /** The files' globs, as the way picked has them: one or the other, as GitHub has it. */
  const withFiles = (how: Files, to: string[]): PrRule => ({ ...rest, ...(drafts && { drafts }), ...(how === "only" && to.length > 0 && { paths: to }), ...(how === "not" && to.length > 0 && { pathsIgnore: to }) });
  return (
    <>
      <FieldRow label="Files">
        <Picker
          label="Files"
          value={files}
          options={FILES.map(([value, label]) => ({ value, label }))}
          onChange={(next) => {
            const how = FILES.find(([id]) => id === next)?.[0] ?? "any";
            setFiles(how);
            change(withFiles(how, globs));
          }}
        />
      </FieldRow>
      {files !== "any" && (
        <FieldRow top>
          <div className="pr-rule-files">
            <Chips label="Which files" placeholder="src/**, docs/" value={globs} onValue={(to) => change(withFiles(files, to))} />
            <span className="fields-about">{FILES_DO[files]}</span>
          </div>
        </FieldRow>
      )}
      <CheckRow checked={!!drafts} onChange={(on) => change({ ...rest, ...(paths && { paths }), ...(pathsIgnore && { pathsIgnore }), ...(on && { drafts: true as const }) })}>
        Include drafts
      </CheckRow>
    </>
  );
}

/** `projectId`: whose pull requests they are, its main branch offered while no branch is typed (most rules are into it). */
export function PrRuleFields({ rule, projectId, onChange }: { rule: PrRule; projectId?: string | null | undefined; onChange: (rule: PrRule) => void }) {
  const base = useAppState()?.projects.find((p) => p.id === projectId)?.defaultBranch;
  const [more, setMore] = useState(() => hasMore(rule));
  // As it's saved (ruleFrom: each glob once, trimmed), so what's shown is what comes back.
  const change = (next: PrRule) => onChange(ruleFrom(next));
  /** One of what starts a run, on or off; of them all, one at least stays on (with none, it'd never run): that one's click leaves it on. */
  const setEvent = (event: PrEvent, on: boolean) => {
    const types = PR_EVENTS.filter((e) => (e === event ? on : rule.types.includes(e)));
    if (types.length > 0) change({ ...rule, types });
  };
  return (
    <div className="fields pr-rule" role="group" aria-label="Which pull requests">
      <FieldRow label="Branches">
        <Chips label="Branches" placeholder="Add branch" all="All" suggest={base} value={rule.branches} onValue={(branches) => change({ ...rule, branches })} />
      </FieldRow>
      <FieldsHeading>Run when</FieldsHeading>
      {PR_EVENTS.map((event) => (
        <CheckRow key={event} checked={rule.types.includes(event)} onChange={(on) => setEvent(event, on)}>
          {EVENTS[event]}
        </CheckRow>
      ))}
      <PanelItem className="fields-more" aria-expanded={more} onPick={() => setMore(!more)}>
        <span className="label">More options</span>
        <Caret />
      </PanelItem>
      {more && <MoreFields rule={rule} change={change} />}
    </div>
  );
}

/** A few of something, in words: "a", "a or b", "a, b or c". */
const orList = (all: readonly string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} or ${all.at(-1) ?? ""}`);

/** What starts a run, as a sentence's start: "When a PR is opened or gets new commits". */
function eventsWords(types: readonly PrEvent[]): string {
  const is = [types.includes("opened") && "opened", types.includes("ready_for_review") && "marked ready", types.includes("reopened") && "reopened"].filter((word) => typeof word === "string");
  const parts = [is.length > 0 && `is ${orList(is)}`, types.includes("synchronize") && "gets new commits"].filter((word) => typeof word === "string");
  // A comma before the last only where what's before it has an "or" of its own.
  return `When a PR ${parts.join(is.length > 1 ? ", or " : " or ")}`;
}

/**
 * What a rule takes past its branches (ruleText says those), under them in a trigger's row, in whole words: what starts a run, then its
 * files and drafts where it has them: "When a PR is opened or gets new commits · only if it changes src/** · drafts too".
 */
export function ruleAbout({ types, paths, pathsIgnore, drafts }: PrRule): string {
  const globs = paths ?? pathsIgnore ?? [];
  const which = globs.length > 2 ? `${globs.length} paths` : orList(globs);
  const files = paths ? `only if it changes ${which}` : `not if it only changes ${which}`;
  return [eventsWords(types), globs.length > 0 ? files : "", drafts ? "drafts too" : ""].filter(Boolean).join(" · ");
}

type RuleMenuProps = { rule: PrRule; projectId?: string | null | undefined; align?: "start" | "end"; onChange: (rule: PrRule) => void };

/** What a rule's menu is named: its pill's, and a PR bot's mark's tooltip (its pull request's icon after its name). */
export const PR_RULE = "Which pull requests";

/** Which pull requests, changed in a menu from `trigger`; `tip`, its tooltip (a PR bot's mark's: PR_RULE). */
export const PrRuleMenu = ({ rule, projectId, align = "end", trigger, tip, onChange }: RuleMenuProps & { trigger: ReactElement; tip?: string }) => (
  <Dropdown align={align} tip={tip} entries={[{ id: "pr-rule", panel: <PrRuleFields rule={rule} projectId={projectId} onChange={onChange} /> }]} trigger={trigger} />
);

/** A pull request trigger's pill: a picker saying which (ruleText), its menu its fields. The task box's, and a PR bot's at its page's foot. */
export function PrRulePill({ icon, ...menu }: RuleMenuProps & { icon?: ReactNode }) {
  return (
    <PrRuleMenu
      {...menu}
      trigger={
        <button type="button" className="pill" aria-label={PR_RULE}>
          {icon}
          <span className="pill-label">{ruleText(menu.rule)}</span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      }
    />
  );
}
