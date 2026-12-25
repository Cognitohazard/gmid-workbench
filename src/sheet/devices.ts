// The device that each transistor and block of a sheet is on, and the table that it reads. An entry
// that names no device is on that of the block around it, and at the top on that of the sheet. Of the
// tables of a device, a transistor reads those of its finger width. Every part of the code that asks
// for the device or the table of a transistor asks here. Pure; zero DOM.

import { fingerName, fingerText, fingerWidthOf, isSameFinger } from '../finger';
import type { DeviceTable } from '../types';
import type { DeviceResolver } from './circuit';
import { fingerOf } from './fingers';
import {
  asLines,
  belowOf,
  inNamesOfSheet,
  isLine,
  transistorOf,
  type LinedSheet,
  type Member,
} from './lines';
import { isFingerProblem, type NotReadData, type UnresolvedDevice } from './states';
import { treeOf } from './structure';
import { blockPath, type SheetDoc } from './types';

/** What a transistor or a block is on. */
export interface OnDevice {
  /** The binding that names the device. Absent for the device of the sheet. */
  readonly device?: string;
  readonly table?: DeviceTable;
  /** Why the entry has no table. Absent where the sheet itself was given none, and for a block whose
   *  transistors state their finger widths and the block none. */
  readonly without?: NonNullable<NotReadData['device']>;
}

/** Whether a table can be that of a transistor with fingers of `finger` [m]. A table that states no
 *  width is refused where it is sized on, which says why. */
const fits = (table: DeviceTable, finger: number | undefined): boolean => {
  const width = fingerWidthOf(table);
  return finger === undefined || width === undefined || isSameFinger(width, finger);
};

/** Why no table is that of a finger width, with the widths that there are. `hasKey` says whether the
 *  sheet states a finger width, with or without a value. The app has no field to add one. */
export const fingerProblem = (
  finger: number | undefined,
  loaded: readonly number[],
  hasKey: boolean,
): Pick<NonNullable<NotReadData['device']>, 'problem' | 'candidates' | 'finger'> => ({
  candidates: loaded.map(fingerText),
  ...(finger === undefined || Number.isNaN(finger)
    ? { problem: hasKey ? 'finger-open' : 'several-fingers' }
    : { problem: 'finger-not-loaded', finger }),
});

/** What `member` is on, in a sheet that is on `around`. */
export function deviceFor(
  member: Member,
  around: OnDevice,
  resolve: DeviceResolver | undefined,
): OnDevice {
  // No single loaded device of the process has the channel type that the entry declares
  // (bindDeclaredPolarity). It is not sized on a table of the other type.
  if (member.device === undefined && member.channel) {
    const { polarity, candidates, process } = member.channel;
    return {
      without: {
        binding: '',
        // "of this process" only where the tables declare one: else the bench is the whole scope.
        name: `${polarity}-channel device${process ? ' of this process' : ''}`,
        problem: candidates.length ? 'unchosen' : 'no-type',
        ...(candidates.length ? { candidates } : {}),
      },
    };
  }
  const finger = fingerOf(belowOf(member));
  const { device = around.device } = member;
  if (member.device === undefined) {
    if (around.without || !isLine(member)) return around;
    if (around.table ? fits(around.table, finger) : device === undefined && finger === undefined)
      return around;
  }
  // What is in a block without a table is not calculated either.
  if (around.without) return { device, without: around.without };

  const given = device === undefined ? resolve?.own?.table(finger) : resolve?.(device, finger);
  const table = given && fits(given, finger) ? given : undefined;
  // A transistor in the names of its sheet states its channel type, and the wiring reads it that
  // way. A table of the other type gives the numbers of a different device.
  const isRead = !resolve?.wasSized && isLine(member) && inNamesOfSheet(member);
  const stated = isRead ? member.polarity : undefined;
  const type = table?.meta.polarity?.device;
  if (table && !(stated && type && stated !== type)) return { device, table };

  // Without the tables of each finger width at hand, the one that was given says what is loaded.
  const other =
    given && !table ? given : device === undefined && !resolve?.own ? around.table : undefined;
  const why: UnresolvedDevice = table
    ? 'other-type'
    : other
      ? 'finger-not-loaded'
      : (resolve?.whyNot?.(device, finger) ?? 'not-loaded');
  const loaded = other ? [fingerWidthOf(other) ?? []].flat() : (resolve?.fingers?.(device) ?? []);
  const name =
    device === undefined
      ? (resolve?.own?.name ?? around.table?.id.device ?? '')
      : (resolve?.nameOf?.(device) ?? device);
  if (!isFingerProblem(why))
    return {
      device,
      without: {
        binding: device ?? '',
        name: fingerName(name, finger, loaded),
        problem: why,
      },
    };
  // Each transistor in a block states its own finger width where the block states none, so only
  // they are without a table.
  const line = transistorOf(member);
  if (!line) return { device };
  const problem = fingerProblem(finger, loaded, finger !== undefined);
  return { device, without: { binding: device ?? '', name, ...problem } };
}

/** The tables of a device that a sheet asks for, those of one finger width. */
export interface TablesAsked {
  /** The binding of the device. Absent for the device of the sheet. */
  readonly device?: string;
  /** The finger width [m] (fingerOf). */
  readonly finger?: number;
  /** The blocks that name the device, and the transistors that have the finger width. Empty for what the
   *  sheet itself is on. */
  readonly blocks: readonly string[];
  /** Whether a transistor reads them. No one does where each one in a block has a finger width of its
   *  own. */
  readonly isRead: boolean;
}

/** What a sheet asks of its devices, once each: first what the sheet itself is on, and then what its
 *  blocks and transistors are, in their order. The sheet has its finger widths as numbers and its
 *  blocks bound by their channel types (bindDeclaredPolarity). */
export function tablesAsked(sheet: LinedSheet): TablesAsked[] {
  const all = new Map<string, { -readonly [K in keyof TablesAsked]: TablesAsked[K] }>();
  const ask = (device: string | undefined, finger: number | undefined) => {
    // JSON has one word for a finger width without a value and for none.
    const id = JSON.stringify([device ?? null, String(finger)]);
    const known = all.get(id) ?? { device, finger, blocks: [], isRead: false };
    all.set(id, known);
    return known;
  };
  const on = new Map<string, ReturnType<typeof ask>>();
  for (const { path, member, parent, line, at } of treeOf(sheet).levels.values()) {
    const around = parent && on.get(parent.path);
    const finger = fingerOf(at);
    const isOwn = member?.device !== undefined;
    // A block of another finger width asks for no table: its transistors do.
    const asked =
      around && !isOwn && (!line || Object.is(finger, around.finger))
        ? around
        : ask(member?.device ?? around?.device, finger);
    on.set(path, asked);
    if (asked !== around && member) asked.blocks = [...asked.blocks, blockPath(path)];
    if (line && !(member?.channel && !isOwn)) asked.isRead = true;
  }
  return [...all.values()];
}

/** What each transistor and block of a sheet is on, by the path that a result names it by. `own` is what
 *  the sheet itself is on. Without a resolver, only the devices are known, and no table is. */
export function devicesOf(
  sheet: SheetDoc | LinedSheet,
  own: OnDevice = {},
  resolve?: DeviceResolver,
): ReadonlyMap<string, OnDevice> {
  const on = new Map<string, OnDevice>();
  for (const { path, member, parent } of treeOf(asLines(sheet)).levels.values())
    on.set(
      blockPath(path),
      member && parent ? deviceFor(member, on.get(blockPath(parent.path)) ?? own, resolve) : own,
    );
  return on;
}
