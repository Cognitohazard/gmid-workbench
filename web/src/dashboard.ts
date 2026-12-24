// Dashboard model: a set of tabs, each a grid of panels. A panel is a single
// cross-plot — Y vs X (both expressions over the device lookup tables), one curve
// per family value, at the shared operating-point bias. The canonical preset is the
// classic gm/ID design set, auto-built for whatever device loads.
import {
  byFinger,
  deviceUidOf,
  fingerPart,
  fingerWidthOf,
  plottableQuantities,
  metaScalars,
  fixTable,
  sheetFormat,
  type AnyTable,
  type DeviceTable,
  type SheetDoc,
  conditionKeyId,
  sanitizeConditionKey,
  conditionOf,
  conditionPart,
  conditionPartText,
  CONDITION_SEP,
  DESCRIPTIVE_KEYS,
  conditionText,
  pdkOf,
  type ConditionKey,
  type CornerSelection,
  sanitizeSheet as loadSheet,
  sheetFile,
  tableContentHash,
} from '@gmid/mostab-core';

// Canonical axis names the core's import seam guarantees (the `axis: true` base
// quantities in src/namespace.ts: vgs/l/vds/vsb). The gm/ID methodology sweeps VGS and
// fans channel length L, so these are the workflow defaults (default sweep, default
// family, the sizer's [L × VGS] binding). Kept in one place rather than scattered.
export const SWEEP_AXIS = 'vgs';
export const LENGTH_AXIS = 'l';
export const DRAIN_AXIS = 'vds';
/** Default X for a canonical panel: the gm/ID efficiency coordinate. */
export const GM_ID = 'gm_id';

/**
 * Seed value for a shared-bias axis: its first grid value, EXCEPT the drain–source axis, which
 * seeds near mid-range (≈ VDD/2, in saturation). Characterization grids legitimately include
 * vds = 0, but pinning the operating point there turns the device off (id = gm = 0), so gm/ID is
 * 0/0 = NaN and every canonical gm/ID panel goes blank. Nearest-to-midpoint keeps the device in
 * saturation and works for signed PMOS axes too. Other axes keep the first value (vsb = 0 for no
 * back-bias, l = min length).
 */
export function defaultBias(axis: { name: string; values: ArrayLike<number> }): number {
  const v = axis.values;
  if (axis.name !== DRAIN_AXIS || v.length < 2) return v[0];
  const mid = (v[0] + v[v.length - 1]) / 2;
  let best = v[0];
  for (let i = 1; i < v.length; i++) if (Math.abs(v[i] - mid) < Math.abs(best - mid)) best = v[i];
  return best;
}

// Quantities that span decades and stay strictly positive (currents, transit frequency, output
// resistance, noise PSDs/densities) read better on a log axis; everything else (ratios, voltages,
// capacitances that can go negative) defaults to linear. Right-clicking an axis overrides this.
const LOG_QUANTITIES = new Set([
  'id',
  'id_w',
  'ft',
  'gm',
  'gds',
  'ro',
  'ft_eff',
  'av0_ft',
  'gm_cgd',
  'sth',
  'sfl',
  'svth',
  'svth_m',
  'svfl',
  'vnth',
  'vnth_m',
  'vnfl',
]);
export type Scale = 'lin' | 'log';
/** Preferred scale for an axis quantity when the panel hasn't pinned one. */
export function defaultScale(expr: string): Scale {
  return LOG_QUANTITIES.has(expr) ? 'log' : 'lin';
}

/** Clamp a sampled-legend curve count to the UI's [2, 32] range; non-finite ⇒ default 8.
 *  Single source of truth for the bound, shared by the panel input and the save sanitizer. */
export function clampLegendCount(n: number): number {
  return Number.isFinite(n) ? Math.min(32, Math.max(2, Math.floor(n))) : 8;
}

/**
 * The non-(l, vgs) axes pinned for sizing, each fixed at the dashboard's shared-bias value being
 * viewed (so you size at the operating point on screen) else a mid node. sizeDevice/lookupByGmId
 * need an [l × vgs] table, so the caller collapses these axes (via fixTable) before sizing. One
 * home for this policy, shared by the Viewer and every design-sheet panel.
 */
export function sizingBias(
  device: AnyTable,
  sharedBias: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of device.grid.axes) {
    if (a.name === LENGTH_AXIS || a.name === SWEEP_AXIS) continue;
    out[a.name] =
      a.name in sharedBias ? sharedBias[a.name] : a.values[Math.floor(a.values.length / 2)];
  }
  return out;
}

/** Collapse a table's non-(l, vgs) axes to the shared bias point, yielding the [l × vgs] slice a
 *  sheet sizes on (lookupByGmId brackets gm/ID along vgs and cannot with extra live axes). The one
 *  home for the sizing reduction — the Viewer, sheet panels, and resolved child devices all use it. */
export function reduceForSizing(
  device: DeviceTable,
  sharedBias: Record<string, number>,
): DeviceTable {
  const fixed = sizingBias(device, sharedBias);
  return Object.keys(fixed).length ? fixTable(device, fixed) : device;
}

/** A loaded device's display identity — `device · corner · temp °C`, each field its file did not
 *  declare marked `(assumed)` (TableMeta.filled). Where the tables `among` it are of several finger
 *  widths of the device, it names its own. Human-readable but NOT unique (two metadata-less or
 *  same-corner imports can collide), so it is for DISPLAY only. */
export function deviceKey(t: AnyTable, among: readonly AnyTable[] = []): string {
  const device = deviceNameOf(t, among, assumed(t, 'device', t.id.device));
  return [device, tableConditionText(t)].filter(Boolean).join(' · ');
}

/** The name of the device of a table, with the finger width where the tables `among` it are of
 *  several. */
export const deviceNameOf = (t: AnyTable, among: readonly AnyTable[], name = t.id.device): string =>
  [name, fingerOf(t, among)].filter(Boolean).join(' · ');

/** The finger width of a table, where the tables `among` it are of several of its device. */
function fingerOf(t: AnyTable, among: readonly AnyTable[]): string {
  const uid = deviceUidOf(t);
  const loaded = byFinger(among.filter((o) => deviceUidOf(o) === uid));
  return fingerPart(
    fingerWidthOf(t),
    loaded.flatMap(({ width }) => width ?? []),
  );
}

/** A table as the QA strip names it: its device, the process it declares (`# pdk:`) and its
 *  condition as a reader reads it — `nmos_demo · demo_a · ss · −40 °C`. A field the file did not
 *  declare is marked as assumed; a process the file does not declare is left out. */
export const tableName = (t: AnyTable): string => joinTableName(tableNameParts(t));

/** tableName in its parts, so a line too narrow for all of them can shorten the device, leave out
 *  the process that the header shows, and keep what tells the tables apart. A part that the table
 *  does not have is empty. */
export interface TableName {
  device: string;
  finger: string;
  process: string;
  /** The condition, and the place on the bench where two tables claim the same one. */
  condition: string;
}

export const tableNameParts = (t: AnyTable, among: readonly AnyTable[] = []): TableName => ({
  device: assumed(t, 'device', t.id.device),
  finger: fingerOf(t, among),
  process: pdkOf(t),
  condition: conditionText(t),
});

export const joinTableName = ({ device, finger, process, condition }: TableName): string =>
  [device, finger, process, condition].filter(Boolean).join(' · ');

/** Each table's name (tableName), told apart where two read the same: two tables that claim the
 *  same device, finger width, process and condition (a duplicate QA reports) each add their place on
 *  the bench, so no two names on screen read the same. */
export function tableNames(ts: readonly AnyTable[]): TableName[] {
  const parts = ts.map((t) => tableNameParts(t, ts));
  const names = parts.map(joinTableName);
  const seen = new Map<string, number>();
  for (const n of names) seen.set(n, (seen.get(n) ?? 0) + 1);
  return parts.map((p, i) =>
    (seen.get(names[i]) ?? 0) > 1
      ? { ...p, condition: [p.condition, `table ${i + 1}`].filter(Boolean).join(' · ') }
      : p,
  );
}

/** A table's condition as the bench writes it beside the device name ("ss · −40 °C"), each part
 *  the file did not declare marked as assumed. */
export function tableConditionText(t: AnyTable): string {
  return Object.entries(conditionOf(t.id))
    .map(([name, v]) => assumed(t, name, conditionPartText(name, v)))
    .join(CONDITION_SEP);
}

const assumed = (t: AnyTable, field: string, text: string): string =>
  (t.meta.filled ?? []).includes(field) ? `${text} (assumed)` : text;

/**
 * A content-stable, collision-resistant unique id for a loaded table: the display label plus a
 * hash of the table's identity, metadata and full contents (tableContentHash). This is the resolver /
 * persisted block `device` key (the label is only for display). Two imports of the SAME file get
 * the same uid (so a persisted child→device binding survives a re-import); two DIFFERENT tables
 * that happen to share a label get DISTINCT uids (so each is individually selectable and the
 * resolver targets the right one — fixing the non-unique-label ambiguity). A copy that declares
 * `# temp: 27` is another uid than a headerless one, and loaded beside it the two claim one
 * condition, which device QA reports as a duplicate. In one selection the import says which file of
 * two holding one table it set aside. The label part is the bare identity, never deviceKey's marked
 * one: a uid is a stored key.
 */
export function tableUid(t: AnyTable): string {
  const parts = Object.entries(conditionOf(t.id))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([n, v]) => conditionPart(n, v));
  return `${[t.id.device, ...parts].join(' · ')}#${tableContentHash(t)}`;
}

/**
 * How a panel renders a MANY-valued family (small families always have a button for each value).
 * Up to PICK_MAX values: picked curves with buttons, unless the mode is 'colorbar'. Above that: the
 * colour scale, unless the mode is 'sample'. `include` is a list of family VALUES
 * to always keep when sampling (snapped to the nearest node, so it survives device swaps).
 */
export interface LegendConfig {
  mode: 'pick' | 'colorbar' | 'sample';
  count: number; // sample: how many curves to draw
  include: number[]; // sample: family values to always include
}

/** Coerce an untrusted persisted list of conditions (the bench's chosen set). Keys are stored
 *  structured, never as a joined string, and re-canonicalized on the way in so a hand-edited
 *  `TT` still selects the condition `tt` names. */
export function sanitizeConditionKeys(v: unknown): ConditionKey[] {
  if (!Array.isArray(v)) return [];
  const out: ConditionKey[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    const key = sanitizeConditionKey(raw);
    if (!key) continue;
    const id = conditionKeyId(key);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(key);
  }
  return out;
}

/** A design that the designer kept: the sheet as it was, with the copies of its blocks. It has no
 *  results, because these come from the tables that are loaded when it is compared. */
export interface KeptDesign {
  /** When it was kept, in ms. No two of one sheet have the same time, so it is also its name. */
  readonly at: number;
  readonly file: sheetFile.FileSheet;
}

export interface Panel {
  id: string;
  xExpr: string; // X axis as an expression (the gm/ID view uses 'gm_id'); '' on a sheet panel
  yExpr: string; // Y axis as an expression / derived-quantity name; '' on a sheet panel
  family: string; // axis whose values fan into curves; '' = a single curve
  render: 'chart' | 'table' | 'sheet';
  xScale?: Scale; // axis scale; absent ⇒ defaultScale(xExpr)
  yScale?: Scale; // axis scale; absent ⇒ defaultScale(yExpr)
  legend?: LegendConfig; // many-valued family display; absent ⇒ picked curves, or the colour scale above PICK_MAX
  // The family values drawn, by series slot: slot k takes hue, dash and marker k mod 4 and sits
  // in chart ⌊k/4⌋; null is an empty slot, so switching a value off repaints no other. Absent ⇒
  // four values spread over the family (openingFamily). Lengths are chosen for the whole tab (Tab.lengths).
  slots?: (number | null)[];
  sheet?: SheetDoc; // render === 'sheet': the authored leaf design-sheet, stored verbatim
  // render === 'sheet': a sheet file (format version 3) in place of `sheet`. A panel has one of the two.
  file?: sheetFile.FileSheet;
  // The designs of `file` that the designer kept to compare with, in the order of their times.
  kept?: KeptDesign[];
  sheetSweep?: string; // render === 'sheet': the param the feasibility view sweeps; '' = card only
  sheetSweep2?: string; // render === 'sheet': the second (×) param; with sheetSweep set ⇒ a 2-D map
  // render === 'sheet', restored from storage with a loss: the document exactly as it was stored,
  // and what the restore could not carry into `sheet` (sanitizeSheet's `lost` paths, or the
  // reason nothing could be read). Until the user edits the sheet, the stored copy is what is
  // persisted (persistedDashboard), so a restore never writes its loss over the user's document.
  // Absent when the restore lost nothing. Bench state, never written into `sheet`.
  sheetStored?: unknown;
  sheetLost?: string[];
  // render === 'sheet', on a bench stored before the bench held one corner selection: what this
  // panel ran then, so the panel can say what it runs now where the two differ, until the user
  // dismisses it. Bench state, never written into `sheet`.
  cornersBefore?: CornersBefore;
  auto?: boolean; // an auto-generated canonical panel — regenerated per device on a swap, not
  // user-authored; absent on every panel the user adds, so user work survives a device swap.
}

/** A sheet file with nothing in it, to start from. */
export const EMPTY_FILE: sheetFile.FileSheet = {
  formatVersion: sheetFile.FILE_VERSION,
  title: 'untitled sheet',
};

/** The title of the sheet in a panel. */
export const sheetTitle = ({ file, sheet }: Panel): string =>
  (file ?? sheet)?.title || 'untitled sheet';

/** A named starting point for a panel, so the user picks a canonical plot instead of
 *  typing expressions. `family` absent ⇒ the device's default family (L when present). */
export interface PanelTemplate {
  name: string;
  xExpr: string;
  yExpr: string;
  family?: string;
  /** Offered in the "add panel" menu but not drawn in the Overview preset. */
  menuOnly?: boolean;
}

// The canonical plots offered in the "add panel" menu: the gm/ID design FOMs (X = gm/ID,
// fan L) followed by the classic device characteristic curves (swept over VGS / ID). The
// gm/ID subset (xExpr === GM_ID) doubles as the freshly-loaded "Overview" preset, so there
// is one source of truth for "the canonical charts".
export const TEMPLATES: readonly PanelTemplate[] = [
  { name: 'I_D/W vs gm/ID', xExpr: GM_ID, yExpr: 'id_w' },
  { name: 'f_T vs gm/ID', xExpr: GM_ID, yExpr: 'ft' },
  { name: 'gain (gm/g_ds) vs gm/ID', xExpr: GM_ID, yExpr: 'gm_gds' },
  { name: 'V_GS vs gm/ID', xExpr: GM_ID, yExpr: SWEEP_AXIS },
  { name: 'noise (v_n,th) vs gm/ID', xExpr: GM_ID, yExpr: 'vnth_m', menuOnly: true },
  { name: 'V* vs gm/ID', xExpr: GM_ID, yExpr: 'vstar', menuOnly: true },
  { name: 'I_D vs V_GS', xExpr: SWEEP_AXIS, yExpr: 'id' },
  { name: 'g_m vs V_GS', xExpr: SWEEP_AXIS, yExpr: 'gm' },
  { name: 'gm/ID vs V_GS', xExpr: SWEEP_AXIS, yExpr: GM_ID },
  { name: 'f_T vs I_D', xExpr: 'id', yExpr: 'ft' },
];

// The gm/ID design set, in preset order — the Overview tab is exactly these (filtered to
// what the device can compute): the four gm/ID design charts, current density, transit
// frequency, intrinsic gain and V_GS. Derived from TEMPLATES so the menu and the preset agree; a
// template marked menuOnly (thermal noise; V*, which is 2/(gm/ID), the preset's own x axis) is
// offered in the menu and left out of the preset.
const CANON_TEMPLATES = TEMPLATES.filter((t) => t.xExpr === GM_ID && !t.menuOnly);

/** A template is plottable when BOTH its axes resolve for a device. `resolvable` is the set of
 *  quantity keys plottableQuantities reports (base ∪ derived) for that device + sweep. One rule
 *  behind both the Overview preset and the "+ panel" template menu, so they never diverge. */
export function canPlot(t: PanelTemplate, resolvable: Set<string>): boolean {
  return resolvable.has(t.xExpr) && resolvable.has(t.yExpr);
}

export interface Tab {
  id: string;
  name: string;
  panels: Panel[];
  /** The lengths its charts draw beside the one of the transistor. Absent: the opening ones. */
  lengths?: number[];
  auto?: boolean; // the canonical Overview tab — located by this marker (not by index) so a device
  // swap re-seeds its auto panels wherever it sits, and never if the user has deleted it.
}

export interface Dashboard {
  tabs: Tab[];
  activeTab: number;
  // The design sheets on this bench, in the order they were opened, and the one the Sheets view
  // shows. A sheet lives here only, never in a tab: a layout stored when sheets were panels in the
  // tabs has them moved here on load (sanitizeDashboard), in tab order, with nothing lost.
  sheets: Panel[];
  activeSheet: number;
  // The view the bench was left on, so a reload opens where the designer was. Absent: the viewer.
  view?: 'viewer' | 'sheets' | 'picker';
  sweep: string; // bias axis parameterizing every panel's curves (default 'vgs')
  // Which conditions and which range points every sheet on this bench asks about, and where the
  // design is sized. Bench state, never written into a sheet: the document describes the design,
  // while which corners are loaded and which of them count is a property of this bench.
  corners: CornerSelection;
}

/** A new bench's selection: the base condition alone, at every range point of the sheet. */
export const DEFAULT_CORNERS: CornerSelection = {
  conditions: [],
  excludeAxes: [],
  excludeEnds: [],
};

/** Coerce an untrusted stored list of names (axes or named ends left out); absent is none. */
function sanitizeNames(v: unknown): string[] | undefined {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return undefined;
  return [...new Set(v.filter((x): x is string => typeof x === 'string'))];
}

/** Coerce an untrusted stored corner selection. A field that cannot be read takes its default
 *  and is recorded in `lost`. A chosen condition is kept even when nothing loaded answers to it:
 *  the run reports it as not evaluated, which is the honest state, where pruning it here would
 *  quietly narrow the question the bench asks. */
function sanitizeCorners(v: unknown, lost?: string[]): CornerSelection {
  if (!v || typeof v !== 'object') {
    lost?.push('corners');
    return DEFAULT_CORNERS;
  }
  const o = v as Record<string, unknown>;
  const conditions =
    o.conditions === 'all'
      ? 'all'
      : Array.isArray(o.conditions)
        ? sanitizeConditionKeys(o.conditions)
        : undefined;
  if (conditions === undefined) lost?.push('corners.conditions');
  const excludeAxes = sanitizeNames(o.excludeAxes);
  if (excludeAxes === undefined) lost?.push('corners.excludeAxes');
  const excludeEnds = sanitizeNames(o.excludeEnds);
  if (excludeEnds === undefined) lost?.push('corners.excludeEnds');
  const base = o.base === undefined ? undefined : sanitizeConditionKey(o.base);
  if (o.base !== undefined && !base) lost?.push('corners.base');
  return {
    conditions: conditions ?? DEFAULT_CORNERS.conditions,
    excludeAxes: excludeAxes ?? [],
    excludeEnds: excludeEnds ?? [],
    ...(base ? { base } : {}),
  };
}

/**
 * What a sheet panel ran before the bench held one selection, read from the panel fields that held
 * it (`sheetCornerMode`, `sheetCornerKeys`, `sheetCornerHold`): the
 * nominal alone; every condition; the chosen conditions or the active table's, each with whether
 * the nominal design was checked there; nothing, when it chose no condition; or the active table's
 * condition where the stored bench does not record which table that was.
 */
export type CornersBefore =
  | { ran: 'nominal' }
  | { ran: 'all' }
  | { ran: 'chosen'; keys: ConditionKey[]; hold: boolean }
  | { ran: 'active'; key: ConditionKey; hold: boolean }
  | { ran: 'none-chosen' }
  | { ran: 'active-unrecorded' };

/** What the loader knows about the bench a stored layout is restored onto: the condition of the
 *  table the stored bench records as active, and the nominal condition of its device and the
 *  conditions it holds. */
export interface RestoreContext {
  active?: ConditionKey;
  nominal?: ConditionKey;
  loaded?: readonly ConditionKey[];
}

function cornersBeforeOf(p: Record<string, unknown>, active?: ConditionKey): CornersBefore {
  const hold = p.sheetCornerHold === true;
  switch (p.sheetCornerMode) {
    case 'all':
      return { ran: 'all' };
    case 'chosen': {
      const keys = sanitizeConditionKeys(p.sheetCornerKeys);
      return keys.length ? { ran: 'chosen', keys, hold } : { ran: 'none-chosen' };
    }
    case 'active':
      return active ? { ran: 'active', key: active, hold } : { ran: 'active-unrecorded' };
    default:
      return { ran: 'nominal' };
  }
}

/** A stored CornersBefore, or undefined when it is not one. */
function sanitizeCornersBefore(v: unknown): CornersBefore | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  switch (o.ran) {
    case 'nominal':
    case 'all':
    case 'none-chosen':
    case 'active-unrecorded':
      return { ran: o.ran };
    case 'chosen': {
      const keys = sanitizeConditionKeys(o.keys);
      return keys.length ? { ran: 'chosen', keys, hold: o.hold === true } : undefined;
    }
    case 'active': {
      const key = sanitizeConditionKey(o.key);
      return key ? { ran: 'active', key, hold: o.hold === true } : undefined;
    }
    default:
      return undefined;
  }
}

/** Where a stored panel sized its design on a device with no nominal: the one condition it ran,
 *  held or not, since there was no nominal to hold it from. */
function sizedWithoutNominal(b: CornersBefore): ConditionKey | undefined {
  if (b.ran === 'chosen' && b.keys.length === 1) return b.keys[0];
  return b.ran === 'active' ? b.key : undefined;
}

/**
 * The one selection for a bench stored before the bench held one, so that no sheet panel checks
 * less than it did: every condition any panel ran, with the nominal as the base. A panel that ran
 * every condition makes it every condition. A panel that ran the nominal (its default, a chosen
 * list left empty, or an active table the stored bench does not record) adds the nominal. Only
 * when every sheet panel ran one same condition alone, not held, is the design sized there.
 * On a device with no nominal there is nothing to size at by default, so the base is the
 * condition where a stored panel sized its design: the first in stored order the device holds
 * when several did, else the first.
 */
function migratedCorners(befores: CornersBefore[], context: RestoreContext): CornerSelection {
  const { nominal, loaded } = context;
  const sized = nominal
    ? []
    : befores.map(sizedWithoutNominal).filter((k): k is ConditionKey => k !== undefined);
  const isLoaded = (k: ConditionKey) =>
    !!loaded?.some((m) => conditionKeyId(m) === conditionKeyId(k));
  const sizedAt = sized.find(isLoaded) ?? sized[0];
  const withBase = (c: CornerSelection): CornerSelection => (sizedAt ? { ...c, base: sizedAt } : c);
  if (befores.some((b) => b.ran === 'all'))
    return withBase({ ...DEFAULT_CORNERS, conditions: 'all' });
  const ran = befores.flatMap((b) =>
    b.ran === 'chosen' ? b.keys : b.ran === 'active' ? [b.key] : nominal ? [nominal] : [],
  );
  const keys = sanitizeConditionKeys(ran);
  if (!keys.length) return DEFAULT_CORNERS;
  if (!nominal) return withBase({ ...DEFAULT_CORNERS, conditions: keys });
  const sizedThere =
    keys.length === 1 &&
    befores.every(
      (b) =>
        (b.ran === 'chosen' && b.keys.length === 1 && !b.hold) || (b.ran === 'active' && !b.hold),
    );
  // The nominal alone, sized there, is the default selection.
  if (keys.length === 1 && conditionKeyId(keys[0]) === conditionKeyId(nominal))
    return DEFAULT_CORNERS;
  return sizedThere
    ? { ...DEFAULT_CORNERS, conditions: keys, base: keys[0] }
    : { ...DEFAULT_CORNERS, conditions: keys };
}

const uid = (): string => crypto.randomUUID();

/** The most family values a panel draws at once: two charts of four series. A chart opens on half. */
export const MAX_SLOTS = 8;

/** Coerce untrusted saved series slots, or undefined (⇒ the opening values). */
function sanitizeSlots(v: unknown): (number | null)[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<number>();
  // A value held twice keeps its first slot only, so a slot and its switch can never disagree.
  const out = v.slice(0, MAX_SLOTS).map((x) => {
    if (typeof x !== 'number' || !Number.isFinite(x) || seen.has(x)) return null;
    seen.add(x);
    return x;
  });
  return out.some((x) => x !== null) ? out : undefined;
}

/** The lengths stored for a viewer tab, or undefined (⇒ the opening ones). A layout in which each chart
 *  chose its own takes the choice of its first chart. */
function sanitizeLengths(v: unknown, panels: readonly Panel[]): number[] | undefined {
  if (Array.isArray(v)) return [...new Set(v.filter((x) => Number.isFinite(x)))].slice(0, 64);
  const slots = panels.find((p) => p.family === LENGTH_AXIS && p.slots)?.slots;
  return slots?.filter((x) => x !== null);
}

/** Coerce an untrusted saved legend config, or undefined (⇒ the default for its family's size). */
function sanitizeLegend(v: unknown): LegendConfig | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  // clamp to the UI's [2, 32], never 1 (a count of 1 would make subsample divide by zero)
  const count = clampLegendCount(typeof o.count === 'number' ? o.count : NaN);
  const include = Array.isArray(o.include)
    ? o.include.filter((x): x is number => Number.isFinite(x)).slice(0, 32)
    : [];
  const mode = o.mode === 'sample' || o.mode === 'pick' ? o.mode : 'colorbar';
  return { mode, count, include };
}

/**
 * The core's sheet loader (see sanitizeSheet in the core), naming a check written without an id
 * with a fresh unique one, as the app always has.
 */
export function sanitizeSheet(v: unknown, lost?: string[]): SheetDoc | undefined {
  return loadSheet(v, 0, lost, uid);
}

/**
 * The default "Overview" tab for a freshly loaded device: one panel per canonical gm/ID
 * design chart the table can actually compute (filtered by plottableQuantities, with the
 * metadata width scalar so id/w counts), family = L when the table sweeps length.
 */
export function presetTab(dev: AnyTable): Tab {
  const ok = plottableQuantities(dev.grid, SWEEP_AXIS, Object.keys(metaScalars(dev.meta)));
  const resolvable = new Set([...ok.base, ...ok.derived]);
  const fam = dev.grid.axes.some((a) => a.name === LENGTH_AXIS && a.values.length > 1)
    ? LENGTH_AXIS
    : '';
  const panels: Panel[] = CANON_TEMPLATES.filter((t) => canPlot(t, resolvable)).map((t) => ({
    id: uid(),
    xExpr: t.xExpr,
    yExpr: t.yExpr,
    family: fam,
    render: 'chart',
    auto: true, // device-derived; regenerated on a swap (see reseatDashboard)
  }));
  return { id: uid(), name: 'Overview', panels, auto: true };
}

/** A fresh dashboard around a device: the canonical tab, swept over VGS. */
export function presetDashboard(dev: AnyTable): Dashboard {
  return {
    tabs: [presetTab(dev)],
    activeTab: 0,
    sheets: [],
    activeSheet: 0,
    sweep: SWEEP_AXIS,
    corners: DEFAULT_CORNERS,
  };
}

/**
 * Carry a live layout onto a newly active device. Only the auto-generated canonical panels are
 * device-specific, so they are regenerated for the new device; every user-authored panel (a
 * panel the user added, or a canonical one they edited, which clears its `auto` marker) and tab
 * is preserved and re-validated against it (a family it lacks is kept and drawn as a single
 * curve, design sheets kept verbatim). This is what lets a device swap keep the user's work
 * instead of wiping it. The Overview tab is found by its `auto` marker, not by position, so it
 * re-seeds wherever it sits — and not at all if the user has deleted it (their choice is
 * respected).
 */
export function reseatDashboard(dash: Dashboard, dev: AnyTable): Dashboard {
  const san = sanitizeDashboard(dash);
  if (!san) return presetDashboard(dev);
  const fresh = presetTab(dev).panels;
  san.tabs = san.tabs.map((t) =>
    t.auto ? { ...t, panels: [...fresh, ...t.panels.filter((p) => !p.auto)] } : t,
  );
  return san;
}

/** The kept designs of a sheet with `file` as one more. Nothing is added where one of them is the same. */
export function withKept(
  kept: readonly KeptDesign[],
  file: sheetFile.FileSheet,
  now: number,
): readonly KeptDesign[] {
  if (keptAs(kept, file)) return kept;
  return [...kept, { at: Math.max(now, (kept.at(-1)?.at ?? 0) + 1), file }];
}

/** The kept design that is the same as `file`. */
export function keptAs(
  kept: readonly KeptDesign[],
  file: sheetFile.FileSheet,
): KeptDesign | undefined {
  const text = JSON.stringify(file);
  return kept.find((design) => JSON.stringify(design.file) === text);
}

/** The kept designs of a stored sheet. One that can't be read is recorded in `lost`. */
function sanitizeKept(v: unknown, at: string, lost?: string[]): KeptDesign[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    lost?.push(at);
    return [];
  }
  return v.flatMap((stored: Partial<KeptDesign> | null, i): KeptDesign[] => {
    if (typeof stored?.at === 'number' && isSheetFile(stored.file))
      return [{ at: stored.at, file: stored.file }];
    lost?.push(`${at}[${i}]`);
    return [];
  });
}

/** Whether a stored value is a sheet file. What is wrong inside it is said on the screen of the sheet. */
const isSheetFile = (stored: unknown): stored is sheetFile.FileSheet =>
  sheetFile.readSheet(stored).file !== undefined;

/**
 * A sheet panel's document restored from what was stored, with what the restore lost. The stored
 * copy is the panel's own while it carries one (a live panel re-validated on a device swap), so
 * the loss is always measured against what the user saved, not against a copy already restored.
 * A document that cannot be read at all is NOT replaced by another: the panel keeps the stored
 * copy, opens refused with the reason and evaluates nothing, as it does for a document in a
 * format this app does not read — which is kept whole by sanitizeSheet and refused by its own
 * reason, so it records no loss here.
 */
function restoredSheet(pp: Record<string, unknown>): {
  sheet?: SheetDoc;
  sheetStored?: unknown;
  sheetLost?: string[];
} {
  const stored = 'sheetStored' in pp ? pp.sheetStored : pp.sheet;
  const lost: string[] = [];
  const sheet = sanitizeSheet(stored, lost);
  if (sheet && sheetFormat(sheet).format === 'unknown') return { sheet };
  if (sheet && !lost.length) return { sheet };
  return {
    ...(sheet ? { sheet } : {}),
    sheetStored: stored,
    sheetLost: lost.length ? lost : ['the stored sheet is not a sheet document'],
  };
}

/**
 * The paths of `lost` (sanitizeSheet's record) that can change what an evaluation of the sheet
 * reports: everything but a descriptive key (DESCRIPTIVE_KEYS). A check, a given, a parameter or
 * any of its fields, a range end, a block, a wiring key, the polarity, and a key this build does
 * not know at all are all in it: a dropped one can turn a verdict around, so the panel declines
 * to give one until the user evaluates without them.
 */
export function verdictLoss(lost: readonly string[]): string[] {
  return lost.filter((path) => !DESCRIPTIVE_KEYS.has(path.slice(path.lastIndexOf('.') + 1)));
}

/** What a sheet panel whose stored document could not be restored holds in its place: nothing to
 *  read or evaluate. The panel opens refused with the reason (Panel.sheetLost). */
export const UNRESTORED_SHEET: SheetDoc = {
  title: '',
  polarity: 'n',
  params: [],
  equations: [],
  checks: [],
};

/** The dashboard as it is written to storage: a sheet panel restored with a loss writes back the
 *  document as it was stored (Panel.sheetStored), not the restored copy, until the user edits it.
 *  The sheet files are not in it, because a build that doesn't know them would save the layout back
 *  without them. They are stored by themselves (persistedFiles). */
export function persistedDashboard(d: Dashboard): Dashboard {
  const asStored = (p: Panel): Panel => {
    if (!p.sheetLost) return p;
    const { sheetStored, sheetLost: _lost, ...rest } = p;
    return { ...rest, sheet: sheetStored as SheetDoc };
  };
  const documents = d.sheets.filter((p) => !p.file);
  return {
    ...d,
    tabs: d.tabs.map((t) => ({ ...t, panels: t.panels.map(asStored) })),
    sheets: documents.map(asStored),
    activeSheet: Math.max(0, documents.indexOf(d.sheets[d.activeSheet])),
  };
}

/** A sheet file as it is stored: its panel, its place among the sheets, and whether it is the one that
 *  is shown. */
interface StoredFile {
  readonly at: number;
  readonly isShown: boolean;
  readonly panel: Panel;
}

/** The sheet files of the dashboard as they are written to storage. */
export const persistedFiles = (d: Dashboard): StoredFile[] =>
  d.sheets.flatMap((panel, at) =>
    panel.file ? [{ at, isShown: at === d.activeSheet, panel }] : [],
  );

/** A stored layout with the stored sheet files in their places. Neither is checked here: the whole
 *  goes through sanitizeDashboard. */
export function withStoredFiles(layout: unknown, files: unknown): unknown {
  if (!layout || typeof layout !== 'object' || !Array.isArray(files)) return layout;
  const { sheets: documents, activeSheet } = layout as { sheets?: unknown; activeSheet?: unknown };
  const sheets: unknown[] = Array.isArray(documents) ? [...documents] : [];
  let shown = sheets[Number(activeSheet)];
  for (const stored of files as (Partial<StoredFile> | null)[]) {
    sheets.splice(typeof stored?.at === 'number' ? stored.at : sheets.length, 0, stored?.panel);
    if (stored?.isShown) shown = stored.panel;
  }
  return { ...layout, sheets, activeSheet: sheets.indexOf(shown) };
}

/**
 * Coerce an untrusted parsed object (e.g. a saved layout from localStorage) into a
 * valid Dashboard, or null if it isn't salvageable (caller falls back to the preset). Nothing
 * here depends on the device: a family or sweep axis the active device does not sweep is kept as
 * stored — the panel draws one curve and the bench sweeps vgs there, each saying so — so a device
 * swap does not erase the choice. Cols clamp to 1..4; ids/render/activeTab are normalized.
 * Expressions are kept verbatim — an unresolvable one surfaces as a per-panel error, never a
 * silent drop of the user's work.
 * Every tab and panel this pass cannot carry, a render it does not know and any part of the corner
 * selection it cannot read are recorded in `lost` (a sheet's own losses stay on its panel, see
 * restoredSheet), so a restore that loses them can keep the stored layout instead of saving
 * over it.
 */
export function sanitizeDashboard(
  d: unknown,
  lost?: string[],
  context: RestoreContext = {},
): Dashboard | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as Record<string, unknown>;
  if (!Array.isArray(o.tabs)) {
    lost?.push('tabs');
    return null;
  }
  const str = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
  const tabs: Tab[] = [];
  const migrating = o.corners === undefined;
  const befores: CornersBefore[] = [];
  /** One stored panel, re-validated, or `undefined` (recorded in `lost`) when it cannot be read. */
  const panelOf = (p: unknown, at: string): Panel | undefined => {
    if (!p || typeof p !== 'object') {
      lost?.push(at);
      return undefined;
    }
    const pp = p as Record<string, unknown>;
    if (typeof pp.xExpr !== 'string' || typeof pp.yExpr !== 'string') {
      lost?.push(at);
      return undefined;
    }
    // A render this build does not know becomes a chart, and a chart carries no sheet: that is
    // a loss, said like one.
    if (pp.render !== undefined && !['chart', 'table', 'sheet'].includes(pp.render as string))
      lost?.push(`${at}.render`);
    const legend = sanitizeLegend(pp.legend);
    const slots = sanitizeSlots(pp.slots);
    const render = pp.render === 'table' ? 'table' : pp.render === 'sheet' ? 'sheet' : 'chart';
    if (pp.file !== undefined && !isSheetFile(pp.file)) {
      lost?.push(`${at}.file`);
      return undefined;
    }
    const file = render === 'sheet' ? pp.file : undefined;
    const kept = file ? sanitizeKept(pp.kept, `${at}.kept`, lost) : [];
    const restored: ReturnType<typeof restoredSheet> =
      render === 'sheet' && !file ? restoredSheet(pp) : {};
    const { sheet, sheetStored, sheetLost } = restored;
    const sheetSweep =
      render === 'sheet' && typeof pp.sheetSweep === 'string' ? pp.sheetSweep : undefined;
    const sheetSweep2 =
      render === 'sheet' && typeof pp.sheetSweep2 === 'string' ? pp.sheetSweep2 : undefined;
    // The old per-panel corner fields are read once into the bench's selection
    // (migratedCorners) and into what the panel ran then, which it reports beside the selection.
    let cornersBefore: CornersBefore | undefined;
    if (render === 'sheet' && migrating) {
      cornersBefore = cornersBeforeOf(pp, context.active);
      befores.push(cornersBefore);
    } else if (render === 'sheet' && pp.cornersBefore !== undefined) {
      cornersBefore = sanitizeCornersBefore(pp.cornersBefore);
      if (!cornersBefore) lost?.push(`${at}.cornersBefore`);
    }
    return {
      id: str(pp.id, uid()),
      xExpr: pp.xExpr,
      yExpr: pp.yExpr,
      // Kept as stored even where this device does not sweep it: the panel draws one curve
      // there and says so, and a swap back to a device that does finds the choice intact.
      family: typeof pp.family === 'string' ? pp.family : '',
      render,
      ...(pp.xScale === 'log' || pp.xScale === 'lin' ? { xScale: pp.xScale } : {}),
      ...(pp.yScale === 'log' || pp.yScale === 'lin' ? { yScale: pp.yScale } : {}),
      ...(legend ? { legend } : {}),
      ...(slots ? { slots } : {}),
      ...(file ? { file } : {}),
      ...(kept.length ? { kept } : {}),
      ...(sheet ? { sheet } : {}),
      ...(sheetLost ? { sheetStored, sheetLost } : {}),
      ...(sheetSweep ? { sheetSweep } : {}),
      ...(sheetSweep2 ? { sheetSweep2 } : {}),
      ...(cornersBefore ? { cornersBefore } : {}),
      ...(pp.auto === true ? { auto: true } : {}),
    };
  };
  const fromTabs: Panel[] = [];
  for (const [ti, t] of o.tabs.entries()) {
    if (!t || typeof t !== 'object' || !Array.isArray((t as Record<string, unknown>).panels)) {
      lost?.push(`tabs[${ti}]`);
      continue;
    }
    const tt = t as Record<string, unknown>;
    const panels: Panel[] = [];
    for (const [pi, p] of (tt.panels as unknown[]).entries()) {
      const panel = panelOf(p, `tabs[${ti}].panels[${pi}]`);
      // A sheet panel stored in a tab moves to the bench's sheets, in tab order.
      if (panel?.render === 'sheet') fromTabs.push(panel);
      else if (panel) panels.push(panel);
    }
    const lengths = sanitizeLengths(tt.lengths, panels);
    // A column count an earlier build stored is not read: the columns follow the window width.
    tabs.push({
      id: str(tt.id, uid()),
      name: str(tt.name, 'Tab'),
      panels,
      ...(lengths ? { lengths } : {}),
      ...(tt.auto === true ? { auto: true } : {}),
    });
  }
  if (tabs.length === 0) return null;
  // The bench's own sheets, then any a layout stored in its tabs. Anything in the list that is not
  // a sheet panel cannot be one here, and is said like a loss.
  const sheets: Panel[] = [];
  if (o.sheets !== undefined && !Array.isArray(o.sheets)) lost?.push('sheets');
  // The shown sheet stays the same one where a sheet before it can't be read.
  let shown = o.activeSheet;
  for (const [si, p] of (Array.isArray(o.sheets) ? o.sheets : []).entries()) {
    if (si === o.activeSheet) shown = sheets.length;
    const panel = panelOf(p, `sheets[${si}]`);
    // A panel that is not a sheet has no place in the list. An unknown render was recorded by
    // panelOf already; a chart or a table is said here.
    const render = (p as { render?: unknown } | null)?.render;
    const known = render === undefined || render === 'chart' || render === 'table';
    if (panel?.render === 'sheet') sheets.push(panel);
    else if (panel && known) lost?.push(`sheets[${si}].render`);
  }
  sheets.push(...fromTabs);
  const at = o.activeTab;
  return {
    tabs,
    activeTab: typeof at === 'number' && at >= 0 && at < tabs.length ? Math.floor(at) : 0,
    sheets,
    activeSheet:
      typeof shown === 'number' && shown >= 0 && shown < sheets.length ? Math.floor(shown) : 0,
    // A layout stored before sheets had their own view opens on them where it moved some there. One left
    // on the view that sized a transistor (`sizer`) opens on the Viewer, which does that.
    ...(typeof o.view === 'string' && ['viewer', 'sizer', 'sheets', 'picker'].includes(o.view)
      ? { view: o.view === 'sizer' ? 'viewer' : (o.view as Dashboard['view']) }
      : fromTabs.length
        ? { view: 'sheets' as const }
        : {}),
    // Kept like a family: the bench sweeps vgs where the device lacks it, and says so.
    sweep: typeof o.sweep === 'string' && o.sweep ? o.sweep : SWEEP_AXIS,
    // A bench stored before the selection existed takes it from its sheet panels; that is a
    // reading of what was stored, not a loss, beyond the panel fields recorded above.
    corners: migrating ? migratedCorners(befores, context) : sanitizeCorners(o.corners, lost),
  };
}
