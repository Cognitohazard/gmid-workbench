// A device table as the text of a CSV, with every header line and every number that it was read from.
//
// Pure; zero DOM.

import { asDimensionValue, conditionOf, dimensionName } from '../condition';
import { numbersOf, strides } from '../grid';
import { HEADER_NAMES, headerColumns, headerIn } from '../parse';
import type { AnyTable, ConditionValue, DeviceTable, TableMeta } from '../types';

/** Who a table is, as the header lines that say it. What the importer filled in is left out. */
function identityOf({ id, meta }: AnyTable): [name: string, value: ConditionValue][] {
  const said: Record<string, ConditionValue> = { device: id.device };
  for (const [name, value] of Object.entries(conditionOf(id))) said[dimensionName(name)] = value;
  // A bench without the dimension keeps the temperature as metadata.
  if (meta.temp !== undefined) said.temp ??= meta.temp;
  return Object.entries(said).filter(([name]) => !meta.filled?.includes(name));
}

/** The header lines of metadata, in the order in which they are written for a table that comes from no file. */
const METADATA = [
  ['pdk', 'pdk'],
  ['polarity', 'polarity'],
  ['W', 'W'],
  ['min_width', 'minWidth'],
  ['AVT', 'AVT'],
  ['ABETA', 'ABETA'],
  ['FCO', 'FCO'],
  ['EF', 'EF'],
  ['simulator', 'simulator'],
  ['date', 'date'],
] as const satisfies readonly (readonly [string, keyof TableMeta])[];

/** The comment lines of a table that comes from no file. */
function commentsFrom(table: AnyTable): string[] {
  const { meta } = table;
  const identity = identityOf(table);
  const isSaid = (key: string): boolean => identity.some(([name]) => name === dimensionName(key));
  const lines: [string, unknown][] = [
    ...identity,
    ...METADATA.map(([name, key]): [string, unknown] => {
      const value = meta[key];
      return [name, typeof value === 'object' ? value.device : value];
    }),
    ...Object.entries(meta.extra ?? {}).filter(([key]) => !isSaid(key)),
  ];
  return lines.flatMap(([name, value]) => (value === undefined ? [] : [`# ${name}: ${value}`]));
}

/** The comment lines of the file of a table, with the identity that the table has now. */
function commentsNow(own: readonly string[], table: AnyTable): string[] {
  return identityOf(table).reduce(
    (comments, [name, value]) => {
      const keys: readonly string[] = name === 'temp' ? HEADER_NAMES.temp : [name];
      const valueIn = (line: string): string | undefined => {
        const [key = '', said] = headerIn(line) ?? [];
        return keys.includes(dimensionName(key)) ? said : undefined;
      };
      const said = comments.flatMap((line) => valueIn(line) ?? []).at(-1);
      const kind = typeof value === 'number' ? 'number' : 'text';
      if (asDimensionValue(said, kind) === value) return comments;
      const others = comments.filter((line) => valueIn(line) === undefined);
      return [...others, `# ${name}: ${value}`];
    },
    [...own],
  );
}

/** The lines above the numbers of a table: its comment lines, and then its header row. */
export function linesOf(table: AnyTable): string[] {
  const { lines, grid } = table;
  const axes = grid.axes.map((a) => a.name);
  const names = [...grid.quantities.keys()];
  // The columns of a table can be others than those of its file, where something made it from another table.
  const row = lines?.at(-1);
  const read = row === undefined ? [] : headerColumns(row).columns.map((c) => c.key);
  const isOwn =
    read.length === axes.length + names.length &&
    axes.every((name) => read.includes(name)) &&
    read.filter((key) => !axes.includes(key)).every((key, i) => key === names[i]);
  return [
    ...(lines ? commentsNow(lines.slice(0, -1), table) : commentsFrom(table)),
    isOwn ? row! : [...axes, ...names].map((name) => name.toUpperCase()).join(','),
  ];
}

/** How many rows of numbers one piece of text holds. */
const ROWS = 8192;

/** A number as text that gives exactly that number again. */
const written = (x: number): string => (Object.is(x, -0) ? '-0' : String(x));

/**
 * The CSV of a table, piece by piece, because a browser holds no text of more than about 512 MB. The rows are in
 * the order of the grid. The currents and voltages of a signed p-channel export are written as the magnitudes that
 * the import made of them, and the import gives the same table again.
 */
export function* csvOf(table: DeviceTable): Generator<string> {
  const lines = linesOf(table);
  yield `${lines.join('\n')}\n`;
  const { delimiter, columns } = headerColumns(lines[lines.length - 1]);
  const { axes, shape, quantities } = table.grid;
  const points = shape.reduce((n, length) => n * length, 1);
  const step = strides(shape);
  for (let from = 0; from < points; from += ROWS) {
    const rows = Math.min(ROWS, points - from);
    const cells = columns.map(({ key, negate }): string[] => {
      const d = axes.findIndex((a) => a.name === key);
      const values =
        d < 0
          ? numbersOf(quantities.get(key)!, from, from + rows)
          : Float64Array.from(
              { length: rows },
              (_, i) => axes[d].values[Math.floor((from + i) / step[d]) % shape[d]],
            );
      return Array.from(values, (x) => written(negate ? -x : x));
    });
    const text = Array.from({ length: rows }, (_, i) => cells.map((c) => c[i]).join(delimiter));
    yield `${text.join('\n')}\n`;
  }
}
