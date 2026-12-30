import { useId } from "react";

/** The V's band across the cube's faces, as the brand's glyph has it. */
const BAND =
  "M-86.6 -36L-85.93 -35.55L-84.57 -34.66L-82.54 -33.33L-79.84 -31.55L-76.45 -29.32L-72.39 -26.65L-67.66 -23.53L-62.25 -19.97L-56.83 -16.34L-51.42 -12.66L-46.01 -8.91L-40.59 -5.09L-35.18 -1.22L-29.77 2.72L-24.36 6.72L-18.94 10.78L-13.99 14.63L-9.5 18.27L-5.47 21.7L-1.89 24.92L1.22 27.93L3.87 30.73L6.06 33.31L7.79 35.69L9.46 37.96L11.06 40.13L12.58 42.2L14.05 44.17L15.44 46.04L16.77 47.8L18.02 49.47L19.21 51.03L20.37 52.02L21.47 52.45L22.54 52.3L23.57 51.58L24.56 50.29L25.51 48.43L26.41 46L27.28 43L28.15 39.53L29.01 35.59L29.88 31.19L30.74 26.31L31.61 20.97L32.48 15.16L33.34 8.88L34.21 2.13L34.98 -4.23L35.66 -10.18L36.24 -15.73L36.72 -20.89L37.12 -25.65L37.42 -30.01L37.62 -33.97L37.73 -37.53L37.83 -41.08L37.94 -44.61L38.05 -48.13L38.16 -51.63L38.27 -55.11L38.38 -58.58L38.48 -62.03L38.59 -65.47L38.69 -68.48L38.77 -71.05L38.84 -73.2L38.89 -74.92L38.93 -76.21L38.96 -77.07L38.97 -77.5";

/** The Void logo in one color, its words' own: the brand's glyph (brand/void-logo/svg/void-glyph.svg), the cube with its edges and its V cut out of it. */
export function VoidMark({ size }: { size: number }) {
  const cut = useId();
  return (
    <svg viewBox="-90 -103 180 206" width={size} height={size} aria-hidden>
      <mask id={cut} maskUnits="userSpaceOnUse" x="-100" y="-110" width="200" height="220">
        <path d="M0 -100L86.6 -50L86.6 50L0 100L-86.6 50L-86.6 -50Z" fill="#fff" />
        <g fill="none" stroke="#000" strokeLinecap="round" strokeLinejoin="round">
          <path d="M0 0L-86.6 -50M0 0L86.6 -50M0 0V100" strokeWidth="6" />
          <path d={BAND} strokeWidth="6.5" />
          <path d="M62.95 2.63L71.6 8.38" strokeWidth="9" />
        </g>
      </mask>
      <path d="M0 -100L86.6 -50L86.6 50L0 100L-86.6 50L-86.6 -50Z" fill="currentColor" mask={`url(#${cut})`} />
    </svg>
  );
}
