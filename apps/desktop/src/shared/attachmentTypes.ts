/** Check before reading, both in the native picker and for files dropped or pasted from disk. */
export const MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024;
export const LINKED_FILE = "application/x-void-file-reference";

/** Which attachments can go into a model prompt as media. The chat keeps files of every type. */
export const inlineImage = (type: string) => type === "image/png" || type === "image/jpeg" || type === "image/gif" || type === "image/webp";
export const inlineFile = (type: string) => inlineImage(type) || type === "application/pdf";
