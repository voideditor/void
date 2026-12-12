import { randomUUID } from "node:crypto";
import type { PendingComment } from "../shared/types";
import { dataFile } from "./data";
import { parsePullRequestUrl, postReview } from "./github";
import type { Handlers } from "./ipc";

/** Comments on pull requests' lines the user is still writing, by pull request, kept on disk until they're submitted as one review. */
const file = dataFile<Record<string, PendingComment[]>>("pending-reviews.json", () => ({}));

/** A pull request's URL, as its comments are filed under. */
function filed(url: string): string {
  const ref = parsePullRequestUrl(url);
  if (!ref) throw new Error("That isn’t a pull request’s URL.");
  return `https://${ref.host}/${ref.owner}/${ref.repo}/pull/${ref.number}`;
}

const list = async (url: string): Promise<PendingComment[]> => (await file.read())[filed(url)] ?? [];

async function change(url: string, update: (comments: PendingComment[]) => PendingComment[]): Promise<PendingComment[]> {
  const key = filed(url);
  const all = await file.change(({ [key]: comments = [], ...others }) => {
    const next = update(comments);
    return next.length > 0 ? { ...others, [key]: next } : others;
  });
  return all[key] ?? [];
}

export const reviewHandlers = {
  pendingComments: list,
  addPendingComment: async (url, { path, line, side, body }) => {
    if (!body.trim()) throw new Error("The comment is empty.");
    return change(url, (comments) => [...comments, { id: randomUUID(), path, line, side, body: body.trim() }]);
  },
  removePendingComment: (url, id) => change(url, (comments) => comments.filter((c) => c.id !== id)),
  // Posted as one review; they stay pending if it fails, and any written meanwhile stay.
  submitReview: async (url) => {
    const comments = await list(url);
    if (comments.length === 0) throw new Error("There are no comments to submit.");
    await postReview(filed(url), comments);
    const sent = new Set(comments.map((c) => c.id));
    return change(url, (left) => left.filter((c) => !sent.has(c.id)));
  },
} satisfies Partial<Handlers>;
