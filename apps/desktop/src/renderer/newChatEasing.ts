import { useLayoutEffect, useRef } from "react";

/** How long the box takes to open out or fold: a fifth of a second. */
const EASE: KeyframeAnimationOptions = { duration: 200, easing: "ease" };

/** Folding, each part held where it ends (fill) till the box is laid out folded, drawn just so. */
const SHUT: KeyframeAnimationOptions = { ...EASE, fill: "forwards" };

/**
 * What moves as it opens out or folds: its words (and the placeholder drawn over them while they're empty, Composer's
 * Hint), its title and choices (grown from nothing), its + (Composer's AddFiles).
 */
type Parts = { box: HTMLElement; words: HTMLTextAreaElement; hint: HTMLElement | null; grown: HTMLElement[]; add: HTMLElement | null };

/**
 * How they're drawn: its words' height and their indent (folded on one line, after its +; opened out, the box's whole
 * width), its +'s pull up into their line (folded on one line, it's beside them; opened out, under them, at the bottom
 * left), its title's and choices' heights and opacity.
 */
type Look = { height: number; indent: number; pull: number; grown: [number, number][] };

const px = (n: number) => `${n}px`;

function partsOf(area: HTMLElement | null): Parts | null {
  const box = area?.querySelector<HTMLElement>(".composer-box");
  const words = box?.querySelector<HTMLTextAreaElement>(":scope > textarea");
  if (!box || !words) return null;
  const grown = [...box.querySelectorAll<HTMLElement>(":scope > :is(.composer-head, .composer-props)")];
  const hint = box.querySelector<HTMLElement>(":scope > .composer-hint");
  return { box, words, hint, grown, add: box.querySelector<HTMLElement>(":scope > .composer-add") };
}

/** As drawn now, part way or not. */
function drawn({ words, grown, add }: Parts): Look {
  return {
    height: words.getBoundingClientRect().height,
    indent: parseFloat(getComputedStyle(words).paddingLeft),
    pull: add ? parseFloat(getComputedStyle(add).marginTop) : 0,
    grown: grown.map((el) => [el.offsetHeight, parseFloat(getComputedStyle(el).opacity)]),
  };
}

/**
 * As drawn folded, laid out opened out: its words as tall and as far in as folded; its +, where it changes rows (on one
 * line), pulled up as far as it's tall, so it stays put and takes no room under the words till they've risen; no title or
 * choices. Measured folded for a moment, never painted so.
 */
function folded({ box, words, grown, add }: Parts): Look {
  const out = { left: words.getBoundingClientRect().left, row: add && getComputedStyle(add).gridRowStart };
  box.classList.remove("opened");
  const height = words.getBoundingClientRect().height;
  const indent = words.getBoundingClientRect().left - out.left;
  const moves = add !== null && getComputedStyle(add).gridRowStart !== out.row;
  box.classList.add("opened");
  const pull = moves ? -(add.offsetHeight + parseFloat(getComputedStyle(add).marginBottom)) : 0;
  return { height, indent, pull, grown: grown.map(() => [0, 0]) };
}

function stop({ words, hint, grown, add }: Parts) {
  for (const el of [words, hint, ...grown, add]) for (const run of el?.getAnimations() ?? []) run.cancel();
}

/** Each part from one look to the other, together; settled once all are. */
function ease({ words, hint, grown, add }: Parts, from: Look, to: Look, timing: KeyframeAnimationOptions): Promise<unknown> {
  const runs = [
    words.animate(
      [
        { height: px(from.height), minHeight: px(from.height), paddingLeft: px(from.indent) },
        { height: px(to.height), minHeight: px(to.height), paddingLeft: px(to.indent) },
      ],
      timing,
    ),
    ...grown.map((el, i) => {
      const [height, opacity] = from.grown[i] ?? [0, 0];
      const [toHeight, toOpacity] = to.grown[i] ?? [0, 0];
      return el.animate([{ height: px(height), opacity }, { height: px(toHeight), opacity: toOpacity }], timing);
    }),
  ];
  if (hint) runs.push(hint.animate([{ paddingLeft: px(from.indent) }, { paddingLeft: px(to.indent) }], timing));
  if (add) runs.push(add.animate([{ marginTop: px(from.pull) }, { marginTop: px(to.pull) }], timing));
  return Promise.all(runs.map((run) => run.finished));
}

/**
 * Ease the box opening out and folding (its arrows, the user's): its title and choices grown from nothing, its words to
 * their height and place, its + kept where it is, nothing jumping in its first frame or its last (the user's call, Dec 19:
 * "the collapse/expand on projectboard is buggy and jumpy feeling now we have the multiline footer"). Turned back part
 * way, from where it got to. Typing and switching drafts stay instant.
 */
export function useEasing(open: boolean, closing: boolean, onShut: () => void) {
  const area = useRef<HTMLDivElement>(null);
  const was = useRef({ open, closing, shown: open || closing });
  useLayoutEffect(() => {
    const parts = partsOf(area.current);
    const shown = open || closing;
    if (parts && open && !was.current.open) {
      const from = was.current.shown ? drawn(parts) : folded(parts);
      stop(parts);
      void ease(parts, from, drawn(parts), EASE).catch(() => {});
    } else if (parts && closing && !was.current.closing) {
      const from = drawn(parts);
      stop(parts);
      ease(parts, from, folded(parts), SHUT).then(onShut, () => {});
    } else if (parts && !shown && was.current.shown) stop(parts);
    was.current = { open, closing, shown };
  });
  return area;
}
