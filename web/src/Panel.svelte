<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import {
    conditionOf,
    overlayCurvesXY,
    mirrorPinned,
    pinnedPoint,
    familyUnionCount,
    invertX,
    lookup,
    subsample,
    formatQuantity,
    quantityLabel,
    parseSI,
    asciiMinus,
    noiseSource,
    expressionReadsNoted,
    readerNotes,
    readsGamma,
    linearScaleText,
    tableFallbacks,
    conditionPartText,
    deriveColumn,
    metaScalars,
    namespaceUnit,
    type AnyTable,
    type DeviceTable,
    type OverlayCurvesXY,
    type OverlayLine,
  } from '@gmid/mostab-core';
  import { isApproximate, markedNoiseLabel } from './approx';
  import type { Bench } from './families';
  import type { Imported } from './netlistimport.svelte';
  import {
    SERIES,
    SLOT_DASH,
    SLOT_MARKER,
    type ChartData,
    type CursorInfo,
    type Marker,
  } from './chart';
  import ReaderMark from './ReaderMark.svelte';
  import ChartBox, { type PointMove } from './ChartBox.svelte';
  import { stretchOf } from './curvestretch';
  import { copyText, download } from './export';
  import { viridis, viridisGradient, viridisSpan, LARGE_FAMILY } from './colormap';
  import { PICK_MAX, familyFraction, isLogFamily, middleValue, openingFamily } from './familyscale';
  import { axisUnit, isPlainQuantity, qLabel, qPlain, quantityUnit, titleUnit } from './labels';
  import { fieldMark, valueText, markInvalid } from './eng';
  import { QUANTITY_HELP, CONTROL_HELP } from './help';
  import { disabledWhy } from './disabled';
  import Help from './Help.svelte';
  import SheetPanel from './SheetPanel.svelte';
  import QuantityPicker from './QuantityPicker.svelte';
  import ExpressionField from './ExpressionField.svelte';
  import { expressionCheck } from './typingwords';
  import { viewerNames } from './viewernames';
  import {
    clampLegendCount,
    defaultScale,
    deviceKey,
    GM_ID,
    deviceNameOf,
    LENGTH_AXIS,
    MAX_SLOTS,
    UNRESTORED_SHEET,
    tableUid,
    type Panel,
    type LegendConfig,
    type Scale,
  } from './dashboard';
  import type { SheetViewer } from './sheetviewer.svelte';
  import type { Sizing } from './sizing.svelte';
  import { UNREAD, unread } from './tablevalues.svelte';

  let menu = $state<HTMLDetailsElement>();
  interface OverlayChoice {
    key: string;
    label: string;
    /** The condition's key, as the header's chips carry it. */
    condition?: string;
    /** Why this entry cannot be changed, when it cannot. */
    fixed?: string;
    on: boolean;
    toggle: () => void;
  }
  interface OverlayGroup {
    key: string;
    label: string;
    all?: Omit<OverlayChoice, 'key' | 'label'>;
    items: OverlayChoice[];
  }

  let {
    device,
    overlays = [],
    valuesFor,
    bench,
    sweep,
    bias,
    sizing,
    move,
    takeLength,
    reach,
    alongLengths,
    lengths = [],
    cfg,
    families,
    options,
    styleVersion,
    onChange,
    onRemove,
    open,
    imported,
    viewer,
    overlayMenu = [],
  }: {
    device: AnyTable;
    overlays?: AnyTable[];
    /** A table with its values, or undefined while they are read. A sheet panel reads none. */
    valuesFor: (t: AnyTable) => DeviceTable | undefined;
    bench: Bench;
    sweep: string;
    /** Where the axes that this chart does not draw are held. */
    bias: Record<string, number>;
    /** The transistor of the Viewer: a chart draws its length and its point. */
    sizing?: Sizing;
    /** What moves its point, and what gives it the length of another curve. */
    move?: PointMove;
    takeLength?: (l: number) => void;
    /** Its feasible gm/ID, and what an expression can be over its feasible lengths. */
    reach?: readonly [number, number];
    alongLengths?: (expr: string) => readonly [number, number] | undefined;
    /** The other lengths that a chart draws beside the one of the transistor. */
    lengths?: readonly number[];
    cfg: Panel;
    families: string[];
    options: { value: string; label: string; formula?: string }[];
    styleVersion: number;
    onChange: (patch: Partial<Panel>) => void;
    onRemove: () => void;
    /** A sheet panel's open sheets, passed to its header's picker. */
    open?: ComponentProps<typeof SheetPanel>['open'];
    /** What came with a sheet from a netlist. */
    imported?: Imported;
    /** What shows a transistor of a sheet on the curves of its table. */
    viewer?: SheetViewer;
    /** The other loaded tables a chart can draw against this one, grouped by device. */
    overlayMenu?: readonly OverlayGroup[];
  } = $props();

  // Axis picker: a dropdown of the quantities this device computes, with a custom-expression
  // escape hatch. A panel is in custom mode when the user chose "ƒx custom…" OR the stored
  // expression isn't a known option (e.g. a typed expression restored from a saved layout) —
  // so a custom expression is shown in its text field and never silently dropped.
  const optionValues = $derived(new Set(options.map((o) => o.value)));
  let yCustom = $state(false);
  let xCustom = $state(false);
  const setCustom = (which: 'x' | 'y', v: boolean) => {
    if (which === 'y') yCustom = v;
    else xCustom = v;
  };
  const primary = $derived(valuesFor(device));
  /** The names that a typed expression can read on this device. */
  const typedNames = $derived(viewerNames(device, sweep));
  /** Why the engine can't calculate an expression on this device, or undefined. */
  const cannotDraw = (expr: string): string | undefined => {
    try {
      if (primary) deriveColumn(primary.grid, expr, metaScalars(primary.meta));
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  };
  const checkExpr = $derived(expressionCheck(typedNames, namespaceUnit, cannotDraw));
  const setExpr = (which: 'x' | 'y', v: string) =>
    onChange(which === 'y' ? { yExpr: v } : { xExpr: v });
  // The axis whose list just gave way to a field, because the user picked "ƒx custom…". That field
  // takes the focus. The field of a restored layout must not take it at load.
  let focusCustom: 'x' | 'y' | null = $state(null);
  function onPickAxis(which: 'x' | 'y', v: string): void {
    focusCustom = v === '__custom__' ? which : null;
    if (v === '__custom__') {
      setCustom(which, true); // reveal the text field, keep the current expression to edit
      return;
    }
    setCustom(which, false);
    setExpr(which, v);
  }
  // Return to the dropdown: leave custom mode, snapping a non-option expression back to a
  // known quantity so the select has something to show (the typed expression is abandoned).
  function backToList(which: 'x' | 'y'): void {
    focusCustom = null;
    setCustom(which, false);
    const cur = which === 'y' ? cfg.yExpr : cfg.xExpr;
    if (!optionValues.has(cur)) setExpr(which, options[0]?.value ?? 'id');
  }

  // Axis scale: the panel's pinned choice, else the quantity's default (log for decade-spanning
  // FOMs). Toggling flips it; the chart reads these through display.data and rebuilds.
  const scaleOf = (which: 'x' | 'y'): Scale =>
    which === 'x'
      ? (cfg.xScale ?? defaultScale(cfg.xExpr))
      : (cfg.yScale ?? defaultScale(cfg.yExpr));
  const xLog = $derived(scaleOf('x') === 'log');
  const yLog = $derived(scaleOf('y') === 'log');
  const toggleScale = (which: 'x' | 'y'): void => {
    const next: Scale = scaleOf(which) === 'log' ? 'lin' : 'log';
    onChange(which === 'x' ? { xScale: next } : { yScale: next });
  };
  // The scale the chart ACTUALLY drew, reported by ChartAdapter: a requested log axis is silently
  // downgraded to linear on non-positive data, so the axis tag must follow this, not the request —
  // otherwise a linear chart could wear a "log" label.
  let effScale = $state({ x: false, y: false });
  // A log axis asked for and drawn linear says so in the note line, with how many values forced
  // it, rather than only on the axis title's hover.
  const scaleNote = $derived.by((): string => {
    const ov = built.ov;
    if (!ov) return '';
    const nonPositive = (vs: ArrayLike<number>[]): number =>
      vs.reduce((n, v) => n + Array.from(v).filter((x) => Number.isFinite(x) && x <= 0).length, 0);
    return [
      xLog && !effScale.x ? linearScaleText('X', nonPositive([ov.x])) : '',
      yLog && !effScale.y ? linearScaleText('Y', nonPositive(ov.lines)) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });

  // Primary first, then overlays — `meta.tableIndex` indexes this list. A chart is drawn once the values
  // of the primary are read, and an overlay joins it when its own are.
  const tablesAll = $derived(
    primary ? [primary, ...overlays.flatMap((t) => valuesFor(t) ?? [])] : [],
  );
  // A chart of the γ-model noise (svth_m, vnth_m, gamma, or any expression reading them) plots each
  // table's own noise or the γ estimate, by the table (noiseSource), and the figures a missing
  // column made fall back: said on the chart, per table drawn, in the words of the noise line.
  const noiseNote = $derived.by((): string => {
    if (cfg.render === 'sheet' || !primary || !(readsGamma(cfg.yExpr) || readsGamma(cfg.xExpr)))
      return '';
    const per = tablesAll.map((t) => ({
      device: deviceKey(t, tablesAll),
      label: markedNoiseLabel(noiseSource(t.grid), tableFallbacks(t)),
    }));
    return per.every((p) => p.label === per[0].label)
      ? `noise: ${per[0].label}`
      : `noise: ${per.map((p) => `${p.device}: ${p.label}`).join('; ')}`;
  });
  // What each table drawn owes to a chart that reads a gate capacitance or the flicker slope, itself
  // or through a quantity such as fT.
  const tableNotes = $derived(
    cfg.render === 'sheet'
      ? []
      : tablesAll.flatMap((t) =>
          readerNotes(t)
            .filter((n) => [cfg.yExpr, cfg.xExpr].some((src) => expressionReadsNoted(n.about, src)))
            .map((said) => ({
              said,
              name: tablesAll.length > 1 ? deviceKey(t, tablesAll) : undefined,
            })),
        ),
  );
  const overlaid = $derived(overlays.length > 0);
  // Dash by device: the primary (table 0) is always solid; overlays cycle dash-only patterns so
  // no overlay can ever render solid and be mistaken for the active device (even at table 4, 8…).
  const OVERLAY_DASHES: number[][] = [
    [6, 3],
    [2, 3],
    [6, 3, 2, 3],
    [1, 2],
  ];
  const dashFor = (tableIndex: number): number[] | null =>
    tableIndex === 0 ? null : OVERLAY_DASHES[(tableIndex - 1) % OVERLAY_DASHES.length];

  // The family drawn on this device: the panel's own where the device sweeps it. One the device
  // does not sweep is kept on the panel (a swap back finds it) and drawn as a single curve, said
  // beside the legend.
  const family = $derived(families.includes(cfg.family) ? cfg.family : '');

  // Pin every axis of the bias except this panel's own family (which fans into the
  // curves); the sweep axis is consumed by overlayCurvesXY itself. A panel whose
  // family sits on a bias slider simply ignores that slider — by omission.
  const pinned = $derived(Object.fromEntries(Object.entries(bias).filter(([k]) => k !== family)));

  // Sheets receive the UNREDUCED table and own their operating point per block: each block's givens
  // declare its vds/vsb (or the panel's per-block bias control writes one), and body bias
  // defaults to 0. The dashboard's shared-bias sliders drive only the device-cockpit charts,
  // never a sheet's sizing — a stack's devices sit at different vds, so one shared value can't
  // speak for all of them. Device resolution for a composed child lives in SheetPanel, which
  // owns the condition the whole run is projected to.

  // How the family is drawn: picked curves, each with its own look and button; every value on the
  // colour scale; or a sampled subset. Up to LARGE_FAMILY values are always picked, up to PICK_MAX
  // are picked unless the panel chose the colour scale, and a denser family has the colour scale
  // or the sample. Only the values of the bench's own table count, so an overlay never changes it.
  const famCount = $derived(familyUnionCount([device], family));
  const mode = $derived.by((): 'discrete' | 'colorbar' | 'sample' => {
    if (famCount <= LARGE_FAMILY) return 'discrete';
    if (famCount <= PICK_MAX) return cfg.legend?.mode === 'colorbar' ? 'colorbar' : 'discrete';
    return cfg.legend?.mode === 'sample' ? 'sample' : 'colorbar';
  });

  /** The length of the transistor, on a chart with one curve for each length. */
  const ownLength = $derived(
    family === LENGTH_AXIS && Number.isFinite(sizing?.L) ? sizing?.L : undefined,
  );

  // The overlaid family of curves across the primary + any overlay devices, on one shared X
  // lattice. A degenerate X or bad expression yields no curves and a message, and the plot area
  // is cleared. Overlays are drawn only where the curves are picked one by one: the colour scale and
  // the sampled subset show the primary alone, and a note says so.
  const built = $derived.by(() => {
    // A sheet panel draws no curves: skip the build entirely so its '' axes never reach
    // overlayCurvesXY (which would otherwise report a degenerate-axis error).
    if (cfg.render === 'sheet')
      return { ov: null as OverlayCurvesXY | null, err: null as string | null };
    // While the values are read, the chart before stays. Where they cannot be read, it goes.
    if (!primary) return { ov: null, err: unread.has(tableUid(device)) ? UNREAD : null };
    try {
      const tables = mode === 'discrete' ? tablesAll : [primary];
      const ov = overlayCurvesXY(
        tables,
        cfg.xExpr,
        cfg.yExpr,
        sweep,
        family || null,
        pinned,
        0,
        ownLength,
        xLog,
      );
      // Nothing drawable (a degenerate single device, or every table failed) is a blocking
      // message; a partial failure (some tables drew) surfaces per-table below instead.
      const err = ov.lines.length === 0 ? (ov.notes.find((n) => n) ?? null) : null;
      return { ov, err };
    } catch (e) {
      return { ov: null as OverlayCurvesXY | null, err: (e as Error).message };
    }
  });

  // The part of the colormap whose colours hold 3:1 against this theme's ground (viridisSpan):
  // read again whenever the theme changes.
  const span = $derived.by(() => {
    void styleVersion;
    return viridisSpan(getComputedStyle(document.documentElement).getPropertyValue('--bg'));
  });
  const cbarGradient = $derived(viridisGradient(span));
  interface LineLook {
    color: string;
    dash: number[] | null;
    marker: Marker | null;
    width: number;
  }
  /**
   * The family values this panel draws, by series slot. The stored slots hold where they name
   * values this device sweeps (a value it does not sweep leaves its slot empty, so no other value
   * changes hue); where they name none, the chart opens with four values spread over the family of
   * the bench's own table (openingFamily). Trailing empty slots are dropped, so a second chart closes
   * when its last value is switched off.
   */
  function resolveSlots(name: string, values: ArrayLike<number>): (number | null)[] {
    const have = new Set(Array.from(values));
    const stored = cfg.slots?.map((v) => (v !== null && have.has(v) ? v : null));
    const own = device.grid.axes.find((a) => a.name === name)?.values ?? [];
    const out: (number | null)[] =
      stored && stored.some((v) => v !== null)
        ? stored
        : openingFamily(name, Array.from(values), Array.from(own), SERIES.length);
    while (out.length && out[out.length - 1] === null) out.pop();
    return out;
  }
  /** Switch one family value on or off. Off empties its slot and leaves every other value where it
   *  is; on fills the first empty slot, or opens the next one (a fifth value opens a second chart).
   *  The last value on stays on. */
  function toggleSlot(v: number): void {
    const cur = display?.slots;
    if (!cur) return;
    // Toggle over the stored slots where they hold, so a value this device does not sweep keeps
    // its slot for a device that does; otherwise over what is drawn.
    const stored = cfg.slots;
    const next =
      stored && stored.some((x) => x !== null && cur.includes(x)) ? [...stored] : [...cur];
    const k = next.indexOf(v);
    if (k >= 0) {
      if (cur.filter((x) => x !== null).length <= 1) return;
      next[k] = null;
    } else {
      // The first empty slot, else a new one, else the slot of a value this device does not sweep.
      const empty = next.indexOf(null);
      const stale = next.findIndex((x) => x !== null && !cur.includes(x));
      if (empty >= 0) next[empty] = v;
      else if (next.length < MAX_SLOTS) next.push(v);
      else if (stale >= 0) next[stale] = v;
      else return;
    }
    onChange({ slots: next });
  }
  /** Which chart (1-based, counting only the charts shown) slot `k` sits in once it is on. */
  function chartNumber(k: number, slots: readonly (number | null)[]): number {
    const chart = (i: number) => Math.floor(i / SERIES.length);
    const shown = [...slots.flatMap((v, i) => (v === null ? [] : [chart(i)])), chart(k)];
    return [...new Set(shown)].sort((a, b) => a - b).indexOf(chart(k)) + 1;
  }
  /** The slot a value switched on takes: the first empty one, else the next. */
  const nextSlot = (slots: readonly (number | null)[]): number => {
    const e = slots.indexOf(null);
    return e >= 0 ? e : slots.length;
  };
  /** The look of series slot `k`: its hue, dash and marker; the dash gives way to the device's
   *  where devices are overlaid. */
  const slotLook = (k: number, dash: number[] | null = null): LineLook => ({
    color: SERIES[k % SERIES.length],
    dash: overlaid ? dash : (SLOT_DASH[k % SLOT_DASH.length]?.slice() ?? null),
    marker: SLOT_MARKER[k % SLOT_MARKER.length],
    width: 2,
  });
  /** One y range over every drawn line, so several charts of one panel read alike. Log axes use
   *  the positive values only. */
  function sharedRange(lines: (number | null)[][], log: boolean): [number, number] | undefined {
    let lo = Infinity;
    let hi = -Infinity;
    for (const ln of lines)
      for (const v of ln)
        if (v != null && Number.isFinite(v) && (!log || v > 0)) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
    if (!(hi >= lo)) return undefined;
    if (log) return [10 ** Math.floor(Math.log10(lo)), 10 ** Math.ceil(Math.log10(hi))];
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.05;
    return [lo - pad, hi + pad];
  }

  // Whether each chart drew its end labels; where it did not, its own key is shown under it.
  let labelsShown = $state<boolean[]>([]);
  /** The curve of the transistor's own length. */
  const OWN_LOOK: LineLook = { color: 'var(--accent)', dash: null, marker: null, width: 2 };
  /** The look of the `k`-th other length: a thin quiet line, named at its end. Where the ends cannot
   *  tell the lengths apart, because a chart is too narrow for the names or because each length has a
   *  curve for every table, each takes a marker, which the key names. */
  const lengthLook = (k: number, dash: number[] | null): LineLook => ({
    color: 'var(--faint)',
    dash,
    marker: overlaid || labelsShown.includes(false) ? SLOT_MARKER[k % SLOT_MARKER.length] : null,
    width: 1.25,
  });

  /** The sized transistor on this chart, at the width of the table as the curves are. A chart along
   *  another axis than vgs holds one gate voltage, which is the transistor's where one is sized. */
  const point = $derived.by((): ChartData['point'] => {
    const read = sizing?.readAt;
    const x = read?.(cfg.xExpr);
    const y = read?.(cfg.yExpr);
    if (!x || !y) return undefined;
    const value = formatQuantity(y.value, quantityUnit(cfg.yExpr), 3);
    const W = primary?.meta.W;
    const label =
      y.perWidth && W !== undefined ? `${value} for W ${formatQuantity(W, 'm')}` : value;
    return { x: x.value, y: y.value, label };
  });

  /** The gm/ID along x on the curve of the transistor, where its feasible range is known. */
  const ownGmId = $derived.by(() => {
    if (!reach || !built.ov || !primary) return undefined;
    if (cfg.xExpr === GM_ID) return { x: built.ov.x, y: built.ov.x };
    try {
      const at = overlayCurvesXY(
        [primary],
        cfg.xExpr,
        GM_ID,
        sweep,
        family || null,
        pinned,
        0,
        ownLength,
        xLog,
      );
      const k = at.meta.findIndex((m) => ownLength === undefined || m.famValue === ownLength);
      return k < 0 ? undefined : { x: at.x, y: at.lines[k] };
    } catch {
      return undefined;
    }
  });

  // Produces the drawn lines, their colours (family value → colour on the shared scale), their
  // dashes (device → dash), and the meta behind each drawn line (load-bearing for hover).
  const display = $derived.by(() => {
    const ov = built.ov;
    if (!ov || ov.lines.length === 0) return null;
    const nFam = ov.famValues.length;
    const famUnit = axisUnit(ov.famName);
    const famMin = nFam ? ov.famValues[0] : 0;
    const famMax = nFam ? ov.famValues[nFam - 1] : 0;
    const famIndex = new Map(Array.from(ov.famValues, (v, i) => [v, i] as const));

    // Which curves to draw: sample thins a dense family; otherwise draw all. Sample mode is
    // always single-device (see `built`), so subsample's family-value indices ARE
    // the line indices.
    const keep =
      mode === 'sample'
        ? subsample(ov.famValues, cfg.legend!.count, cfg.legend!.include)
        : ov.lines.map((_, k) => k);

    // A picked family is drawn by series slot (see resolveSlots): each value switched on holds a
    // slot, which fixes its hue, dash and marker and the chart it sits in, four to a chart.
    // Lengths are not slotted: the one of the transistor is set apart, and the others are named at
    // their ends (lengthLook).
    const own = ov.famName === LENGTH_AXIS ? ownLength : undefined;
    const isOwn = (m: OverlayLine): boolean => own !== undefined && m.famValue === own;
    const byLength = mode === 'discrete' && ov.famName === LENGTH_AXIS;
    const others = byLength
      ? Array.from(ov.famValues).filter((v) => v !== own && lengths.includes(v))
      : [];
    const slots =
      mode === 'discrete' && ov.famName !== '' && !byLength
        ? resolveSlots(ov.famName, ov.famValues)
        : null;
    const slotOf = new Map<number, number>(
      (slots ?? []).flatMap((v, k) => (v === null ? [] : [[v, k] as const])),
    );
    const drawn = slots
      ? keep.filter((k) => slotOf.has(ov.meta[k].famValue))
      : byLength
        ? keep.filter((k) => isOwn(ov.meta[k]) || others.includes(ov.meta[k].famValue))
        : [...new Set([...keep, ...ov.meta.flatMap((m, k) => (isOwn(m) ? [k] : []))])];
    const drawnMeta = drawn.map((k) => ov.meta[k]);
    // Beyond a small family, the four series hues tell at most four values apart; more than that
    // drawn at once take the colormap by value, so no two curves share a colour.
    const hues = new Set(drawnMeta.map((m) => m.famValue)).size <= SERIES.length;
    const colourOf = (m: OverlayLine, pos: number): string => {
      if (mode === 'colorbar' || (!hues && Number.isFinite(m.famValue)))
        return viridis(familyFraction(ov.famName, m.famValue, famMin, famMax), span);
      if (mode === 'sample') return SERIES[pos % SERIES.length]; // single device, sequential
      const fi = Number.isFinite(m.famValue) ? (famIndex.get(m.famValue) ?? pos) : pos;
      return SERIES[fi % SERIES.length];
    };
    // Tag each table by the parts of (device, corner, temp) that VARY across the drawn
    // set: overlaying four corners of one device tags curves "tt"/"ss"/"ff", not four
    // copies of the same device name.
    const idOf = (tb: AnyTable) => ({
      device: deviceNameOf(tb, tablesAll),
      cond: conditionOf(tb.id),
    });
    const ids = tablesAll.map(idOf);
    const names = [...new Set(ids.flatMap((i) => Object.keys(i.cond)))];
    const varies = (read: (i: (typeof ids)[number]) => unknown): boolean =>
      new Set(ids.map(read)).size > 1;
    const vary = {
      device: varies((i) => i.device),
      dims: names.filter((n) => varies((i) => i.cond[n])),
    };
    const tagOf = (i: (typeof ids)[number]): string => {
      const parts: string[] = [];
      if (vary.device) parts.push(i.device);
      for (const n of vary.dims) {
        const v = i.cond[n];
        if (v === undefined || v === '') continue;
        parts.push(conditionPartText(n, v));
      }
      return parts.length ? parts.join(' ') : i.device;
    };
    const labelOf = (m: OverlayLine): string => {
      const dev = tablesAll[m.tableIndex] ?? device;
      const fam =
        ov.famName !== '' && Number.isFinite(m.famValue)
          ? `${qPlain(ov.famName)} = ${formatQuantity(m.famValue, famUnit)}`
          : '';
      if (!overlaid) return fam || dev.id.device;
      const tag = tagOf(idOf(dev));
      return fam ? `${tag} ${fam}` : tag;
    };

    /** Each drawn line's look: by its slot where the family is slotted, with the overlay's dash in
     *  place of the slot's where devices are overlaid (the dash then tells the device). */
    const styleOf = (m: OverlayLine, pos: number): LineLook => {
      if (isOwn(m)) return { ...OWN_LOOK, dash: dashFor(m.tableIndex) };
      if (byLength) return lengthLook(others.indexOf(m.famValue), dashFor(m.tableIndex));
      const k = slotOf.get(m.famValue);
      if (k === undefined)
        return { color: colourOf(m, pos), dash: dashFor(m.tableIndex), marker: null, width: 1.5 };
      return slotLook(k, dashFor(m.tableIndex));
    };
    const looks = drawnMeta.map(styleOf);
    const lineColors = looks.map((l) => l.color);
    const lines = drawn.map((k) => Array.from(ov.lines[k], (v) => (Number.isFinite(v) ? v : null)));
    const lineLabels = drawnMeta.map(labelOf);
    const data: ChartData = {
      x: Array.from(ov.x),
      lines,
      lineLabels,
      lineColors,
      lineDash: looks.map((l) => l.dash),
      xLog,
      yLog,
      xPlain: isPlainQuantity(cfg.xExpr),
      yPlain: isPlainQuantity(cfg.yExpr),
    };
    // One chart per four slots, or per four lengths beside the one of the transistor, which is in each.
    // A chart whose slots are all off is not drawn. Several charts share one y range, so the same value
    // sits at the same height in each.
    const placeOf = (v: number): number => (byLength ? others.indexOf(v) : (slotOf.get(v) ?? 0));
    const chartOf = (i: number): number =>
      slots || byLength ? Math.floor(placeOf(drawnMeta[i].famValue) / SERIES.length) : 0;
    const placed = drawnMeta.flatMap((m, i) => (isOwn(m) ? [] : [chartOf(i)]));
    const groupIds = placed.length ? [...new Set(placed)].sort((p, q) => p - q) : [0];
    // Log is decided once for the panel, as the chart would decide it for all its lines together:
    // only where every line is positive. Several charts then agree, and a shared range never cuts
    // a line off on an axis that fell back to linear.
    const panelYLog =
      yLog && lines.every((ln) => ln.every((v) => v == null || v > 0) && ln.some((v) => v != null));
    const yRange = groupIds.length > 1 ? sharedRange(lines, panelYLog) : undefined;
    // The feasible part of the transistor's curve, and what y can be over its feasible lengths.
    const ownAt = drawnMeta.findIndex(
      (m) => m.tableIndex === 0 && (own === undefined ? drawnMeta.length === 1 : isOwn(m)),
    );
    const stretch =
      reach && ownGmId && ownAt >= 0
        ? stretchOf({ x: ov.x, y: lines[ownAt] }, ownGmId, reach)
        : undefined;
    const overLengths = cfg.xExpr === GM_ID && point ? alongLengths?.(cfg.yExpr) : undefined;
    const groups = groupIds.map((g) => {
      // The transistor's own curve is drawn last, over the others.
      const idx = [
        ...drawnMeta.flatMap((m, i) => (!isOwn(m) && chartOf(i) === g ? [i] : [])),
        ...drawnMeta.flatMap((m, i) => (isOwn(m) ? [i] : [])),
      ];
      const gd: ChartData = {
        x: data.x,
        lines: idx.map((i) => lines[i]),
        lineLabels: idx.map((i) => lineLabels[i]),
        lineColors: idx.map((i) => lineColors[i]),
        lineDash: idx.map((i) => looks[i].dash),
        lineWidth: idx.map((i) => looks[i].width),
        ...(slots || byLength
          ? {
              lineMarker: idx.map((i) => looks[i].marker),
              // The primary device's curve of each value carries the value's label.
              endLabels: idx.map((i) => drawnMeta[i].tableIndex === 0),
              endLabelText: idx.map((i) => formatQuantity(drawnMeta[i].famValue, famUnit)),
            }
          : {}),
        ...(byLength
          ? {
              // The curve of the transistor on the table of the bench, or null where it has none.
              ownLine:
                idx
                  .map((i, k) => (isOwn(drawnMeta[i]) && drawnMeta[i].tableIndex === 0 ? k : null))
                  .find((k) => k !== null) ?? null,
            }
          : {}),
        xLog,
        yLog: panelYLog,
        ...(yRange ? { yRange } : {}),
        ...(point ? { point } : {}),
        ...(stretch ? { stretch } : {}),
        ...(overLengths ? { span: overLengths } : {}),
        xPlain: data.xPlain,
        yPlain: data.yPlain,
      };
      return { idx, data: gd };
    });
    // A ticked table with no curve at the values switched on is named, so it is not taken for one
    // that lies under another.
    const undrawn =
      overlaid && (slots || byLength)
        ? tablesAll.flatMap((tb, t) =>
            ov.notes[t] || drawnMeta.some((m) => m.tableIndex === t) ? [] : [tagOf(idOf(tb))],
          )
        : [];
    return {
      mode,
      undrawn,
      famLog: isLogFamily(ov.famName, famMin),
      data,
      groups,
      looks,
      lineColors,
      drawnMeta,
      slots,
      byLength,
      famName: ov.famName,
      famValues: Array.from(ov.famValues),
      famUnit,
      famMin,
      famMax,
    };
  });

  const seriesKey = $derived(
    (display?.data.lineLabels ?? []).map((label, i) => ({ label, look: display!.looks[i] })),
  );

  /** The length that a click on a drawn line gives to the transistor, or undefined where it gives none. */
  const lengthOfLine = (i: number | null | undefined): number | undefined => {
    const m = i == null ? undefined : display?.drawnMeta[i];
    const isOther = !!m && display?.famName === LENGTH_AXIS && m.famValue !== ownLength;
    return takeLength && isOther ? m.famValue : undefined;
  };
  function clickLine(i: number): void {
    const l = lengthOfLine(i);
    if (l !== undefined) takeLength!(l);
  }

  let el = $state<HTMLDivElement>();
  // The cursor of the chart under the pointer, with its line indices made the panel's own.
  let cursorAt = $state<{ chart: number; info: CursorInfo } | null>(null);
  const cursor = $derived.by((): CursorInfo | null => {
    const c = cursorAt;
    const g = c && display?.groups[c.chart];
    if (!c || !g) return null;
    return {
      ...c.info,
      focusedLine: c.info.focusedLine == null ? null : (g.idx[c.info.focusedLine] ?? null),
    };
  });

  // Full operating point under the cursor: recover the sweep coordinate (vgs) behind the
  // hovered X value on the focused curve (invertX), then look up the device there — the
  // same rich readout the old explore view had, now per panel. Falls back to the per-line
  // values when no curve is focused or the point can't be inverted/looked up.
  const OP_FIELDS: [string, string, string][] = [
    ['vgs', 'vgs', 'V'],
    ['gm/ID', 'gm_id', 'S/A'],
    ['V*', 'vstar', 'V'],
    ['gm/gds', 'gm_gds', ''],
    ['fT', 'ft', 'Hz'],
    ['ID', 'id', 'A'],
  ];
  const opPoint = $derived.by(() => {
    const c = cursor;
    const d = display;
    if (!c || c.focusedLine == null || !d) return null;
    // focusedLine indexes the DRAWN lines (a subset in sample mode); its meta carries the
    // source table + family value, so invert/look up against THAT device's own grid.
    const m = d.drawnMeta[c.focusedLine];
    if (!m) return null;
    const dev = tablesAll[m.tableIndex];
    // The SAME sign adaptation the curves were built with — otherwise the hover
    // numbers for a signed-polarity overlay come from a different (clamped) bias
    // than the drawn curve.
    const fixed: Record<string, number> = mirrorPinned(dev, pinned);
    if (d.famName !== '' && Number.isFinite(m.famValue)) fixed[d.famName] = m.famValue;
    const v = invertX(dev, cfg.xExpr, c.x, sweep, fixed);
    if (v == null) return null;
    try {
      // The point the curve was drawn at, every axis written out (a lookup refuses to choose
      // one); what it reads away from the pins is the overlay's warning.
      const q = lookup(
        dev,
        pinnedPoint(dev, { ...fixed, [sweep]: v }),
        OP_FIELDS.map((f) => f[1]),
      ).values;
      return {
        label: seriesKey[c.focusedLine]?.label ?? '',
        look: d.looks[c.focusedLine],
        q,
      };
    } catch {
      return null;
    }
  });

  // The chart's header: what it plots, and the slice of the table it is read at — the device and
  // every bias held fixed — so a screenshot or an exported image carries both.
  const chartTitle = $derived(
    quantityLabel(cfg.yExpr) ?? `${qPlain(cfg.yExpr)} against ${qPlain(cfg.xExpr)}`,
  );
  /** The slice, as label and value pairs after the device: each bias held fixed. */
  const sliceParts = $derived(
    Object.entries(pinned).map(([k, v]) => ({ k, v: formatQuantity(v, axisUnit(k)) })),
  );
  /** The device, with how many tables are drawn over it: none where the view hides the overlay. */
  const deviceText = $derived(
    deviceNameOf(device, tablesAll) +
      (overlaid && mode === 'discrete' ? ` + ${overlays.length} overlaid` : ''),
  );
  const sliceText = $derived(
    [deviceText, ...sliceParts.map((p) => `${qPlain(p.k)} ${p.v}`)].join(' · '),
  );

  /** The length switches, grouped by the chart each length is drawn in where there are two,
   *  then those switched off; each group in order of value. */
  const chipSections = $derived.by((): { label: string; values: number[] }[] => {
    const d = display;
    if (!d?.slots) return [];
    const slots = d.slots;
    const on = d.famValues.filter((v) => slots.includes(v));
    const numberOf = (v: number) => chartNumber(slots.indexOf(v), slots);
    const charts = [...new Set(on.map(numberOf))].sort((a, b) => a - b);
    if (charts.length <= 1) return [{ label: '', values: d.famValues }];
    const off = d.famValues.filter((v) => !slots.includes(v));
    return [
      ...charts.map((n) => ({
        label: `chart ${n}`,
        values: on.filter((v) => numberOf(v) === n),
      })),
      ...(off.length ? [{ label: 'off', values: off }] : []),
    ];
  });

  /** The line that says why the buttons switched off cannot be used while every place is taken. */
  const fullNoteId = $props.id();

  const onChartLabels = (chart: number, shown: boolean): void => {
    if (labelsShown[chart] === shown) return;
    const next = [...labelsShown];
    next[chart] = shown;
    labelsShown = next;
  };

  // Each chart's lifecycle (destroy / create-or-refit / restyle) is hosted by its ChartBox; a null
  // The charts on screen: the display's. When the panel reports that nothing can be drawn (a bad
  // expression, an X that does not vary, a column the table lacks), the plot area is cleared: a
  // chart left from an earlier configuration under that message would read as a current result.
  type Group = NonNullable<typeof display>['groups'][number];
  let shownGroups = $state.raw<Group[]>([]);
  $effect(() => {
    if (display) shownGroups = display.groups;
    else if (built.err) {
      shownGroups = [];
      cursorAt = null;
    }
  });
  const onChartCursor = (chart: number, info: CursorInfo | null): void => {
    if (info) cursorAt = { chart, info };
    else if (cursorAt?.chart === chart) cursorAt = null;
  };

  // Get the numbers OUT: the plotted curves as TSV (x plus one column per curve,
  // legend labels as headers) and the rendered canvas as a PNG download. Both act on
  // exactly what is on screen — the resampled lattice, overlays, subsampling and all;
  // the table view stays the home of exact grid values.
  let csvCopied = $state(false);
  function copyCSV(): void {
    const d = display?.data;
    if (!d) return;
    // Data for other tools: a header joins number and unit with an ordinary space, and writes a
    // negative number with the ASCII hyphen.
    const esc = (s: string) => asciiMinus(s.replace(/[\t\u00a0]/g, ' '));
    const rows = [[esc(cfg.xExpr || 'x'), ...d.lineLabels.map(esc)].join('\t')];
    for (let i = 0; i < d.x.length; i++)
      rows.push([d.x[i], ...d.lines.map((ln) => ln[i] ?? '')].join('\t'));
    copyText(rows.join('\n'), (on) => (csvCopied = on));
  }
  /** An axis title as plain text, as the page shows it: the quantity, its unit, and the log tag. */
  const axisText = (expr: string, log: boolean): string => {
    const u = titleUnit(expr);
    return `${qPlain(expr)}${u ? ` (${u})` : ''}${log ? ', log' : ''}`;
  };
  function savePNG(): void {
    const canvases = Array.from(el?.querySelectorAll('canvas') ?? []);
    if (!canvases.length || !el) return;
    const name = `${cfg.yExpr || 'chart'}-vs-${cfg.xExpr || 'x'}.png`.replace(/[\\/\s]+/g, '_');
    // One image that reads on its own: a header band naming what is plotted and the slice it is
    // read at, the y title in a margin on the left, the charts and each chart's key as they sit in
    // the panel, and the x title in a band below.
    const box = el.getBoundingClientRect();
    const scale = canvases[0].width / (canvases[0].getBoundingClientRect().width || 1);
    const head = 26;
    const left = 22;
    const foot = 22;
    const out = document.createElement('canvas');
    out.width = Math.round((box.width + left) * scale);
    out.height = Math.round((box.height + head + foot) * scale);
    const ctx = out.getContext('2d');
    if (!ctx) return;
    const cs = getComputedStyle(el);
    const tok = (n: string) => cs.getPropertyValue(n).trim() || cs.color;
    const at = (r: DOMRect) => ({
      x: (r.left - box.left + left) * scale,
      y: (r.top - box.top + head) * scale,
    });
    ctx.fillStyle = tok('--bg');
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${13 * scale}px system-ui, sans-serif`;
    ctx.fillStyle = tok('--ink');
    ctx.textAlign = 'left';
    ctx.fillText(chartTitle, 6 * scale, (head / 2) * scale);
    ctx.font = `${12 * scale}px system-ui, sans-serif`;
    ctx.fillStyle = tok('--muted');
    ctx.textAlign = 'right';
    ctx.fillText(sliceText, out.width - 6 * scale, (head / 2) * scale);
    // Axis titles, centred on the charts.
    ctx.fillStyle = tok('--ink');
    ctx.textAlign = 'center';
    ctx.fillText(
      axisText(cfg.xExpr, effScale.x),
      (left + box.width / 2) * scale,
      (head + box.height + foot / 2) * scale,
    );
    ctx.save();
    ctx.translate((left / 2) * scale, (head + box.height / 2) * scale);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(axisText(cfg.yExpr, effScale.y), 0, 0);
    ctx.restore();
    for (const c of canvases) {
      const p = at(c.getBoundingClientRect());
      const r = c.getBoundingClientRect();
      ctx.drawImage(c, p.x, p.y, r.width * scale, r.height * scale);
    }
    // Each chart's key, where it shows one, drawn where it sits: a short stroke in the line's
    // colour and dash, its marker, and its label.
    const looks = display?.looks ?? [];
    el.querySelectorAll<HTMLElement>('.cell').forEach((cell, gi) => {
      const g = shownGroups[gi];
      if (!g) return;
      cell.querySelectorAll<HTMLElement>('[data-chart-key] > span').forEach((item, j) => {
        const look = looks[g.idx[j]];
        const label = display?.data.lineLabels[g.idx[j]] ?? '';
        if (!look) return;
        const p = at(item.getBoundingClientRect());
        const h = item.getBoundingClientRect().height * scale;
        const y = p.y + h / 2;
        ctx.save();
        ctx.strokeStyle = resolveColor(look.color, cs);
        ctx.lineWidth = 2 * scale;
        ctx.setLineDash((look.dash ?? []).map((d) => d * scale));
        ctx.beginPath();
        ctx.moveTo(p.x + 1 * scale, y);
        ctx.lineTo(p.x + 21 * scale, y);
        ctx.stroke();
        ctx.setLineDash([]);
        if (look.marker) {
          ctx.fillStyle = tok('--bg');
          ctx.lineWidth = 1.5 * scale;
          const cx = p.x + 11 * scale;
          const r = 3 * scale;
          ctx.beginPath();
          if (look.marker === 'circle') ctx.arc(cx, y, r, 0, 2 * Math.PI);
          else if (look.marker === 'square') ctx.rect(cx - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
          else if (look.marker === 'triangle') {
            ctx.moveTo(cx, y - r * 1.1);
            ctx.lineTo(cx + r, y + r * 0.8);
            ctx.lineTo(cx - r, y + r * 0.8);
            ctx.closePath();
          } else {
            ctx.moveTo(cx, y - r * 1.2);
            ctx.lineTo(cx + r * 1.2, y);
            ctx.lineTo(cx, y + r * 1.2);
            ctx.lineTo(cx - r * 1.2, y);
            ctx.closePath();
          }
          ctx.fill();
          ctx.stroke();
        }
        ctx.fillStyle = tok('--ink');
        ctx.font = `${12 * scale}px system-ui, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText(label, p.x + 26 * scale, y);
        ctx.restore();
      });
    });
    download(name, out.toDataURL('image/png'));
  }
  /** A colour as the canvas takes it: a `var(--name)` token resolved on the panel. */
  const resolveColor = (c: string, cs: CSSStyleDeclaration): string => {
    const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
    return m ? cs.getPropertyValue(m[1]).trim() || cs.color : c;
  };

  const fmt = (v: number | null | undefined, unit = '') =>
    v == null || Number.isNaN(v) ? '—' : formatQuantity(v, unit);
  // The "always include" field: comma-separated family values, read with SI prefixes in the
  // family's unit. One value that cannot be read refuses the whole list, with the reason, and the
  // list in force stays.
  const famUnit = $derived(axisUnit(family) || undefined);
  function commitIncludes(el: HTMLInputElement, lg: LegendConfig): void {
    const values: number[] = [];
    for (const t of el.value
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)) {
      try {
        values.push(parseSI(t, famUnit));
      } catch (e) {
        markInvalid(el, `${(e as Error).message}; the list in force stays`);
        return;
      }
    }
    markInvalid(el, null);
    const include = values.slice(0, 32);
    el.value = include.map((v) => valueText(v, famUnit).replace(/\u00a0/g, ' ')).join(', ');
    onChange({ legend: { ...lg, include } });
  }
</script>

<!-- A series swatch: its colour as a short stroke in its dash, with its marker where it has one. -->
{#snippet sw(look: LineLook | undefined)}
  {#if look}<svg class="sw" width="22" height="10" aria-hidden="true"
      ><line
        x1="1"
        x2="21"
        y1="5"
        y2="5"
        stroke={look.color}
        stroke-width="2"
        stroke-dasharray={look.dash?.join(' ') ?? ''}
      />{#if look.marker === 'circle'}<circle
          cx="11"
          cy="5"
          r="3"
          fill="var(--bg)"
          stroke={look.color}
          stroke-width="1.5"
        />{:else if look.marker === 'square'}<rect
          x="8.3"
          y="2.3"
          width="5.4"
          height="5.4"
          fill="var(--bg)"
          stroke={look.color}
          stroke-width="1.5"
        />{:else if look.marker === 'triangle'}<path
          d="M11 1.6L14.2 7.6H7.8Z"
          fill="var(--bg)"
          stroke={look.color}
          stroke-width="1.5"
        />{:else if look.marker === 'diamond'}<path
          d="M11 1.4L14.6 5L11 8.6L7.4 5Z"
          fill="var(--bg)"
          stroke={look.color}
          stroke-width="1.5"
        />{/if}</svg
    >{/if}
{/snippet}

<!-- A clickable axis title that doubles as the linear⇄log toggle. `eff` is the scale the chart
     actually drew (a log request downgrades to linear on non-positive data); `requested` only
     drives the explanatory tail so the toggle never looks broken. The y title is the unit alone,
     because the quantity is picked beside it. -->
{#snippet axisTitle(which: 'x' | 'y', expr: string, requested: boolean, eff: boolean)}
  {@const unit = titleUnit(expr)}
  {@const words = [
    which === 'x' ? qLabel(expr) : '',
    unit,
    eff ? 'log' : which === 'y' && !unit ? 'linear' : '',
  ].filter(Boolean)}
  <button
    type="button"
    class="axlabel"
    data-axis={which}
    onclick={() => toggleScale(which)}
    title="{which.toUpperCase()} scale: {eff ? 'log' : 'linear'}{requested && !eff
      ? ' (log needs positive data)'
      : ''} — click or right-click the axis to toggle">{@html words.join(', ')}</button
  >
{/snippet}

<!-- One axis control: a dropdown of computable quantities + a "ƒx custom…" entry that
     swaps to a field for a typed expression. The unit of y stands after it. -->
{#snippet axis(which: 'x' | 'y', label: string)}
  {@const expr = which === 'y' ? cfg.yExpr : cfg.xExpr}
  {@const custom = (which === 'y' ? yCustom : xCustom) || !optionValues.has(expr)}
  {#if custom}
    <ExpressionField
      value={expr}
      names={typedNames}
      check={checkExpr}
      label="{label} expression"
      title={`${label}: ${CONTROL_HELP.custom}`}
      onAccept={(v) => checkExpr(v) ?? void setExpr(which, v)}
      grabFocus={focusCustom === which}
    />
    <button class="rm tiny" onclick={() => backToList(which)} title="back to the list">↩</button>
  {:else}
    <QuantityPicker
      value={expr}
      {options}
      title="{label} quantity"
      onPick={(v) => onPickAxis(which, v)}
    />
  {/if}
  {#if which === 'y'}{@render axisTitle('y', expr, yLog, effScale.y)}{/if}
  {#if QUANTITY_HELP[expr]}<Help text={QUANTITY_HELP[expr]} />{/if}
{/snippet}

<!-- The menu closes on a press outside it and on Escape, which closes an open list in it first. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape' && menu?.open && !menu.querySelector('[aria-expanded="true"]')) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  }}
  onpointerdown={(e) => {
    if (menu?.open && !(e.target instanceof Node && menu.contains(e.target))) menu.open = false;
  }}
/>

<div
  class="panel"
  class:chart={cfg.render !== 'sheet'}
  class:many={shownGroups.length > 1}
  class:tall={!!display?.slots && display.famValues.length > LARGE_FAMILY}
>
  <!-- A sheet has its own header. -->
  {#if cfg.render !== 'sheet'}
    <div class="phead">
      {@render axis('y', 'Y')}
      <details class="pmenu" data-chart-menu bind:this={menu}>
        <summary class="btn quiet" aria-label="options of this chart" title="options of this chart"
          >•••</summary
        >
        <div class="plist">
          <!-- What the chart plots and the slice of the table it is read at. An exported image carries
               both. -->
          <p class="pabout" data-chart-head>
            <b class="ptitle">{chartTitle}</b>
            <span class="pslice"
              >{deviceText}{#each sliceParts as p (p.k)}&nbsp;·
                {@html qLabel(p.k)}{` ${p.v}`}{/each}</span
            >
          </p>
          <div class="prow"><span class="axl">X axis</span>{@render axis('x', 'X')}</div>
          <div class="prow">
            <span class="axl">Curves for each</span>
            <select
              class="fam"
              value={cfg.family}
              onchange={(e) => onChange({ family: (e.currentTarget as HTMLSelectElement).value })}
              title="family axis"
            >
              <option value="">(none)</option>
              {#each families as f}<option value={f}>{f}</option>{/each}
              {#if cfg.family && !family}<option value={cfg.family}
                  >{cfg.family} (not swept here)</option
                >{/if}
            </select>
            <Help text={CONTROL_HELP.family} />
          </div>
          <!-- How a family of many values is drawn. Up to PICK_MAX values, the button switches between
               picked curves and every curve on the colour scale; above that, between the colour scale
               and a sampled subset (N + includes). -->
          {#if built.ov && built.ov.famName !== '' && famCount > LARGE_FAMILY && famCount <= PICK_MAX}
            {@const lg = cfg.legend ?? { count: 8, include: [] }}
            <div class="prow plegend">
              <button
                class="btn"
                onclick={() =>
                  onChange({ legend: { ...lg, mode: mode === 'colorbar' ? 'pick' : 'colorbar' } })}
                title={mode === 'colorbar'
                  ? 'show a button for each value, and draw the ones you switch on'
                  : `draw all ${famCount} curves in one chart, colored by value`}
                >{mode === 'colorbar' ? 'pick curves' : 'all curves'}</button
              >
            </div>
          {:else if built.ov && built.ov.famName !== '' && famCount > PICK_MAX}
            {@const lg = cfg.legend ?? { mode: 'colorbar' as const, count: 8, include: [] }}
            <div class="prow plegend">
              <button
                class="btn"
                onclick={() =>
                  onChange({
                    legend: { ...lg, mode: lg.mode === 'sample' ? 'colorbar' : 'sample' },
                  })}
                title="many curves: a colour scale + colorbar, or a sampled subset with a legend"
                >{lg.mode === 'sample' ? 'sample' : 'colorbar'}</button
              >
              {#if lg.mode === 'sample'}
                <label
                  >N
                  <input
                    class="num"
                    type="number"
                    min="2"
                    max="32"
                    value={lg.count}
                    onchange={(e) =>
                      onChange({
                        legend: {
                          ...lg,
                          count: clampLegendCount(+(e.currentTarget as HTMLInputElement).value),
                        },
                      })}
                  /></label
                >
                <input
                  class="inc"
                  placeholder="include e.g. 0.5, 0.7"
                  title="family values to always show"
                  use:fieldMark={lg.include}
                  value={lg.include
                    .map((v) => valueText(v, famUnit).replace(/\u00a0/g, ' '))
                    .join(', ')}
                  onchange={(e) => commitIncludes(e.currentTarget, lg)}
                />
                <span class="of">{built.ov.famValues.length} total</span>
              {/if}
            </div>
          {/if}
          {#if overlayMenu.length > 0}
            <div class="ovmenu" data-overlay-menu>
              <span class="axl" title={CONTROL_HELP.overlay}>Overlay on every chart</span>
              <div class="ovlist">
                {#each overlayMenu as g (g.key)}
                  <div class="ovgroup">
                    <span class="ovdev">{g.label}</span>
                    {#if g.all}
                      <label class="ovitem" data-overlay-all title={CONTROL_HELP.cornerOverlay}
                        ><input type="checkbox" checked={g.all.on} onchange={g.all.toggle} /> every condition</label
                      >
                    {/if}
                    {#each g.items as it (it.key)}
                      <label
                        class="ovitem"
                        class:fixed={it.fixed}
                        data-overlay-item
                        data-condition={it.condition}
                        data-overlay-fixed={it.fixed ? '' : undefined}
                        title={it.fixed}
                        ><input
                          type="checkbox"
                          checked={it.on}
                          use:disabledWhy={it.fixed ? { reason: it.fixed, inline: true } : null}
                          onchange={it.toggle}
                        />
                        {it.label}</label
                      >
                    {/each}
                  </div>
                {/each}
              </div>
            </div>
          {/if}
          <div class="prow">
            {#if cfg.render === 'chart' && display}
              <button
                class="btn csv"
                onclick={copyCSV}
                title="copy the plotted curves — x plus one column per curve, paste-ready"
                >{csvCopied ? 'copied ✓' : 'csv'}</button
              >
              <button class="btn png" onclick={savePNG} title="download this chart as a PNG image"
                >png</button
              >
            {/if}
            <button
              class="btn"
              onclick={() => onChange({ render: cfg.render === 'chart' ? 'table' : 'chart' })}
              title="switch chart / table">{cfg.render === 'chart' ? 'table' : 'chart'}</button
            >
            <button class="btn" onclick={onRemove} title="remove panel">remove</button>
          </div>
        </div>
      </details>
    </div>
  {/if}
  {#if built.err}<p class="perr v-none" title={built.err}>— not calculated: {built.err}</p>{/if}
  {#if cfg.render !== 'sheet' && cfg.family && !family}<p class="pnote" data-family-note>
      family {cfg.family}: this device does not sweep it, so one curve is drawn; the panel keeps it
      for a device that does
    </p>{/if}
  {#if built.ov?.warning}<p class="pwarn wrap">! {built.ov.warning}</p>{/if}
  {#if scaleNote}<p class="pwarn" data-scale-note title={scaleNote}>! {scaleNote}</p>{/if}
  {#if overlaid && display && mode !== 'discrete'}<p class="pwarn wrap" data-overlay-hidden>
      ! {mode === 'sample' ? 'The sample' : 'The color scale'} shows one table, so the overlay is hidden.
      {famCount <= PICK_MAX ? 'Pick curves to show it.' : ''}
    </p>{/if}
  {#if display?.undrawn.length}<p class="pwarn wrap" data-overlay-undrawn>
      ! {display.undrawn.join(', ')}
      {display.undrawn.length > 1 ? 'have' : 'has'} no curve at the {qPlain(display.famName)} values that
      are on.
    </p>{/if}
  <!-- Per-table failures (e.g. one overlay degenerate) — only while others still draw; a fully
       undrawable panel reports through .perr above. -->
  {#if noiseNote}<p class="pnote" title={CONTROL_HELP.noiseSource} data-noise-note>
      {noiseNote}
    </p>{/if}
  {#each tableNotes as { said, name } (`${said.about} ${name}`)}
    {#if isApproximate(said)}<p class="pnote wrap"><ReaderMark {said} {name} /></p>
    {:else}<p class="pwarn wrap">! <ReaderMark {said} {name} /></p>{/if}
  {/each}
  {#if display}
    {#each built.ov?.notes ?? [] as note, t}
      {#if note}<p class="pwarn" title={note}>
          ! {tablesAll[t] ? deviceNameOf(tablesAll[t], tablesAll) : `table ${t}`}: {note}
        </p>{/if}
    {/each}
  {/if}

  {#if cfg.render !== 'sheet' && display?.slots && display.famValues.length > 1}
    {@const on = display.slots.filter((v) => v !== null).length}
    {@const full = on >= MAX_SLOTS && display.famValues.length > on}
    <div class="pslots" data-slots>
      <span class="slab">{@html qLabel(display.famName)}</span>
      <div class="ssecs">
        {#each chipSections as sec (sec.label)}
          <div class="ssec" data-chip-section={sec.label || undefined}>
            {#if sec.label}<span class="sseclab">{sec.label}</span>{/if}
            <div class="schips">
              {#each sec.values as v (v)}
                {@const k = display.slots.indexOf(v)}
                {@const last =
                  k >= 0 && on <= 1
                    ? 'the last curve shown stays: a chart draws at least one'
                    : null}
                <button
                  type="button"
                  class="schip"
                  class:on={k >= 0}
                  aria-pressed={k >= 0}
                  data-slot={k >= 0 ? k : undefined}
                  use:disabledWhy={k < 0 && full
                    ? { reason: 'full', by: fullNoteId }
                    : { reason: last, inline: true }}
                  title={k >= 0
                    ? `drawn in chart ${chartNumber(k, display.slots)}${last ? ` · ${last}` : '; click to hide'}`
                    : full
                      ? undefined
                      : `click to draw it in chart ${chartNumber(nextSlot(display.slots), display.slots)}`}
                  onclick={() => toggleSlot(v)}
                  >{@render sw(k >= 0 ? slotLook(k) : undefined)}{formatQuantity(
                    v,
                    display.famUnit,
                  )}</button
                >
              {/each}
            </div>
          </div>
        {/each}
        <!-- The reason the switched-off buttons are held is said here once, for all of them. -->
        <span class="snote" id={fullNoteId}
          >{#if full}all {MAX_SLOTS} curves are in use: hide one to show another{:else if on === SERIES.length && display.famValues.length > on}{on}
            of {SERIES.length} slots used: a fifth {qPlain(display.famName)} opens a second chart{:else}{on}
            of {display.famValues.length} drawn, four to a chart{/if}</span
        >
      </div>
    </div>
  {/if}

  {#if cfg.render === 'sheet'}
    {#if cfg.file || cfg.sheet || cfg.sheetLost}
      <!-- A sheet restored with a loss shows what it lost; one that could not be restored at all
           (no `sheet`) opens refused with the reason, its stored copy kept until a pick replaces it. -->
      <SheetPanel
        cfg={cfg.sheet ?? UNRESTORED_SHEET}
        file={cfg.file}
        {imported}
        id={cfg.id}
        {viewer}
        restoreLost={cfg.sheetLost}
        unrestored={!cfg.sheet && !cfg.file}
        restoreStored={cfg.sheetStored}
        cornersBefore={cfg.cornersBefore}
        sweep={cfg.sheetSweep ?? ''}
        sweep2={cfg.sheetSweep2 ?? ''}
        {bench}
        {styleVersion}
        onChange={(s) => onChange({ sheet: s })}
        onFile={(file) => onChange({ file })}
        kept={cfg.kept}
        onKept={(kept) => onChange({ kept: [...kept] })}
        onSweep={(s) => onChange({ sheetSweep: s })}
        onSweep2={(s) => onChange({ sheetSweep2: s })}
        onDismissCornersBefore={() => onChange({ cornersBefore: undefined })}
        {onRemove}
        {open}
      />
    {:else}
      <p class="perr">
        this panel has no sheet <button class="rm" onclick={onRemove} title="remove panel">×</button
        >
      </p>
    {/if}
  {:else if cfg.render === 'chart'}
    <div class="plotwrap">
      <div class="charts" class:two={shownGroups.length > 1} bind:this={el}>
        {#each shownGroups as g, gi (gi)}
          <div
            class="cell"
            role="figure"
            aria-label={`${chartTitle}: ${g.idx.map((i) => display?.data.lineLabels[i] ?? '').join(', ')}`}
            data-end-labels={labelsShown[gi] ? 'shown' : 'hidden'}
          >
            <ChartBox
              data={g.data}
              active={cfg.render === 'chart'}
              {styleVersion}
              onCursor={(info) => onChartCursor(gi, info)}
              onAxisToggle={(axis) => toggleScale(axis)}
              onScale={(eff) => gi === 0 && (effScale = eff)}
              onEndLabels={(shown) => onChartLabels(gi, shown)}
              onLine={(k) => clickLine(g.idx[k])}
              takesLine={cursorAt?.chart === gi && lengthOfLine(cursor?.focusedLine) !== undefined}
              {move}
              gmIdAt={(x) => (cfg.xExpr === GM_ID ? x : sizing?.gmIdWhere(cfg.xExpr, x))}
            />
            <!-- This chart's own key, where its curves are not labelled at their ends (or where
                 overlaid devices need their dashes named). -->
            {#if (display?.slots || display?.byLength) && (!labelsShown[gi] || overlaid)}
              <div class="ckey" data-chart-key>
                {#each g.idx as i (i)}<span
                    >{@render sw(display.looks[i])}{display.data.lineLabels[i]}</span
                  >{/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
      {#if display && display.mode === 'colorbar'}
        {@const mid = display.famLog ? middleValue(display.famName, display.famValues) : null}
        <div class="cbar" class:log={display.famLog} aria-hidden="true">
          <span class="ct">{fmt(display.famMax, display.famUnit)}</span>
          <div class="cstrip" style:background={cbarGradient}>
            {#if mid !== null}<span
                class="ct cmid"
                style:bottom="{100 *
                  familyFraction(display.famName, mid, display.famMin, display.famMax)}%"
                >{fmt(mid, display.famUnit)}</span
              >{/if}
          </div>
          <span class="ct">{fmt(display.famMin, display.famUnit)}</span>
          <div class="clabel">
            {@html qLabel(display.famName)}{#if display.famLog}<span class="logtag">, log</span
              >{/if}
          </div>
        </div>
      {/if}
    </div>
    <div class="xlabel">{@render axisTitle('x', cfg.xExpr, xLog, effScale.x)}</div>
  {:else if display?.data}
    <div class="ptable">
      <table>
        <thead>
          <tr>
            <th>{@html qLabel(cfg.xExpr)}</th>
            {#each seriesKey as s}<th>{@render sw(s.look)}{s.label}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each display.data.x as xv, r}
            <tr>
              <td>{fmt(xv)}</td>
              {#each display.data.lines as line}<td>{fmt(line[r])}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  <!-- What the pointer reads lies over what is below the chart, so the curves hold still under it. -->
  <div class="pfoot">
    {#if display?.mode === 'colorbar'}
      <span class="hint"
        >hover a curve · color = {@html qLabel(display.famName)}{#if display.famLog}, log{/if}</span
      >
    {:else if !display?.slots && !display?.byLength}
      {#each seriesKey as s}<span class="key">{@render sw(s.look)}{s.label}</span>{/each}
    {/if}
    {#if opPoint}
      <div class="read">
        <strong>{@render sw(opPoint.look)}{opPoint.label}</strong>
        {#each OP_FIELDS as [label, key, unit]}<span>{label} {fmt(opPoint.q[key], unit)}</span
          >{/each}
        {#if lengthOfLine(cursor?.focusedLine) !== undefined}<span class="hint" data-take-length
            >click to take this length</span
          >{/if}
      </div>
    {:else if cursor && display?.mode !== 'colorbar'}
      <div class="read">
        <span class="x">{cfg.xExpr} {fmt(cursor.x, quantityUnit(cfg.xExpr))}</span>
        {#each cursor.perLine as p, i}<span
            >{@render sw(
              display?.groups[cursorAt?.chart ?? 0]
                ? display.looks[display.groups[cursorAt?.chart ?? 0].idx[i]]
                : undefined,
            )}{fmt(p.value, quantityUnit(cfg.yExpr))}</span
          >{/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    min-height: 300px;
    min-width: 0;
    border: 1px solid var(--rule);
    border-radius: 5px;
    padding: 0.35rem 0.45rem;
  }
  /* The buttons of a family of many values take two rows or more; the panel grows by about as much,
     so the plot keeps its height. */
  .panel.tall {
    min-height: 350px;
  }
  /* A chart stands on the ground of the page, under its header. */
  .panel.chart {
    border: 0;
    border-radius: 0;
    padding: 0;
  }
  .axl {
    color: var(--muted);
  }
  .tiny {
    padding: 0 0.3rem;
  }
  /* As wide as the family it names, so the panel's actions stay on the row with either name of the
     view button. */
  .fam {
    font: inherit;
    field-sizing: content;
  }
  /* The menu of the chart, at the right end of its header. */
  .pmenu {
    position: relative;
    margin-left: auto;
  }
  .pmenu > summary {
    list-style: none;
    padding: 0 0.375rem;
    letter-spacing: 1px;
    color: var(--muted);
  }
  .pmenu > summary::-webkit-details-marker {
    display: none;
  }
  .plist {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 5;
    display: grid;
    gap: var(--s-2);
    width: 22rem;
    padding: var(--s-3);
    background: var(--bg);
    border: 1px solid var(--field-edge);
    border-radius: 6px;
    box-shadow: 0 4px 14px var(--shadow);
  }
  /* On a phone the menu spans the window, so it never opens past the left edge. */
  @media (max-width: 600px) {
    .plist {
      position: fixed;
      left: 16px;
      right: 16px;
      top: auto;
      width: auto;
    }
  }
  .pabout {
    margin: 0;
  }
  .prow {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  .ovlist {
    max-height: 14rem;
    overflow: auto;
  }
  .ovitem.fixed {
    color: var(--muted);
  }
  .ovgroup + .ovgroup {
    margin-top: 0.4rem;
  }
  .ovdev {
    display: block;
    font-weight: 600;
  }
  .ovitem {
    display: flex;
    gap: 0.35rem;
    align-items: center;
    padding-left: 0.5rem;
    white-space: nowrap;
  }
  .rm {
    cursor: pointer;
    font: inherit;
    color: inherit;
    background: none;
    border: 1px solid var(--field-edge);
    border-radius: 4px;
    padding: 0 0.35rem;
    line-height: 1.4;
  }
  /* The table view fills the panel's height, so a note never gives up its own to it. */
  .perr,
  .pwarn,
  .pnote {
    flex: none;
  }
  .perr,
  .pwarn {
    margin: 0.15rem 0 0;
    color: var(--near);
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pwarn.wrap,
  .pnote.wrap {
    white-space: normal;
  }
  /* A chart that cannot be drawn is a value that was not calculated: the faint italic of .v-none,
     not the warning colour. */
  .perr.v-none {
    color: var(--faint);
    font-style: italic;
  }
  .pnote {
    margin: 0.15rem 0 0;
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plegend {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--muted);
  }
  .plegend label {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }
  .num {
    width: 2.8rem;
    font: inherit;
    font-family: var(--mono);
  }
  .inc {
    width: 9rem;
    font: inherit;
    font-family: var(--mono);
    padding: 0.05rem 0.25rem;
  }
  .of {
    color: var(--faint);
    white-space: nowrap;
  }
  .plotwrap {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
  }
  /* On a phone-width window the bench is one column and two charts stack (see .charts.two); the
     panel then takes the height of two charts, so each stays readable. */
  @media (max-width: 600px) {
    .panel {
      min-height: 400px;
    }
    .panel.tall {
      min-height: 450px;
    }
    .panel.many {
      min-height: 620px;
    }
    .panel.many.tall {
      min-height: 720px;
    }
  }
  .charts {
    flex: 1 1 auto;
    min-height: 0;
    /* min-width:0 lets the charts shrink below the uPlot canvas's current width when the column
       count grows (else a chart sized in 1-col can't shrink back and overflows its neighbor). */
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: minmax(0, 1fr);
    gap: 0.4rem;
  }
  /* A second chart sits beside the first where there is room for both, under it where not. */
  .charts.two {
    grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
  }
  /* The switches wrap onto a second line rather than hide any of themselves. A wrapped row starts
     under the first button, not under the label. */
  .pslots {
    flex: none;
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-size: calc(0.75rem * var(--text-scale));
    padding: 0.1rem 0 0.2rem;
  }
  .slab {
    color: var(--muted);
    font-weight: 600;
    margin-right: 0.15rem;
  }
  .snote {
    color: var(--faint);
  }
  .cbar {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.2rem;
    width: 2.6rem;
    padding-left: 0.2rem;
    font-size: calc(0.68rem * var(--text-scale));
    color: var(--muted);
  }
  .cstrip {
    flex: 1 1 auto;
    width: 0.7rem;
    border-radius: 2px;
    border: 1px solid var(--rule);
  }
  .ct {
    white-space: nowrap;
  }
  /* A length bar is logarithmic, so one stored length is named beside it at its place. */
  .cbar.log {
    align-items: flex-start;
    width: 3.6rem;
  }
  .cbar.log .cstrip {
    position: relative;
  }
  .cmid {
    position: absolute;
    left: 100%;
    margin-left: 0.4rem;
    transform: translateY(50%);
  }
  .cmid::before {
    content: '';
    position: absolute;
    right: calc(100% + 0.1rem);
    top: 50%;
    width: 0.3rem;
    border-top: 1px solid var(--muted);
  }
  .clabel {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    font-size: var(--font-axis-title);
    color: var(--muted);
  }
  .xlabel {
    text-align: right;
    font-size: var(--font-axis-title);
    color: var(--muted);
    margin-top: -0.375rem; /* the canvas keeps some ground under its ticks */
  }
  /* The title ends where the plot does, before the title of the colour scale. */
  .plotwrap:has(.cbar) + .xlabel {
    margin-right: 5rem;
  }
  /* Axis titles double as the linear⇄log toggle; reset the button chrome so they read as labels. */
  .axlabel {
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
  }
  .logtag {
    color: var(--muted);
  }
  .phead {
    display: flex;
    align-items: center;
    gap: var(--s-1);
    padding-bottom: 3px;
    border-bottom: 1px solid var(--rule);
    margin-bottom: 0.2rem;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  .phead > .axlabel {
    color: var(--muted);
  }
  .ptitle {
    display: block;
    color: var(--ink);
  }
  .pslice {
    color: var(--muted);
  }
  .cell {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .ckey {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem 0.7rem;
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--ink);
    padding: 0.15rem 0 0 0.2rem;
  }
  .ckey span,
  .key {
    display: inline-flex;
    align-items: center;
    font-family: var(--sans);
  }
  .ssecs,
  .schips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
  }
  .ssecs {
    column-gap: 0.5rem;
  }
  .ssec {
    display: flex;
    align-items: baseline;
    gap: 0.3rem;
    min-width: 0;
  }
  .sseclab {
    flex: none;
    color: var(--faint);
  }
  .ptable {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    margin-top: 0.25rem;
  }
  .ptable table {
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    width: 100%;
  }
  .ptable th,
  .ptable td {
    padding: 0.05rem 0.5rem;
    text-align: right;
    white-space: nowrap;
  }
  .ptable th {
    position: sticky;
    top: 0;
    background: var(--bg);
    text-align: right;
    font-weight: 600;
    border-bottom: 1px solid var(--rule);
  }
  .ptable th:first-child,
  .ptable td:first-child {
    text-align: left;
    color: var(--faint);
  }
  .pfoot,
  .read {
    display: flex;
    flex-wrap: wrap;
    gap: 0.15rem 0.7rem;
    align-items: center;
  }
  .pfoot {
    position: relative;
    font-family: var(--mono);
    font-size: calc(0.78rem * var(--text-scale));
    color: var(--muted);
    padding-top: 0.2rem;
  }
  .read {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 3;
    padding: 0.2rem 0 0.3rem;
    background: var(--bg);
    pointer-events: none;
  }
  .pfoot span {
    display: inline-flex;
    align-items: center;
  }
  .pfoot .x {
    color: var(--faint);
  }
  .sw {
    display: inline-block;
    flex: none;
    vertical-align: middle;
    margin-right: 0.3em;
  }
</style>
