import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { decoded, FileLinks } from "./fileLinks";
import { domFinder } from "./find/dom";
import { provideFinder } from "./find/finder";
import { Markdown } from "./Markdown";
import { hasHeading, piecesOf, slugOf, wordsOf } from "./markdownPieces";
import { Near, NearList, NearView } from "./near";
import { useStableCallbacks } from "./queries";

interface MarkdownFileProps {
  text: string;
  /** The worktree whose files it can link; null without one. */
  cwd: string | null;
  /** The folder it's in, which its links start from; none for an attachment. */
  folder?: string | undefined;
  onOpen: (file: string, line: number | null) => void;
}

/**
 * A Markdown file as it reads (docs/design.md, A Markdown file), only what's near the view drawn. Its links open the files they
 * name, from its own folder, and go to its headings.
 */
export function MarkdownFile({ text, cwd, folder, onOpen }: MarkdownFileProps) {
  const pieces = useMemo(() => piecesOf(text), [text]);
  const [near] = useState(() => new NearView());
  const stable = useStableCallbacks({ onOpen });
  const box = useRef<HTMLDivElement>(null);
  // ⌘F finds in it, not in the files' names beside it, as it does in an editor (docs/design.md, Find).
  useLayoutEffect(() => {
    const el = box.current;
    return el ? provideFinder(el, (found, clear) => domFinder(el, found, clear)) : undefined;
  }, []);
  const goTo = (name: string) => {
    const here = (): Element | undefined | null =>
      box.current?.querySelector(`#${CSS.escape(name)}`) ?? [...(box.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])].find((heading) => slugOf(heading.textContent) === name.toLowerCase());
    if (!here()) near.goTo(pieces.find((piece) => hasHeading(piece, name.toLowerCase())));
    here()?.scrollIntoView({ block: "start" });
  };
  const onClick = (event: MouseEvent) => {
    const href = event.target instanceof Element ? event.target.closest("a")?.getAttribute("href") : null;
    if (!href?.startsWith("#")) return;
    event.preventDefault();
    goTo(decoded(href.slice(1)));
  };
  return (
    // Focused as it's clicked, so ⌘S there saves its edits.
    <div className="markdown-file" ref={box} tabIndex={-1} onClick={onClick}>
      <FileLinks worktree={cwd} folder={folder} onOpen={stable.onOpen}>
        <NearList view={near} items={pieces} roomOf={(piece) => piece.room} wordsOf={wordsOf} className="markdown-pieces">
          {(piece, i) => <Near key={i} id={piece} room={piece.room} words={() => wordsOf(piece)} className="markdown-piece">{() => <Markdown text={piece.text} />}</Near>}
        </NearList>
      </FileLinks>
    </div>
  );
}
