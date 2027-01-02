// What every frame draws, around something done, and what's wrong with the frames in between: the checks' eyes for
// flashes and jitters (e2e/jitter-*.js, every control of every screen: lib/jitter.js, lib/crawl.js).
//
// In the page, each frame, once laid out (a ResizeObserver made in the frame, after the app's own, runs last), everything
// that paints is an atom: a box's fill, border or shadow (B), a run of words (T), an icon (I), an image (M), a canvas (C),
// a frame (F), a field's value (V); each with where it is, to the pixel, and how it looks (colors, font, opacity, a
// rotation). A frame is the set of its atoms; only the changes are kept.
//
// The rule, from docs/design.md ("Nothing on a page comes in after it, a frame late"): every frame from the one before
// something's done to the one it settles in is the frame before or the frame after, whole. One that isn't is
//   - a flash: it draws something neither before nor after draws (a blank, a spinner, a placeholder, words a frame early);
//   - a gap: something before and after both draw isn't there (a panel blanking, a row dropping out and back);
//   - a jitter: something before and after draw at one place is somewhere else (a jump, a scroll that comes back);
//   - late: it's part before, part after (a tab chosen a frame before its content shows);
// and after the frame after, the frame before again is a flicker. A blank frame (neither old nor new) is a blank.
//
// What moves as it should isn't held to it: a CSS animation or transition's own (a spinner turning, a switch's thumb
// sliding, an error popup sliding in: what it's on is looked at for whether it's there and what it says, not where it is or
// its opacity); while one grows something (a tool call opening), what's drawn may be between where it was and where it
// goes, nothing new in it, and what fades as it grows (the task box's title and choices, easing in from nothing) is what
// before or after draws, however it looks. A view transition's frames are its snapshots, not the page: skipped. Tooltips (shown a while after
// the pointer stops), a page's loader (once that's taken a while: docs/design.md, Page loading) and the macOS scrollbar aren't
// looked at.
// Where a check says so: a stop on the way, whole and kept (a submenu opening a moment after its item's pointed at, as
// Radix has it; the theme, whose colors the system brings a frame or two after its name); and, where what was under the
// still pointer is gone (a menu picked from or shut, a page a click opened), the browser's :hover moving a frame after (a
// row's buttons shown on hover), not the app's. And
// where a check waits on what the page says is busy (`busy`, aria-busy: what's typed not answered yet, as Plugins' search
// till its wait's up and the registry's replied), the watch lasts till nothing is, the answer part of it however long it
// takes; a frame shown meanwhile, kept a while, whole, is a stop (what's typed, the last answer still under it).

/** Installed in the page (page.evaluate(recorder)): window.__frames. */
function recorder() {
  if (window.__frames) return;
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0";
  probe.setAttribute("data-frames-probe", "");
  document.documentElement.appendChild(probe);

  // What an animation moves: the page's layout (something grows), where its own thing is (it turns, slides), or how it looks.
  const LAYOUT = /^(height|width|min-|max-|margin|padding|top|left|right|bottom|inset|flex|grid|gap|font|line-height|letter-spacing|word-spacing|border-(top-|right-|bottom-|left-)?width|white-space|display)/;
  const MOTION = /^(transform|translate|scale|rotate|offset)/;
  const NEVER = "[data-frames-probe], .tooltip, [role=tooltip], .page-loading-mark";
  let ignore = NEVER;
  // Looking at each frame; and keeping what they draw, for a watch (start to stop).
  let on = false;
  let keeping = false;
  // Since when nothing's kept them (a watch stopped, a settle asked for): looked at a while after, for the next.
  let idle = 0;
  let frame = 0;
  let started = 0;
  let prev = new Map();
  let first = null;
  let firstHover = 0;
  let log = [];
  let quiet = 0;
  // What says what's done isn't answered yet, where it's waited on (a selector), and whether it was there, the last frame.
  let busy = null;
  let busied = false;
  const isBusy = () => !!busy && !!document.querySelector(busy);
  const range = document.createRange();
  const round = (n) => Math.round(n);
  const hash = (s) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  };
  const css = (p) => p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const transparent = (c) => c === "rgba(0, 0, 0, 0)" || c === "transparent";

  /** What each running animation's on, what it moves, and which CSS transitions are still in progress. */
  const animating = () => {
    const on = new Map();
    let layout = false;
    for (const a of document.getAnimations()) {
      if (a.playState !== "running") continue;
      // A scroll's (the edges' fades): no time passes in it.
      if (a.timeline && !(a.timeline instanceof DocumentTimeline)) continue;
      const target = a.effect?.target;
      // One on a pseudo-element (a moved row's ::before flash, moved.ts): none's looked at, and it's over nothing of its element's.
      if (!target || a.effect.pseudoElement) continue;
      const transition = a instanceof CSSTransition;
      const props = transition ? [a.transitionProperty] : a.effect.getKeyframes().flatMap((k) => Object.keys(k)).map(css);
      const kinds = on.get(target) ?? new Set();
      // Wait for the actual endpoint of keyframed highlights as well as transitions. An infinite
      // spinner has no endpoint; a finite highlight otherwise leaves a wildcard for the next click.
      if (transition || Number.isFinite(a.effect.getComputedTiming().endTime)) kinds.add("transition");
      if (transition) {
        // An outgoing control can still be visible as its replacement lights up. A delay before it starts still counts.
        if (a.transitionProperty === "opacity" && a.currentTime >= a.effect.getTiming().delay && a.effect.getKeyframes().at(-1)?.opacity === "0") kinds.add("exit");
        // One fading in, up from nothing: there from its first frame, however faint (that frame draws it at 0).
        else if (a.transitionProperty === "opacity" && Number(a.effect.getKeyframes().at(-1)?.opacity) > 0) kinds.add("enter");
      }
      for (const p of props) {
        if (["offset", "computed-offset", "easing", "composite"].includes(p) || p.startsWith("--")) continue;
        if (LAYOUT.test(p)) {
          kinds.add("layout");
          layout = true;
        } else if (MOTION.test(p)) kinds.add("motion");
        else kinds.add("look");
      }
      if (kinds.size) on.set(target, kinds);
    }
    return { on, layout };
  };

  /** The page's atoms now: atom → how many. */
  const snapshot = () => {
    const atoms = new Map();
    const add = (atom) => atoms.set(atom, (atoms.get(atom) ?? 0) + 1);
    const { on: moving, layout } = animating();
    let transitioning = false;
    const view = [0, 0, innerWidth, innerHeight];
    // Each element under its clip (what an ancestor that clips lets show), its opacity, and an animation over it.
    // Each element under its clip, its opacity, an animation over it, and its opacity leaving out what's fading in (solid).
    const stack = [[document.body, view, 1, "", 1]];
    while (stack.length) {
      const [el, clip, opacity, anim, solid] = stack.pop();
      if (el.matches(ignore)) continue;
      const style = getComputedStyle(el);
      if (style.display === "none") continue;
      const kinds = moving.get(el);
      if (kinds?.has("transition")) transitioning = true;
      const alpha = opacity * Number(style.opacity);
      const solidAlpha = solid * (kinds?.has("enter") ? 1 : Number(style.opacity));
      // Under a motion (it turns or slides): looked at for being there; under a look's (a fade): not for its opacity or colors.
      const under = anim + (kinds?.has("motion") ? "m" : "") + (kinds?.has("exit") ? "x" : kinds?.has("look") ? "l" : "") + (kinds?.has("enter") ? "e" : "");
      // Fading in, still too faint to see (its first frame draws it at 0): "in", there only if it's there once settled (a
      // status icon fading in as its row's ⋯ shows at once isn't a frame late; one gone before it's seen was never drawn).
      // Faint for another reason (a hidden parent): not there.
      const faint = alpha < 0.02;
      if (faint && !(under.includes("e") && solidAlpha >= 0.02)) continue;
      const r = el.getBoundingClientRect();
      const fixed = style.position === "fixed";
      const box = fixed ? view : clip;
      const x0 = Math.max(r.left, box[0]);
      const y0 = Math.max(r.top, box[1]);
      const x1 = Math.min(r.right, box[2]);
      const y1 = Math.min(r.bottom, box[3]);
      const sized = r.width > 0 && r.height > 0;
      const shows = x1 > x0 && y1 > y0;
      // Out of sight (scrolled past, under a fold): nothing in it shows either.
      if (sized && !shows) continue;
      const visible = style.visibility === "visible";
      const moved = under.includes("m");
      const fading = faint ? "in" : under.includes("x") ? "out" : under.includes("l") ? "*" : null;
      // An atom: its kind | where it is | what it is | its turn (a transform) | how it looks. Under an animation, where (~, and
      // then its turn) or how (*) is any. An opacity transition to zero (out) also marks what may be leaving.
      const at = moved ? "~" : `${round(r.left)},${round(r.top)},${round(r.width)},${round(r.height)}`;
      const op = alpha > 0.98 ? "" : `;o${alpha.toFixed(2)}`;
      const how = (colors) => fading ?? `${colors}${op}`;
      const turn = !moved && style.transform !== "none" ? style.transform : "";
      if (visible && sized && shows) {
        const bg = style.backgroundColor;
        const image = style.backgroundImage;
        const border = ["Top", "Right", "Bottom", "Left"]
          .map((s) => (parseFloat(style[`border${s}Width`]) > 0 && !transparent(style[`border${s}Color`]) ? `${style[`border${s}Width`]} ${style[`border${s}Color`]}` : "-"))
          .join("/");
        const shadow = style.boxShadow;
        if (!transparent(bg) || image !== "none" || border !== "-/-/-/-" || shadow !== "none") {
          add(`B|${at}||${turn}|${how(`${bg};${image === "none" ? "" : hash(image)};${border};${shadow === "none" ? "" : hash(shadow)}`)}`);
        }
        const tag = el.localName;
        if (tag === "svg") {
          add(`I|${at}|${el.getAttribute("class") ?? ""};${hash(el.innerHTML)}|${turn}|${how(`${style.color};${style.fill};${style.stroke}`)}`);
          continue;
        }
        if (tag === "img") add(`M|${at}|${hash(el.currentSrc || el.src)}|${turn}|${how("")}`);
        else if (tag === "canvas") add(`C|${at}||${turn}|${how("")}`);
        else if (tag === "iframe") add(`F|${at}|${hash(el.src)}|${turn}|${how("")}`);
        else if (tag === "input" || tag === "textarea" || tag === "select") {
          if (el.type !== "checkbox" && el.type !== "radio") add(`V|${at}|${hash(el.value || el.placeholder || "")}|${turn}|${how(style.color)}`);
        }
      }
      // A diff's line: its words and where they are, one run however it's colored. Its colors come in after it, where they take
      // long to work out (docs/design.md, Nothing freezes): plain, then colored, isn't a flash; moved, or gone, it is.
      if (visible && el.matches(".diff-code")) {
        range.selectNodeContents(el);
        const t = range.getBoundingClientRect();
        const shown = Math.min(t.right, box[2]) > Math.max(t.left, box[0]) && Math.min(t.bottom, box[3]) > Math.max(t.top, box[1]);
        const text = el.textContent;
        if (shown && text.trim()) add(`T|${round(t.left)},${round(t.top)},${round(t.width)},${round(t.height)}|${style.fontSize} ${style.fontWeight};${text.replace(/\s+/g, " ").trim().slice(0, 60).replaceAll("|", "¦")};${hash(text)}|${turn}|`);
        continue;
      }
      // Its own words, where they are (not its box's edges: words don't move as a box around them grows).
      if (visible) {
        let text = "";
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        for (let n = el.firstChild; n; n = n.nextSibling) {
          if (n.nodeType !== 3 || !n.data.trim()) continue;
          text += n.data;
          if (!moved) {
            range.selectNode(n);
            const t = range.getBoundingClientRect();
            left = Math.min(left, t.left);
            top = Math.min(top, t.top);
            right = Math.max(right, t.right);
            bottom = Math.max(bottom, t.bottom);
          }
        }
        if (text) {
          const shown = moved || (Math.min(right, box[2]) > Math.max(left, box[0]) && Math.min(bottom, box[3]) > Math.max(top, box[1]));
          const where = moved ? "~" : `${round(left)},${round(top)},${round(right - left)},${round(bottom - top)}`;
          const words = text.replace(/\s+/g, " ").trim().slice(0, 60).replaceAll("|", "¦");
          if (shown) add(`T|${where}|${style.fontSize} ${style.fontWeight};${words};${hash(text)}|${turn}|${how(style.color)}`);
        }
      }
      const clips = style.overflowX !== "visible" || style.overflowY !== "visible" || style.contain.includes("paint");
      const inner = clips && sized ? [Math.max(r.left, box[0]), Math.max(r.top, box[1]), Math.min(r.right, box[2]), Math.min(r.bottom, box[3])] : box;
      for (let c = el.lastElementChild; c; c = c.previousElementSibling) stack.push([c, inner, alpha, under, solidAlpha]);
    }
    return { atoms, layout, transitioning };
  };

  // What the pointer's over, deepest first: the browser moves :hover a frame after what was under a still pointer goes.
  const ids = new WeakMap();
  let lastId = 0;
  let hovered = 0;
  const hover = () => {
    const all = document.querySelectorAll(":hover");
    const el = all[all.length - 1];
    if (!el) return 0;
    if (!ids.has(el)) ids.set(el, ++lastId);
    return ids.get(el);
  };
  const sample = () => {
    // A view transition's frames show its snapshots (the screen before, then the one after, as its CSS fades them: the Welcome
    // screen's steps), not the page: not looked at, the frame after it compared with the one before.
    if (document.activeViewTransition) {
      quiet = 0;
      return;
    }
    const { atoms, layout, transitioning } = snapshot();
    const over = hover();
    const moved = over !== hovered;
    hovered = over;
    const waits = isBusy();
    const turned = waits !== busied;
    busied = waits;
    const add = [];
    const del = [];
    for (const [atom, n] of atoms) {
      const was = prev.get(atom) ?? 0;
      for (let i = was; i < n; i++) add.push(atom);
    }
    for (const [atom, n] of prev) {
      const now = atoms.get(atom) ?? 0;
      for (let i = now; i < n; i++) del.push(atom);
    }
    if (add.length || del.length || layout) {
      if (keeping) log.push({ f: frame, t: Math.round(performance.now() - started), add, del, layout, hover: over, busy: waits });
      quiet = 0;
    } else {
      // The pointer's over something else, or the page busy or done, nothing else changed: kept, for whether a frame before
      // it was the browser's, or shown while the page was busy.
      if ((moved || turned) && keeping) log.push({ f: frame, t: Math.round(performance.now() - started), add, del, layout, hover: over, busy: waits });
      // A transition's wildcard can stay the same for many frames. Wait for its actual endpoint before the next watch.
      quiet = transitioning ? 0 : quiet + 1;
    }
    prev = atoms;
  };

  // What's waited for (the page quiet so many frames, the next frame): looked at after each frame, so it's known the frame it
  // holds, not a poll later.
  let waiting = [];
  const wake = () => {
    if (!waiting.length) return;
    const still = waiting.filter((w) => !w.ready());
    for (const w of waiting) if (!still.includes(w)) w.done(true);
    waiting = still;
  };
  const until = (ready, ms) =>
    new Promise((resolve) => {
      if (ready()) return resolve(true);
      const w = { ready, done: resolve };
      waiting.push(w);
      setTimeout(() => {
        waiting = waiting.filter((x) => x !== w);
        resolve(false);
      }, ms);
    });

  // One chain of frames at a time: a start ends the one before.
  let chain = 0;
  const tick = (mine) => {
    if (!on || mine !== chain) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (!on || mine !== chain) return;
      frame++;
      sample();
      wake();
      // Between watches, looked at only so long: the next one's settled frames, if it comes soon, are these.
      if (!keeping && !waiting.length && (quiet >= 120 || performance.now() - idle > 3000)) on = false;
    });
    observer.observe(probe);
    requestAnimationFrame(() => tick(mine));
  };
  /** Looking at each frame (`skip` not looked at), from now if it wasn't already, or was with another `skip`. */
  const look = (skip) => {
    const wanted = skip ? `${NEVER}, ${skip}` : NEVER;
    if (on && wanted === ignore) return;
    ignore = wanted;
    quiet = 0;
    prev = snapshot().atoms;
    hovered = hover();
    on = true;
    const mine = ++chain;
    requestAnimationFrame(() => tick(mine));
  };

  window.__frames = {
    /**
     * Once the page's frames have been unchanged `n` in a row and nothing's `wait` (a selector: what's busy), false if not in
     * `ms`; looking at each from now if it wasn't already: what was looked at just before (the last watch's frames, settled)
     * counts.
     */
    settled(n, skip = null, ms = 2500, wait = null) {
      look(skip);
      busy = wait;
      if (!keeping) idle = performance.now();
      const at = frame;
      return until(() => frame > at && quiet >= n && !isBusy(), ms);
    },
    /**
     * Starts keeping each frame: what's there now, then each frame's changes, and whether `wait` (a selector: what's busy) is
     * there. `skip`, a selector of what not to look at besides tooltips.
     */
    start(skip = null, wait = null) {
      look(skip);
      busy = wait;
      frame = 0;
      quiet = 0;
      log = [];
      started = performance.now();
      prev = snapshot().atoms;
      first = [...prev].flatMap(([atom, n]) => Array(n).fill(atom));
      hovered = hover();
      firstHover = hovered;
      busied = isBusy();
      keeping = true;
    },
    /**
     * Once the frames since start have been unchanged `n` in a row, the next one looked at first (what was just done is in
     * it), and nothing's busy (false, if not in `ms`).
     */
    quietFor(n, ms) {
      const at = frame;
      return until(() => frame > at && quiet >= n && !isBusy(), ms);
    },
    /** Once the next frame's been looked at. */
    nextFrame(ms = 1000) {
      const at = frame;
      return until(() => frame > at, ms);
    },
    /** Frames since the last one that changed. */
    get quiet() {
      return quiet;
    },
    get frame() {
      return frame;
    },
    /** Stops keeping them, and the frames: the first's atoms, then each frame's changes. */
    stop() {
      keeping = false;
      idle = performance.now();
      return { first, firstHover, log, frames: frame };
    },
    /** The atoms now (for a check's own use). */
    now: () => [...snapshot().atoms.keys()],
  };
}

/** The multiset `a` (atom → count) less `b`. */
function minus(a, b) {
  const out = [];
  for (const [atom, n] of a) for (let i = b.get(atom) ?? 0; i < n; i++) out.push(atom);
  return out;
}
const count = (list) => {
  const m = new Map();
  for (const a of list) m.set(a, (m.get(a) ?? 0) + 1);
  return m;
};
const same = (a, b) => a.size === b.size && [...a].every(([atom, n]) => b.get(atom) === n);
/** An atom's kind, where it is, what it is, its turn and how it looks. */
const split = (atom) => {
  const [kind, where, ...rest] = atom.split("|");
  const how = rest.pop();
  const turn = rest.pop();
  return { atom, kind, where, what: rest.join("|"), turn, how };
};
/** An atom without where it is: what it draws. */
const look = (atom) => atom.replace(/^([A-Z])\|[^|]*\|/, "$1||");
const animatedLook = (a) => a.how === "*" || a.how === "out" || a.how === "in";
/**
 * A frame's atoms with each one an animation's on (somewhere, ~, or looking some way, *) as the one before or after it is,
 * where there's one that it is; where it could be either (`coming`), the one that comes.
 */
function resolve(atoms, pool, coming = false) {
  let out = atoms;
  for (const [atom, n] of atoms) {
    if (pool.atoms.has(atom)) continue;
    const a = split(atom);
    if (a.where !== "~" && !animatedLook(a)) continue;
    // One that's free: not drawn as itself in the frame already (a switch's thumb sliding is that switch's, not one beside it
    // that looks the same).
    const free = (c) => (pool.atoms.get(c.atom) ?? 0) - (out.get(c.atom) ?? 0) >= n;
    const fits = (pool.byWhat.get(`${a.kind}|${a.what}`) ?? []).filter((c) => (a.where === "~" || (c.where === a.where && c.turn === a.turn)) && (animatedLook(a) || c.how === a.how) && free(c));
    const match = (coming && fits.find((c) => c.gone < 0)) || fits[0];
    // Fading in, unseen yet: the one it'll be, or nothing.
    if (!match && a.how !== "in") continue;
    if (out === atoms) out = new Map(atoms);
    out.delete(atom);
    if (!match) continue;
    // Only an actual exit from the before frame can fade away. New words or shifted geometry still fail the check.
    if (a.how === "out" && match.gone >= n) continue;
    out.set(match.atom, (out.get(match.atom) ?? 0) + n);
  }
  return out;
}
/** Before's and after's concrete atoms by kind and content, including how many leave. */
function poolOf(before, after) {
  const byWhat = new Map();
  const atoms = new Map(before);
  for (const [a, n] of after) atoms.set(a, Math.max(n, atoms.get(a) ?? 0));
  for (const a of atoms.keys()) {
    const p = split(a);
    if (p.where === "~" || animatedLook(p)) continue;
    p.gone = (before.get(a) ?? 0) - (after.get(a) ?? 0);
    const key = `${p.kind}|${p.what}`;
    byWhat.set(key, [...(byWhat.get(key) ?? []), p]);
  }
  return { atoms, byWhat };
}
const looks = (m) => {
  const out = new Map();
  for (const [atom, n] of m) out.set(look(atom), (out.get(look(atom)) ?? 0) + n);
  return out;
};

/**
 * What's wrong with the frames `stop` gave: each frame neither the one before nor the one after (an odd one), what it drew
 * that neither did (flash), what both drew that it didn't (gap), what's somewhere else (jitter), or nothing of either
 * (late: part before, part after); and a flicker, the frame before again after the frame after.
 */
function analyze({ first, firstHover, log }, { stops = 0, minStop = 50, hoverLag = false } = {}) {
  const before = count(first);
  const frames = [];
  let now = new Map(before);
  for (const { f, t, add, del, layout, hover, busy = false } of log) {
    now = new Map(now);
    for (const a of add) now.set(a, (now.get(a) ?? 0) + 1);
    for (const a of del) {
      const n = (now.get(a) ?? 0) - 1;
      if (n > 0) now.set(a, n);
      else now.delete(a);
    }
    frames.push({ f, t, atoms: now, layout, hover, busy });
  }
  const after = frames.length ? frames.at(-1).atoms : before;
  const pool = poolOf(before, after);
  for (const f of frames) {
    // One fading in where another was (a state's dot over the one it was: IconIn) could be either, by its place alone: the one
    // that comes, if the frame's the one after then. Else as ever: one put there a frame late still leaves its frame odd.
    const come = resolve(f.atoms, pool, true);
    f.atoms = same(come, after) ? come : resolve(f.atoms, pool);
  }
  // A stop on the way, where one's allowed (a submenu opening a moment after its item's pointed at): a frame that's neither
  // before nor after, kept at least `minStop` ms, whole. And one shown while the page said it was busy (what's typed, its
  // answer not in yet), where that was waited on, besides.
  const kept = frames
    .map((f, i) => ({ atoms: f.atoms, busy: f.busy, ms: (frames[i + 1]?.t ?? Infinity) - f.t }))
    .filter((f) => f.ms >= minStop && Number.isFinite(f.ms) && !same(f.atoms, before) && !same(f.atoms, after))
    .sort((a, b) => b.ms - a.ms);
  const waited = kept.filter((f) => f.busy).slice(0, 1);
  const allowed = [...waited, ...kept.filter((f) => !waited.includes(f)).slice(0, stops)].map((f) => f.atoms);
  const problems = [];
  const states = [];
  const beforeLooks = looks(before);
  const afterLooks = looks(after);
  for (const [i, { f, t, atoms, layout, hover }] of frames.entries()) {
    if (same(atoms, before)) {
      states.push("before");
      continue;
    }
    if (same(atoms, after)) {
      states.push("after");
      continue;
    }
    if (allowed.some((a) => same(atoms, a))) {
      states.push("stop");
      continue;
    }
    // The browser's own, where what was under the still pointer is gone (`hoverLag`: a menu picked from, or shut; a page a
    // click opened): its :hover moves a frame after (or its styles do), that frame the frame after, what's between a few
    // things shown on hover (a row's buttons, its background). Not the app's to draw sooner.
    const next = frames[i + 1];
    const was = i > 0 ? frames[i - 1].hover : firstHover;
    const absent = minus(after, atoms);
    const few = minus(atoms, after).length + absent.length <= 6 && absent.every((a) => !before.has(a));
    // The log holds changes, not every frame. A change two frames later isn't a one-frame hover lag.
    if (hoverLag && next?.f === f + 1 && (next.hover !== hover || hover !== was) && same(next.atoms, after) && few) {
      states.push("hover");
      continue;
    }
    // Neither: what's in it that's in neither, what's in both that's not in it.
    const union = new Map(before);
    for (const [a, n] of after) union.set(a, Math.max(n, union.get(a) ?? 0));
    const both = new Map();
    for (const [a, n] of before) if (after.has(a)) both.set(a, Math.min(n, after.get(a)));
    let extra = minus(atoms, union);
    let missing = minus(both, atoms);
    // A layout animation may move what changes position. It can't excuse losing or moving something
    // that's identical at both ends (e.g. a chat jumping while a panel elsewhere is opening).
    if (layout && !missing.length) {
      // Something growing: what's drawn may be anywhere between, but nothing else, and nothing gone.
      const unionLooks = new Map(beforeLooks);
      for (const [a, n] of afterLooks) unionLooks.set(a, Math.max(n, unionLooks.get(a) ?? 0));
      const bothLooks = new Map();
      for (const [a, n] of beforeLooks) if (afterLooks.has(a)) bothLooks.set(a, Math.min(n, afterLooks.get(a)));
      const frameLooks = looks(atoms);
      // What fades as it grows (*: under a fade, any look): one of before's or after's that it is, as many as they draw.
      const anyLook = (a) => a.replace(/\|[^|]*$/, "|*");
      const unionAny = new Map();
      for (const [a, n] of unionLooks) unionAny.set(anyLook(a), (unionAny.get(anyLook(a)) ?? 0) + n);
      const [fading, firm] = [true, false].map((faded) => new Map([...frameLooks].filter(([a]) => a.endsWith("|*") === faded)));
      extra = [...minus(firm, unionLooks), ...minus(fading, unionAny)];
      missing = minus(bothLooks, frameLooks);
      if (!extra.length && !missing.length) {
        states.push("moving");
        continue;
      }
    }
    states.push("odd");
    // What moved: an atom drawn here whose look is before's or after's, somewhere else.
    const known = new Set([...before.keys(), ...after.keys()].map(look));
    const moved = extra.filter((a) => known.has(look(a)));
    const late = lateOf(before, after, atoms);
    // Neither new nor old: what changed, blank.
    const blank = late.has === 0 && late.kept === 0;
    const kind = extra.length && moved.length === extra.length ? "jitter" : extra.length ? "flash" : missing.length ? "gap" : blank ? "blank" : "late";
    problems.push({ kind, f, t, extra: extra.slice(0, 12), missing: missing.slice(0, 12), extras: extra.length, missings: missing.length, ...(kind === "late" || kind === "blank" ? late : {}) });
  }
  // The frame before again, once the frame after's shown: a flicker.
  const afterAt = states.indexOf("after");
  const stopAt = states.indexOf("stop");
  if ((afterAt >= 0 && states.slice(afterAt).some((s) => s === "before" || s === "stop")) || (stopAt >= 0 && states.slice(stopAt).includes("before"))) problems.push({ kind: "flicker", states: runs(states) });
  return { ok: problems.length === 0, problems, states: runs(states), frames: frames.length, changed: !same(before, after), before, after };
}

/** Each frame `stop` gave (`f`, `t`) and its atoms (atom → how many), the first (what was there as it started) first, at 0. */
function framesOf({ first, log }) {
  let now = count(first);
  const frames = [{ f: 0, t: 0, atoms: now }];
  for (const { f, t, add, del } of log) {
    now = new Map(now);
    for (const a of add) now.set(a, (now.get(a) ?? 0) + 1);
    for (const a of del) {
      const n = (now.get(a) ?? 0) - 1;
      if (n > 0) now.set(a, n);
      else now.delete(a);
    }
    frames.push({ f, t, atoms: now });
  }
  return frames;
}

/**
 * What `stop` gave from its `i`th frame on (framesOf's), that frame the one before: for analyze at a point in what was kept,
 * as a reply's end is in what was kept as it streamed.
 */
function from(recording, i) {
  const { atoms } = framesOf(recording)[i];
  return { first: [...atoms].flatMap(([a, n]) => Array(n).fill(a)), firstHover: recording.log[i - 1]?.hover ?? recording.firstHover, log: recording.log.slice(i) };
}

/** A late frame: which of what comes it has (the after's), which it hasn't yet, and which of what goes is still there. */
function lateOf(before, after, atoms) {
  const gone = minus(before, after);
  const come = minus(after, before);
  const has = (a) => atoms.has(a);
  const done = come.filter(has);
  const kept = gone.filter(has);
  return { has: done.length, kept: kept.length, done: done.slice(0, 8), notYet: come.filter((a) => !has(a)).slice(0, 8), stillThere: kept.slice(0, 8) };
}

const runs = (states) => states.filter((s, i) => s !== states[i - 1]).join(" ");

/** What says the page isn't done: what's typed not answered yet (Plugins' search, till its wait's up and the registry's replied). */
const BUSY = "[aria-busy=true]";

/**
 * Watches the page's frames while `act` runs and until they settle (`quiet` frames unchanged; at most `timeout` ms), from a
 * frame that's settled; `skip`, a selector of what isn't looked at; `busy` (BUSY), of what's waited on: nothing of it there
 * before, none after, and a frame shown while it was, a stop. The analysis (analyze), and how long it took to settle.
 */
async function watch(page, act, { skip = null, quiet = 20, timeout = 6000, before = 2500, stops = 0, minStop = 50, hoverLag = false, busy = null } = {}) {
  await page.evaluate(recorder);
  // Settled first, so the frame before is what's there as it's done; kept from then, a frame of it before it's done.
  await page.evaluate(([skip, n, ms, busy]) => window.__frames.settled(n, skip, ms, busy), [skip, Math.min(quiet, 10), before, busy]);
  await page.evaluate(([skip, busy]) => (window.__frames.start(skip, busy), window.__frames.nextFrame()), [skip, busy]);
  const t0 = Date.now();
  await act();
  const settled = await page.evaluate(([n, ms]) => window.__frames.quietFor(n, ms), [quiet, timeout]);
  const took = Date.now() - t0;
  const result = analyze(await page.evaluate(() => window.__frames.stop()), { stops, minStop, hoverLag });
  return { ...result, settled, took };
}

/** Once the page has settled (`quiet` frames unchanged; at most `ms`), unwatched. */
async function settle(page, { quiet = 10, ms = 2500, skip = null } = {}) {
  await page.evaluate(recorder);
  await page.evaluate(([skip, n, ms]) => window.__frames.settled(n, skip, ms), [skip, quiet, ms]);
}

/** A problem, briefly, for a check's output. */
function describe(result, limit = 4) {
  const lines = [];
  if (!result.settled) lines.push(`never settled (${result.took}ms)`);
  for (const p of result.problems.slice(0, limit)) {
    if (p.kind === "flicker") lines.push(`flicker: ${p.states}`);
    else if (p.kind === "late" || p.kind === "blank") lines.push(`${p.kind} @${p.t}ms: done ${JSON.stringify(p.done)} not yet ${JSON.stringify(p.notYet)} still ${JSON.stringify(p.stillThere)}`);
    else lines.push(`${p.kind} @${p.t}ms: +${p.extras} ${JSON.stringify(p.extra.slice(0, 5))} −${p.missings} ${JSON.stringify(p.missing.slice(0, 5))}`);
  }
  if (result.problems.length > limit) lines.push(`… ${result.problems.length - limit} more`);
  lines.push(`states: ${result.states}`);
  return lines;
}

/**
 * The watcher's own check: each wrong frame planted in the page (over everything, at its top left) is seen as what it is,
 * and a change drawn whole in one frame, an animation's frames and a spinner's aren't. [what, the problems' kinds expected].
 */
async function selfTest(page) {
  await page.evaluate(recorder);
  const plant = (script) =>
    page.evaluate((script) => {
      document.querySelector("#frames-test")?.remove();
      const box = document.createElement("div");
      box.id = "frames-test";
      box.style.cssText = "position:fixed;left:8px;top:8px;width:220px;z-index:2147483647;background:#123456;color:#fff;font:12px sans-serif;padding:4px";
      box.innerHTML = '<div id="ft-a" style="height:16px">first</div><div id="ft-b" style="height:16px">second</div><div id="ft-c" style="height:20px;background:#654321"></div>';
      document.body.appendChild(box);
      window.__plant = new Function("box", "a", "b", "c", "next", script);
    }, script);
  // Each step a frame after the one before.
  const run = () =>
    page.evaluate(() => {
      const box = document.querySelector("#frames-test");
      const [a, b, c] = ["#ft-a", "#ft-b", "#ft-c"].map((s) => box.querySelector(s));
      const steps = [];
      const next = (fn) => steps.push(fn);
      window.__plant(box, a, b, c, next);
      const go = () => {
        const step = steps.shift();
        if (!step) return;
        step();
        requestAnimationFrame(() => requestAnimationFrame(go));
      };
      go();
    });
  // A button of its own, over the box's corner (nothing moves for it), not there to see yet: opacity 0, fading 150ms.
  const FADE_IN = "const x = document.createElement('div'); x.id = 'ft-x'; x.style.cssText = 'position:absolute;right:4px;top:4px;width:9px;height:9px;background:#345678;opacity:0;transition:opacity 150ms ease';";
  // The box `c` gone, another as large in its place, of another color, fading in over 150ms.
  const INSTEAD = "const x = c.cloneNode(); x.id = 'ft-x'; x.style.background = '#345678'; x.style.opacity = '0'; x.style.transition = 'opacity 150ms ease'; c.replaceWith(x); getComputedStyle(x).opacity; x.style.opacity = '1';";
  // Something asked for (its words shown at once), the page busy, kept so ten steps: long enough for a stop.
  const ASKED = "next(() => { a.textContent = 'asked'; box.setAttribute('aria-busy', 'true'); }); for (let i = 0; i < 10; i++) next(() => {});";
  const cases = [
    ["a change drawn whole in one frame", "next(() => { a.textContent = 'one'; b.textContent = 'two'; })", []],
    ["a box shown for a frame, then gone", "next(() => { const x = document.createElement('div'); x.id = 'ft-x'; x.style.cssText = 'height:9px;background:red'; box.append(x); }); next(() => box.querySelector('#ft-x').remove());", ["flash"]],
    ["words hidden for a frame", "next(() => { a.style.visibility = 'hidden'; }); next(() => { a.style.visibility = ''; });", ["gap"]],
    ["a box a frame somewhere else", "next(() => { c.style.marginLeft = '10px'; }); next(() => { c.style.marginLeft = ''; });", ["jitter"]],
    ["one change a frame after the other", "next(() => { a.textContent = 'one'; }); next(() => { b.textContent = 'two'; });", ["late"]],
    ["words gone a frame before the new ones", "next(() => { a.textContent = ''; }); next(() => { a.textContent = 'new'; });", ["blank"]],
    ["after, then before again, then after", "next(() => { a.textContent = 'B'; }); next(() => { a.textContent = 'first'; }); next(() => { a.textContent = 'B'; });", ["flicker"]],
    ["a box growing, animated", "c.style.transition = 'height 0.2s linear'; next(() => { c.style.height = '80px'; });", []],
    ["a one-frame jump elsewhere during an animation", "c.style.transition = 'height 0.5s linear'; next(() => { c.style.height = '80px'; }); next(() => { a.style.paddingLeft = '12px'; requestAnimationFrame(() => { a.style.paddingLeft = ''; }); });", ["jitter"]],
    ["one tab lights up as the previous tab's button fades out", "c.style.transition = 'opacity 120ms linear'; next(() => { a.textContent = 'new'; c.style.opacity = '0'; });", []],
    ["a button starts fading a frame late", "c.style.transition = 'opacity 120ms linear'; next(() => { a.textContent = 'new'; }); next(() => { c.style.opacity = '0'; });", ["late"]],
    ["a button fading in from nothing as words show at once", `next(() => { a.textContent = 'new'; ${FADE_IN} box.append(x); getComputedStyle(x).opacity; x.style.opacity = '1'; });`, []],
    ["a button starts fading in a frame late", `next(() => { a.textContent = 'new'; ${FADE_IN} box.append(x); }); next(() => { box.querySelector('#ft-x').style.opacity = '1'; });`, ["late"]],
    // One in another's place, as a row's or a tab's dot is (stateIcons.tsx IconIn): the same box, another color.
    ["a dot fading in where another was as words show at once", `next(() => { a.textContent = 'new'; ${INSTEAD} });`, []],
    ["a dot fading in where another was a frame late", `next(() => { a.textContent = 'new'; }); next(() => { ${INSTEAD} });`, ["late"]],
    ["a button starts fading in, then goes before it's seen", `next(() => { a.textContent = 'new'; ${FADE_IN} box.append(x); getComputedStyle(x).opacity; x.style.opacity = '1'; x.remove(); });`, []],
    ["words change under a fading button", "b.style.transition = 'opacity 120ms linear'; next(() => { b.style.opacity = '0'; b.textContent = 'wrong'; });", ["flash"]],
    // A sliding mask leaves the box's paint unchanged. Stopping mid-transition would leave a wildcard in the final frame.
    ["a sliding mask settles before the next hover", "c.style.transition = 'mask-position 180ms linear'; next(() => { c.style.maskPosition = 'right'; });", [], { quiet: 2, unchanged: true }],
    ["a row growing and fading in at once", "next(() => { const x = document.createElement('div'); x.id = 'ft-x'; x.textContent = 'grown'; x.style.cssText = 'height:16px;overflow:hidden'; box.insertBefore(x, c); x.animate([{ height: '0px', opacity: 0 }, { height: '16px', opacity: 1 }], { duration: 200 }); });", []],
    ["new words fading in while a box grows", "c.style.transition = 'height 0.2s linear'; next(() => { c.style.height = '80px'; const x = document.createElement('div'); x.id = 'ft-x'; x.textContent = 'never'; box.append(x); x.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 400 }); }); next(() => {}); next(() => box.querySelector('#ft-x').remove());", ["flash"]],
    ["a highlight finishes before the next click", "c.animate([{ opacity: 1 }, { opacity: 0.7 }, { opacity: 1 }], 240);", [], { quiet: 2, unchanged: true }],
    ["a spinner turning", "c.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 300, iterations: Infinity });", []],
    // What's typed shown at once, its answer a while after, whole, the page busy till then (waited on): a stop on the way.
    ["an answer a while after, the page busy till then", `${ASKED} next(() => { b.textContent = 'answer'; box.removeAttribute('aria-busy'); });`, [], { busy: BUSY }],
    ["words in the answer's place while the page is busy", `${ASKED} next(() => { b.textContent = 'loading'; }); next(() => { b.textContent = 'answer'; box.removeAttribute('aria-busy'); });`, ["flash"], { busy: BUSY }],
  ];
  const results = [];
  for (const [what, script, expected, { unchanged, ...options } = {}] of cases) {
    await plant(script);
    const result = await watch(page, run, { quiet: what === "a spinner turning" ? 10 : 20, timeout: 3000, ...options });
    const kinds = [...new Set(result.problems.map((p) => p.kind))];
    results.push({ what, expected, kinds, ok: (!unchanged || !result.changed) && JSON.stringify(kinds) === JSON.stringify(expected) && (result.settled || what === "a spinner turning"), result });
  }
  await page.evaluate(() => document.querySelector("#frames-test")?.remove());
  // Control the exact frame numbers here: the recorder keeps changes, not the identical frames between.
  const title = "T|10,10,20,12|Title||black";
  const button = "B|50,10,20,12|||gray";
  for (const [what, f, gone, expected] of [
    ["a button lights on hover one frame after a click", 2, false, []],
    ["hover doesn't excuse a late button several frames later", 4, false, ["late"]],
    ["hover doesn't excuse a missing title for one frame", 2, true, ["gap"]],
  ]) {
    const first = [title, button];
    const log = [
      { f: 1, t: 16, hover: 1, del: gone ? first : [button], add: ["T|40,30,15,12|New||black"] },
      { f, t: 16 * f, hover: 2, del: [], add: gone ? [title] : ["B|50,10,20,12|||blue"] },
    ];
    const result = { ...analyze({ first, firstHover: 1, log }, { hoverLag: true }), settled: true };
    const kinds = result.problems.map((p) => p.kind);
    results.push({ what, expected, kinds, ok: JSON.stringify(kinds) === JSON.stringify(expected), result });
  }
  return results;
}

module.exports = { recorder, analyze, watch, settle, describe, selfTest, framesOf, from, BUSY };
