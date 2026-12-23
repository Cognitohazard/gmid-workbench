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
// has no usable table at the key, the run is NOT EVALUATED — a fourth outcome, never folded
// into "infeasible".
//
// One design across the conditions. A set of conditions is one question about ONE design: it is
// sized once, at the base condition, and every other condition is asked about that same
// hardware — the widths and lengths the base run produced, its currents, and the gate biases it
// needed — with only the operating point re-settled (see cornerCheckDoc). A run that re-sized the
// design at each condition would describe one chip per corner; only one of them is built.
//
// Two questions, never one. FEASIBILITY is asked once, where the design is sized: can this
// design type meet its spec. COMPLIANCE is asked of that one design at every point it is
// promised to work — each condition, at its centre and at each end of the sheet's operating
// range — and is reported as a count of points, with the ones that were not run or could not
// be answered counted apart from the ones that fail.
//
// Pure; zero DOM. Corner is categorical: nothing here interpolates, resamples, clips, or
// merges tables across corners.

import type {
  ConditionDimension,
  ConditionKey,
  DeviceTable,
  OutsideTable,
  QAWarning,
  TableId,
} from '../types';
import { DEFAULT_TEMP_C } from '../constants';
import { UNIT_SPACE } from '../units';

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
  type WithConditionResult,
} from '../condition';
import {
  DEFAULT_DIMENSIONS,
  conditionKeyId,
  conditionKeyOf,
  conditionOf,
  dimensionName,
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
  NamedMargin,
  Region,
  BindingNamer,
  DeviceResolver,
  NamedBinding,
  NodesReport,
  RunOptions,
  SheetBlockReport,
  SheetDoc,
  PointState,
  SheetRefIndex,
  SheetResult,
  SheetSweep,
  Settings,
  SweepOptions,
  SweepSample,
  DesignVerdict,
  SizedVerdict,
  Verdict,
} from '../sheet';
import {
  SWEEP_POINTS,
  bindingCheck,
  clampMargin,
  dcInputs,
  headroomOver,
  limitingCheck,
  marginOf,
  tightestRequirement,
  namedBindings,
  outsideIn,
  resolvedSheet,
  sweepOf,
  sweepable,
  treeCheckResults,
  withParams,
  withoutRange,
  validateSheet,
} from '../sheet';
import { pointedAt } from '../sheet/describe';
import { withValidation } from '../sheet/items';
import { isHardCheck, rangePoints, type CornerKey, type RangePoint } from '../sheet/types';
import {
  hasDesign,
  stopOf,
  incompleteOn,
  isComplete,
  marginReadable,
  type Item,
  type ItemRef,
  type MissedRequirement,
  type SampleStop,
  type UnresolvedDevice,
} from '../sheet/states';
import { notCalculated, withFindings } from '../sheet/items';
import { cornerCheckDoc, withNominalRange, type SizedHardware } from '../sheet/coverage';
import { unwalkedReport } from '../sheet/nodes';
import { evaluateLines, inheritedPolarityWarnings, mixedProcessWarnings } from '../sheet/eval';
import { bindLinesByPolarity } from '../sheet/polarity';
import {
  belowOf,
  linesOf,
  placeOf,
  writtenOf,
  type LinedSheet,
  type Member,
  type TransistorLine,
} from '../sheet/lines';

// --- condition identity --------------------------------------------------------

const isTable = (of: TableId | ConditionKey | DeviceTable): of is DeviceTable =>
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
export function conditionLabel(of: TableId | ConditionKey | DeviceTable): string {
  return labelOf(of, false);
}

/**
 * A condition as a reader reads it, for text shown on screen or in a message: conditionLabel's
 * content, with the corner and the temperature set apart and the temperature written as a
 * temperature — `ss · −40 °C`, `tt · 125 °C, vdd 1.62`, `tt`. conditionLabel stays the key that
 * attributes, stored selections and scripts compare; this one is never compared.
 */
export function conditionText(of: TableId | ConditionKey | DeviceTable): string {
  return labelOf(of, true);
}

/** conditionLabel, or with `shown` conditionText. */
function labelOf(of: TableId | ConditionKey | DeviceTable, shown: boolean): string {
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
): DeviceTable | ConditionKey {
  const at = conditionKeyOf(key);
  return device?.conditions.find((t) => sameCondition(conditionKeyOf(t.id), at)) ?? key;
}

// --- device identity ---------------------------------------------------------

/** Declared channel type, or `unknown` when no table said. Unknown never claims to separate:
 *  two undeclared tables of the same name group together, because refusing to guess is not the
 *  same as knowing they differ. */
export type DevicePolarity = 'n' | 'p' | 'unknown';

/**
 * An `extra` metadata scalar by case-insensitive key. Two reasons it is not a plain property
 * read: `extra` preserves the header's original case verbatim (the strict-superset rule), and
 * a table stored before a header became first-class still carries it here.
 */
export function extraScalar(t: DeviceTable, key: string): string | number | undefined {
  const extra = t.meta.extra;
  if (!extra) return undefined;
  const want = key.toLowerCase();
  for (const [k, v] of Object.entries(extra)) if (k.toLowerCase() === want) return v;
  return undefined;
}

/** The table's process namespace as supplied, or `''` when it declares none. Falls back to the
 *  legacy `extra` entry so a table stored before `# pdk:` was promoted groups with a freshly
 *  imported copy of the same file instead of forming a second, blank-namespace device. */
export function pdkOf(t: DeviceTable): string {
  const declared = t.meta.pdk ?? extraScalar(t, 'pdk');
  return declared === undefined ? '' : String(declared).trim();
}

/** The grouping tuple: process namespace, device name, declared polarity — all normalized, so
 *  case and surrounding space never split one device into two. */
function deviceKeyOf(t: DeviceTable): [string, string, DevicePolarity] {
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
export function deviceUidOf(t: DeviceTable): string {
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
 * One logical device: every loaded table that shares its identity, indexed by condition.
 */
export interface CharacterizedDevice {
  /** The bench-resolved grouping key (process namespace, device name, polarity). Usually every
   *  member's own `deviceUidOf`; blanker members that joined a declared sibling carry the
   *  declared identity (see `groupDevices`). */
  readonly deviceUid: string;
  /** The device name in its source spelling, for display. */
  readonly device: string;
  /** Members in load order. */
  readonly conditions: readonly DeviceTable[];
  /** The conditions the device holds, in load order, once each. A condition two members claim
   *  appears once: it is one condition two tables characterize, and every mode that offers it
   *  offers the condition rather than the tables. */
  readonly keys: readonly ConditionKey[];
  /** Conditions claimed by more than one member. Nothing projects at these: load order is not
   *  a choice between two characterizations, so an ambiguous condition refuses until the bench
   *  removes one or replaces it explicitly. */
  readonly duplicates: readonly ConditionKey[];
  /** The condition a run means by "nominal", or `undefined` when nothing designates one. */
  readonly nominal: DeviceTable | undefined;
  /** Where `nominal` came from: `auto` (the fill rule: by default tt nearest 27 °C), `designated` (a bench choice that
   *  resolved), `unresolved` (a bench choice naming a member that is no longer loaded — the
   *  auto rule is deliberately NOT reapplied, so a stale designation stays visible instead of
   *  silently sliding to another corner), or `none` (no rule produced one). */
  readonly nominalSource: 'auto' | 'designated' | 'unresolved' | 'none';
  /** Which way an `unresolved` designation is unusable, because the two are repaired
   *  differently: the member it names is not loaded (`absent` — designate another), or that
   *  member is loaded but more than one table claims its condition (`ambiguous` — remove all
   *  but one of them). Absent unless `nominalSource` is `unresolved`. */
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
  readonly nominalPassedOver?: readonly DeviceTable[];
}

export interface GroupDevicesOptions {
  /** deviceUid → the identity of the member the bench designates nominal, in the CALLER's id
   *  space. Core never derives a table identity of its own: it compares whatever `uidOf`
   *  returns, so no uid scheme enters the numerics. Supplying a designation without `uidOf`
   *  leaves it unmatchable, which reads as an unresolved designation rather than as no
   *  designation at all. */
  readonly nominalByDevice?: ReadonlyMap<string, string>;
  /** The caller's identity for a table (the bench's content uid). */
  readonly uidOf?: (t: DeviceTable) => string;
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
  tables: readonly DeviceTable[],
  opts?: GroupDevicesOptions,
): CharacterizedDevice[] {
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
  const effKey = (k: readonly [string, string, DevicePolarity]): string => {
    const pdk = effPdk(k);
    const pols = polsByGroup.get(JSON.stringify([pdk, k[1]]));
    const pol = k[2] !== 'unknown' ? k[2] : pols?.size === 1 ? [...pols][0] : 'unknown';
    return JSON.stringify([pdk, k[1], pol]);
  };

  const order: string[] = [];
  const members = new Map<string, DeviceTable[]>();
  for (let i = 0; i < tables.length; i++) {
    const uid = effKey(raw[i]);
    const list = members.get(uid);
    if (list) list.push(tables[i]);
    else {
      members.set(uid, [tables[i]]);
      order.push(uid);
    }
  }
  return order.map((uid) => buildDevice(uid, members.get(uid) ?? [], opts));
}

function buildDevice(
  deviceUid: string,
  conditions: DeviceTable[],
  opts: GroupDevicesOptions | undefined,
): CharacterizedDevice {
  const seen = new Map<string, { key: ConditionKey; count: number }>();
  for (const t of conditions) {
    const key = conditionKeyOf(t.id);
    const id = conditionKeyId(key);
    const hit = seen.get(id);
    if (hit) hit.count++;
    else seen.set(id, { key, count: 1 });
  }
  const keys = [...seen.values()].map((e) => e.key);
  const duplicates = [...seen.values()].filter((e) => e.count > 1).map((e) => e.key);
  return {
    deviceUid,
    device: conditions[0]?.id.device ?? '',
    conditions,
    keys,
    duplicates,
    ...designate(conditions, duplicates, deviceUid, opts),
  };
}

/** The dimensions of a table's condition its file did not declare (TableMeta.filled). */
const assumedCondition = (t: DeviceTable): string[] => {
  const names = Object.keys(conditionKeyOf(t.id));
  return (t.meta.filled ?? []).filter((f) => f !== 'device' && names.includes(dimensionName(f)));
};

/** An automatic nominal, with the fields of its condition that were filled in when there are any. */
function autoNominal(
  t: DeviceTable,
): Pick<CharacterizedDevice, 'nominal' | 'nominalSource' | 'nominalAssumed'> {
  const assumed = assumedCondition(t);
  return assumed.length
    ? { nominal: t, nominalSource: 'auto', nominalAssumed: assumed }
    : { nominal: t, nominalSource: 'auto' };
}

/** The nominal rule: a bench designation if there is one, else a sole member speaking for
 *  itself, else the member whose condition sits at every dimension's fill — by default the tt
 *  member closest to 27 °C (fillMember). Every ambiguity — two tt temperatures equidistant from
 *  27, or two tables claiming the winning condition — yields no designation rather than a
 *  load-order winner, because which characterization is nominal is a statement about the bench,
 *  not about which file arrived first. A designation that lands on a duplicated condition is
 *  unusable the same way a vanished one is: every projection at that condition refuses, so it
 *  reads as unresolved rather than advertising a nominal no run can use.
 *
 *  The automatic rule reads DECLARED conditions only while the device has any: a file that
 *  declares no corner is `tt`, and one that declares no temperature is at 27 °C, by default
 *  rather than by statement, so such a member never wins over a declared one — with a declared
 *  `ss` beside it, the device has no automatic nominal at all. Only a device whose every member
 *  fills its condition in reads them, and its nominal then says which fields were assumed. */
function designate(
  conditions: readonly DeviceTable[],
  duplicates: readonly ConditionKey[],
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
    const uidOf = opts?.uidOf;
    const hit = uidOf && conditions.find((t) => uidOf(t) === wanted);
    if (!hit)
      return { nominal: undefined, nominalSource: 'unresolved', unresolvedNominal: 'absent' };
    if (duplicates.some((d) => sameCondition(d, conditionKeyOf(hit.id))))
      return {
        nominal: undefined,
        nominalSource: 'unresolved',
        unresolvedNominal: 'ambiguous',
        ambiguousAt: conditionKeyOf(hit.id),
      };
    return { nominal: hit, nominalSource: 'designated' };
  }
  if (conditions.length === 1) return autoNominal(conditions[0]);
  const fills = (opts?.dimensions ?? DEFAULT_DIMENSIONS).filter((d) => d.fill !== undefined);
  const declared = conditions.filter((t) => assumedCondition(t).length === 0);
  const pool = declared.length ? declared : conditions;
  // Set aside: the filled-in members the rule would have read, had it read them.
  const setAside = declared.length
    ? conditions.filter((t) => !declared.includes(t) && atTextFills(t, fills))
    : [];
  const passed = setAside.length ? { nominalPassedOver: setAside } : {};
  const near = fills.length ? fillMember(pool, fills) : undefined;
  if (near) return { ...autoNominal(near), ...passed };
  // The rule asked of each condition once: where it lands on one that more than one table
  // claims, that is where a nominal design is sized.
  const once = pool.filter(
    (t, i) =>
      pool.findIndex((u) => sameCondition(conditionKeyOf(u.id), conditionKeyOf(t.id))) === i,
  );
  const landed = fills.length ? fillMember(once, fills) : once.length === 1 ? once[0] : undefined;
  const at = landed && conditionKeyOf(landed.id);
  return at && duplicates.some((d) => sameCondition(d, at))
    ? { nominal: undefined, nominalSource: 'none', ambiguousAt: at, ...passed }
    : { nominal: undefined, nominalSource: 'none', ...passed };
}

/** Whether a table's condition holds every text dimension's fill (by default: its corner is tt). */
const atTextFills = (t: DeviceTable, fills: readonly ConditionDimension[]): boolean => {
  const key = conditionKeyOf(t.id);
  return fills.every(
    (d) => typeof d.fill !== 'string' || key[dimensionName(d.name)] === d.fill.trim().toLowerCase(),
  );
};

/** The single member at every dimension's fill, dimension by dimension in order: a text
 *  dimension keeps the members whose value is its fill, a number dimension the members closest
 *  to its fill (a missing or non-finite value never is). `undefined` unless exactly one member
 *  is left — which covers both an exact straddle (17 and 37 around 27) and a duplicated winning
 *  condition. */
function fillMember(
  pool: readonly DeviceTable[],
  fills: readonly ConditionDimension[],
): DeviceTable | undefined {
  let left = pool.filter((t) => atTextFills(t, fills));
  for (const d of fills) {
    if (typeof d.fill !== 'number') continue;
    const name = dimensionName(d.name);
    const fill = d.fill;
    const dist = (t: DeviceTable): number => {
      const v = conditionKeyOf(t.id)[name];
      return typeof v === 'number' ? Math.abs(v - fill) : NaN;
    };
    const best = Math.min(...left.map(dist).filter(Number.isFinite));
    left = left.filter((t) => dist(t) === best);
  }
  return left.length === 1 ? left[0] : undefined;
}

/** The device's unique table at one condition — the ONE projection rule. `undefined` when no
 *  member claims the condition AND when several do: an ambiguous condition never resolves to a
 *  winner, here or anywhere else. */
export function tableAt(f: CharacterizedDevice, key: ConditionKey): DeviceTable | undefined {
  if (f.duplicates.some((d) => sameCondition(d, key))) return undefined;
  return f.conditions.find((t) => sameCondition(conditionKeyOf(t.id), key));
}

/** One table's swept-axis signature — the shape fact device QA and projection both compare.
 *  Conditions that disagree on it are not one device in any sense a sheet can rely on: a design
 *  that holds on one does not hold on the other. */
export function axisSignature(t: DeviceTable): string {
  return t.grid.axes.map((a) => a.name).join(', ');
}

// --- the run transition ------------------------------------------------------

/** Why a condition could not be evaluated. Kinds, not prose, so a UI can group and act on
 *  them: `absent-condition` and `ambiguous-condition` are fixed at the bench (import the missing
 *  corner, remove the duplicate), `invalid-sheet-or-ref` in the sheet, and
 *  `runtime-evaluation` reports an evaluation that started and did not complete.
 *  `incompatible-table` refuses a device whose members do not sweep the same axes: its
 *  conditions cannot serve one sheet interchangeably, so no condition of it projects until the
 *  imports agree — the same fact device QA reports as an error.
 *
 *  Two are about holding one design across conditions. `no-design` says there is nothing to
 *  hold: the base condition was not evaluated, or several conditions were asked about and none
 *  is the base. `assumed-level` says the design rests on a voltage its sheet types although its
 *  own parts determine it (class `assumed`): held fixed at another condition, a typed guess
 *  proves nothing about the hardware, so the question is declined rather than answered. */
export type ConditionIssueKind =
  | 'absent-condition'
  | 'ambiguous-condition'
  | 'incompatible-table'
  | 'invalid-sheet-or-ref'
  | 'runtime-evaluation'
  | 'no-design'
  | 'assumed-level'
  | 'unrecorded-hold';

/**
 * Why a condition was not evaluated, as data. Its text is conditionIssueText's (./describe.ts).
 *  - `absent-condition`: a device the run needs is not there. `missing: 'device'` — a block names a
 *    device that is not loaded (`block` is the block's path); `missing: 'condition'` — the device
 *    has no table at this condition (`block`, where a block asked for it). Where blocks ask,
 *    `blocks` is every block that names the same binding, `block` first; the issue is said once.
 *  - `ambiguous-condition`: two or more tables of `device` claim this condition.
 *  - `incompatible-table`: the tables of `device` do not sweep the same axes, so none projects.
 *  - `invalid-sheet-or-ref`: validation found an error; `on` is the item it is on, in the item list
 *    the declined run carries (ConditionRun.items), the same list and cause the sheet shows.
 *  - `runtime-evaluation`: the run did not complete; `on` is the failed items whose number is not
 *    there (incompleteOn). Its text is the items' own.
 *  - `no-design`: there is no design to hold. `reason: 'no-base'` — several conditions are asked
 *    about and none is the one the design is sized at; `'no-design-at-base'` — the run at `base`,
 *    where the design is sized, gives no design (hasDesign); `on` is each item it rests on, the
 *    pointers a range end not calculated carries (notCalculated).
 *  - `assumed-level`: the design rests on the levels `names`, classed assumed.
 *  - `unrecorded-hold`: the design run recorded no gate voltage to hold the levels `names` at.
 */
export type ConditionIssue =
  | {
      readonly kind: 'absent-condition';
      readonly device: string;
      readonly missing: 'device' | 'condition';
      readonly block?: string;
      readonly blocks?: readonly string[];
    }
  | {
      readonly kind: 'ambiguous-condition';
      readonly device: string;
      readonly block?: string;
      readonly blocks?: readonly string[];
    }
  | {
      readonly kind: 'incompatible-table';
      readonly device: string;
      readonly block?: string;
      readonly blocks?: readonly string[];
    }
  | { readonly kind: 'invalid-sheet-or-ref'; readonly on: readonly ItemRef[] }
  | { readonly kind: 'runtime-evaluation'; readonly on: readonly ItemRef[] }
  | { readonly kind: 'no-design'; readonly reason: 'no-base' }
  | {
      readonly kind: 'no-design';
      readonly reason: 'no-design-at-base';
      readonly base: ConditionKey;
      readonly on: readonly ItemRef[];
    }
  | { readonly kind: 'assumed-level'; readonly names: readonly ItemRef[] }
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
 * one end of the sheet's claimed operating range. The states are the range-end vocabulary (see
 * RangeEndReport.state), because it is the same question — does this one design, held fixed,
 * still work here — and the two that are not verdicts are kept apart for the same reason:
 * `not-run` was never asked (no design to hold, no table loaded at the condition), `no-answer`
 * was asked and could not be answered (the run did not complete, the data does not reach).
 */
export interface CompliancePoint {
  /** The range end's name. Absent at the centre. */
  readonly rangeEnd?: string;
  /** At a corner of the operating axes, the end of each axis and its value there, in axis order
   *  (RangeEndReport.corner). */
  readonly corner?: CornerKey;
  readonly state: PointState;
  /** The devices this point read beyond their tables (see OutsideTable): the same records the
   *  run's result carries. Absent where every device was read on its table. Such a point is
   *  `no-answer`. */
  readonly outside?: readonly OutsideTable[];
  /** What the design is at this point, from the run's items: at the centre of the condition the
   *  design is sized at, its design verdict; at the centre of a checked condition and at every range
   *  end, the sized-design verdict. Absent where the engine calculated nothing here (a point not run, an
   *  end the engine did not calculate). `state` is still written beside it. */
  readonly verdict?: Verdict<DesignVerdict> | Verdict<SizedVerdict>;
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
      /** This run's own verdict on its hard checks. On the `sized` run that is FEASIBILITY — the
       *  one answer to "can this design type meet the spec". On a `held` run it is the same
       *  reading of a design that was not free to change, which the centre point restates as
       *  compliance. */
      readonly feasible: boolean;
      /** The centre first, then one point per range end the sheet declares, in document order. */
      readonly points: readonly CompliancePoint[];
      /** The sized design over this run's range ends (sizedVerdictOver). Absent where the run has no
       *  range end the engine calculated. */
      readonly endsVerdict?: SizedVerdictOver;
      readonly result: SheetResult;
    }
  | {
      readonly state: 'not-evaluated';
      readonly key: ConditionKey;
      /** `sized` on the base condition's own attempt, `held` everywhere else. */
      readonly design: 'sized' | 'checked';
      readonly issues: readonly ConditionIssue[];
      /** The same points an evaluated run carries, none of them `complies`. */
      readonly points: readonly CompliancePoint[];
      /** The sized design over this run's range ends, as on an evaluated run. */
      readonly endsVerdict?: SizedVerdictOver;
      /** Kept when an evaluation ran and did not stand, so its diagnostics survive the
       *  refusal — the numbers are how an author finds out why. */
      readonly result?: SheetResult;
      /** The item list the issues point into: on a condition declined because the sheet does not
       *  validate, the list validation's findings make (withFindings); on one declined after the
       *  design point ran (it has no design, or it rests on an assumed level), the design point's
       *  list. */
      readonly items?: readonly Item[];
      /** On a condition asked about and declined with no answer, before anything ran: the DC
       *  wiring report saying the check did not run (see unwalkedReport), as a range end declined
       *  the same way carries it. */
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
   *  (bindLinesByPolarity). */
  readonly byPolarity?: (polarity: 'n' | 'p', process: string) => readonly string[];
};

/** Project every device binding to ONE condition: each binding answers with its device's table
 *  at `key`, and with nothing when no device answers to it or the condition does not project.
 *  The one place a binding becomes a table, so a verdict, a chart and a probe taken under it can
 *  never be reading different conditions of the same design. */
export function projectingResolver(deviceOf: DeviceLookup, key: ConditionKey): DeviceResolver {
  // On the preflight's own grounds (canProjectAt): a device whose tables do not sweep the same
  // axes, or that two tables claim here, gives no table, and says why. Asked once per binding.
  const asked = new Map<string, ConditionIssue | undefined>();
  const issue = (binding: string): ConditionIssue | undefined => {
    if (!asked.has(binding)) {
      const device = deviceOf(binding);
      asked.set(binding, device ? canProjectAt(device, key) : undefined);
    }
    return asked.get(binding);
  };
  const resolve = (binding: string): DeviceTable | undefined => {
    const device = deviceOf(binding);
    return device && !issue(binding) ? tableAt(device, key) : undefined;
  };
  const whyNot = (binding: string): UnresolvedDevice => {
    const kind = issue(binding)?.kind;
    return kind ? unresolvedOf(kind) : 'not-loaded';
  };
  // As the lookup names a binding, which knows the device's process; else a loaded device's own
  // name; else the binding as stored.
  const nameOf = (binding: string): string =>
    deviceOf.nameOf?.(binding) ?? deviceOf(binding)?.device ?? binding;
  return Object.assign(resolve, {
    whyNot,
    nameOf,
    ...(deviceOf.byPolarity ? { byPolarity: deviceOf.byPolarity } : {}),
  });
}

/** What a condition's preflight found: the primary device's table at it, and everything that
 *  stops it from being evaluated. */
export interface ConditionPreflight {
  /** `undefined` exactly when the primary device contributed a refusal. */
  readonly primary: DeviceTable | undefined;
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
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
): ConditionPreflight {
  return preflightBindings(namedBindings(doc, refs).bindings, primaryDevice, key, deviceOf);
}

function preflightBindings(
  bindings: readonly NamedBinding[],
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
): ConditionPreflight {
  const issues: ConditionIssue[] = [];
  const primary = memberFor(primaryDevice, key, issues);
  // Each binding is asked once, and its issue names every block that names it.
  const blocksOf = new Map<string, string[]>();
  for (const b of bindings) blocksOf.set(b.binding, [...(blocksOf.get(b.binding) ?? []), b.path]);
  for (const [binding, blocks] of blocksOf) {
    const b = { binding, path: blocks[0] };
    const device = deviceOf(b.binding);
    if (!device) {
      issues.push({
        kind: 'absent-condition',
        device: b.binding,
        missing: 'device',
        block: b.path,
        blocks,
      });
      continue;
    }
    // A child bound to the primary's own device was already preflighted above; a second
    // issue for the same missing condition would list one problem twice.
    if (device.deviceUid === primaryDevice.deviceUid) continue;
    memberFor(device, key, issues, blocks);
  }
  return { primary, issues };
}

/** Everything a run needs that does not depend on WHICH condition it is: the materialized tree,
 *  its validation warnings, the structural errors that stop every condition alike, and the
 *  bindings to preflight. Computed once per sheet rather than once per condition — a set of
 *  conditions is one question about one sheet. */
interface PreparedRun {
  /** References materialized. */
  readonly doc: SheetDoc;
  /** `validateSheet` on the resolved tree — folded into every result, which is what `runSheet`
   *  does with them, and read here for the blockers so the sheet is validated once, not twice. */
  readonly warnings: readonly QAWarning[];
  readonly blockers: readonly ConditionIssue[];
  /** The item list validation's findings make (withFindings), where there are blockers. */
  readonly items?: readonly Item[];
  readonly bindings: readonly NamedBinding[];
  /** The assumed DC inputs of the resolved tree — a fact about the document, so it is the same
   *  for every condition and attached to each result as `runSheet` attaches it. */
  readonly assumptions: readonly string[];
}

/** The channel type a device's tables declare (the first that declares one). */
const channelOf = (d: CharacterizedDevice): 'n' | 'p' | undefined =>
  d.conditions.find((t) => t.meta.polarity)?.meta.polarity?.device;

/** The sheet as the engine evaluates it for `primaryDevice` (bindLinesByPolarity, which every
 *  evaluation applies): its blocks bound or withheld by declared channel type, so a run
 *  preflights the devices it will size on. */
function boundForRun(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  deviceOf: DeviceLookup,
): LinedSheet {
  const byPolarity = deviceOf.byPolarity;
  const first = primaryDevice.conditions[0];
  if (!byPolarity || !first) return doc;
  const process = pdkOf(first);
  return bindLinesByPolarity(doc, channelOf(primaryDevice), {
    byPolarity: (p) => byPolarity(p, process),
    polarityOf: (b) => {
      const d = deviceOf(b);
      return d && channelOf(d);
    },
  }).doc;
}

function prepareRun(doc: SheetDoc, refs?: SheetRefIndex): PreparedRun {
  const resolved = resolvedSheet(doc, refs);
  const warnings = validateSheet(resolved.doc);
  // A name declared twice stops no run: the evaluation withholds what reads the name, and its
  // result carries the same finding.
  const errors = [...resolved.warnings, ...warnings].filter(
    (w) => w.severity === 'error' && w.rule !== 'sheet-structure',
  );
  // Each finding on the item it is about, with the cause the sheet gives it: the same function the
  // sheet's own run uses for validation's findings, from the findings alone.
  const blockers = errors.map((w): ConditionIssue => ({
    kind: 'invalid-sheet-or-ref',
    on: withFindings([], [w], resolved.doc, 'validation', { uncovered: true }).map(refOf),
  }));
  return {
    doc: resolved.doc,
    warnings,
    blockers,
    ...(errors.length
      ? { items: withFindings([], errors, resolved.doc, 'validation', { uncovered: true }) }
      : {}),
    assumptions: dcInputs(resolved.doc).assumed,
    // The tree is already resolved, so this walk adds no warnings of its own.
    bindings: blockers.length ? [] : namedBindings(resolved.doc).bindings,
  };
}

/**
 * Evaluate one sheet at exactly ONE condition — the single transition, never assembled ad hoc
 * by a caller, because every honest state depends on doing these steps in this order:
 *
 * 1. resolve references and validate; a sheet that is structurally broken is not evaluated,
 * 2. preflight the primary device and every explicitly bound child AT `key`; a missing or
 *    ambiguous table refuses BEFORE the engine sees it, since an unresolved device inside the
 *    engine is an ordinary infeasibility and would read as "infeasible",
 * 3. evaluate, projecting every named binding to `key` through one resolver,
 * 4. require the run to COMPLETE (no error-severity diagnostics): a run that produced no usable
 *    numbers is not evaluated either, with its result kept for diagnostics. What happened at a
 *    range end never refuses the run — it is that end's own compliance point.
 *
 * Children that name no device inherit the already-projected parent table, so the whole tree
 * evaluates at one condition without the resolver being consulted for them.
 */
export function runCondition(
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  opts: RunOptions = {},
): ConditionRun {
  return runPrepared(
    prepareRun(doc, refs),
    primaryDevice,
    key,
    deviceOf,
    undefined,
    opts.settings,
    opts.operatingPoint === true,
  );
}

/**
 * One design asked about at a SET of conditions. The design is sized once, at `base` — or, when
 * no base is given, at the single condition asked about — by the same transition `runCondition`
 * makes. Every other condition is then asked about THAT hardware: its givens rewritten to the
 * widths, lengths and currents the base run produced and its imposed nodes fixed by the gate
 * biases it needed (cornerCheckDoc), evaluated on that condition's tables with the operating point
 * free to re-settle. So the run at the base reads `design: 'sized'` and every other `'checked'`.
 *
 * The base condition is part of every answer — feasibility is its verdict — so its run is
 * returned first when `keys` does not ask for it.
 *
 * Refusals, each answered per condition and never folded into a verdict:
 *  - several conditions and no base: nothing says where the design is sized (`no-design`);
 *  - the base was not evaluated: there is no hardware to hold (`no-design`);
 *  - the design rests on an assumed voltage: holding a typed guess across conditions would
 *    report on a design nobody can build (`assumed-level`). The check is the sheet's own list
 *    of assumed inputs, which is every one that reaches a device's sizing — wider than the ones
 *    that reach a bias, so a guess that only scales a width declines the question too.
 * Everything that does not depend on the condition (resolving, validating, collecting bindings)
 * is done once for the set.
 */
export function runConditions(
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts: RunOptions = {},
): ConditionRun[] {
  return runSet(
    prepareRun(doc, refs),
    primaryDevice,
    keys,
    deviceOf,
    base,
    opts.settings,
    opts.operatingPoint === true,
  );
}

/** runConditions on a sheet already prepared — the one place a design is sized at one condition
 *  and held at the others, shared by the condition runs and the held sweep (sweepAtCondition). */
function runSet(
  prepared: PreparedRun,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base: ConditionKey | undefined,
  settings: Settings | undefined,
  operatingPoint = false,
): ConditionRun[] {
  if (keys.length === 0) return [];
  /** A condition that cannot be asked about the sized design: what is wrong with THIS condition
   *  comes first — a table missing here, or a sheet that does not validate, is a fact about the
   *  bench that stays true whatever happens to the design, and the fix is a different one. */
  const declined = (
    key: ConditionKey,
    state: 'not-run' | 'no-answer',
    issue: ConditionIssue,
    pointed?: readonly Item[],
  ): ConditionRun => {
    const here = prepared.blockers.length
      ? prepared.blockers
      : preflightBindings(prepared.bindings, primaryDevice, key, deviceOf).issues;
    return here.length
      ? refused(prepared, key, 'checked', 'not-run', here)
      : refused(prepared, key, 'checked', state, [issue], pointed);
  };
  const at = base ?? (keys.length === 1 ? keys[0] : undefined);
  if (at === undefined)
    return keys.map((key) => declined(key, 'not-run', { kind: 'no-design', reason: 'no-base' }));

  // The design's own run alone keeps each device's full operating point (see
  // RunOptions.operatingPoint): a checked condition reads the same devices elsewhere.
  const sized = runPrepared(
    prepared,
    primaryDevice,
    at,
    deviceOf,
    undefined,
    settings,
    operatingPoint,
  );
  const asked = keys.some((k) => sameCondition(k, at)) ? keys : [at, ...keys];
  if (asked.length === 1) return [sized];

  const held = heldFrom(prepared, sized, at);
  return asked.map((key): ConditionRun => {
    if (sameCondition(key, at)) return sized;
    if (!('issue' in held))
      return runPrepared(prepared, primaryDevice, key, deviceOf, held, settings);
    return declined(key, held.state, held.issue, held.items);
  });
}

/** The design that the run at `at` sized, held for the other conditions; or what stops it being held
 *  anywhere else. A design that was not sized was never asked about (`not-run`); one resting on an
 *  assumed level was asked and is declined (`no-answer`). */
function heldFrom(
  prepared: PreparedRun,
  sized: ConditionRun,
  at: ConditionKey,
):
  | SizedHardware
  | { state: 'not-run' | 'no-answer'; issue: ConditionIssue; items?: readonly Item[] } {
  const items = sized.result?.items;
  if (!sized.result || !items || !hasDesign(items))
    return {
      state: 'not-run',
      issue: {
        kind: 'no-design',
        reason: 'no-design-at-base',
        base: at,
        on: items ? designOn(items) : [],
      },
      items,
    };
  if (prepared.assumptions.length)
    return {
      state: 'no-answer',
      issue: { kind: 'assumed-level', names: prepared.assumptions.map(valueRef) },
      items,
    };
  return withNominalRange(cornerCheckDoc(linesOf(prepared.doc), sized.result), sized.result);
}

/** What one checked point of a design gives a search (PointProbe). */
export interface ProbedPoint {
  /** Whether the point has an answer: every value of it was calculated. */
  readonly answered: boolean;
  /** Every check of the tree there, by its tree key (treeCheckResults). */
  readonly checks: ReadonlyMap<string, CheckResult>;
  /** The run the point was read from: where it has no answer, it says why. */
  readonly run: ConditionRun;
}

/** One sheet asked one checked point at a time (see pointProbe). */
export interface PointProbe {
  /** The sheet as it is evaluated. */
  readonly doc: SheetDoc;
  /** Every checked point: the design point first, then the ends of its range, then each other
   *  condition's own point and ends. */
  readonly points: readonly PointAt[];
  /** The tables that the devices below `chain` are sized on, one for each condition that has one. */
  tables(chain: readonly { readonly name: string }[]): DeviceTable[];
  /** The design with the params in `set` at those values, asked at `point` alone. */
  at(set: Readonly<Record<string, number>>, point: PointAt): ProbedPoint;
}

/**
 * The checked points of runConditions asked one at a time, for a search that rejects most of its
 * trial values at one point and needs the others only where that one passes. Each point gives what
 * runConditions gives there: the design is sized at `base`, and every other point holds it. The
 * points of one set of values share its sized design and each condition's own point.
 */
export function pointProbe(
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts: Pick<RunOptions, 'settings'> = {},
): PointProbe {
  const prepared = prepareRun(doc, refs);
  const sizedAt = base ?? keys[0];
  const asked = [sizedAt, ...keys.filter((k) => !sameCondition(k, sizedAt))];
  const ends = rangePoints(prepared.doc).map((e) => e.name);
  const bound = boundForRun(linesOf(prepared.doc), primaryDevice, deviceOf);
  const run = (p: PreparedRun, key: ConditionKey, held?: SizedHardware, end?: EndAsked) =>
    runPrepared(p, primaryDevice, key, deviceOf, held, opts.settings, false, end);

  /** The design at one set of values: its run where it is sized, the design held from it, and each
   *  condition's own point, each made once and only where it is asked for. */
  const designAt = (set: Readonly<Record<string, number>>) => {
    const here: PreparedRun = { ...prepared, doc: withParams(prepared.doc, set) };
    const sized = run({ ...here, doc: withoutRange(here.doc) }, sizedAt);
    let held: ReturnType<typeof heldFrom> | undefined;
    const centres = new Map([[conditionKeyId(sizedAt), sized]]);
    const centre = (key: ConditionKey): ConditionRun => {
      const id = conditionKeyId(key);
      let out = centres.get(id);
      if (!out) {
        held ??= heldFrom(here, sized, sizedAt);
        out =
          'issue' in held
            ? refused(here, key, 'checked', held.state, [held.issue], held.items)
            : run(here, key, { ...held, doc: withoutRange(held.doc) });
        centres.set(id, out);
      }
      return out;
    };
    return ({ key, rangeEnd }: PointAt): ConditionRun => {
      const own = centre(key);
      if (rangeEnd === undefined || !own.result) return own;
      const end = { rangePoint: rangeEnd, centre: own.result };
      if (sameCondition(key, sizedAt)) return run(here, key, undefined, end);
      return held && !('issue' in held) ? run(here, key, held, end) : own;
    };
  };
  let last: { readonly id: string; readonly at: ReturnType<typeof designAt> } | undefined;

  return {
    doc: prepared.doc,
    points: asked.flatMap((key) => [{ key }, ...ends.map((rangeEnd) => ({ key, rangeEnd }))]),
    tables: (chain) => {
      // The table a chain is sized on is the one the last block that names a device is bound to.
      let at: LinedSheet | TransistorLine | undefined = bound;
      let device: CharacterizedDevice | undefined = primaryDevice;
      for (const { name } of chain) {
        const b: Member | undefined = at && placeOf(at).members.find((q) => q.name === name);
        if (b?.device !== undefined) device = deviceOf(b.device);
        at = b && belowOf(b);
      }
      return asked.flatMap((key) => (device && tableAt(device, key)) ?? []);
    },
    at: (set, point) => {
      const id = JSON.stringify(set);
      if (last?.id !== id) last = { id, at: designAt(set) };
      const made = last.at(point);
      const { rangeEnd } = point;
      const report =
        rangeEnd === undefined
          ? made.result
          : made.result?.rangeEnds?.find((e) => e.name === rangeEnd);
      const state = made.points.find((p) => p.rangeEnd === rangeEnd)?.state;
      return {
        answered: state === 'complies' || state === 'does-not-comply',
        checks: report
          ? treeCheckResults({ checks: report.checks, blocks: report.blocks })
          : new Map(),
        run: made,
      };
    },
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
  /** `sized`: each sample sized the design at `key` with the knob at its value, and `feasible`
   *  is that design's feasibility. `held`: each sample sized the design at `base` with the knob
   *  at its value and held it at `key` — widths, lengths, currents and gate biases fixed, the
   *  operating point re-settled — so its margins are that sized design's there, and `feasible`
   *  reads whether it complies at its own operating point, which is compliance, not
   *  feasibility. */
  readonly design: 'sized' | 'checked';
}

/**
 * Trace a sheet across one parameter's slider range at ONE condition, `key`. Without a `base`, or
 * with `base` the same condition, each sample sizes the design at `key` — the numbers sweepSheet
 * gives on `key`'s tables. With another `base`, each sample is the two-condition question
 * runConditions answers: the design sized at `base` with the knob at that value, then held at
 * `key` by the same hold (cornerCheckDoc), and the sample reads the corner check. So the curve is where
 * the design built for each knob value keeps working at `key`, and it is twice the work of a plain
 * sweep, not one sweep per condition.
 *
 * A sample refused before anything ran — the base did not stand, a table is missing, the design
 * rests on an assumed level — carries no margins; one that ran and did not complete carries what
 * it measured with `stands` false, as a plain sweep's does. Neither is feasible, and the reason is
 * the run's, as the condition breakdown reports it. Validation and binding collection run once
 * for the sweep, as sweepOf validates once. Pure; never throws.
 */
export function sweepAtCondition(
  doc: SheetDoc,
  param: string,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  opts: SweepOptions & { readonly base?: ConditionKey; readonly points?: number } = {},
): ConditionSweep {
  const base = opts.base ?? key;
  const design = sameCondition(base, key) ? 'sized' : 'checked';
  const v = doc.params.find((p) => p.name === param);
  // Prepared once, at the stand-in value sweepOf validates with; each sample swaps in its own
  // document, which differs from it only in the swept value.
  const prepared = prepareRun(sweepable(v) ? withParams(doc, { [param]: v.min }) : doc, refs);
  const sample = (d: SheetDoc): SweepSample => {
    const runs = runSet(
      { ...prepared, doc: d },
      primaryDevice,
      [key],
      deviceOf,
      base,
      opts.settings,
    );
    const run = runs.find((r) => sameCondition(r.key, key));
    if (!run) return { feasible: false, stands: false };
    // Passing is read from the centre's verdict: feasible where the design is sized here,
    // compliant where the design sized at `base` is held here. Completeness is the run's state.
    const own = run.points[0]?.verdict;
    const verdict = own?.verdict;
    const sizedAt = runs.find((r) => sameCondition(r.key, base));
    return {
      stop: own ? stopOf(own) : declinedStop(run, sizedAt),
      ...(run.result ? { res: run.result } : {}),
      feasible: verdict === (design === 'sized' ? 'feasible' : 'compliant'),
      stands: run.state === 'evaluated',
      complete: run.state === 'evaluated',
      ...(verdict !== undefined ? { verdict } : {}),
    };
  };
  // An edge is located with the sweep's own sample, less the range ends: passing — feasible where
  // the design is sized, complying at the condition's own point in a corner check — never reads them.
  // Not checked (SweepOptions.range), the samples do not read them either.
  const range = opts.range ?? 'not-checked';
  const sweep = sweepOf(
    range === 'checked' ? doc : withoutRange(doc),
    param,
    opts.points ?? SWEEP_POINTS,
    refs,
    sample,
    opts.windows ? (d) => sample(withoutRange(d)) : undefined,
    range,
  );
  return { ...sweep, key, base, design };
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

/** A condition nothing was evaluated at: every one of its points in the one `state`. */
function refused(
  prepared: PreparedRun,
  key: ConditionKey,
  design: 'sized' | 'checked',
  state: 'not-run' | 'no-answer',
  issues: readonly ConditionIssue[],
  pointed?: readonly Item[],
): ConditionRun {
  const items =
    prepared.items && issues.some((i) => i.kind === 'invalid-sheet-or-ref')
      ? prepared.items
      : pointed;
  const point = (end?: RangePoint): CompliancePoint => ({
    ...(end === undefined ? {} : { rangeEnd: end.name }),
    ...(end?.corner ? { corner: end.corner } : {}),
    state,
  });
  const ends = rangePoints(prepared.doc);
  const nodes = state === 'no-answer' ? unwalkedReport(linesOf(prepared.doc)) : undefined;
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

/** One condition of a prepared sheet: sized here, or — given `held` — the sized design re-biased
 *  here. The two differ in which document the engine sees and in how the centre point is read:
 *  a sized design answers for itself, a held one is classified like a range end (cornerCheckOutcome). */
function runPrepared(
  given: PreparedRun,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  held?: SizedHardware,
  settings?: Settings,
  operatingPoint = false,
  end?: EndAsked,
): ConditionRun {
  const design = held ? 'checked' : 'sized';
  const prepared = given;
  if (prepared.blockers.length) return refused(prepared, key, design, 'not-run', prepared.blockers);
  // The devices preflighted are the ones the engine will size on: with the blocks it binds by
  // their declared channel type (boundForRun).
  const toRun = held?.doc ?? linesOf(prepared.doc);
  const runDoc = boundForRun(toRun, primaryDevice, deviceOf);
  const bindings = runDoc === toRun ? prepared.bindings : namedBindings(writtenOf(runDoc)).bindings;
  const { primary, issues } = preflightBindings(bindings, primaryDevice, key, deviceOf);
  // A device with no single table here, a block's or the sheet's own, does not stop the design
  // from being sized: the engine sizes the rest, withholds what reads that device, and says so in
  // its verdict, so the run answers as runSheet does for the same sheet and tables. The issues
  // stay on the run, naming each device and its fix. A checked condition has no design of its own
  // and is refused as before.
  const unbound = issues.filter(unresolvable);
  const sizedWithout = !held && unbound.length > 0 && unbound.length === issues.length;
  if (issues.length && !sizedWithout) return refused(prepared, key, design, 'not-run', issues);
  // A hold the base run recorded no value for has nothing to be held at (see cornerCheckDoc).
  if (held?.unrecorded.length)
    return refused(prepared, key, design, 'no-answer', [
      { kind: 'unrecorded-hold', names: held.unrecorded.map(valueRef) },
    ]);

  // `runSheet`'s two halves, with its validation pass already in hand: the doc is resolved and
  // validated above, so this is exactly what it would return — an error-free validation neither
  // blocks the verdict nor changes a warning.
  const doc = held ? writtenOf(held.doc) : prepared.doc;
  // Where the sheet's own device gives no table, the engine is told why (DeviceResolver.ownDevice).
  const own =
    primary === undefined
      ? issues.find((i) => unresolvable(i) && 'device' in i && i.block === undefined)
      : undefined;
  const projected = projectingResolver(deviceOf, key);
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
      ? Object.assign((b: string) => projected(b), {
          ...(projected.nameOf ? { nameOf: projected.nameOf } : {}),
          ...(projected.whyNot ? { whyNot: projected.whyNot } : {}),
          ownDevice: { name: ownName(), problem: unresolvedOf(own.kind) },
        })
      : projected;
  const evaluated = evaluateLines(toRun, primary, resolve, {
    cornerCheck: held !== undefined,
    assumed: prepared.assumptions,
    settings,
    ...(operatingPoint ? { operatingPoint: true } : {}),
    ...end,
  });
  // As runSheet does: a block sized on a table of the other polarity is said once for this run,
  // with the tables this condition binds (see inheritedPolarityWarnings); so is a block bound to a
  // device of another process (mixedProcessWarnings).
  const bound = [
    ...inheritedPolarityWarnings(toRun, primary, resolve),
    ...mixedProcessWarnings(toRun, primary, resolve),
  ];
  const result: SheetResult = {
    ...withValidation([...prepared.warnings, ...bound], evaluated, doc, evaluated.items ?? []),
    assumptions: [...prepared.assumptions],
  };
  // Whether every number of the run is there (isComplete): what a condition that was not evaluated
  // means, apart from what the design is.
  const completed = isComplete(result);

  // The centre, classified once by the engine (pointOutcome): a design resting on an assumed level
  // has no compliance answer anywhere (the engine has already declined its range ends for the same
  // reason); a sized design is read like a range end; the sized design answers for itself — it
  // complies where it is feasible.
  const outcome = evaluated.point;
  const outside = outsideIn(evaluated);
  // The centre's verdict, as the engine wrote it: the design verdict where the design is sized, the
  // sized-design verdict where the design sized elsewhere is held here.
  const verdict: Verdict<DesignVerdict> | Verdict<SizedVerdict> | undefined = !result.items
    ? undefined
    : held
      ? result.sizedVerdict
      : result.verdict;
  const centre: CompliancePoint = {
    state: outcome?.state ?? 'no-answer',
    ...(outside.length ? { outside } : {}),
    ...(verdict ? { verdict } : {}),
  };
  const points: CompliancePoint[] = [
    centre,
    ...(result.rangeEnds ?? []).map((e): CompliancePoint => ({
      rangeEnd: e.name,
      ...(e.corner ? { corner: e.corner } : {}),
      state: e.state,
      ...(e.outside ? { outside: e.outside } : {}),
      ...(e.verdict ? { verdict: e.verdict } : {}),
    })),
  ];

  const endsVerdict = sizedVerdictOver(points.slice(1).map((point) => ({ key, point })));
  const ends = endsVerdict ? { endsVerdict } : {};
  // A run that is complete is evaluated even where a device gave no table: the sheet did not read
  // it (a sheet with no device of its own, sized through its blocks).
  if (!completed)
    return {
      state: 'not-evaluated',
      key,
      design,
      issues: [...unbound, runtimeIssue(result)],
      points,
      ...ends,
      result,
    };
  return {
    state: 'evaluated',
    key,
    design,
    ...(held?.assumedSource.length ? { assumedSource: [...held.assumedSource] } : {}),
    feasible: result.feasible,
    points,
    ...ends,
    result,
  };
}

/** Whether one condition of a device can project at all, and why not when it cannot — the ONE
 *  statement of the three projection refusals, shared by the run transition and by any caller
 *  that must ask the question before evaluating (the picker preflights with it, so it never
 *  ranks a candidate the sheet panel would then refuse). `undefined` means the device has a
 *  unique, compatible table at the condition. */
export function canProjectAt(
  device: CharacterizedDevice,
  key: ConditionKey,
): ConditionIssue | undefined {
  if (new Set(device.conditions.map(axisSignature)).size > 1)
    return { kind: 'incompatible-table', device: device.device };
  if (device.duplicates.some((d) => sameCondition(d, key)))
    return { kind: 'ambiguous-condition', device: device.device };
  if (!tableAt(device, key))
    return { kind: 'absent-condition', device: device.device, missing: 'condition' };
  return undefined;
}

/** The device's table at `key`, or `undefined` with the refusal appended to `issues`, naming the
 *  `blocks` that ask for it (none for the sheet's own device). */
function memberFor(
  device: CharacterizedDevice,
  key: ConditionKey,
  issues: ConditionIssue[],
  blocks?: readonly string[],
): DeviceTable | undefined {
  const issue = canProjectAt(device, key);
  if (issue) {
    issues.push({ ...issue, ...(blocks === undefined ? {} : { block: blocks[0], blocks }) });
    return undefined;
  }
  return tableAt(device, key);
}

/** A preflight issue the engine can size around (runPrepared): a block's device with no single
 *  table at the condition (not loaded, none at it, more than one claiming it, or tables that
 *  disagree), or the sheet's own device where more than one table claims the condition or its
 *  tables disagree. A sheet asked at a condition its own device has no table at is refused. */
const unresolvable = (i: ConditionIssue): boolean =>
  'device' in i &&
  (i.block !== undefined
    ? i.kind === 'absent-condition' ||
      i.kind === 'ambiguous-condition' ||
      i.kind === 'incompatible-table'
    : i.kind === 'ambiguous-condition' || i.kind === 'incompatible-table');

/** Why a device gives no table here, from its preflight issue's kind. */
const unresolvedOf = (kind: ConditionIssue['kind']): UnresolvedDevice =>
  kind === 'ambiguous-condition'
    ? 'ambiguous'
    : kind === 'incompatible-table'
      ? 'incompatible'
      : 'not-at-condition';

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

/** What one sized design is over several points, and the points that decide it. */
export interface SizedVerdictOver {
  readonly verdict: SizedVerdict;
  /** The points that decide the verdict: the non-compliant ones; the ones with no operating point;
   *  for undetermined, the undetermined ones and the ones the engine did not calculate; none where
   *  the design is compliant at every point. */
  readonly decidedBy: readonly PointAt[];
}

/**
 * The order in which one sized-design verdict over several points is decided: the first word any point
 * has decides; compliant only where every point is. A point the engine did not calculate counts as
 * undetermined. Where "no operating point" stands in this order is open; it is kept here, in one
 * place, so that a ruling changes one line.
 */
export const HELD_PRECEDENCE: readonly Exclude<SizedVerdict, 'compliant'>[] = [
  'non-compliant',
  'no-operating-point',
  'undetermined',
];

/**
 * One sized-design verdict over a list of points (HELD_PRECEDENCE), with the points that decide it. A point
 * with no verdict was not calculated. Absent where no point in the list has a verdict. Reads only
 * each point's verdict word, and copies nothing from the points.
 */
export function sizedVerdictOver(
  points: readonly { readonly key: ConditionKey; readonly point: CompliancePoint }[],
): SizedVerdictOver | undefined {
  if (!points.some((p) => p.point.verdict)) return undefined;
  const at = (p: (typeof points)[number]): PointAt => ({
    key: p.key,
    ...(p.point.rangeEnd === undefined ? {} : { rangeEnd: p.point.rangeEnd }),
  });
  const word = (p: (typeof points)[number]): SizedVerdict =>
    (p.point.verdict?.verdict as SizedVerdict | undefined) ?? 'undetermined';
  for (const verdict of HELD_PRECEDENCE) {
    const deciding = points.filter((p) => word(p) === verdict);
    if (deciding.length) return { verdict, decidedBy: deciding.map(at) };
  }
  return { verdict: 'compliant', decidedBy: [] };
}

/** The checked points of a set of runs: every point but the centre of the condition the design is
 *  sized at, in run order and the centre before the range ends. */
const checkedPointsOf = (
  runs: readonly ConditionRun[],
): { key: ConditionKey; point: CompliancePoint }[] =>
  runs.flatMap((r) =>
    r.points
      .filter((_, i) => !(r.design === 'sized' && i === 0))
      .map((point) => ({ key: r.key, point })),
  );

// --- aggregation -------------------------------------------------------------

export interface ConditionAggregate {
  /**
   * FEASIBILITY — one answer, about the design where it was sized: can this design type meet
   * its spec at the base condition. Never a count and never moved by another condition or a
   * range end. `no-answer`: the base run started and did not complete — except a run whose centre
   * the engine reads as not complying (a solved wire with no crossing in the range the wiring
   * gives it), which is `infeasible`. `not-run`: nothing was sized — no base condition, or its
   * tables are not there.
   */
  readonly feasibility: 'feasible' | 'infeasible' | 'no-answer' | 'not-run';
  /** The condition feasibility was asked at. Absent when the design was sized nowhere. */
  readonly base?: ConditionKey;
  /** What the design is where it was sized: the design verdict of the base run's centre, with the
   *  failed items it rests on. Absent where nothing was sized or the engine calculated nothing. */
  readonly verdict?: Verdict<DesignVerdict>;
  /** Every checked point — each range end of every condition and the centre of each condition the
   *  design is checked at — counted by its sized-design verdict; a point the engine calculated nothing at is
   *  `notCalculated`. `total` is every point but the base condition's centre. */
  readonly checkedPoints: {
    readonly compliant: number;
    readonly nonCompliant: number;
    readonly noOperatingPoint: number;
    readonly undetermined: number;
    readonly notCalculated: number;
    readonly total: number;
  };
  /** The sized design over those same points (sizedVerdictOver). Absent where the engine calculated
   *  none of them. */
  readonly sizedVerdict?: SizedVerdictOver;
  /** The points the margins below are read at (measuredPoints), and every point, with what the
   *  others are: not calculated, a point with no verdict, as in checkedPoints (`notCalculated`); or
   *  calculated with no margin to read, because the verdict there says nothing of the design or the
   *  run is not complete (`unreadable`). */
  readonly marginPoints: {
    readonly read: number;
    readonly unreadable: number;
    readonly notCalculated: number;
    readonly total: number;
  };
  /**
   * COMPLIANCE — a count over points, never a single word: `total` is conditions × (the centre
   * + every declared range end), and each point lands in exactly one bucket. Not-run and
   * no-answer are counted apart and folded into neither verdict, so "complies at 5 of 9" can
   * never hide whether the other four failed or were simply not answered.
   */
  readonly compliance: {
    readonly complies: number;
    readonly doesNotComply: number;
    readonly noAnswer: number;
    readonly notRun: number;
    readonly total: number;
  };
  /** The smallest hard-check relative margin over every point whose checks were measured, with
   *  the check and the point that own it — where the sized design is closest to failing, or
   *  failing worst. `null` when no point produced a measurable margin. Clamped like every other
   *  margin comparison (see clampMargin); the clamp is monotone, so clamping the minimum is the
   *  minimum of the clamped. */
  readonly worst: {
    readonly id: string;
    readonly marginPct: number;
    /** In volts, on the check of a device's region requirement (CheckMargin). */
    readonly margin?: number;
    readonly region?: Region;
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

/** How a point is counted, in agreement with its verdict. A requirement that fails there decides it,
 *  so such a point does not comply although its run gave no complete answer. An undetermined point
 *  gives no answer although each of its checks passes, for example where an equation reads a name
 *  that nothing defines. */
export function pointState(point: CompliancePoint): PointState {
  const v = point.verdict?.verdict;
  if (v === 'non-compliant' || v === 'infeasible' || v === 'no-operating-point')
    return 'does-not-comply';
  return v === 'undetermined' ? 'no-answer' : point.state;
}

/**
 * Fold per-condition runs into what a header can honestly say: feasibility and compliance,
 * answered apart, neither inferred from the other. A design that is feasible and loses a range
 * end at one corner is feasible and does not comply there — two facts, two places.
 */
export function aggregateConditionRuns(runs: readonly ConditionRun[]): ConditionAggregate {
  const unique = uniqueRuns(runs);

  const sized = unique.find((r) => r.design === 'sized');
  // A base run that did not complete is no answer, unless the engine read its centre as a design
  // that does not comply. A search that found no crossing is not that: its centre is no answer
  // (see pointOutcome).
  const feasibility: ConditionAggregate['feasibility'] = !sized
    ? 'not-run'
    : sized.state === 'evaluated'
      ? sized.feasible
        ? 'feasible'
        : 'infeasible'
      : sized.result
        ? sized.points[0]?.state === 'does-not-comply'
          ? 'infeasible'
          : 'no-answer'
        : 'not-run';

  const compliance = { complies: 0, doesNotComply: 0, noAnswer: 0, notRun: 0, total: 0 };
  const BUCKET = {
    complies: 'complies',
    'does-not-comply': 'doesNotComply',
    'no-answer': 'noAnswer',
    'not-run': 'notRun',
  } as const;
  for (const r of unique)
    for (const pt of r.points) {
      compliance[BUCKET[pointState(pt)]]++;
      compliance.total++;
    }
  const checkedPoints = {
    compliant: 0,
    nonCompliant: 0,
    noOperatingPoint: 0,
    undetermined: 0,
    notCalculated: 0,
    total: 0,
  };
  const HELD = {
    compliant: 'compliant',
    'non-compliant': 'nonCompliant',
    'no-operating-point': 'noOperatingPoint',
    undetermined: 'undetermined',
  } as const;
  const held = checkedPointsOf(unique);
  for (const { point } of held) {
    const v = point.verdict?.verdict as SizedVerdict | undefined;
    checkedPoints[v === undefined ? 'notCalculated' : HELD[v]]++;
    checkedPoints.total++;
  }
  const sizedVerdict = sizedVerdictOver(held);
  const verdict = sized?.points[0]?.verdict as Verdict<DesignVerdict> | undefined;
  let worst: ConditionAggregate['worst'] = null;
  let tightest: ConditionAggregate['tightest'];
  const onLimit = new Map<string, { key: ConditionKey; rangeEnd?: string }[]>();
  const measured = measuredPoints(unique);
  for (const { run, point, at } of measured) {
    const where = {
      key: run.key,
      ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
    };
    for (const [id, c] of treeCheckResults({ checks: at.checks, blocks: at.blocks }))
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
      const status = treeCheckResults({ checks: at.checks, blocks: at.blocks }).get(
        limiting.id,
      )!.status;
      worst = { ...limiting, marginPct, status, ...where };
    }
  }
  return {
    feasibility,
    ...(sized ? { base: sized.key } : {}),
    ...(verdict ? { verdict } : {}),
    checkedPoints,
    ...(sizedVerdict ? { sizedVerdict } : {}),
    marginPoints: unreadPoints(unique, measured),
    compliance,
    worst,
    ...(tightest ? { tightest } : {}),
    onLimit: [...onLimit].map(([id, points]) => ({ id, points })),
  };
}

/** The aggregate's account of the points its margins are read at, and of the others. */
function unreadPoints(
  runs: readonly ConditionRun[],
  measured: readonly { readonly point: CompliancePoint }[],
): ConditionAggregate['marginPoints'] {
  const read = new Set(measured.map((m) => m.point));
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
function uniqueRuns(runs: readonly ConditionRun[]): ConditionRun[] {
  const byKey = new Map<string, ConditionRun>();
  for (const r of runs) {
    const id = conditionKeyId(r.key);
    if (!byKey.has(id)) byKey.set(id, r);
  }
  return [...byKey.values()];
}

/** The verdicts that say what the design is at a point, so that its numbers may be read there. */
const MEASURED: ReadonlySet<DesignVerdict | SizedVerdict> = new Set([
  'feasible',
  'compliant',
  'non-compliant',
]);

/** Every point of `runs` whose checks were measured, in run order, the centre before the range
 *  ends, with the evaluation that measured it — the one walk every margin fold reads. A point
 *  counts where its verdict says what the design is there (feasible, compliant or non-compliant)
 *  and its run is complete (isComplete, incompleteOn): elsewhere its outcomes were read somewhere
 *  other than the point asked about, or not at all. */
function measuredPoints(runs: readonly ConditionRun[]): {
  run: ConditionRun;
  point: CompliancePoint;
  at: { checks: readonly CheckResult[]; blocks?: readonly SheetBlockReport[] };
}[] {
  const out: ReturnType<typeof measuredPoints> = [];
  for (const run of runs)
    run.points.forEach((point, i) => {
      if (!point.verdict || !MEASURED.has(point.verdict.verdict)) return;
      // points[0] is the run's own tree; points[i] mirrors result.rangeEnds[i - 1].
      const at = i === 0 ? run.result : run.result?.rangeEnds?.[i - 1];
      if (!at?.items || !isComplete(at)) return;
      out.push({ run, point, at: readChecks(at, at.items) });
    });
  return out;
}

/** The check outcomes of one complete point whose requirement's margin can be read there
 *  (marginReadable): a requirement failed for any other cause than failing gives no margin, whatever
 *  number its outcome carries. */
function readChecks(
  at: { checks: readonly CheckResult[]; blocks?: readonly SheetBlockReport[] },
  items: readonly Item[],
  path: readonly string[] = [],
): { checks: CheckResult[]; blocks?: SheetBlockReport[] } {
  const said = (id: string): boolean =>
    items.some(
      (i) =>
        i.kind === 'requirement' &&
        i.name === id &&
        i.path.join('.') === path.join('.') &&
        marginReadable(i),
    );
  return {
    checks: at.checks.filter((c) => said(c.id)),
    ...(at.blocks
      ? { blocks: at.blocks.map((b) => ({ ...b, ...readChecks(b, items, [...path, b.name]) })) }
      : {}),
  };
}

/**
 * The check that decides one point of a run: the worst failing hard check there, else the one
 * closest to failing (bindingCheck, limitingCheck), with its margin clamped like every margin
 * comparison. Read only where the point's checks were measured — the same points the aggregate's
 * tightest margin is read over — so `undefined` at a point not run, without an answer, or with no
 * finite margin. `index` is the point's place in run.points: 0 is the centre.
 */
export function pointCheck(run: ConditionRun, index: number): NamedMargin | undefined {
  const m = measuredPoints([run]).find((p) => p.point === run.points[index]);
  const c = m && (bindingCheck(m.at) ?? limitingCheck(m.at));
  return c && { ...c, marginPct: clampMargin(c.marginPct) };
}

/**
 * The check that breaks one point of a run: its worst failing hard check, read where pointCheck
 * reads one, so `undefined` where the point was not measured or no hard check fails there.
 */
export function pointBinding(run: ConditionRun, index: number): NamedMargin | undefined {
  const m = measuredPoints([run]).find((p) => p.point === run.points[index]);
  const c = m && bindingCheck(m.at);
  return c && { ...c, marginPct: clampMargin(c.marginPct) };
}

/** A check that a design misses at a point, with its numbers there in `fails`, or an advisory
 *  requirement that gives no number there. */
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
}

/**
 * Every check that a design misses, over every point of `runs` whose verdict says what the design is
 * there. The one to name first is at the front: a critical one comes before an advisory one, a miss
 * at the design point before a miss at a corner, and then the largest relative miss first. An
 * advisory requirement that gives no number, and fails nowhere, comes last. Each check is listed
 * once: at the design point where it is missed there, else at the point where it fails worst. A
 * critical check with no number is not a miss: it leaves the verdict undetermined, and the verdict
 * gives its reason.
 */
export function missedChecks(runs: readonly ConditionRun[]): MissedCheck[] {
  const unique = uniqueRuns(runs);
  const home = unique.find((r) => r.design === 'sized') ?? unique[0];
  const rank = (m: MissedCheck): number => (!m.fails ? 2 : m.critical ? 0 : 1);
  const margin = (m: MissedCheck): number => clampMargin(m.fails?.marginPct ?? 0);
  const sooner = (a: MissedCheck, b: MissedCheck): number =>
    rank(a) - rank(b) || Number(b.atDesign) - Number(a.atDesign) || margin(a) - margin(b);
  const missed = new Map<string, MissedCheck>();
  for (const run of unique)
    for (const point of run.points) {
      const v = point.verdict;
      if (!v || !MEASURED.has(v.verdict)) continue;
      const add = (
        { kind, path, name }: ItemRef,
        critical: boolean,
        fails?: MissedCheck['fails'],
      ): void => {
        const id = [...path, name].join('.');
        const m: MissedCheck = {
          ref: { kind, path, name },
          critical,
          ...(fails ? { fails } : {}),
          at: {
            key: run.key,
            ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
          },
          atDesign: run === home && point.rangeEnd === undefined,
        };
        const seen = missed.get(id);
        if (!seen || sooner(m, seen) < 0) missed.set(id, m);
      };
      for (const f of v.failed)
        if (f.kind === 'requirement' && f.cause.kind === 'fails') add(f, true, f.cause.data);
      for (const m of v.missed ?? []) add(m, false, m.cause.data);
      for (const n of v.notCalculated ?? []) add(n, false);
    }
  return [...missed.values()].sort(sooner);
}

/** Where one check comes closest to failing, or fails worst, over every measured point. */
export interface CheckWorstPoint {
  /** The check's tree key: its id on the sheet itself, `block.id` for a block's check. */
  readonly id: string;
  readonly kind: CheckKind;
  /** Its smallest relative margin over the points, clamped like every margin comparison
   *  (clampMargin). */
  readonly marginPct: number;
  /** In volts, on the check of a device's region requirement (CheckMargin). */
  readonly margin?: number;
  readonly region?: Region;
  /** Its status at that point. */
  readonly status: CheckStatus;
  /** The condition of that point. */
  readonly key: ConditionKey;
  /** The range end of that point; absent at the design's own operating point (the centre). */
  readonly rangeEnd?: string;
}

/** What the points of one check are compared by: the margin as its text gives it (checkMarginText). */
const tightness = (m: CheckMargin): number => (m.region && m.margin) ?? m.marginPct;

/**
 * For each check, the point where its margin is smallest — the condition, and the range end or
 * the centre — over every point of `runs` whose checks were measured (the same points the
 * aggregate's tightest margin is read over). Every check that produced a finite margin somewhere
 * is listed, whatever its kind: the question is where THIS check is tightest, not whether it
 * gates. The margin is relative to the limit, and in volts for the check of a device's region, whose
 * margin is a headroom. A point where the check could not be computed (`na`) is not a reading of it. Ties go to
 * the earlier point, in run order and the centre before the range ends. Keyed by tree key.
 */
export function worstPointByCheck(runs: readonly ConditionRun[]): Map<string, CheckWorstPoint> {
  const worst = new Map<string, CheckWorstPoint>();
  for (const { run, point, at } of measuredPoints(uniqueRuns(runs)))
    for (const [id, c] of treeCheckResults({ checks: at.checks, blocks: at.blocks })) {
      if (c.status === 'na' || !Number.isFinite(c.marginPct)) continue;
      const marginPct = clampMargin(c.marginPct);
      const seen = worst.get(id);
      const now = { ...marginOf(c), marginPct };
      if (seen && tightness(seen) <= tightness(now)) continue;
      worst.set(id, {
        id,
        kind: c.kind,
        ...now,
        status: c.status,
        key: run.key,
        ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
      });
    }
  return worst;
}

/**
 * The headroom of each transistor of the sized design (headroomOver), the least first: over every
 * point of `runs` whose checks were measured, which are the points the aggregate's tightest margin
 * is read over. `key` is the condition whose design point is the first point, so `here` is the
 * headroom there. That point counts also where another requirement of it gave no number.
 */
export function headroomOfRuns(
  runs: readonly ConditionRun[],
  key: ConditionKey,
): DeviceHeadroom<PointAt>[] {
  const unique = uniqueRuns(runs);
  const here = unique.find((r) => sameCondition(r.key, key));
  const first = here?.result && here.points[0];
  return headroomOver<PointAt>([
    ...(first ? [{ run: here.result!, at: { key: here.key }, isDesignPoint: true }] : []),
    ...measuredPoints(unique)
      .filter((m) => m.point !== first)
      .map(({ run, point, at }) => ({
        run: at,
        at: {
          key: run.key,
          ...(point.rangeEnd === undefined ? {} : { rangeEnd: point.rangeEnd }),
        },
      })),
  ]);
}
