// The device that each transistor and block of a sheet is on, and the table that it reads. An entry
// that names no device is on that of the block around it, and at the top on that of the sheet. Every
// part of the code that asks for the device or the table of a transistor asks here. Pure; zero DOM.

import type { DeviceTable } from '../types';
import type { DeviceResolver } from './circuit';
import { asLines, inNamesOfSheet, isLine, type LinedSheet, type Member } from './lines';
import type { NotReadData } from './states';
import { treeOf } from './structure';
import { blockPath, type SheetDoc } from './types';

/** What a transistor or a block is on. */
export interface OnDevice {
  /** The binding that names the device. Absent for the device of the sheet. */
  readonly device?: string;
  readonly table?: DeviceTable;
  /** Why the entry has no table. Absent where the sheet itself was given none. */
  readonly without?: NonNullable<NotReadData['device']>;
}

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
  const device = member.device;
  if (device === undefined) return around;
  // What is in a block without a table is not calculated either.
  if (around.without) return { device, without: around.without };
  const table = resolve?.(device);
  // A transistor in the names of its sheet states its channel type, and the wiring reads it that
  // way. A table of the other type gives the numbers of a different device.
  const stated = isLine(member) && inNamesOfSheet(member) ? member.polarity : undefined;
  const type = table?.meta.polarity?.device;
  if (table && !(stated && type && stated !== type)) return { device, table };
  return {
    device,
    without: {
      binding: device,
      name: resolve?.nameOf?.(device) ?? device,
      problem: table ? 'other-type' : (resolve?.whyNot?.(device) ?? 'not-loaded'),
    },
  };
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
