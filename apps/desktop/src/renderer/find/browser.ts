import type { Found } from "../../shared/find";
import type { BrowserState } from "../../shared/types";
import { api, on } from "../api";
import { queryClient } from "../queries";
import type { Finder } from "./finder";

/**
 * Finds in a browser tab's page, `id`, by Chromium's own find, its own lights (nothing of the app's is drawn over a page): what
 * it finds comes back a moment later. Its page gone to another (a link, Back), found in again.
 */
export function browserFinder(id: string, found: (found: Found) => void): Finder {
  let query = "";
  let url = queryClient.getQueryData<BrowserState>(["browser", id])?.url ?? null;
  const find = (step: "new" | "next" | "previous") => {
    if (query.trim()) {
      void api.browserFind(id, query, step);
      return;
    }
    void api.browserStopFind(id);
    found({ index: 0, count: 0, more: false });
  };
  const offs = [
    on("browser:found", (tab, what) => {
      if (tab === id) found(what);
    }),
    on("browser:state", (tab, page) => {
      if (tab !== id || page.loading || page.url === url) return;
      url = page.url;
      if (query.trim()) find("new");
    }),
  ];
  return {
    // Shown again (from a number): the page's find goes on where it was left, its lights on it all the while (a new find would
    // scroll the page to its first match).
    search: (next, from) => {
      query = next;
      if (typeof from !== "number") find("new");
    },
    step: (forward) => {
      if (query.trim()) find(forward ? "next" : "previous");
    },
    refresh: () => {},
    stop: (keep) => {
      for (const off of offs) off();
      if (!keep) void api.browserStopFind(id);
    },
  };
}
