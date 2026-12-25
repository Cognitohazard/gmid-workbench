// The range that a value to find is searched in. A node voltage that states no range takes the one
// that its wiring gives, and a length takes the lengths that its table holds. Anything else, the
// scale of the design, needs a typed range. A node voltage with a typed range is searched there first,
// and then in the range of its wiring.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { runSheet, validateSheet } from './index';
import { constrained, follower } from './followers.fixtures';
import { ldo } from './ldo.fixtures';
import { loadLibrary, REFS, sheet, table } from './library.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import { wired } from './file/circuits.fixtures';
import type { FileSheet } from './file';
import { olderForm } from './lines.fixtures';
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
    const read = loadLibrary().flatMap(({ file, doc }) => {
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
    ]);
  });

  it('lands where each transistor is in its region, then below that, and then above', () => {
    // The current sink is in saturation from 0.28 V, and the follower to about 0.7 V.
    const landing = (...roots: number[]): number => {
      // The last factor keeps a relation with one root from being solved without a search.
      const factors = [...roots.map((x) => `(V(out) - ${x})`), '(1 + V(out)^2)'];
      const r = runSheet(constrained(factors.join('*'), 0), table);
      expect(r.solve).toEqual({ kind: 'settled' });
      return r.values['V(out)'];
    };
    expect(landing(0.05, 0.5, 0.85)).toBeCloseTo(0.5, 4);
    expect(landing(0.05, 0.85)).toBeCloseTo(0.05, 4);
    expect(landing(0.05, 0.85, 0.88)).toBeCloseTo(0.05, 4);
    expect(landing(0.85)).toBeCloseTo(0.85, 4);
  });

  it('takes a range from the nodes beyond a node whose voltage is not known either', () => {
    // Through the channels, node net1 is next to net2 and net3 only, and their voltages follow from it.
    const r = runSheet(ldo, table, (n) => (n === 'p' ? signedMirrorDemo(table) : table));
    expect(r.ranges!.find((x) => x.param === 'V(net1)')).toMatchObject({
      range: [0, 1.8],
      from: 'wiring',
    });
  });

  it('inside a child sheet, takes its range from the wiring of the whole tree', () => {
    const wrap = (child: SheetDoc): SheetDoc =>
      olderForm({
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

describe('a node voltage with a typed range', () => {
  const swept = generateDemoDevice({
    vds: { min: 0, max: 1.8, step: 0.05 },
    vsb: { min: 0, max: 1.8, step: 0.05 },
  });
  /** The follower with a supply of 1.8 V. The voltage V_b of its gate is to find from `min` to `max`. */
  const biased = (min: number, max: number, required: FileSheet['required']) =>
    follower('V_b', {
      params: [sought('V_b', min, max, 'V')],
      imposed: { vdd: 1.8, vb: 0.55 },
      required,
    });
  // V(out) = 0.4 V puts the gate near 0.92 V.
  const out = { 'V(out)': 0.4 };
  const found = 0.4 + lookupVgs();
  const search = (r: SheetResult) =>
    (r.items ?? []).find((i) => i.kind === 'search' && i.name === 'V_b');
  const rangeOf = (r: SheetResult) => r.ranges?.find((x) => x.param === 'V_b');

  /** The gate-source voltage of the follower, from a run with its output at 0.4 V. */
  function lookupVgs(): number {
    const r = runSheet(follower('find', { imposed: { vdd: 1.8, vb: 0.55 }, required: out }), swept);
    return r.values['V(in)'] - r.values['V(out)'];
  }

  it('is searched there first, then in the rest of the range of its wiring, and a note says so', () => {
    const r = runSheet(biased(0.8, 1.2, out), swept);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)).toEqual({
      param: 'V_b',
      range: [0, 1.8],
      from: 'wiring',
      author: [0.8, 1.2],
      wires: ['in'],
      wiring: { range: [0, 1.8], below: 'gnd', above: 'vdd' },
      note: expect.any(String),
    });
    expect(r.warnings.filter((w) => w.rule === 'sheet-range' && w.location === 'V_b')).toHaveLength(
      1,
    );
  });

  it.each([
    [0.7, 1.1, 0.9],
    [1.1, 1.5, 1.3],
  ])('from %s V to %s V picks the root at %s V, where the statement has two', (min, max, root) => {
    const r = runSheet(biased(min, max, { '(V_b - 0.9)*(V_b - 1.3)': 0 }), swept);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values.V_b).toBeCloseTo(root, 5);
  });

  it.each([
    ['below the root', 0.3, 0.5, 'max', 0.5],
    // Only its low end is at a voltage that the circuit allows.
    ['that touches the range of the wiring at one point', 1.8, 2.5, 'min', 1.8],
  ])('%s: the value found and the end that it misses are named', (_, min, max, end, limit) => {
    const r = runSheet(biased(min, max, out), swept);
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)?.outside).toBe(r.values.V_b);
    expect(search(r)).toMatchObject({
      status: 'failed',
      cause: { kind: 'outside-range', data: { value: r.values.V_b, end, limit } },
    });
    // No current alone sets this voltage, so the typed range does not make the design infeasible.
    expect(r.verdict?.verdict).toBe('undetermined');
  });

  it('wider than its wiring is searched as typed, and a root beyond the nodes around it is dropped', () => {
    const r = runSheet(biased(-0.5, 2.5, out), swept);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values.V_b).toBeCloseTo(found, 6);
    expect(rangeOf(r)).toMatchObject({ range: [0, 1.8], author: [-0.5, 2.5] });
    // One root is at -0.2 V, below ground.
    const two = runSheet(biased(-0.5, 2.5, { '(V_b + 0.2)*(V_b - 1)': 0 }), swept);
    expect(two.verdict?.verdict).toBe('feasible');
    expect(two.values.V_b).toBeCloseTo(1, 6);
    // The one root is at 2 V, above the supply. An ideal source can take a gate there, so this proves
    // nothing.
    const none = runSheet(biased(0, 2.5, { 'V_b*V_b': 4 }), swept);
    expect(none.solve).toMatchObject({ kind: 'no-solution', unknown: 'V_b', range: [0, 1.8] });
    expect(errors(none)[0]).toMatch(
      /No solution lies from 0\sV to 2\.5\sV, the range in the sheet\./,
    );
    expect(errors(none)[0]).toMatch(
      /It searched from 0\sV to 1\.8\sV, all that node in can take\./,
    );
    expect(none.verdict?.verdict).toBe('undetermined');
  });

  it('wholly outside its wiring is refused, and the node that it holds has no voltage either', () => {
    const r = runSheet(biased(2, 2.5, out), swept);
    expect(r.verdict).toMatchObject({
      verdict: 'undetermined',
      failed: [
        {
          cause: {
            kind: 'not-determined',
            data: {
              why: 'range-outside',
              ranges: [{ name: 'V_b', search: [2, 2.5], wires: [0, 1.8] }],
            },
          },
        },
      ],
    });
    for (const name of ['V_b', 'V(in)']) expect(r.values).not.toHaveProperty([name]);
    expect(errors(r)).toHaveLength(1);
  });

  it('keeps its value where the table ends inside the range of its wiring', () => {
    // The table stops at a source-body voltage of 0.9 V, and node out can take 1.8 V.
    const t = generateDemoDevice({
      vds: { min: 0, max: 1.8, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.05 },
    });
    const r = runSheet(biased(0.8, 1.2, { '(V_b - 0.9)*(V_b - 1.3)': 0 }), t);
    expect(r.verdict?.verdict).toBe('feasible');
    expect(r.values['V(out)']).toBeGreaterThan(0.3);
  });

  describe('inside a block', () => {
    /** The biased follower as a block, whose supply is a port. */
    const inBlock = (min: number, max: number, required: FileSheet['required']): SheetResult => {
      const sheet: FileSheet = {
        formatVersion: 3,
        title: 'Follower',
        ports: ['vdd'],
        params: [sought('V_b', min, max, 'V')],
        transistors: [
          { ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, W: 1e-5, id: 2e-5 },
          { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7 },
        ],
        imposed: { in: 'V_b', vb: 0.55 },
        required,
        provides: ['V_b'],
      };
      return runSheet(
        linesOfFile({
          formatVersion: 3,
          title: 'Parent',
          imposed: { vdd: 1.8 },
          sheets: [{ name: 's', sheet }],
          blocks: [{ name: 'f', ref: 's', ports: { vdd: 'vdd' } }],
        }),
        swept,
      );
    };

    it('is searched in the typed range first, and a value beyond it is named as on the top sheet', () => {
      const r = inBlock(0.8, 1.2, out);
      expect(r.verdict?.verdict).toBe('feasible');
      expect(r.values.f__V_b).toBeCloseTo(found, 6);
      const beyond = inBlock(0.3, 0.5, out);
      expect(search(beyond)).toMatchObject({
        path: ['f'],
        status: 'failed',
        cause: {
          kind: 'outside-range',
          data: { value: beyond.values.f__V_b, end: 'max', limit: 0.5 },
        },
      });
      expect(beyond.values.f__V_b).toBeCloseTo(found, 6);
      expect(beyond.verdict?.verdict).toBe('undetermined');
    });

    it('is not found where only a value beyond the nodes around it is left', () => {
      const r = inBlock(0, 2.5, { 'V_b*V_b': 4 });
      expect(search(r)).toMatchObject({
        path: ['f'],
        status: 'failed',
        cause: { kind: 'no-crossing', data: { searched: [0, 1.8] } },
      });
      expect(r.verdict?.verdict).toBe('undetermined');
    });
  });

  it('beside a proof: another value with no root in its typed range changes no verdict', () => {
    // The gate at 0.2 V is too low for the follower, which is proved. Z shows nothing about the values
    // outside its range.
    const r = runSheet(
      follower(0.2, { params: [sought('Z', 0, 1)], required: { 'Z*Z': -1 } }),
      swept,
    );
    const failed = (r.items ?? []).filter((i) => i.kind === 'search' && i.status === 'failed');
    expect(failed.map((i) => [i.name, i.status === 'failed' && i.cause.kind])).toEqual([
      ['Z', 'none-in-range'],
      ['V(out)', 'no-solution'],
    ]);
    expect(r.verdict?.verdict).toBe('infeasible');
  });
});

describe('a length that states no range', () => {
  const devBias = generateDemoDevice({
    vds: { min: 0, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.05 },
  });
  /** A diode of 0.5 µm width that carries 1.6 µA, with its length to find for the gate voltage. */
  const bias = (gate: number) =>
    linesOfFile({
      formatVersion: 3,
      title: 'diode at a set drop, at a set width',
      params: [{ name: 'L_d', owner: 'choice', value: 'find', unit: 'm' }],
      imposed: { d: gate },
      transistors: [{ ...wired('M1', 'n', 'd d gnd gnd'), L: 'L_d', id: 1.6e-6 }],
      required: { 'M1.W': 0.5e-6 },
    });

  it("is searched over the lengths its table holds, from the process's shortest", () => {
    const r = runSheet(bias(0.55), devBias);
    expect(errors(r)).toEqual([]);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(Math.abs(r.values.M1__W / 0.5e-6 - 1)).toBeLessThan(1e-4);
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
      /^The tool found no L_d that meets M1\.W = 500\snm\. .* the lengths that the table holds\. Load a table that holds a wider range of lengths\.$/,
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
