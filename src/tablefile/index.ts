// The app's own file of a device table. It holds everything that the CSV of the table holds, in a form that a
// calculation reads part by part. docs/mostab-format.md describes it, so that a program without this code can
// read it too. It has three pieces:
//
//   1. One line of text of 48 bytes. It says what the file is, the version of its form, and the size and the
//      checksum of the header.
//   2. The header in JSON (header.ts). It holds the lines that stood above the numbers in the CSV, the axes, the
//      place of each part of the numbers, and what follows from the numbers.
//   3. The block of the numbers (grid/block.ts). It starts at a multiple of 8 bytes, as each of its parts does.
//
// Opening a file reads the first two pieces. The file can come from anywhere, so they are checked against each
// other and against the size of the file before anything is used.
//
// Pure and deterministic. Zero DOM imports.

import { bytesOfBlock, sourceOf } from '../grid';
import { sumOf } from '../hash';
import { importStart } from '../import';
import { NO_FACTS, headerOf } from '../lookup';
import { passthroughKeys } from '../namespace';
import { formatQuantity } from '../units';
import { linesOf } from './csv';
import { inJson, readHeader, type FileHeader } from './header';
import type { AnyTable, DeviceTable, ImportError, ImportHints, TableHeader } from '../types';

export { csvOf } from './csv';

/** The version of the form that this build writes. */
const VERSION = 1;
const NAME = 'gm/ID Workbench table';
const FIRST_LINE = new RegExp(`^${NAME} (\\d+) (\\d+) ([0-9a-f]{8}) *\\n$`);
/** The size of the first line [bytes]. */
const FIRST = 48;

/** Everything of the file of a table that stands before its block. */
export function tableFileHead(table: AnyTable): Uint8Array<ArrayBuffer> {
  const { facts, parts, grid, meta, csv } = headerOf(table);
  if (!parts) throw new Error(`The values of ${table.id.device} are in no block.`);
  const { held, valuesHash, formerHash, findings, ...others } = facts;
  const { gateCapacitance } = meta;
  // JSON leaves out a field without a value.
  const header: FileHeader = {
    lines: linesOf(table),
    csv,
    axes: grid.axes.map(({ name, values }) => ({ name, values: Array.from(values, inJson) })),
    columns: [...grid.quantities.keys()],
    starts: [...parts.starts],
    sums: [...parts.sums],
    hash: valuesHash,
    formerHash,
    facts: {
      ...others,
      held: {
        gm_id: held.gm_id.map((ends) => ends.map(inJson)),
        vstar: held.vstar.map((ends) => ends.map(inJson)),
      },
      gateCapacitance,
    },
    findings,
  };
  // One field on each line, for a person who opens the file in an editor.
  const fields = Object.entries(header).flatMap(([name, field]) =>
    field === undefined ? [] : [`${JSON.stringify(name)}: ${JSON.stringify(field)}`],
  );
  const text = new TextEncoder().encode(`{\n${fields.join(',\n')}\n}\n`);
  const size = Math.ceil(text.length / 8) * 8;
  const out = new Uint8Array(FIRST + size).fill(' '.charCodeAt(0));
  out.set(text, FIRST);
  const sum = sumOf(out.subarray(FIRST)).toString(16).padStart(8, '0');
  const first = `${NAME} ${VERSION} ${size} ${sum}`;
  out.set(new TextEncoder().encode(`${first.padEnd(FIRST - 1)}\n`));
  return out;
}

/** The whole file of a table whose values are in a block, piece by piece. */
export function tableFileOf(table: DeviceTable): Uint8Array<ArrayBuffer>[] {
  const head = tableFileHead(table);
  return [head, bytesOfBlock(sourceOf(table.grid)!.block)];
}

export interface FileRefusal {
  readonly ok: false;
  readonly errors: readonly ImportError[];
}

/** The path of the file of a table without its ending. The table file of nfet.mostab.csv is nfet.gmid. */
export const baseName = (path: string): string => path.replace(/(\.mostab)?\.[^./\\]+$/i, '');

const refused = (kind: string, message: string): FileRefusal => ({
  ok: false,
  errors: [{ kind, message }],
});
/** What the app says of a table file whose bytes changed. */
export const damagedFile = (): FileRefusal =>
  refused('damaged-file', 'The file is damaged. Copy it again, or load the CSV.');
const cutOff = (missing: string): FileRefusal =>
  refused('cut-off-file', `The file is not complete, ${missing}. Copy it again.`);

/** How many bytes of a file have to be read to open it, and the checksum of its header, from the first bytes of
 *  the file. */
export function tableFileStart(
  start: Uint8Array,
): FileRefusal | { readonly ok: true; readonly size: number; readonly sum: number } {
  const found = FIRST_LINE.exec(new TextDecoder().decode(start.subarray(0, FIRST)));
  if (!found) return refused('no-table-file', 'The file is not a table of this app.');
  const [, version, size, sum] = found;
  if (Number(version) > VERSION)
    return refused(
      'newer-file',
      `A newer version of the app made the file, in form ${version}. This version reads form ` +
        `${VERSION}. Update the app, or load the CSV.`,
    );
  return { ok: true, size: FIRST + Number(size), sum: parseInt(sum, 16) };
}

/**
 * The table of a file of `size` bytes without its values, and where the block of the values starts. `head` is the
 * start of the file, with as many bytes as `tableFileStart` says. The lines and the hints give the identity of the
 * table, as at the import of its CSV. The answers about the values can be those of an earlier build
 * (hasCurrentFacts). They have to be found again before the table is used.
 */
export function openTableFile(
  head: Uint8Array,
  size: number,
  hints?: ImportHints,
): FileRefusal | { readonly ok: true; readonly table: TableHeader; readonly at: number } {
  const first = tableFileStart(head);
  if (!first.ok) return first;
  const at = first.size;
  if (size < at) return cutOff('it ends in its header');
  // A copy, because a checksum reads whole words of the memory.
  const json = head.slice(FIRST, at);
  const isWhole = json.length === at - FIRST && sumOf(json) === first.sum;
  const header = isWhole ? readHeader(new TextDecoder().decode(json)) : undefined;
  if (!header) return damagedFile();
  const { lines, csv, axes, columns, parts, hash, formerHash, facts, findings } = header;
  const end = at + parts.starts[parts.starts.length - 1];
  const [has, needs] = [size, end].map((n) => formatQuantity(n, 'B', 3));
  if (size !== end) return size < end ? cutOff(`${has} of ${needs}`) : damagedFile();

  // The code that reads the start of a CSV reads the lines. It looks for a row of numbers below them.
  const start = importStart([...lines, '0'].join('\n'), hints);
  if (!start.ok) return { ok: false, errors: start.errors };
  const { id, meta, grid: named } = start.table;
  const names = [...named.quantities.keys()];
  const isAxis = ({ name }: { name: string }): boolean => axes.some((a) => a.name === name);
  if (
    names.length !== columns.length ||
    named.axes.length !== axes.length ||
    !named.axes.every(isAxis)
  )
    return damagedFile();
  const grid = { axes, shape: axes.map((a) => a.values.length), quantities: new Set(names) };
  const passthrough = passthroughKeys(grid);
  // This build can know a column that the build before carried along. Its answers can then be others.
  const known = names.every((name, i) => name === columns[i]) ? facts : undefined;
  const table: TableHeader = {
    id,
    meta: {
      ...meta,
      // The import turned the values of a signed export into magnitudes.
      ...(meta.polarity ? { polarity: { ...meta.polarity, signedInput: false } } : {}),
      ...(known?.gateCapacitance ? { gateCapacitance: known.gateCapacitance } : {}),
    },
    grid,
    ...(passthrough.length ? { passthrough: new Set(passthrough) } : {}),
    lines,
    ...(csv ? { csv } : {}),
    parts,
    facts: {
      ...(known?.answers ?? NO_FACTS),
      valuesHash: hash,
      ...(formerHash === undefined ? {} : { formerHash }),
      ...(findings ? { findings } : {}),
    },
  };
  return { ok: true, table, at };
}
