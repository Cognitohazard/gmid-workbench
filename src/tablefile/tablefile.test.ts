import { describe, expect, it } from 'vitest';
import { tableContentHash } from '../content';
import { withCondition, withDevice } from '../condition';
import { generateDemoDevice, signedMirrorDemo, toMostabCsv, withColumns } from '../demo';
import { bytesOfBlock, inMemory, makeGrid, numbersOf, sourceOf } from '../grid';
import { sumOf } from '../hash';
import { importMostab } from '../import';
import { hasCurrentFacts, headerOf, tableIn, valuesHash } from '../lookup';
import { hasCurrentFindings, validate } from '../qa';
import type { DeviceTable, ImportHints } from '../types';
import { UNIT_SPACE } from '../units';
import { baseName, csvOf, openTableFile, tableFileHead, tableFileStart } from '.';

const demo = generateDemoDevice({
  lengths: [0.18e-6, 0.5e-6, 1e-6],
  vgs: { min: 0, max: 1.2, step: 0.05 },
  vds: { min: 0, max: 1.2, step: 0.6 },
  vsb: { min: 0, max: 0.4, step: 0.4 },
});

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

function read(csv: string, hints?: ImportHints): DeviceTable {
  const result = importMostab(bytesOf(csv), hints);
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('\n'));
  return result.dataset.tables[0];
}

/** The whole file of a table. */
function fileOf(table: DeviceTable): Uint8Array<ArrayBuffer> {
  const [head, block] = [tableFileHead(table), bytesOfBlock(sourceOf(table.grid)!.block)];
  const file = new Uint8Array(head.length + block.length);
  file.set(head);
  file.set(block, head.length);
  return file;
}

/** The table that a whole file holds. */
function opened(file: Uint8Array<ArrayBuffer>, hints?: ImportHints): DeviceTable {
  const start = tableFileStart(file.subarray(0, 100));
  if (!start.ok) throw new Error(start.errors[0].message);
  const result = openTableFile(file.subarray(0, start.size), file.length, hints);
  if (!result.ok) throw new Error(result.errors[0].message);
  return tableIn(result.table, inMemory(file.subarray(result.at)));
}

/** `file` with another header, and with the checksum of that one. */
function withHeader(
  file: Uint8Array<ArrayBuffer>,
  change: (header: string) => string,
): Uint8Array<ArrayBuffer> {
  const start = tableFileStart(file);
  const size = start.ok ? start.size : 0;
  const text = bytesOf(change(new TextDecoder().decode(file.subarray(48, size))).padEnd(size - 48));
  const sum = sumOf(text).toString(16).padStart(8, '0');
  const first = bytesOf(`gm/ID Workbench table 1 ${text.length} ${sum}`.padEnd(47) + '\n');
  return Uint8Array.from([...first, ...text, ...file.subarray(size)]);
}

const scaled = (table: DeviceTable, key: string, by: (i: number) => number): Float64Array =>
  numbersOf(table.grid.quantities.get(key)!).map((x, i) => x * by(i));

const signed = signedMirrorDemo(demo);
const CASES: Record<string, string> = {
  'a table of an n-channel device': toMostabCsv(demo),
  'a signed export of a p-channel device': toMostabCsv(
    withColumns(signed, {
      id: scaled(signed, 'id', () => -1),
      vth: scaled(signed, 'vth', () => -1),
    }),
  ),
  'every kind of header line, among them one that is not known and one that cannot be read': [
    '# device: nch',
    '# corner: SS',
    '# temp: -40',
    '# W: 1u',
    '# pdk: my:process',
    '# AVT: 3.5e-9',
    '# ABETA: 1e-8',
    '# FCO: 1e5',
    '# min_width: 2e-7',
    '# date: 2026-12-26',
    '# Licence: A, B; and C',
    '# a comment without a key',
    toMostabCsv(demo).slice(toMostabCsv(demo).indexOf('L,')),
  ].join('\n'),
  'names of another simulator, semicolons and a column that is not known': [
    '# device: nch',
    'L ;VBS;VGS;Cgdtot ;ID;GM;my column',
    ...[0, -0.5].flatMap((vbs) =>
      [0, 0.3, 0.6, 0.9].map(
        (vgs) => `1e-7;${vbs};${vgs};${1e-16 + vgs};${1e-6 * vgs};${1e-5 * vgs};${-vgs}`,
      ),
    ),
  ].join('\n'),
  'one length, and numbers of 17 digits': toMostabCsv(
    withColumns(generateDemoDevice({ lengths: [1e-6], vgs: { min: 0, max: 1, step: 0.1 } }), {
      extra: Math.PI,
    }),
  ),
  'no length at all': 'VGS,ID,GM\n0,0,0\n0.5,1e-6,1e-5\n1,2e-6,2e-5\n',
  'a length without any current': toMostabCsv(
    withColumns(demo, {
      id: scaled(demo, 'id', (i) => (i < 150 ? 0 : 1)),
      gm: scaled(demo, 'gm', (i) => (i < 150 ? 0 : 1)),
    }),
  ),
};

describe('the file of a table', () => {
  for (const [name, csv] of Object.entries(CASES)) {
    it(`gives the table of its CSV again: ${name}`, () => {
      const table = read(csv, { filename: 'x.csv' });
      const back = opened(fileOf(table), { filename: 'x.gmid' });
      expect(headerOf(back)).toEqual(headerOf(table));
      for (const [key, column] of table.grid.quantities)
        expect(numbersOf(back.grid.quantities.get(key)!)).toEqual(numbersOf(column));
      expect(tableContentHash(back)).toBe(tableContentHash(table));
      expect(validate(back)).toEqual(validate(table));
      expect(hasCurrentFacts(headerOf(back)) && hasCurrentFindings(headerOf(back))).toBe(true);
    });

    it(`gives a CSV whose file is the same again: ${name}`, () => {
      const table = read(csv);
      const again = read([...csvOf(opened(fileOf(table)))].join(''));
      const withoutMark = (t: DeviceTable) => fileOf({ ...t, csv: undefined });
      expect(withoutMark(again)).toEqual(withoutMark(table));
    });
  }

  it('keeps each header line as it stands in the CSV, also one among the numbers', () => {
    const [first, ...rows] = CASES['no length at all'].split('\n');
    const csv = ['#device : nch', first, rows[0], '#   T: 5', ...rows.slice(1)].join('\r\n');
    expect(opened(fileOf(read(csv))).lines).toEqual(['#device : nch', '#   T: 5', 'VGS,ID,GM']);
  });

  it('starts with a line that says what it is, and has its numbers at a multiple of 8 bytes', () => {
    const file = fileOf(read(CASES['no length at all']));
    const text = new TextDecoder().decode(file.subarray(0, 48));
    expect(text).toMatch(/^gm\/ID Workbench table 1 \d+ [0-9a-f]{8} *\n$/);
    const start = tableFileStart(file);
    expect(start.ok && start.size % 8).toBe(0);
  });

  it('has the name of the CSV without its endings', () => {
    expect(['a/tt.mostab.csv', 'tt.gmid', 'x.1.CSV'].map(baseName)).toEqual(['a/tt', 'tt', 'x.1']);
  });

  it('takes a name, a corner and a temperature that the file does not say from the hints', () => {
    const csv = CASES['no length at all'];
    const hints = {
      filename: 'folder/pch.gmid',
      dimensions: [
        { name: 'corner', kind: 'text', fill: 'tt' },
        { name: 'temp', kind: 'number', fill: 27 },
        { name: 'vdd', kind: 'number' },
      ],
    } as const;
    const table = opened(fileOf(read(csv)), hints);
    expect(table.id).toEqual({ device: 'pch', condition: { corner: 'tt', temp: 27 } });
    expect(table.meta).toEqual(read(csv, hints).meta);
    expect(table.meta.unset).toEqual(['vdd']);
  });
});

describe('the file of a table that the designer named again', () => {
  const CSV = [
    '# device: nch',
    '# corner: SS',
    '# temp: 27C',
    '# Temperature: 85',
    '# vdd: 1.8 V',
    '# license: free',
    CASES['no length at all'],
  ].join('\n');

  it('says the new name and the new condition in place of the old ones', () => {
    const changed = withCondition(read(CSV), { corner: 'ff', temp: -40, vdd: 1.8 });
    const named = withDevice(changed.ok ? changed.table : read(CSV), 'pch');
    const back = opened(fileOf(named.ok ? named.table : read(CSV)));
    expect(back.lines).toEqual([
      '# license: free',
      '# device: pch',
      '# corner: ff',
      '# temp: -40',
      '# vdd: 1.8',
      'VGS,ID,GM',
    ]);
    expect(back.id).toEqual({ device: 'pch', condition: { corner: 'ff', temp: -40 } });
  });

  it('keeps every line where nothing changed', () => {
    expect(opened(fileOf(read(CSV))).lines).toEqual(read(CSV).lines);
  });
});

describe('a file that cannot be used', () => {
  const file = fileOf(read(CASES['a table of an n-channel device']));
  const why = (bytes: Uint8Array, size = bytes.length): string | undefined => {
    const start = tableFileStart(bytes);
    const result = start.ok ? openTableFile(bytes.subarray(0, start.size), size) : start;
    return result.ok ? undefined : `${result.errors[0].kind}: ${result.errors[0].message}`;
  };
  const changed = (change: (bytes: Uint8Array) => void): Uint8Array => {
    const copy = file.slice();
    change(copy);
    return copy;
  };
  type Header = Record<string, unknown>;
  const withFields = (change: (header: Header) => void): Uint8Array =>
    withHeader(file, (text) => {
      const header = JSON.parse(text) as Header;
      change(header);
      return JSON.stringify(header);
    });

  it('opens as it is', () => {
    expect(why(file)).toBeUndefined();
    expect(why(withFields(() => {}))).toBeUndefined();
  });

  it.each([
    ['an empty one', new Uint8Array(0), 'no-table-file'],
    ['a CSV', bytesOf(CASES['a table of an n-channel device']), 'no-table-file'],
    ['one of a newer version', changed((b) => (b[22] = '2'.charCodeAt(0))), 'newer-file'],
    ['one that ends in the header', file.subarray(0, 1000), 'cut-off-file'],
    ['one that ends in the numbers', file.subarray(0, file.length - 1), 'cut-off-file'],
    ['one that is longer than it says', Uint8Array.from([...file, 0]), 'damaged-file'],
    ['one with another byte in its header', changed((b) => b[500]++), 'damaged-file'],
  ])('refuses %s', (_, bytes, kind) => {
    expect(why(bytes)).toContain(`${kind}: `);
  });

  it('says how much of a file is there', () => {
    expect(why(file, 20000)).toBe(
      `cut-off-file: The file is not complete, 20${UNIT_SPACE}kB of 34.3${UNIT_SPACE}kB. Copy it again.`,
    );
  });

  it.each<[string, (header: Header) => void]>([
    ['no axes', (h) => (h.axes = [])],
    [
      'an axis whose values do not rise',
      (h) => ((h.axes as { values: number[] }[])[0].values[0] = 1),
    ],
    ['a value that is no number', (h) => ((h.axes as { values: unknown[] }[])[0].values[0] = 'x')],
    ['a part that starts before the one before', (h) => ((h.starts as number[])[2] = 8)],
    ['a part too few', (h) => (h.sums as number[]).pop()],
    ['a column that no line names', (h) => (h.columns as string[]).push('cgg2')],
    ['lines that name other columns', (h) => (h.lines = ['L,VGS,VDS,VSB,ID,GM'])],
    ['no hash of its values', (h) => delete h.hash],
  ])('refuses a header with %s', (_, change) => {
    expect(why(withFields(change))).toContain('damaged-file: ');
  });

  it('gives no number of a part that is damaged', () => {
    const table = opened(changed((b) => b[b.length - 100]++) as Uint8Array<ArrayBuffer>);
    expect(() => valuesHash({ ...table.grid })).toThrow(/damaged/);
  });
});

describe('the file of a build with other rules', () => {
  const file = fileOf(read(CASES['a table of an n-channel device']));
  const edited = (from: string, to: string): DeviceTable =>
    opened(
      withHeader(file, (header) => {
        expect(header).toContain(from);
        return header.replace(from, to);
      }),
    );

  it('opens, and says that the answers about the values have to be found again', () => {
    const table = edited('"facts": {"version":1', '"facts": {"version":9');
    expect(hasCurrentFacts(headerOf(table))).toBe(false);
    expect(headerOf(table).facts.valuesHash).toBe(valuesHash(demo.grid));
  });

  it('opens with a column that was read under another name, and needs new answers then', () => {
    const table = edited('"cgg",', '"cgx",');
    expect([...table.grid.quantities.keys()]).toContain('cgg');
    expect(hasCurrentFacts(headerOf(table))).toBe(false);
  });

  it('says that the values have to be checked again', () => {
    const table = edited('"findings": {"version":1', '"findings": {"version":9');
    expect(hasCurrentFacts(headerOf(table))).toBe(true);
    expect(hasCurrentFindings(headerOf(table))).toBe(false);
  });
});

it('has a header line for each field of a table that comes from no file', () => {
  const meta = {
    ...demo.meta,
    pdk: 'open',
    date: 'today',
    AVT: 1e-9,
    ABETA: 1e-8,
    FCO: 1e5,
    minWidth: 1e-7,
    extra: { license: 'free' },
  };
  const table = { ...demo, meta, grid: makeGrid([...demo.grid.axes], demo.grid.quantities) };
  expect(read(toMostabCsv(table)).meta).toEqual(meta);
  // The condition is who the table is, so it goes before the metadata.
  const cold = { ...demo, id: { device: demo.id.device, condition: { corner: 'ss', temp: -40 } } };
  expect(read(toMostabCsv(cold)).id).toEqual(cold.id);
  expect(csvOf(demo).next().value!.split('\n').slice(0, 7)).toEqual([
    '# device: nmos_demo',
    '# corner: tt',
    '# temp: 27',
    '# polarity: n',
    '# W: 5e-7',
    '# EF: 1',
    '# simulator: demo-ekv',
  ]);
});
