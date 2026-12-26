// The device that each transistor of a sheet is on, and the table that it reads. A transistor that names no
// device is on that of the sheet, as each block is. Of the tables of a device, a transistor reads those of
// its finger width. Every part of the code that asks for the device or the table of a transistor asks
// here. Pure; zero DOM.

import { fingerName, fingerText, fingerWidthOf, isSameFinger } from '../finger';
import type { DeviceTable } from '../types';
import type { DeviceResolver } from './circuit';
import { fingerOf } from './fingers';
import { type LinedSheet, type TransistorLine } from './lines';
import { isFingerProblem, type NotReadData, type UnresolvedDevice } from './states';
import { treeOf } from './structure';
import { blockPath } from './types';

/** What a transistor or a sheet is on. */
export interface OnDevice {
  /** The binding that names the device. Absent for the device of the sheet. */
  readonly device?: string;
  readonly table?: DeviceTable;
  /** Why a transistor has no table. Absent where the sheet itself was given none. */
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

/** What a transistor is on, in a sheet that is on `own`. */
export function deviceFor(
  line: TransistorLine,
  own: OnDevice,
  resolve: DeviceResolver | undefined,
): OnDevice {
  const { device, channel } = line;
  // No single loaded device of the process has the channel type of the transistor (bindDeclaredPolarity).
  // It is not sized on a table of the other type.
  if (device === undefined && channel) {
    const { polarity, candidates, process } = channel;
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
  const finger = fingerOf(line);
  if (device === undefined && (own.table ? fits(own.table, finger) : finger === undefined))
    return own;

  const given = device === undefined ? resolve?.own?.table(finger) : resolve?.(device, finger);
  const table = given && fits(given, finger) ? given : undefined;
  // A transistor states its channel type, and the wiring reads it that way. A table of the other type gives
  // the numbers of a different device.
  const type = table?.meta.polarity?.device;
  const isOther = !resolve?.wasSized && !!type && !!line.polarity && line.polarity !== type;
  if (table && !isOther) return { device, table };

  // Without the tables of each finger width at hand, the one that was given says what is loaded.
  const other =
    given && !table ? given : device === undefined && !resolve?.own ? own.table : undefined;
  const problem: UnresolvedDevice = table
    ? 'other-type'
    : other
      ? 'finger-not-loaded'
      : (resolve?.whyNot?.(device, finger) ?? 'not-loaded');
  const loaded = other ? [fingerWidthOf(other) ?? []].flat() : (resolve?.fingers?.(device) ?? []);
  const name =
    device === undefined
      ? (resolve?.own?.name ?? own.table?.id.device ?? '')
      : (resolve?.nameOf?.(device) ?? device);
  const binding = device ?? '';
  return {
    device,
    without: isFingerProblem(problem)
      ? { binding, name, ...fingerProblem(finger, loaded, finger !== undefined) }
      : { binding, name: fingerName(name, finger, loaded), problem },
  };
}

/** The tables of a device that a sheet asks for, those of one finger width. */
export interface TablesAsked {
  /** The binding of the device. Absent for the device of the sheet. */
  readonly device?: string;
  /** The finger width [m] (fingerOf). */
  readonly finger?: number;
  /** The transistors that name the device or have the finger width. Empty for what the sheet itself is on. */
  readonly transistors: readonly string[];
  /** Whether a transistor reads them. None reads those of the sheet where each one names a device or has a
   *  finger width of its own. */
  readonly isRead: boolean;
}

/** What a sheet asks of its devices, once each: first what the sheet itself is on, and then what its
 *  transistors are, in their order. The sheet has its finger widths as numbers and its transistors bound
 *  by their channel types (bindDeclaredPolarity). */
export function tablesAsked(sheet: LinedSheet): TablesAsked[] {
  const all = new Map<string, { -readonly [K in keyof TablesAsked]: TablesAsked[K] }>();
  const ask = (device: string | undefined, finger: number | undefined) => {
    // JSON has one word for a finger width without a value and for none.
    const id = JSON.stringify([device ?? null, String(finger)]);
    const known = all.get(id) ?? { device, finger, transistors: [], isRead: false };
    all.set(id, known);
    return known;
  };
  const own = ask(undefined, fingerOf(sheet));
  for (const { path, line } of treeOf(sheet).levels.values()) {
    if (!line) continue;
    const asked = ask(line.device, fingerOf(line));
    if (asked !== own) asked.transistors = [...asked.transistors, blockPath(path)];
    if (line.device !== undefined || !line.channel) asked.isRead = true;
  }
  return [...all.values()];
}

/** What each sheet and transistor of a sheet is on, by the path that a result names it by. `own` is what
 *  the sheet itself is on. Without a resolver, only the devices are known, and no table is. */
export const devicesOf = (
  sheet: LinedSheet,
  own: OnDevice = {},
  resolve?: DeviceResolver,
): ReadonlyMap<string, OnDevice> =>
  new Map(
    [...treeOf(sheet).levels.values()].map(({ path, line }) => [
      blockPath(path),
      line ? deviceFor(line, own, resolve) : own,
    ]),
  );

/** A transistor that names a device of its own, by its path in the sheet (`amp.M1`). */
export interface NamedBinding {
  readonly path: string;
  readonly binding: string;
}

/** Each transistor of a sheet that names its own device. A script can check with this list that it has every
 *  device before it runs the sheet. The device of the sheet itself is not in the list, because the script
 *  gives that device with each run. */
export const namedBindings = (sheet: LinedSheet): NamedBinding[] =>
  [...treeOf(sheet).levels.values()].flatMap(({ path, line }) =>
    line?.device === undefined ? [] : [{ path: blockPath(path), binding: line.device }],
  );
