// The words about a conversion: the line that stands above the tabs, and the list behind `What changed`.

import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { changedStage } from '../../src/sheet/file/earlier.fixtures';
import { standardProblems } from '../../src/sheet/describe';
import { conversionGroups, conversionLine } from './conversion';
import { countedOf, fileRows } from './filerows';
import { htmlPlain } from './labels';
import type { SheetReport } from './opensheet';

const NOTHING: SheetReport = { removed: [], toSet: [], renamed: [] };
const line = (over: Partial<SheetReport>) => conversionLine({ ...NOTHING, ...over });

/** Each group as its sentence with its rows in plain text, and what each name leads to. */
function groupsOf(source: unknown, more: Partial<SheetReport> = {}) {
  const opened = sheetFile.openSheet(source);
  const report: SheetReport = { ...opened.report!, ...more };
  const counted = countedOf(opened.pair!)!;
  return conversionGroups(counted.file, fileRows(counted), report).map(
    ({ sentence, rows: of }) => ({
      sentence,
      rows: of.map(({ nameHtml, was, values, to }) =>
        [htmlPlain(nameHtml), was, ...(values ?? []), to ?? '-']
          .filter((x) => x)
          .join(' | ')
          .replaceAll('\u00a0', ' '),
      ),
    }),
  );
}

describe('the line about a conversion', () => {
  it('is not there where everything is in the new file', () => {
    expect(line({})).toBeUndefined();
    expect(
      line({
        removed: [{ what: 'M1.vds', is: 0.5, why: 'nodes' }],
        toSet: [
          { what: 'M1.note', why: 'damaged' },
          { what: 'V(out)', why: 'not set' },
        ],
      }),
    ).toBeUndefined();
  });

  it('counts the statements that are missing and the values that differ', () => {
    const noForm = { what: 'M1.vsb', is: 'V(tail) + 0.1', why: 'no form' } as const;
    const vds = { what: 'M5.vds', earlier: 0.4, converted: 0.362 };
    expect(line({ toSet: [noForm] })).toBe('1 statement of the earlier sheet is missing here.');
    expect(line({ moved: [vds, vds, vds] })).toBe('3 values differ from the earlier sheet.');
    expect(line({ toSet: [noForm, noForm], moved: [vds] })).toBe(
      '2 statements of the earlier sheet are missing here, and 1 value differs.',
    );
  });

  it('names each end of the operating range that is not checked any more', () => {
    const end = (what: string) => ({ what, why: 'not checked' }) as const;
    expect(line({ toSet: [end('cm_lo')] })).toBe(
      'The sheet is no longer checked at cm_lo, because that end moved several values together.',
    );
    expect(line({ toSet: [end('cm_lo'), end('cm_hi')] })).toBe(
      'The sheet is no longer checked at cm_lo and cm_hi, because each of these ends moved several values together.',
    );
  });
});

describe('the list of what a conversion changed', () => {
  it('has the groups in the order in which they matter, each name with its field', () => {
    const groups = groupsOf(changedStage(), {
      moved: [{ what: 'M1.vds', earlier: 0.5, converted: 0.9 }],
    });
    expect(groups).toEqual([
      {
        sentence:
          'The sheet is no longer checked at cm_lo, because that end moved several values together.',
        rows: [],
      },
      { sentence: 'The tool could not read the note of V_out.', rows: [] },
      {
        sentence: 'The circuit gives another value than the earlier sheet.',
        rows: ['VDS of M1 | 500 mV | 900 mV | transistors.0'],
      },
      { sentence: 'Node net-1 is now net_1.', rows: [] },
      {
        sentence: 'The circuit now gives 2 values that the earlier sheet stated.',
        rows: ['VSB of M1 | 0 V | transistors.0', 'ID of M1 | I1 | transistors.0'],
      },
    ]);
    for (const { sentence } of groups)
      for (const one of sentence.split(/(?<=\.) /)) expect(standardProblems(one)).toEqual([]);
  });

  it('has a statement without a place with what it said, and entries that no result needs', () => {
    const groups = groupsOf(changedStage(), {
      toSet: [
        { what: 'M1.vsb', is: 'V(in) + 0.1', why: 'no form' },
        { what: 'M1.vgs', is: 0.6, why: 'no form' },
        { what: 'V(net_1)', why: 'not set' },
      ],
      removed: [{ what: 'bias.x', is: 2, why: 'unread' }],
      renamed: [],
    });
    expect(groups).toEqual([
      {
        sentence: 'These statements have no place in the new format.',
        rows: ['VSB of M1 | = V(in) + 0.1 | transistors.0', 'VGS of M1 | = 600 mV | transistors.0'],
      },
      {
        sentence: '1 entry is left out, because no result needs it.',
        rows: ['x of bias | 2 | blocks.0'],
      },
    ]);
  });

  it('is empty for a sheet that needed no change', () => {
    const plain = { formatVersion: 2, title: 'plain', params: [], equations: [], checks: [] };
    expect(groupsOf(plain)).toEqual([]);
  });
});
