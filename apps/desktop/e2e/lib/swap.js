// A name swapped in place (docs/design.md, Names: NameIn's .name-crossfade), seen frame by frame: the old name fading out as the
// new one fades in, where it was, nothing around it moving. In the page, each frame (requestAnimationFrame) and each change to
// the page (a MutationObserver: what's never drawn too), for each place watched, what its name's element shows (its name at
// rest, or the two it's swapping and how opaque each is), where its words start, and where it and what mustn't move are.

/**
 * Starts keeping what `places` show, in the page: { [place]: { name: its name's element (a selector), still: selectors of
 * what mustn't move or change size } }.
 */
async function watchSwaps(page, places) {
  await page.evaluate((places) => {
    const tenth = (n) => Math.round(n * 10) / 10;
    const box = (el) => {
      const r = el?.getBoundingClientRect();
      return r ? [r.left, r.top, r.width, r.height].map(tenth) : null;
    };
    const range = document.createRange();
    // Where an element's own words start, and how tall their line is.
    const words = (el) => {
      const text = [...el.childNodes].find((n) => n.nodeType === 3);
      if (!text) return null;
      range.selectNode(text);
      const r = range.getBoundingClientRect();
      return [r.left, r.top, r.height].map(tenth);
    };
    // Cut short with an ellipsis: its words wider than it, ending in one.
    const cut = (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis";
    const shown = (el) => ({ text: el.textContent, opacity: Number(getComputedStyle(el).opacity), at: words(el), cut: cut(el) });
    const state = () =>
      Object.fromEntries(
        Object.entries(places).map(([place, { name, still = [] }]) => {
          const el = document.querySelector(name);
          if (!el) return [place, null];
          const was = el.querySelector(":scope > .name-out");
          const now = el.querySelector(":scope > .name-in");
          const swapping = el.classList.contains("name-crossfade");
          // Add the two opacities in isolation so shared letters stay at full brightness. Only the incoming name is announced.
          const blended = swapping && getComputedStyle(el).isolation === "isolate" && [was, now].every((layer) => layer && getComputedStyle(layer).mixBlendMode === "plus-lighter");
          const accessible = was?.getAttribute("aria-hidden") === "true" && now?.getAttribute("aria-hidden") !== "true";
          // Its box but its width (a name's own), and what mustn't move.
          const [left, top, , height] = box(el);
          const rest = swapping ? null : el.textContent;
          return [place, { rest, at: swapping ? null : words(el), cut: !swapping && cut(el), was: was && shown(was), now: now && shown(now), swapping, blended, accessible, box: [left, top, height], still: still.map((s) => box(document.querySelector(s))) }];
        }),
      );
    const log = [];
    const keep = (kind) => {
      const current = state();
      const s = JSON.stringify(current);
      // Keep each animation frame even if a DOM mutation already recorded the same opacities in this frame.
      if (log.at(-1)?.s !== s || (kind === "frame" && Object.values(current).some((p) => p?.swapping))) log.push({ kind, t: Math.round(performance.now()), s });
    };
    const session = { log, on: true, observer: new MutationObserver(() => keep("dom")) };
    window.__swaps = session;
    session.observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    const frame = () => {
      if (!session.on) return;
      keep("frame");
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, places);
}

/** Stops keeping them: what each place showed, each frame or change, in turn. */
async function stopSwaps(page) {
  return page.evaluate(() => {
    window.__swaps.on = false;
    window.__swaps.observer.disconnect();
    return window.__swaps.log.map(({ kind, t, s }) => ({ kind, t, ...JSON.parse(s) }));
  });
}

/** The same place and size (left, top…: within half a pixel), or both not there. */
const near = (a, b, d = 0.5) => (a === null && b === null) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= d));

/**
 * What's wrong with `place`'s swap of `from` for `to`, in what stopSwaps kept: nothing if it showed `from` at rest, then the
 * two (each frame `from` fading out as `to` fades in, their opacities adding up to one, `from`'s only ever less and `to`'s
 * more, partway at least once; each cut short, or not, as at rest), then `to` at rest, and never `from` again; its words
 * starting where they did all along, and neither it nor what mustn't move moving or changing size from the moment before
 * the swap to the moment after. With `swap` false: `to` at once, never the two, nor `from` once it's there.
 */
function swapProblems(log, place, from, to, { swap = true } = {}) {
  const seen = log.flatMap((s) => (s[place] ? [{ kind: s.kind, t: s.t, ...s[place] }] : []));
  const problems = [];
  const first = seen.findIndex((s) => s.rest === from);
  const firstSwap = seen.findIndex((s) => s.swapping);
  const lastSwap = seen.findLastIndex((s) => s.swapping);
  const firstTo = seen.findIndex((s) => s.rest === to);
  if (firstTo < 0) problems.push(`never ${JSON.stringify(to)} at rest`);
  if (!swap) {
    if (firstSwap >= 0) problems.push("swapped, where it should be at once");
  } else if (first < 0) problems.push(`never ${JSON.stringify(from)} at rest`);
  else if (firstSwap < 0) problems.push("no swap");
  else {
    const swaps = seen.slice(firstSwap, lastSwap + 1);
    if (!swaps.every((s) => s.swapping && s.was?.text === from && s.now?.text === to)) problems.push(`not ${JSON.stringify(from)} for ${JSON.stringify(to)} all along: ${JSON.stringify(swaps.map((s) => [s.was?.text, s.now?.text]))}`);
    if (!swaps.every((s) => s.blended)) problems.push("the two layers must blend additively within the title");
    if (!swaps.every((s) => s.accessible)) problems.push("only the incoming name should be exposed to assistive technology");
    const ops = swaps.filter((s) => s.was && s.now).map((s) => [s.was.opacity, s.now.opacity]);
    if (ops.some(([a, b]) => Math.abs(a + b - 1) > 0.02)) problems.push(`opacities not adding up to one: ${JSON.stringify(ops)}`);
    if (ops.some(([a, b], i) => i > 0 && (a > ops[i - 1][0] + 0.001 || b < ops[i - 1][1] - 0.001))) problems.push(`opacities back and forth: ${JSON.stringify(ops)}`);
    if (!swaps.some((s) => s.kind === "frame" && s.was && s.was.opacity > 0.05 && s.was.opacity < 0.95)) problems.push(`no frame partway: ${JSON.stringify(swaps.map(({ t, kind, was, now }) => [t, kind, was?.opacity, now?.opacity]))}`);
    if (firstTo < lastSwap || first > firstSwap) problems.push("not at rest before and after it");
    const cut = (text) => seen.find((s) => s.rest === text)?.cut;
    if (!swaps.every((s) => s.was?.cut === cut(from) && s.now?.cut === cut(to))) problems.push(`cut short otherwise than at rest: ${JSON.stringify({ from: cut(from), to: cut(to), swaps: swaps.map((s) => [s.was?.cut, s.now?.cut]) })}`);
  }
  // From the moment before it to the moment after: where its words start, its box, and what mustn't move.
  const [a, b] = swap ? [firstSwap, lastSwap] : [firstTo, firstTo];
  if (a >= 0) {
    const around = seen.slice(Math.max(0, a - 1), b + 2);
    const starts = around.flatMap((s) => (s.swapping ? [s.was?.at, s.now?.at] : [s.at]));
    if (!starts.every((at) => near(at, starts[0]))) problems.push(`its words moved: ${JSON.stringify(starts)}`);
    if (!around.every((s) => near(s.box, around[0].box) && s.still.every((box, i) => near(box, around[0].still[i])))) problems.push(`something moved: ${JSON.stringify(around.map((s) => [s.box, s.still]))}`);
  }
  if (firstTo >= 0 && seen.slice(firstTo).some((s) => s.rest === from || s.swapping)) problems.push(`${JSON.stringify(from)} again after`);
  return problems;
}

module.exports = { watchSwaps, stopSwaps, swapProblems };
