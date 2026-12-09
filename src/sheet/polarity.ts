// A block that declares its channel type and names no device is sized on its parent's table. Where
// that table is of the other type, the block would be sized on a device of the wrong kind. When the
// caller says which loaded devices have the declared type, and exactly one has it, the block is
// bound to that device, and the run says so. A binding the designer wrote is never changed.

import type { DeviceTable, QAWarning } from '../types';
import type { SheetBlock, SheetDoc } from './types';
import { formatOf } from './nodes';
import { MAX_BLOCK_DEPTH, PATH_SEP } from './types';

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
 * exactly one. The document is returned unchanged where nothing is bound. Blocks are walked at
 * every depth, each reading the type of the table it would inherit.
 */
export function bindDeclaredPolarity(
  doc: SheetDoc,
  parent: ChannelType | undefined,
  lookup: ChannelLookup,
): { doc: SheetDoc; bound: PolarityBinding[]; open: OpenPolarity[] } {
  const bound: PolarityBinding[] = [];
  const open: OpenPolarity[] = [];
  const walk = (
    d: SheetDoc,
    inherited: ChannelType | undefined,
    prefix: string,
    depth: number,
  ): SheetDoc => {
    if (depth >= MAX_BLOCK_DEPTH || !Array.isArray(d.blocks) || !d.blocks.length) return d;
    let changed = false;
    const blocks = d.blocks.map((block): SheetBlock => {
      const child = block.doc;
      if (!child || formatOf(child) === 'unknown' || typeof block.name !== 'string') return block;
      const path = prefix + block.name;
      let device = block.device;
      const declared =
        child.polarity === 'n' || child.polarity === 'p' ? child.polarity : undefined;
      if (
        device === undefined &&
        child.givens &&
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
          changed = true;
          return {
            ...block,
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
            binding: device,
            name: lookup.nameOf?.(device) ?? device,
            polarity: declared,
          });
        }
      }
      // Only a block with blocks of its own needs its device's type (asked of the resolver once).
      const below =
        device === undefined || !child.blocks?.length ? inherited : lookup.polarityOf(device);
      const inner: SheetDoc = walk(child, below, path + PATH_SEP, depth + 1);
      if (device === block.device && inner === child) return block;
      changed = true;
      return { ...block, device, doc: inner };
    });
    return changed ? { ...d, blocks } : d;
  };
  return { doc: walk(doc, parent, '', 0), bound, open };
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
  message: `block "${b.path}" names no device and declares polarity ${b.polarity}; it is sized on "${b.name}", the one ${b.polarity}-channel device loaded`,
  location: b.path,
});
