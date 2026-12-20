"use client";

import { useEffect, useRef, useState } from "react";

const FILM = "/marks/stardust.mp4";
const STILL = "/marks/stardust.webp"; // its first frame
const CUBE = "/marks/cube.webp"; // the cube's picture (brand/void-logo/master/png/void-mark-4096.png) in the film's frame, where its cube rests
const BOX = 100; // px: the mark's square
const SIZE = 88; // px: the film's square, its cube at rest 70 px across in the middle of the mark
const REST = 1500; // ms after it has played before a click plays it again
const WAIT = 2000; // ms it's in view, whole, before it plays by itself
const IN = 0.36; // s: the film's first, its cube at rest till it's plainly moving: the picture fades out over them
const OUT = 0.33; // s: its last, from as its cube settles: the picture fades back in over them

/** The picture's opacity at the film's time `t` (of `end`): gone over its first IN s, back over its last OUT s. */
const cover = (t: number, end: number) => Math.min(1, Math.max(0, 1 - t / IN, (t - end + OUT) / OUT));

/**
 * The footer's mark: the Void cube's picture, 100 px, its cube 0.70 of that across. Two seconds after it's come into view
 * whole (and again each time it's scrolled away from and back to; not with reduced motion), or pressed (as the mouse goes
 * down on it, not when it's let go; a tap, or Enter or Space), the picture fades into the cube as stardust
 * (brand/void-logo/3d/particles-through.html), which dissolves into a galaxy and gathers again, once: the brand's film, cut
 * from rest back to rest; then the picture fades back in over it. Each fade is timed by the film's own clock, over its cube
 * at rest, running a little into its motion either side, so the cube's never still between the fade and its turning. The
 * film plays unseen. Its canvas turns black into transparency so the footer's grain shows through, including in iPhone
 * Safari where CSS screen blending could leave a black square. Presses while it plays and for 1.5 s after do nothing.
 */
export default function Stardust() {
  const [phase, setPhase] = useState<"still" | "playing" | "resting">("still");
  const button = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cube = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLImageElement | null>(null);
  const busy = useRef(false);
  const frame = useRef<number | null>(null);
  const shown = useRef(-1); // the film's time last drawn

  /** Use each pixel's brightest channel as its opacity and undo the black backing without dimming the stars. */
  const draw = (from: CanvasImageSource) => {
    const c = canvas.current;
    const context = c?.getContext("2d", { willReadFrequently: true });
    if (!c || !context) return;
    context.imageSmoothingQuality = "high";
    context.globalCompositeOperation = "copy";
    context.drawImage(from, 0, 0, c.width, c.height);
    const pixels = context.getImageData(0, 0, c.width, c.height);
    const { data } = pixels;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = Math.max(data[i], data[i + 1], data[i + 2]);
      data[i + 3] = alpha;
      if (!alpha) continue;
      const scale = 255 / alpha;
      data[i] *= scale;
      data[i + 1] *= scale;
      data[i + 2] *= scale;
    }
    context.putImageData(pixels, 0, 0);
  };

  const stopFrames = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  const fade = (opacity: number) => {
    if (cube.current) cube.current.style.opacity = String(opacity);
  };

  /** Each new frame of the film into the canvas as it plays, the picture over it as faded at that frame's time. */
  const frames = () => {
    const v = video.current;
    frame.current = null;
    if (!v || !busy.current || v.ended) return;
    if (v.readyState >= v.HAVE_CURRENT_DATA && !v.seeking && v.currentTime !== shown.current) {
      shown.current = v.currentTime;
      draw(v);
      fade(cover(v.currentTime, Number.isFinite(v.duration) ? v.duration : Infinity));
    }
    frame.current = requestAnimationFrame(frames);
  };

  // Warm the film and its first frame only as the footer approaches the viewport.
  useEffect(() => {
    const c = canvas.current;
    const v = video.current;
    if (!c || !v) return;
    c.width = c.height = Math.round(SIZE * (window.devicePixelRatio || 1));
    let gone = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      v.preload = "auto";
      const image = new Image();
      image.src = STILL;
      image.decode().then(() => {
        if (gone) return;
        still.current = image;
        if (!busy.current) draw(image);
      }, () => {});
    }, { rootMargin: "400px" });
    observer.observe(c);
    return () => {
      gone = true;
      observer.disconnect();
      busy.current = false;
      stopFrames();
    };
  }, []);

  useEffect(() => {
    if (phase !== "resting") return;
    const id = setTimeout(() => {
      busy.current = false;
      setPhase("still");
    }, REST);
    return () => clearTimeout(id);
  }, [phase]);

  const reset = () => {
    stopFrames();
    fade(1);
    busy.current = false;
    setPhase("still");
  };

  const play = () => {
    const v = video.current;
    if (busy.current || !v) return;
    busy.current = true;
    shown.current = -1;
    if (still.current) draw(still.current);
    setPhase("playing");
    v.currentTime = 0;
    v.play().then(() => {
      stopFrames();
      frame.current = requestAnimationFrame(frames);
    }, reset);
  };

  // Played by itself once it's been in view, whole, WAIT; then not again till it's been scrolled out of view and back.
  useEffect(() => {
    const el = button.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    let armed = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.intersectionRatio >= 0.99) {
          if (armed && !timer)
            timer = window.setTimeout(() => {
              timer = 0;
              armed = false;
              play();
            }, WAIT);
          return;
        }
        clearTimeout(timer);
        timer = 0;
        if (!entry.isIntersecting) armed = true;
      },
      { threshold: [0, 1] },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, []);

  return (
    <button ref={button} type="button" className="mark" data-phase={phase} aria-label="The Void cube: play it as stardust" aria-busy={phase !== "still"} onMouseDown={play} onClick={play}>
      <span className="mark-media" style={{ width: SIZE, height: SIZE, left: (BOX - SIZE) / 2, top: (BOX - SIZE) / 2 }}>
        <video
          ref={video}
          className="mark-film"
          src={FILM}
          muted
          playsInline
          preload="none"
          onError={reset}
          onEnded={() => {
            stopFrames();
            fade(1);
            setPhase("resting");
          }}
        />
        <canvas ref={canvas} className="mark-canvas" aria-hidden="true" />
        <img ref={cube} className="mark-cube" src={CUBE} alt="" draggable={false} loading="lazy" />
      </span>
    </button>
  );
}
