import { describe, expect, it } from 'vitest';
import { contentText, tableContentHash, textHash } from './content';
import { valuesOf } from './corners';
import { generateDemoDevice } from './demo';
import { bytesOfBlock, numbersOf, sourceOf } from './grid';
import { importMostab } from './import';
import { plottableQuantities } from './series';
import { tableFallbacks } from './derive';
import { headerOf } from './lookup';
import type { AnyTable, DeviceTable } from './types';

describe('textHash', () => {
  // The published test vectors of the 64-bit FNV-1a hash.
  it.each([
    ['', 'cbf29ce484222325'],
    ['a', 'af63dc4c8601ec8c'],
    ['foobar', '85944171f73967e8'],
  ])('gives the FNV-1a hash of "%s"', (text, hash) => {
    expect(textHash(text)).toBe(hash);
  });
});

describe('contentText', () => {
  it('is the same for every order of the keys, and not for every order of a list', () => {
    expect(contentText({ b: [1, 'x'], a: undefined, c: null })).toBe('{"b":[1,"x"],"c":null}');
    expect(contentText({ c: null, b: [1, 'x'] })).toBe('{"b":[1,"x"],"c":null}');
    expect(contentText(['x', 1])).not.toBe(contentText([1, 'x']));
  });
});

describe('the hashes of a table', () => {
  // A saved design finds its table by them, so a table gives the same ones in every build, whichever form its
  // columns are stored in (grid/column.ts).
  const rows = [
    '0,1.23456e-12,2.5e-11,4.1e-72',
    '0.2,1.51234e-9,3.31e-8,2.2e-31',
    '0.4,4.80021e-7,9.6e-6,1.9e-25',
    '0.6,8.7e-05,0.000612345,3.1e-24',
    '0.8,0.000141,0.00066,4.7e-24',
    '1,0.000222222,0.00069,5.8e-24',
    '1.2,0.000311111,0.00071,6.6e-24',
  ];
  const csv =
    '# device: nch\n# corner: ss\n# temp: 27\n# W: 1e-06\nL,VGS,ID,GM,STH\n' +
    rows.map((r) => `1.8e-07,${r}\n`).join('');
  const tableOf = (text: string): DeviceTable => {
    const r = importMostab(text);
    if (!r.ok) throw new Error('the table does not import');
    return r.dataset.tables[0];
  };

  it.each([
    ['six digits', csv, true, '22f9289350b9e558', '11qvgfl'],
    ['eight digits', csv.replace('8.7e-05', '8.7000001e-05'), false, '76f1e9e27e249c30', '1cptknl'],
  ])('of a file with %s stay as they are', (_, text, isDrawn, hash, former) => {
    const table = tableOf(text);
    const { block, facts } = sourceOf(table.grid)!;
    // The first number of a part says whether its values are stored in full (grid/block.ts).
    const [form] = new Uint32Array(bytesOfBlock(block).buffer, 0, 1);
    expect(form !== 3).toBe(isDrawn);
    expect(tableContentHash(table)).toBe(hash);
    expect(facts.formerHash).toBe(former);
  });

  it('differ where a column is negated, two values are doubled, or two are swapped', () => {
    const table = tableOf(csv);
    const changed = (change: (id: Float64Array) => void): DeviceTable => {
      const id = numbersOf(table.grid.quantities.get('id')!).slice();
      change(id);
      return {
        ...table,
        grid: { ...table.grid, quantities: new Map([...table.grid.quantities, ['id', id]]) },
      };
    };
    const hashes = [
      changed(() => {}),
      changed((id) => id.forEach((v, i) => (id[i] = -v))),
      changed((id) => [2, 3].forEach((i) => (id[i] *= 2))),
      changed((id) => ([id[2], id[3]] = [id[3], id[2]])),
    ].map(tableContentHash);
    expect(hashes[0]).toBe(tableContentHash(table));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('change with the corner, and read no value for it', () => {
    const table = tableOf(csv);
    const header = headerOf(table);
    const at = (t: AnyTable): string =>
      tableContentHash({
        ...t,
        id: { device: 'nch', condition: { corner: 'ff', temp: 27 } },
      } as AnyTable);
    expect(at(header)).toBe(at(table));
    expect(at(header)).not.toBe(tableContentHash(header));
  });
});

describe('headerOf', () => {
  const table = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
  const header = headerOf(table);

  it('says what the table says, without a value', () => {
    expect(header).toMatchObject({ id: table.id, meta: table.meta });
    expect(header.grid.axes).toEqual(table.grid.axes);
    expect(header.grid.quantities).toEqual(new Set(table.grid.quantities.keys()));
    expect(tableContentHash(header)).toBe(tableContentHash(table));
    expect(tableFallbacks(header)).toEqual(tableFallbacks(table));
    expect(plottableQuantities(header.grid)).toEqual(plottableQuantities(table.grid));
    expect(headerOf(header)).toBe(header);
  });

  it('gives an evaluation no table, and names the table', () => {
    expect(valuesOf(table)).toBe(table);
    expect(() => valuesOf(header)).toThrow(/^The values of nmos_demo at .+ are not read\.$/);
  });
});
