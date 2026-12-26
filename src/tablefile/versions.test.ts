// The files of `versions/` hold what a version of a rule gives for a few tables. A file of the app stays on the
// computers of designers for years, so a later build has to read it, and has to know which of its answers count.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { signedMirrorDemo, toMostabCsv, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { inMemory, numbersOf } from '../grid';
import { importMostab } from '../import';
import { headerOf, tableIn } from '../lookup';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import { openTableFile, tableFileHead, tableFileStart } from '.';

const path = (name: string): string =>
  fileURLToPath(new URL(`./versions/${name}`, import.meta.url));

const device = generateEkvDevice({
  lengths: [2e-7, 5e-7],
  vds: { min: 0, max: 0.8, step: 0.2 },
  vsb: { min: 0, max: 0.3, step: 0.3 },
});
const POINTS = device.grid.shape.reduce((n, k) => n * k, 1);

/** `device` with other values at the points of its longer length. */
const changed = (columns: Record<string, (v: number, at: number) => number>): DeviceTable =>
  withColumns(
    device,
    Object.fromEntries(
      Object.entries(columns).map(([name, by]) => [
        name,
        (columnOf(device.grid, name) ?? new Float64Array(POINTS)).map((v, i) =>
          2 * i < POINTS ? v : by(v, i),
        ),
      ]),
    ),
  );

const TABLES: Record<string, DeviceTable> = {
  'no fault': device,
  'no fault, signed p-channel': signedMirrorDemo(device),
  'a gds that does not fit the current': changed({ gds: (v) => 5 * v }),
  'a leakage current, and a current that falls once': changed({
    id: (v, i) => (i === POINTS - 9 ? v / 2 : v + 1e-7),
  }),
  'points without gm, and a negative gds': changed({
    gm: (v, i) => (i % 7 ? v : 0),
    gds: (v) => -v,
  }),
  'a current in the wrong unit, noise that is none, and a column of zeros': withColumns(
    changed({ id: (v) => v / 1000, sfl: () => 0, gamma: () => 30 }),
    { cgd: 0, cgs: 0, ef: 5, extra: 1 },
  ),
};

const read = (csv: Uint8Array): DeviceTable => {
  const result = importMostab(csv);
  if (!result.ok) throw new Error(result.errors[0].message);
  return result.dataset.tables[0];
};

/** What the file of a table says besides its numbers, one field on each line. */
const headerText = (table: DeviceTable): string[] =>
  new TextDecoder().decode(tableFileHead(table)).split('\n');

// Where this test fails, a rule gives another answer than the build that wrote a designer's file. Raise the
// version of the facts or of the findings then, so that no build uses an answer of an earlier one. The test
// writes a file for the new version.
it('gives the same answers about the values of a table as the first build with this version', async () => {
  const written = Object.entries(TABLES).map(([name, table]) => {
    // Six digits, so that the last bits of a logarithm make no difference.
    const csv = toMostabCsv(
      withColumns(
        table,
        Object.fromEntries(
          [...table.grid.quantities].map(([key, column]) => [
            key,
            numbersOf(column).map((x) => Number(x.toPrecision(6))),
          ]),
        ),
      ),
    );
    const fields = headerText(read(new TextEncoder().encode(csv)));
    return [`# ${name}`, ...fields.filter((line) => /^"(hash|facts|findings)"/.test(line))];
  });
  const { version, findings } = headerOf(read(readFileSync(path('form-1.csv')))).facts;
  await expect(`${written.flat().join('\n')}\n`).toMatchFileSnapshot(
    path(`answers-${version}-${findings!.version}.txt`),
  );
});

// `node dist/table.mjs pack form-1.csv` made the file.
it.each([1])('reads the file of form %i to the last bit', (form) => {
  const table = read(readFileSync(path(`form-${form}.csv`)));
  const file = new Uint8Array(readFileSync(path(`form-${form}.gmid`)));
  const start = tableFileStart(file);
  const opened = start.ok ? openTableFile(file.subarray(0, start.size), file.length) : start;
  if (!opened.ok) throw new Error(opened.errors[0].message);
  const back = tableIn(opened.table, inMemory(file.slice(opened.at)));
  expect(back.lines).toEqual(table.lines);
  expect(back.grid.axes).toEqual(table.grid.axes);
  // The three ways in which a part stores its values (grid/block.ts).
  const { starts } = opened.table.parts!;
  const forms = [...starts.subarray(0, -1)].map((at) => file[opened.at + at]);
  expect(new Set(forms)).toEqual(new Set([1, 2, 3]));
  for (const [key, column] of table.grid.quantities)
    expect(numbersOf(back.grid.quantities.get(key)!)).toEqual(numbersOf(column));
});
