import { queryOptions, useQuery } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import { useEffect } from "react";
import { api, on } from "./api";
import { queryClient } from "./queries";
import { Tip } from "./Tip";
import { EmptyState } from "./ui/EmptyState";
import { showError } from "./ui/ErrorPopups";

/** The previews a chat's replies link: read afresh as Browser is reached in a new tab, so they're in its first frame. */
export const linkedPreviewsQuery = (chat: string) => queryOptions({ queryKey: ["linked-previews", chat], queryFn: () => api.linkedPreviews(chat), staleTime: 0 });

/**
 * What an empty browser tab (`tab`) has in its middle (docs/design.md, A preview): the previews the chat it's beside links,
 * as a new tab has its choices, one picked opening in this tab; with none, that it's empty.
 */
export function LinkedPreviews({ tab, chat }: { tab: string; chat: string | null }) {
  const { data } = useQuery({ ...linkedPreviewsQuery(chat ?? ""), enabled: chat !== null });
  // A reply that's ended since can link another.
  useEffect(() => on("state:changed", () => void queryClient.invalidateQueries({ queryKey: ["linked-previews", chat] })), [chat]);
  if (!data?.length) return <EmptyState>No page open</EmptyState>;
  const open = (id: string) => void api.previewOpen(id, chat, tab).catch((err: unknown) => showError("Couldn’t open the preview", err));
  return (
    <div className="side-new">
      <div className="side-new-group linked-previews" role="group" aria-label="Previews">
        {data.map(({ id, title, by }) => (
          <Tip key={id} label={title} cut>
            <button type="button" className="list-item large" onClick={() => open(id)}>
              <AppWindow size={16} />
              <span className="label">{title}</span>
              {by !== undefined && <span className="list-detail">{by}</span>}
            </button>
          </Tip>
        ))}
      </div>
    </div>
  );
}
