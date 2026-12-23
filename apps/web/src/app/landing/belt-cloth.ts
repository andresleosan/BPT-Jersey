/**
 * The cloth of a belt as the coaches' photos show it: rows of stitching that raise the cotton into
 * lengthwise channels, needle pinches that square those channels off, a coarse plain weave, fibres
 * of uneven colour and a rolled edge. No diagonal and no gloss: belt cotton has neither.
 *
 * One tile, the same for every rank, baked once. Red and green are the slope of the surface (along
 * and across the belt), blue is how much lighter or darker the cotton is (128 = as dyed), alpha is
 * the fuzz on the tops of the channels.
 */

/** Length of one tile, in belt widths. The width of the tile is the width of the belt. */
export const CLOTH_LENGTH = 2;
export const CLOTH_W = 512;
export const CLOTH_H = 256;

const ROWS = 8;
/** The rolled edge on each side, and the space between two rows of stitching, as shares of width. */
const EDGE = 0.125;
const GAP = (1 - 2 * EDGE) / (ROWS - 1);
/** Whole numbers per tile, so that it repeats without a seam. */
const PINCHES = 18;
const THREADS = 40;
/** Height of a channel, in belt widths. */
const RELIEF = 0.03;

const hash = (x: number, y: number) => {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** Soft blotches that repeat along the tile: dye and wear are never even. */
function mottle(u: number, v: number, cellsAlong: number, cellsAcross: number): number {
  const x = u * cellsAlong;
  const y = v * cellsAcross;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const fx = ease(x - i);
  const fy = ease(y - j);
  const at = (a: number, b: number) => hash((i + a) % cellsAlong, j + b);
  return (
    (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
  );
}

let baked: Uint8Array | undefined;

export function cloth(): Uint8Array {
  if (baked) return baked;
  const height = new Float32Array(CLOTH_W * CLOTH_H);
  const data = new Uint8Array(CLOTH_W * CLOTH_H * 4);
  for (let y = 0; y < CLOTH_H; y++) {
    const v = (y + 0.5) / CLOTH_H;
    const edge = Math.min(v, 1 - v) / EDGE;
    const rows = (v - EDGE) / GAP;
    const row = Math.min(ROWS - 1, Math.max(0, Math.round(rows)));
    const fromStitch = rows - row;
    const channel = Math.sqrt(
      Math.abs(Math.sin(Math.PI * (edge < 1 ? edge : rows - Math.floor(rows)))),
    );
    for (let x = 0; x < CLOTH_W; x++) {
      const u = (x + 0.5) / CLOTH_W;
      // Needle pinches: nearly in line from row to row, never exactly.
      const stitch = u * PINCHES - (row % 2) * 0.22 - hash(row, 3) * 0.18;
      const which = (Math.round(stitch) + PINCHES) % PINCHES;
      const off = stitch - Math.round(stitch) - (hash(which, row + 11) - 0.5) * 0.18;
      const pinch =
        (0.55 + 0.45 * hash(which, row + 5)) *
        Math.exp(-((off / 0.21) ** 2) - (fromStitch / 0.24) ** 2);
      const furrow = Math.exp(-((fromStitch / 0.15) ** 2));
      // Between two pinches the channel swells, which squares it into a short cross rib.
      const swell = 0.76 + 0.24 * Math.sqrt(Math.abs(Math.sin(Math.PI * stitch)));
      const tx = u * CLOTH_LENGTH * THREADS;
      const ty = v * THREADS;
      const i = Math.floor(tx);
      const j = Math.floor(ty);
      const thread = Math.sin(Math.PI * ((i + j) % 2 ? ty - j : tx - i));
      const fibre = hash(i, j);
      const speck = hash(x, y);
      const body = channel * swell;
      const at = y * CLOTH_W + x;
      // The rolled edge is pulled tight: fewer bumps, and more of the light.
      const grain = edge < 1 ? 0.55 : 1;
      height[at] =
        (edge < 1 ? 1.2 * channel : body) -
        0.3 * furrow -
        0.55 * pinch +
        grain * (0.13 * thread + 0.09 * fibre + 0.05 * speck);
      const tone =
        (0.8 + 0.22 * body) *
        (1 - 0.36 * pinch) *
        (1 - 0.1 * furrow) *
        (1 + 0.2 * (fibre - 0.5) + 0.12 * (speck - 0.5)) *
        (1 + 0.2 * (mottle(u, v, 9, 5) - 0.5) + 0.1 * (mottle(u, v, 37, 19) - 0.5));
      data[at * 4 + 2] = Math.min(255, Math.round(tone * 128));
      const lint = (edge < 1 ? 1.2 : 1) * body * (1 - pinch) * (0.45 + 0.55 * speck);
      data[at * 4 + 3] = Math.min(255, Math.round(255 * lint));
    }
  }
  const stepAlong = (2 * CLOTH_LENGTH) / CLOTH_W;
  const stepAcross = 2 / CLOTH_H;
  for (let y = 0; y < CLOTH_H; y++) {
    const up = Math.max(0, y - 1) * CLOTH_W;
    const down = Math.min(CLOTH_H - 1, y + 1) * CLOTH_W;
    for (let x = 0; x < CLOTH_W; x++) {
      const at = y * CLOTH_W + x;
      const next = height[y * CLOTH_W + ((x + 1) % CLOTH_W)]!;
      const last = height[y * CLOTH_W + ((x + CLOTH_W - 1) % CLOTH_W)]!;
      const sx = (-(next - last) / stepAlong) * RELIEF;
      const sy = (-(height[down + x]! - height[up + x]!) / stepAcross) * RELIEF;
      const length = Math.hypot(sx, sy, 1);
      data[at * 4] = Math.round((sx / length) * 127 + 128);
      data[at * 4 + 1] = Math.round((sy / length) * 127 + 128);
    }
  }
  return (baked = data);
}
