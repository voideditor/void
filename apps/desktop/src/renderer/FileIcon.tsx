import { getIcon } from "seti-icons";

/**
 * A file's icon by its name, as VS Code shows it: its Seti icon in VS Code's color for it (styles.css's --seti-*), in a box `size`
 * across. Their glyphs leave room around them, so, as in VS Code, they're drawn half as big again, over the box's sides.
 */
export function FileIcon({ name, size }: { name: string; size: number }) {
  // JavaScript's and TypeScript's modules and CommonJS files (.mjs, .cts) have theirs in VS Code too, which Seti's names leave out.
  const { svg, color } = getIcon(name.replace(/\.[mc]([jt]s)$/, ".$1"));
  return <span className="file-icon" aria-hidden style={{ width: size, height: size, color: `var(--seti-${color})` }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
