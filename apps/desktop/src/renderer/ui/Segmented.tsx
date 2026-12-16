import clsx from "clsx";
import { ToggleGroup } from "radix-ui";
import type { ReactNode } from "react";
import { Tip } from "../Tip";

export interface Segment<T extends string> {
  value: T;
  /** Its name, and its tooltip unless `tip` says more (a warning, say). */
  label: string;
  tip?: string;
  icon: ReactNode;
  disabled?: boolean;
}

/**
 * One of a few, each an icon, picked where it is (docs/design.md, Segmented): Radix's ToggleGroup, as tall as a pill, the one
 * picked on `--selected`, one always picked (the one picked, clicked, stays so); each one's tooltip its name. One that can't
 * be picked yet is disabled (40%), its tooltip still there (it's on what holds it: a disabled button gets no pointer).
 * `words`: each its icon and its name, no tooltip (the ship menu's kinds).
 */
export function Segmented<T extends string>({
  label,
  value,
  segments,
  onChange,
  className,
  words = false,
}: {
  label: string;
  value: T;
  segments: Segment<T>[];
  onChange: (value: T) => void;
  className?: string | undefined;
  words?: boolean;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className={clsx("segmented", words && "segmented-words", className)}
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const picked = segments.find((s) => s.value === next);
        if (picked) onChange(picked.value);
      }}
    >
      {segments.map((s) =>
        words ? (
          <ToggleGroup.Item key={s.value} value={s.value} className="segmented-item" aria-label={s.label} disabled={s.disabled}>
            {s.icon}
            <span>{s.label}</span>
          </ToggleGroup.Item>
        ) : (
          <Tip key={s.value} label={s.tip ?? s.label}>
            <span className="segmented-hold">
              <ToggleGroup.Item value={s.value} className="segmented-item" aria-label={s.label} disabled={s.disabled}>
                {s.icon}
              </ToggleGroup.Item>
            </span>
          </Tip>
        ),
      )}
    </ToggleGroup.Root>
  );
}
