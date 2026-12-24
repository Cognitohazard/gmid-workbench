// The bench's view of characterized devices: how a loaded table is named, how a sheet's device
// binding is matched to a device, and what the localStorage registry keeps between sessions.
//
// The numerics are the core's (groupDevices, tableAt, runCondition). What lives here is the
// part the core deliberately refuses to know: the bench's table identity (`tableUid`) and the
// syntax of a binding string. Core takes both as injected functions, so nothing below is a
// second definition of a device — only of how this app addresses one.

import {
  dimensionName,
  extraScalar,
  deviceIdentityOf,
  spiceModelName,
  deviceUidOf,
  spiceProcessOf,
  namedBindings,
  groupDevices,
  tableLines,
  tableModelFacts,
  pdkOf,
  type CharacterizedDevice,
  type ConditionDimension,
  type AnyTable,
  type DeviceLookup,
  type CornerSelection,
  type SpiceModelFacts,
  type LinedSheet,
  type SheetDoc,
  type SheetRefIndex,
} from '@gmid/mostab-core';
import { tableUid } from './dashboard';
import { TEMP_DIMENSION, dimensionRefusal } from './importscreen';

/**
 * What the bench hands a panel: the loaded devices, how to match a binding to one, which
 * device the active table belongs to, the menu a composed child picks from, a token that
 * changes whenever any of it does, and the one control that changes a designation.
 */
/** A loaded device as a menu offers it. */
export interface DeviceOption {
  readonly binding: string;
  readonly label: string;
  /** The channel type that its tables declare. */
  readonly type?: 'n' | 'p';
}

export interface Bench {
  readonly devices: readonly CharacterizedDevice[];
  readonly deviceOf: DeviceLookup;
  /** The device of the active table — the primary of every sheet panel on the dashboard. */
  readonly primary: CharacterizedDevice | undefined;
  readonly options: readonly DeviceOption[];
  readonly revision: string;
  readonly designate: (deviceUid: string, uid: string) => void;
  /** Which conditions and range points every sheet on the bench asks about (Dashboard.corners). */
  readonly corners: CornerSelection;
  readonly setCorners: (selection: CornerSelection) => void;
  /** Open the header's Load tables picker: a panel that needs a table offers it where it says so. */
  readonly openLoad: () => void;
}

/** The discriminator a composed child's `device` string carries when it names a DEVICE rather
 *  than one table. Legacy documents store a raw table uid instead; both are read (see
 *  `deviceLookup`), and only this form is ever written. */
const FAMILY_PREFIX = 'family:';

/** The binding a sheet writes for the device with this identity. */
export const bindingOfDevice = (deviceUid: string): string => FAMILY_PREFIX + deviceUid;

const deviceBinding = (f: CharacterizedDevice): string => bindingOfDevice(f.deviceUid);

/**
 * Group the loaded tables, with the bench's designations and its table identity.
 *
 * `previous` is the last grouping, and every device it already holds unchanged comes back as
 * the SAME object (the whole array too, when nothing moved). Grouping is cheap, but what hangs
 * off a device is not — its QA is memoized per device object, and the bench regroups on every
 * import, removal and designation — so handing back a fresh object for a device nobody touched
 * would re-derive all of it to reach the same answer.
 */
export function benchDevices(
  tables: readonly AnyTable[],
  nominalByFamily: Readonly<Record<string, string>>,
  previous: readonly CharacterizedDevice[] = [],
  dimensions?: readonly ConditionDimension[],
): readonly CharacterizedDevice[] {
  const next = groupDevices(tables, {
    nominalByDevice: new Map(Object.entries(nominalByFamily)),
    uidOf: tableUid,
    dimensions,
  });
  const kept = new Map(previous.map((f) => [deviceSignature(f), f]));
  const merged = next.map((f) => kept.get(deviceSignature(f)) ?? f);
  return merged.length === previous.length && merged.every((f, i) => f === previous[i])
    ? previous
    : merged;
}

/** The device name a stored binding carries, as a SPICE model name (spiceModelName): the name a
 *  loaded device of it would be written under. Used where the device is not loaded, so there is no
 *  device to read it off. */
export function bindingModelName(binding: string): string {
  const id = binding.startsWith(FAMILY_PREFIX)
    ? deviceIdentityOf(binding.slice(FAMILY_PREFIX.length))
    : undefined;
  return spiceModelName(id?.device || binding);
}

/**
 * A device binding as written in a sheet → the device that answers to it.
 *
 * An exact loaded table uid wins FIRST, before the `family:` form is parsed at all: a table
 * whose device name happens to begin `family:` produces a raw uid that begins with the
 * discriminator, and a prefix test taken first would stop resolving it. Only then is the
 * remainder read as a device identity.
 *
 * A sheet from a netlist can name a device before its table is loaded, and a netlist does not say
 * the process as a table does. So an identity that no loaded device has goes to the one device with
 * its name whose type and process agree with it. With several, it stays unresolved.
 */
export function deviceLookup(devices: readonly CharacterizedDevice[]): DeviceLookup {
  const byTable = new Map<string, CharacterizedDevice>();
  const byDevice = new Map<string, CharacterizedDevice>();
  for (const f of devices) {
    byDevice.set(f.deviceUid, f);
    for (const t of f.conditions) {
      byTable.set(tableUid(t), f);
      // Each member's OWN identity aliases to its device too: a binding stored before an
      // under-declared member merged into a declared sibling names the pre-merge identity,
      // and the device it means is still loaded. Safe — identical own-identities always land
      // in one device, so an alias can never be claimed by two.
      byDevice.set(deviceUidOf(t), f);
    }
  }
  const lookup = (binding: string): CharacterizedDevice | undefined =>
    byTable.get(binding) ??
    (binding.startsWith(FAMILY_PREFIX)
      ? (byDevice.get(binding.slice(FAMILY_PREFIX.length)) ?? deviceNamed(devices, binding))
      : undefined);
  // The devices of one channel type in one process, by the binding this app writes for each: what
  // the core binds a block that declares its type and names no device by (bindDeclaredPolarity).
  const byPolarity = (polarity: 'n' | 'p', process: string): string[] =>
    devices.filter((f) => channelOf(f) === polarity && devicePdk(f) === process).map(deviceBinding);
  return Object.assign(lookup, { nameOf: describeBinding, byPolarity });
}

/** `device` as a calculation reads it: without its tables in `unread`, whose values cannot be read. A
 *  run then finds no table at their conditions and says so, and never reads another in their place. */
export function readable(
  device: CharacterizedDevice | undefined,
  unread: ReadonlySet<string>,
): CharacterizedDevice | undefined {
  if (!device || !device.conditions.some((t) => unread.has(tableUid(t)))) return device;
  return { ...device, conditions: device.conditions.filter((t) => !unread.has(tableUid(t))) };
}

/** What a sheet reads of the bench. */
export interface SheetDevices {
  /** The primary device and every device that a binding names, by its uid. */
  readonly devices: ReadonlyMap<string, CharacterizedDevice>;
  /** Each binding with the uid of its device. */
  readonly bindings: readonly [string, string][];
  /** DeviceLookup.byPolarity in the process of the primary device. */
  readonly byPolarity?: ['n' | 'p', string[]][];
}

/** The devices that a sheet reads: the primary one, each that a block names, and each that a block of
 *  a declared channel type is bound to. */
export function devicesOf(
  doc: SheetDoc | LinedSheet,
  {
    primary,
    deviceOf,
    refs,
  }: {
    primary: CharacterizedDevice;
    deviceOf: DeviceLookup;
    refs: SheetRefIndex;
  },
): SheetDevices {
  const devices = new Map([[primary.deviceUid, primary]]);
  const bindings: [string, string][] = [];
  const add = (binding: string): void => {
    const d = deviceOf(binding);
    if (!d) return;
    bindings.push([binding, d.deviceUid]);
    devices.set(d.deviceUid, d);
  };
  for (const { binding } of namedBindings(doc, refs).bindings) add(binding);
  // The devices of each channel type in the primary's process, for a block bound by its declared
  // type (bindDeclaredPolarity). Only one that answers alone can be bound, so only it is added.
  const byType = deviceOf.byPolarity;
  const byPolarity =
    byType &&
    (['n', 'p'] as const).map((t): ['n' | 'p', string[]] => [
      t,
      [...byType(t, devicePdk(primary))],
    ]);
  for (const [, list] of byPolarity ?? []) if (list.length === 1) add(list[0]);
  return { devices, bindings, byPolarity };
}

/** The one device that can be the one that a binding names, where the binding or the tables leave the
 *  process or the type open. The variants of a process, such as sky130A, have the same transistors. */
function deviceNamed(
  devices: readonly CharacterizedDevice[],
  binding: string,
): CharacterizedDevice | undefined {
  const id = deviceIdentityOf(binding.slice(FAMILY_PREFIX.length));
  if (!id?.device) return undefined;
  const processOf = (pdk: string): string => spiceProcessOf(pdk)?.name ?? pdk.toLowerCase();
  const agree = (a: string | undefined, b: string | undefined): boolean => !a || !b || a === b;
  const type = id.polarity === 'unknown' ? undefined : id.polarity;
  const able = devicesNamed(devices, spiceModelName(id.device)).filter(
    (f) => agree(type, channelOf(f)) && agree(processOf(id.pdk), processOf(devicePdk(f))),
  );
  return able.length === 1 ? able[0] : undefined;
}

/** The binding by which a menu lists the device of a stored binding. A stored table uid stays, because
 *  the menu says that it names a table. */
export function listedBinding(binding: string, deviceOf: DeviceLookup): string {
  const device = binding.startsWith(FAMILY_PREFIX) ? deviceOf(binding) : undefined;
  return device ? deviceBinding(device) : binding;
}

/** The channel type a device's tables declare (the first that declares one). */
export const channelOf = (f: CharacterizedDevice): 'n' | 'p' | undefined =>
  f.conditions.find((t) => t.meta.polarity)?.meta.polarity?.device;

/** The device's process namespace as declared, or '' when its tables declare none. */
export const devicePdk = (f: CharacterizedDevice): string =>
  f.conditions[0] ? pdkOf(f.conditions[0]) : '';

/** What the tables of a device say of a model of a netlist whose transistors read them. The nominal
 *  table wins over the others. */
export const modelFactsOf = (f: CharacterizedDevice, model: string): SpiceModelFacts =>
  Object.assign(
    {},
    ...[...f.conditions, ...(f.nominal ? [f.nominal] : [])].map((t) => tableModelFacts(t, model)),
  );

/** The devices with this SPICE model name: the one that a table of the device states for a netlist, or
 *  the name of the device. */
const devicesNamed = (
  devices: readonly CharacterizedDevice[],
  model: string,
): readonly CharacterizedDevice[] =>
  devices.filter((f) =>
    [spiceModelName(f.device), ...f.conditions.map((t) => tableLines(t).transistor?.model)].some(
      (name) => name?.toLowerCase() === model.toLowerCase(),
    ),
  );

/** The loaded device with the name of a model, as this app writes that name into a netlist too. Of
 *  several with one name, it is the one of `process`, and otherwise none is chosen. */
export function deviceOfModel(
  devices: readonly CharacterizedDevice[],
  model: string,
  process?: string,
): CharacterizedDevice | undefined {
  const named = devicesNamed(devices, model);
  const near = named.length > 1 ? named.filter((f) => devicePdk(f) === process) : named;
  return near.length === 1 ? near[0] : undefined;
}

/** A device in a menu: the device name, its namespace when it has one, and how many
 *  conditions it holds — the fact that decides whether a corner mode has anything to choose. */
export function deviceLabel(f: CharacterizedDevice): string {
  const pdk = devicePdk(f);
  const n = f.conditions.length;
  return `${f.device}${pdk ? ` · ${pdk}` : ''}${n > 1 ? ` · ${n} conditions` : ''}`;
}

/** The composed-child device menu: one entry per loaded device, bound by device identity, with
 *  a `#n` suffix where two devices would otherwise read the same — two undeclared-namespace
 *  processes shipping one device name. Built where the labels are, so a menu can never show a
 *  duplicate the labelling knew how to tell apart. */
export function deviceOptions(devices: readonly CharacterizedDevice[]): DeviceOption[] {
  const seen = new Map<string, number>();
  return devices.map((f) => {
    const label = deviceLabel(f);
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return {
      binding: deviceBinding(f),
      label: n > 1 ? `${label} #${n}` : label,
      type: channelOf(f),
    };
  });
}

/** What one condition records about where it came from, for its condition chip and the QA list:
 *  the fact that makes a grouping by name alone an informed one rather than an invisible guess.
 *  Reads `source` through core's `extraScalar`, so the bench and device QA's provenance check can
 *  never disagree about what a table declares. */
export function provenanceOf(t: AnyTable): string {
  const source = extraScalar(t, 'source');
  return [
    pdkOf(t),
    source === undefined ? '' : String(source),
    t.meta.simulator ?? '',
    t.meta.date ?? '',
  ]
    .filter((s) => s !== '')
    .join(' · ');
}

/** A stored binding rendered for a human — used where the thing it names is NOT loaded, so
 *  there is no table or device to read a display name off. It is also how every device lookup
 *  this app hands the core names a binding (`nameOf`), so the engine's own messages read
 *  "pmos_demo · demo_c", never the identity key a sheet stores. A `family:` binding carries its device
 *  name inside its identity; a legacy uid already starts with the table's display label. */
export function describeBinding(binding: string): string {
  if (!binding.startsWith(FAMILY_PREFIX)) return binding;
  // Core owns both directions of the identity's serialization; reading the tuple by position
  // here would mislabel silently the day it grows a field.
  const id = deviceIdentityOf(binding.slice(FAMILY_PREFIX.length));
  if (!id?.device) return binding; // not our serialization after all — show it as written
  return id.pdk ? `${id.device} · ${id.pdk}` : id.device;
}

/** Everything about one device that a projection or a designation display reads: its identity,
 *  its members, and what it calls nominal — the condition AND how it came by it, because pinning
 *  the condition the automatic rule had already chosen changes nothing but the answer to "who
 *  chose this", which is exactly what the condition chips report. Every other field is a function of
 *  the members. */
function deviceSignature(f: CharacterizedDevice): string {
  const nominal = f.nominal ? tableUid(f.nominal) : '';
  const source = `${f.nominalSource}:${f.unresolvedNominal ?? ''}`;
  return `${f.deviceUid}@${f.conditions.map(tableUid).join('~')}#${source}#${nominal}`;
}

/**
 * A token that changes whenever anything a projected run reads has changed: which devices
 * exist, which tables are in them, and which condition each calls nominal. A saved search
 * result is an answer about that state, so this is what tells it it has gone stale — the
 * active table's uid cannot, because a bench edit can change every projection without the
 * active table moving at all.
 */
export function deviceRevision(devices: readonly CharacterizedDevice[]): string {
  return devices.map(deviceSignature).join('|');
}

// --- the registry sidecar ----------------------------------------------------

/**
 * What localStorage keeps about the bench: load order, which table is active, and which
 * member each device designates as its nominal condition. Version 1 stored `{order, active}`
 * only; it parses here as a v2 with no designations, which IS the migration — a bench that
 * never designated anything has nothing to carry over.
 */
export interface Registry {
  order: string[];
  active: number;
  /** deviceUid → the designated member's table uid. A uid that is no longer in its device is
   *  NOT dropped: it reads as an unresolved designation, so a bench that lost the table it
   *  named says so instead of quietly designating a different corner. */
  nominalByFamily: Record<string, string>;
  /** The bench's condition dimensions, as the import screen last left them; absent until the
   *  designer changes them, when the defaults (corner and temperature) apply. */
  dimensions?: ConditionDimension[];
  /** Table uid → the device name it shows, for each table in `order`, so a table whose save did
   *  not finish before the page closed can be named on the next start. */
  names?: Record<string, string>;
}

export const REGISTRY_VERSION = 2;

export function parseRegistry(raw: unknown): Registry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const order = o.order;
  if (!Array.isArray(order) || order.some((u) => typeof u !== 'string')) return null;
  const nominalByFamily: Record<string, string> = {};
  const nom = o.nominalByFamily;
  if (nom && typeof nom === 'object' && !Array.isArray(nom))
    for (const [k, v] of Object.entries(nom)) if (typeof v === 'string') nominalByFamily[k] = v;
  const names: Record<string, string> = {};
  const nm = o.names;
  if (nm && typeof nm === 'object' && !Array.isArray(nm))
    for (const [k, v] of Object.entries(nm)) if (typeof v === 'string') names[k] = v;
  const active = o.active;
  const dimensions = parseDimensions(o.dimensions);
  return {
    order: order as string[],
    active: typeof active === 'number' && Number.isFinite(active) ? Math.trunc(active) : 0,
    nominalByFamily,
    names,
    ...(dimensions ? { dimensions } : {}),
  };
}

/** A stored dimension list, read defensively: every entry a named text or number dimension, no
 *  name twice, never `device`, and a `temp` only as a number. Anything else reads as no list, so
 *  the defaults apply rather than a half-read one. */
function parseDimensions(raw: unknown): ConditionDimension[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ConditionDimension[] = [];
  for (const d of raw as unknown[]) {
    if (!d || typeof d !== 'object') return undefined;
    const { name, kind, unit, fill } = d as Record<string, unknown>;
    if (typeof name !== 'string' || (kind !== 'text' && kind !== 'number')) return undefined;
    const n = dimensionName(name);
    if (dimensionRefusal(n, kind, out)) return undefined;
    // The importer reads a table's temperature at its default when it declares none, whatever
    // the list.
    if (n === 'temp') {
      out.push(TEMP_DIMENSION);
      continue;
    }
    const fillOk =
      kind === 'text'
        ? typeof fill === 'string'
        : typeof fill === 'number' && Number.isFinite(fill);
    out.push({
      name: n,
      kind,
      ...(typeof unit === 'string' ? { unit } : {}),
      ...(fillOk ? { fill: fill as string | number } : {}),
    });
  }
  return out;
}

/**
 * Rewrite the designations through the boot restore's `storedKey → effectiveUid` map.
 *
 * The restore re-keys any record whose uid the current algorithm computes differently — a
 * changed hash, or a metadata key promoted out of `extra` — and the registry names tables by
 * uid, so a rewrite that missed this would turn a valid designation into stale state naming a
 * key nothing holds. The stored ORDER needs no equivalent pass: it is recomputed from the live
 * bench on every save, and the restore already ranks a record by either spelling of its key.
 *
 * A uid that is not in the map is left alone, including one whose table never came back: that
 * is an unresolved designation, which the device reports as such.
 */
export function migrateNominals(
  nominalByFamily: Readonly<Record<string, string>>,
  rekey: ReadonlyMap<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(nominalByFamily).map(([f, u]) => [f, rekey.get(u) ?? u]),
  );
}
