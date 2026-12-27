// The two changes behind the hints of a design: one types a loosely fixed value in place of another one, and the
// other states a feedback loop. Each is checked on the design that it gives.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../../demo';
import type { DeviceTable } from '../../types';
import { evaluateSheet, solveSheet } from '../eval';
import { loadLibrary, table } from '../library.fixtures';
import type { SheetResult } from '../types';
import { weakValues, type WeakValue } from '../weak';
import { wired } from './circuits.fixtures';
import { ratioMirror } from './file.fixtures';
import { withHeld } from './held';
import { feedbackOf, setFeedback, typeInPlace } from './inplace';
import type { Pair } from './pair';
import { readSheet } from './read';

const devices: Record<string, DeviceTable> = { n: table, p: signedMirrorDemo(table) };
const byName = Object.assign((name: string) => devices[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});
const run = (pair: Pair): SheetResult =>
  evaluateSheet(readSheet(pair.sheet, pair.design).lines!, table, byName, { operatingPoint: true });
const weakIn = (pair: Pair): WeakValue[] => {
  const { lines } = readSheet(pair.sheet, pair.design);
  return weakValues(lines!, solveSheet(lines!, table, byName, {}).solution!);
};

describe('the typed values that fix a design only weakly', () => {
  // The two currents have a ratio of 2.02, and the widths one of 2. Only the output conductances make up for that.
  const pair = ratioMirror(2.02e-5);
  const [weak, ...others] = weakIn(pair);

  it('are the ratio and both currents of a mirror, and the gate voltage stands for all that they move', () => {
    expect(others).toEqual([]);
    expect(weak).toMatchObject({ name: 'V(g)', of: { node: 'g' }, isOpen: true });
    expect(weak.moves.map(({ typed }) => typed).sort()).toEqual(['Iref.value', 'K', 'out.id']);
    // V_DS of the diode has to change its current by 1 %.
    const { gds, id } = run(pair).blocks!.find(({ name }) => name === 'ref')!.point!;
    for (const { by } of weak.moves) expect(Math.abs(by) / ((0.01 * id) / gds)).toBeCloseTo(1, 1);
  });

  it.each(['Iref.value', 'K', 'out.id'])(
    'can give way to the voltage that they fix, and the design stays the same: %s',
    (other) => {
      const change = typeInPlace(pair, weak, other);
      if (!('pair' in change)) throw new Error(change.refused);
      const { design, sheet } = change.pair;
      expect(design.values!['V(g)']).toBe(Number(weak.value.toPrecision(4)));
      expect(sheet.required).toHaveProperty(['V(g)'], null);
      if (other === 'out.id') expect(design.values).not.toHaveProperty([other]);
      else {
        const is = pair.design.values![other] as number;
        expect(design.values![other]).toEqual({
          value: 'find',
          range: { min: is / 2, max: is * 2 },
        });
      }
      const [before, after] = [run(pair), run(change.pair)];
      expect(after.designPoint!.verdict).toBe('compliant');
      for (const [i, { sizing }] of before.blocks!.entries()) {
        const now = after.blocks![i].sizing!;
        expect(now.id / sizing!.id).toBeCloseTo(1, 3);
        expect(now.W / sizing!.W).toBeCloseTo(1, 2);
      }
      expect(weakIn(change.pair)).toEqual([]);
    },
  );

  it('stay where the tool cannot find them: a length and a supply', () => {
    for (const other of ['ref.L', 'V(vdd)'])
      expect(typeInPlace(pair, weak, other)).toHaveProperty('refused');
  });

  it('can be the reason for a width instead of a voltage', () => {
    // V(g) is close to the threshold here, so the width changes much for a small change of the voltage.
    const low = ratioMirror(2.4e-5, 5e-7);
    const [width, ...more] = weakIn(low);
    expect(more).toEqual([]);
    expect(width).toMatchObject({ name: 'ref.W', of: { transistor: 'ref' }, isOpen: true });
    const change = typeInPlace(low, width, 'K');
    if (!('pair' in change)) throw new Error(change.refused);
    expect(run(change.pair).nodes!.levels.g.level).toBeCloseTo(run(low).nodes!.levels.g.level, 2);
  });

  it('are found beside a transistor whose width and current give the gm/ID that the sheet looks for', () => {
    const { sheet, design } = pair;
    const M1 = { ...wired('M1', 'n', 'x vb gnd gnd'), gm_id: 'g', region: 'none' };
    const RL = { name: 'RL', kind: 'R', between: ['vdd', 'x'] };
    const values = {
      ...{ 'V(vb)': 'find', g: { value: 'find', range: { min: 2, max: 30 } } },
      ...{ 'M1.W': 2e-6, 'M1.L': 5e-7, 'M1.id': 1e-5, 'RL.value': 5e4 },
    };
    const both = {
      sheet: {
        ...sheet,
        params: [...sheet.params!, { name: 'g', owner: 'choice', unit: '1/V' }],
        imposed: { ...sheet.imposed, vb: null },
        transistors: [...sheet.transistors!, M1],
        elements: [...sheet.elements!, RL],
      },
      design: { ...design, values: { ...design.values, ...values } },
    } as Pair;
    expect(run(both).values.g).toBeGreaterThan(10);
    expect(weakIn(both).map(({ name }) => name)).toEqual(['V(g)']);
  });

  it('are not told again of a width that gm/ID hardly sets, because its transistor has a warning', () => {
    const { source, design } = loadLibrary().find(
      ({ file }) => file === 'stages/cs-amp-current-source-load.json',
    )!;
    const steep: Pair = {
      sheet: source,
      design: { ...design, values: { ...design.values, gm_id: 28.6 } },
    };
    const warnings = run(steep).warnings.map(({ message }) => message);
    expect(warnings).toContainEqual(expect.stringContaining('more gm/ID makes W 51'));
    expect(weakIn(steep)).toEqual([]);
  });

  it('are in no sheet of the library', () => {
    for (const { file, source, design } of loadLibrary())
      if (!source.blocks) expect(weakIn({ sheet: source, design }), file).toEqual([]);
  });
});

describe('the feedback loop around a node', () => {
  const { source, design } = loadLibrary().find(
    ({ file }) => file === 'stages/cs-amp-current-source-load.json',
  )!;
  const closed: Pair = { sheet: source, design };

  it('drives a port whose voltage nobody typed', () => {
    expect(feedbackOf(closed, 'out')).toEqual({
      port: 'in',
      ports: ['in', 'vbp'],
      isRequired: true,
    });
  });

  it('goes with `nothing`, and the tool then finds the voltage of the port', () => {
    const change = setFeedback(closed, 'out');
    if (!('pair' in change)) throw new Error(change.refused);
    const open = change.pair;
    expect(open.sheet).not.toHaveProperty('feedback');
    expect(open.design.values!['V(in)']).toBe('find');
    expect(run(open).designPoint!.verdict).toBe('compliant');
    expect(feedbackOf(open, 'out')).toEqual({ ports: ['in', 'vbp'], isRequired: true });
    const again = setFeedback(open, 'out', 'in');
    expect(again).toMatchObject({ pair: closed });
  });

  it('drives a gate that the sheet does not list as a port, which then becomes one', () => {
    const { ports: _, feedback: __, imposed, ...sheet } = source;
    const open: Pair = { sheet: { ...sheet, imposed: { ...imposed, in: 'find' } }, design };
    expect(feedbackOf(open, 'out')).toEqual({ ports: ['vbp', 'in'], isRequired: true });
    const change = setFeedback(open, 'out', 'in');
    if (!('pair' in change)) throw new Error(change.refused);
    expect(change.pair.sheet).toMatchObject({ ports: ['in'], feedback: { out: 'in' } });
    expect(run(change.pair).designPoint!.verdict).toBe('compliant');
  });

  it('is one for the two outputs whose mean the sheet requires', () => {
    const fd = loadLibrary().find(({ file }) => file === 'multistage/fd-two-stage-ota.json')!;
    const open = setFeedback({ sheet: fd.source, design: fd.design }, 'outp');
    if (!('pair' in open)) throw new Error(open.refused);
    expect(open.pair.sheet).not.toHaveProperty('feedback');
    const again = setFeedback(open.pair, 'outn', 'vbp');
    expect(again).toMatchObject({ pair: { sheet: { feedback: { outp: 'vbp', outn: 'vbp' } } } });
  });

  it('needs a required voltage', () => {
    const { required: _, feedback: __, ...sheet } = source;
    const free: Pair = { sheet, design: withHeld(design, 'V(out)', {}) };
    expect(feedbackOf(free, 'out')).toMatchObject({ isRequired: false });
    expect(setFeedback(free, 'out', 'in')).toEqual({
      refused: 'A loop needs a required voltage. Type V(out) first.',
    });
  });
});
