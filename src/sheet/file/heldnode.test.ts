import { describe, expect, it } from 'vitest';
import { lineText, runSheet, verdictReason } from '..';
import { SLOW, TYPICAL, deviceOf, devices } from '../../corners/conditions.fixtures';
import { runConditions } from '../../corners';
import { generateDemoDevice } from '../../demo';
import type { DeviceTable } from '../../types';
import { libraryEntries, withSheets, table } from '../library.fixtures';
import type { SheetResult } from '../types';
import { wired } from './circuits.fixtures';
import { linesOfFile } from './file.fixtures';
import type { FileElement, FileParam, FileSheet } from './form';

/** A typed voltage or factor. */
const typed = (name: string, value: number | string, more: Partial<FileParam> = {}): FileParam =>
  ({ name, owner: 'spec', unit: 'V', value, ...more }) as FileParam;

/** A current into the node `src`, from the node `from`. */
const lift = (from: string, value: number): FileElement => ({
  name: 'I1',
  kind: 'I',
  between: [from, 'src'],
  value,
});

/** A Widlar current source. Its output is held at `out`, and the node `src` above its resistor is to find. */
const widlar = (
  out: number | string,
  params: FileParam[] = [],
  more: FileElement[] = [],
): FileSheet => ({
  formatVersion: 3,
  title: 'Widlar',
  params,
  imposed: { vdd: 1.8, out },
  transistors: [
    { ...wired('M0', 'n', 'g g gnd gnd'), L: 5e-7, gm_id: 8 },
    { ...wired('M1', 'n', 'out g src gnd'), L: 5e-7, W: 'M0.W' },
  ],
  elements: [
    { name: 'I0', kind: 'I', between: ['vdd', 'g'], value: 2e-5 },
    { name: 'R1', kind: 'R', between: ['src', 'gnd'], value: 1e4 },
    ...more,
  ],
});
const run = (file: FileSheet, on: DeviceTable = table): SheetResult =>
  runSheet(linesOfFile(file), on);
const reason = (res: SheetResult): string[] => verdictReason(res.verdict!, res.items).map(lineText);
/** The two ends that a result gives for the node to find. */
const ends = ({ ranges }: Pick<SheetResult, 'ranges'>) => ranges?.[0].range;

describe('a node that is held at an expression', () => {
  const number = run(widlar(0.9));

  it.each<[string, string, FileParam[]]>([
    ['a number', '2*0.45', []],
    ['a product', 'a*b', [typed('a', 0.45), typed('b', 2, { unit: '1' })]],
    ['the larger of two values', 'max(a, b)', [typed('a', 0.9), typed('b', 0.2)]],
    ['a value that is an expression', 'V_out', [typed('V_out', '2*0.45')]],
    ['a sum with such a value', 'V_ref + dV', [typed('V_ref', 0.2), typed('dV', '2*0.35')]],
  ])('limits the nodes beside it as the number does, for %s', (_, out, params) => {
    const res = run(widlar(out, params));
    expect(res.verdict?.verdict).toBe('compliant');
    expect(ends(res)![0]).toBe(0);
    expect(ends(res)![1]).toBeCloseTo(0.9, 12);
    expect(res.values['V(src)']).toBeCloseTo(number.values['V(src)'], 9);
  });

  it('has the value of each end of an operating range there', () => {
    const operatingRange = { min: 0.4, max: 0.7 };
    const res = run(
      widlar('V_out', [
        typed('V_ref', 0.5, { operatingRange }),
        typed('dV', '2*0.2'),
        typed('V_out', 'V_ref + dV'),
      ]),
    );
    const tops = res.rangeEnds!.map((end) => ends(end)![1]);
    expect(tops[0]).toBeCloseTo(0.8, 12);
    expect(tops[1]).toBeCloseTo(1.1, 12);
  });

  it('has the value of each condition there, where a table gives it', () => {
    const file = widlar('V_out', [typed('V_out', 'M0.vgs + 0.3')]);
    const runs = runConditions(linesOfFile(file), devices.n, [TYPICAL, SLOW], deviceOf, TYPICAL);
    const [typical, slow] = runs.map(({ result }) => result!);
    for (const res of [typical, slow]) expect(ends(res)![1]).toBe(res.values.V_out);
    expect(slow.values.V_out).toBeGreaterThan(typical.values.V_out + 0.01);
  });

  it('can be anywhere that the table reaches where its value is found and no supply is named', () => {
    const { vdd: _, ...imposed } = widlar('V_out').imposed!;
    const file = {
      ...widlar('V_out', [typed('V_out', 'M1.vgs + 0.1')]),
      ports: ['vdd'],
      imposed,
    };
    const { values, verdict, ranges } = run(file);
    expect(verdict?.verdict).toBe('compliant');
    expect(values['V(out)']).toBeCloseTo(values.M1__vgs + 0.1, 9);
    expect(ranges).toMatchObject([{ param: 'V(src)', range: [0, 1.5] }]);
  });

  it('proves nothing by less than the error of the table that gives its value', () => {
    const coarse = generateDemoDevice({
      lengths: [2.5e-7, 5e-7, 1e-6],
      vgs: { min: 0, max: 1.2, step: 0.15 },
      vds: { min: 0, max: 1.2, step: 0.1 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    });
    const byTable = [typed('V_out', 'M0.vgs - 0.4')];
    const { V_out } = run(widlar('V_out', byTable), coarse).values;
    // The current into `src` alone lifts the node above `out`, by 0.1 mV and by 10 mV.
    const above = (by: number, params: FileParam[], from = 'out', region?: 'none') => {
      const file = widlar('V_out', params, [lift(from, (V_out + by) / 1e4)]);
      const [M0, M1] = file.transistors!;
      return run({ ...file, transistors: [M0, { ...M1, ...(region ? { region } : {}) }] }, coarse);
    };
    const verdictAt = (by: number, params: FileParam[]) => above(by, params).verdict?.verdict;
    expect(verdictAt(1e-4, [typed('V_out', V_out)])).toBe('no-operating-point');
    // With the error of the table, `out` can be above the node, and M1 then has a V_DS of less than 1 mV.
    expect(above(1e-4, byTable, 'out', 'none').verdict?.verdict).toBe('borderline');
    expect(verdictAt(1e-4, byTable)).toBe('non-compliant');
    // M1 could carry the current only turned round, at a V_GS above the end of its table, so outside its region.
    expect(verdictAt(1e-2, byTable)).toBe('non-compliant');
    // M1 can take a current from another node to `out`, against its line, and then the node is above `out`.
    const fromSupply = above(1e-2, byTable, 'vdd');
    expect(fromSupply.verdict?.verdict).toBe('undetermined');
    expect(reason(fromSupply)).toEqual(
      expect.arrayContaining([
        'The current of transistor M1 may also flow from src to out, and that was not tried.',
        'To try both ways, mark M1 as conducting both ways.',
      ]),
    );
  });
});

describe('a port that a feedback loop outside the sheet drives', () => {
  const entry = 'otas/five-transistor-ota';
  const ota = withSheets(libraryEntries().find(({ path }) => path === entry)!.doc);
  const alone = run(ota);
  const resistor = (from: string, to: string): FileElement => ({
    name: 'Rx',
    kind: 'R',
    between: [from, to],
    value: 1e6,
  });

  /** Whether a result is the design without the resistor. A search ends at a slightly other value. */
  const expectSame = (res: SheetResult): void => {
    expect(res.verdict?.verdict).toBe(alone.verdict?.verdict);
    expect(res.warnings.map((w) => w.message)).toEqual(alone.warnings.map((w) => w.message));
    for (const [name, value] of Object.entries(alone.values))
      expect(Math.abs(res.values[name] - value), name).toBeLessThanOrEqual(1e-9 * Math.abs(value));
  };

  it.each(['gnd', 'vinp', 'vdd'])('supplies the current of a resistor to %s', (to) => {
    expect(ota.feedback).toEqual({ out: 'vinn' });
    expectSame(run({ ...ota, elements: [...ota.elements!, resistor('vinn', to)] }));
  });

  it('has its voltage where only a resistor joins it to the gate', () => {
    const transistors = ota.transistors!.map((t) => (t.name === 'in' ? { ...t, g: 'gate' } : t));
    const elements = [...ota.elements!, resistor('vinn', 'gate')];
    expectSame(run({ ...ota, transistors, elements }));
  });
});
