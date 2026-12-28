import { ChevronDown } from "lucide-react";
import { RadioGroup, ToggleGroup } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { PR_EVENTS, ruleText, type PrEvent, type PrRule } from "../shared/triggers";
import { Dropdown } from "./RightClickMenu";
import { Switch } from "./ui/Switch";

/**
 * Which pull requests set off a trigger (docs/design.md, Triggers), as a GitHub Actions workflow says it (the user's call, Dec 26: "ok
 * copy gh actions"), in words: what happens to one, the branch it's to be merged into, the files it changes, and whether drafts too.
 */
const EVENTS: Record<PrEvent, string> = { opened: "Opened", synchronize: "New commit", ready_for_review: "Ready for review", reopened: "Reopened" };

/** Keys typed in it stay in it: the menu it's in would take them, all but Escape, which closes it. */
const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && e.stopPropagation();

const globsIn = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/** Globs typed, a comma or a space between them: shown as typed till it's left, or its menu's shut, and saved then, or by Enter. */
function Globs({ label, placeholder, value, onValue }: { label: string; placeholder: string; value: readonly string[]; onValue: (globs: string[]) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const save = () => {
    if (typed !== null && globsIn(typed).join() !== value.join()) onValue(globsIn(typed));
  };
  const done = () => {
    save();
    setTyped(null);
  };
  // Its menu shut as it's typed (Escape, a click outside): gone with no blur, so saved as it goes.
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => () => latest.current(), []);
  return <input className="input pr-rule-globs" aria-label={label} placeholder={placeholder} spellCheck={false} value={typed ?? value.join(", ")} onChange={(e) => setTyped(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} />;
}

function Line({ word, about, children }: { word: string; /** What a switch in it does, after it. */ about?: string; children: ReactNode }) {
  return (
    <div className="pr-rule-line">
      <span className="schedule-word">{word}</span>
      <div className="pr-rule-value">
        {children}
        {about && <span className="pr-rule-about">{about}</span>}
      </div>
    </div>
  );
}

type Files = "any" | "only" | "not";
const FILES: [Files, string][] = [["any", "Any"], ["only", "Only"], ["not", "All but"]];
/** What each does with the files typed under it (the user, Dec 27, of Files: "only run when these files changed?"). */
const FILES_DO = { only: "Runs if the pull request changes any of these.", not: "Skips a pull request that only changes these." };

export function PrRuleFields({ rule, onChange }: { rule: PrRule; onChange: (rule: PrRule) => void }) {
  const { paths, pathsIgnore, drafts, ...rest } = rule;
  const said = paths ? "only" : "not";
  const [files, setFiles] = useState<Files>(paths ?? pathsIgnore ? said : "any");
  const globs = paths ?? pathsIgnore ?? [];
  /** The files' globs, as the way picked has them: one or the other, as GitHub has it. */
  const withFiles = (how: Files, to: string[]): PrRule => ({ ...rest, ...(drafts && { drafts }), ...(how === "only" && to.length > 0 && { paths: to }), ...(how === "not" && to.length > 0 && { pathsIgnore: to }) });
  return (
    <div className="pr-rule" onKeyDown={ownKeys}>
      <Line word="Runs on">
        {/* One at least on: with none, it'd never run. */}
        <ToggleGroup.Root type="multiple" className="pr-rule-events" aria-label="Runs on" value={rule.types} onValueChange={(on) => on.length > 0 && onChange({ ...rule, types: PR_EVENTS.filter((event) => on.includes(event)) })}>
          {PR_EVENTS.map((event) => (
            <ToggleGroup.Item key={event} value={event} className="tab pr-rule-event">
              {EVENTS[event]}
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
      </Line>
      <Line word="Into">
        <Globs label="Branches" placeholder="Any branch" value={rule.branches} onValue={(branches) => onChange({ ...rule, branches })} />
      </Line>
      <Line word="Files">
        <RadioGroup.Root
          className="segmented"
          orientation="horizontal"
          aria-label="Files"
          value={files}
          onValueChange={(next) => {
            const how = FILES.find(([id]) => id === next)?.[0] ?? "any";
            setFiles(how);
            onChange(withFiles(how, globs));
          }}
        >
          {FILES.map(([id, label]) => <RadioGroup.Item key={id} className="tab" value={id}>{label}</RadioGroup.Item>)}
        </RadioGroup.Root>
      </Line>
      {files !== "any" && (
        <Line word="">
          <div className="pr-rule-files">
            <Globs label="Which files" placeholder="src/**, docs/" value={globs} onValue={(to) => onChange(withFiles(files, to))} />
            <span className="pr-rule-about">{FILES_DO[files]}</span>
          </div>
        </Line>
      )}
      <Line word="Drafts" about="Include drafts">
        <Switch label="Include drafts" checked={!!drafts} onChange={(on) => onChange({ ...rest, ...(paths && { paths }), ...(pathsIgnore && { pathsIgnore }), ...(on && { drafts: true as const }) })} />
      </Line>
    </div>
  );
}

type RuleMenuProps = { rule: PrRule; align?: "start" | "end"; onChange: (rule: PrRule) => void };

/** Which pull requests, changed in a menu from `trigger`. */
export const PrRuleMenu = ({ rule, align = "end", trigger, onChange }: RuleMenuProps & { trigger: ReactElement }) => (
  <Dropdown align={align} entries={[{ id: "pr-rule", panel: <PrRuleFields rule={rule} onChange={onChange} /> }]} trigger={trigger} />
);

/** A pull request trigger's pill: a picker saying which (ruleText), its menu its fields. A session's in its row, a PR bot's at its page's foot. */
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
