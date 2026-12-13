import clsx from "clsx";
import { ToggleGroup } from "radix-ui";
import type { ReactNode } from "react";
import { Tip } from "../Tip";

export interface Segment<T extends string> {
  value: T;
  /** Its tooltip, and its name. */
  label: string;
  icon: ReactNode;
  disabled?: boolean;
}

/**
 * One of a few, picked where it is (docs/design.md, Segmented): Radix's ToggleGroup, as tall as a pill, the one picked on
 * `--selected`, one always picked (the one picked, clicked, stays so). Each an icon, its name its tooltip; `named`, its icon
 * and its name, no tooltip (its name says it). One that can't be picked yet is disabled (40%), its tooltip still there (it's
 * on what holds it: a disabled button gets no pointer).
 */
export function Segmented<T extends string>({ label, value, segments, onChange, named = false, className }: {
  label: string;
  value: T;
  segments: Segment<T>[];
  onChange: (value: T) => void;
  named?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className={clsx("segmented", named && "named", className)}
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const picked = segments.find((s) => s.value === next);
        if (picked) onChange(picked.value);
      }}
    >
      {segments.map((s) =>
        named ? (
          <ToggleGroup.Item key={s.value} value={s.value} className="segmented-item" disabled={s.disabled}>
            {s.icon}
            <span className="label">{s.label}</span>
          </ToggleGroup.Item>
        ) : (
          <Tip key={s.value} label={s.label}>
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
