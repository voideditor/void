// Draws the numbers Windows' badge shows (src/main/badge.ts: a picture over the taskbar button's corner; it has no badge of its
// own for an app like this one): a white number on the Mac's red circle, 1 to 9, then 9+. Each 32 across, twice the 16 Windows
// shows at 100%, so it's sharp on a scaled screen. Kept in src/main/badgeImages.ts, which this writes: only run to change them.
// Usage: node scripts/badges.mjs (it uses the Chromium of Playwright's: `npx playwright install chromium-headless-shell`)
import { writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const SIZE = 32;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage();
const lines = [];
for (const label of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "9+"]) {
  const url = await page.evaluate(([label, size]) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
    const at = canvas.getContext("2d");
    at.fillStyle = "#ff3b30";
    at.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    at.fill();
    at.fillStyle = "#ffffff";
    at.font = `700 ${label.length > 1 ? 19 : 23}px "Segoe UI", Arial, sans-serif`;
    // Its own ink in the circle's middle, not its line's.
    const ink = at.measureText(label);
    at.fillText(label, (size - ink.actualBoundingBoxRight + ink.actualBoundingBoxLeft) / 2, (size + ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2);
    return canvas.toDataURL("image/png");
  }, [label, SIZE]);
  lines.push(`  ${JSON.stringify(label)}: "${url.split(",")[1]}",`);
}
await browser.close();
writeFileSync(new URL("../src/main/badgeImages.ts", import.meta.url), `/** Windows' badge's pictures (badge.ts), PNGs in base64, by what each says. Drawn by scripts/badges.mjs. */\nexport const BADGES: Partial<Record<string, string>> = {\n${lines.join("\n")}\n};\n`);
