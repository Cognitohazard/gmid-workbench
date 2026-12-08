// Sequential, perceptually-ordered colormap for swept families (many curves colored by a
// continuous family value). Viridis, sampled at 10 evenly-spaced stops and linearly
// interpolated — perceptually ordered (so adjacent curves stay distinguishable) and
// readable on both light and dark backgrounds (dark-purple → teal → yellow). Pure, DOM-free.
const STOPS: readonly (readonly [number, number, number])[] = [
  [68, 1, 84],
  [72, 40, 120],
  [62, 74, 137],
  [49, 104, 142],
  [38, 130, 142],
  [31, 158, 137],
  [53, 183, 121],
  [110, 206, 88],
  [181, 222, 43],
  [253, 231, 37],
];

/** The part of the colormap a chart may use: [from, to] in [0, 1]. */
export type Span = readonly [number, number];

/** Viridis colour at t ∈ [0, 1] (clamped), as an "rgb(r, g, b)" string, read within `span` of the
 *  colormap: t = 0 is the span's start and t = 1 its end. */
export function viridis(t: number, span: Span = [0, 1]): string {
  const tc = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const c = span[0] + tc * (span[1] - span[0]);
  const f = c * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(f));
  const u = f - i;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  const m = (j: number) => Math.round(a[j] + (b[j] - a[j]) * u);
  return `rgb(${m(0)}, ${m(1)}, ${m(2)})`;
}

/** A CSS linear-gradient (bottom→top) sampling the colormap — for the colorbar strip. */
export function viridisGradient(span: Span = [0, 1], stops = 12): string {
  const parts = Array.from(
    { length: stops },
    (_, i) => `${viridis(i / (stops - 1), span)} ${((i / (stops - 1)) * 100).toFixed(0)}%`,
  );
  return `linear-gradient(to top, ${parts.join(', ')})`;
}

/** Above this many family curves, the discrete palette + per-curve legend stops scaling. */
export const LARGE_FAMILY = 8;

/** A colour written `#rrggbb` or `rgb(r, g, b)` as its channels, or null. */
export function rgbOf(css: string): [number, number, number] | null {
  const c = css.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c);
  return fn ? [+fn[1], +fn[2], +fn[3]] : null;
}

/** WCAG contrast ratio between two colours' channels. */
export function contrastRatio(a: readonly number[], b: readonly number[]): number {
  const lum = (c: readonly number[]) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The contrast a chart line must hold against the ground it is drawn on. */
export const LINE_CONTRAST = 3;

/**
 * The longest stretch of the colormap whose every colour holds LINE_CONTRAST against the ground
 * `bg`: on a light ground the map stops before its light yellow end, on a dark one it starts after
 * its dark purple end. A ground that cannot be read leaves the whole map.
 */
export function viridisSpan(bg: string): Span {
  const ground = rgbOf(bg);
  if (!ground) return [0, 1];
  const N = 200;
  let best: [number, number] = [0, 0];
  let start = -1;
  for (let i = 0; i <= N + 1; i++) {
    const ok = i <= N && contrastRatio(rgbOf(viridis(i / N))!, ground) >= LINE_CONTRAST;
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) {
      if (i - 1 - start > (best[1] - best[0]) * N) best = [start / N, (i - 1) / N];
      start = -1;
    }
  }
  return best[1] > best[0] ? best : [0, 1];
}
