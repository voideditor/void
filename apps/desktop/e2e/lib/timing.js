// Timing in the page, shared by the timed checks (speed.js, load.js): an interaction from its input to the first frame showing
// what was asked for, and how fast this computer is, to scale their limits by.

/**
 * In the page: times an interaction, from its input (the gesture's first event, a press or a key;
 * or the time given, for a shortcut the main process takes) to the first frame drawn once each of
 * `dones` holds (checked as the page changes, and at each frame): that frame made, the task after it.
 */
function installTimer() {
  let watch = null;
  const now = () => performance.timeOrigin + performance.now();
  const noted = (event) => {
    if (watch && watch.start === null && !watch.given) watch.start = performance.timeOrigin + event.timeStamp;
  };
  for (const type of ["pointerdown", "mousedown", "keydown"]) addEventListener(type, noted, true);
  const look = () => {
    if (watch) watch.dones.forEach((done, i) => !watch.seen[i] && done() && (watch.seen[i] = true));
  };
  new MutationObserver(() => window.timer.atFrames || look()).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.timer = {
    /** Checked at each frame alone: what `dones` measure would have the page laid out in the middle of its work, over and over (freeze.js, which times that work). */
    atFrames: false,
    watch(dones, given) {
      if (dones.some((done) => done())) throw new Error("It shows already.");
      const w = (watch = { dones, given, start: null, seen: dones.map(() => false), ends: dones.map(() => null) });
      const frame = () => {
        if (watch !== w) return;
        look();
        for (const [i, seen] of w.seen.entries()) {
          if (!seen || w.ends[i] !== null) continue;
          w.ends[i] = 0;
          const channel = new MessageChannel();
          channel.port1.onmessage = () => (w.ends[i] = now());
          channel.port2.postMessage(null);
        }
        if (w.ends.some((end) => end === null)) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    from(start) {
      watch.start = start;
    },
    result: () => (watch && watch.start !== null && watch.ends.every((end) => end) ? watch.ends.map((end) => end - watch.start) : null),
    /** When the last of the frames showing what was asked for was made. */
    drawn: () => (watch && watch.ends.every((end) => end) ? Math.max(...watch.ends) : null),
  };
}

/**
 * In the page: how long this computer takes for a fixed piece of what an interaction does, timed as `timer` times one (its
 * work, then the frame it's drawn in): 20000 records made, sorted, filtered and copied, then 1500 rows of their text laid out
 * over the page and drawn. In a shadow root, fixed and contained, so the app's styles and layout have no part in it. Done
 * `rounds` times, the page idle before each: the median.
 */
async function calibration(rounds) {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const drawn = () =>
    new Promise((r) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => r();
      channel.port2.postMessage(null);
    });
  const idle = () => new Promise((r) => setTimeout(() => requestIdleCallback(r, { timeout: 1000 }), 50));
  const WORDS = "the a of to and in is it that was for on are with as be at one have this from or had by word but what some we can out".split(" ");
  const once = async () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    await frame();
    const start = performance.now();
    const records = Array.from({ length: 20000 }, (_, i) => ({ id: i, name: `${WORDS[Math.floor(random() * WORDS.length)]} ${Math.floor(random() * 1e6)}`, size: random() * 100, tags: [i % 7, i % 11] }));
    records.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id));
    const rows = JSON.parse(JSON.stringify(records.filter((r) => r.size > 25).map((r) => ({ ...r, label: `${r.name} · ${r.size.toFixed(1)}` }))));
    const host = document.createElement("div");
    host.style.cssText = "position: fixed; inset: 0; z-index: 2147483647; contain: strict";
    const box = document.createElement("div");
    box.style.cssText = "position: absolute; inset: 0; overflow: hidden; background: #fff; font: 13px/18px system-ui";
    for (const record of rows.slice(0, 1500)) {
      const row = document.createElement("div");
      row.style.cssText = "display: flex; gap: 6px; padding: 2px 8px; border-bottom: 1px solid rgba(128, 128, 128, 0.2)";
      const parts = [["span", record.label], ["b", record.tags.join(", ")], ["i", `#${record.id}`]];
      row.append(...parts.map(([tag, text]) => Object.assign(document.createElement(tag), { textContent: text })));
      box.append(row);
    }
    host.attachShadow({ mode: "open" }).append(box);
    document.body.append(host);
    box.getBoundingClientRect();
    const laid = performance.now();
    await frame();
    const framed = performance.now();
    await drawn();
    const time = laid - start + (performance.now() - framed);
    host.remove();
    await frame();
    return time;
  };
  const times = [];
  for (let i = 0; i < rounds; i++) {
    await idle();
    times.push(await once());
  }
  return Math.round(times.sort((a, b) => a - b)[Math.floor(rounds / 2)] * 10) / 10;
}

module.exports = { installTimer, calibration };
