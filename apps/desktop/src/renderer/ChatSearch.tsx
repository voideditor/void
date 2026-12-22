import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { LoaderCircle } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { useEffect, useMemo, useState } from "react";
import type { ChatHit } from "../shared/chatSearch";
import type { AppState } from "../shared/types";
import { api } from "./api";
import "./ChatSearch.css";
import { ago } from "./time";

/** How long what's typed rests before it's searched for, and the fewest letters searched for. */
const REST = 150;
const FEWEST = 2;

/** A chat ⌘K can find, by its ID: its name, and its project's. */
type Chats = ReadonlyMap<string, { title: string; project: string | undefined }>;

/**
 * ⌘K's search of the chats (docs/design.md, Search chats): what's typed, once it rests, looked for in what the user typed and
 * what the AI said in the chats on the boards of the team shown, not archived (main/chatSearch.ts); a row per chat found, its
 * message's words round what was found. Typed in, what was found goes at once, a spinner and "Searching…" in its place till
 * the new search is back. Picked, it's `onOpen`'s.
 */
export function ChatSearch({ state, onOpen, onClose }: { state: AppState; onOpen: (hit: ChatHit) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const chats = useMemo(() => boardChats(state), [state]);
  const { shown, hits, busy, searching } = useFound(typed, chats);
  const words = useMemo(() => (shown?.query ?? "").toLowerCase().split(" ").filter(Boolean), [shown?.query]);
  const [at, come] = useCome(hits, shown?.query);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content className="chat-search" aria-describedby={undefined} aria-busy={busy}>
          <VisuallyHidden.Root asChild>
            <Dialog.Title>Search chats</Dialog.Title>
          </VisuallyHidden.Root>
          <Command className="command" label="Search chats" shouldFilter={false} loop value={at} onValueChange={come}>
            <div className="command-search">
              <Command.Input className="command-input" placeholder="Search" value={typed} onValueChange={setTyped} />
              {searching && <LoaderCircle size={14} className="spin chat-search-spinner" aria-label="Searching" />}
            </div>
            {hits.length > 0 ? (
              <Command.List className="command-list chat-search-list">
                {hits.map((hit) => (
                  <Command.Item key={hit.threadId} value={hit.threadId} className="menu-item chat-search-item" onSelect={() => onOpen(hit)}>
                    <span className="chat-search-title">{chats.get(hit.threadId)?.title || "New session"}</span>
                    <span className="list-detail">{chats.get(hit.threadId)?.project}</span>
                    <span className="list-time">{ago(hit.at, true)}</span>
                    <span className="chat-search-words">
                      <Lit text={hit.snippet} words={words} />
                    </span>
                  </Command.Item>
                ))}
              </Command.List>
            ) : (
              <Empty searching={searching} searched={shown !== undefined} />
            )}
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The team shown's chats (the state's: queries.ts ofTeam) whose project's on one of its boards, not archived: the boards'. */
function boardChats(state: AppState): Chats {
  const listed = new Map(state.projects.map((p) => [p.id, p.name]));
  return new Map(state.threads.flatMap((t) => (!t.archivedAt && !t.making && t.projectId !== null && listed.has(t.projectId) ? [[t.id, { title: t.title, project: listed.get(t.projectId) }] as const] : [])));
}

/** Its rows' bars' widths (a name, a project, its words), each a little apart, so the rows don't read as one; as many as fill it. */
const BARS = ["38 16 82", "26 20 64", "44 12 74", "32 18 88", "22 14 58", "40 18 70", "30 12 84", "36 20 62"];

/**
 * In what it finds' place with nothing found to show: while it searches, rows of bars (docs/design.md, Skeleton), as many as
 * fill it; else, in its middle, "No results found" for none, "Search all Tasks" till something's searched for.
 */
function Empty({ searching, searched }: { searching: boolean; searched: boolean }) {
  if (!searching) {
    return (
      <p className="chat-search-empty" role="status">
        {searched ? "No results found" : "Search all Tasks"}
      </p>
    );
  }
  return (
    <div className="chat-search-list chat-search-skeleton" role="status" aria-label="Searching">
      {BARS.map((bars) => {
        const [title, project, words] = bars.split(" ").map((width) => `${width}%`);
        return (
          <div key={bars} className="chat-search-skeleton-row" aria-hidden>
            <span className="skeleton" style={{ width: title }} />
            <span className="skeleton" style={{ width: project }} />
            <span className="skeleton chat-search-skeleton-time" />
            <span className="skeleton chat-search-skeleton-words" style={{ width: words }} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * What's typed, searched for in `chats` once it rests: what it found, with what was searched for, only once what's typed is
 * answered; whether it isn't yet (resting, or its search not back: `busy`, as Plugins' search says it); and `searching`,
 * busy with something to search for (2 letters or more), from its first key: the spinner's.
 */
function useFound(typed: string, chats: Chats) {
  const now = typed.trim().replace(/\s+/g, " ");
  const query = useRested(now);
  const asked = query.length >= FEWEST;
  const found = useQuery({ queryKey: ["chat-search", query], queryFn: async () => ({ query, hits: await api.searchChats(query, [...chats.keys()]) }), enabled: asked, staleTime: 0, gcTime: 0 });
  const busy = now !== query || (asked && found.isPending);
  // What an earlier search found is never shown for what's typed now: it goes as a key's typed.
  const shown = asked && !busy ? found.data : undefined;
  // Only chats the window can open: one it doesn't have (a project's taken out since) isn't listed.
  const hits = (shown?.hits ?? []).filter((hit) => chats.has(hit.threadId));
  return { shown, hits, busy, searching: busy && now.length >= FEWEST };
}

/**
 * The row come to (↩ opens it), and coming to one: the one the keys or the pointer came to in what `query` found, else its
 * first. cmdk's own would stay on a chat an earlier search found, so ↩ would open nothing.
 */
function useCome(hits: ChatHit[], query: string | undefined) {
  const [picked, setPicked] = useState<{ query: string | undefined; id: string } | null>(null);
  const at = picked && picked.query === query && hits.some((hit) => hit.threadId === picked.id) ? picked.id : (hits[0]?.threadId ?? "");
  return [at, (id: string) => setPicked({ query, id })] as const;
}

/** `value` once it's stayed the same for REST. */
function useRested(value: string): string {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const later = setTimeout(() => setRested(value), REST);
    return () => clearTimeout(later);
  }, [value]);
  return rested;
}

/** `text` with each of `words` in it (in any case) lit. */
function Lit({ text, words }: { text: string; words: string[] }) {
  if (words.length === 0) return text;
  const pattern = new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  // Split by a pattern with a group: what it matched is every other piece.
  return text.split(pattern).map((piece, i) => (i % 2 === 1 ? <mark key={`${i}:${piece}`}>{piece}</mark> : piece));
}
