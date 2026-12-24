/** A line in the function's log (CloudWatch), as JSON. */
export function log(message: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ message, ...fields }));
}

/** An error as a run keeps it: its message, cut to a size a row and a check can show. */
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > 2000 ? `${text.slice(0, 1999)}…` : text;
}

/** A text cut to `max` characters, with an ellipsis where it was cut. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** An environment variable the function needs (infra/stack.ts sets them). */
export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} isn’t set.`);
  return value;
}
