/**
 * A link to a chat in this app, as an agent writes one for the user: [its title](void-desktop://chat/<its id>), which opens it.
 * Not void://, the original Void editor's (legacy.voideditor.com): that one's registered with the OS, which would open the editor with it.
 */
export const chatLink = (title: string, id: string) => `[${title.replace(/[\\[\]]/g, "\\$&")}](void-desktop://chat/${id})`;

/** The chat a link's to: its id; null for any other address. Older chats' links say void:// or, from before Void, dispatch://. */
export function linkedChat(href: string): string | null {
  return /^(?:void-desktop|void|dispatch):\/\/chat\/([\w-]+)$/.exec(href)?.[1] ?? null;
}

/**
 * A link to a preview an agent made (main/previews.ts), as it writes one for the user: [its title](void-desktop://chat/<the
 * chat whose agent made it>/preview/<its id>), shown as that chat › the preview; clicked, it opens that chat, its page in front
 * in the chat's column, its server started again if it stopped. Never its address: that changes each time its server starts,
 * and in time it's another's.
 */
export const previewLink = (title: string, id: string, chat: string) => `[${title.replace(/[\\[\]]/g, "\\$&")}](void-desktop://chat/${chat}/preview/${id})`;

/** The preview a link's to, and the chat whose agent made it; null for any other address. */
export function linkedPreview(href: string): { chat: string; id: string } | null {
  const [, chat, id] = /^void-desktop:\/\/chat\/([\w-]+)\/preview\/([\w-]+)$/.exec(href) ?? [];
  return chat && id ? { chat, id } : null;
}
