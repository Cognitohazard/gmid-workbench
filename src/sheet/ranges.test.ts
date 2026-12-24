// A solved param that states no range: a node's voltage takes the range its wiring gives it, a
// device's length the lengths its table holds; anything else — the design's scale — still needs
// its author's.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { runSheet, validateSheet } from './index';
import { follower } from './followers.fixtures';
import { ldo } from './ldo.fixtures';
import { loadLibrary, notACircuit, REFS, sheet, table } from './library.fixtures';
import type { SheetDoc, SheetResult, SheetVar } from './types';

/** `doc` with the named param's min and max removed. */
const unranged = (doc: SheetDoc, name: string): SheetDoc => ({
  ...doc,
  params: doc.params.map((p): SheetVar => {
    if (p.name !== name) return p;
    const { min: _min, max: _max, ...rest } = p;
    return rest;
  }),
});

/** Every device's width in a result, by block path. */
const widths = (r: { sizing?: { W: number }; blocks?: readonly unknown[] }, at = ''): string[] => [
  ...(r.sizing ? [`${at || '(top)'} ${r.sizing.W.toPrecision(6)}`] : []),
  ...((r.blocks ?? []) as { name: string; sizing?: { W: number }; blocks?: unknown[] }[]).flatMap(
    (b) => widths(b, at ? `${at}.${b.name}` : b.name),
  ),
];

const errors = (r: SheetResult): string[] =>
  r.warnings.filter((w) => w.severity === 'error').map((w) => w.message);

describe('a node voltage that states no range', () => {
  const fiveT = sheet('otas/five-transistor-ota.json');

  it('is searched in the range its wiring gives it, and lands where the stated range does', () => {
    const stated = runSheet(fiveT, table, undefined, REFS);
    const open = runSheet(unranged(fiveT, 'V_tail'), table, undefined, REFS);
    expect(validateSheet(unranged(fiveT, 'V_tail')).filter((w) => w.severity === 'error')).toEqual(
      [],
    );
    expect(errors(open)).toEqual([]);
    expect(open.solve).toEqual({ kind: 'settled' });
    expect(Math.abs(open.values.V_tail - stated.values.V_tail)).toBeLessThan(1e-5);
    const range = open.ranges?.find((r) => r.param === 'V_tail');
    expect(range?.from).toBe('wiring');
    expect(range?.author).toBeUndefined();
    expect(range?.range[0]).toBe(0);
    expect(widths(open)).toEqual(widths(stated));
    // In a corner check, the node is re-solved in the range its wiring gives it there.
    expect(stated.rangeEnds?.length).toBeGreaterThan(0);
    expect(open.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(
      stated.rangeEnds?.map((e) => e.verdict?.verdict),
    );
  });

  it('lands where the stated range does on each circuit whose searched nodes the wiring ranges', () => {
    // The design point only. The searches of a range end are at fixed sizes.
    const p = signedMirrorDemo(table);
    const run = (doc: SheetDoc): SheetResult =>
      runSheet(
        { ...doc, operatingAxes: [] },
        doc.polarity === 'p' ? p : table,
        (n) => ({ n: table, p })[n],
        REFS,
      );
    const read = [...loadLibrary(), { file: 'ldo', doc: ldo }].flatMap(({ file, doc }) => {
      const stated = run(doc);
      const nodes = (stated.ranges ?? []).filter((r) => r.from === 'wiring' && r.author);
      if (!nodes.length) return [];
      const open = run(nodes.reduce((d, r) => unranged(d, r.param), doc));
      expect(open.solve, file).toEqual(stated.solve);
      expect(open.verdict?.verdict, file).toBe(stated.verdict?.verdict);
      for (const { param, range } of nodes) {
        const at = `${file} ${param}`;
        expect(Math.abs(open.values[param] - stated.values[param]), at).toBeLessThan(2e-5);
        expect(
          open.ranges!.find((r) => r.param === param),
          at,
        ).toMatchObject({ range, from: 'wiring' });
      }
      return [file];
    });
    expect(read).toEqual([
      'multistage/fd-telescopic-ota.json',
      'otas/differential-pair-tail.json',
      'otas/five-transistor-ota.json',
      'otas/folded-cascode-ota.json',
      'otas/gain-boosted-cascode-ota.json',
      'otas/telescopic-cascode-ota.json',
      'stages/cascode-cs-amp.json',
      'ldo',
    ]);
  });

  it('lands where each transistor is in its region, then below that, and then above', () => {
    // The current sink is in saturation from 0.28 V, and the follower to about 0.7 V.
    const landing = (...roots: number[]): number => {
      const doc = follower(0.6);
      const designConstraint = { lhs: roots.map((x) => `(V_s - ${x})`).join('*'), rhs: '0' };
      const params = doc.params.map((p) => (p.name === 'V_s' ? { ...p, designConstraint } : p));
      const r = runSheet({ ...doc, params }, table);
      expect(r.solve).toEqual({ kind: 'settled' });
      return r.values.V_s;
    };
    expect(landing(0.05, 0.5, 0.85)).toBeCloseTo(0.5, 4);
    expect(landing(0.05, 0.85)).toBeCloseTo(0.05, 4);
    expect(landing(0.05, 0.85, 0.88)).toBeCloseTo(0.05, 4);
    expect(landing(0.85)).toBeCloseTo(0.85, 4);
  });

  it('takes a range from the nodes beyond a node that is searched too', () => {
    // Between the supply and the tail node, each of the two searched nodes is the only neighbour of the
    // other through a channel.
    const open = ['V_net1', 'V_net3'].reduce(unranged, ldo);
    const r = runSheet(open, table, (n) => (n === 'p' ? signedMirrorDemo(table) : table));
    const at = (name: string) => r.ranges!.find((x) => x.param === name);
    expect(at('V_net1')).toMatchObject({ range: [0, 1.8], from: 'wiring' });
    expect(at('V_net3')).toMatchObject({ range: [0, 1.8], from: 'wiring' });
  });

  it('inside a child sheet, takes its range from the wiring of the whole tree', () => {
    const wrap = (child: SheetDoc): SheetDoc => ({
      formatVersion: 2,
      title: 'wrapper',
      params: [],
      blocks: [{ name: 'amp', doc: child, ports: { vinp: 'vinp', vinn: 'vinn' } }],
      ports: ['vinp', 'vinn'],
      equations: [],
      checks: [],
    });
    const stated = runSheet(wrap(fiveT), table, undefined, REFS);
    const open = runSheet(wrap(unranged(fiveT, 'V_tail')), table, undefined, REFS);
    expect(errors(stated)).toEqual([]);
    expect(errors(open)).toEqual([]);
    expect(open.blocks?.[0].solve).toEqual({ kind: 'settled' });
    expect(widths(open)).toEqual(widths(stated));
  });
});

describe('a length that states no range', () => {
  const devBias = generateDemoDevice({
    vds: { min: 0, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.05 },
  });
  /** A diode held at a width, its length solved for the drop it makes at a set current. */
  const bias = (vSet: number): SheetDoc =>
    notACircuit({
      title: 'diode at a set drop, at a set width',
      polarity: 'n',
      params: [
        { name: 'I_cbias', value: 1.6e-6, class: 'independent' },
        { name: 'V_set', value: vSet, class: 'independent' },
        { name: 'W_diode', value: 0.5e-6 },
        { name: 'L_d', value: 1e-6, unit: 'm', designConstraint: { lhs: 'd__W', rhs: 'W_diode' } },
      ],
      blocks: [
        {
          name: 'd',
          doc: {
            title: 'diode',
            polarity: 'n',
            params: [
              { name: 'L', value: 1e-6 },
              { name: 'I', value: 1e-6 },
              { name: 'V', value: 0.5 },
            ],
            givens: { L: 'L', id: 'I', vgs: 'V', diode: true },
            equations: [],
            checks: [],
            provides: ['W'],
          },
          params: { L: 'L_d', I: 'I_cbias', V: 'V_set' },
        },
      ],
      equations: [],
      checks: [],
    });

  it("is searched over the lengths its table holds, from the process's shortest", () => {
    const r = runSheet(bias(0.55), devBias);
    expect(errors(r)).toEqual([]);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(Math.abs(r.values.d__W / 0.5e-6 - 1)).toBeLessThan(1e-4);
    const range = r.ranges?.find((x) => x.param === 'L_d');
    const lengths = devBias.grid.axes.find((a) => a.name === 'l')!.values;
    expect(range).toMatchObject({
      from: 'table',
      range: [lengths[0], lengths[lengths.length - 1]],
    });
  });

  it('says the table does not reach, not that the design fails, where no length it holds will do', () => {
    const r = runSheet(bias(0.7), devBias);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.solve).toMatchObject({ kind: 'no-solution', unknown: 'L_d', from: 'table' });
    expect(r.solve && 'message' in r.solve ? r.solve.message : '').toMatch(
      /^No value of L_d makes W of block d equal to W_diode\. The engine searched the lengths that the table holds, .* Load a table that holds a wider range of lengths\.$/,
    );
  });
});

describe('the scale states its own range', () => {
  it('refuses a current with no range: nothing but its author says where to look', () => {
    const doc = unranged(sheet('mirrors-bias/widlar-current-source.json'), 'I_out');
    const said = validateSheet(doc).filter((w) => w.severity === 'error');
    expect(said.map((w) => w.message)).toEqual([
      'solved param "I_out" needs finite min < max — they are the range it is searched in, not slider bounds',
    ]);
  });

  it('refuses, with the reason, a volt-valued param that is no node voltage at all', () => {
    const fiveT = sheet('otas/five-transistor-ota.json');
    const doc: SheetDoc = {
      ...fiveT,
      params: [
        ...fiveT.params,
        { name: 'V_e', value: 0.5, unit: 'V', designConstraint: { lhs: 'V_e', rhs: '0.5' } },
      ],
    };
    // Validation cannot tell without the tables; the evaluation can, and says why.
    expect(validateSheet(doc).filter((w) => /"V_e"/.test(w.message))).toEqual([]);
    const r = runSheet(doc, table, undefined, REFS);
    expect(errors(r).join('\n')).toMatch(
      /no range can be read for "V_e" — it is not the voltage of any node, and it sets no device's length/,
    );
  });
});
