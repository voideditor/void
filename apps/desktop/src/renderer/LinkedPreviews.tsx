import { skipToken, useQuery } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import type { MouseEvent } from "react";
import { api, platform } from "./api";
import { isHeld } from "./chatMessages";
import { useNow } from "./clock";
import { ago } from "./time";
import { Tip } from "./Tip";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { EmptyState } from "./ui/EmptyState";
import { showError } from "./ui/ErrorPopups";

/**
 * The previews a chat's replies link: read as the chat's shown (App.tsx ChatRow), so a new tab beside it says how many, and an
 * empty browser tab which, from their first frame; and again as the state changes (shellActions.ts), as a reply that's ended can
 * link another. Not till the page has its messages: main has it whole then, and never reads a long one twice over.
 */
export const useLinkedPreviews = (chat: string | null) =>
  useQuery({ queryKey: ["linked-previews", chat], queryFn: chat !== null && isHeld(chat) ? () => api.linkedPreviews(chat) : skipToken, staleTime: 0 }).data;

/** A click with ⌘ (Ctrl off a Mac) or ⇧ held: what's picked opens in a tab behind (sideTabs.ts addBehind). */
export const isBehind = (e: MouseEvent) => e.shiftKey || (platform === "darwin" ? e.metaKey : e.ctrlKey);

/**
 * What an empty browser tab (`tab`) has in its middle (docs/design.md, A preview): the previews the chat it's beside links,
 * as a new tab has its choices, one picked opening in this tab; with none, that it's empty. One another chat made is that
 * chat's name › its own, as its link says it. At its right, how long ago the last message to link it was, as every list's rows have it (Andrew's
 * call, Dec 31).
 */
export function LinkedPreviews({ tab, chat, onBehind }: { tab: string; chat: string | null; onBehind: (preview: string) => void }) {
  const data = useLinkedPreviews(chat);
  // Each's age goes on while it's shown.
  useNow();
  if (!data?.length) return <EmptyState>No page open</EmptyState>;
  const open = (id: string) => void api.previewOpen(id, chat, tab).catch((err: unknown) => showError("Couldn’t open the preview", err));
  return (
    <div className="side-new">
      <div className="side-new-group linked-previews" role="group" aria-label="Previews">
        {data.map(({ id, title, by, at }) => (
          <Tip key={id} label={by === undefined ? title : <><bdi>{by}</bdi><CrumbSeparator /><bdi>{title}</bdi></>} cut>
            <button type="button" className="list-item large" onClick={(e) => (isBehind(e) ? onBehind(id) : open(id))}>
              <AppWindow size={16} />
              {by !== undefined && (
                <>
                  <span className="label preview-by">{by}</span>
                  <CrumbSeparator />
                </>
              )}
              <span className="label">{title}</span>
              <span className="list-time">{ago(at, true)}</span>
            </button>
          </Tip>
        ))}
      </div>
    </div>
  );
}
