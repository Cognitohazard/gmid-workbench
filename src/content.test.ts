import { describe, expect, it } from 'vitest';
import { contentText, headerOf, tableContentHash, textHash } from './content';
import { valuesOf } from './corners';
import { generateDemoDevice } from './demo';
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
