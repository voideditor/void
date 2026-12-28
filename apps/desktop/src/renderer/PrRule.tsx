import { ChevronDown, FileDiff, GitBranch, GitPullRequest, GitPullRequestDraft } from "lucide-react";
import { RadioGroup, Toggle, ToggleGroup } from "radix-ui";
import { useState, type ReactElement, type ReactNode } from "react";
import { PR_EVENTS, ruleFrom, ruleText, type PrEvent, type PrRule } from "../shared/triggers";
import { Dropdown } from "./RightClickMenu";
import { FieldsLine, ownKeys } from "./ui/Fields";
import { Tip } from "./Tip";
import { Chips } from "./ui/Chips";

/**
 * Which pull requests set off a trigger (docs/design.md, Which pull requests), as a GitHub Actions workflow says it (the user's call,
 * Dec 26: "ok copy gh actions"), in three lines: what happens to one (and whether drafts too), the branches it's to be merged
 * into (none typed, any), and the files it changes (none typed, any).
 */

/** Each event: its word on its toggle, its name whole (a screen reader's), and what its word's short for, in its tooltip. */
const EVENTS: Record<PrEvent, { word: string; name: string; tip?: string }> = {
  opened: { word: "Opened", name: "Opened" },
  synchronize: { word: "Commit", name: "New commit", tip: "New commit pushed" },
  ready_for_review: { word: "Ready", name: "Ready for review", tip: "Marked ready for review" },
  reopened: { word: "Reopened", name: "Reopened" },
};

type Files = "only" | "not";
/** What each does with the files typed after it (the user, Dec 27, of Files: "only run when these files changed?"), in its tooltip. With none typed, any file. */
const FILES: [Files, string, string][] = [
  ["only", "Only", "Runs if any of these changed"],
  ["not", "All but", "Skips PRs that only change these"],
];

/** What happens to a pull request: each a toggle, one at least on (with none, it'd never run). */
function Events({ rule, onChange }: { rule: PrRule; onChange: (rule: PrRule) => void }) {
  return (
    <ToggleGroup.Root type="multiple" className="pr-rule-events" aria-label="Runs on" value={rule.types} onValueChange={(on) => on.length > 0 && onChange({ ...rule, types: PR_EVENTS.filter((event) => on.includes(event)) })}>
      {PR_EVENTS.map((event) => {
        const { word, name, tip } = EVENTS[event];
        return (
          <ToggleGroup.Item key={event} value={event} className="toggle pr-rule-event" aria-label={name}>
            {word}
            {/* Over all of it, not on the toggle itself: a tooltip's trigger there would take its state and its focus. */}
            {tip && <Tip label={tip}><span className="tip-over" aria-hidden /></Tip>}
          </ToggleGroup.Item>
        );
      })}
    </ToggleGroup.Root>
  );
}

export function PrRuleFields({ rule, onChange }: { rule: PrRule; onChange: (rule: PrRule) => void }) {
  const { paths, pathsIgnore, drafts, ...rest } = rule;
  // Picked before a file's typed, it's kept here: a rule with no files has neither.
  const [files, setFiles] = useState<Files>(pathsIgnore ? "not" : "only");
  const globs = paths ?? pathsIgnore ?? [];
  // As it's saved (ruleFrom: each glob once, trimmed), so what's shown is what comes back.
  const change = (next: PrRule) => onChange(ruleFrom(next));
  /** The files' globs, as the way picked has them: one or the other, as GitHub has it. */
  const withFiles = (how: Files, to: string[]): PrRule => ({ ...rest, ...(drafts && { drafts }), ...(how === "only" && to.length > 0 && { paths: to }), ...(how === "not" && to.length > 0 && { pathsIgnore: to }) });
  return (
    <div className="fields pr-rule" role="group" aria-label="Which pull requests" onKeyDown={ownKeys}>
      <FieldsLine icon={<GitPullRequest size={14} />} about="Runs on" kind>
        <Events rule={rule} onChange={change} />
        <Tip label="Includes drafts">
          <Toggle.Root className="toggle icon pr-rule-drafts" aria-label="Include drafts" pressed={!!drafts} onPressedChange={(on) => change({ ...rest, ...(paths && { paths }), ...(pathsIgnore && { pathsIgnore }), ...(on && { drafts: true as const }) })}>
            <GitPullRequestDraft size={14} />
          </Toggle.Root>
        </Tip>
      </FieldsLine>
      <FieldsLine icon={<GitBranch size={14} />} about="Into branches">
        <Chips label="Branches" placeholder="Any branch" value={rule.branches} onValue={(branches) => change({ ...rule, branches })} />
      </FieldsLine>
      <FieldsLine icon={<FileDiff size={14} />} about="Files changed">
        <RadioGroup.Root
          className="segmented small pr-rule-files"
          orientation="horizontal"
          aria-label="Files"
          value={files}
          onValueChange={(next) => {
            const picked = FILES.find(([id]) => id === next)?.[0] ?? "only";
            setFiles(picked);
            change(withFiles(picked, globs));
          }}
        >
          {FILES.map(([id, label, tip]) => (
            <RadioGroup.Item key={id} className="tab" value={id}>
              {label}
              <Tip label={tip}><span className="tip-over" aria-hidden /></Tip>
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
        <Chips label="Which files" placeholder="Any file" value={globs} onValue={(to) => change(withFiles(files, to))} />
      </FieldsLine>
    </div>
  );
}

/** The words of an event among others: "opened", "new commit". */
const said = (event: PrEvent) => EVENTS[event].name.toLowerCase();

/**
 * What a rule narrows past its branches (ruleText says those), beside them in a trigger's row: its events where they aren't all
 * of them, its files, and drafts: "Opened, new commit · only src/** · drafts too". Nothing narrowed, nothing.
 */
export function ruleAbout({ types, paths, pathsIgnore, drafts }: PrRule): string {
  const globs = paths ?? pathsIgnore ?? [];
  const [first] = globs;
  const parts = [
    types.length < PR_EVENTS.length ? types.map(said).join(", ") : "",
    first === undefined ? "" : `${paths ? "only" : "all but"} ${globs.length > 1 ? `${globs.length} paths` : first}`,
    drafts ? "drafts too" : "",
  ].filter(Boolean).join(" · ");
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}

type RuleMenuProps = { rule: PrRule; align?: "start" | "end"; onChange: (rule: PrRule) => void };

/** Which pull requests, changed in a menu from `trigger`. */
export const PrRuleMenu = ({ rule, align = "end", trigger, onChange }: RuleMenuProps & { trigger: ReactElement }) => (
  <Dropdown align={align} entries={[{ id: "pr-rule", panel: <PrRuleFields rule={rule} onChange={onChange} /> }]} trigger={trigger} />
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
