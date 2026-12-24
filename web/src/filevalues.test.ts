// The numbers of a calculated sheet file as the Design tab shows them: a five-transistor OTA and a
// common-source stage on the demo table, complete or with something missing.

import {
  groupDevices,
  namesOnTable,
  runConditions,
  sheetFile,
  typedOutside,
  type ConditionKey,
} from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../src/demo';
import { amplifier } from '../../src/sheet/file/file.fixtures';
import { fileRows, noValueWords, type FileRows, type ShownValue } from './filerows';
import { fileValues, type FileValues } from './filevalues';
import { htmlPlain } from './labels';

type FileSheet = sheetFile.FileSheet;

const table = generateDemoDevice({
  vds: { min: 0, max: 1.5, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});
const [device] = groupDevices([table]);
const tt: ConditionKey = { corner: 'tt', temp: 27 };

const wired = (name: string, type: 'n' | 'p', nodes: string) => {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b };
};
const ota = (over: Partial<Record<keyof FileSheet, unknown>> = {}): FileSheet =>
  ({
    formatVersion: 3,
    title: 'five-transistor OTA',
    params: [
      { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
      { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
      { name: 'CL', owner: 'spec', value: 1e-12, unit: 'F' },
    ],
    ports: ['vdd', 'inp', 'inn', 'vb'],
    imposed: { vdd: 'VDD', inp: 1.1, inn: 1.1, vb: 'find' },
    transistors: [
      { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, gm_id: 15 },
      { ...wired('M2', 'n', 'out inn tail gnd'), L: 5e-7, W: 'M1.W' },
      { ...wired('M3', 'p', 'x x vdd vdd'), L: 1e-6, gm_id: 10 },
      { ...wired('M4', 'p', 'out x vdd vdd'), L: 1e-6, W: 'M3.W' },
      { ...wired('M5', 'n', 'tail vb gnd gnd'), L: 1e-6, gm_id: 12, id: 'I_tail' },
    ],
    equations: [
      { name: 'Rout', expr: 'M2.ro || M4.ro' },
      { name: 'gain', expr: 'M1.gm*Rout' },
      { name: 'mixed', expr: 'V(out) + M1.id' },
    ],
    headroom: { min: 0.05, kind: 'advisory' },
    checks: [
      { id: 'gain', kind: 'critical', lhs: 'gain', op: '>=', rhs: 20 },
      { id: 'swing', kind: 'critical', lhs: 'V(vdd) - V(x)', op: '<=', rhs: 0.7 },
    ],
    ...over,
  }) as FileSheet;

/** A file after the calculation: its rows, and what stands in them. */
function shown(file: FileSheet): { rows: FileRows; values: FileValues } {
  const { lines, findings } = sheetFile.readSheet(file);
  const count = sheetFile.countStatements(lines!);
  const counted = { file, lines: lines!, findings, count };
  const runs = runConditions(lines!, device, [tt], () => device);
  const result = runs[0].result!;
  const columns = namesOnTable(table);
  const rows = fileRows(
    counted,
    {},
    { columnsOf: () => columns, outside: typedOutside(lines!, result) },
  );
  const values = fileValues({
    ...{ counted, rows, result, runs, key: tt },
    errors: { value: () => undefined, check: () => ({}) },
    pointName: ({ rangeEnd }) => rangeEnd ?? 'design point',
  });
  return { rows, values };
}
const words = (value: ShownValue | undefined): string =>
  (value && 'html' in value ? htmlPlain(value.html) : noValueWords(value)).replaceAll(
    '\u00a0',
    ' ',
  );
/** A requirement in one line: its mark, its value and its margin, then its worst point. */
const requirement = ({ rows, values }: ReturnType<typeof shown>, of: string): string => {
  const given = values.resultFor(rows.requirements.find((r) => r.of === of)!);
  if (!given || !('atDesign' in given)) return words(given);
  const { atDesign, worst } = given;
  return [atDesign, ...(worst ? [worst] : [])]
    .map((p) => [p.status, p.valueHtml, p.marginHtml, p.partHtml].filter(Boolean).join(' '))
    .concat(worst ? [worst.whereHtml] : [])
    .join(' | ')
    .replaceAll('\u00a0', ' ');
};

describe('the numbers of a calculated sheet file', () => {
  const complete = shown(ota());
  const { valueFor } = complete.values;

  it('have the unit of what the row shows', () => {
    const names = ['Rout', 'gain', 'V(x)', 'M1.W', 'M1.id', 'M1.vgs', 'M1.vds', 'M1.gm_id', 'CL'];
    expect(names.map((name) => [name, words(valueFor(name))])).toMatchInlineSnapshot(`
      [
        [
          "Rout",
          "203.6 kΩ",
        ],
        [
          "gain",
          "30.54",
        ],
        [
          "V(x)",
          "1.179 V",
        ],
        [
          "M1.W",
          "1.587 µm",
        ],
        [
          "M1.id",
          "10 µA",
        ],
        [
          "M1.vgs",
          "613.7 mV",
        ],
        [
          "M1.vds",
          "692.6 mV",
        ],
        [
          "M1.gm_id",
          "15",
        ],
        [
          "CL",
          "1 pF",
        ],
      ]
    `);
  });

  it('give a requirement its value and its margin, and the point where it is worst', () => {
    expect(['gain', 'V(vdd) - V(x)', 'headroom'].map((of) => requirement(complete, of)))
      .toMatchInlineSnapshot(`
      [
        "pass 30.54 +53 %",
        "pass 621.1 mV +11 %",
        "pass 294 mV +244 mV M5",
      ]
    `);
  });

  it('name the point where a requirement is worst, also where it fails only there', () => {
    const at = (rhs: number) =>
      shown(amplifier({ checks: [{ id: 'gain', kind: 'critical', lhs: 'A0', op: '>=', rhs }] }));
    expect([15, 19.5].map((rhs) => requirement(at(rhs), 'A0'))).toMatchInlineSnapshot(`
      [
        "pass 20.4 +36 % | pass 19.88 +33 % | V_out=lo",
        "amber 20.4 +5 % | amber 19.88 +2 % | V_out=lo",
      ]
    `);
  });

  it('stand in a field that the tool finds', () => {
    const { rows, values } = complete;
    const field = rows.outside.find((r) => r.path[1] === 'vb')!.field;
    expect(values.foundFor(field)).toMatchInlineSnapshot(`
      {
        "mark": undefined,
        "text": "578.1 m",
        "title": "The tool finds this value. Type a number to set it.",
      }
    `);
    expect(values.foundFor(rows.outside[0].field)).toBeUndefined();
  });

  it('stay where the units do not fit, with a warning that corrects nothing', () => {
    const { rows } = complete;
    expect(rows.toCorrect).toEqual([]);
    expect([...rows.unitNotes]).toEqual([['equations.2', 'V plus A.']]);
    expect(words(valueFor('mixed'))).toMatchInlineSnapshot(`"1.179"`);
  });
});

describe('a sheet file with something missing', () => {
  const without = (index: number, key: string) =>
    ota().transistors!.map((t, i) => {
      if (i !== index) return t;
      return Object.fromEntries(Object.entries(t).filter(([k]) => k !== key));
    });
  const cells = ({ values }: ReturnType<typeof shown>, ...names: string[]) =>
    names.map((name) => `${name}: ${words(values.valueFor(name))}`);

  it('says in each place what the number waits for, and has the numbers that wait for nothing', () => {
    const now = shown(ota({ transistors: without(0, 'gm_id') }));
    expect(cells(now, 'gain', 'Rout', 'M1.W', 'M1.id', 'M2.vgs', 'M3.W', 'V(x)', 'V(vdd)'))
      .toMatchInlineSnapshot(`
      [
        "gain: waits for gm/ID of M1",
        "Rout: waits for gm/ID of M1",
        "M1.W: waits for gm/ID of M1",
        "M1.id: waits for gm/ID of M1",
        "M2.vgs: waits for gm/ID of M1",
        "M3.W: waits for gm/ID of M1",
        "V(x): 1.179 V",
        "V(vdd): 1.8 V",
      ]
    `);
    expect(requirement(now, 'gain')).toMatchInlineSnapshot(`"waits for gm/ID of M1"`);
    expect(requirement(now, 'headroom')).toMatchInlineSnapshot(`"waits for gm/ID of M1"`);
  });

  it('shows the value of a requirement without a limit', () => {
    const now = shown(ota({ checks: [{ id: 'g', kind: 'critical', lhs: 'gain', op: '>=' }] }));
    expect(requirement(now, 'gain')).toMatchInlineSnapshot(`"30.54"`);
  });

  it('gives the reason where nothing is left to set', () => {
    const now = shown(ota({ imposed: { vdd: 'VDD', inp: 0.2, inn: 0.2, vb: 'find' } }));
    expect(now.rows.left).toEqual([]);
    expect(cells(now, 'gain', 'M1.W', 'V(tail)')).toMatchInlineSnapshot(`
      [
        "gain: waits for V(tail)",
        "M1.W: waits for V(tail)",
        "V(tail): not calculated, because the tool found no solution for V(tail)",
      ]
    `);
  });

  it('names what nothing defines, and says which currents have no way out of a node', () => {
    const undefinedSupply = shown(ota({ imposed: { ...ota().imposed, vdd: 'nope' } }));
    expect(cells(undefinedSupply, 'V(vdd)', 'V(x)', 'M3.vds')).toMatchInlineSnapshot(`
      [
        "V(vdd): waits for nope",
        "V(x): waits for nope",
        "M3.vds: waits for nope",
      ]
    `);
    const extra = ['M6', 'M7'].map((name) => ({
      ...wired(name, 'n', 'z vb gnd gnd'),
      ...{ L: 1e-6, W: 1e-6 },
    }));
    const oneWay = shown(ota({ transistors: [...ota().transistors!, ...extra] }));
    expect(cells(oneWay, 'V(z)', 'M6.vds', 'gain')).toMatchInlineSnapshot(`
      [
        "V(z): not calculated, because the current of M6 and M7 leaves node z, but nothing brings it there",
        "M6.vds: not calculated, because the current of M6 and M7 leaves node z, but nothing brings it there",
        "gain: 30.54",
      ]
    `);
  });

  it('names a value outside its table at its field, with the value that was meant', () => {
    const file = ota();
    const now = shown({
      ...file,
      params: [...file.params!, { name: 'L_p', owner: 'choice', value: 0.5, unit: 'm' }],
      transistors: file.transistors!.map((t) =>
        'L' in t && t.L === 1e-6 && t.type === 'p' ? { ...t, L: 'L_p' } : t,
      ),
    });
    const [item] = now.rows.toCorrect;
    const message = now.rows.messages.get(item.to)!;
    const words = [message.html, ...message.fixes.map((f) => f.html)];
    expect(words.map((html) => htmlPlain(html).replaceAll('\u00a0', ' '))).toEqual([
      'L is 0.5 m. The table has 180 nm to 2 µm.',
      'use 0.5 µm',
    ]);
  });
});
