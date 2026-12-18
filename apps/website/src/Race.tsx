import { useEffect, useRef, useState } from "react";
import { type Dataset, datasets, diskAt, formatMB, formatSeconds, lanes, ratio, result } from "./benchmarks";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Replays the measured runs at real speed: every bar grows at the same rate and stops at its measured time. */
export function Race() {
  const [dataset, setDataset] = useState<Dataset>(datasets[0]);
  const rows = lanes.map((lane) => ({ lane, r: result(dataset, lane.id) }));
  const total = Math.max(...rows.map(({ r }) => r.seconds));

  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const startedAt = useRef(0);
  const hasStarted = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  const start = () => {
    hasStarted.current = true;
    if (prefersReducedMotion()) {
      setRunning(false);
      setElapsed(total);
      return;
    }
    startedAt.current = performance.now();
    setElapsed(0);
    setRunning(true);
  };
  const latestStart = useRef(start);
  latestStart.current = start;

  useEffect(() => {
    if (!running) return;
    let frame = requestAnimationFrame(function tick(now) {
      const t = (now - startedAt.current) / 1000;
      if (t >= total) {
        setElapsed(total);
        setRunning(false);
        return;
      }
      setElapsed(t);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, total]);

  // Start on its own the first time the race scrolls into view.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasStarted.current) {
          latestStart.current();
          observer.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Picking another repo size re-runs the race for it.
  useEffect(() => {
    if (hasStarted.current) latestStart.current();
  }, [dataset]);

  const finished = !running && elapsed >= total;
  const cow = result(dataset, "cow");
  const git = result(dataset, "git");

  return (
    <div className="race" ref={root}>
      <div className="race-top">
        <div className="segmented" role="group" aria-label="Repo size">
          {datasets.map((d) => (
            <button key={d.id} type="button" aria-pressed={d.id === dataset.id} onClick={() => setDataset(d)}>
              {d.label}
            </button>
          ))}
        </div>
        <div className="clock" aria-hidden="true">
          {elapsed.toFixed(2)} s
        </div>
        {running ? (
          <button
            type="button"
            className="button"
            onClick={() => {
              setRunning(false);
              setElapsed(total);
            }}
          >
            Skip to the end
          </button>
        ) : (
          <button type="button" className="button primary" onClick={start}>
            {elapsed > 0 ? "Race again" : "Start the race"}
          </button>
        )}
      </div>
      <p className="race-detail">{dataset.detail}</p>

      <ol className="lanes">
        {rows.map(({ lane, r }) => {
          const t = Math.min(elapsed, r.seconds);
          const done = elapsed >= r.seconds;
          return (
            <li key={lane.id} className={`lane${lane.ours ? " ours" : ""}${done ? " done" : ""}`}>
              <div className="lane-label">
                <span className="lane-name">{lane.name}</span>
                <code className="lane-cmd" title={lane.command}>
                  {lane.command}
                </code>
              </div>
              <div className="track">
                <div className="bar" style={{ width: `${(t / total) * 100}%` }} />
              </div>
              <div className="lane-result">
                <span className="lane-time">{formatSeconds(t)}</span>
                <span className="lane-disk">{formatMB(diskAt(dataset, lane.id, t))} of disk</span>
                <span className={`chip ${r.includesIgnored ? "yes" : "no"}`} data-visible={done}>
                  {r.includesIgnored ? "node_modules ready" : "needs npm install"}
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="race-summary" aria-live="polite">
        {finished
          ? `Efficient Worktrees finished in ${formatSeconds(cow.seconds)}: ${ratio(git.seconds, cow.seconds)} faster than git worktree add, with ${ratio(git.diskMB, cow.diskMB)} less disk and node_modules already in place.`
          : " "}
      </p>

      <details className="race-table">
        <summary>Exact numbers for the {dataset.label.toLowerCase()}</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Approach</th>
                <th scope="col">Time</th>
                <th scope="col">Extra disk</th>
                <th scope="col">First git status</th>
                <th scope="col">node_modules</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ lane, r }) => (
                <tr key={lane.id}>
                  <th scope="row">{lane.name}</th>
                  <td>{formatSeconds(r.seconds)}</td>
                  <td>{formatMB(r.diskMB)}</td>
                  <td>{r.statusMs} ms</td>
                  <td>{r.includesIgnored ? "included" : "not included"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
