// A block that declares its channel type and names no device is sized on its parent's table. Where
// that table is of the other type, the block would be sized on a device of the wrong kind. When the
// caller says which loaded devices have the declared type, and exactly one has it, the block is
// bound to that device, and the run says so. A binding the designer wrote is never changed.

import type { DeviceTable, QAWarning } from '../types';
import { MAX_BLOCK_DEPTH, PATH_SEP, sameStructure, type SheetDoc } from './types';
import {
  asLines,
  belowOf,
  formatOf,
  isLine,
  mapMembers,
  membersOf,
  transistorOf,
  type LinedSheet,
  partWord,
  type PartWord,
} from './lines';

export type ChannelType = 'n' | 'p';

/** What the caller knows of the loaded devices, for binding by channel type: the binding of each
 *  loaded device of a type (of the process the run is about), and a binding's type. */
export interface ChannelLookup {
  readonly byPolarity?: (polarity: ChannelType) => readonly string[];
  readonly polarityOf: (binding: string) => ChannelType | undefined;
  readonly nameOf?: (binding: string) => string;
  /** The process byPolarity answers for: '' where the run's table declares none. */
  readonly process?: string;
}

/** One block bound by its declared channel type: its path, the binding, and how it is named. */
export interface PolarityBinding {
  readonly path: string;
  readonly part: PartWord;
  readonly binding: string;
  readonly name: string;
  readonly polarity: ChannelType;
}

/** A block that declares its channel type, names no device and would inherit a table of the
 *  other type, where the loaded devices do not settle which device it is: none of its type is
 *  loaded, or several are (their bindings). */
export interface OpenPolarity {
  readonly path: string;
  readonly polarity: ChannelType;
  readonly candidates: readonly string[];
}

/**
 * Bind each block that declares a channel type, names no device, sizes a device of its own, and
 * would inherit a table of the other type, to the one loaded device of its type, where there is
 * exactly one. Blocks are walked at every depth, each reading the type of the table it would inherit.
 * The result has the lines of the sheet, unchanged where nothing is bound.
 */
export function bindDeclaredPolarity(
  from: SheetDoc | LinedSheet,
  parent: ChannelType | undefined,
  lookup: ChannelLookup,
): { doc: LinedSheet; bound: PolarityBinding[]; open: OpenPolarity[] } {
  const sheet = asLines(from);
  const bound: PolarityBinding[] = [];
  const open: OpenPolarity[] = [];
  const walk = (
    d: LinedSheet,
    inherited: ChannelType | undefined,
    prefix: string,
    depth: number,
  ): LinedSheet => {
    if (depth >= MAX_BLOCK_DEPTH) return d;
    return mapMembers(d, (member) => {
      const child = belowOf(member);
      if (!child || typeof member.name !== 'string') return member;
      if (!isLine(child) && formatOf(child) === 'unknown') return member;
      const path = prefix + member.name;
      let device = member.device;
      const declared = transistorOf(member)?.polarity;
      if (
        device === undefined &&
        declared !== undefined &&
        inherited !== undefined &&
        declared !== inherited
      ) {
        const candidates = lookup.byPolarity?.(declared);
        if (candidates && candidates.length !== 1) {
          open.push({ path, polarity: declared, candidates });
          // Not sized on the other type's table: withheld, with the devices it could be bound to.
          // What is inside it is never evaluated, so nothing below it is bound.
          const names = candidates.map((c) => lookup.nameOf?.(c) ?? c);
          return {
            ...member,
            channel: {
              polarity: declared,
              candidates: names,
              ...(lookup.process ? { process: lookup.process } : {}),
            },
          };
        }
        if (candidates?.length === 1) {
          device = candidates[0];
          bound.push({
            path,
            part: partWord(member),
            binding: device,
            name: lookup.nameOf?.(device) ?? device,
            polarity: declared,
          });
        }
      }
      if (isLine(member) || isLine(child))
        return device === member.device ? member : { ...member, device };
      // Only a block with blocks of its own needs its device's type (asked of the resolver once).
      const below =
        device === undefined || !membersOf(child).length ? inherited : lookup.polarityOf(device);
      const inner = walk(child, below, path + PATH_SEP, depth + 1);
      return device === member.device && inner === child
        ? member
        : { ...member, device, doc: inner };
    });
  };
  const doc = walk(sheet, parent, '', 0);
  if (doc !== sheet) sameStructure(doc, sheet);
  return { doc, bound, open };
}

/** The process a table declares (`# pdk:`), as the bench groups devices by it. */
export const processOf = (t: DeviceTable): string => {
  const declared = t.meta.pdk ?? t.meta.extra?.pdk;
  return declared === undefined ? '' : String(declared).trim();
};

/** What a run says of each block it bound by its channel type. */
export const polarityBindingNote = (b: PolarityBinding): QAWarning => ({
  rule: 'sheet-polarity-bound',
  severity: 'info',
  message:
    b.part === 'transistor'
      ? `transistor "${b.path}" names no table; it is sized on "${b.name}", the one ${b.polarity}-channel table loaded`
      : `block "${b.path}" names no device and declares polarity ${b.polarity}; it is sized on "${b.name}", the one ${b.polarity}-channel device loaded`,
  location: b.path,
});
