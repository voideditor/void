import clsx from "clsx";
import { LayoutGrid, Plus } from "lucide-react";
import { offWords } from "../shared/providers";
import type { ModelOption, ProviderStatus } from "../shared/types";
import { ProviderIcon } from "./ProviderIcon";
import { reachLink } from "./settingsLinks";
import { Tip } from "./Tip";

/** Which of a provider's accounts it is, in their order. */
const numberOf = (provider: ProviderStatus, groups: Groups) => groups.filter((g) => g.provider.name === provider.name).findIndex((g) => g.provider.id === provider.id) + 1;

/** The providers in the menu, each its models and its title: its name, and whose it is (`account`) where there are several of its. */
export type Groups = { provider: ProviderStatus; title: string; account: string | null; models: ModelOption[] }[];

/** Only the explicit All providers choice ("") applies across chats. Ignore provider IDs saved by older versions. */
export const PROVIDER_FILTER = "void.model-menu-provider";

/**
 * The providers' icons, a card floating at the menu's left (`.model-menu-rail`): All providers first, with two or more; one
 * clicked, its models alone and its last choice restored. All providers only changes the filter. A lost one's stays, faded, its
 * tooltip saying why; accounts of one provider are numbered. Last, + (AddProvider).
 */
export function ProviderRail({ groups, filter, onFilter, onAdd }: { groups: Groups; filter: string | null; onFilter: (id: string | null) => void; onAdd: () => void }) {
  const click = (id: string | null) => {
    if (id === null) localStorage.setItem(PROVIDER_FILTER, "");
    else localStorage.removeItem(PROVIDER_FILTER);
    onFilter(id);
  };
  return (
    <div className="model-menu-rail" role="group" aria-label="Providers">
      {groups.length > 1 && (
        <Tip label="All providers" side="left">
          <button type="button" className={clsx("icon-button small", filter === null && "on")} aria-label="All providers" aria-pressed={filter === null} onClick={() => click(null)}>
            <LayoutGrid size={14} />
          </button>
        </Tip>
      )}
      {groups.map(({ provider, title, account }) => (
        <Tip key={provider.id} label={provider.off ? `${title} · ${offWords(provider)}` : title} side="left">
          <button
            type="button"
            className={clsx("icon-button small", filter === provider.id && "on")}
            aria-label={title}
            aria-pressed={filter === provider.id}
            data-off={provider.off}
            onClick={() => click(provider.id)}
          >
            <ProviderIcon provider={provider} />
            {account !== null && <span className="provider-number" aria-hidden>{numberOf(provider, groups)}</span>}
          </button>
        </Tip>
      ))}
      <AddProvider onAdd={onAdd} />
    </div>
  );
}

/**
 * The providers' +, named by its tooltip, at its left as the others' are (the user's call, Dec 31: "it should just be this plus
 * button and then a tooltip"): clicked, it shuts the model menu and opens Settings on Providers with their list open, its
 * search ready to type in (`onAdd`). Settings read as the + is reached (reachLink), so it opens whole.
 */
function AddProvider({ onAdd }: { onAdd: () => void }) {
  return (
    <Tip label="Add provider" side="left">
      <button type="button" className="icon-button small" aria-label="Add provider" onPointerEnter={reachLink} onFocus={reachLink} onClick={onAdd}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}
