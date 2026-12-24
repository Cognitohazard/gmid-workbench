// Writing a sheet file: the same file gives the same text, and nothing of it is lost.

import { describe, expect, it } from 'vitest';
import { EXAMPLES, example } from './file.fixtures';
import type { FileSheet } from './form';
import { readText } from './read';
import { writeSheet } from './write';

const written = (sheet: Record<string, unknown>): string =>
  writeSheet({ formatVersion: 3, title: 't', ...sheet } as FileSheet);

describe('writeSheet', () => {
  it.each(Object.entries(EXAMPLES))('writes %s back as it was read', (_name, text) => {
    const { file } = readText(text);
    expect(file && writeSheet(file)).toBe(text);
  });

  it('writes the keys in one order, whatever order they come in', () => {
    const turned = (x: unknown): unknown =>
      Array.isArray(x)
        ? x.map(turned)
        : typeof x === 'object' && x !== null
          ? Object.fromEntries(
              Object.entries(x)
                .reverse()
                .map(([k, v]) => [k, turned(v)]),
            )
          : x;
    const sheet = example('five-transistor-ota');
    // The names that the designer chooses keep the order of the designer.
    const { imposed, required, feedback, blocks, ...rest } = sheet;
    const other = { ...(turned(rest) as FileSheet), blocks, feedback, required, imposed };
    expect(writeSheet(other)).toBe(EXAMPLES['five-transistor-ota']);
  });

  it('writes the sheets of the blocks in the order of their names', () => {
    const names = (sheets: unknown[]) =>
      [...written({ sheets }).matchAll(/"name": "(\w)"/g)].map((m) => m[1]);
    expect(names([{ name: 'c' }, { name: 'a' }, { name: 'b' }])).toEqual(['a', 'b', 'c']);
    expect(names([{ name: 'c' }, 5, { name: 'a' }])).toEqual(['c', 'a']);
  });

  it('writes the marks and what was found for them back as they were read', () => {
    const text = `{
  "formatVersion": 3,
  "title": "t",
  "params": [{ "name": "L1", "owner": "choice", "value": "find", "unit": "m" }],
  "ports": ["vinn"],
  "imposed": { "vinn": "find" },
  "found": { "for": "a1", "values": { "L1": 6.15e-7, "V(vinn)": 1.096 } }
}
`;
    const { file, findings } = readText(text);
    expect(findings).toEqual([]);
    expect(writeSheet(file!)).toBe(text);
  });

  it('keeps what it does not know, after what it knows', () => {
    const text = written({
      odd: [1, { a: null }],
      transistors: [{ colour: 'red', type: 'n', name: 'M1' }, 'M2'],
      params: 5,
      metadata: { z: 1, a: [] },
    });
    expect(text).toBe(`{
  "formatVersion": 3,
  "title": "t",
  "params": 5,
  "transistors": [{ "name": "M1", "type": "n", "colour": "red" }, "M2"],
  "metadata": { "z": 1, "a": [] },
  "odd": [1, { "a": null }]
}
`);
  });

  it('keeps a key with the name of a property that every object has', () => {
    const file = JSON.parse('{ "imposed": { "__proto__": 1, "constructor": 2 } }') as object;
    expect(written({ ...file })).toContain('"imposed": { "__proto__": 1, "constructor": 2 }');
  });

  it.each([
    [2e-5, '2e-5'],
    [5e-13, '5e-13'],
    [1.25e-7, '1.25e-7'],
    [8e6, '8e6'],
    [1000, '1000'],
    [0.05, '0.05'],
    [-0.0004, '-4e-4'],
    [0, '0'],
    [0.1 + 0.2, '0.30000000000000004'],
  ])('writes the number %d as %s', (x, text) => {
    expect(written({ description: x })).toContain(`"description": ${text}\n`);
    expect(JSON.parse(text)).toBe(x);
  });
});
