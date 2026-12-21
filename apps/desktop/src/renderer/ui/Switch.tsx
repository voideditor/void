import { Switch as RadixSwitch } from "radix-ui";

/**
 * Something on or off whose row's label names what's on (docs/design.md, On or off): Cursor's switch, black and white (the
 * user's calls, Dec 20: "the toggle buttons should look like how cursor does them", "make it black and white toggle bg
 * instead of blue"). Never dimmed or disabled: till its value's read it's there but unseen, so nothing moves as it comes.
 * `label` names it for screen readers; its row's label says it on the page.
 */
export function Switch({ label, checked, onChange }: { label: string; checked: boolean | undefined; onChange: (checked: boolean) => void }) {
  return (
    <RadixSwitch.Root className="switch" aria-label={label} checked={checked ?? false} data-unknown={checked === undefined || undefined} onCheckedChange={onChange}>
      <RadixSwitch.Thumb className="switch-thumb" />
    </RadixSwitch.Root>
  );
}
