import { useLayoutEffect, useRef, type ReactNode } from "react";
import { drawHalftone } from "./halftone";
import "./Welcome.css";

/** The title bar, artwork and column shared by getting started and the error screen. */
export function WelcomeFrame({ className, children }: { className: "welcome" | "app-error"; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLElement>(null);

  // Drawn before it's first shown, and again as the window's resized or the theme's colors (its inks) change.
  useLayoutEffect(() => {
    const el = root.current;
    const canvas = art.current;
    if (!el || !canvas) return;
    let drawn = "";
    let frame = 0;
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const draw = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio;
      if (drawn === `${w}×${h}@${dpr} ${scheme.matches}`) return;
      drawn = `${w}×${h}@${dpr} ${scheme.matches}`;
      try {
        drawHalftone(canvas, { w, h, dpr, copyRight: copy.current?.getBoundingClientRect().right ?? 0 });
      } catch (err) {
        // Keep the recovery controls usable even if the canvas itself failed.
        console.error("Couldn’t draw Void’s artwork", err);
      }
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const resized = new ResizeObserver(later);
    resized.observe(el);
    scheme.addEventListener("change", later);
    return () => {
      resized.disconnect();
      scheme.removeEventListener("change", later);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={root} className={className}>
      <div className="titlebar" />
      <canvas ref={art} className="welcome-art" aria-hidden />
      <main ref={copy} className="welcome-copy">
        {children}
      </main>
    </div>
  );
}
