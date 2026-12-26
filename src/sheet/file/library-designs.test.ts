// The library as files: a sheet that has no number of a designer, and beside it a design with the numbers of
// an example.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { designOf, fileOf, LIBRARY, withSheets } from '../library.fixtures';
import { readSheet } from './read';
import { split } from './split';
import { writeDesign, writeSheet } from './write';

const textOf = (path: string): string =>
  readFileSync(new URL(`../../../sheets/${path}`, import.meta.url), 'utf8');

describe('each library sheet and its example', () => {
  it.each([...LIBRARY.keys()])('%s', (path) => {
    const file = fileOf(`${path}.json`);
    const design = designOf(path);
    // The sheet has no number of a designer, and both files are as the tool writes them.
    const { sheet, design: moved } = split(file, path);
    expect(sheet).toEqual(file);
    expect(moved).toEqual({ formatVersion: 3, title: file.title, sheet: path });
    expect(textOf(`${path}.json`)).toBe(writeSheet(file));
    expect(textOf(`${path}.example.json`)).toBe(writeDesign(design, file));
    // The example names its sheet, gives each number that the sheet needs, and gives nothing else.
    expect(design.sheet).toBe(path);
    const { lines, findings } = readSheet(withSheets(file), design);
    expect(findings).toEqual([]);
    expect(countStatements(lines!)).toMatchObject({ tooMany: [], left: [], noRange: [] });
  });
});
