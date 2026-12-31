// Owned imperative wrapper around uPlot. The chart lives OUTSIDE the framework —
// Svelte only calls create / setData / destroy — so the 60 Hz render + cursor
// path is framework-free. uPlot's own CSS must be imported or it won't lay out.
import uPlot from 'uplot';
import {
  drawnPath,
  edgeLanes,
  entryFate,
  joinClips,
  type ExitFate,
  marginPadding,
  insideLeader,
  namesAtEnds,
  nearestClearSpot,
  pathHitsBox,
  boxesMeet,
  boxLeader,
  plotHeight,
  rangeSplits,
  spotNear,
  xTickSpace,
  type DrawnPath,
  type LabelBox,
  type Spot,
} from './labelgeom';
import type { PlotPoint } from './curvestretch';
import type { AlignedData, Options, Series } from 'uplot';
import { formatAxisTicks, formatPlainTicks, formatTick, plainNumber } from '@gmid/mostab-core';
import 'uplot/dist/uPlot.min.css';

export interface ChartData {
  /** Shared X lattice. */
  x: number[];
  /** Whether an axis's unit is known to be a pure number (no unit, 1, or a ratio of like units):
   *  its ticks are then plain numbers, as such a value reads everywhere else, never with a prefix.
   *  Absent ⇒ the ticks take the SI prefix of the largest. */
  xPlain?: boolean;
  yPlain?: boolean;
  /** One Y array per line; same length as x; null renders as a gap. */
  lines: (number | null)[][];
  /** One label per line (legend + cursor readout). */
  lineLabels: string[];
  /** Optional per-line stroke colours: a CSS colour (e.g. a colormap gradient) or a colour token
   *  written `var(--name)`, which the chart resolves on its container. Absent ⇒ SERIES cycles. */
  lineColors?: string[];
  /** Optional per-line priority for a leader where room runs short: a line of higher priority
   *  keeps its leader, one of lower ends in a tick first. Absent ⇒ all alike. */
  linePriority?: number[];
  /** Optional per-line stroke width in CSS px; absent ⇒ 1.5. */
  lineWidth?: number[];
  /** Optional per-line marker, drawn about every MARKER_SPACING px along x; null/absent ⇒ none. */
  lineMarker?: (Marker | null)[];
  /** Which lines carry a label at the right end of the plot, beside their last drawn value.
   *  Absent or all false ⇒ no end labels. The labels are drawn only where the chart is wide
   *  enough to spare a gutter for them and tall enough to set them apart; the caller's own
   *  legend stays the complete key. */
  endLabels?: readonly boolean[];
  /** The words of each end label, where shorter than the line's label (the value alone, where the
   *  legend names the quantity too); absent ⇒ the line's label. */
  endLabelText?: readonly string[];
  /** The line that stands out from the others, or null where none of the lines does. Each other name
   *  is then in muted ink with no swatch, and it is drawn only where it touches the end of its own line
   *  (drawCurveNames). Absent ⇒ each end label has a swatch of its line. */
  ownLine?: number | null;
  /** Optional per-line dash pattern (uPlot `[on, off]`); null/absent ⇒ a solid line.
   *  Used to distinguish overlaid devices (solid = primary, dashed = overlays). */
  lineDash?: (number[] | null)[];
  /** Log-scale the X / Y axis (uPlot `distr: 3`); absent/false ⇒ linear. */
  xLog?: boolean;
  yLog?: boolean;
  /** Fixed Y range `[min, max]`, overriding autoscale; lines outside it are clipped by uPlot.
   *  For data where a few series run orders of magnitude past the interesting band and would
   *  otherwise flatten every other curve against the axis. Keeps the DATA true — the caller
   *  hands over real values and states the window, rather than pre-clamping the numbers. */
  yRange?: readonly [number, number];
  /** One point set apart from the lines, such as a sized transistor on its curve: an open circle in
   *  the accent colour, with its words beside it. */
  point?: { x: number; y: number; label: string };
  /** Where the other transistors are that have the same typed values: open circles in grey, with no words. */
  otherPoints?: readonly PlotPoint[];
  /** Pieces of the point's curve that are set apart, such as the feasible part of it: a wide band in the
   *  accent colour behind the lines. */
  stretch?: readonly (readonly PlotPoint[])[];
  /** Between which values of y the point can go, at its x: an upright mark in ink through the point. */
  span?: readonly [number, number];
  /** Spans of X the chart must not be read across (e.g. where the engine could not calculate the
   *  design): hatched behind the lines, with a label where it fits. */
  spans?: readonly ChartSpan[];
  /** Words for a labelled line that leaves the plot through its top or bottom edge, said at the
   *  clip beside its name (`above 100 %` on a chart cut at ±100 %); absent ⇒ nothing is said. */
  clipNotes?: { above: string; below: string };
  /** Overflow strips beyond a fixed `yRange`: a strip `px` CSS px tall past each end of it, set off
   *  by a break mark on the y axis, the range itself kept linear. A line that leaves the range
   *  crosses its end (the cut) and runs on inside the strip, its distance past the cut drawn on a
   *  log scale out to the farthest value drawn there; it is never held flat along the cut. A
   *  labelled line that lies wholly in a strip has its bound printed, in `unit`, where it is
   *  nearest the cut. Absent ⇒ lines past the range are clipped at its edges. */
  yStrips?: { px: number; unit: string };
  /** The plot's height as a share of its width, held between `min` and `max` CSS px. The chart
   *  then sets its own height and its container takes it; absent ⇒ the container sets it. */
  plotAspect?: { ratio: number; min: number; max: number };
  /** A line that is, at each x, the tightest of several (`line`, an index into `lines`), with the
   *  lines it is made of and, at each sample, which of them binds. Where the binding one changes
   *  the line takes a small vertical tick and the new segment is named; where it is below 0 the band
   *  down to 0 is dotted. Hovering the line, or `showLimits`, draws every member faintly, the
   *  binding one heavier, and names it with its value. */
  envelope?: {
    line: number;
    members: readonly { label: string; values: readonly (number | null)[] }[];
    binding: readonly (number | null)[];
  };
}

/** A part of the plot behind the lines, with a mark over it. */
export interface ChartSpan {
  lo: number;
  hi: number;
  /** Lines one way, lines both ways, or dots in the fail colour. */
  mark: 'hatch' | 'cross' | 'dots';
  /** The y that the mark goes down from. Without it, the mark covers the whole height. */
  top?: number;
  label: string;
}

/** The least width of a mark, for a part with one sample (CSS px). */
const MIN_MARK = 6;
/** The marks that are drawn as 45° lines: how far apart the lines are, and how wide each is (CSS px). */
const HATCH = { gap: 6, width: 2 };
const CROSS = { gap: 8, width: 1, alpha: 0.45 };

export interface CursorInfo {
  /** X value under the pointer. */
  x: number;
  /** Index into `lines` of the y-proximity-focused curve, or null. */
  focusedLine: number | null;
  /** Each line's value at the hovered X. */
  perLine: { label: string; value: number | null; color: string }[];
}

// The four series hues, in their fixed order s1–s4, as colour tokens so they follow light and
// dark. Families of curves and the margin chart's requirements take them in this order.
export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)'] as const;

/** The marker shapes, one per series slot. */
export type Marker = 'circle' | 'square' | 'triangle' | 'diamond';

/** Each series slot's dash (solid, 6 3, 2 2, 1 3) and marker, in the slot order s1–s4. Together
 *  with the hue, a series is told apart without reading colour alone. */
export const SLOT_DASH: readonly (readonly number[] | null)[] = [null, [6, 3], [2, 2], [1, 3]];
export const SLOT_MARKER: readonly Marker[] = ['circle', 'square', 'triangle', 'diamond'];

/** The kind of a check line on the margin chart (the sheet's `spec` is a requirement). */
export type CheckLineKind = 'spec' | 'advisory' | 'physical';

export interface LineStyle {
  color: string;
  width: number;
  dash: number[] | null;
  /** Whether the line carries a direct label at its right end. */
  label: boolean;
}

/** Stroke widths and the advisory dash of the margin chart's line kinds; `physical` is the one
 *  line the physical limits are drawn as, the tightest of them. */
export const LINE = {
  requirement: 2,
  advisory: 1.5,
  physical: 1.5,
  advisoryDash: [5, 4],
} as const;

/**
 * One style per check line, by its kind and then its order: requirements take the four series
 * hues in the order they are listed, solid, 2 px, and a fifth or later is ink at the same width;
 * every advisory check is muted ink, dashed, 1.5 px; the physical limits' line is ink, solid,
 * 1.5 px. A line's colour depends only on its kind and its place among the lines of that kind,
 * never on its value.
 */
export function checkLineStyles(kinds: readonly CheckLineKind[]): LineStyle[] {
  let req = 0;
  return kinds.map((k): LineStyle => {
    if (k === 'advisory')
      return {
        color: 'var(--muted)',
        width: LINE.advisory,
        dash: [...LINE.advisoryDash],
        label: false,
      };
    if (k === 'physical')
      return { color: 'var(--ink)', width: LINE.physical, dash: null, label: false };
    const slot = req++;
    return {
      color: slot < SERIES.length ? SERIES[slot] : 'var(--ink)',
      width: LINE.requirement,
      dash: null,
      label: true,
    };
  });
}

/** The chart's colours, read from the tokens on its container at each build. */
interface Ink {
  ink: string;
  accent: string;
  muted: string;
  rule: string;
  bg: string;
  fail: string;
}

/** The narrowest plot (CSS px) the end labels may leave beside their gutter; on a narrower chart
 *  they are left to the caller's legend. */
const END_LABEL_MIN_PLOT = 120;
/** About how far apart (CSS px) a line's markers sit along x. */
const MARKER_SPACING = 44;
/** The widest gutter the end labels may take (CSS px); a longer label is cut with an ellipsis. */
const END_LABEL_MAX_GUTTER = 170;
const END_LABEL_FONT_PX = 11.5;
/** The longest leader a label inside the plot may have, in CSS px: a short diagonal from where its
 *  line leaves, never a line across the data. A label that needs more goes to the gutter. */
const MAX_LEAD = 36;
/** uPlot's own top padding: a third of its default axis size (50 px), whatever the axes set. */
const TOP_PAD = 17;
/** The most leaders the margin above a chart is grown to hold; past that a line ends in a tick. */
const MARGIN_LANES = 4;

/** What a chart tells the panel that it is on. */
export interface ChartEvents {
  onCursor?: (info: CursorInfo | null) => void;
  onAxisToggle?: (axis: 'x' | 'y') => void;
  /** The EFFECTIVE log flags after every build — which can differ from the requested ones when effLog
   *  downgrades a log axis to linear on non-positive data. The UI reads this (not the request) so the
   *  axis label can never claim "log" while the chart renders linear. */
  onScale?: (eff: { x: boolean; y: boolean }) => void;
  /** Whether the end labels are drawn, each time that changes: the caller shows its own key under the
   *  chart only where they are not. */
  onEndLabels?: (shown: boolean) => void;
  /** Where the point set apart is, in CSS px on the chart's element, each time that changes. */
  onPoint?: (at: { x: number; y: number } | undefined) => void;
  /** A click on a line, by its index in `lines`. */
  onLine?: (line: number) => void;
  /** Where the plot starts and ends across, in CSS px on the chart's element, after each draw. */
  onPlot?: (from: number, to: number) => void;
}

export class ChartAdapter {
  private u: uPlot;
  private ro: ResizeObserver;
  private focusedSeries: number | null = null;
  private colors: string[] = [];
  private dashes: (number[] | null)[] = [];
  private widths: number[] = [];
  private priority: number[] = [];
  private markers: (Marker | null)[] = [];
  private labelsShown: boolean | null = null;
  private endLabels: readonly boolean[] = [];
  private spans: readonly ChartSpan[] = [];
  private clipNotes: ChartData['clipNotes'];
  private tok: Ink = { ink: '', accent: '', muted: '', rule: '', bg: '', fail: '' };
  private strips: ChartData['yStrips'];
  private aspect: ChartData['plotAspect'];
  private envelope: ChartData['envelope'];
  /** A strip's height in y units, for the plot's height now: the strip's pixels at the scale of
   *  the linear range. */
  private stripS = 0;
  /** How far past each cut the farthest value drawn lies, as the strip's log scale reads it. */
  private reach = { up: 1, down: 1 };
  /** Whether the envelope's members are drawn: its line is focused, or its key entry hovered. */
  private limitsFocus = false;
  private limitsKey = false;
  /** The sample the members were last drawn for, so a cursor move redraws only when it changes. */
  private limitsAt: number | null = null;
  private tip: HTMLDivElement | null = null;
  private resolve: (c: string) => string = (c) => c;
  private xLog = false;
  private yLog = false;
  private plain = { x: false, y: false };
  /** Room the end labels ask for above the plot, in CSS px: clear ground over the top edge and a
   *  lane for each leader that runs in the margin there; 0 when none does. */
  private marginTop = 0;
  private destroyed = false;
  /** The boxes the span and mark labels take on this paint, in canvas pixels, which the end labels
   *  keep clear of. */
  private reserved: LabelBox[] = [];
  private yRange: readonly [number, number] | undefined;
  private lastData: ChartData;
  private onCtx: (e: MouseEvent) => void;
  private pointAt: { x: number; y: number } | undefined;
  /** Where the pointer went down on the plot. A click that ends elsewhere was a drag. */
  private pressed: { x: number; y: number } | undefined;

  /** Stroke colour for line `i`, resolved: the supplied per-line colour, else the SERIES cycle. */
  private colorAt(i: number): string {
    return this.resolve(this.colors[i] ?? SERIES[i % SERIES.length]);
  }

  /** Dash pattern for line `i`, or undefined (solid). */
  private dashAt(i: number): number[] | undefined {
    return this.dashes[i] ?? undefined;
  }

  constructor(
    private el: HTMLElement,
    data: ChartData,
    private on: ChartEvents = {},
  ) {
    this.colors = data.lineColors ?? [];
    this.dashes = data.lineDash ?? [];
    this.widths = data.lineWidth ?? [];
    this.priority = data.linePriority ?? [];
    this.markers = data.lineMarker ?? [];
    this.endLabels = data.endLabels ?? [];
    this.spans = data.spans ?? [];
    this.clipNotes = data.clipNotes;
    this.takeShape(data);
    this.plain = { x: !!data.xPlain, y: !!data.yPlain };
    const eff = effLog(data);
    this.xLog = eff.x;
    this.yLog = eff.y;
    // Record the range the chart was BUILT with, or the first setData — even one passing the
    // identical range — reads as a change and forces a needless destroy-and-rebuild.
    this.yRange = data.yRange;
    this.lastData = data;
    this.u = this.build(data);
    this.emitScale();
    // Right-click a gutter (left of the plot ⇒ Y, below it ⇒ X) to toggle that axis' scale.
    // Reads `this.u` live so it keeps working across rebuilds; only pre-empts the browser menu
    // when it actually hits a gutter, so a right-click inside the plot behaves normally.
    this.onCtx = (e: MouseEvent) => {
      if (!this.on.onAxisToggle) return;
      const r = this.u.over.getBoundingClientRect();
      if (e.clientX < r.left) {
        e.preventDefault();
        this.on.onAxisToggle('y');
      } else if (e.clientY > r.bottom) {
        e.preventDefault();
        this.on.onAxisToggle('x');
      }
    };
    el.addEventListener('contextmenu', this.onCtx);
    this.ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      // skip 0-size (hidden tab / pre-layout) — uPlot.setSize(0,0) breaks its canvas.
      if (r.width > 0 && r.height > 0) {
        const width = Math.round(r.width);
        // A chart that holds its plot to a share of its width sets its own height from the width.
        const height = this.aspect ? this.heightFor(width) : Math.round(r.height);
        if (width !== this.u.width || height !== this.u.height) this.u.setSize({ width, height });
      }
    });
    this.ro.observe(el);
  }

  /** Replace the data. Recreates if the line count, the per-line colours, dashes or widths, or
   * whether lines carry end labels changed (uPlot fixes these at construction); else refits in
   * place. */
  setData(data: ChartData): void {
    const next = data.lineColors ?? [];
    const nextDash = data.lineDash ?? [];
    const sameColors =
      next.length === this.colors.length && next.every((c, i) => c === this.colors[i]);
    const sameDash = sameDashes(nextDash, this.dashes);
    const nextWidth = data.lineWidth ?? [];
    const sameWidth =
      nextWidth.length === this.widths.length && nextWidth.every((w, i) => w === this.widths[i]);
    const nextLabels = data.endLabels ?? [];
    // The labels are fixed on the series at construction and read by the end labels and the
    // gutter, so a renamed line needs a rebuild too.
    const sameLabels =
      nextLabels.some(Boolean) === this.endLabels.some(Boolean) &&
      data.lineLabels.length === this.lastData.lineLabels.length &&
      data.lineLabels.every((l, i) => l === this.lastData.lineLabels[i]);
    const eff = effLog(data);
    const sameScale = eff.x === this.xLog && eff.y === this.yLog;
    // A fixed y-range is baked into the scale at construction, so a CHANGED one needs a rebuild
    // (an unchanged one must not force it — setData runs on every drag frame).
    const sameRange =
      data.yRange?.[0] === this.yRange?.[0] && data.yRange?.[1] === this.yRange?.[1];
    this.colors = next;
    this.dashes = nextDash;
    this.widths = nextWidth;
    this.priority = data.linePriority ?? [];
    this.markers = data.lineMarker ?? [];
    this.endLabels = nextLabels;
    this.spans = data.spans ?? [];
    this.clipNotes = data.clipNotes;
    const sameStrips =
      data.yStrips?.px === this.strips?.px && data.yStrips?.unit === this.strips?.unit;
    this.takeShape(data);
    // Tick words are made only when a scale moves, so a change of form alone rebuilds.
    const samePlain = this.plain.x === !!data.xPlain && this.plain.y === !!data.yPlain;
    this.plain = { x: !!data.xPlain, y: !!data.yPlain };
    this.xLog = eff.x;
    this.yLog = eff.y;
    this.yRange = data.yRange;
    this.lastData = data;
    if (
      sameColors &&
      sameDash &&
      sameWidth &&
      sameLabels &&
      sameScale &&
      sameRange &&
      samePlain &&
      sameStrips &&
      this.u.series.length - 1 === data.lines.length
    ) {
      this.u.setData(this.aligned(data)); // resetScales: true — refit to the new quantity's range
    } else {
      this.rebuild(data);
    }
    // Only report when the effective scale moved — the flags rarely change, but setData runs on
    // every bias-drag frame, and a fresh object would re-trigger the UI's tag/tooltip each time.
    if (!sameScale) this.emitScale();
  }

  /** Rebuild from the retained data to pick up a theme/colour or tick-font change. uPlot fixes
   *  axis font + stroke at construction (like series colour/dash), so a restyle needs a rebuild. */
  restyle(): void {
    this.rebuild(this.lastData);
    this.emitScale();
  }

  /** Build a fresh uPlot in place of the live one, and size it to the container: a rebuild can
   *  read the container before layout (0 high, so the 360 px fallback), and the resize observer
   *  answers only a change of size — observing again delivers the container's current size, as
   *  it does after the first build. */
  private rebuild(data: ChartData): void {
    this.u.destroy();
    this.u = this.build(data);
    this.ro.unobserve(this.el);
    this.ro.observe(this.el);
  }

  /** Take the strips, the plot's shape and the envelope from the data, and how far past each cut
   *  the farthest value drawn lies. */
  private takeShape(data: ChartData): void {
    this.strips = data.yRange && !data.yLog ? data.yStrips : undefined;
    this.aspect = data.plotAspect;
    this.envelope = data.envelope;
    if (!this.strips || !data.yRange) return;
    const [lo, hi] = data.yRange;
    const w = (hi - lo) / 2;
    let up = 0;
    let down = 0;
    const all = [...data.lines, ...(data.envelope?.members.map((m) => m.values) ?? [])];
    for (const l of all)
      for (const v of l) {
        if (v == null || !Number.isFinite(v)) continue;
        if (v > hi) up = Math.max(up, v - hi);
        else if (v < lo) down = Math.max(down, lo - v);
      }
    // A line just past a cut lies close to it, not drawn out to the strip's far edge.
    this.reach = { up: Math.log1p(Math.max(up, w) / w), down: Math.log1p(Math.max(down, w) / w) };
  }

  /** Where a value is drawn on the y scale: itself inside the range; past a cut, inside its strip,
   *  at most 85 % of the way across it, on a log scale of the distance past the cut. */
  private disp(v: number): number {
    if (!this.strips || !this.yRange) return v;
    const [lo, hi] = this.yRange;
    const w = (hi - lo) / 2;
    const S = 0.85 * this.stripS;
    if (v > hi) return hi + (S * Math.log1p((v - hi) / w)) / this.reach.up;
    if (v < lo) return lo - (S * Math.log1p((lo - v) / w)) / this.reach.down;
    return v;
  }

  /** The data as uPlot draws it: each value where disp puts it, a non-finite one as a gap. */
  private aligned(data: ChartData): AlignedData {
    if (!this.strips) return aligned(data);
    return [
      data.x,
      ...data.lines.map((l) =>
        l.map((v) => (v == null || !Number.isFinite(v) ? null : this.disp(v))),
      ),
    ] as AlignedData;
  }

  /** A strip's height in y units for a plot `plotH` CSS px tall: the strip's pixels at the scale
   *  of the linear range, which takes the rest. */
  private stripUnits(plotH: number): number {
    if (!this.strips || !this.yRange) return 0;
    const px = this.strips.px;
    return (px * (this.yRange[1] - this.yRange[0])) / Math.max(40, plotH - 2 * px);
  }

  /** The chart's height for a width, where it holds its plot to a share of its width: the plot's
   *  height, and the axes and padding around it as last laid out. */
  private heightFor(width: number): number {
    const a = this.aspect!;
    const dpr = devicePixelRatio;
    const u = this.u as uPlot | undefined;
    const sideW = u && u.bbox.width > 0 ? u.width - u.bbox.width / dpr : 80;
    const sideH = u && u.bbox.height > 0 ? u.height - u.bbox.height / dpr : 40;
    return Math.round(plotHeight(width - sideW, a) + sideH);
  }

  /**
   * Hold the plot to its share of its width, and the strips to their pixels: where the plot's
   * height is off, the chart is resized; where a strip's height in y units changed with it, the
   * data is laid out again. Both on the next tick, after this paint.
   */
  private fit(u: uPlot): void {
    if (!this.aspect && !this.strips) return;
    const dpr = devicePixelRatio;
    const plotW = u.bbox.width / dpr;
    const plotH = u.bbox.height / dpr;
    if (!(plotW > 0 && plotH > 0)) return;
    if (this.aspect) {
      const want = plotHeight(plotW, this.aspect);
      if (Math.abs(want - plotH) > 1) {
        const height = Math.round(u.height + want - plotH);
        queueMicrotask(() => {
          if (!this.destroyed && this.u === u && u.height !== height)
            u.setSize({ width: u.width, height });
        });
        return;
      }
    }
    const S = this.stripUnits(plotH);
    if (this.strips && Math.abs(S - this.stripS) > 1e-3 * S) {
      this.stripS = S;
      queueMicrotask(() => {
        if (!this.destroyed && this.u === u) u.setData(this.aligned(this.lastData));
      });
    }
  }

  /** Draw the envelope's members, or stop: what its key entry asks on hover. */
  showLimits(on: boolean): void {
    if (this.limitsKey === on) return;
    this.limitsKey = on;
    this.u.redraw(false, false);
  }

  /** Surface the effective (post-downgrade) log flags to the UI. */
  private emitScale(): void {
    this.on.onScale?.({ x: this.xLog, y: this.yLog });
  }

  destroy(): void {
    this.destroyed = true;
    this.el.removeEventListener('contextmenu', this.onCtx);
    this.ro.disconnect();
    this.u.destroy();
  }

  private build(data: ChartData): uPlot {
    // A new chart starts at uPlot's own top padding; the margin grows within it as leaders need.
    this.marginTop = 0;
    // uPlot paints axis labels/ticks/grid on the canvas with its own (light-theme)
    // defaults, ignoring `color-scheme`. Resolve the colour tokens on the container so the
    // chart tracks light/dark like the rest of the UI: tick labels in the muted ink, grid and
    // ticks in the rule colour, the zero line in ink, series from their own tokens.
    // (Re-read on every rebuild, which a theme change triggers.)
    const cs = getComputedStyle(this.el);
    const tok = (name: string) => cs.getPropertyValue(name).trim() || cs.color;
    this.resolve = (c: string) => {
      const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
      return m ? tok(m[1]) : c;
    };
    this.tok = {
      ink: tok('--ink'),
      accent: tok('--accent'),
      muted: tok('--muted'),
      rule: tok('--rule'),
      bg: tok('--bg'),
      fail: tok('--fail'),
    };
    // The plot's first height and strip, from the width alone; fit corrects both once laid out.
    const width0 = this.el.clientWidth || 800;
    if (this.strips)
      this.stripS = this.stripUnits(
        this.aspect ? plotHeight(width0 - 80, this.aspect) : (this.el.clientHeight || 360) - 40,
      );
    const rule = this.tok.rule;
    const axis = {
      stroke: this.tok.muted,
      grid: { stroke: rule, width: 1 },
      ticks: { stroke: rule, width: 1, size: 4 },
      gap: 4,
    };
    // Tick-label font from the user setting (`--font-axis-label`, set on :root and inherited
    // here); numeric fallback so a missing var can't NaN the size. The x-axis gutter is then
    // sized to hug the ticks — uPlot's default reserves ~50px, far more than SI ticks need,
    // which is the empty band that read as a gap under the DOM axis title.
    const labelPx = parseFloat(cs.getPropertyValue('--font-axis-label')) || 12;
    const tickFont = `${labelPx}px system-ui, sans-serif`;
    // SI-suffix ticks (200G, 8M, 25m…) — quantities span many decades, so raw integers
    // overflow the gutter. Axis *labels* are rendered as DOM by the Panel (so they can
    // carry subscripts), not drawn here on the canvas.
    // uPlot's log axis nulls out minor-tick labels (the 2×/5× between decades) to leave them as
    // unlabelled gridlines; those null splits must map back to null, not the string "null".
    // A linear axis is written in one form, every tick with the prefix of the largest
    // (formatAxisTicks); a log axis spans decades, so each tick takes its own. An axis whose unit
    // is a pure number is written in plain numbers (formatPlainTicks, plainNumber), read live so
    // new data keeps its axis's form. The formatters write a negative tick with the true minus sign.
    const fmtTicks = (log: boolean, axis: 'x' | 'y') => (_u: uPlot, splits: number[]) => {
      const plain = this.plain[axis];
      const one = (v: number): string => (plain ? plainNumber(v, 3) : formatTick(v, 3));
      return log
        ? splits.map((v) => (Number.isFinite(v) ? one(v) : null))
        : plain
          ? formatPlainTicks(splits)
          : formatAxisTicks(splits);
    };
    const strips = this.strips && data.yRange ? data.yRange : undefined;
    const opts: Options = {
      width: width0,
      height: this.aspect
        ? Math.round(plotHeight(width0 - 80, this.aspect) + 40)
        : this.el.clientHeight || 360,
      // distr 3 = log10, 1 = linear. effLog downgrades a requested log axis to linear when the
      // data isn't strictly positive, so uPlot never sees a non-positive log range.
      scales: {
        x: { time: false, distr: this.xLog ? 3 : 1 },
        y: {
          distr: this.yLog ? 3 : 1,
          // With strips, the range and a strip past each end of it.
          ...(strips
            ? {
                range: (): [number, number] => [strips[0] - this.stripS, strips[1] + this.stripS],
              }
            : data.yRange
              ? { range: [data.yRange[0], data.yRange[1]] as [number, number] }
              : {}),
        },
      },
      legend: { show: false }, // we own the readout/color-key in the app footer
      cursor: {
        focus: { prox: 24 },
        points: { size: 8, width: 2, fill: this.tok.bg },
      },
      focus: { alpha: 0.25 }, // the other lines dim while one is focused
      // On log axes we supply our own decade splits: uPlot's built-in log-tick generator
      // infinite-loops on very small magnitudes (noise PSDs ~1e-24), throwing "Invalid array
      // length". Ours is bounded and correct across the full magnitude range.
      axes: [
        {
          // The count of labelled x ticks is published, so a narrow axis can be held to two or more.
          values: (u: uPlot, splits: number[]) => {
            const t = fmtTicks(this.xLog, 'x')(u, splits);
            this.el.dataset.xTicks = String(t.filter((v) => v !== null).length);
            return t;
          },
          // A narrow linear axis still gets at least two ticks: their spacing is held to a fifth of
          // the plot's width, since round steps can leave a span of up to twice the spacing bare.
          // It widens to the widest label at the axis's ends, so labels do not touch, but never past
          // a quarter of the plot's width: uPlot's round step can be up to twice the spacing asked,
          // so that still leaves two ticks.
          ...(this.xLog
            ? { splits: logSplits(labelPx), space: 4 }
            : {
                space: (u: uPlot, _a: number, lo: number, hi: number, dim: number) => {
                  const ends = fmtTicks(false, 'x')(
                    u,
                    [lo, hi].map((v) => Number(v.toPrecision(3))),
                  );
                  const label = maxTextWidth(ends, tickFont) + 8;
                  return xTickSpace(dim, label);
                },
              }),
          font: tickFont,
          size: Math.round(labelPx + 16),
          ...axis,
        },
        {
          // The y tick words are published, so a test can read the form an axis is written in.
          values: (u: uPlot, splits: number[]) => {
            const t = fmtTicks(this.yLog, 'y')(u, splits);
            this.el.dataset.yTicks = JSON.stringify(t.filter((v) => v !== null));
            return t;
          },
          ...(this.yLog
            ? { splits: logSplits(labelPx), space: 4 }
            : strips
              ? {
                  splits: (u: uPlot) =>
                    rangeSplits(
                      strips,
                      u.bbox.height / devicePixelRatio - 2 * (this.strips?.px ?? 0),
                    ),
                }
              : {}),
          font: tickFont,
          // Hug the widest tick label rather than uPlot's fixed 50 px.
          size: (_u: uPlot, values: string[] | null) =>
            Math.ceil(maxTextWidth(values ?? [], tickFont)) + axis.ticks.size + axis.gap + 6,
          ...axis,
        },
      ],
      // The end labels take a gutter on the right, sized to the longest label, only where the
      // chart is wide enough to spare it.
      ...(this.endLabels.some(Boolean)
        ? {
            padding: [
              // uPlot's own top padding, or more where the leaders in the margin above need it.
              () => Math.max(TOP_PAD, this.marginTop),
              (u: uPlot) => this.labelGutter(u) || 8,
              null,
              null,
            ] as Options['padding'],
          }
        : {}),
      series: [
        {},
        ...data.lineLabels.map((label, i): Series => ({
          label,
          stroke: this.colorAt(i),
          dash: this.dashAt(i),
          width: this.widths[i] ?? 1.5,
          points: { show: false },
        })),
      ],
      hooks: {
        setSeries: [
          (_self: uPlot, idx: number | null, sopts: Series) => {
            const focus = (sopts as { focus?: boolean | null }).focus;
            if (focus != null) this.focusedSeries = focus ? idx : null;
            // Focusing the envelope draws its members, and leaving it takes them away.
            const on = this.envelope != null && this.focusedSeries === this.envelope.line + 1;
            if (on !== this.limitsFocus) {
              this.limitsFocus = on;
              _self.redraw(false, false);
            }
          },
        ],
        setCursor: [
          (self: uPlot) => {
            this.emitCursor(self);
            // The binding member follows the cursor while the members are drawn.
            if ((this.limitsFocus || this.limitsKey) && self.cursor.idx !== this.limitsAt)
              self.redraw(false, false);
          },
        ],
        // The spans and the zero line sit behind the lines: drawn after the grid, before the series, so
        // a line lying exactly on its limit stays visible.
        drawAxes: [
          (self: uPlot) => {
            this.reserved = [];
            this.drawSpans(self);
            this.drawStretch(self);
            this.drawBelow(self);
            this.drawZero(self);
          },
        ],
        // The point and the end labels re-draw on every paint (they live on the
        // canvas, so a zoom/refit repositions them for free). The hooks read their data live —
        // updating the point or the spans needs no rebuild, just a redraw.
        draw: [
          (self: uPlot) => {
            this.fit(self);
            this.publishShape(self);
            this.drawBreaks(self);
            this.drawMarkers(self);
            this.drawPoint(self);
            this.drawSegmentTicks(self);
            this.drawBounds(self);
            const shown =
              this.lastData.ownLine === undefined
                ? this.drawEndLabels(self)
                : this.drawCurveNames(self);
            // Where the names fall back to the key, each clip is still marked where it happens.
            if (!shown) this.drawClipTicks(self);
            this.drawLimits(self);
            if (shown !== this.labelsShown) {
              this.labelsShown = shown;
              this.on.onEndLabels?.(shown);
            }
          },
        ],
      },
    };
    const u = new uPlot(opts, this.aligned(data), this.el);
    u.over.addEventListener('mousedown', (e) => (this.pressed = { x: e.clientX, y: e.clientY }));
    u.over.addEventListener('click', (e) => {
      const { x, y } = this.pressed ?? { x: NaN, y: NaN };
      const line = this.focusedSeries;
      if (line && Math.hypot(e.clientX - x, e.clientY - y) < 4) this.on.onLine?.(line - 1);
    });
    this.tip = null;
    return u;
  }

  /** The end-label gutter this chart takes (CSS px), or 0 where it carries no end labels or is too
   *  narrow to spare one beside a plot of END_LABEL_MIN_PLOT. */
  private labelGutter(u: uPlot): number {
    if (!this.endLabels.some(Boolean)) return 0;
    // The gutter is sized on the names and a clip's words, the rows every chart needs. It grows
    // for the rows only some charts add (a line's two clips said together, an envelope's segment
    // named there with where it starts) only where the plot keeps its room; else those rows are
    // cut to fit, and never cost the names their gutter.
    const x = this.lastData.x;
    const base = this.endGutter([
      ...this.lastData.lineLabels
        .map((_, i) => this.endText(i))
        .filter((_, i) => this.endLabels[i]),
      ...(this.clipNotes ? [this.clipNotes.above, this.clipNotes.below] : []),
    ]);
    const extra = Math.max(
      this.endGutter(this.segmentNames()),
      this.endGutter(
        [
          ...(this.clipNotes && this.strips
            ? [joinClips(this.clipNotes.above, this.clipNotes.below)!]
            : []),
          ...(this.envelope ? [`from ${this.xText(x[x.length - 1] ?? 0)}`] : []),
        ],
        END_LABEL_FONT_PX - 1.5,
      ),
    );
    // The y axis takes about 60 px on the left.
    const room = (g: number): boolean => u.width - g - 60 >= END_LABEL_MIN_PLOT;
    const g = room(Math.max(base, extra)) ? Math.max(base, extra) : room(base) ? base : 0;
    // How much wider the names could be set and still leave the plot its room (CSS px): published
    // so a test can hold a narrow chart to keeping its labels in a wider font than its own.
    this.el.dataset.gutterSpare = g
      ? String(Math.round(u.width - 60 - END_LABEL_MIN_PLOT - base))
      : '';
    this.el.dataset.gutterNames = g ? String(base - 26) : '';
    return g;
  }

  /** The names of the envelope's segments that are named before its end, in order. */
  private segmentNames(): string[] {
    const env = this.envelope;
    if (!env) return [];
    const out: string[] = [];
    let prev: number | null = null;
    for (const b of env.binding)
      if (b != null && b !== prev) {
        out.push(env.members[b]?.label ?? '');
        prev = b;
      }
    return out.slice(0, -1);
  }

  /** An x value as its axis writes it. */
  private xText(x: number): string {
    return this.plain.x ? plainNumber(x, 3) : formatTick(x, 3);
  }

  /** The words of line `i`'s end label. */
  private endText(i: number): string {
    return this.lastData.endLabelText?.[i] ?? this.lastData.lineLabels[i] ?? '';
  }

  /** The width of the end-label gutter: the swatch, the gap and the longest label, capped. */
  private endGutter(labels: readonly string[], px = END_LABEL_FONT_PX): number {
    const w = maxTextWidth(labels, `${px}px system-ui, sans-serif`);
    return Math.min(END_LABEL_MAX_GUTTER, Math.ceil(w) + 26);
  }

  /** The y = 0 line, on a linear y axis whose range crosses zero: a soft ink band of a weight no
   *  check line has, so it never reads as a limit. */
  private drawZero(self: uPlot): void {
    const s = self.scales.y;
    if (this.yLog || s.min == null || s.max == null || !(s.min < 0 && s.max > 0)) return;
    const { ctx } = self;
    const lw = Math.max(3, Math.round(3 * devicePixelRatio));
    // A line of odd device width sits on a half pixel to stay crisp.
    const y = Math.round(self.valToPos(0, 'y', true)) + (lw % 2 ? 0.5 : 0);
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = this.tok.ink;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(self.bbox.left, y);
    ctx.lineTo(self.bbox.left + self.bbox.width, y);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * The plot's box (CSS px), and with strips, for each line, how many of its values lie past a cut
   * (`beyond`), and how many steps between two such values are drawn flat on the cut itself
   * (`flat`, within half a pixel of it), how many pairs of its values past a cut, 5 points or more
   * apart, are drawn at one height (`ties`), and how often it crosses a cut: published on the chart's element, so a test can hold the
   * chart to drawing a line in its strip, never clamped along the cut.
   */
  private publishShape(self: uPlot): void {
    const { bbox } = self;
    const dpr = devicePixelRatio;
    const sides = [bbox.left, bbox.top, bbox.left + bbox.width, bbox.top + bbox.height];
    const [left, top, right, bottom] = sides.map((v) => Math.round(v / dpr));
    this.el.dataset.plotBox = JSON.stringify([left, top, right, bottom]);
    this.on.onPlot?.(left, right);
    this.el.dataset.strips = '';
    if (!this.strips || !this.yRange) return;
    const [lo, hi] = this.yRange;
    const cuts = [hi, lo].map((v) => self.valToPos(v, 'y', true) / dpr);
    const lines = this.lastData.lines.map((raw, i) => {
      const col = self.data[i + 1];
      let beyond = 0;
      let flat = 0;
      const past = (k: number): boolean => {
        const v = raw[k];
        return v != null && Number.isFinite(v) && (v > hi || v < lo);
      };
      const onCut = (k: number): boolean =>
        cuts.some((c) => Math.abs(self.valToPos(col[k] as number, 'y', true) / dpr - c) < 0.5);
      for (let k = 0; k < raw.length; k++) {
        if (!past(k)) continue;
        beyond++;
        if (k > 0 && past(k - 1) && onCut(k) && onCut(k - 1)) flat++;
      }
      // Two values past the cut at least 5 points apart that are drawn at one height: none where
      // the strip keeps every value apart.
      let ties = 0;
      const ys: { v: number; y: number }[] = [];
      for (let k = 0; k < raw.length; k++)
        if (past(k))
          ys.push({ v: raw[k] as number, y: self.valToPos(col[k] as number, 'y', true) / dpr });
      for (let a = 0; a < ys.length; a++)
        for (let b = a + 1; b < ys.length; b++)
          if (Math.abs(ys[a].v - ys[b].v) >= 5 && Math.abs(ys[a].y - ys[b].y) < 0.01) ties++;
      return {
        name: this.lastData.lineLabels[i],
        beyond,
        flat,
        ties,
        crossings: this.cutCrossings(self, i).length,
      };
    });
    this.el.dataset.strips = JSON.stringify({
      cuts: cuts.map(Math.round),
      px: this.strips.px,
      lines,
    });
  }

  /** A break mark on the y axis at each cut: two short parallel strokes across the plot's left
   *  edge, on a gap of the ground, where the linear range gives way to a strip. */
  private drawBreaks(self: uPlot): void {
    if (!this.strips || !this.yRange) return;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const x = bbox.left;
    ctx.save();
    ctx.setLineDash([]);
    for (const v of this.yRange) {
      const y = self.valToPos(v, 'y', true);
      ctx.fillStyle = this.tok.bg;
      ctx.fillRect(x - 5 * dpr, y - 2 * dpr, 10 * dpr, 4 * dpr);
      ctx.strokeStyle = this.tok.muted;
      ctx.lineWidth = dpr;
      ctx.beginPath();
      for (const dy of [-2 * dpr, 2 * dpr]) {
        ctx.moveTo(x - 5 * dpr, y + dy + 2 * dpr);
        ctx.lineTo(x + 5 * dpr, y + dy - 2 * dpr);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** The envelope as drawn, in canvas pixels: each sample's x and y, or null in a gap. */
  private envelopePoints(self: uPlot): ({ x: number; y: number } | null)[] {
    const env = this.envelope;
    if (!env) return [];
    const xs = self.data[0];
    const col = Array.from(self.data[env.line + 1] ?? [], (v) => v as number | null | undefined);
    return col.map((v, k) =>
      v == null || !Number.isFinite(v)
        ? null
        : { x: self.valToPos(xs[k] as number, 'x', true), y: self.valToPos(v, 'y', true) },
    );
  }

  /** The band between the envelope and 0 wherever the envelope is below 0, dotted in the fail
   *  colour behind the lines, as a map dots a non-compliant cell: a limit missed reads without
   *  colour, and stays apart from the hatch of a span that was not calculated. */
  private drawBelow(self: uPlot): void {
    this.el.dataset.below = '';
    const pts = this.envelopePoints(self);
    if (!pts.length || this.yLog) return;
    const ys = self.scales.y;
    if (ys.min == null || ys.max == null || !(ys.min < 0)) return;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const zero = self.valToPos(Math.min(0, ys.max), 'y', true);
    const bottom = bbox.top + bbox.height;
    if (!(bottom > zero)) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bbox.left, zero, bbox.width, bottom - zero);
    ctx.clip();
    // One region per unbroken run of the envelope, closed along the zero line.
    ctx.beginPath();
    let run: { x: number; y: number }[] = [];
    const close = (): void => {
      if (run.length >= 2) {
        ctx.moveTo(run[0].x, zero);
        for (const p of run) ctx.lineTo(p.x, p.y);
        ctx.lineTo(run[run.length - 1].x, zero);
        ctx.closePath();
      }
      run = [];
    };
    for (const p of pts) {
      if (p) run.push(p);
      else close();
    }
    close();
    ctx.clip();
    // How many of the envelope's values lie below 0, inside the dotted band: published so a test
    // can hold the chart to marking where a limit is missed.
    const raw = this.lastData.lines[this.envelope!.line] ?? [];
    this.el.dataset.below = String(raw.filter((v) => v != null && v < 0).length);
    drawDots(ctx, bbox.left, zero, bbox.width, bottom - zero, this.tok.fail, 4 * dpr, 1.5 * dpr);
    ctx.restore();
  }

  /**
   * The envelope's segments, where the binding member changes, in canvas pixels: each with its
   * member's name, where it starts (a tick where it follows another, its first point where the
   * line starts with it), and whether it runs to the line's end. The x it starts at is in the
   * x axis's own values.
   */
  private segmentsOf(
    self: uPlot,
  ): { name: string; x: number; y: number; at: number; tick: boolean; last: boolean }[] {
    const env = this.envelope;
    if (!env) return [];
    const pts = this.envelopePoints(self);
    const xs = self.data[0];
    const out: { name: string; x: number; y: number; at: number; tick: boolean; last: boolean }[] =
      [];
    let prev = -1;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const b = env.binding[k];
      if (!p || b == null) continue;
      const name = env.members[b]?.label ?? '';
      if (prev < 0)
        out.push({ name, x: p.x, y: p.y, at: xs[k] as number, tick: false, last: false });
      else if (env.binding[prev] !== b) {
        // Between two neighbouring samples the change is ticked midway; after a gap, where the
        // line comes back.
        const q = pts[prev]!;
        const mid = prev === k - 1;
        out.push({
          name,
          x: mid ? (p.x + q.x) / 2 : p.x,
          y: mid ? (p.y + q.y) / 2 : p.y,
          at: mid ? ((xs[k] as number) + (xs[prev] as number)) / 2 : (xs[k] as number),
          tick: true,
          last: false,
        });
      }
      prev = k;
    }
    if (out.length) out[out.length - 1].last = true;
    return out;
  }

  /** A short vertical tick on the envelope wherever its binding member changes. The count is
   *  published on the chart's element. */
  private drawSegmentTicks(self: uPlot): void {
    this.el.dataset.segmentTicks = '';
    if (!this.envelope) return;
    const { ctx } = self;
    const dpr = devicePixelRatio;
    const ticks = this.segmentsOf(self).filter((s) => s.tick);
    ctx.save();
    ctx.setLineDash([]);
    ctx.strokeStyle = this.colorAt(this.envelope.line);
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    for (const t of ticks) {
      ctx.moveTo(t.x, t.y - 5 * dpr);
      ctx.lineTo(t.x, t.y + 5 * dpr);
    }
    ctx.stroke();
    ctx.restore();
    this.el.dataset.segmentTicks = String(ticks.length);
  }

  /** The bound of a value past a cut, as printed: `≥ +238 %` or `≤ −150 %`. */
  private boundText(v: number, up: boolean): string {
    const unit = this.strips?.unit ? `\u00a0${this.strips.unit}` : '';
    const n = Math.round(Math.abs(v));
    return `${up ? '≥' : '≤'}\u00a0${v < 0 ? '−' : '+'}${n}${unit}`;
  }

  /**
   * Each labelled line that lies wholly in a strip, printed with its bound where
   * it is nearest the cut: "≥ +238 %", just inside the range by that point, joined to it by a short
   * leader, its words in ink. The line itself is named once, at its end or in the key, with its
   * clip. It
   * takes the nearest spot no line crosses, or that point's own spot where none is clear. The
   * boxes are kept clear by the labels after them, and published on the chart's element.
   */
  private drawBounds(self: uPlot): void {
    this.el.dataset.bounds = '';
    if (!this.strips || !this.yRange) return;
    const [lo, hi] = this.yRange;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const gap = 13 * dpr;
    const xs = self.data[0];
    const paths = this.drawnPaths(self);
    const out: { name: string; text: string; box: number[]; clear: boolean }[] = [];
    ctx.save();
    ctx.font = `${END_LABEL_FONT_PX * dpr}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    for (let i = 0; i < self.series.length - 1; i++) {
      if (!this.endLabels[i] || self.series[i + 1].show === false) continue;
      const raw = this.lastData.lines[i] ?? [];
      const vals = raw
        .map((v, k) => ({ v, k }))
        .filter((p): p is { v: number; k: number } => p.v != null && Number.isFinite(p.v));
      if (!vals.length) continue;
      const up = vals.every((p) => p.v > hi);
      if (!up && !vals.every((p) => p.v < lo)) continue;
      const near = vals.reduce((a, b) => (up ? (b.v < a.v ? b : a) : b.v > a.v ? b : a));
      const at = {
        x: self.valToPos(xs[near.k] as number, 'x', true),
        y: self.valToPos(this.disp(near.v), 'y', true),
      };
      // The line is named once, at its end (or in the key); here, in its colour, only its bound.
      const text = this.boundText(near.v, up);
      const w = ctx.measureText(text).width + 4 * dpr;
      const cut = self.valToPos(up ? hi : lo, 'y', true);
      const rows = [0.5, 1.5].map((r) => cut + (up ? 1 : -1) * (r * gap + 2 * dpr));
      const boxes = this.reserved;
      const blocked = (b: LabelBox): boolean =>
        boxes.some((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1) ||
        paths.some((p) => pathHitsBox(p, b));
      const plot = {
        left: bbox.left,
        right: bbox.left + bbox.width,
        top: bbox.top,
        bottom: bbox.top + bbox.height,
        gap,
        dpr,
      };
      const spot = spotNear(at, w, at.x - w / 2, rows, 1, plot, blocked, MAX_LEAD * dpr);
      // Printed in any case: where no spot is clear, at the point's own, over the lines.
      const from = Math.min(plot.right - w, Math.max(plot.left, at.x - w / 2));
      const y = spot?.y ?? rows[0];
      const box = spot?.box ?? { x0: from, x1: from + w, y0: y - gap / 2, y1: y + gap / 2 };
      const lead = spot ? spot.lead : boxLeader(at, box.x0, box.x1, y, dpr);
      if (lead) {
        ctx.strokeStyle = this.colorAt(i);
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.moveTo(lead[0], lead[1]);
        ctx.lineTo(lead[2], lead[3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = this.tok.bg;
      ctx.strokeText(text, box.x0 + 2 * dpr, y);
      ctx.fillStyle = this.tok.ink;
      ctx.fillText(text, box.x0 + 2 * dpr, y);
      this.reserved.push(box);
      out.push({
        name: this.lastData.lineLabels[i],
        text,
        box: [box.x0, box.y0, box.x1, box.y1].map((v) => Math.round(v / dpr)),
        clear: spot != null,
      });
    }
    ctx.restore();
    if (out.length) this.el.dataset.bounds = JSON.stringify(out);
  }

  /**
   * While the envelope is focused or its key entry hovered: every member faintly, the one that
   * binds at the cursor (else where the envelope is tightest) heavier, and a tooltip with its name
   * and value there. What is drawn is published on the chart's element.
   */
  private drawLimits(self: uPlot): void {
    const env = this.envelope;
    let tip = this.tip;
    this.el.dataset.limits = '';
    if (tip) tip.style.display = 'none';
    if (!env || !(this.limitsFocus || this.limitsKey)) {
      this.limitsAt = null;
      return;
    }
    const raw = this.lastData.lines[env.line] ?? [];
    let k = self.cursor.idx ?? null;
    this.limitsAt = k;
    if (k == null || raw[k] == null) {
      // No cursor on the plot: where the envelope is tightest.
      k = null;
      for (let j = 0; j < raw.length; j++)
        if (raw[j] != null && (k == null || (raw[j] as number) < (raw[k] as number))) k = j;
    }
    const b = k == null ? null : env.binding[k];
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const xs = self.data[0];
    ctx.save();
    ctx.beginPath();
    ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
    ctx.clip();
    ctx.setLineDash([]);
    ctx.strokeStyle = this.tok.ink;
    const stroke = (m: number): void => {
      ctx.beginPath();
      let pen = false;
      env.members[m].values.forEach((v, j) => {
        if (v == null || !Number.isFinite(v)) {
          pen = false;
          return;
        }
        const x = self.valToPos(xs[j] as number, 'x', true);
        const y = self.valToPos(this.disp(v), 'y', true);
        if (pen) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        pen = true;
      });
      ctx.stroke();
    };
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = dpr;
    env.members.forEach((_, m) => m !== b && stroke(m));
    if (b != null) {
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2 * dpr;
      stroke(b);
    }
    ctx.restore();
    if (b == null || k == null) return;
    const v = env.members[b].values[k];
    const name = env.members[b].label;
    this.el.dataset.limits = JSON.stringify({ shown: env.members.length, binding: name, value: v });
    if (v == null) return;
    tip ??= this.makeTip(self);
    tip.textContent = `${name}: ${this.valueText(v)}`;
    tip.style.display = 'block';
    const x = self.valToPos(xs[k] as number, 'x');
    const y = self.valToPos(this.disp(v), 'y');
    const w = tip.offsetWidth;
    const left = x + 10 + w > bbox.width / dpr ? x - 10 - w : x + 10;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${Math.max(0, y - 22)}px`;
  }

  /** The members' tooltip, made on the plot the first time it is wanted: the binding limit's name
   *  and value, beside it. */
  private makeTip(u: uPlot): HTMLDivElement {
    const tip = document.createElement('div');
    tip.className = 'u-limits-tip';
    Object.assign(tip.style, {
      position: 'absolute',
      pointerEvents: 'none',
      display: 'none',
      whiteSpace: 'nowrap',
      font: `${END_LABEL_FONT_PX}px system-ui, sans-serif`,
      color: this.tok.ink,
      background: this.tok.bg,
      border: `1px solid ${this.tok.rule}`,
      padding: '1px 5px',
      zIndex: '2',
    });
    u.over.appendChild(tip);
    this.tip = tip;
    return tip;
  }

  /** A y value as the tooltip says it: signed, with the strips' unit where there is one. */
  private valueText(v: number): string {
    const unit = this.strips?.unit ? `\u00a0${this.strips.unit}` : '';
    const a = Math.abs(v);
    const n = a >= 10 ? Math.round(a).toString() : a.toFixed(1);
    return `${v < 0 ? '−' : '+'}${n}${unit}`;
  }

  /** The mark of each span, behind the lines, with its label where it fits. A test reads the marks from the
   *  chart's element. */
  private drawSpans(self: uPlot): void {
    this.el.dataset.spans = '';
    if (!this.spans.length) return;
    const { ctx, bbox } = self;
    const sx = self.scales.x;
    if (sx.min == null || sx.max == null) return;
    const dpr = devicePixelRatio;
    const right = bbox.left + bbox.width;
    const bottom = bbox.top + bbox.height;
    const paths = this.drawnPaths(self);
    const drawn: { mark: string; box: number[]; label?: 'top' | 'bottom' }[] = [];
    ctx.save();
    for (const sp of this.spans) {
      if (sp.hi < sx.min || sp.lo > sx.max) continue;
      const [a, b] = [Math.max(sp.lo, sx.min), Math.min(sp.hi, sx.max)]
        .map((v) => self.valToPos(v, 'x', true))
        .sort((p, q) => p - q);
      const w = Math.min(bbox.width, Math.max(b - a, MIN_MARK * dpr));
      const left = Math.min(right - w, Math.max(bbox.left, (a + b - w) / 2));
      const top = sp.top === undefined ? bbox.top : self.valToPos(sp.top, 'y', true);
      if (sp.mark === 'dots')
        drawDots(ctx, left, top, w, bottom - top, this.tok.fail, 4 * dpr, 1.5 * dpr);
      else this.drawHatch(ctx, { left, top, w, h: bottom - top }, sp.mark === 'cross');
      const label = this.drawSpanLabel(ctx, sp.label, { left, w, top: bbox.top, bottom }, paths);
      drawn.push({
        mark: sp.mark,
        box: [left, top, left + w, bottom].map((v) => Math.round(v / dpr)),
        ...(label ? { label } : {}),
      });
    }
    ctx.restore();
    this.el.dataset.spans = JSON.stringify(drawn);
  }

  /** Lines at 45° over a box, one way or both ways. */
  private drawHatch(
    ctx: CanvasRenderingContext2D,
    { left, top, w, h }: { left: number; top: number; w: number; h: number },
    isCross: boolean,
  ): void {
    const dpr = devicePixelRatio;
    const { gap, width } = isCross ? CROSS : HATCH;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, w, h);
    ctx.clip();
    ctx.strokeStyle = isCross ? this.tok.muted : this.tok.rule;
    if (isCross) ctx.globalAlpha = CROSS.alpha;
    ctx.lineWidth = width * dpr;
    ctx.beginPath();
    const pitch = gap * Math.SQRT2 * dpr;
    // The lines of a cross-hatch meet in the middle of the box, so a narrow one shows whole crosses too.
    const first = isCross ? (w - h) / 2 - Math.ceil((w + h) / 2 / pitch) * pitch : -h;
    for (let d = first; d < w + h; d += pitch) {
      ctx.moveTo(left + d, top + h);
      ctx.lineTo(left + d + h, top);
      if (!isCross) continue;
      ctx.moveTo(left + d, top);
      ctx.lineTo(left + d + h, top + h);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** The words of a mark at the top of the plot, or at its bottom where a line runs through that place. A mark that
   *  is too narrow for them, or that has lines in both places, has none. */
  private drawSpanLabel(
    ctx: CanvasRenderingContext2D,
    text: string,
    { left, w, top, bottom }: { left: number; w: number; top: number; bottom: number },
    paths: ReturnType<ChartAdapter['drawnPaths']>,
  ): 'top' | 'bottom' | undefined {
    const dpr = devicePixelRatio;
    ctx.font = `${END_LABEL_FONT_PX * dpr}px system-ui, sans-serif`;
    const tw = ctx.measureText(text).width;
    if (tw + 8 * dpr > w) return undefined;
    const cx = left + w / 2;
    const th = END_LABEL_FONT_PX * dpr * 1.3;
    const boxAt = (y0: number): LabelBox => ({
      x0: cx - tw / 2 - 3 * dpr,
      x1: cx + tw / 2 + 3 * dpr,
      y0,
      y1: y0 + th,
    });
    const place = (
      [
        ['top', boxAt(top + 6 * dpr)],
        ['bottom', boxAt(bottom - 6 * dpr - th)],
      ] as const
    ).find(([, box]) => !paths.some((p) => pathHitsBox(p, box)));
    if (!place) return undefined;
    const [side, box] = place;
    // A ground-coloured plate under the words, so the mark does not run through them.
    ctx.fillStyle = this.tok.bg;
    ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, th);
    this.reserved.push(box);
    ctx.fillStyle = this.tok.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(text, cx, box.y0 + 1.5 * dpr);
    return side;
  }

  /** Each line's marker about every MARKER_SPACING px along x, hollow on the ground, in the line's
   *  colour; each line starts at its own phase so markers of neighbouring lines do not sit on one
   *  another. Clipped to the plot. */
  private drawMarkers(self: uPlot): void {
    if (!this.markers.some(Boolean)) return;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const r = 3.4 * dpr;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
    ctx.clip();
    ctx.lineWidth = 1.6 * dpr;
    ctx.setLineDash([]);
    ctx.fillStyle = this.tok.bg;
    const xs = self.data[0];
    const dx = bbox.width / dpr / Math.max(1, xs.length - 1);
    const step = Math.max(1, Math.round(MARKER_SPACING / dx));
    for (let i = 0; i < self.series.length - 1; i++) {
      const m = this.markers[i];
      if (!m || self.series[i + 1].show === false) continue;
      ctx.strokeStyle = this.colorAt(i);
      const col = self.data[i + 1];
      const phase = Math.floor(step / 2) + Math.round((step * (i % 4)) / 4);
      for (let k = phase % step; k < col.length; k += step) {
        const v = col[k];
        if (v == null || !Number.isFinite(v)) continue;
        const x = self.valToPos(xs[k] as number, 'x', true);
        const y = self.valToPos(v, 'y', true);
        ctx.beginPath();
        if (m === 'circle') ctx.arc(x, y, r, 0, 2 * Math.PI);
        else if (m === 'square') ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
        else if (m === 'triangle') {
          ctx.moveTo(x, y - r * 1.1);
          ctx.lineTo(x + r, y + r * 0.8);
          ctx.lineTo(x - r, y + r * 0.8);
          ctx.closePath();
        } else {
          ctx.moveTo(x, y - r * 1.15);
          ctx.lineTo(x + r * 1.15, y);
          ctx.lineTo(x, y + r * 1.15);
          ctx.lineTo(x - r * 1.15, y);
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * The point set apart from the lines: an open circle on its place, and its words beside it in bold
   * ink. The words take the corner of the circle that the fewest lines cross, and keep the end labels
   * off. Its place in CSS px and its words are published on the chart's element (data-point), so a
   * test can hold the point to its line.
   */
  private drawPoint(self: uPlot): void {
    this.el.dataset.point = '';
    this.placePoint(self);
    this.drawOtherPoints(self);
    const p = this.lastData.point;
    const { x: xs, y: ys } = self.scales;
    if (!p || xs.min == null || xs.max == null || ys.min == null || ys.max == null) return;
    // A log scale has no place for a value that is not positive.
    if (!(p.x >= xs.min && p.x <= xs.max && p.y >= ys.min && p.y <= ys.max)) return;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const x = self.valToPos(p.x, 'x', true);
    const y = self.valToPos(p.y, 'y', true);
    ctx.save();
    ctx.font = `600 ${END_LABEL_FONT_PX * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(p.label).width;
    const half = 7 * dpr;
    const paths = this.drawnPaths(self);
    const spots = [-1, 1].flatMap((side) =>
      [-1, 1].map((up) => {
        const from = side > 0 ? x + 10 * dpr : x - 10 * dpr - w;
        const cy = y + up * 14 * dpr;
        return { x0: from, x1: from + w, y0: cy - half, y1: cy + half };
      }),
    );
    // Right of the circle and above it first, where a reader looks, and always inside the plot.
    const inside = [spots[2], spots[3], spots[0], spots[1]].filter(
      (b) =>
        b.x0 >= bbox.left &&
        b.x1 <= bbox.left + bbox.width &&
        b.y0 >= bbox.top &&
        b.y1 <= bbox.top + bbox.height,
    );
    const crossed = (b: LabelBox): number => paths.filter((l) => pathHitsBox(l, b)).length;
    const box = inside.reduce<LabelBox | undefined>(
      (best, b) => (best && crossed(best) <= crossed(b) ? best : b),
      undefined,
    );
    this.drawSpan(self, x);
    this.drawCircle(ctx, x, y, this.tok.accent);
    if (box) {
      const cy = (box.y0 + box.y1) / 2;
      ctx.lineWidth = 4 * dpr;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = this.tok.bg;
      ctx.strokeText(p.label, box.x0, cy);
      ctx.fillStyle = this.tok.ink;
      ctx.fillText(p.label, box.x0, cy);
      this.reserved.push(box);
    }
    ctx.restore();
    this.el.dataset.point = JSON.stringify({ x: x / dpr, y: y / dpr, label: p.label });
  }

  /** An open circle on the canvas. */
  private drawCircle(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    const dpr = devicePixelRatio;
    ctx.beginPath();
    ctx.arc(x, y, 5.5 * dpr, 0, 2 * Math.PI);
    ctx.fillStyle = this.tok.bg;
    ctx.fill();
    ctx.setLineDash([]); // the last curve can have left its dash
    ctx.lineWidth = 2.4 * dpr;
    ctx.strokeStyle = color;
    ctx.stroke();
    const half = 7 * dpr;
    this.reserved.push({ x0: x - half, x1: x + half, y0: y - half, y1: y + half });
  }

  /** The points of the other transistors, inside the plot. Their number is published on the chart's element. */
  private drawOtherPoints(self: uPlot): void {
    const { left, top, width, height } = self.bbox;
    const inside = (this.lastData.otherPoints ?? [])
      .map((p) => [self.valToPos(p.x, 'x', true), self.valToPos(p.y, 'y', true)] as const)
      .filter(([x, y]) => x >= left && x <= left + width && y >= top && y <= top + height);
    self.ctx.save();
    for (const [x, y] of inside) this.drawCircle(self.ctx, x, y, this.tok.muted);
    self.ctx.restore();
    this.el.dataset.otherPoints = String(inside.length);
  }

  /** Tells where the point is, for the handle that moves it. */
  private placePoint(self: uPlot): void {
    const p = this.lastData.point;
    const at = p && {
      x: self.over.offsetLeft + self.valToPos(p.x, 'x'),
      y: self.over.offsetTop + self.valToPos(p.y, 'y'),
    };
    const isIn = at && Number.isFinite(at.x) && Number.isFinite(at.y);
    if (at?.x === this.pointAt?.x && at?.y === this.pointAt?.y) return;
    this.pointAt = isIn ? at : undefined;
    this.on.onPoint?.(this.pointAt);
  }

  /** The value of x at a place on the page, held to the ends of the plot. */
  xAt(clientX: number): number {
    const { left, width } = this.u.over.getBoundingClientRect();
    return this.u.posToVal(Math.min(Math.max(clientX - left, 0), width), 'x');
  }

  /** The wide bands behind the point's curve. */
  private drawStretch(self: uPlot): void {
    const { stretch } = this.lastData;
    if (!stretch?.length) return;
    const { ctx, bbox } = self;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
    ctx.clip();
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 7 * devicePixelRatio;
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.strokeStyle = this.tok.accent;
    for (const piece of stretch) {
      ctx.beginPath();
      for (const p of piece)
        ctx.lineTo(self.valToPos(p.x, 'x', true), self.valToPos(p.y, 'y', true));
      ctx.stroke();
    }
    ctx.restore();
  }

  /** The upright mark through the point at `x`, in canvas pixels, held to the plot. Its place is published
   *  on the chart's element (data-span), in CSS px. */
  private drawSpan(self: uPlot, x: number): void {
    this.el.dataset.span = '';
    const { span } = this.lastData;
    if (!span) return;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const [a, b] = span.map((v) =>
      Math.min(Math.max(self.valToPos(v, 'y', true), bbox.top), bbox.top + bbox.height),
    );
    ctx.beginPath();
    for (const y of [a, b]) {
      ctx.moveTo(x - 5 * dpr, y);
      ctx.lineTo(x + 5 * dpr, y);
    }
    ctx.moveTo(x, a);
    ctx.lineTo(x, b);
    ctx.setLineDash([]);
    ctx.lineWidth = 1.75 * dpr;
    ctx.strokeStyle = this.tok.ink;
    ctx.stroke();
    this.el.dataset.span = JSON.stringify([a / dpr, b / dpr]);
  }

  /**
   * The names of a family of curves of which one stands out (ownLine). The others look alike, so a name
   * must stand at its curve: it touches an end of the curve, else it is not drawn (namesAtEnds). The name that stands out has the colour of
   * its curve, so it can also stand a short leader away. The names are published on the chart's element
   * (data-end-labels), and the two ends of every curve (data-curve-ends), so a test can hold each name
   * to its curve. Says whether the chart is wide enough for names.
   */
  private drawCurveNames(self: uPlot): boolean {
    this.el.dataset.endLabels = '';
    this.el.dataset.curveEnds = '';
    if (!this.labelGutter(self)) return false;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const font = `${END_LABEL_FONT_PX * dpr}px system-ui, sans-serif`;
    const own = this.lastData.ownLine;
    const paths = this.drawnPaths(self);
    ctx.save();
    const curves = this.lastData.lineLabels.flatMap((_, i) => {
      const runs = paths.filter((p) => p.line === i).map((p) => p.ps);
      if (!this.endLabels[i] || !runs.length) return [];
      const last = runs[runs.length - 1];
      ctx.font = i === own ? `600 ${font}` : font;
      return {
        line: i,
        text: this.endText(i),
        width: ctx.measureText(this.endText(i)).width,
        own: i === own,
        left: { x: runs[0][0], y: runs[0][1] },
        right: { x: last[last.length - 2], y: last[last.length - 1] },
      };
    });
    const plot = {
      left: bbox.left,
      right: bbox.left + bbox.width,
      top: bbox.top,
      bottom: bbox.top + bbox.height,
      gap: 13 * dpr,
      dpr,
    };
    const room = { x0: plot.left, x1: ctx.canvas.width, y0: 0, y1: plot.bottom };
    const at = namesAtEnds(curves, { paths, taken: this.reserved, room, dpr });
    const placed = curves.flatMap((c, k) => {
      const a = at[k];
      return a ? [{ c, box: a.box, end: c[a.side], lead: null as number[] | null }] : [];
    });
    // The curve that stands out is named also where its name does not touch it.
    const missing = curves.find((c, k) => c.own && !at[k]);
    if (missing) {
      const taken = [...this.reserved, ...placed.map((p) => p.box)];
      const blocked = (b: LabelBox): boolean =>
        taken.some((o) => boxesMeet(o, b)) || paths.some((p) => pathHitsBox(p, b));
      for (const end of [missing.right, missing.left]) {
        const rows = [-1, 1, -2, 2].map((r) => end.y + r * plot.gap);
        const spot = spotNear(end, missing.width, end.x, rows, 1, plot, blocked, MAX_LEAD * dpr);
        if (!spot) continue;
        placed.push({ c: missing, box: spot.box, end, lead: spot.lead });
        break;
      }
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.setLineDash([]);
    for (const { c, box, lead } of placed) {
      ctx.font = c.own ? `600 ${font}` : font;
      const y = (box.y0 + box.y1) / 2;
      if (lead) {
        ctx.strokeStyle = this.colorAt(c.line);
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.moveTo(lead[0], lead[1]);
        ctx.lineTo(lead[2], Math.min(box.y1, Math.max(box.y0, lead[1]))); // the edge of the name
        ctx.stroke();
      }
      // A halo of the ground colour, legible over the grid beneath.
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = this.tok.bg;
      ctx.strokeText(c.text, box.x0, y);
      ctx.fillStyle = c.own ? this.colorAt(c.line) : this.tok.muted;
      ctx.fillText(c.text, box.x0, y);
    }
    ctx.restore();
    const px = (...v: number[]): number[] => v.map((n) => Math.round(n / dpr));
    this.el.dataset.endLabels = JSON.stringify(
      placed.map(({ c, box, end, lead }) => ({
        name: c.text,
        labelY: px((box.y0 + box.y1) / 2)[0],
        exitY: px(end.y)[0],
        leader: lead !== null,
        box: px(box.x0, box.y0, box.x1, box.y1),
      })),
    );
    this.el.dataset.curveEnds = JSON.stringify(
      curves.map((c) => ({
        name: c.text,
        left: px(c.left.x, c.left.y),
        right: px(c.right.x, c.right.y),
      })),
    );
    return true;
  }

  /**
   * Each labelled line's name where the line leaves the plot: in the right gutter, level with its
   * last drawn value, for a line that reaches the right edge; inside the plot, beside the point on
   * the top or bottom edge where it crosses, for one that leaves or comes into view through it. A
   * short stroke in the line's own colour, width and dash, then the words in ink. Inside the plot a
   * label takes the nearest spot no drawn line crosses; one that finds none goes to the gutter.
   * Gutter labels are set apart by the least total movement; a label moved off its line's exit is
   * joined to it by a thin leader. A clip is named with the label inside the plot, and on the row
   * under the name in the gutter. The placements (in CSS pixels, each with the words drawn, its
   * clip, whether it clears every line, and where its gutter note sits) are published on the
   * chart's element (data-end-labels) so a test can hold each label to its line. Says whether
   * they were drawn.
   */
  private drawEndLabels(self: uPlot): boolean {
    this.el.dataset.endLabels = '';
    this.el.dataset.envelope = '';
    if (!this.labelGutter(self)) return false;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const ys = self.scales.y;
    if (ys.min == null || ys.max == null) return false;
    const right = bbox.left + bbox.width;
    const topY = bbox.top;
    const bottomY = bbox.top + bbox.height;
    const gap = 13 * dpr;
    const font = `${END_LABEL_FONT_PX * dpr}px system-ui, sans-serif`;
    // A line that reaches the right edge is named in the gutter, level with its end; one that leaves
    // through the top or bottom first is named inside the plot, beside the point where it leaves.
    const side: { i: number; exitX: number; exitY: number; y: number; clip?: string }[] = [];
    const edge: {
      i: number;
      exitX: number;
      exitY: number;
      up: boolean;
      clip?: string;
      entry?: boolean;
    }[] = [];
    /** A line's name, with what its clip says where it leaves through an edge. */
    const named = (i: number, clip?: string): string =>
      clip ? `${this.endText(i)}, ${clip}` : this.endText(i);
    for (let i = 0; i < self.series.length - 1; i++) {
      if (!this.endLabels[i]) continue;
      const exit = this.exitOf(self, i);
      if (!exit) continue;
      // A line is named once in the chart: every clip it makes, where it comes into view through
      // an edge and where it leaves, is said with that one name. With strips a line never leaves
      // the plot; its clips are where it crosses into a strip.
      const entry = this.clipNotes && !this.strips ? this.entryOf(self, i) : null;
      const clip = this.strips
        ? this.stripClips(i)
        : joinClips(
            entry && this.clipNotes ? this.clipNotes[entry.clip] : undefined,
            exit.clip && this.clipNotes ? this.clipNotes[exit.clip] : undefined,
          );
      if (exit.x >= right - 1) side.push({ i, exitX: exit.x, exitY: exit.y, y: exit.y, clip });
      else edge.push({ i, exitX: exit.x, exitY: exit.y, up: exit.y <= topY + 1, clip });
      // Where the line comes into view through the top or bottom, it may be named there instead
      // (entryFate), with the same words.
      if (entry && entry.x > bbox.left + 1)
        edge.push({
          i,
          exitX: entry.x,
          exitY: entry.y,
          up: entry.clip === 'above',
          clip,
          entry: true,
        });
    }
    if (!side.length && !edge.length) return false;
    ctx.save();
    ctx.font = font;
    ctx.textBaseline = 'middle';
    const smallFont = `${(END_LABEL_FONT_PX - 1.5) * dpr}px system-ui, sans-serif`;
    const widthIn = (text: string, f: string): number => {
      ctx.save();
      ctx.font = f;
      const w = ctx.measureText(text).width;
      ctx.restore();
      return w;
    };

    // Everything is placed before anything is drawn, so a fall back to the legend leaves no mark.
    // Inside the plot each label takes the nearest spot to its anchor, along its edge's first row or
    // a row inward, that no drawn line crosses and no label already placed overlaps; it is joined to
    // its anchor by a leader where it moved.
    const left = bbox.left;
    const paths = this.drawnPaths(self);
    const boxes: LabelBox[] = [...this.reserved];
    const onLine = (b: LabelBox): boolean => paths.some((p) => pathHitsBox(p, b));
    const blocked = (b: LabelBox): boolean =>
      boxes.some((o) => o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1) || onLine(b);
    const plot = { left, right, top: topY, bottom: bottomY, gap, dpr };
    /** The nearest clear spot for a label w wide and `lines` rows tall, anchored at ax on an edge
     *  (nearestClearSpot); a spot taken is kept clear of the labels after it. */
    const spot = (
      exit: { x: number; y: number },
      w: number,
      up: boolean,
      lines = 1,
    ): Spot | null => {
      const at = nearestClearSpot(exit, w, up, lines, plot, blocked, MAX_LEAD * dpr);
      if (at) boxes.push(at.box);
      return at;
    };

    // Edge labels: on one row, else the clip under the name on a second; one that finds no clear
    // spot goes to the gutter. In the gutter a clip is said on the row under its line's name.
    const inside: { e: (typeof edge)[number]; at: Spot; two: boolean }[] = [];
    type Row = {
      i: number;
      exitX: number;
      exitY: number;
      y: number;
      clip?: string;
      note?: boolean;
      /** A segment of the envelope named in the gutter: its words. */
      seg?: string;
    };
    const gutter: Row[] = [];
    const toGutter = (r: Omit<Row, 'y' | 'note'>): void => {
      // A tiny step per row keeps each name and its note together, in order, through the sort.
      const y = r.exitY + gutter.length * 0.02;
      gutter.push({ ...r, y });
      if (r.clip) gutter.push({ ...r, y: y + 0.01, note: true });
    };
    for (const r of side) toGutter(r);
    /** The nearest clear spot inside the plot for an edge label: one row for its name, or, where
     *  it clips, two, since a clip is said in one form everywhere, on its own row under the name. */
    const place = (e: (typeof edge)[number]): { at: Spot; two: boolean } | null => {
      const exit = { x: e.exitX, y: e.exitY };
      if (!e.clip) {
        const one = spot(exit, 20 * dpr + ctx.measureText(this.endText(e.i)).width, e.up);
        return one ? { at: one, two: false } : null;
      }
      const w2 =
        20 * dpr + Math.max(ctx.measureText(this.endText(e.i)).width, widthIn(e.clip, smallFont));
      const two = spot(exit, w2, e.up, 2);
      return two ? { at: two, two: true } : null;
    };
    // Each line is named once in the chart, inside the plot or in the gutter, and takes at most
    // one margin lane. Its exit is placed first; its entry only as entryFate says.
    const fate = new Map<number, ExitFate>(side.map((r) => [r.i, 'side']));
    const exits = edge.filter((e) => !e.entry).sort((a, b) => a.exitX - b.exitX);
    for (const e of exits) {
      const p = place(e);
      if (p) inside.push({ e, ...p });
      else toGutter(e);
      fate.set(e.i, p ? 'inside' : 'gutter');
    }
    for (const e of edge.filter((e) => e.entry).sort((a, b) => a.exitX - b.exitX)) {
      const exit = fate.get(e.i);
      if (exit === 'inside' || exit === 'side') continue;
      const p = place(e);
      const f = entryFate(exit, !!p);
      if (f === 'drop' || !p) continue;
      inside.push({ e, ...p });
      // The entry has room inside where the exit had none: the line is named there alone.
      if (f === 'replace') {
        const keep = gutter.filter((r) => r.i !== e.i || r.exitX >= right - 1 || r.seg);
        gutter.length = 0;
        gutter.push(...keep);
      }
    }
    // The envelope's segments, after every line's own name: each named by its tick (or the line's
    // start) inside the plot, with a short leader, where a spot is clear, else in the gutter with
    // the x it starts at. The last runs to the line's end and is named there.
    const segs: { name: string; at: number; where: 'inside' | 'gutter'; box?: number[] }[] = [];
    const segInside: { name: string; at: Spot & { lead: number[] | null } }[] = [];
    for (const sg of this.segmentsOf(self)) {
      if (sg.last) continue;
      const w = ctx.measureText(sg.name).width + 4 * dpr;
      const rows = [-0.9, 0.9, -1.9, 1.9].map((r) => sg.y + r * gap);
      const at = spotNear(sg, w, sg.x + 4 * dpr, rows, 1, plot, blocked, MAX_LEAD * dpr);
      if (at) {
        boxes.push(at.box);
        segInside.push({ name: sg.name, at });
        segs.push({
          name: sg.name,
          at: sg.at,
          where: 'inside',
          box: [at.box.x0, at.box.y0, at.box.x1, at.box.y1].map((v) => Math.round(v / dpr)),
        });
      } else {
        const xText = this.xText(sg.at);
        const y = sg.y + gutter.length * 0.02;
        const row = { i: this.envelope!.line, exitX: sg.x, exitY: sg.y };
        gutter.push({ ...row, y, seg: sg.name });
        gutter.push({ ...row, y: y + 0.01, seg: `from ${xText}`, note: true });
        segs.push({ name: sg.name, at: sg.at, where: 'gutter' });
      }
    }
    // Labels that cannot be set apart inside the plot's height are left to the legend.
    if (gutter.length * gap > bbox.height) {
      ctx.restore();
      return false;
    }

    /** A leader in the line's colour through the points given (x, y pairs). */
    const leaderTo = (i: number, ...pts: number[]): void => {
      ctx.strokeStyle = this.colorAt(i);
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1]);
      for (let k = 2; k + 1 < pts.length; k += 2) ctx.lineTo(pts[k], pts[k + 1]);
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const swatch = (i: number, x: number, y: number): void => {
      const dash = this.dashAt(i);
      ctx.strokeStyle = this.colorAt(i);
      ctx.lineWidth = (this.widths[i] ?? 1.5) * dpr;
      ctx.setLineDash(dash ? dash.map((d) => d * dpr) : []);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 12 * dpr, y);
      ctx.stroke();
    };
    /** Words on a halo of the ground colour, legible over the grid beneath; muted in the smaller
     *  type for a clip. */
    const words = (text: string, x: number, y: number, small = false, color?: string): void => {
      ctx.save();
      if (small) ctx.font = smallFont;
      ctx.textAlign = 'left';
      ctx.lineWidth = 3 * dpr;
      ctx.setLineDash([]);
      ctx.strokeStyle = this.tok.bg;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color ?? (small ? this.tok.muted : this.tok.ink);
      ctx.fillText(text, x, y);
      ctx.restore();
    };
    const placed: {
      name: string;
      clip?: string;
      labelY: number;
      exitY: number;
      leader: boolean;
      clear?: boolean;
      noteY?: number;
      route?: number[];
      box?: number[];
      ticked?: boolean;
      noteColor?: string;
    }[] = [];

    // The gutter: set apart by the least movement, each joined to its exit by a leader where it
    // moved; one sent from an edge, by its route.
    placeApart(gutter, gap, topY + gap / 2, bottomY - gap / 2);
    const x0 = right + 6 * dpr;
    const maxText = (END_LABEL_MAX_GUTTER - 26) * dpr;
    ctx.textAlign = 'left';
    // A leader never runs along a value inside the plot, where it would read as a line. One from
    // an edge exit to the gutter runs in the margin outside the plotted values, above the top edge
    // or below the bottom one (edgeLanes); where the margin has no lane left, the line ends in a
    // short tick where it leaves, and its gutter name says the clip in the line's own colour.
    const fromEdges = gutter.filter((r) => !r.note && !r.seg && r.exitX < right - 1);
    // Leaders run above the plot with 8 px of clear ground over the top edge, where a clipped
    // line runs, and 3 px between lanes. uPlot's own top padding holds three; for a fourth (at
    // most MARGIN_LANES), the padding grows on the next layout, and only grows while this chart
    // lives, so a layout cannot undo the room it made. Past that, and below the plot, where the x
    // axis's ticks leave no such ground, a line ends in a tick where it leaves: the lowest
    // priority first.
    const grown = marginPadding(
      fromEdges.filter((r) => r.exitY <= topY + 1).length,
      this.marginTop,
      TOP_PAD,
      MARGIN_LANES,
    );
    if (grown !== this.marginTop) {
      this.marginTop = grown;
      const u = this.u;
      queueMicrotask(() => {
        if (!this.destroyed && this.u === u) u.setSize({ width: u.width, height: u.height });
      });
    }
    const lanes = edgeLanes(
      fromEdges.map((r) => ({
        x: r.exitX,
        up: r.exitY <= topY + 1,
        priority: this.priority[r.i] ?? 0,
      })),
      { above: Math.min(topY - 2 * dpr, (8 + 3 * (MARGIN_LANES - 1)) * dpr), below: 0 },
      3 * dpr,
      8 * dpr,
    );
    const routes = new Map<Row, number[] | null>(
      fromEdges.map((r, k) => {
        const off = lanes[k];
        if (off == null) return [r, null];
        const ly = r.exitY <= topY + 1 ? topY - off : bottomY + off;
        return [r, [r.exitX, r.exitY, r.exitX, ly, right, ly]];
      }),
    );
    /** A note's words cut to the gutter, measured in the smaller type it is drawn in. */
    const fitSmall = (text: string): string => {
      ctx.save();
      ctx.font = smallFont;
      const t = fitText(ctx, text, maxText);
      ctx.restore();
      return t;
    };
    let ticked = false;
    for (const row of gutter) {
      const { i, exitX, exitY, y, clip, note } = row;
      if (row.seg && note) {
        words(fitSmall(row.seg), x0 + 16 * dpr, y, true);
        continue;
      }
      if (row.seg) {
        // A segment named in the gutter: the envelope's tick, then its name; where it starts is on
        // the row under it.
        ctx.strokeStyle = this.colorAt(i);
        ctx.lineWidth = 1.5 * dpr;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x0 + 6 * dpr, y - 5 * dpr);
        ctx.lineTo(x0 + 6 * dpr, y + 5 * dpr);
        ctx.stroke();
        words(fitText(ctx, row.seg, maxText), x0 + 16 * dpr, y);
        continue;
      }
      if (note) {
        words(fitSmall(clip ?? ''), x0 + 16 * dpr, y, true, ticked ? this.colorAt(i) : undefined);
        const named = placed[placed.length - 1];
        if (named) named.noteY = y / dpr;
        continue;
      }
      const fromEdge = exitX < right - 1;
      const lane = fromEdge ? routes.get(row) : undefined;
      ticked = lane === null;
      if (ticked) {
        // The line's end, said by a short tick out through the edge it leaves by.
        const out = exitY <= topY + 1 ? -1 : 1;
        ctx.strokeStyle = this.colorAt(i);
        ctx.lineWidth = (this.widths[i] ?? 1.5) * dpr;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(exitX, exitY);
        ctx.lineTo(exitX, exitY + out * 5 * dpr);
        ctx.stroke();
      }
      const leader = !ticked && (fromEdge || Math.abs(y - exitY) > 2 * dpr);
      const route = lane ? [...lane, x0 - 2 * dpr, y] : [right, exitY, x0 - 2 * dpr, y];
      if (leader) leaderTo(i, ...route);
      swatch(i, x0, y);
      ctx.fillStyle = this.tok.ink;
      ctx.fillText(fitText(ctx, this.endText(i), maxText), x0 + 16 * dpr, y);
      placed.push({
        name: this.endText(i),
        clip,
        labelY: y / dpr,
        exitY: exitY / dpr,
        leader,
        ...(leader ? { route: route.map((v) => Math.round(v / dpr)) } : {}),
        ...(ticked ? { ticked: true, noteColor: this.colorAt(i) } : {}),
      });
    }
    for (const { e, at, two } of inside) {
      const { from, y, box } = at;
      // A label set left of its exit is joined at its right end, clear of its own words.
      const route = insideLeader({ x: e.exitX, y: e.exitY }, from, box.x1, y, dpr);
      const leader = route !== null;
      if (route) leaderTo(e.i, ...route);
      swatch(e.i, from, y);
      words(two ? this.endText(e.i) : named(e.i, e.clip), from + 16 * dpr, y);
      if (two && e.clip) words(e.clip, from + 16 * dpr, y + gap, true);
      placed.push({
        name: named(e.i, e.clip),
        clip: e.clip,
        labelY: y / dpr,
        exitY: e.exitY / dpr,
        leader,
        clear: !onLine(box),
        box: [box.x0, box.y0, box.x1, box.y1].map((v) => Math.round(v / dpr)),
        ...(leader ? { route: route.map((v) => Math.round(v / dpr)) } : {}),
      });
    }
    for (const { name, at } of segInside) {
      if (at.lead) leaderTo(this.envelope!.line, ...at.lead);
      words(name, at.from + 2 * dpr, at.y);
    }
    ctx.restore();
    if (this.envelope) this.el.dataset.envelope = JSON.stringify(segs);
    this.el.dataset.endLabels = JSON.stringify(
      placed.map((p) => ({
        ...p,
        labelY: Math.round(p.labelY),
        exitY: Math.round(p.exitY),
        ...(p.noteY != null ? { noteY: Math.round(p.noteY) } : {}),
      })),
    );
    return true;
  }

  /**
   * A short tick in a line's own colour, out through the top or bottom edge, wherever a line the
   * end labels would name leaves or comes into view there: what marks a clip on the chart where
   * the names fall back to the key. The count is published on the chart's element.
   */
  private drawClipTicks(self: uPlot): void {
    this.el.dataset.clipTicks = '0';
    if (!this.clipNotes) return;
    const { ctx, bbox } = self;
    const dpr = devicePixelRatio;
    const right = bbox.left + bbox.width;
    let n = 0;
    ctx.save();
    ctx.setLineDash([]);
    for (let i = 0; i < self.series.length - 1; i++) {
      if (!this.endLabels[i] || self.series[i + 1].show === false) continue;
      // With strips, a clip is where the line crosses a cut, ticked out into its strip.
      const ats = this.strips
        ? this.cutCrossings(self, i)
        : [this.exitOf(self, i), this.entryOf(self, i)];
      for (const at of ats) {
        if (!at?.clip || at.x >= right - 1 || at.x <= bbox.left + 1) continue;
        const out = at.clip === 'above' ? -1 : 1;
        ctx.strokeStyle = this.colorAt(i);
        ctx.lineWidth = (this.widths[i] ?? 1.5) * dpr;
        ctx.beginPath();
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(at.x, at.y + out * 5 * dpr);
        ctx.stroke();
        n++;
      }
    }
    ctx.restore();
    this.el.dataset.clipTicks = String(n);
  }

  /** Where line `i` crosses a cut into or out of a strip, in canvas pixels, with the strip's side. */
  private cutCrossings(
    self: uPlot,
    i: number,
  ): { x: number; y: number; clip: 'above' | 'below' }[] {
    if (!this.yRange) return [];
    const [lo, hi] = this.yRange;
    const raw = this.lastData.lines[i] ?? [];
    const col = self.data[i + 1];
    const xs = self.data[0];
    const out: { x: number; y: number; clip: 'above' | 'below' }[] = [];
    for (let k = 1; k < raw.length; k++) {
      const a = raw[k - 1];
      const b = raw[k];
      if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) continue;
      for (const [edge, clip] of [
        [hi, 'above'],
        [lo, 'below'],
      ] as const) {
        if (!((a - edge) * (b - edge) < 0)) continue;
        const ya = self.valToPos(col[k - 1] as number, 'y', true);
        const yb = self.valToPos(col[k] as number, 'y', true);
        const ye = self.valToPos(edge, 'y', true);
        const xa = self.valToPos(xs[k - 1] as number, 'x', true);
        const xb = self.valToPos(xs[k] as number, 'x', true);
        const t = yb === ya ? 0 : (ye - ya) / (yb - ya);
        out.push({ x: xa + t * (xb - xa), y: ye, clip });
      }
    }
    return out;
  }

  /** What a line's clips say with strips: the strips it runs into, in the order it first does. */
  private stripClips(i: number): string | undefined {
    if (!this.clipNotes || !this.yRange) return undefined;
    const [lo, hi] = this.yRange;
    const raw = this.lastData.lines[i] ?? [];
    const said = [
      { at: raw.findIndex((v) => v != null && v > hi), text: this.clipNotes.above },
      { at: raw.findIndex((v) => v != null && v < lo), text: this.clipNotes.below },
    ].filter((c) => c.at >= 0);
    if (!said.length) return undefined;
    return said
      .sort((a, b) => a.at - b.at)
      .map((c) => c.text)
      .join(', ');
  }

  /**
   * Where a line leaves the plot, in canvas pixels: its last drawn point where that is inside the
   * plot's height, else the point on the top or bottom edge where it last crossed out of it. None
   * for a line with no drawn value.
   */
  private exitOf(
    self: uPlot,
    i: number,
  ): { x: number; y: number; clip?: 'above' | 'below' } | null {
    const xs = self.data[0];
    const col = self.data[i + 1];
    const ys = self.scales.y;
    const lo = ys.min as number;
    const hi = ys.max as number;
    let k = col.length - 1;
    while (k >= 0 && (col[k] == null || !Number.isFinite(col[k] as number))) k--;
    if (k < 0) return null;
    const last = col[k] as number;
    const at = (x: number, v: number) => ({
      x: self.valToPos(x, 'x', true),
      y: self.valToPos(Math.min(hi, Math.max(lo, v)), 'y', true),
    });
    if (last >= lo && last <= hi) return at(xs[k] as number, last);
    // Past an edge at its end: walk back to the last point inside, and cross the edge between. The
    // clip is named for the edge the line leaves by.
    let j = k;
    while (j >= 0 && col[j] != null && ((col[j] as number) > hi || (col[j] as number) < lo)) j--;
    if (j < 0 || col[j] == null)
      return { ...at(xs[k] as number, last), clip: last > hi ? 'above' : 'below' };
    return crossing(self, j, j + 1, i, (col[j + 1] as number) > hi ? 'above' : 'below');
  }

  /**
   * Where a line first comes into the plot through its top or bottom edge, in canvas pixels, with
   * the edge it crosses; none for a line whose first drawn value is inside the plot, or that never
   * comes into it.
   */
  private entryOf(
    self: uPlot,
    i: number,
  ): { x: number; y: number; clip: 'above' | 'below' } | null {
    const col = self.data[i + 1];
    const lo = self.scales.y.min as number;
    const hi = self.scales.y.max as number;
    let k = 0;
    while (k < col.length && (col[k] == null || !Number.isFinite(col[k] as number))) k++;
    if (k >= col.length) return null;
    const first = col[k] as number;
    if (first >= lo && first <= hi) return null;
    let j = k;
    while (j < col.length && col[j] != null && ((col[j] as number) > hi || (col[j] as number) < lo))
      j++;
    if (j >= col.length || col[j] == null) return null;
    return crossing(self, j - 1, j, i, (col[j - 1] as number) > hi ? 'above' : 'below');
  }

  /** Every line drawn in the plot, in canvas pixels: each shown series as one polyline per
   *  unbroken run of values, with the index of its line, and the zero line. */
  private drawnPaths(self: uPlot): (DrawnPath & { line?: number })[] {
    const xs = self.data[0];
    const out: (DrawnPath & { line?: number })[] = [];
    for (let s = 1; s < self.series.length; s++) {
      if (self.series[s].show === false) continue;
      const col = self.data[s];
      let run: number[] = [];
      const add = (): void => {
        if (run.length >= 4) out.push({ ...drawnPath(run), line: s - 1 });
        run = [];
      };
      for (let k = 0; k < col.length; k++) {
        const v = col[k];
        if (v == null || !Number.isFinite(v)) {
          add();
          continue;
        }
        run.push(self.valToPos(xs[k] as number, 'x', true), self.valToPos(v, 'y', true));
      }
      add();
    }
    const { left, width } = self.bbox;
    const ys = self.scales.y;
    if (!this.yLog && ys.min != null && ys.max != null && ys.min < 0 && ys.max > 0) {
      const y = self.valToPos(0, 'y', true);
      out.push(drawnPath([left, y, left + width, y]));
    }
    return out;
  }

  private emitCursor(self: uPlot): void {
    if (!this.on.onCursor) return;
    const idx = self.cursor.idx;
    if (idx == null) {
      this.on.onCursor(null);
      return;
    }
    const x = self.data[0][idx] as number;
    const perLine = self.series.slice(1).map((s, i) => {
      const di = self.cursor.idxs?.[i + 1] ?? idx;
      // The value itself, not where a strip draws it.
      const raw = this.lastData.lines[i]?.[di];
      return {
        label: String(s.label ?? ''),
        value: raw == null ? null : (raw as number),
        color: this.colorAt(i),
      };
    });
    const fs = this.focusedSeries;
    this.on.onCursor({ x, focusedLine: fs != null && fs > 0 ? fs - 1 : null, perLine });
  }
}

/**
 * Set labels apart with the least total movement: each wants to sit at its own `y`; labels that
 * would come closer than `gap` are gathered into a run spaced `gap` apart and centred on the mean
 * of what they want, and runs that then touch merge, all held between `top` and `bottom`.
 */
export function placeApart(items: { y: number }[], gap: number, top: number, bottom: number): void {
  const order = [...items].sort((a, b) => a.y - b.y);
  const want = order.map((it) => it.y);
  type Run = { from: number; to: number; start: number };
  const runs: Run[] = [];
  const settle = (r: Run): void => {
    const n = r.to - r.from + 1;
    let mean = 0;
    for (let k = r.from; k <= r.to; k++) mean += want[k] - (k - r.from) * gap;
    r.start = Math.min(bottom - (n - 1) * gap, Math.max(top, mean / n));
  };
  for (let k = 0; k < order.length; k++) {
    const r: Run = { from: k, to: k, start: want[k] };
    settle(r);
    runs.push(r);
    // Merge back while this run overlaps the one before it.
    while (runs.length > 1) {
      const prev = runs[runs.length - 2];
      const cur = runs[runs.length - 1];
      if (prev.start + (prev.to - prev.from + 1) * gap <= cur.start) break;
      prev.to = cur.to;
      runs.pop();
      settle(prev);
    }
  }
  for (const r of runs)
    for (let k = r.from; k <= r.to; k++) order[k].y = r.start + (k - r.from) * gap;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** The widest of some strings in a font, in CSS px. */
function maxTextWidth(texts: readonly (string | null)[], font: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return 40;
  measureCtx.font = font;
  let w = 0;
  for (const t of texts) if (t) w = Math.max(w, measureCtx.measureText(t).width);
  return w;
}

/** The text cut with an ellipsis to fit a width in the context's current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let n = text.length;
  while (n > 1 && ctx.measureText(text.slice(0, n) + '…').width > max) n--;
  return text.slice(0, n) + '…';
}

function aligned(data: ChartData): AlignedData {
  return [data.x, ...data.lines] as AlignedData;
}

/** A series is log-safe when it has at least one sample and every non-gap sample is finite and
 *  strictly positive. null/NaN are gaps (ignored); ±Infinity or a value ≤ 0 disqualifies it. */
function logSafe(vals: ArrayLike<number | null>): boolean {
  let pos = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v == null || Number.isNaN(v)) continue;
    if (!Number.isFinite(v) || v <= 0) return false;
    pos = true;
  }
  return pos;
}

/** Effective log flags: a requested log axis is honoured only if its data is log-safe (strictly
 *  positive), so uPlot never gets a non-positive log range. Tiny positive magnitudes are handled
 *  by logSplits below, not by falling back to linear. */
function effLog(data: ChartData): { x: boolean; y: boolean } {
  return {
    x: !!data.xLog && logSafe(data.x),
    y: !!data.yLog && data.lines.every(logSafe),
  };
}

/**
 * Tick splits for a log axis, for labels `labelPx` high: every decade where each can carry its
 * label, and otherwise every second, third… decade, so every gridline drawn carries a label. A
 * span under one decade takes 1×, 2× and 5×. Replaces uPlot's built-in generator, which
 * infinite-loops on very small magnitudes; the count is hard-capped so no range can explode.
 */
function logSplits(labelPx: number) {
  return (u: uPlot, axisIdx: number, scaleMin: number, scaleMax: number): number[] => {
    if (!(scaleMin > 0) || !(scaleMax > 0)) return [scaleMin];
    const lo = scaleMin * (1 - 1e-9);
    const hi = scaleMax * (1 + 1e-9);
    const e0 = Math.floor(Math.log10(scaleMin));
    const e1 = Math.ceil(Math.log10(scaleMax));
    const decades = Math.log10(scaleMax / scaleMin);
    const out: number[] = [];
    if (decades < 1) {
      for (let e = e0; e <= e1; e++) for (const m of [1, 2, 5]) out.push(m * 10 ** e);
    } else {
      // The room along the axis (CSS px) and what one label needs there: its height on the y axis,
      // about three characters' width on the x axis.
      const room = (axisIdx === 0 ? u.bbox.width : u.bbox.height) / devicePixelRatio;
      const need = axisIdx === 0 ? labelPx * 3 : labelPx + 6;
      const step = room > 0 ? Math.max(1, Math.ceil(need / (room / decades))) : 1;
      for (let e = e0; e <= e1 && out.length < 200; e++)
        if (((e % step) + step) % step === 0) out.push(10 ** e);
    }
    // Keep only the splits inside the range: uPlot draws a grid line for every split it is given,
    // so one below the minimum would rule a line through the tick labels under the plot.
    const inside = out.filter((v) => v >= lo && v <= hi);
    return inside.length ? inside : [scaleMin, scaleMax];
  };
}

/** Per-line dash arrays equal? (null === solid; compared structurally.) */
function sameDashes(a: (number[] | null)[], b: (number[] | null)[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x == null || y == null) {
      if (x !== y) return false;
    } else if (x.length !== y.length || x.some((v, k) => v !== y[k])) {
      return false;
    }
  }
  return true;
}

/** Fills a rectangle with a field of dots, in canvas pixels. The field is anchored to the canvas, so it
 *  stays in place when the rectangle moves. */
function drawDots(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: string,
  step: number,
  dot: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = ink;
  const x0 = Math.floor(x / step) * step;
  const y0 = Math.floor(y / step) * step;
  for (let py = y0 + step / 2; py < y + h; py += step)
    for (let px = x0 + step / 2; px < x + w; px += step)
      ctx.fillRect(px - dot / 2, py - dot / 2, dot, dot);
  ctx.restore();
}

/**
 * Where a line crosses the top or bottom edge between two of its points, in canvas pixels, with
 * the edge it crosses: interpolated where it is drawn, between the two points' positions.
 */
function crossing(
  self: uPlot,
  j0: number,
  j1: number,
  i: number,
  clip: 'above' | 'below',
): { x: number; y: number; clip: 'above' | 'below' } {
  const col = self.data[i + 1];
  const xs = self.data[0];
  const edge = (clip === 'above' ? self.scales.y.max : self.scales.y.min) as number;
  const ya = self.valToPos(col[j0] as number, 'y', true);
  const yb = self.valToPos(col[j1] as number, 'y', true);
  const ye = self.valToPos(edge, 'y', true);
  const xa = self.valToPos(xs[j0] as number, 'x', true);
  const xb = self.valToPos(xs[j1] as number, 'x', true);
  const t = yb === ya ? 0 : (ye - ya) / (yb - ya);
  return { x: xa + t * (xb - xa), y: ye, clip };
}
