// Moving the bench from one process to another.
//
// A process is the namespace a table declares (`# pdk:`). Device names differ between processes
// (sky130's nfet_01v8 is gf180mcu's nfet_03v3), so a device is moved by POLARITY: each device the
// bench reads in the process it leaves — the active device every sheet follows, and every device
// a sheet's block is bound to by name — goes to a device of the same polarity in the process it
// enters. One candidate is taken; several are the designer's pick, which may be remembered per
// ordered pair of processes. None leaves the block bound to a counterpart that is not loaded, so
// the sheet reads undetermined with the block named rather than evaluating a design that mixes
// two processes. A block bound to one TABLE, or to a device of a third process, stays as it is.
//
// Typed values are never changed. One the new tables do not reach is listed before the switch
// and marked on its field after it (`outsideValues`).

import {
  axisSpan,
  deviceIdentityOf,
  deviceUidFrom,
  formatQuantity,
  onSpan,
  pdkOf,
  tableAt,
  typedAxisReads,
  type CharacterizedDevice,
  type ConditionKey,
  type DeviceLookup,
  type DevicePolarity,
  type DeviceTable,
  type SheetBlock,
  type SheetDoc,
} from '@gmid/mostab-core';
import { tableUid } from './dashboard';
import { bindingOfDevice } from './families';
import { storedKey } from './storage';

/** A process on the bench: its grouping key (normalized) and its name as the tables spell it. */
export interface Process {
  readonly key: string;
  readonly label: string;
}

/** The name a bench shows for tables that declare no process. */
export const UNDECLARED = 'no process declared';

export const processKeyOf = (f: CharacterizedDevice): string =>
  deviceIdentityOf(f.deviceUid)?.pdk ?? '';

export const polarityOf = (f: CharacterizedDevice): DevicePolarity =>
  deviceIdentityOf(f.deviceUid)?.polarity ?? 'unknown';

/** The devices loaded for the process of `active`, as the header's chips name them: by name, the
 *  process being named beside them. Two devices of one process can share a name and differ in
 *  polarity; those two add it (`lvt · n`, `lvt · p`). */
export function processDeviceChips(
  devices: readonly CharacterizedDevice[],
  active: CharacterizedDevice | undefined,
): { uid: string; label: string }[] {
  if (!active) return [];
  const here = processKeyOf(active);
  const inProcess = devices.filter((d) => processKeyOf(d) === here);
  const shared = (d: CharacterizedDevice): boolean =>
    inProcess.some((o) => o !== d && o.device === d.device);
  return inProcess.map((d) => ({
    uid: d.deviceUid,
    label: shared(d) ? `${d.device} · ${polarityOf(d)}` : d.device,
  }));
}

export const POLARITY_WORD: Readonly<Record<DevicePolarity, string>> = {
  n: 'NMOS',
  p: 'PMOS',
  unknown: 'device of undeclared polarity',
};

/** The processes the loaded devices belong to, in load order, once each. */
export function processesOf(devices: readonly CharacterizedDevice[]): Process[] {
  const out: Process[] = [];
  for (const f of devices) {
    const key = processKeyOf(f);
    if (!out.some((p) => p.key === key)) out.push({ key, label: labelOf(f) });
  }
  return out;
}

/** One block of an open sheet that is bound to a device by its own entry. */
export interface Slot {
  readonly panelId: string;
  /** The sheet's title, for saying where a block is. */
  readonly sheet: string;
  /** Indices into `blocks` at each level. */
  readonly path: readonly number[];
  readonly block: string;
  readonly binding: string;
}

/** Every block of `doc` bound to a device by its own entry. A referenced sheet's interior
 *  belongs to the library, so only the entry that names the reference is visited. */
export function slotsOf(panelId: string, doc: SheetDoc): Slot[] {
  const out: Slot[] = [];
  const visit = (d: SheetDoc, path: number[]): void => {
    (Array.isArray(d.blocks) ? d.blocks : []).forEach((b, i) => {
      if (!b) return;
      const at = [...path, i];
      if (typeof b.device === 'string' && b.device)
        out.push({
          panelId,
          sheet: doc.title,
          path: at,
          block: at.map((k, n) => blockAt(doc, at.slice(0, n + 1))?.name ?? k).join('.'),
          binding: b.device,
        });
      if (b.doc && !b.ref) visit(b.doc, at);
    });
  };
  visit(doc, []);
  return out;
}

function blockAt(doc: SheetDoc, path: readonly number[]): SheetBlock | undefined {
  let d: SheetDoc | undefined = doc;
  let b: SheetBlock | undefined;
  for (const i of path) {
    b = d?.blocks?.[i];
    d = b?.doc;
  }
  return b;
}

/** `doc` with the block at `path` rewritten by `fn`; every other block is shared. */
export function updateBlockAt(
  doc: SheetDoc,
  path: readonly number[],
  fn: (block: SheetBlock) => SheetBlock,
  depth = 0,
): SheetDoc {
  return {
    ...doc,
    blocks: (doc.blocks ?? []).map((u, j) => {
      if (j !== path[depth]) return u;
      if (depth === path.length - 1) return fn(u);
      return u.doc ? { ...u, doc: updateBlockAt(u.doc, path, fn, depth + 1) } : u;
    }),
  };
}

/** How one device of the process being left moves. */
export interface Row {
  readonly source: CharacterizedDevice;
  /** The devices of the same polarity in the process entered, in load order. */
  readonly candidates: readonly CharacterizedDevice[];
  /** The device it moves to unless the designer picks another: the remembered pick, else the
   *  device of the same name, else the first candidate. Absent when there is no candidate. */
  readonly pick: CharacterizedDevice | undefined;
  /** The pick came from a remembered choice for this pair of processes. */
  readonly remembered: boolean;
  /** This is the bench's active device, the one every block without its own binding follows. */
  readonly active: boolean;
  /** The blocks bound to it by their own entry. */
  readonly slots: readonly Slot[];
}

export interface Plan {
  readonly from: Process;
  readonly to: Process;
  readonly rows: readonly Row[];
  /** Blocks left where they are: bound to one table by hand, or to another process's device. */
  readonly stays: readonly { slot: Slot; on: string }[];
}

/** Remembered picks for one ordered pair of processes: source device uid → target device uid. */
export type Picks = Readonly<Record<string, string>>;

/**
 * How the bench would move from `from` to `to`: the active device and every block bound to a
 * device of `from`, each with its candidates and its default pick.
 */
export function planSwitch(
  devices: readonly CharacterizedDevice[],
  deviceOf: DeviceLookup,
  active: CharacterizedDevice,
  slots: readonly Slot[],
  from: Process,
  to: Process,
  remembered: Picks,
): Plan {
  const sources: CharacterizedDevice[] = [active];
  const bound = new Map<CharacterizedDevice, Slot[]>();
  const stays: { slot: Slot; on: string }[] = [];
  for (const s of slots) {
    const f = deviceOf(s.binding);
    if (!f) continue; // not loaded: the sheet already says so, and nothing here can move it
    const pinned = f.conditions.some((t) => tableUid(t) === s.binding);
    if (pinned || processKeyOf(f) !== from.key) {
      stays.push({ slot: s, on: pinned ? `pinned to a table of ${labelOf(f)}` : labelOf(f) });
      continue;
    }
    if (!sources.includes(f)) sources.push(f);
    bound.set(f, [...(bound.get(f) ?? []), s]);
  }
  const rows = sources.map((source): Row => {
    const candidates = devices.filter(
      (f) => processKeyOf(f) === to.key && polarityOf(f) === polarityOf(source),
    );
    const kept = candidates.find((f) => f.deviceUid === remembered[source.deviceUid]);
    const name = deviceIdentityOf(source.deviceUid)?.device;
    const pick =
      kept ??
      candidates.find((f) => deviceIdentityOf(f.deviceUid)?.device === name) ??
      candidates[0];
    return {
      source,
      candidates,
      pick,
      remembered: kept !== undefined && candidates.length > 1,
      active: source === active,
      slots: bound.get(source) ?? [],
    };
  });
  return { from, to, rows, stays };
}

/** The process a device belongs to, as its tables spell it. */
export const labelOf = (f: CharacterizedDevice): string =>
  (f.conditions[0] && pdkOf(f.conditions[0])) || UNDECLARED;

/** The plan asks the designer: some device has several candidates and no remembered pick. */
export const asks = (p: Plan): boolean =>
  p.rows.some((r) => r.candidates.length > 1 && !r.remembered);

/** Why the switch cannot be made, or `undefined`: the active device has nothing to move to. */
export function refusal(p: Plan): string | undefined {
  const r = p.rows.find((x) => x.active);
  if (!r || r.candidates.length) return undefined;
  return `${p.to.label} holds no ${POLARITY_WORD[polarityOf(r.source)]}, so the active device ${r.source.device} has nothing to move to.`;
}

/** The binding a block of `row` is given when it moves to `pick`: the picked device, or — with
 *  no candidate — the counterpart of the same name in the process entered, which is not loaded,
 *  so the block reads as unbound there. */
export function bindingFor(row: Row, pick: CharacterizedDevice | undefined, to: Process): string {
  if (pick) return bindingOfDevice(pick.deviceUid);
  const id = deviceIdentityOf(row.source.deviceUid);
  return bindingOfDevice(
    deviceUidFrom({
      pdk: to.key,
      device: id?.device ?? row.source.device,
      polarity: polarityOf(row.source),
    }),
  );
}

/** The table the bench makes active on `f`: the one at `key` when `f` holds it, else its
 *  nominal, else its first. */
export const landing = (f: CharacterizedDevice, key: ConditionKey): DeviceTable =>
  tableAt(f, key) ?? f.nominal ?? f.conditions[0];

/** One typed value that lies outside the table that reads it. */
export interface OutsideValue {
  readonly param: string;
  readonly value: number;
  readonly unit: string;
  /** The device whose table it lies outside. */
  readonly device: string;
  readonly axis: string;
  readonly span: readonly [number, number];
}

const AXIS_UNIT: Readonly<Record<string, string>> = { l: 'm', vgs: 'V', vds: 'V', vsb: 'V' };
const AXIS_WORD: Readonly<Record<string, string>> = { l: 'L', vgs: 'vgs', vds: 'vds', vsb: 'vsb' };

/** The binding in force at `path` of the resolved `doc`: the nearest entry on the path that
 *  names one, or `undefined` for the active device. */
function bindingAt(doc: SheetDoc, path: readonly number[]): string | undefined {
  let found: string | undefined;
  let d: SheetDoc | undefined = doc;
  for (const i of path) {
    const b: SheetBlock | undefined = d?.blocks?.[i];
    if (typeof b?.device === 'string' && b.device) found = b.device;
    d = b?.doc;
  }
  return found;
}

/**
 * Every typed param of the resolved sheet `doc` that a device reads as a table coordinate and
 * that lies outside that device's table, once per param. `tableFor` gives the table a binding
 * reads (`undefined` for the active device); a device it cannot give is not judged here.
 */
export function outsideValues(
  doc: SheetDoc,
  tableFor: (binding: string | undefined) => DeviceTable | undefined,
): OutsideValue[] {
  const out: OutsideValue[] = [];
  const values = new Map((doc.params ?? []).map((p) => [p.name, p.value]));
  for (const r of typedAxisReads(doc)) {
    if (out.some((o) => o.param === r.param)) continue;
    const t = tableFor(bindingAt(doc, r.path));
    const value = values.get(r.param);
    const span = t ? axisSpan(t, r.axis) : undefined;
    if (!t || !span || value === undefined || onSpan(value, span)) continue;
    out.push({
      param: r.param,
      value,
      unit: AXIS_UNIT[r.axis] ?? '',
      device: t.id.device,
      axis: r.axis,
      span,
    });
  }
  return out;
}

/** The range the tables hold, as a field's note says it: "L 1 µm to 4 µm". */
export const spanText = (o: OutsideValue): string =>
  `${AXIS_WORD[o.axis] ?? o.axis} ${formatQuantity(o.span[0], o.unit)} to ${formatQuantity(o.span[1], o.unit)}`;

// --- remembered picks -------------------------------------------------------

/** Where the remembered picks are kept. Listed in Settings › Stored data, deletable there and
 *  from the banner, and removed by "Remove every table". */
export const PICKS_KEY = storedKey(
  'gmid.processPicks',
  'the device picks the process switch remembered',
);

/** The stored picks: pair key → picks. A pair key is the two process keys in order. */
export type StoredPicks = Record<string, Record<string, string>>;

export const pairKey = (from: string, to: string): string => JSON.stringify([from, to]);

export function parsePairKey(k: string): [string, string] | undefined {
  try {
    const v: unknown = JSON.parse(k);
    return Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string')
      ? [v[0] as string, v[1] as string]
      : undefined;
  } catch {
    return undefined;
  }
}

/** Stored picks, read defensively: anything that is not a map of string maps reads as none. */
export function parsePicks(raw: unknown): StoredPicks {
  const out: StoredPicks = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!parsePairKey(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const picks: Record<string, string> = {};
    for (const [s, t] of Object.entries(v as Record<string, unknown>))
      if (typeof t === 'string') picks[s] = t;
    if (Object.keys(picks).length) out[k] = picks;
  }
  return out;
}

/** A device uid as a person reads it: its name, or the uid when it is not one. */
export const deviceName = (uid: string): string => deviceIdentityOf(uid)?.device ?? uid;

/** The process switch's banner in one sentence: where the bench went, how many devices moved,
 *  and everything that now needs the designer — blocks left unbound, blocks that stay where they
 *  were bound, typed values outside the new tables (what reads them is withheld) and conditions
 *  the bench no longer checks. The banner's details say each of them in full. */
export function switchSummary(s: {
  to: string;
  mapped: number;
  unbound: readonly string[];
  stays: number;
  outside: number;
  dropped: number;
}): string {
  const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`;
  const parts = [`${n(s.mapped, 'device', 'devices')} mapped`];
  if (s.unbound.length)
    parts.push(`${s.unbound.join(', ')} left unbound, with no counterpart in ${s.to}`);
  if (s.stays)
    parts.push(
      `${n(s.stays, 'block stays', 'blocks stay')} where ${s.stays === 1 ? 'it was' : 'they were'} bound`,
    );
  if (s.outside)
    parts.push(
      `${n(s.outside, 'typed value', 'typed values')} outside its tables, and what reads ${s.outside === 1 ? 'it' : 'them'} is withheld`,
    );
  if (s.dropped) parts.push(`${n(s.dropped, 'condition', 'conditions')} no longer checked`);
  return `Switched to ${s.to}: ${parts.join('; ')}.`;
}
