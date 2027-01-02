// Characterized devices: one logical device characterized at several (corner, temperature)
// conditions, and the single transition that evaluates a design sheet at exactly one of them.
//
// Two rules shape everything here.
//
// Identity lives in the DATA. A device is derived from the headers its tables carry — process
// namespace, device name, declared polarity — never minted, remembered, or assigned by a bench.
// The derivation reads the loaded set as a whole: an under-declared header resolves against the
// declared ones loaded beside it (see groupDevices), so the same blank-header file can land in
// a blank device on one bench and beside its declared siblings on another — but on any given
// bench the result is a pure function of the loaded headers. A wrong grouping is corrected by
// fixing the file rather than by a click, and there is no membership lifecycle to migrate or
// orphan.
//
// One run, one condition key. Every evaluation first fixes exactly one ConditionKey and projects
// the primary AND every explicitly bound child to that same key. A child device's own nominal
// never substitutes a different key inside a run, because a verdict assembled from a tt@27
// input pair and a tt@85 tail describes a chip that does not exist. When any required device
// has no usable table at the key, the run is NOT EVALUATED, which is an outcome of its own. It is never
// read as a circuit with no operating point.
//
// One design across the conditions. A set of conditions is one question about ONE design: it is
// sized once, at the base condition, and every other condition is asked about that same
// hardware — the widths and lengths the base run produced, its currents, and the gate biases it
// needed — with only the operating point re-settled (see sizedDesign). A run that re-sized the
// design at each condition would describe one chip per corner; only one of them is built.
//
// The design gets one verdict at every point where it is promised to work: each condition, at its centre
// and at each end of the sheet's operating range. The points are counted by their verdicts, and the ones
// that were not run are counted apart.
//
// Pure; zero DOM. Corner is categorical: nothing here interpolates, resamples, clips, or
// merges tables across corners.

import type {
  AnyTable,
  ConditionDimension,
  ConditionKey,
  DeviceTable,
  OutsideTable,
  QAWarning,
  TableId,
} from '../types';
import { DEFAULT_TEMP_C } from '../constants';
import { UNIT_SPACE } from '../units';
import { byFinger, fingerName, isSameFinger, type FingerTables } from '../finger';

export type { ConditionDimension, ConditionKey, ConditionValue } from '../types';
export {
  DEFAULT_DIMENSIONS,
  conditionKeyId,
  conditionPart,
  conditionPartText,
  conditionKeyOf,
  temperatureText,
  CONDITION_SEP,
  conditionOf,
  dimensionName,
  sameCondition,
  sanitizeConditionKey,
  tableTempC,
  valueIn,
  withCondition,
  withDevice,
  extraScalar,
  type WithConditionResult,
} from '../condition';
export {
  byFinger,
  fingerName,
  fingerPart,
  fingerText,
  fingerWidthOf,
  isSameFinger,
  type FingerTables,
} from '../finger';
import {
  DEFAULT_DIMENSIONS,
  conditionKeyId,
  conditionKeyOf,
  conditionOf,
  dimensionName,
  extraScalar,
  isTableId,
  sameCondition,
  temperatureText,
  valueIn,
  CONDITION_SEP,
} from '../condition';
import type {
  CheckKind,
  CheckMargin,
  CheckResult,
  CheckStatus,
  DeviceHeadroom,
  HeadroomPoint,
  NamedMargin,
  Region,
  BindingNamer,
  DeviceResolver,
  NodesReport,
  RunOptions,
  SheetBlockReport,
  RangeEndReport,
  SheetResult,
  SheetSweep,
  Settings,
  SweepOptions,
  SweepSample,
  DesignVerdict,
  Verdict,
  VerdictOver,
} from '../sheet';
import {
  SWEEP_POINTS,
  bindingCheck,
  clampMargin,
  hasOneSolution,
  headroomOver,
  limitingCheck,
  marginOf,
  tightestRequirement,
  outsideIn,
  rangeEndFinished,
  sweepOf,
  sweepable,
  voltsOf,
  withEnds,
  withParams,
  withoutRange,
  validateSheet,
  withCheck,
  pointCheckResults,
  type TreeChecks,
} from '../sheet';
import { pointedAt } from '../sheet/describe';
import { endsLeftOut, withValidation } from '../sheet/items';
import { treeOf } from '../sheet/structure';
import { withoutWidths } from '../sheet/widths';
import {
  withFound,
  PATH_SEP,
  blockPath,
  isHardCheck,
  nameIn,
  rangePoints,
  type CornerKey,
  type RangePoint,
} from '../sheet/types';
import {
  hasDesign,
  isWithinTableError,
  stopOf,
  incompleteOn,
  isComplete,
  marginReadable,
  type FailsData,
  type Item,
  type ItemRef,
  type MissedRequirement,
  type Cause,
  type SampleStop,
  type UnresolvedDevice,
} from '../sheet/states';
import type { WithNearPoint } from '../sheet/severalanswers';
import type { Fit, Fits } from '../sheet/chosen';
import { bestFit, pointsOf as sheetPoints, withMissesOpen, type JudgedPoint } from '../sheet/fits';
import { isOfDesign, verdictOver, type PointChecked } from '../sheet/verdict';
import { notCalculated, withFindings } from '../sheet/items';
import {
  comparedVerdict,
  comparedWithTable,
  errorsOfDesign,
  type ErrorsOfPoint,
} from '../sheet/borderline';
import {
  sizedDesign,
  withNominalRange,
  type HoldOptions,
  type SizedHardware,
} from '../sheet/sized';
import { holdDesign, type HeldDesign } from '../sheet/held';
import { unwalkedReport } from '../sheet/wiring';
import {
  fitsOf,
  loadedFingers,
  solvedBeside,
  tableWarnings,
  withLengthNotes,
  whyUnmeasured,
  type EvaluateOptions,
} from '../sheet/eval';
import { bindDeclaredPolarity } from '../sheet/polarity';
import {
  devicesOf,
  fingerProblem,
  namedBindings,
  tablesAsked,
  type NamedBinding,
} from '../sheet/devices';
import { fingerChoices, fingerOf, withFingers } from '../sheet/fingers';
import { type LinedSheet } from '../sheet/lines';

// --- condition identity --------------------------------------------------------

const isTable = (of: TableId | ConditionKey | AnyTable): of is AnyTable =>
  'grid' in of && typeof of.grid === 'object' && of.grid !== null;

/**
 * The condition as a designer writes it: source spelling preserved, and the temperature elided at
 * the 27 °C default so the common case reads `tt`, not `tt@27`. Dimensions other than the corner
 * and the temperature follow as `name value` (`tt@125, vdd 1.62`). Accepts a table, a table's
 * identity or a bare key, so a selected condition with no table loaded still labels.
 *
 * A table also brings its record of what its file did not declare (TableMeta.filled). A field
 * filled in is marked, never elided: a temperature taken as the default reads `tt@27 °C
 * (assumed)` and a corner taken as `tt` reads `tt (assumed)`, so a label never presents a
 * default as a declaration. Label a table by the table, not by its `id`, wherever one is at hand.
 */
export function conditionLabel(of: TableId | ConditionKey | AnyTable): string {
  return labelOf(of, false);
}

/**
 * A condition as a reader reads it, for text shown on screen or in a message: conditionLabel's
 * content, with the corner and the temperature set apart and the temperature written as a
 * temperature — `ss · −40 °C`, `tt · 125 °C, vdd 1.62`, `tt`. conditionLabel stays the key that
 * attributes, stored selections and scripts compare; this one is never compared.
 */
export function conditionText(of: TableId | ConditionKey | AnyTable): string {
  return labelOf(of, true);
}

/** conditionLabel, or with `shown` conditionText. */
function labelOf(of: TableId | ConditionKey | AnyTable, shown: boolean): string {
  const table = isTable(of) ? of : undefined;
  const cond: ConditionKey = isTable(of)
    ? conditionOf(of.id)
    : isTableId(of)
      ? conditionOf(of)
      : (of as ConditionKey);
  const filled = table?.meta.filled ?? [];
  const cornerV = valueIn(cond, 'corner');
  const tempV = valueIn(cond, 'temp');
  const corner = cornerV === undefined ? undefined : String(cornerV).trim();
  const noCorner = corner !== undefined && filled.includes('corner');
  const noTemp = tempV !== undefined && filled.includes('temp');
  // The temperature with its unit: as a reader reads it when shown, else as the key spells it.
  const withUnit = shown ? temperatureText(tempV ?? '') : `${tempV} °C`;
  const at = shown ? CONDITION_SEP : '@';
  let head: string;
  if (corner === undefined)
    head = tempV === undefined ? '' : `${withUnit}${noTemp ? ' (assumed)' : ''}`;
  else if (tempV === undefined) head = noCorner ? `${corner} (assumed)` : corner;
  else if (noTemp)
    head = `${corner}${at}${withUnit} (${noCorner ? 'corner and temperature assumed' : 'assumed'})`;
  else {
    const named = noCorner ? `${corner} (assumed)` : corner;
    head = tempV === DEFAULT_TEMP_C ? named : `${named}${at}${shown ? withUnit : tempV}`;
  }
  const rest = Object.entries(cond)
    .filter(([n]) => dimensionName(n) !== 'corner' && dimensionName(n) !== 'temp')
    .map(([n, v]) => {
      const name = n.trim();
      const assumed = filled.includes(name) || filled.includes(dimensionName(n));
      const value = typeof v === 'string' ? v.trim() : v;
      return `${name}${shown ? UNIT_SPACE : ' '}${value}${assumed ? ' (assumed)' : ''}`;
    });
  return [head, ...rest].filter((p) => p !== '').join(', ');
}

/** A condition of `device` labelled with what its table's file did not declare (conditionLabel):
 *  the member at `key` supplies the record. A key no member answers to labels bare. */
export function conditionLabelIn(
  device: CharacterizedDevice | undefined,
  key: ConditionKey,
): string {
  return labelOf(memberOr(device, key), false);
}

/** conditionLabelIn as a reader reads it (conditionText). */
export function conditionTextIn(
  device: CharacterizedDevice | undefined,
  key: ConditionKey,
): string {
  return labelOf(memberOr(device, key), true);
}

/** The table of `device` at `key`, whose record says what its file declared; else the key. */
function memberOr(
  device: CharacterizedDevice | undefined,
  key: ConditionKey,
): AnyTable | ConditionKey {
  const at = conditionKeyOf(key);
  return device?.conditions.find((t) => sameCondition(conditionKeyOf(t.id), at)) ?? key;
}

// --- device identity ---------------------------------------------------------

/** Declared channel type, or `unknown` when no table said. Unknown never claims to separate:
 *  two undeclared tables of the same name group together, because refusing to guess is not the
 *  same as knowing they differ. */
export type DevicePolarity = 'n' | 'p' | 'unknown';

/** The table's process namespace as supplied, or `''` when it declares none. Falls back to the
 *  legacy `extra` entry so a table stored before `# pdk:` was promoted groups with a freshly
 *  imported copy of the same file instead of forming a second, blank-namespace device. */
export function pdkOf(t: Pick<AnyTable, 'meta'>): string {
  const declared = t.meta.pdk ?? extraScalar(t, 'pdk');
  return declared === undefined ? '' : String(declared).trim();
}

/** The grouping tuple: process namespace, device name, declared polarity — all normalized, so
 *  case and surrounding space never split one device into two. */
function deviceKeyOf(t: Pick<AnyTable, 'id' | 'meta'>): [string, string, DevicePolarity] {
  return [
    pdkOf(t).toLowerCase(),
    t.id.device.trim().toLowerCase(),
    t.meta.polarity?.device ?? 'unknown',
  ];
}

/** The identity THIS TABLE's own headers declare: the canonical serialization of its grouping
 *  tuple. Purely derived — the same headers always produce the same value, on any machine and
 *  after any recharacterization. What a stored binding names is `CharacterizedDevice.deviceUid`, the
 *  bench-RESOLVED form of this (an under-declared table may sit in a more-declared device);
 *  the bench's resolver aliases each member's own value here to its device so bindings written
 *  before such a merge keep resolving. */
export function deviceUidOf(t: AnyTable): string {
  const [pdk, device, polarity] = deviceKeyOf(t);
  return deviceUidFrom({ pdk, device, polarity });
}

/** The identity a device with this tuple would carry — the serialization `deviceUidOf` writes,
 *  for a caller that must name a device no loaded table declares (a binding to the counterpart a
 *  process does not hold). The tuple is taken as normalized. */
export function deviceUidFrom(id: DeviceIdentity): string {
  return JSON.stringify([id.pdk, id.device, id.polarity]);
}

/** The grouping tuple a device identity was built from. */
export interface DeviceIdentity {
  /** Process namespace, normalized; `''` when the tables declared none. */
  readonly pdk: string;
  /** Device name, normalized — the grouping spelling, not a member's display spelling. */
  readonly device: string;
  readonly polarity: DevicePolarity;
}

/** Read a `deviceUid` back into the tuple it serializes, or `undefined` when the string is not
 *  one. The inverse lives beside `deviceUidOf` so the serialization has a single owner: a caller
 *  that must show what an identity NAMES while no member of it is loaded — there is no device
 *  object to read a display name off — asks here instead of destructuring the JSON by position,
 *  which would mislabel silently if the tuple ever grew or was reordered. */
export function deviceIdentityOf(uid: string): DeviceIdentity | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(uid);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const [pdk, device, polarity] = parsed as unknown[];
  if (typeof pdk !== 'string' || typeof device !== 'string') return undefined;
  return {
    pdk,
    device,
    polarity: polarity === 'n' || polarity === 'p' ? polarity : 'unknown',
  };
}

/**
 * One logical device: every loaded table that shares its identity, by condition and by finger width
 * (fingerWidthOf). One condition holds one table for each finger width.
 */
export interface CharacterizedDevice {
  /** The bench-resolved grouping key (process namespace, device name, polarity). Usually every
   *  member's own `deviceUidOf`; blanker members that joined a declared sibling carry the
   *  declared identity (see `groupDevices`). */
  readonly deviceUid: string;
  /** The device name in its source spelling, for display. */
  readonly device: string;
  /** Members in load order. */
  readonly conditions: readonly AnyTable[];
  /** The conditions the device holds, in load order, once each. A condition several members claim
   *  appears once: every mode that offers it offers the condition rather than the tables. */
  readonly keys: readonly ConditionKey[];
  /** Conditions claimed by more than one member of one finger width. No table of that width projects
   *  at these: load order is not a choice between two characterizations, so an ambiguous condition
   *  refuses until the bench removes one or replaces it explicitly. */
  readonly duplicates: readonly ConditionKey[];
  /** The condition a run means by "nominal", or `undefined` when nothing designates one. It holds for
   *  every finger width of the device. */
  readonly nominal: ConditionKey | undefined;
  /** Where `nominal` came from: `auto` (the fill rule: by default tt nearest 27 °C), `designated` (a bench choice that
   *  resolved), `unresolved` (a bench choice of a condition that no loaded member has — the
   *  auto rule is deliberately NOT reapplied, so a stale designation stays visible instead of
   *  silently sliding to another corner), or `none` (no rule produced one). */
  readonly nominalSource: 'auto' | 'designated' | 'unresolved' | 'none';
  /** Which way an `unresolved` designation is unusable, because the two are repaired
   *  differently: no table is loaded at the condition (`absent` — designate another), or more
   *  than one table of each finger width claims it (`ambiguous` — remove all but one of them).
   *  Absent unless `nominalSource` is `unresolved`. */
  readonly unresolvedNominal?: 'absent' | 'ambiguous';
  /** Where the nominal rule (a designation, or the automatic rule) lands on a condition that more
   *  than one table claims: that condition. No table there is nominal, but a design asked about
   *  the nominal condition is still sized there, and the engine says which device and its fix
   *  (see runPrepared), rather than nothing being asked. */
  readonly ambiguousAt?: ConditionKey;
  /** On an automatic nominal, the dimensions of its condition that its file did not declare
   *  (TableMeta.filled): by default its corner taken as `tt`, its temperature as 27 °C. Set only
   *  when no member of the device declares its condition, because a filled-in condition never
   *  wins the automatic rule over a declared one — so a nominal that rests on a default says so. */
  readonly nominalAssumed?: readonly string[];
  /** Members the automatic rule passed over because their condition was filled in while another
   *  member declares its own: a headerless file reads as tt at 27 °C, which would otherwise be
   *  the rule's first pick, so a bench that has no nominal — or a different one — says which
   *  table was set aside and why. Set only when the automatic rule ran and one was set aside. */
  readonly nominalPassedOver?: readonly AnyTable[];
}

export interface GroupDevicesOptions {
  /** deviceUid → the condition that the bench designates nominal. One that no table of the device
   *  has reads as an unresolved designation rather than as no designation at all. */
  readonly nominalByDevice?: ReadonlyMap<string, ConditionKey>;
  /** The condition dimensions whose fills the automatic nominal reads; DEFAULT_DIMENSIONS when
   *  absent. */
  readonly dimensions?: readonly ConditionDimension[];
}

/**
 * Group loaded tables into devices, preserving load order both between and within devices.
 *
 * Under-declared headers resolve against the declared ones on the bench before bucketing:
 * "undeclared never separates" has to hold against DECLARED tables too, or re-exporting one
 * corner with newly stamped `# pdk:` / `# polarity:` headers silently splits it away from the
 * older corners of the same device — the ordinary upgrade path, not an edge case. A blank
 * namespace or an unknown polarity therefore joins the unique declared candidate for the same
 * device name, and stays its own device only when several candidates would make the join a
 * guess (that remainder is what `validateDevices` warns about). The resulting device carries
 * the declared identity, so `CharacterizedDevice.deviceUid` is the bench-resolved key — a member's
 * own `deviceUidOf` may be blanker.
 */
export function groupDevices(
  tables: readonly AnyTable[],
  opts?: GroupDevicesOptions,
): CharacterizedDevice[] {
  const members = new Map<string, AnyTable[]>();
  for (const [i, uid] of groupedUids(tables).entries()) {
    const list = members.get(uid);
    if (list) list.push(tables[i]);
    else members.set(uid, [tables[i]]);
  }
  return [...members].map(([uid, conditions]) => buildDevice(uid, conditions, opts));
}

/** The `CharacterizedDevice.deviceUid` that each of some tables has when they are grouped together
 *  (groupDevices). It reads only who a table is, so a table whose file is not read yet can be among them. */
export function groupedUids(tables: readonly Pick<AnyTable, 'id' | 'meta'>[]): string[] {
  const raw = tables.map(deviceKeyOf);

  // Declared namespaces per device name; a blank one joins the sole candidate.
  const pdksByName = new Map<string, Set<string>>();
  for (const [pdk, name] of raw) {
    if (!pdk) continue;
    const set = pdksByName.get(name) ?? new Set<string>();
    set.add(pdk);
    pdksByName.set(name, set);
  }
  const effPdk = ([pdk, name]: readonly [string, string, DevicePolarity]): string => {
    if (pdk) return pdk;
    const declared = pdksByName.get(name);
    return declared?.size === 1 ? [...declared][0] : '';
  };

  // Declared polarities per (resolved namespace, name); unknown joins the sole candidate —
  // it never bridges n and p, since two candidates leave it unresolved.
  const polsByGroup = new Map<string, Set<DevicePolarity>>();
  for (const k of raw) {
    if (k[2] === 'unknown') continue;
    const group = JSON.stringify([effPdk(k), k[1]]);
    const set = polsByGroup.get(group) ?? new Set<DevicePolarity>();
    set.add(k[2]);
    polsByGroup.set(group, set);
  }
  return raw.map((k) => {
    const pdk = effPdk(k);
    const pols = polsByGroup.get(JSON.stringify([pdk, k[1]]));
    const pol = k[2] !== 'unknown' ? k[2] : pols?.size === 1 ? [...pols][0] : 'unknown';
    return JSON.stringify([pdk, k[1], pol]);
  });
}

function buildDevice(
  deviceUid: string,
  conditions: AnyTable[],
  opts: GroupDevicesOptions | undefined,
): CharacterizedDevice {
  const keys = distinctKeys(conditions);
  const duplicates = keys.filter((key) =>
    byFinger(conditions).some(({ tables }) => tablesAt(tables, key).length > 1),
  );
  return {
    deviceUid,
    device: conditions[0]?.id.device ?? '',
    conditions,
    keys,
    duplicates,
    ...designate(conditions, keys, deviceUid, opts),
  };
}

/** The conditions of some tables in their order, once each. */
const distinctKeys = (tables: readonly AnyTable[]): ConditionKey[] =>
  tables
    .map((t) => conditionKeyOf(t.id))
    .filter((key, i, all) => all.findIndex((k) => sameCondition(k, key)) === i);

const tablesAt = (tables: readonly AnyTable[], key: ConditionKey): AnyTable[] =>
  tables.filter((t) => sameCondition(conditionKeyOf(t.id), key));

/** Whether a run can read a table at `key`: some finger width has one table there, and not several. */
const isUsable = (tables: readonly AnyTable[], key: ConditionKey): boolean =>
  byFinger(tables).some((of) => tablesAt(of.tables, key).length === 1);

/** The dimensions of a table's condition its file did not declare (TableMeta.filled). */
const assumedCondition = (t: AnyTable): string[] => {
  const names = Object.keys(conditionKeyOf(t.id));
  return (t.meta.filled ?? []).filter((f) => f !== 'device' && names.includes(dimensionName(f)));
};

/** The nominal rule: a bench designation if there is one, else a sole condition speaking for
 *  itself, else the condition that sits at every dimension's fill — by default tt closest to 27 °C
 *  (fillCondition). Every ambiguity — two tt temperatures equidistant from 27, or two tables of one
 *  finger width claiming the winning condition — yields no designation rather than a load-order
 *  winner, because which characterization is nominal is a statement about the bench, not about which
 *  file arrived first. A designation that lands on a condition at which no finger width has a single
 *  table is unusable the same way a vanished one is: every projection there refuses, so it reads as
 *  unresolved rather than advertising a nominal no run can use.
 *
 *  The automatic rule reads DECLARED conditions only while the device has any: a file that
 *  declares no corner is `tt`, and one that declares no temperature is at 27 °C, by default
 *  rather than by statement, so such a member never wins over a declared one — with a declared
 *  `ss` beside it, the device has no automatic nominal at all. Only a device whose every member
 *  fills its condition in reads them, and its nominal then says which fields were assumed. */
function designate(
  conditions: readonly AnyTable[],
  keys: readonly ConditionKey[],
  deviceUid: string,
  opts: GroupDevicesOptions | undefined,
): Pick<
  CharacterizedDevice,
  | 'nominal'
  | 'nominalSource'
  | 'unresolvedNominal'
  | 'nominalAssumed'
  | 'nominalPassedOver'
  | 'ambiguousAt'
> {
  const wanted = opts?.nominalByDevice?.get(deviceUid);
  if (wanted !== undefined) {
    const key = keys.find((k) => sameCondition(k, wanted));
    if (!key)
      return { nominal: undefined, nominalSource: 'unresolved', unresolvedNominal: 'absent' };
    if (!isUsable(conditions, key))
      return {
        nominal: undefined,
        nominalSource: 'unresolved',
        unresolvedNominal: 'ambiguous',
        ambiguousAt: key,
      };
    return { nominal: key, nominalSource: 'designated' };
  }
  const fills = (opts?.dimensions ?? DEFAULT_DIMENSIONS).filter((d) => d.fill !== undefined);
  const declared = conditions.filter((t) => assumedCondition(t).length === 0);
  const pool = declared.length ? declared : conditions;
  // Set aside: the filled-in members the rule would have read, had it read them.
  const isSole = keys.length === 1 && isUsable(conditions, keys[0]);
  const setAside =
    declared.length && !isSole
      ? conditions.filter((t) => !declared.includes(t) && atTextFills(conditionKeyOf(t.id), fills))
      : [];
  const passed = setAside.length ? { nominalPassedOver: setAside } : {};
  // The rule is asked of each condition once: where it lands on one that more than one table of
  // each finger width claims, that is where a nominal design is sized.
  const asked = distinctKeys(pool);
  const [sole, ...others] = asked;
  const key = isSole
    ? keys[0]
    : fills.length
      ? fillCondition(asked, fills)
      : others.length
        ? undefined
        : sole;
  if (key === undefined) return { nominal: undefined, nominalSource: 'none', ...passed };
  if (!isSole && !isUsable(pool, key))
    return { nominal: undefined, nominalSource: 'none', ambiguousAt: key, ...passed };
  // A condition that its files did not declare says so (CharacterizedDevice.nominalAssumed).
  const assumed = assumedCondition(tablesAt(pool, key)[0]);
  return {
    nominal: key,
    nominalSource: 'auto',
    ...(assumed.length ? { nominalAssumed: assumed } : {}),
    ...passed,
  };
}

/** Whether a condition holds every text dimension's fill (by default: its corner is tt). */
const atTextFills = (key: ConditionKey, fills: readonly ConditionDimension[]): boolean =>
  fills.every(
    (d) => typeof d.fill !== 'string' || key[dimensionName(d.name)] === d.fill.trim().toLowerCase(),
  );

/** The single condition at every dimension's fill, dimension by dimension in order: a text
 *  dimension keeps the conditions whose value is its fill, a number dimension those closest to its
 *  fill (a missing or non-finite value never is). `undefined` unless exactly one is left, as for an
 *  exact straddle (17 and 37 around 27). */
function fillCondition(
  pool: readonly ConditionKey[],
  fills: readonly ConditionDimension[],
): ConditionKey | undefined {
  let left = pool.filter((key) => atTextFills(key, fills));
  for (const d of fills) {
    if (typeof d.fill !== 'number') continue;
    const name = dimensionName(d.name);
    const fill = d.fill;
    const dist = (key: ConditionKey): number => {
      const v = key[name];
      return typeof v === 'number' ? Math.abs(v - fill) : NaN;
    };
    const best = Math.min(...left.map(dist).filter(Number.isFinite));
    left = left.filter((key) => dist(key) === best);
  }
  return left.length === 1 ? left[0] : undefined;
}

/** The finger widths [m] that a device has tables for, the narrowest first. */
export const fingersOf = (f: CharacterizedDevice): number[] =>
  byFinger(f.conditions).flatMap(({ width }) => width ?? []);

/** The tables of a device that a transistor with fingers of `width` [m] reads, or of the only finger
 *  width there is where `width` is not stated. Undefined where there are several, or none of that
 *  width: another width is never read in its place. */
function atFinger(f: CharacterizedDevice, width: number | undefined): FingerTables | undefined {
  const all = byFinger(f.conditions);
  const [only, ...others] = all;
  // Tables that state no width are no other one. They are sized on nowhere, and that says why.
  if (width === undefined || (only?.width === undefined && !others.length))
    return others.length ? undefined : only;
  return all.find((of) => of.width !== undefined && isSameFinger(of.width, width));
}

/** The device's unique table at one condition, for a transistor with fingers of `width` [m]
 *  (undefined where it states none) — the ONE projection rule. `undefined` when no table of that
 *  width claims the condition AND when several do: neither an ambiguous condition nor an open finger
 *  width ever resolves to a winner, here or anywhere else. */
export function tableAt(
  f: CharacterizedDevice,
  key: ConditionKey,
  width: number | undefined,
): AnyTable | undefined {
  const [only, ...others] = tablesAt(atFinger(f, width)?.tables ?? [], key);
  return others.length ? undefined : only;
}

/** `t` for an evaluation. Every table that the engine sizes on comes through here, so an evaluation
 *  that asks for a table without its values stops with the name of that table. */
export function valuesOf(t: AnyTable): DeviceTable;
export function valuesOf(t: AnyTable | undefined): DeviceTable | undefined;
export function valuesOf(t: AnyTable | undefined): DeviceTable | undefined {
  if (t?.facts)
    throw new Error(`The values of ${t.id.device} at ${conditionLabel(t)} are not read.`);
  return t;
}

/** One table's swept-axis signature — the shape fact device QA and projection both compare.
 *  Conditions that disagree on it are not one device in any sense a sheet can rely on: a design
 *  that holds on one does not hold on the other. */
export function axisSignature(t: AnyTable): string {
  return t.grid.axes.map((a) => a.name).join(', ');
}

// --- the run transition ------------------------------------------------------

/** Who names the device of an issue: the transistors, by their paths. The device of the sheet itself has
 *  none. */
interface AskedBy {
  readonly transistors?: readonly string[];
}

/** Why a condition could not be evaluated. Kinds, not prose, so a UI can group and act on
 *  them: `absent-condition` and `ambiguous-condition` are fixed at the bench (import the missing
 *  corner, remove the duplicate), `invalid-sheet-or-ref` in the sheet, and
 *  `runtime-evaluation` reports an evaluation that started and did not complete.
 *  `incompatible-table` refuses a device whose members do not sweep the same axes: its
 *  conditions cannot serve one sheet interchangeably, so no condition of it projects until the
 *  imports agree — the same fact device QA reports as an error.
 *
 *  `no-design` says that there is no design to hold across conditions: the base condition was not
 *  evaluated, or several conditions were asked about and none is the base. */
export type ConditionIssueKind =
  | 'absent-condition'
  | 'ambiguous-condition'
  | 'incompatible-table'
  | 'finger-width'
  | 'invalid-sheet-or-ref'
  | 'runtime-evaluation'
  | 'no-design'
  | 'unrecorded-hold';

/**
 * Why a condition was not evaluated, as data. Its text is conditionIssueText's (./describe.ts).
 *  - `absent-condition`: a device the run needs is not there. `missing: 'device'` — a transistor names a
 *    device that is not loaded; `missing: 'condition'` — the device has no table at this condition.
 *    `transistors` is every transistor that names the device, by its path; the issue is said once.
 *  - `ambiguous-condition`: two or more tables of `device` claim this condition.
 *  - `incompatible-table`: the tables of `device` do not sweep the same axes, so none projects.
 *  - `finger-width`: the tables of `device` are for the finger widths `loaded` [m], and none is for
 *    `finger`; without `finger`, there are several and the blocks have none.
 *  - `invalid-sheet-or-ref`: validation found an error; `on` is the item it is on, in the item list
 *    the declined run carries (ConditionRun.items), the same list and cause the sheet shows.
 *  - `runtime-evaluation`: the run did not complete; `on` is the failed items whose number is not
 *    there (incompleteOn). Its text is the items' own.
 *  - `no-design`: there is no design to hold. `reason: 'no-base'` — several conditions are asked
 *    about and none is the one the design is sized at; `'no-design-at-base'` — the run at `base`,
 *    where the design is sized, gives no design (hasDesign); `on` is each item it rests on, the
 *    pointers a range end not calculated carries (notCalculated).
 *  - `unrecorded-hold`: the design run recorded no gate voltage to hold the levels `names` at.
 */
export type ConditionIssue =
  | ({
      readonly kind: 'absent-condition';
      readonly device: string;
      readonly missing: 'device' | 'condition';
    } & AskedBy)
  | ({
      readonly kind: 'ambiguous-condition';
      readonly device: string;
    } & AskedBy)
  | ({
      readonly kind: 'incompatible-table';
      readonly device: string;
    } & AskedBy)
  | ({
      readonly kind: 'finger-width';
      readonly device: string;
      readonly finger?: number;
      readonly loaded: readonly number[];
    } & AskedBy)
  | { readonly kind: 'invalid-sheet-or-ref'; readonly on: readonly ItemRef[] }
  | { readonly kind: 'runtime-evaluation'; readonly on: readonly ItemRef[] }
  | { readonly kind: 'no-design'; readonly reason: 'no-base' }
  | {
      readonly kind: 'no-design';
      readonly reason: 'no-design-at-base';
      readonly base: ConditionKey;
      readonly on: readonly ItemRef[];
    }
  | { readonly kind: 'unrecorded-hold'; readonly names: readonly ItemRef[] };

/** An item's reference, without its status. */
const refOf = (i: ItemRef): ItemRef => ({ kind: i.kind, path: i.path, name: i.name });

/** The items a run with no design rests on: the pointers of the list a range end not calculated
 *  carries (notCalculated), so the condition and the end name the same items. */
const designOn = (items: readonly Item[]): ItemRef[] =>
  notCalculated(items).flatMap((i) => (i.status === 'withheld' ? i.on.map(refOf) : []));

/** A value named with its block path (`stage1.V_out`) as the reference of its item. */
function valueRef(qualified: string): ItemRef {
  const parts = qualified.split('.');
  return { kind: 'value', path: parts.slice(0, -1), name: parts[parts.length - 1] };
}

/**
 * One compliance point: one condition, at the design's own operating point (the centre) or at
 * one end of the sheet's claimed operating range. Its verdict is the one a range end's report
 * carries (RangeEndReport.verdict), because it is the same question — what is this one design, held
 * fixed, here. A point with no verdict was not calculated.
 */
export interface CompliancePoint {
  /** The range end's name. Absent at the centre. */
  readonly rangeEnd?: string;
  /** At a range end, the end of each axis and its value there, in axis order (RangeEndReport.corner). */
  readonly corner?: CornerKey;
  /** The devices this point read beyond their tables (see OutsideTable): the same records the
   *  run's result carries. Absent where every device was read on its table. */
  readonly outside?: readonly OutsideTable[];
  /** What the design is at this point, from the run's items: SheetResult.designPoint at the centre,
   *  RangeEndReport.verdict at a range end. Absent where the engine calculated nothing here (a
   *  condition with no table or no design to check, an end the engine did not calculate). */
  readonly verdict?: Verdict;
}

export type ConditionRun =
  | {
      readonly state: 'evaluated';
      readonly key: ConditionKey;
      /** Whose hardware this run measured. `sized`: the run sized the design here, free to choose
       *  every width — the base condition. `held`: the design the base run sized, re-biased at
       *  this condition with its geometry, currents and gate biases fixed. */
      readonly design: 'sized' | 'checked';
      /** On a `held` run: the blocks whose current the base run did not author, so it is held
       *  here as an ideal source (see SizedHardware.assumedSource). */
      readonly assumedSource?: readonly string[];
      /** The centre first, then one point per range end the sheet declares, in document order. */
      readonly points: readonly CompliancePoint[];
      readonly result: SheetResult;
    }
  | {
      readonly state: 'not-evaluated';
      readonly key: ConditionKey;
      /** `sized` on the base condition's own attempt, `held` everywhere else. */
      readonly design: 'sized' | 'checked';
      readonly issues: readonly ConditionIssue[];
      /** The same points an evaluated run carries, none of them compliant. */
      readonly points: readonly CompliancePoint[];
      /** Kept when an evaluation ran and did not stand, so its diagnostics survive the
       *  refusal — the numbers are how an author finds out why. */
      readonly result?: SheetResult;
      /** The item list the issues point into: on a condition declined because the sheet does not
       *  validate, the list validation's findings make (withFindings); on one declined after the
       *  design point ran, because it has no design, the design point's list. */
      readonly items?: readonly Item[];
      /** On a condition declined because the design cannot be held there
       *  (`unrecorded-hold`): the DC wiring report saying the check did not run (see
       *  unwalkedReport), as a range end declined for the same reason carries it. */
      readonly nodes?: NodesReport;
    };

/** A device binding as written in a sheet → the device it names, or `undefined` when nothing
 *  loaded answers to it. Injected, exactly like `DeviceResolver`: how a binding string is
 *  matched (exact table identity first, the `family:` form second) is the bench's business, and
 *  core never parses one. For the same reason the lookup may say how a binding is named in a
 *  sentence (`nameOf`): every message the engine writes about a binding it could not match names
 *  it that way, and quotes the binding as stored when the lookup does not say. */
export type DeviceLookup = ((binding: string) => CharacterizedDevice | undefined) & {
  readonly nameOf?: BindingNamer;
  /** The binding of each loaded device of a channel type in a process (the primary device's,
   *  pdkOf): what a block that declares its type and names no device is bound by
   *  (bindDeclaredPolarity). */
  readonly byPolarity?: (polarity: 'n' | 'p', process: string) => readonly string[];
};

/** Project every device binding to ONE condition: each binding answers with its device's table
 *  of a finger width at `key`, and with nothing when no device answers to it or the condition does not
 *  project. The one place a binding becomes a table, so a verdict, a chart and a probe taken under it
 *  can never be reading different conditions of the same design. `primary` is the sheet's own device,
 *  which a transistor without a device of its own can read at another finger width than the sheet's. */
export function projectingResolver(
  deviceOf: DeviceLookup,
  key: ConditionKey,
  primary?: CharacterizedDevice,
): DeviceResolver {
  const named = (binding: string | undefined): CharacterizedDevice | undefined =>
    binding === undefined ? primary : deviceOf(binding);
  // On the preflight's own grounds (canProjectAt): a device whose tables do not sweep the same
  // axes, or that two tables claim here, gives no table, and says why. Asked once per binding and
  // finger width.
  const asked = new Map<string, ConditionIssue | undefined>();
  const issue = (binding: string | undefined, finger?: number): ConditionIssue | undefined => {
    const id = JSON.stringify([binding ?? null, String(finger)]);
    if (!asked.has(id)) {
      const device = named(binding);
      asked.set(id, device ? canProjectAt(device, key, finger) : undefined);
    }
    return asked.get(id);
  };
  const tableOf = (binding: string | undefined, finger?: number): DeviceTable | undefined => {
    const device = named(binding);
    return device && !issue(binding, finger) ? valuesOf(tableAt(device, key, finger)) : undefined;
  };
  const whyNot = (binding: string | undefined, finger?: number): UnresolvedDevice => {
    const why = issue(binding, finger);
    return why ? unresolvedOf(why) : 'not-loaded';
  };
  const fingers = (binding: string | undefined): readonly number[] => {
    const device = named(binding);
    return device ? fingersOf(device) : [];
  };
  // As the lookup names a binding, which knows the device's process; else a loaded device's own
  // name; else the binding as stored.
  const nameOf = (binding: string): string =>
    deviceOf.nameOf?.(binding) ?? deviceOf(binding)?.device ?? binding;
  const channel = primary && channelOf(primary);
  return Object.assign((binding: string, finger?: number) => tableOf(binding, finger), {
    whyNot,
    nameOf,
    fingers,
    ...(primary
      ? {
          own: {
            name: primary.device,
            ...(channel ? { channel } : {}),
            process: primary.conditions[0] ? pdkOf(primary.conditions[0]) : '',
            table: (finger: number | undefined) => tableOf(undefined, finger),
          },
        }
      : {}),
    ...(deviceOf.byPolarity ? { byPolarity: deviceOf.byPolarity } : {}),
  });
}

/** What a condition's preflight found: the primary device's table at it, and everything that
 *  stops it from being evaluated. */
export interface ConditionPreflight {
  /** `undefined` exactly when the primary device contributed a refusal. */
  readonly primary: AnyTable | undefined;
  readonly issues: readonly ConditionIssue[];
}

/**
 * Ask whether one condition can be evaluated at all — the primary device and every explicitly
 * bound child, in that order — WITHOUT evaluating it. This is step 2 of `runCondition`, exported
 * because a caller that must screen conditions before spending an evaluation on them (the picker
 * searching a catalog) has to refuse on the same grounds, in the same order, in the same words:
 * a second copy kept in step by hand is how a picker comes to rank a candidate the sheet panel
 * then refuses.
 *
 * Structural sheet problems are NOT in here: they are not about a condition, and `runCondition`
 * reports them before any device is asked.
 */
export function preflightCondition(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
): ConditionPreflight {
  const sheet = withFound(doc);
  return preflightTables(withFingers(sheet), primaryDevice, key, deviceOf);
}

/** The tables that a calculation of a sheet at some conditions reads, once each: of each of its devices,
 *  those of the finger widths that the sheet states. A sweep of the choice `sweep` that is a finger width
 *  reads those of every loaded one. */
export function tablesRead(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  { sweep }: { readonly sweep?: string } = {},
): AnyTable[] {
  const sheet = withFound(doc);
  const isOfAll = sweep !== undefined && fingerChoices(sheet).has(sweep);
  const read = tablesAsked(boundForRun(sheet, primaryDevice, deviceOf).doc).flatMap((asked) => {
    const device = asked.device === undefined ? primaryDevice : deviceOf(asked.device);
    if (!device) return [];
    const widths = isOfAll ? fingersOf(device) : [asked.finger];
    return keys.flatMap((key) => widths.flatMap((width) => tableAt(device, key, width) ?? []));
  });
  return [...new Set(read)];
}

function preflightTables(
  sheet: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
): ConditionPreflight {
  const issues: ConditionIssue[] = [];
  // Each device is asked once for each finger width, and its issue names every transistor that asks.
  const asked = tablesAsked(sheet);
  const [own] = asked;
  let isOwnTold = false;
  let primary: AnyTable | undefined;
  for (const { device: binding, finger, transistors, isRead } of asked) {
    const device = binding === undefined ? primaryDevice : deviceOf(binding);
    if (!device) {
      issues.push({
        kind: 'absent-condition',
        device: binding ?? '',
        missing: 'device',
        transistors,
      });
      continue;
    }
    // What a transistor that is bound to the sheet's own device lacks is one problem with what the sheet
    // lacks.
    if (isOwnTold && device.deviceUid === primaryDevice.deviceUid && Object.is(finger, own.finger))
      continue;
    const issue = canProjectAt(device, key, finger);
    if (!issue && !transistors.length) primary = tableAt(device, key, finger);
    // An open finger width is no problem where every transistor has its own.
    if (!issue || (issue.kind === 'finger-width' && !isRead)) continue;
    issues.push({
      ...issue,
      ...(transistors.length ? { transistors } : {}),
    });
    isOwnTold ||= !transistors.length;
  }
  return { primary, issues };
}

/** Everything a run needs that does not depend on WHICH condition it is: the materialized tree,
 *  its validation warnings, the structural errors that stop every condition alike, and the
 *  bindings to preflight. Computed once per sheet rather than once per condition — a set of
 *  conditions is one question about one sheet. */
interface PreparedRun {
  /** References materialized. */
  readonly doc: LinedSheet;
  /** `validateSheet` on the resolved tree — folded into every result, which is what `runSheet`
   *  does with them, and read here for the blockers so the sheet is validated once, not twice. */
  readonly warnings: readonly QAWarning[];
  readonly blockers: readonly ConditionIssue[];
  /** The item list validation's findings make (withFindings), where there are blockers. */
  readonly items?: readonly Item[];
  readonly bindings: readonly NamedBinding[];
}

/** The channel type a device's tables declare (the first that declares one). */
export const channelOf = (d: CharacterizedDevice): 'n' | 'p' | undefined =>
  d.conditions.find((t) => t.meta.polarity)?.meta.polarity?.device;

/** The sheet as the engine evaluates it for `primaryDevice` (bindDeclaredPolarity, which every
 *  evaluation applies): its blocks bound or withheld by declared channel type, so a run
 *  preflights the devices it will size on. With it, the transistors that are bound, and those whose
 *  device the loaded ones leave open. */
export function boundForRun(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  deviceOf: DeviceLookup,
): ReturnType<typeof bindDeclaredPolarity> {
  const { byPolarity, nameOf } = deviceOf;
  const first = primaryDevice.conditions[0];
  const sheet = withFingers(doc);
  if (!byPolarity || !first) return { doc: sheet, bound: [], open: [] };
  const process = pdkOf(first);
  return bindDeclaredPolarity(sheet, channelOf(primaryDevice), {
    byPolarity: (p) => byPolarity(p, process),
    ...(nameOf ? { nameOf } : {}),
  });
}

function prepareRun(doc: LinedSheet): PreparedRun {
  const sheet = withFound(doc);
  const warnings = validateSheet(sheet);
  // A name declared twice stops no run: the evaluation withholds what reads the name, and its
  // result carries the same finding.
  const errors = warnings.filter((w) => w.severity === 'error' && w.rule !== 'sheet-structure');
  // Each finding on the item it is about, with the cause the sheet gives it: the same function the
  // sheet's own run uses for validation's findings, from the findings alone.
  const blockers = errors.map((w): ConditionIssue => ({
    kind: 'invalid-sheet-or-ref',
    on: withFindings([], [w], sheet, 'validation', { uncovered: true }).map(refOf),
  }));
  return {
    doc: sheet,
    warnings,
    blockers,
    ...(errors.length
      ? { items: withFindings([], errors, sheet, 'validation', { uncovered: true }) }
      : {}),
    bindings: namedBindings(sheet),
  };
}

/**
 * Evaluate one sheet at exactly ONE condition — the single transition, never assembled ad hoc
 * by a caller, because every honest state depends on doing these steps in this order:
 *
 * 1. resolve references and validate; a sheet that is structurally broken is not evaluated, unless it is
 *    from a file, where the rest of an unfinished design is calculated,
 * 2. preflight the primary device and every explicitly bound child AT `key`; a missing or
 *    ambiguous table refuses BEFORE the engine sees it, because an unresolved device inside the
 *    engine leaves the verdict undetermined and names no missing table,
 * 3. evaluate, projecting every named binding to `key` through one resolver,
 * 4. require the run to COMPLETE (no error-severity diagnostics): a run that produced no usable
 *    numbers is not evaluated either, with its result kept for diagnostics. What happened at a
 *    range end never refuses the run — it is that end's own compliance point.
 *
 * Children that name no device inherit the already-projected parent table, so the whole tree
 * evaluates at one condition without the resolver being consulted for them.
 */
export function runCondition(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  opts: RunOptions = {},
): ConditionRun {
  const [run] = runConditions(doc, primaryDevice, [key], deviceOf, undefined, opts);
  return run;
}

/**
 * One design asked about at a SET of conditions. The design is sized once, at `base` — or, when
 * no base is given, at the single condition asked about — by the same transition `runCondition`
 * makes. Every other condition is then asked about THAT hardware: its transistors rewritten to the
 * widths, lengths and currents the base run produced and its imposed nodes fixed by the gate
 * biases it needed (sizedDesign), evaluated on that condition's tables with the operating point
 * free to re-settle. So the run at the base reads `design: 'sized'` and every other `'checked'`.
 *
 * The base condition is part of every answer — the design's own verdict is there — so its run is
 * returned first when `keys` does not ask for it.
 *
 * Refusals, each answered per condition and never folded into a verdict:
 *  - several conditions and no base: nothing says where the design is sized (`no-design`);
 *  - the base was not evaluated: there is no hardware to hold (`no-design`).
 * Everything that does not depend on the condition (resolving, validating, collecting bindings)
 * is done once for the set.
 */
export function runConditions(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base?: ConditionKey,
  opts: RunOptions = {},
): ConditionRun[] {
  return runsOf(prepareRun(doc), primaryDevice, keys, deviceOf, base, opts);
}

/** How a set of conditions is asked about a design. */
interface SetOptions extends RunOptions {
  /** More conditions where the design has to work, whose runs are not returned. They are asked about only where
   *  several designs fit the sheet. */
  readonly decidedAt?: readonly ConditionKey[];
  /** The sheet is taken to have one solution (EvaluateOptions.hasOne). */
  readonly hasOne?: boolean;
}

/** runConditions on a sheet already prepared, which a sample of a sweep shares. */
function runsOf(
  prepared: PreparedRun,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base: ConditionKey | undefined,
  opts: SetOptions,
): ConditionRun[] {
  const { settings } = opts;
  const runs = runSet(prepared, primaryDevice, keys, deviceOf, base, opts);
  const sized = runs.find((r) => r.design === 'sized')?.result;
  if (opts.trial) return runs;
  const compared = sized
    ? comparedRuns(prepared.doc, runs, sized, primaryDevice, deviceOf, settings)
    : runs;
  return compared.map((run): ConditionRun => {
    if (!run.result) return run;
    const at = projectedAt(prepared.doc, primaryDevice, run.key, deviceOf);
    return { ...run, result: withLengthNotes(prepared.doc, run.result, ...at) };
  });
}

/** Runs of the design that `sized` has the sizes of, with the misses compared with the error of the table
 *  (withTableErrors). With `asked`, only the misses at that point are compared. */
function comparedRuns(
  doc: LinedSheet,
  runs: ConditionRun[],
  sized: SheetResult,
  primaryDevice: CharacterizedDevice,
  deviceOf: DeviceLookup,
  settings: Settings | undefined,
  asked?: Pick<PointAt, 'rangeEnd'>,
): ConditionRun[] {
  return withTableErrors(doc, runs, ({ key }) => {
    const errors = errorsOfDesign(() =>
      designAt(doc, sized, primaryDevice, key, deviceOf, settings),
    );
    return (point, end) => (asked && asked.rangeEnd !== end ? undefined : errors(point, end));
  });
}

/** The runs of a sheet with the misses of their requirements compared with the error of the table
 *  (comparedWithTable), and the verdict that each point then has. `doc` is the sheet with its references
 *  resolved. The same list where nothing waits for an error. */
export function withTableErrors(
  doc: LinedSheet,
  runs: ConditionRun[],
  errorsOf: (run: ConditionRun) => ErrorsOfPoint,
): ConditionRun[] {
  const isOpen = ({ points, result }: ConditionRun): boolean =>
    points.some((p) => p.verdict?.notCompared) ||
    [result, ...(result?.rangeEnds ?? [])].some((at) => at?.leavesPoint === 'not-compared');
  if (!runs.some(isOpen)) return runs;
  const sheet = withFound(doc);
  return runs.map((run) => {
    if (!run.result) return run;
    const isHeld = run.design === 'checked';
    const result = comparedWithTable(sheet, run.result, isHeld, errorsOf(run));
    if (result === run.result) return run;
    return { ...run, result, points: pointsWith(run.points, result) };
  });
}

/** The table of a sheet at a condition, and what gives each of its devices one there. */
export const projectedAt = (
  sheet: LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
) =>
  [
    valuesOf(tableAt(primaryDevice, key, fingerOf(withFingers(sheet)))),
    projectingResolver(deviceOf, key, primaryDevice),
  ] as const;

/** The design that the run `sized` gave a resolved sheet, held at a condition. */
export const designAt = (
  sheet: LinedSheet,
  sized: SheetResult,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  settings: Settings | undefined,
  options?: HoldOptions,
): HeldDesign =>
  holdDesign(sheet, sized, ...projectedAt(sheet, primaryDevice, key, deviceOf), settings, options);

/** The design that the run `sized` gave a resolved sheet, calculated again at the condition where the run sized it
 *  (solvedBeside). It has the solution of that run, which a result does not hold. */
export const solvedAgain = (
  sheet: LinedSheet,
  sized: SheetResult,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  settings: Settings | undefined,
): ReturnType<typeof solvedBeside> =>
  solvedBeside(sheet, ...projectedAt(sheet, primaryDevice, key, deviceOf), settings, sized);

/** A run of a design as a place where it is judged (bestFit). `isSized` says that the design is sized at it. */
function judgedPoints(
  sheet: LinedSheet,
  run: ConditionRun,
  device: CharacterizedDevice,
  isSized: boolean,
): readonly JudgedPoint[] {
  const { key, result, points } = run;
  // A sentence takes the name: `at ss, −40 °C`.
  const at = { key, name: conditionTextIn(device, key).replace(CONDITION_SEP, ', ') };
  return result
    ? sheetPoints(sheet, result, isSized ? undefined : at)
    : points.map(({ rangeEnd }) => ({
        place: { ...at, ...(rangeEnd === undefined ? {} : { rangeEnd }) },
      }));
}

/** A run whose misses decide nothing because of `cause` (withMissesOpen). */
function openedRun(run: ConditionRun, cause: Cause): ConditionRun {
  if (!run.result) return run;
  const result = withMissesOpen(run.result, cause, run.design === 'checked');
  return { ...run, result, points: pointsWith(run.points, result) };
}

/** The points of a run with the verdicts of its result. */
const pointsWith = (
  points: readonly CompliancePoint[],
  { designPoint, rangeEnds }: SheetResult,
): CompliancePoint[] =>
  points.map((p, i) => {
    const verdict = i === 0 ? designPoint : rangeEnds?.[i - 1]?.verdict;
    return verdict ? { ...p, verdict } : p;
  });

/** runConditions on a sheet already prepared — the one place a design is sized at one condition
 *  and held at the others, shared by the condition runs and the held sweep (sweepAtCondition). Where several designs
 *  fit the sheet, each one is judged at every condition (bestFit). */
function runSet(
  prepared: PreparedRun,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base: ConditionKey | undefined,
  { settings, operatingPoint, hasOnePoint, decidedAt = [], hasOne }: SetOptions,
): ConditionRun[] {
  if (keys.length === 0) return [];
  /** A condition that cannot be asked about the sized design: what is wrong with THIS condition
   *  comes first — a table missing here, or a sheet that does not validate, is a fact about the
   *  bench that stays true whatever happens to the design, and the fix is a different one. */
  const declined = (
    key: ConditionKey,
    issue: ConditionIssue,
    pointed?: readonly Item[],
  ): ConditionRun => {
    const here = prepared.blockers.length
      ? prepared.blockers
      : preflightTables(withFingers(prepared.doc), primaryDevice, key, deviceOf).issues;
    return here.length
      ? refused(prepared, key, 'checked', here)
      : refused(prepared, key, 'checked', [issue], pointed);
  };
  const at = base ?? (keys.length === 1 ? keys[0] : undefined);
  if (at === undefined)
    return keys.map((key) => declined(key, { kind: 'no-design', reason: 'no-base' }));

  // The design's own run alone keeps how each value was calculated (see RunOptions.operatingPoint). A checked
  // condition keeps how each check was calculated, because the panel shows a check at the point where it is
  // worst.
  const openedAt = (isOne: boolean | undefined) =>
    openPrepared(prepared, primaryDevice, at, deviceOf, undefined, settings, {
      ...{ hasOnePoint, hasOne: isOne },
      ...(operatingPoint ? { calculated: true, turns: true } : {}),
    });
  const asked = keys.some((k) => sameCondition(k, at)) ? [...keys] : [at, ...keys];
  const sized = openedAt(hasOne);
  if ('refused' in sized)
    return asked.map((key) =>
      sameCondition(key, at)
        ? sized.refused
        : declined(key, { kind: 'no-design', reason: 'no-design-at-base', base: at, on: [] }),
    );
  const places = [at, ...[...asked, ...decidedAt].filter((key) => !sameCondition(key, at))];
  const checked = operatingPoint ? ({ calculated: 'checks' } as const) : {};
  const runsOfBest = (of: OpenedRun): ConditionRun[] => {
    const { runAt, withOthers } = bestFit<ConditionRun>(of.fits, {
      places: places.length,
      at: (one, place, run) => {
        if (!place) return of.runOf(one.taken().res);
        const held = heldFrom(prepared, run(0), at);
        const key = places[place];
        return 'issue' in held
          ? declined(key, held.issue, held.items)
          : runPrepared(prepared, primaryDevice, key, deviceOf, held, settings, checked);
      },
      compared: (_fit, place, run) => {
        const { result } = run(0);
        const runs = [run(place)];
        return result
          ? comparedRuns(prepared.doc, runs, result, primaryDevice, deviceOf, settings)[0]
          : runs[0];
      },
      pointsIn: (run) => judgedPoints(prepared.doc, run, primaryDevice, sameCondition(run.key, at)),
      opened: openedRun,
    });
    const own = runAt(0);
    const noted = own.result ? { ...own, result: withOthers(own.result) } : own;
    return asked.map((key) =>
      sameCondition(key, at) ? noted : runAt(places.findIndex((k) => sameCondition(k, key))),
    );
  };
  const runs = runsOfBest(sized);
  // Another design can pass where the one that was taken alone misses something.
  const isPassing = ({ points }: ConditionRun): boolean =>
    points.every(({ verdict }) => verdict?.verdict === 'compliant');
  if (!sized.fits.isTakenAlone || runs.every(isPassing)) return runs;
  return runsOfBest(openedAt(false) as OpenedRun);
}

/** The design that the run at `at` sized, held for the other conditions, and for other numbers of the
 *  value `moves`; or what stops it being held anywhere else: it was not sized. */
function heldFrom(
  prepared: PreparedRun,
  sized: ConditionRun,
  at: ConditionKey,
  moves?: string,
): SizedHardware | { issue: ConditionIssue; items?: readonly Item[] } {
  const items = sized.result?.items;
  if (!sized.result || !items || !hasDesign(items))
    return {
      issue: {
        kind: 'no-design',
        reason: 'no-design-at-base',
        base: at,
        on: items ? designOn(items) : [],
      },
      items,
    };
  const design = sizedDesign(prepared.doc, sized.result, { moves });
  // An end of the operating range that is written with the value that moves, such as VDD - 0.45, moves with it.
  return moves === undefined ? withNominalRange(design, sized.result) : design;
}

/** What one checked point of a design gives a search (PointProbe). */
export interface ProbedPoint {
  /** Whether the point answers for its design: the engine calculated it, its run raised no error, and no
   *  requirement misses that another operating point can meet. A value that only advisory requirements read
   *  raises none, so the point still answers without it, and its verdict may then be undetermined. */
  readonly answered: boolean;
  /** Whether it answers, and its verdict is not undetermined, for example because of a mistake in an
   *  equation that no requirement reads. */
  readonly decided: boolean;
  /** Every check of the tree there, by its tree key (treeCheckResults). */
  readonly checks: ReadonlyMap<string, CheckResult>;
  /** The run the point was read from: where it has no answer, it says why. */
  readonly run: ConditionRun;
  /** What the run reports at the point, where it was evaluated. */
  readonly report?: SheetResult | RangeEndReport;
}

/** One sheet asked one checked point at a time (see pointProbe). */
export interface PointProbe {
  /** The sheet as it is evaluated. */
  readonly doc: LinedSheet;
  /** Every checked point: the design point first, then the ends of its range, then each other
   *  condition's own point and ends. */
  readonly points: readonly PointAt[];
  /** The tables that the devices below `chain` are sized on, one for each condition that has one. */
  tables(chain: readonly { readonly name: string }[]): AnyTable[];
  /** The design with the params in `set` at those values, asked at `point` alone. */
  at(set: Readonly<Record<string, number>>, point: PointAt): ProbedPoint;
  /** The same with each miss at `point` compared with the error of the table, as in the finished design. It
   *  is not for a value from outside the circuit. */
  compared(set: Readonly<Record<string, number>>, point: PointAt): ProbedPoint;
}

/** One design of a pointProbe. */
interface DesignAsked {
  readonly at: (point: PointAt) => ConditionRun;
  readonly held: () => ReturnType<typeof heldFrom>;
  readonly compared: (point: PointAt) => ConditionRun;
}

/** How many sets of values a pointProbe keeps the design of. */
const DESIGNS_KEPT = 4;

/** Whether two numbers differ only by the rounding of a scale of values. */
const isSameNumber = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.abs(b);

/**
 * The checked points of runConditions asked one at a time, for a search that rejects most of its
 * trial values at one point and needs the others only where that one passes. Each point gives what
 * runConditions gives there: the design is sized at `base`, and every other point holds it. The
 * points of one set of values share its sized design and each condition's own point.
 *
 * `outside` names a value from outside the circuit, such as a supply or a load, for a search that gives it
 * other numbers. The design then keeps the sizes that it has with the number of the sheet, and each point
 * holds it. The operating range of that value gives no points, because the search moves the value itself. The sizes are
 * those of the design that runConditions gives for the sheet. `runs` is what it returned, where the caller has it.
 */
export function pointProbe(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base?: ConditionKey,
  opts: Pick<RunOptions, 'settings'> & { readonly runs?: readonly ConditionRun[] } = {},
  outside?: string,
): PointProbe {
  const whole = prepareRun(doc);
  const prepared =
    outside === undefined ? whole : { ...whole, doc: withoutRange(whole.doc, outside) };
  const sizedAt = base ?? keys[0];
  const asked = [sizedAt, ...keys.filter((k) => !sameCondition(k, sizedAt))];
  const ends = rangePoints(prepared.doc).map((e) => e.name);
  const bound = boundForRun(prepared.doc, primaryDevice, deviceOf).doc;
  const run = (p: PreparedRun, key: ConditionKey, held?: SizedHardware, end?: EndAsked) =>
    runPrepared(p, primaryDevice, key, deviceOf, held, opts.settings, {}, end);

  /** The design at one set of values: its run where it is sized, the design held from it, and each
   *  condition's own point, each made once and only where it is asked for. With `kept`, the design is
   *  that one at every condition. Without it, `known` is its run where it is sized. */
  const designAt = (
    set: Readonly<Record<string, number>>,
    kept?: () => ReturnType<typeof heldFrom>,
    known?: ConditionRun,
  ): DesignAsked => {
    const here: PreparedRun = { ...prepared, doc: withParams(prepared.doc, set) };
    const centres = new Map(known ? [[conditionKeyId(sizedAt), known]] : []);
    let from: ReturnType<typeof heldFrom> | undefined;
    const held = () => (from ??= kept ? kept() : heldFrom(here, centre(sizedAt), sizedAt, outside));
    const isSizedAt = (key: ConditionKey): boolean => !kept && sameCondition(key, sizedAt);
    const centre = (key: ConditionKey): ConditionRun => {
      const id = conditionKeyId(key);
      let out = centres.get(id);
      if (!out) {
        const design = held();
        out =
          'issue' in design
            ? refused(here, key, 'checked', [design.issue], design.items)
            : run(here, key, { ...design, doc: withoutRange(design.doc) });
        centres.set(id, out);
      }
      return out;
    };
    const at = ({ key, rangeEnd }: PointAt): ConditionRun => {
      const own = centre(key);
      if (rangeEnd === undefined || !own.result) return own;
      const end = { rangePoint: rangeEnd, centre: own.result };
      if (isSizedAt(key)) return run(here, key, undefined, end);
      const design = held();
      return 'issue' in design ? own : run(here, key, design, end);
    };
    const compared = (point: PointAt): ConditionRun => {
      const own = at(point);
      const sized = centre(sizedAt).result;
      return sized
        ? comparedRuns(here.doc, [own], sized, primaryDevice, deviceOf, opts.settings, point)[0]
        : own;
    };
    return { at, held, compared };
  };
  // The sizes are those with the number that the sheet has for the value from outside. Where several designs fit, an end
  // of the range of that value can decide which one the sheet has.
  const runOfSheet = (): ConditionRun => {
    const known = opts.runs?.find((r) => sameCondition(r.key, sizedAt));
    return (
      known ??
      runsOf(whole, primaryDevice, asked, deviceOf, sizedAt, { settings: opts.settings })[0]
    );
  };
  const sheet = outside === undefined ? undefined : designAt({}, undefined, runOfSheet());
  const own = prepared.doc.params.find((p) => p.name === outside)?.value ?? NaN;
  const points: readonly PointAt[] = asked.flatMap((key) => [
    { key },
    ...ends.map((rangeEnd) => ({ key, rangeEnd })),
  ]);
  /** The design at one set of values. Where several fit, each one is judged at every checked point (bestFit). */
  const sizedDesignAt = (set: Readonly<Record<string, number>>): DesignAsked => {
    const here: PreparedRun = { ...prepared, doc: withParams(prepared.doc, set) };
    const opened = openPrepared(
      ...([{ ...here, doc: withoutRange(here.doc) }, primaryDevice, sizedAt, deviceOf] as const),
      ...([undefined, opts.settings] as const),
    );
    if ('refused' in opened) return designAt(set, undefined, opened.refused);
    const { fits, runOf } = opened;
    const designs = new Map<Fit, DesignAsked>();
    const designOf = (fit: Fit): DesignAsked => {
      const design = designs.get(fit) ?? designAt(set, undefined, runOf(fit.taken().res));
      designs.set(fit, design);
      return design;
    };
    if (fits.all.length === 1 && !fits.isPart) return designOf(fits.all[0]);
    const { fit, runAt } = bestFit<ConditionRun>(fits, {
      places: points.length,
      at: (one, place) => designOf(one).at(points[place]),
      compared: (one, place) => designOf(one).compared(points[place]),
      pointsIn: (run) =>
        judgedPoints(here.doc, run, primaryDevice, sameCondition(run.key, sizedAt)),
      opened: openedRun,
    });
    const placeOf = ({ key, rangeEnd }: PointAt): number =>
      points.findIndex((p) => sameCondition(p.key, key) && p.rangeEnd === rangeEnd);
    const { held, compared } = designOf(fit);
    return { at: (point) => runAt(placeOf(point)), held, compared };
  };
  const designOf = (set: Readonly<Record<string, number>>) => {
    if (!sheet) return sizedDesignAt(set);
    if (isSameNumber(set[outside!] ?? own, own)) return sheet;
    return designAt(set, () => {
      const design = sheet.held();
      return 'issue' in design ? design : { ...design, doc: withParams(design.doc, set) };
    });
  };
  /** The designs at the last sets of values, the oldest first: a search asks one value about one
   *  point, tries others, and comes back to it for the other points. */
  const designs = new Map<string, DesignAsked>();
  const keptDesign = (set: Readonly<Record<string, number>>): DesignAsked => {
    const id = JSON.stringify(set);
    const design = designs.get(id) ?? designOf(set);
    designs.delete(id);
    designs.set(id, design);
    if (designs.size > DESIGNS_KEPT) designs.delete(designs.keys().next().value as string);
    return design;
  };

  // The device and the finger width of every part, and no table of it: a page asks which tables a design
  // is on before it has read their values.
  const on = devicesOf(bound);
  const { levels } = treeOf(bound);

  return {
    doc: prepared.doc,
    points,
    tables: (chain) => {
      const path = chain.map(({ name }) => `${name}${PATH_SEP}`).join('');
      const part = on.get(blockPath(path));
      // No loaded device has the channel type that the part states.
      if (!part || (part.device === undefined && part.without)) return [];
      const device = part.device === undefined ? primaryDevice : deviceOf(part.device);
      const finger = fingerOf(levels.get(path)?.at);
      return asked.flatMap((key) => (device && tableAt(device, key, finger)) ?? []);
    },
    at: (set, point) => probedIn(keptDesign(set).at(point), point),
    compared: (set, point) => probedIn(keptDesign(set).compared(point), point),
  };
}

/** What the run that was made for one checked point gives there. */
function probedIn(run: ConditionRun, { rangeEnd }: PointAt): ProbedPoint {
  const end = run.result?.rangeEnds?.find((e) => e.name === rangeEnd);
  const report = rangeEnd === undefined ? run.result : end;
  const measured =
    rangeEnd === undefined
      ? run.result !== undefined && whyUnmeasured(run.result) === undefined
      : end !== undefined && rangeEndFinished(end);
  // A miss that another operating point can meet says nothing about the design.
  const isOpen = !!report?.items?.some((i) => i.status === 'failed' && i.openBy);
  const answered = measured && !isOpen;
  const { verdict } = run.points.find((p) => p.rangeEnd === rangeEnd)?.verdict ?? {};
  return {
    answered,
    decided: answered && verdict !== undefined && verdict !== 'undetermined',
    checks: report ? pointCheckResults(report) : new Map(),
    run,
    ...(report ? { report } : {}),
  };
}

/** One range end asked alone, of its condition's own point as already run (EvaluateOptions). */
type EndAsked = { readonly rangePoint: string; readonly centre: SheetResult };

/** A sweep taken at one condition, and whose design each sample measured (see
 *  sweepAtCondition). */
export interface ConditionSweep extends SheetSweep {
  /** The condition every sample was evaluated at. */
  readonly key: ConditionKey;
  /** Where each sample's design was sized: `key` itself, or `base`. */
  readonly base: ConditionKey;
  /** `sized`: each sample sized the design at `key` with the knob at its value, and its verdict is
   *  that design's. `checked`: each sample sized the design at `base` with the knob at its value
   *  and held it at `key` — widths, lengths, currents and gate biases fixed, the operating point
   *  re-settled — so its margins and its verdict are that sized design's there. */
  readonly design: 'sized' | 'checked';
}

/**
 * Trace a sheet across one parameter's slider range at ONE condition, `key`. Without a `base`, or
 * with `base` the same condition, each sample sizes the design at `key` — the numbers sweepSheet
 * gives on `key`'s tables. With another `base`, each sample is the two-condition question
 * runConditions answers: the design sized at `base` with the knob at that value, then held at
 * `key` by the same hold (sizedDesign), and the sample reads the corner check. So the curve is where
 * the design built for each knob value keeps working at `key`, and it is twice the work of a plain
 * sweep, not one sweep per condition.
 *
 * A sample refused before anything ran — the base did not stand, or a table is missing — carries no
 * margins and no verdict; one that ran and did not complete carries what it measured with `complete`
 * false, as a plain sweep's does. Neither passes, and the reason is the run's, as the condition
 * breakdown reports it. Validation and binding collection run once for the sweep, as sweepOf validates
 * once. `at` names the parameter as in sweepSheet. Pure; never throws.
 */
export function sweepAtCondition(
  doc: LinedSheet,
  at: string,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  opts: SweepOptions & {
    readonly base?: ConditionKey;
    readonly points?: number;
    /** More conditions where each design has to work. A sweep draws one condition, and where several designs fit a
     *  sample, it has to draw the one that the sheet has over all of them. */
    readonly decidedAt?: readonly ConditionKey[];
  } = {},
): ConditionSweep {
  const base = opts.base ?? key;
  const param = nameIn(doc, at);
  const swept = withEnds(doc, param, opts.ends);
  const design = sameCondition(base, key) ? 'sized' : 'checked';
  const range = opts.range ?? 'not-checked';
  const v = swept.params.find((p) => p.name === param);
  // Prepared once, at the stand-in value sweepOf validates with; each sample swaps in its own
  // sheet, which differs from it only in the swept value.
  const prepared = prepareRun(sweepable(v) ? withParams(swept, { [param]: v.min }) : swept);
  const sample = (d: LinedSheet, _: unknown, hasOne: boolean): SweepSample => {
    const asked = { ...opts, hasOne };
    const runs = runsOf({ ...prepared, doc: d }, primaryDevice, [key], deviceOf, base, asked);
    const run = runs.find((r) => sameCondition(r.key, key));
    if (!run) return { verdict: null, complete: false };
    const over = run.result?.verdict;
    const sizedAt = runs.find((r) => sameCondition(r.key, base));
    return {
      stop: over ? stopOf(over) : declinedStop(run, sizedAt),
      ...(run.result ? { res: run.result } : {}),
      verdict: over?.verdict ?? null,
      complete: run.state === 'evaluated',
      isOne: hasOneSolution(sizedAt?.result),
    };
  };
  const resolve = projectingResolver(deviceOf, key, primaryDevice);
  const fingers = loadedFingers(swept, param, undefined, resolve);
  const sweep = sweepOf(
    range === 'checked' ? swept : withoutRange(swept),
    param,
    fingers ?? opts.points ?? SWEEP_POINTS,
    sample,
    range,
  );
  return { ...sweep, ...endsLeftOut(doc, range), param: at, key, base, design };
}

/** Why a condition that the engine declined has no design: the items that validation refused, else
 *  what the run at `base` rests on, because a design that is not there was not checked here. Where a
 *  requirement decides that run's verdict, the items are those that leave it without a size. Null
 *  where no item says why, as for a table that is not loaded at the condition. */
function declinedStop(run: ConditionRun, sized: ConditionRun | undefined): SampleStop | null {
  if (run.state !== 'not-evaluated') return null;
  const itemsOn = (kind: 'invalid-sheet-or-ref' | 'no-design'): SampleStop['failed'] =>
    run.issues
      .flatMap((i) => (i.kind === kind && 'on' in i ? i.on : []))
      .flatMap((r) => {
        const i = pointedAt(r, run.items ?? []);
        return i?.status === 'failed' ? [i] : [];
      });
  const refused = itemsOn('invalid-sheet-or-ref');
  if (refused.length) return { failed: refused };
  const failed = stopOf(sized?.points[0]?.verdict)?.failed ?? itemsOn('no-design');
  return failed.length ? { failed, unsized: true } : null;
}

/** A condition nothing was evaluated at: no point of it has a verdict. */
function refused(
  prepared: PreparedRun,
  key: ConditionKey,
  design: 'sized' | 'checked',
  issues: readonly ConditionIssue[],
  pointed?: readonly Item[],
): ConditionRun {
  const items =
    prepared.items && issues.some((i) => i.kind === 'invalid-sheet-or-ref')
      ? prepared.items
      : pointed;
  const point = (end?: RangePoint): CompliancePoint => ({
    ...(end && { rangeEnd: end.name, corner: end.corner }),
  });
  const ends = rangePoints(prepared.doc);
  const unheld = issues.some((i) => i.kind === 'unrecorded-hold');
  const nodes = unheld ? unwalkedReport(prepared.doc) : undefined;
  return {
    state: 'not-evaluated',
    key,
    design,
    issues,
    points: [point(), ...ends.map((e) => point(e))],
    ...(nodes ? { nodes } : {}),
    ...(items ? { items } : {}),
  };
}

/** One condition of a prepared sheet, opened at the tables of its devices: the designs that fit it there, and the run
 *  that a result of one of them gives. */
interface OpenedRun {
  readonly fits: Fits;
  readonly runOf: (evaluated: SheetResult) => ConditionRun;
}

/** One condition of a prepared sheet with the sized design `held`, re-biased here. */
function runPrepared(
  prepared: PreparedRun,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  held: SizedHardware | undefined,
  settings?: Settings,
  keep: KeptOptions = {},
  end?: EndAsked,
): ConditionRun {
  const opened = openPrepared(
    ...([prepared, primaryDevice, key, deviceOf, held, settings, keep, end] as const),
  );
  return 'refused' in opened ? opened.refused : opened.runOf(opened.fits.all[0].taken().res);
}

/** What a caller asks of a run beside its settings. */
type KeptOptions = Pick<EvaluateOptions, 'calculated' | 'turns' | 'hasOnePoint' | 'hasOne'>;

/** One condition of a prepared sheet: sized here, or — given `held` — the sized design re-biased
 *  here. The two differ in which document the engine sees. */
function openPrepared(
  prepared: PreparedRun,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  held?: SizedHardware,
  settings?: Settings,
  keep: KeptOptions = {},
  end?: EndAsked,
): OpenedRun | { readonly refused: ConditionRun } {
  const design = held ? 'checked' : 'sized';
  const refusedBy = (issues: readonly ConditionIssue[]) => ({
    refused: refused(prepared, key, design, issues),
  });
  // A sheet from a file is calculated with an error of the check too, as runSheet does, so that a design that
  // is not finished has every number that the error does not touch. It gives no sizes to check elsewhere.
  if (prepared.blockers.length && held) return refusedBy(prepared.blockers);
  // The devices preflighted are the ones the engine will size on: with the blocks it binds by
  // their declared channel type (boundForRun).
  const toRun = held?.doc ?? prepared.doc;
  const { doc: runDoc } = boundForRun(toRun, primaryDevice, deviceOf);
  const preflight = preflightTables(runDoc, primaryDevice, key, deviceOf);
  const { issues } = preflight;
  // A device with no single table here, a block's or the sheet's own, does not stop the design
  // from being sized: the engine sizes the rest, withholds what reads that device, and says so in
  // its verdict, so the run answers as runSheet does for the same sheet and tables. The issues
  // stay on the run, naming each device and its fix. A checked condition has no design of its own
  // and is refused as before.
  const unbound = issues.filter(unresolvable);
  const sizedWithout = !held && unbound.length > 0 && unbound.length === issues.length;
  if (issues.length && !sizedWithout) return refusedBy(issues);
  // A hold the base run recorded no value for has nothing to be held at (see sizedDesign).
  if (held?.unrecorded.length)
    return refusedBy([{ kind: 'unrecorded-hold', names: held.unrecorded.map(valueRef) }]);

  // `runSheet`'s two halves, with its validation pass already in hand: the doc is resolved and
  // validated above, so this is exactly what it would return. Only a validation with an error changes a
  // verdict, and withCheck then gives it, as in runSheet.
  const primary = valuesOf(preflight.primary);
  // Where the sheet's own device gives no table, the engine is told why (DeviceResolver.ownDevice).
  const own =
    primary === undefined
      ? issues.find((i) => unresolvable(i) && 'device' in i && !i.transistors)
      : undefined;
  const projected = projectingResolver(deviceOf, key, primaryDevice);
  // The sheet's device named as a block bound to it would name it (the lookup's namer, through
  // that block's binding), so one device is one clause; else by its own name.
  const ownName = (): string => {
    const bound = prepared.bindings.find((b) => deviceOf(b.binding) === primaryDevice);
    return bound
      ? (projected.nameOf?.(bound.binding) ?? primaryDevice.device)
      : primaryDevice.device;
  };
  const resolve: DeviceResolver =
    own && 'device' in own
      ? Object.assign(projected, {
          ownDevice: {
            name: ownName(),
            ...(own.kind === 'finger-width'
              ? fingerProblem(own.finger, own.loaded)
              : { problem: unresolvedOf(own) }),
          },
        })
      : projected;
  const fits = fitsOf(toRun, primary, resolve, {
    ...{ cornerCheck: held !== undefined, settings, compared: comparedVerdict },
    ...keep,
    ...end,
  });
  // As runSheet does: what the tables of the transistors give is said once for this run, with the
  // tables this condition binds.
  const bound = tableWarnings(toRun, primary, resolve);
  const runOf = (evaluated: SheetResult): ConditionRun => {
    const result: SheetResult = prepared.blockers.length
      ? withCheck(toRun, evaluated, prepared.warnings, bound, held !== undefined)
      : withValidation([...prepared.warnings, ...bound], evaluated, toRun, evaluated.items ?? []);
    // Whether every number of the run is there (isComplete): what a condition that was not evaluated
    // means, apart from what the design is.
    const completed = isComplete(result);

    const outside = outsideIn(evaluated);
    const centre: CompliancePoint = {
      ...(outside.length ? { outside } : {}),
      ...(result.designPoint ? { verdict: result.designPoint } : {}),
    };
    const points: CompliancePoint[] = [
      centre,
      ...(result.rangeEnds ?? []).map((e): CompliancePoint => ({
        rangeEnd: e.name,
        corner: e.corner,
        ...(e.outside ? { outside: e.outside } : {}),
        ...(e.verdict ? { verdict: e.verdict } : {}),
      })),
    ];
    // A run that is complete is evaluated even where a device gave no table: the sheet did not read
    // it (a sheet with no device of its own, sized through its blocks).
    if (!completed)
      return {
        state: 'not-evaluated',
        key,
        design,
        issues: [...unbound, runtimeIssue(result)],
        points,
        result,
      };
    return {
      state: 'evaluated',
      key,
      design,
      ...(held?.assumedSource.length ? { assumedSource: [...held.assumedSource] } : {}),
      points,
      result,
    };
  };
  return { fits, runOf };
}

/** Whether one condition of a device can project at all, and why not when it cannot — the ONE
 *  statement of the three projection refusals, shared by the run transition and by any caller
 *  that must ask the question before evaluating (the picker preflights with it, so it never
 *  ranks a candidate the sheet panel would then refuse). `undefined` means the device has a
 *  unique, compatible table at the condition. */
export function canProjectAt(
  device: CharacterizedDevice,
  key: ConditionKey,
  finger: number | undefined,
): ConditionIssue | undefined {
  const of = atFinger(device, finger);
  if (!of && device.conditions.length)
    return {
      kind: 'finger-width',
      device: device.device,
      ...(finger === undefined || Number.isNaN(finger) ? {} : { finger }),
      loaded: fingersOf(device),
    };
  const { tables = [] } = of ?? {};
  const name = fingerName(device.device, finger, fingersOf(device));
  if (new Set(tables.map(axisSignature)).size > 1)
    return { kind: 'incompatible-table', device: name };
  if (tablesAt(tables, key).length > 1) return { kind: 'ambiguous-condition', device: name };
  if (!tableAt(device, key, finger))
    return { kind: 'absent-condition', device: name, missing: 'condition' };
  return undefined;
}

/** A preflight issue the engine can size around (runPrepared): a transistor's device with no single
 *  table at the condition (not loaded, none at it, more than one claiming it, or tables that
 *  disagree), or the sheet's own device where more than one table claims the condition or its
 *  tables disagree. A finger width without a table is one too. A sheet asked at a condition its own
 *  device has no table at is refused. */
const unresolvable = (i: ConditionIssue): boolean =>
  'device' in i && (i.transistors !== undefined || i.kind !== 'absent-condition');

/** Why a device gives no table here, from its preflight issue. */
const unresolvedOf = (issue: ConditionIssue): UnresolvedDevice => {
  switch (issue.kind) {
    case 'ambiguous-condition':
      return 'ambiguous';
    case 'incompatible-table':
      return 'incompatible';
    case 'finger-width':
      return fingerProblem(issue.finger, issue.loaded).problem;
    default:
      return 'not-at-condition';
  }
};

/** That an evaluation did not complete: the failed items whose number is not there (incompleteOn),
 *  whose own text says why. */
const runtimeIssue = (res: SheetResult): ConditionIssue => ({
  kind: 'runtime-evaluation',
  on: incompleteOn(res.items ?? [])
    .filter((i) => i.status === 'failed')
    .map(refOf),
});

// --- one verdict over checked points --------------------------------------------

/** One point of a condition run: its condition, and its range end (absent at the centre). */
export interface PointAt {
  readonly key: ConditionKey;
  readonly rangeEnd?: string;
}

/** The points of a run, the centre before the range ends, as the verdict over them reads them (verdictOver). */
const pointsOf = (r: ConditionRun): PointChecked<PointAt>[] =>
  r.points.map((p) => ({
    at: { key: r.key, ...(p.rangeEnd === undefined ? {} : { rangeEnd: p.rangeEnd }) },
    ...(p.verdict ? { verdict: p.verdict } : {}),
  }));

/** The verdict of one condition over its centre and its range ends. Absent where the engine calculated none of
 *  them. */
export const conditionVerdict = (run: ConditionRun): VerdictOver<PointAt> | undefined => {
  const points = pointsOf(run);
  return verdictOver(points, points[0]);
};

/** One block of the design over the points of a set of runs. */
export interface BlockOver extends VerdictOver<PointAt> {
  /** The block at the first point that decides its verdict. Absent where every point complies, and
   *  where the engine did not calculate that point. */
  readonly report?: SheetBlockReport;
}

/** The verdict of one block over every point of `runs`, formed from its own requirements as the
 *  verdict of the sheet is (verdictOver). `path` is the names from the sheet down to the block.
 *  Absent where the engine calculated the block at none of the points. */
export function blockOver(
  runs: readonly ConditionRun[],
  path: readonly string[],
): BlockOver | undefined {
  const ofRun = uniqueRuns(runs).map((run) => {
    const { result, design } = run;
    const points = pointsOf(run).map(({ at }, i) => {
      const report = blockIn(i === 0 ? result : result?.rangeEnds?.[i - 1], path);
      return { at, ...(report?.verdict ? { verdict: report.verdict } : {}), report };
    });
    return { design, points };
  });
  const points = ofRun.flatMap((r) => r.points);
  const over = verdictOver(points, ofRun.find((r) => r.design === 'sized')?.points[0]);
  const first = over?.decidedBy[0];
  const report = first && points.find((p) => p.at === first)?.report;
  return over && { ...over, ...(report ? { report } : {}) };
}

function blockIn(
  at: { readonly blocks?: readonly SheetBlockReport[] } | undefined,
  path: readonly string[],
): SheetBlockReport | undefined {
  let blocks = at?.blocks;
  let found: SheetBlockReport | undefined;
  for (const name of path) {
    found = blocks?.find((b) => b.name === name);
    blocks = found?.blocks;
  }
  return found;
}

// --- aggregation -------------------------------------------------------------

/** How many of some points have each verdict. A point the engine calculated nothing at is `not-calculated`. */
export type PointCounts = Readonly<Record<DesignVerdict | 'not-calculated' | 'total', number>>;

/** The points of some runs, counted by their verdicts. */
export function countsOf(points: readonly Pick<PointChecked<unknown>, 'verdict'>[]): PointCounts {
  const counts = {
    compliant: 0,
    'non-compliant': 0,
    'no-operating-point': 0,
    borderline: 0,
    undetermined: 0,
    'not-calculated': 0,
    total: points.length,
  };
  for (const p of points) counts[p.verdict?.verdict ?? 'not-calculated']++;
  return counts;
}

export interface ConditionAggregate {
  /** The condition the design is sized at. Absent when it was sized nowhere. */
  readonly base?: ConditionKey;
  /** The verdict of the sheet over every point of every condition, with the points that decide it
   *  (verdictOver). Absent where the engine calculated none of them. */
  readonly verdict?: VerdictOver<PointAt>;
  /** Every point — the centre and each range end of every condition — counted by its own verdict. */
  readonly checkedPoints: PointCounts;
  /** The points the margins below are read at (measuredPoints), and every point, with what the
   *  others are: not calculated, a point with no verdict, as in checkedPoints (`notCalculated`); or
   *  calculated with no margin to read, because the numbers there are not those of the design or no check
   *  has one (`unreadable`). */
  readonly marginPoints: {
    readonly read: number;
    readonly unreadable: number;
    readonly notCalculated: number;
    readonly total: number;
  };
  /** The smallest hard-check relative margin over the margins of every point, with
   *  the check and the point that own it — where the sized design is closest to failing, or
   *  failing worst. `null` when no point produced a measurable margin. Clamped like every other
   *  margin comparison (see clampMargin); the clamp is monotone, so clamping the minimum is the
   *  minimum of the clamped. */
  readonly worst: {
    readonly id: string;
    readonly marginPct: number;
    /** In volts, on a check that compares the headroom of a transistor (CheckMargin). */
    readonly margin?: number;
    readonly region?: Region;
    readonly transistor?: string;
    /** The check's status at that point: whether the tightest hard requirement fails there. */
    readonly status: CheckStatus;
    readonly key: ConditionKey;
    readonly rangeEnd?: string;
  } | null;
  /** The requirement that is closest to breaking, or that fails worst, over those same points
   *  (tightestRequirement), with the point that owns it. Absent where none has a margin to read. */
  readonly tightest?: {
    readonly id: string;
    readonly marginPct: number;
    readonly key: ConditionKey;
    readonly rangeEnd?: string;
  };
  /** The hard checks that sit exactly on their limit (a relative margin of exactly 0, which the
   *  near-zero snap gives any margin within one part in 1e5 of the limit) at some measured point,
   *  each with every such point, in run order and the centre before the range ends. `worst`
   *  leaves these out (see `measurable`): it cannot tell a check that is on its limit by
   *  construction from one the design really sits on, so they are reported here instead, and a
   *  reader is never told that a larger margin elsewhere is the tightest without seeing them. */
  readonly onLimit: readonly {
    readonly id: string;
    readonly points: readonly { readonly key: ConditionKey; readonly rangeEnd?: string }[];
  }[];
}

/**
 * Fold per-condition runs into what a header can honestly say: the verdict of the sheet over every
 * point, and the count of the points by their own. A design that complies where it is sized and loses
 * a range end at one corner makes the sheet non-compliant, and the points that decide say where.
 */
export function aggregateConditionRuns(runs: readonly ConditionRun[]): ConditionAggregate {
  const unique = uniqueRuns(runs);

  const sized = unique.find((r) => r.design === 'sized');
  const ofRun = unique.map((run) => ({ run, points: pointsOf(run) }));
  const points = ofRun.flatMap((r) => r.points);
  const verdict = verdictOver(points, ofRun.find((r) => r.run === sized)?.points[0]);
  let worst: ConditionAggregate['worst'] = null;
  let tightest: ConditionAggregate['tightest'];
  const onLimit = new Map<string, { key: ConditionKey; rangeEnd?: string }[]>();
  const measured = measuredPoints(unique);
  for (const { run, point, at } of measured) {
    const where = {
      key: run.key,
      ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
    };
    for (const [id, c] of pointCheckResults(at))
      if (isHardCheck(c.kind) && c.marginPct === 0) {
        const points = onLimit.get(id);
        if (points) points.push(where);
        else onLimit.set(id, [where]);
      }
    const tight = tightestRequirement(at);
    if (tight) {
      const marginPct = clampMargin(tight.marginPct);
      if (!tightest || marginPct < tightest.marginPct) tightest = { ...tight, marginPct, ...where };
    }
    const limiting = limitingCheck(at);
    if (!limiting) continue;
    const marginPct = clampMargin(limiting.marginPct);
    if (worst === null || marginPct < worst.marginPct) {
      const status = pointCheckResults(at).get(limiting.id)!.status;
      worst = { ...limiting, marginPct, status, ...where };
    }
  }
  return {
    ...(sized ? { base: sized.key } : {}),
    ...(verdict ? { verdict } : {}),
    checkedPoints: countsOf(points),
    marginPoints: unreadPoints(unique, measured),
    worst,
    ...(tightest ? { tightest } : {}),
    onLimit: [...onLimit].map(([id, points]) => ({ id, points })),
  };
}

/** The aggregate's account of the points its margins are read at, and of the others. */
function unreadPoints(
  runs: readonly ConditionRun[],
  measured: readonly MeasuredPoint[],
): ConditionAggregate['marginPoints'] {
  const read = new Set(measured.flatMap((m) => (pointCheckResults(m.at).size ? [m.point] : [])));
  const out = { read: read.size, unreadable: 0, notCalculated: 0, total: 0 };
  for (const r of runs)
    for (const p of r.points) {
      out.total++;
      if (read.has(p)) continue;
      if (!p.verdict) out.notCalculated++;
      else out.unreadable++;
    }
  return out;
}

/** One run per condition: the denominator of every fold is unique conditions, so a caller that
 *  passed the same key twice must not double-count it. First-wins here is a de-dup of identical
 *  repeats, not a merge policy — producing at most one run per condition is the caller's job. */
export function uniqueRuns(runs: readonly ConditionRun[]): ConditionRun[] {
  const byKey = new Map<string, ConditionRun>();
  for (const r of runs) {
    const id = conditionKeyId(r.key);
    if (!byKey.has(id)) byKey.set(id, r);
  }
  return [...byKey.values()];
}

/** The verdicts that say what the design is at a point. */
const DECIDED: ReadonlySet<DesignVerdict> = new Set(['compliant', 'non-compliant', 'borderline']);

/** A point whose numbers are those of the design, with the evaluation that measured it. */
interface MeasuredPoint {
  run: ConditionRun;
  point: CompliancePoint;
  /** The checks that have a margin to read there. */
  at: TreeChecks;
  /** Whether the verdict says what the design is there. */
  isDecided: boolean;
  /** Whether every number is there too, so that no other check can be closer to its limit. */
  isWhole: boolean;
}

/** One point of a run, where its numbers are those of the design (isOfDesign). A check without a number of its own is
 *  left out (readChecks), and it takes no other one with it. */
function measuredAt(run: ConditionRun, index: number): MeasuredPoint | undefined {
  const point = run.points[index];
  if (!point?.verdict || !isOfDesign(point.verdict)) return undefined;
  // points[0] is the run's own tree; points[i] mirrors result.rangeEnds[i - 1].
  const at = index === 0 ? run.result : run.result?.rangeEnds?.[index - 1];
  if (!at?.items) return undefined;
  const isDecided = DECIDED.has(point.verdict.verdict);
  return {
    ...{ run, point, isDecided },
    at: readChecks(at, at.items),
    isWhole: isDecided && isComplete(at),
  };
}

/** The critical requirements that a point misses by less than the error of the table, by their tree keys. */
function nearMisses(
  { result }: ConditionRun,
  { rangeEnd }: CompliancePoint,
): ReadonlyMap<string, MissedRequirement> {
  const at = rangeEnd === undefined ? result : result?.rangeEnds?.find((e) => e.name === rangeEnd);
  return new Map(
    (at?.items ?? []).flatMap((i) => {
      const cause = i.kind === 'requirement' && i.status === 'failed' ? i.cause : undefined;
      if (cause?.kind !== 'fails' || !cause.data.hard || !isWithinTableError(cause)) return [];
      return [
        [[...i.path, i.name].join(PATH_SEP), { kind: i.kind, path: i.path, name: i.name, cause }],
      ];
    }),
  );
}

/** Every point of `runs` whose numbers are those of the design (measuredAt), in run order, the centre before the
 *  range ends — the one walk every margin fold reads. */
const measuredPoints = (runs: readonly ConditionRun[]): MeasuredPoint[] =>
  runs.flatMap((run) => run.points.flatMap((_, i) => measuredAt(run, i) ?? []));

/** The check outcomes of one point whose requirement's margin can be read there (marginReadable): a requirement
 *  that is withheld, or that failed for any other cause than failing, gives no margin, whatever number its outcome
 *  carries. */
function readChecks(
  at: TreeChecks,
  items: readonly Item[],
  path: readonly string[] = [],
): TreeChecks & { checks: CheckResult[] } {
  const said = (id: string): boolean =>
    items.some(
      (i) =>
        i.kind === 'requirement' &&
        i.name === id &&
        i.path.join('.') === path.join('.') &&
        marginReadable(i),
    );
  const below = <T extends TreeChecks & { readonly name: string }>(of: T): T => ({
    ...of,
    ...readChecks(of, items, [...path, of.name]),
  });
  return {
    checks: at.checks.filter((c) => said(c.id)),
    ...(at.transistors ? { transistors: at.transistors.map(below) } : {}),
    ...(at.blocks ? { blocks: at.blocks.map(below) } : {}),
  };
}

/** The margin of a check at a point of a run. */
export interface PointMargin extends NamedMargin {
  /** The miss of another operating point, where the margin is not of the one that the sheet shows. */
  readonly other?: OtherMiss;
}

/** What another operating point misses. */
export interface OtherMiss {
  readonly ref: ItemRef;
  readonly fails: FailsData;
  readonly otherPoint: WithNearPoint;
}

/** What another operating point misses by less than the error of the table, where that leaves the verdict of a point
 *  open: a requirement, or a typed value. */
const missesOfOther = (v: Verdict | undefined): OtherMiss[] =>
  (v?.failed ?? []).flatMap(({ cause: c }) => {
    if (c.kind !== 'several-points' || !c.data.near) return [];
    const otherPoint = { ...c.data, near: c.data.near };
    return otherPoint.near.misses.flatMap(({ kind, path, name, cause }) =>
      cause.kind === 'fails' ? [{ ref: { kind, path, name }, fails: cause.data, otherPoint }] : [],
    );
  });

/**
 * The check that decides one point of a run: the worst failing hard check there, else the one
 * closest to failing (bindingCheck, limitingCheck), with its margin clamped like every margin
 * comparison. A miss that is smaller than the error of the table decides only where no other is larger
 * than its own. A width is the same at every point, so one that is too small is named away from the
 * design's own point only where nothing else fails, and one that can be drawn is never named. `undefined` at a point
 * not calculated, one that is undetermined or has no operating point, or one with no finite margin. Where a number is
 * missing and no check fails, it is `undefined` too, because the check that has no number can be the closest one.
 * `index` is the point's place in run.points: 0 is the centre.
 */
export function pointCheck(run: ConditionRun, index: number): PointMargin | undefined {
  const m = measuredAt(run, index);
  if (!m?.isDecided) return undefined;
  const [other] = missesOfOther(m.point.verdict);
  if (other) {
    const { ref, fails } = other;
    const id = [...ref.path, ref.name].join(PATH_SEP);
    return { id, ...marginOf(fails), marginPct: clampMargin(fails.marginPct), other };
  }
  const others = withoutWidths(m.at);
  const own = run.design === 'sized' && index === 0;
  const near = m.point.verdict?.verdict === 'non-compliant' ? nearMisses(run, m.point) : undefined;
  const decides = (id: string): boolean => !near?.has(id);
  const c =
    (own ? undefined : bindingCheck(others, decides)) ??
    bindingCheck(m.at, decides) ??
    (m.isWhole ? limitingCheck(others) : undefined);
  return c && { ...c, marginPct: clampMargin(c.marginPct) };
}

/**
 * The requirement that is closest to breaking, or that fails worst, at one point of a run
 * (tightestRequirement), with its margin clamped: at one point what the aggregate's `tightest` is
 * over all of them. `undefined` where a number is missing, where pointCheck reads nothing either, and where no
 * requirement has a margin.
 */
export function pointTightest(run: ConditionRun, index: number): NamedMargin | undefined {
  const m = measuredAt(run, index);
  const c = m?.isWhole && tightestRequirement(m.at);
  return c ? { ...c, marginPct: clampMargin(c.marginPct) } : undefined;
}

/** A check that a design misses at a point, with its numbers there in `fails`, or an advisory
 *  requirement that gives no number there. Another operating point can also miss a typed value (isTypedMiss). */
export interface MissedCheck {
  readonly ref: ItemRef;
  /** Whether it decides the verdict: a critical requirement or a physical limit. */
  readonly critical: boolean;
  readonly fails?: MissedRequirement['cause']['data'];
  /** The condition of that point, and its range end; the end is absent at the design's own operating
   *  point (the centre). */
  readonly at: PointAt;
  /** Whether the point is the one a headline is about: the centre of the run that sized the design,
   *  or of the first run where none of them did. */
  readonly atDesign: boolean;
  /** The operating point that misses it, where that is not the one that the sheet shows. */
  readonly otherPoint?: WithNearPoint;
}

/**
 * Every check that a design misses, over every point of `runs` whose verdict says what the design is
 * there. The one to name first is at the front: a critical one comes before an advisory one, one that
 * misses by more than the error of the table before one that misses by less, a miss
 * at the design point before a miss at a corner, and then the largest relative miss first. An
 * advisory requirement that gives no number, and fails nowhere, comes last. Each check is listed
 * once: at the point where it is named first by the same order. A
 * critical check with no number is not a miss: it leaves the verdict undetermined, and the verdict
 * gives its reason. An undetermined point still gives each advisory requirement that fails there, because the
 * number of that requirement is known.
 */
export function missedChecks(runs: readonly ConditionRun[]): MissedCheck[] {
  const unique = uniqueRuns(runs);
  const home = unique.find((r) => r.design === 'sized') ?? unique[0];
  const rank = ({ fails, critical }: MissedCheck): number => {
    if (!fails) return 3;
    if (!critical) return 2;
    return isWithinTableError({ kind: 'fails', data: fails }) ? 1 : 0;
  };
  const margin = (m: MissedCheck): number => clampMargin(m.fails?.marginPct ?? 0);
  const sooner = (a: MissedCheck, b: MissedCheck): number =>
    rank(a) - rank(b) || Number(b.atDesign) - Number(a.atDesign) || margin(a) - margin(b);
  const missed = new Map<string, MissedCheck>();
  for (const run of unique)
    for (const point of run.points) {
      const v = point.verdict;
      if (!v || !isOfDesign(v)) continue;
      const add = (
        { kind, path, name }: ItemRef,
        critical: boolean,
        fails?: MissedCheck['fails'],
        otherPoint?: WithNearPoint,
      ): void => {
        const id = [...path, name].join(PATH_SEP);
        const m: MissedCheck = {
          ref: { kind, path, name },
          critical,
          ...(fails ? { fails } : {}),
          at: {
            key: run.key,
            ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
          },
          atDesign: run === home && point.rangeEnd === undefined,
          ...(otherPoint ? { otherPoint } : {}),
        };
        const seen = missed.get(id);
        if (!seen || sooner(m, seen) < 0) missed.set(id, m);
      };
      for (const m of v.missed ?? []) add(m, false, m.cause.data);
      if (!DECIDED.has(v.verdict)) continue;
      for (const f of v.failed)
        if (f.kind === 'requirement' && f.cause.kind === 'fails') add(f, true, f.cause.data);
      for (const f of nearMisses(run, point).values()) add(f, true, f.cause.data);
      for (const o of missesOfOther(v)) add(o.ref, true, o.fails, o.otherPoint);
      for (const n of v.notCalculated ?? []) add(n, false);
    }
  return [...missed.values()].sort(sooner);
}

/** Where one check comes closest to failing, or fails worst, over every point where it has a margin. */
export interface CheckWorstPoint {
  /** The check's tree key: its id on the sheet itself, `block.id` for a block's check. */
  readonly id: string;
  readonly kind: CheckKind;
  /** Its smallest relative margin over the points, clamped like every margin comparison
   *  (clampMargin). */
  readonly marginPct: number;
  /** In volts, on a check that compares the headroom of a transistor (CheckMargin). */
  readonly margin?: number;
  readonly region?: Region;
  readonly transistor?: string;
  /** Its status at that point. */
  readonly status: CheckStatus;
  /** The condition of that point. */
  readonly key: ConditionKey;
  /** The range end of that point; absent at the design's own operating point (the centre). */
  readonly rangeEnd?: string;
}

/** What the points of one check are compared by: the margin as its text gives it (checkMarginText). */
const tightness = (m: CheckMargin): number => voltsOf(m) ?? m.marginPct;

/** The points of `runs` where a check has no margin to read, by its tree key: a point that is not calculated, one
 *  whose numbers are not those of the design, and one where a number that the check reads is missing. */
export const pointsWithout = (runs: readonly ConditionRun[], id: string): PointAt[] =>
  uniqueRuns(runs).flatMap((run) =>
    pointsOf(run).flatMap(({ at }, i) => {
      const m = measuredAt(run, i);
      const status = m && pointCheckResults(m.at).get(id)?.status;
      return status === undefined || status === 'na' ? [at] : [];
    }),
  );

/**
 * For each check, the point where its margin is smallest — the condition, and the range end or
 * the centre — over every point of `runs` where the check has a margin (the same margins the
 * aggregate's tightest one is read over). A number that is missing at a point leaves out only the checks that
 * read it (pointsWithout). Every check that produced a finite margin somewhere
 * is listed, whatever its kind: the question is where THIS check is tightest, not whether it
 * gates. The margin is relative to the limit, and in volts for a check that compares the headroom of a
 * transistor (voltsOf). A point where the check could not be computed (`na`) is not a reading of it. Ties go to
 * the earlier point, in run order and the centre before the range ends. A point where a critical requirement
 * misses by more than the error of the table comes before one where it misses by less. Keyed by tree key.
 */
export function worstPointByCheck(runs: readonly ConditionRun[]): Map<string, CheckWorstPoint> {
  const worst = new Map<string, CheckWorstPoint>();
  const ranks = new Map<string, number>();
  for (const { run, point, at } of measuredPoints(uniqueRuns(runs))) {
    const near = nearMisses(run, point);
    for (const [id, c] of pointCheckResults(at)) {
      if (c.status === 'na' || !Number.isFinite(c.marginPct)) continue;
      const marginPct = clampMargin(c.marginPct);
      const seen = worst.get(id);
      const now = { ...marginOf(c), marginPct };
      const rank = c.status === 'fail' && !near.has(id) ? 0 : 1;
      if (seen && (ranks.get(id)! - rank || tightness(seen) - tightness(now)) <= 0) continue;
      ranks.set(id, rank);
      worst.set(id, {
        id,
        kind: c.kind,
        ...now,
        status: c.status,
        key: run.key,
        ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
      });
    }
  }
  return worst;
}

/**
 * The headroom of each transistor of the sized design (headroomOver), the least first: over the
 * design point and each range end of every condition in `runs`. `key` is the condition whose design
 * point is the first point, so `here` is the headroom there.
 */
export function headroomOfRuns(
  runs: readonly ConditionRun[],
  key: ConditionKey,
): DeviceHeadroom<PointAt>[] {
  const points = uniqueRuns(runs).flatMap((run) =>
    run.points.map(({ rangeEnd, verdict }, i): HeadroomPoint<PointAt> => {
      const at = i === 0 ? run.result : run.result?.rangeEnds?.[i - 1];
      return {
        ...(at && verdict ? { run: at } : {}),
        at: { key: run.key, ...(rangeEnd === undefined ? {} : { rangeEnd }) },
        isDesignPoint: i === 0 && sameCondition(run.key, key),
      };
    }),
  );
  return headroomOver([
    ...points.filter((p) => p.isDesignPoint),
    ...points.filter((p) => !p.isDesignPoint),
  ]);
}
