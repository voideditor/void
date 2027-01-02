import { Plug } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { offWords } from "../shared/providers";
import type { ProviderStatus, UsageLimit } from "../shared/types";
import { followLink, reachLink } from "./settingsLinks";
import { comingAt } from "./time";
import { Tip } from "./Tip";
import { usageLevel } from "./ui/UsageLimits";

/** In the model menu, the provider shown is lost: why, and a coding agent's Sign in, in Settings (by its `title`), where that would bring it back. */
export function LostProvider({ provider, title }: { provider: ProviderStatus; title: string }) {
  const why = offWords(provider);
  if (!provider.agent || provider.off === "missing") return <div className="menu-item menu-note">{why}</div>;
  return (
    <DropdownMenu.Item className="menu-item" onSelect={() => followLink({ to: "sign-in", agent: title })} onPointerEnter={reachLink}>
      <Plug size={12} />
      <span className="label">Sign in</span>
      <span className="menu-value">{why}</span>
    </DropdownMenu.Item>
  );
}

/** How much of the picked model's account's plan is used, a line for each limit, when it starts over in a tooltip. */
export function PlanUsage({ limits }: { limits: UsageLimit[] }) {
  return (
    <>
      <DropdownMenu.Separator className="menu-separator" />
      {limits.map((limit) => (
        <Tip key={limit.name} label={limit.resetsAt === null ? `${limit.name} limit` : `Resets ${comingAt(limit.resetsAt)}`} side="right">
          <div className="menu-item menu-note plan-usage" data-level={usageLevel(limit)}>
            <span className="label">{limit.name} limit</span>
            <span className="menu-value">{Math.round(limit.used)}%</span>
          </div>
        </Tip>
      ))}
    </>
  );
}
