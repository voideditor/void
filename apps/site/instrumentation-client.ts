import { analytics } from "./lib/analytics";

// Keep analytics out of the scripts the browser needs to make the page interactive.
if (document.readyState === "complete") void analytics();
else window.addEventListener("load", () => void analytics(), { once: true });
