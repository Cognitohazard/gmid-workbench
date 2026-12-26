// The sheets of the library as they were in format version 2, without their notes. A designer can have a
// copy of one in a browser or in a file, so the tests of the conversion open each of them. The tests that are
// only about that format read them too.

import { readFileSync } from 'node:fs';
import { unwired } from '../lines.fixtures';
import { buildSheetRefIndex, resolvedSheet } from '../resolve';
import { withParams, type SheetDoc } from '../types';

const text = readFileSync(new URL('./fixtures/older-library.json', import.meta.url), 'utf8');

/** Each older sheet by its path without the extension, such as `otas/five-transistor-ota`. */
export const OLDER_LIBRARY: ReadonlyMap<string, SheetDoc> = new Map(
  Object.entries(JSON.parse(text) as Record<string, SheetDoc>),
);

/** Each older sheet with its path as a file, such as `otas/five-transistor-ota.json`. */
export const olderLibrary = (): { file: string; doc: SheetDoc }[] =>
  [...OLDER_LIBRARY.keys()].map((path) => ({
    file: `${path}.json`,
    doc: olderSheet(`${path}.json`),
  }));

/** One older sheet by the path of its file, free to change. */
export const olderSheet = (path: string): SheetDoc =>
  structuredClone(OLDER_LIBRARY.get(path.replace(/\.json$/, ''))!);

/** The sheets that a block of an older sheet can name. */
export const REFS = buildSheetRefIndex([...OLDER_LIBRARY].map(([path, doc]) => ({ path, doc })));

/** One older sheet with the sheets of its blocks in it, free to change. */
export const wholeOlder = (path: string): SheetDoc =>
  structuredClone(resolvedSheet(olderSheet(path), REFS).doc);

/** An older sheet without its netlist, as the example of values that are found together. With the netlist,
 *  Kirchhoff's current law and the matched widths give each split of a current. */
export const unwiredSheet = (doc: SheetDoc): SheetDoc => unwired(resolvedSheet(doc, REFS).doc);

/** An older sheet with its common-mode axis written as the two named range ends that it stands for,
 *  `cm-lo` (CM_dc at CM_lo) and `cm-hi` (CM_dc at CM_hi). */
export const namedEnds = (doc: SheetDoc): SheetDoc => {
  const { operatingAxes, ...rest } = doc;
  const axis = operatingAxes?.find((a) => a.param === 'CM_dc');
  if (!axis) return doc;
  return {
    ...rest,
    operatingRange: [
      { name: 'cm-lo', set: { CM_dc: axis.lo } },
      { name: 'cm-hi', set: { CM_dc: axis.hi } },
      ...(rest.operatingRange ?? []),
    ],
  };
};

/** The sizes at which the tests work out their numbers for three OTA sheets, as in the library fixtures. */
const HALF_MICRON = {
  'otas/five-transistor-ota': { gm_id_in: 12, gm_id_ld: 8, L_in: 0.5e-6, L_ld: 0.5e-6 },
  'otas/differential-pair-tail': { gm_id_in: 12, L_in: 0.5e-6 },
  'otas/telescopic-cascode-ota': { gm_id_in: 14, gm_id_casc: 10, L_in: 0.5e-6 },
} as const;

/** One of those three older sheets at its half-micron sizes. */
export const olderHalfMicron = (path: keyof typeof HALF_MICRON): SheetDoc =>
  withParams(wholeOlder(path), HALF_MICRON[path]);

/** An older amplifier with 1 GΩ from one of its nodes to ground, as the example of node voltages that are
 *  found together on a netlist. */
export const olderLoadedAt = (node: string, doc: SheetDoc): SheetDoc => ({
  ...doc,
  elements: [
    ...(doc.elements ?? []),
    { name: 'R_node', kind: 'R', between: [node, 'gnd'], value: 1e9 },
  ],
});
