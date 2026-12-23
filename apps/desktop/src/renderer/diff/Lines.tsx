import clsx from "clsx";
import { Fragment, memo, useMemo, type ReactNode } from "react";
import { runsOf, type Colors } from "./color";
import { useColors } from "./read";
import { rowsOf, type ChangedFile, type Line } from "./text";

/** What's under a file's lines (a pull request's comments), by the line each is on: its side and number there (`spotsOf`). */
export type Notes = ReadonlyMap<string, ReactNode>;

/** Where a line is, as GitHub has it: on the left by its number before, on the right by its number now; one that's not changed, both. */
export const spotsOf = ({ old, now }: Pick<Line, "old" | "now">): string[] => [...(now === null ? [] : [`RIGHT:${now}`]), ...(old === null ? [] : [`LEFT:${old}`])];

/** A line's characters drawn, at most (a bundle's one line can be megabytes): the rest told, not drawn. */
const MOST = 10_000;

function code(line: Line, colors: Colors | null, at: number): ReactNode {
  if (!line.text) return " ";
  const text = line.text.slice(0, MOST);
  const more = line.text.length - text.length;
  return (
    <>
      {colors ? runsOf(text, colors, at).map((run, i) => (run.className ? <span key={i} className={run.className}>{run.text}</span> : run.text)) : text}
      {more > 0 && <span className="diff-more">{` … ${more.toLocaleString()} more characters`}</span>}
    </>
  );
}

/**
 * A piece of a file's lines, as a table: each its numbers before and now, and its code, colored once its colors are in (nothing
 * moves as they come). `onLineClick`, a line's numbers clicked, to comment on it; `notes`, what's under them.
 */
export const Lines = memo(function Lines({ file, index, notes, onLineClick }: { file: ChangedFile; index: number; notes?: Notes | undefined; onLineClick?: ((line: Line) => void) | undefined }) {
  const piece = file.pieces[index];
  // Each line with its place among the piece's: its colors go by it.
  const rows = useMemo(() => {
    let lines = 0;
    return (piece ? rowsOf(file, piece) : []).map((row) => ({ row, at: "head" in row ? lines : lines++ }));
  }, [file, piece]);
  const { colors, from } = useColors(file, index);
  return (
    <table className={clsx("diff", onLineClick && "commentable")}>
      <colgroup>
        <col className="diff-gutter-col" />
        <col className="diff-gutter-col" />
        <col />
      </colgroup>
      <tbody>
        {rows.map(({ row, at }, i) => {
          if ("head" in row) return <tr key={i} className="diff-decoration"><td colSpan={3} className="diff-decoration-content">{row.head}</td></tr>;
          const gutter = `diff-gutter diff-gutter-${row.kind}`;
          const pick = onLineClick && (() => onLineClick(row));
          const under = notes && spotsOf(row).flatMap((spot) => notes.get(spot) ?? []);
          return (
            <Fragment key={i}>
              <tr className="diff-line">
                <td className={gutter} onClick={pick}>{row.old}</td>
                <td className={gutter} onClick={pick}>{row.now}</td>
                <td className={`diff-code diff-code-${row.kind}`}>{code(row, colors, from + at)}</td>
              </tr>
              {!!under?.length && <tr className="diff-widget"><td colSpan={3} className="diff-widget-content">{under}</td></tr>}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
});
