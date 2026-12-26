// A transistor of a file states its channel type, and it can name no device. Where the table of its
// sheet is of the other type, it would be sized on a device of the wrong kind. When the caller says
// which loaded devices have the stated type, and exactly one has it, the transistor is bound to that
// device, and the run says so. A device that the designer named is never changed.

import type { DeviceTable, QAWarning } from '../types';
import { MAX_BLOCK_DEPTH, PATH_SEP, sameStructure } from './types';
import { isLine, mapMembers, type LinedSheet, type TransistorLine } from './lines';

export type ChannelType = 'n' | 'p';

/** What the caller knows of the loaded devices, for binding by channel type. */
export interface ChannelLookup {
  /** The binding of each loaded device of a type, of the process that the run is about. */
  readonly byPolarity?: (polarity: ChannelType) => readonly string[];
  readonly nameOf?: (binding: string) => string;
  /** The process byPolarity answers for: '' where the run's table declares none. */
  readonly process?: string;
}

/** One transistor bound by its channel type: its path, the binding, and how it is named. */
export interface PolarityBinding {
  readonly path: string;
  readonly binding: string;
  readonly name: string;
  readonly polarity: ChannelType;
}

/** A transistor that names no device and is of the other type than the table of its sheet, where the loaded
 *  devices do not settle which device it is: none of its type is loaded, or several are (their
 *  bindings). */
export interface OpenPolarity {
  readonly path: string;
  readonly polarity: ChannelType;
  readonly candidates: readonly string[];
}

/**
 * Bind each transistor that names no device, and would be sized on a table of the other type, to the one
 * loaded device of its type, where there is exactly one. `own` is the channel type of the table of the
 * sheet, which each block of it is on too. The result is the sheet, unchanged where nothing is bound.
 */
export function bindDeclaredPolarity(
  sheet: LinedSheet,
  own: ChannelType | undefined,
  lookup: ChannelLookup,
): { doc: LinedSheet; bound: PolarityBinding[]; open: OpenPolarity[] } {
  const bound: PolarityBinding[] = [];
  const open: OpenPolarity[] = [];
  const onType = (line: TransistorLine, path: string): TransistorLine => {
    const { polarity, device } = line;
    if (device !== undefined || !polarity || !own || polarity === own) return line;
    const candidates = lookup.byPolarity?.(polarity);
    if (!candidates) return line;
    const nameOf = (binding: string): string => lookup.nameOf?.(binding) ?? binding;
    if (candidates.length === 1) {
      const [binding] = candidates;
      bound.push({ path, binding, name: nameOf(binding), polarity });
      return { ...line, device: binding };
    }
    // It is not sized on the table of the other type: it is withheld, with the devices that it could be on.
    open.push({ path, polarity, candidates });
    const { process } = lookup;
    const channel = {
      polarity,
      candidates: candidates.map(nameOf),
      ...(process ? { process } : {}),
    };
    return { ...line, channel };
  };
  const walk = (at: LinedSheet, prefix: string, depth: number): LinedSheet =>
    depth >= MAX_BLOCK_DEPTH
      ? at
      : mapMembers(at, (member) => {
          const path = prefix + member.name;
          if (isLine(member)) return onType(member, path);
          const inner = member.doc && walk(member.doc, path + PATH_SEP, depth + 1);
          return inner === member.doc ? member : { ...member, doc: inner };
        });
  const doc = walk(sheet, '', 0);
  if (doc !== sheet) sameStructure(doc, sheet);
  return { doc, bound, open };
}

/** The process a table declares (`# pdk:`), as the bench groups devices by it. */
export const processOf = (t: DeviceTable): string => {
  const declared = t.meta.pdk ?? t.meta.extra?.pdk;
  return declared === undefined ? '' : String(declared).trim();
};

/** What a run says of each transistor that it bound by its channel type. */
export const polarityBindingNote = (b: PolarityBinding): QAWarning => ({
  rule: 'sheet-polarity-bound',
  severity: 'info',
  message: `transistor "${b.path}" names no table; it is sized on "${b.name}", the one ${b.polarity}-channel table loaded`,
  location: b.path,
});
