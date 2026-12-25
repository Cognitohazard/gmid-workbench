import { describe, expect, it } from 'vitest';
import { contentText, headerOf, tableContentHash, textHash } from './content';
import { valuesOf } from './corners';
import { generateDemoDevice } from './demo';
import { importMostab } from './import';
import { plottableQuantities } from './series';
import { tableFallbacks } from './derive';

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

describe('tableContentHash', () => {
  // A saved design finds its table by this hash, so a table gives the same one in every build,
  // whether its columns are stored in 32 bits or in 64.
  const csv =
    '# device: nch\n# corner: ss\n# temp: 27\n# W: 1e-06\nL,VGS,ID,GM,STH\n' +
    '1.8e-07,0,1.23456e-12,2.5e-11,4.1e-72\n1.8e-07,0.6,8.7e-05,0.000612345,3.1e-24\n' +
    '1.8e-07,1.2,0.000311111,0.00071,6.6e-24\n';
  it.each([
    ['six digits', csv, true, '1t1ke67'],
    ['eight digits', csv.replace('8.7e-05', '8.7000001e-05'), false, 'ldmejj'],
  ])('of a file with %s stays as it is', (_, text, inHalf, hash) => {
    const r = importMostab(text);
    if (!r.ok) throw new Error('the table does not import');
    const [table] = r.dataset.tables;
    expect('six' in table.grid.quantities.get('id')!).toBe(inHalf);
    expect('six' in table.grid.quantities.get('sth')!).toBe(false);
    expect(tableContentHash(table)).toBe(hash);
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
