// The second placements in a sheet file as lines of the circuit: those of a transistor, and those of a
// whole block. A second one has the widths, the lengths and the values of the first, which the file
// states one time. Its voltages and its currents are its own. Pure; zero DOM.

import { nodeVoltageName } from '../../expr';
import type { LinedBlock, LinedSheet, Statement, TransistorLine } from '../lines';
import { PATH_SEP, joinProvide } from '../types';

/** What the line of a transistor says that has the width and the length of another one. `at` is the path
 *  of the sheet that has the other one, where that is not its own sheet. */
export const sizesOf = (
  placed: string,
  at?: string,
): Pick<TransistorLine, 'placed' | 'states'> => ({
  placed,
  states: Object.fromEntries(
    ['L', 'W'].map((q): [string, Statement] => {
      const written = joinProvide(placed, q);
      return [q, { expr: written, written, ...(at === undefined ? {} : { at }) }];
    }),
  ),
});

/** The sheet with a sheet of its own for each second copy of a block in it. `path` is where it stands. */
export function withCopies(sheet: LinedSheet, path = ''): LinedSheet {
  const firsts = sheet.blocks.map((b): LinedBlock =>
    b.doc ? { ...b, doc: withCopies(b.doc, `${path}${b.name}${PATH_SEP}`) } : b,
  );
  const blocks = firsts.map((b): LinedBlock => {
    const first = firsts.find(({ name, placed }) => name === b.placed && placed === undefined);
    if (!first) return b;
    const { params: _, ports: __, doc, ...same } = first;
    return { ...same, ...b, ...(doc ? { doc: copyOf(doc, first, b, path) } : {}) };
  });
  return { ...sheet, blocks };
}

/** The sheet of `block`, which is a second copy of `first`. The two stand in the sheet at `path`. */
function copyOf(doc: LinedSheet, first: LinedBlock, block: LinedBlock, path: string): LinedSheet {
  const from = `${path}${first.name}${PATH_SEP}`;
  const { required: _, toFind = [], levels, ...rest } = doc;
  const isOpen = (at: LinedBlock, node: string): boolean => typeof at.ports?.[node] !== 'string';
  const open = toFind.filter((node) => isOpen(block, node));
  // The voltage that the tool finds for the first one feeds the second one too.
  const [fed, alone] = [true, false].map((isFed) =>
    open.filter((node) => isOpen(first, node) === isFed),
  );
  const feeds = fed.map((node) => [node, nodeVoltageName(node)]);
  return {
    ...rest,
    from,
    params: doc.params.map(({ open: _, range: __, ...p }) => ({ ...p, value: NaN, expr: p.name })),
    ...(levels || feeds.length ? { levels: { ...levels, ...Object.fromEntries(feeds) } } : {}),
    ...(alone.length ? { toFind: alone } : {}),
    transistors: doc.transistors.map((t) =>
      t.placed === undefined ? { ...t, ...sizesOf(t.name, from) } : t,
    ),
    blocks: doc.blocks.map((b) => {
      // A second copy in the first one has the sizes of another block there already.
      if (!b.doc || b.doc.from !== undefined) return b;
      const { params: _, ...same } = b;
      return { ...same, doc: copyOf(b.doc, b, b, from) };
    }),
  };
}
