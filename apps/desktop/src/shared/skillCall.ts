/**
 * The skill a message calls (docs/design.md, Skills): `/name` at its start, then what it's for (`args`), as Claude Code takes
 * one. Null for any other message, one that starts with a path (/usr/bin) too.
 */
export function skillCall(text: string): { name: string; args: string } | null {
  const [, name, args = ""] = /^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(text.trim()) ?? [];
  return name === undefined ? null : { name: name.toLowerCase(), args };
}

/**
 * What a skill says, with what it's called with put in as Claude Code puts it: $ARGUMENTS, all of it; $ARGUMENTS[0] or $0, its
 * first word (or more, "in quotes"), $1 the next; one it wasn't given, left as written; \$0, a plain $0.
 */
export function withArguments(content: string, args: string): string {
  const each = Array.from(args.matchAll(/"([^"]*)"|'([^']*)'|\S+/g), ([whole, double, single]) => double ?? single ?? whole);
  return content.replace(/(\\*)\$(?:ARGUMENTS(?:\[(\d+)\])?|(\d+)(?!\w))/g, (whole: string, slashes: string, indexed?: string, short?: string) => {
    if (slashes.length === 1) return whole.slice(1);
    const at = indexed ?? short;
    const given = at === undefined ? args : each[Number(at)];
    return given === undefined ? whole : slashes + given;
  });
}
