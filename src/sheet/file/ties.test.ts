// Which transistors take their sizes from another one, and the word for each group of them.

import { describe, expect, it } from 'vitest';
import type { FileSheet, FileTransistor } from './form';
import { example } from './file.fixtures';
import { sheetFromNetlist } from './fromnetlist';
import { LDO, ldoPair } from './fromnetlist.fixtures';
import { filled, type Pair } from './pair';
import { split } from './split';
import { takeWidths, typeValue } from './change';
import { lengthTie, tiedGroups, unsizedTransistors, untied, widthTie } from './ties';

/** Each group with the names of its transistors, and what each one takes from another. */
function groupsOf(file: FileSheet): (readonly [string | undefined, ...string[]])[] {
  const all = file.transistors!;
  return tiedGroups(file).map(({ kind, members }) => [
    kind,
    ...members.map((i) => {
      const { of, times } = widthTie(file, i) ?? {};
      const width = of && `W ${times ? `${times}x` : ''}${of}`;
      const length = lengthTie(file, i) && `L ${lengthTie(file, i)}`;
      return [all[i].name, length, width].filter(Boolean).join(', ');
    }),
  ]);
}

const n = (name: string, d: string, g: string, s: string, sizes: object): FileTransistor => ({
  ...{ name, type: 'n', d, g, s, b: 'gnd' },
  ...sizes,
});
const sheet = (...transistors: FileTransistor[]): FileSheet => ({
  formatVersion: 3,
  title: 't',
  params: [
    { name: 'L_M1', owner: 'choice', value: 1e-6, unit: 'm' },
    { name: 'k', owner: 'choice', value: 3 },
  ],
  transistors,
});

describe('the ties of a sheet', () => {
  it('groups the mirrors and the pair of an LDO', () => {
    expect(groupsOf(filled(ldoPair()))).toEqual([
      ['current mirror', 'M0', 'M9, L M0, W 4xM0'],
      ['matched pair', 'M1', 'M2, L M1, W M1'],
      ['current mirrors, matched', 'M3', 'M4, L M3, W M3', 'M5, L M3, W 2xM3', 'M6, L M4, W 2xM4'],
      ['current mirror', 'M7', 'M8, L M7, W M7'],
      [undefined, 'MP'],
    ]);
  });

  it('leaves out a width that comes from a block', () => {
    expect(groupsOf(example('five-transistor-ota'))).toEqual([
      [undefined, 'tail'],
      ['matched pair', 'in', 'inr, L in, W in'],
      ['current mirror', 'ldr', 'ld, L ldr, W ldr'],
    ]);
  });

  it('reads a second placement, a factor with a name and a length alone', () => {
    const file = sheet(
      n('M1', 'a', 'a', 'gnd', { L: 'L_M1', gm_id: 12 }),
      n('M2', 'b', 'a', 'gnd', { L: 'M1.L', W: 'k * M1.W' }),
      { name: 'M3', type: 'n', d: 'c', g: 'b', s: 'gnd', b: 'gnd', placed: 'M1' },
      n('M4', 'c', 'd', 'gnd', { L: 'L_M1', W: '2*(M1.W + M2.W)' }),
    );
    expect(groupsOf(file)).toEqual([
      ['current mirrors, matched', 'M1', 'M2, L M1, W kxM1', 'M3, L M1, W M1'],
      [undefined, 'M4, L M1'],
    ]);
  });

  it('reads a factor that is an expression, and no width that reads another transistor', () => {
    const widthOf = (W: string) =>
      widthTie(sheet(n('M1', 'a', 'a', 'gnd', {}), n('M2', 'b', 'a', 'gnd', { W })), 1);
    expect(widthOf('(3/2)*M1.W')).toEqual({ of: 'M1', times: '3/2' });
    expect(widthOf('(2*(k + 1)) * M1.W')).toEqual({ of: 'M1', times: '2*(k + 1)' });
    for (const other of ['(M1.gm/M2.gm)*M1.W', '(k + 1)*(k + 2)*M1.W', '3/2*M1.W', 'M1.W + 1u'])
      expect(widthOf(other)).toBeUndefined();
  });

  it('names the cascodes on a mirror, which do not set the ratio of its currents', () => {
    const own = { L: 'L_M1', gm_id: 12 };
    const file = sheet(
      n('M1', 'a', 'x', 'gnd', own),
      n('M2', 'b', 'x', 'gnd', { L: 'M1.L', W: '4*M1.W' }),
      n('M3', 'x', 'c', 'a', own),
      n('M4', 'y', 'c', 'b', { L: 'M3.L', W: '4*M3.W' }),
    );
    expect(tiedGroups(file).map(({ kind }) => kind)).toEqual(['current mirror', 'cascodes']);
  });

  it('calls two input pairs matched that share an input and take their tail currents from one mirror', () => {
    const own = { L: 'L_M1', gm_id: 12 };
    const same = { L: 'M1.L', W: 'M1.W' };
    const file = sheet(
      n('M1', 'x', 'a', 't', own),
      n('M2', 'y', 'b', 't', same),
      n('M3', 'u', 'a', 'w', same),
      n('M4', 'v', 'c', 'w', same),
      n('M5', 't', 'vb', 'gnd', own),
      n('M6', 'w', 'vb', 'gnd', { L: 'M5.L', W: 'M5.W' }),
    );
    expect(tiedGroups(file).map(({ kind }) => kind)).toEqual(['matched pair', 'current mirror']);
  });

  it('finds both pairs of a double-balanced mixer that a transistor is in', () => {
    const own = { L: 'L_M1', gm_id: 12 };
    const mixer = (W4: object, W5: object): FileSheet =>
      sheet(
        n('M1', 'a', 'rfp', 't', own),
        n('M2', 'b', 'rfn', 't', { L: 'M1.L', W: 'M1.W' }),
        n('M3', 'ifp', 'lop', 'a', own),
        n('M4', 'ifn', 'lon', 'a', { L: 'L_M1', ...W4 }),
        n('M5', 'ifp', 'lon', 'b', { L: 'L_M1', ...W5 }),
        n('M6', 'ifn', 'lop', 'b', { L: 'L_M1', W: 'M3.W' }),
      );
    const kinds = (file: FileSheet) =>
      tiedGroups(file).map(({ kind, members }) => [kind, ...members.map((i) => `M${i + 1}`)]);
    // Between the two sides of the inputs, each switch swaps with the one on the same oscillator node.
    expect(kinds(mixer({ gm_id: 12 }, { W: 'M4.W' }))).toEqual([
      ['matched pair', 'M1', 'M2'],
      ['matched pair', 'M3', 'M6'],
      ['matched pair', 'M4', 'M5'],
    ]);
    expect(kinds(mixer({ W: 'M3.W' }, { W: 'M3.W' }))).toEqual([
      ['matched pair', 'M1', 'M2'],
      ['matched pair', 'M3', 'M4', 'M5', 'M6'],
    ]);
  });

  it('finds a pair only where the resistors at its two sources have one value', () => {
    const degenerated = (Ra?: string, Rb?: string): FileSheet => ({
      ...sheet(
        n('M1', 'x', 'a', 's1', { L: 'L_M1', gm_id: 12 }),
        n('M2', 'y', 'b', 's2', { L: 'M1.L', W: 'M1.W' }),
      ),
      elements: [
        { name: 'R1', kind: 'R', between: ['s1', 't'], value: Ra },
        { name: 'R2', kind: 'R', between: ['s2', 't'], value: Rb },
        { name: 'IT', kind: 'I', between: ['t', 'gnd'] },
      ],
      params: ['Ra', 'Rb'].map((name) => ({ name, owner: 'choice', unit: 'ohm' })),
    });
    const kindOf = (sheet: FileSheet, values: Record<string, number | 'find'>): unknown => {
      const design = { formatVersion: 3, title: 'd', sheet: 't', values } as const;
      return tiedGroups(filled({ sheet, design }))[0].kind;
    };
    expect(kindOf(degenerated(), { 'R1.value': 1e3, 'R2.value': 1e3 })).toBe('matched pair');
    expect(kindOf(degenerated(), { 'R1.value': 1e3, 'R2.value': 2e3 })).toBe('same size');
    const named = degenerated('Ra', 'Rb');
    expect(kindOf(named, {})).toBe('same size');
    expect(kindOf(named, { Ra: 1e3, Rb: 1e3 })).toBe('matched pair');
    expect(kindOf(named, { Ra: 'find', Rb: 'find' })).toBe('same size');
    expect(kindOf(degenerated('Ra', 'Ra'), {})).toBe('matched pair');
  });

  it('says only that the size is the same where the connections show no reason', () => {
    const [a, b] = [
      { L: 'L_M1', W: 2e-6 },
      { L: 'L_M1', W: 'M1.W' },
    ];
    const wired = sheet(n('M1', 'a', 'b', 'gnd', a), n('M2', 'b', 'c', 'x', b));
    expect(tiedGroups(wired)).toEqual([{ members: [0, 1], kind: 'same size' }]);
    const stages: FileSheet = {
      ...sheet(n('M1', 'x', 'a', 'gnd', a), n('M2', 'y', 'b', 'gnd', b)),
      imposed: { vdd: 1.8 },
      elements: ['x', 'y'].map((out, i) => ({
        name: `R${i}`,
        kind: 'R',
        between: ['vdd', out],
        value: 1e3,
      })),
    };
    expect(tiedGroups(stages)).toEqual([{ members: [0, 1], kind: 'same size' }]);
    const loose = sheet({ name: 'M1', type: 'n', ...a }, { name: 'M2', type: 'n', ...b });
    expect(tiedGroups(loose)).toEqual([{ members: [0, 1], kind: 'same size' }]);
  });

  it('says that the widths are tied where one has a factor and the connections show no reason', () => {
    // The two gates are apart, as for the cascodes of a mirror that is biased from two sides.
    const cascodes = (W: string) =>
      tiedGroups(
        sheet(
          n('ref_casc', 'in', 'vc1', 'x', { L: 'L_c', W: 2e-6 }),
          n('out_casc', 'out', 'vc2', 'y', { L: 'L_c', W }),
        ),
      );
    expect(cascodes('4*ref_casc.W')).toEqual([{ members: [0, 1], kind: 'tied widths' }]);
    expect(cascodes('1*ref_casc.W')).toEqual([{ members: [0, 1], kind: 'same size' }]);
  });

  it('ends at transistors that take their widths from each other', () => {
    const round = sheet(
      n('M1', 'a', 'a', 'gnd', { L: 1e-6, W: '2*M2.W' }),
      n('M2', 'b', 'a', 'gnd', { L: 1e-6, W: 'M1.W' }),
    );
    expect(tiedGroups(round).map((g) => g.members)).toEqual([[0, 1]]);
    expect(tiedGroups({ ...round, transistors: [{}, null] as never })).toHaveLength(2);
  });
});

describe('a transistor that is untied', () => {
  /** The statements of a transistor, with the number of each value in place of its name. */
  const statesOf = (file: FileSheet, index: number): Record<string, unknown> => {
    const value = (x: unknown): unknown => file.params?.find((p) => p.name === x)?.value ?? x;
    return Object.fromEntries(
      Object.entries(file.transistors![index])
        .filter(([key]) => !['name', 'type', 'd', 'g', 's', 'b'].includes(key))
        .map(([key, x]) => [key, value(x)]),
    );
  };
  const after = (file: FileSheet, ...indices: number[]): FileSheet =>
    filled(untied(split(file), indices));

  it('starts with the sizes that it had, in fields of its own', () => {
    const file = sheet(
      n('M1', 'a', 'a', 'gnd', { L: 'L_M1', gm_id: 12 }),
      n('M2', 'b', 'a', 'gnd', { L: 'L_M1', W: '4*M1.W' }),
      n('M3', 'c', 'a', 'gnd', { L: 2e-6, W: 'M2.W' }),
    );
    const next = after(file, 0, 1, 2);
    expect([0, 1, 2].map((i) => statesOf(next, i))).toEqual([
      { L: 1e-6, gm_id: 12 },
      { L: 1e-6, gm_id: 12 },
      { L: 2e-6, gm_id: 12 },
    ]);
    expect(tiedGroups(next).map((g) => g.members)).toEqual([[0], [1], [2]]);
    // The length of one no longer moves the other one.
    expect([0, 1].map((i) => lengthTie(next, i))).toEqual([undefined, undefined]);
  });

  it('takes the factor of the tie for a quantity that grows with the width', () => {
    const file = sheet(
      n('M1', 'a', 'a', 'gnd', { L: 'L_M1', W: 2e-6, id: 'I_ref + 1u' }),
      n('M2', 'b', 'a', 'gnd', { L: 'L_M1', W: '4*M1.W' }),
      n('M3', 'c', 'a', 'gnd', { L: 'L_M1', W: 'k*M2.W' }),
    );
    const next = after(file, 1, 2);
    expect(statesOf(next, 1)).toEqual({ L: 1e-6, W: 8e-6, id: '4*(I_ref + 1u)' });
    expect(statesOf(next, 2)).toEqual({ L: 1e-6, W: 'k*4*0.000002', id: 'k*4*(I_ref + 1u)' });
  });

  it('keeps what a second placement had from the first, and leaves an open field open', () => {
    const file = sheet(n('M1', 'a', 'a', 'gnd', { L: 'L_M1', region: 'triode' }), {
      name: 'M3',
      type: 'n',
      d: 'c',
      g: 'b',
      s: 'gnd',
      b: 'gnd',
      placed: 'M1',
    });
    expect(statesOf(after(file, 1), 1)).toEqual({ L: 1e-6, region: 'triode' });
    expect(after(file, 0)).toEqual(filled(split(file)));
  });
});

describe('the widths of a netlist', () => {
  const { pair, stated } = sheetFromNetlist(LDO);
  const ldo = filled(pair!);
  const widths = Object.fromEntries(Object.entries(stated).map(([name, s]) => [name, s.W!]));

  it('go to each transistor that no other one sizes', () => {
    expect(unsizedTransistors(ldo)).toEqual(['M0', 'M1', 'M3', 'M7', 'MP']);
    const { pair: next } = takeWidths(pair!, widths) as { pair: Pair };
    expect(next.sheet).toEqual(pair!.sheet);
    expect(next.design.values).toEqual({
      ...pair!.design.values,
      ...{ 'M0.W': 1e-6, 'M1.W': 4e-6, 'M3.W': 4e-6, 'M7.W': 2e-6, 'MP.W': 2e-3 },
    });
    expect(unsizedTransistors(filled(next))).toEqual([]);
  });

  it('are not offered once a transistor is sized', () => {
    const at = ldo.transistors!.findIndex((t) => t.name === 'M7');
    const typed = typeValue(pair!, ['transistors', at, 'gm_id'], '12');
    expect('pair' in typed && unsizedTransistors(filled(typed.pair))).toEqual([]);
    // A capacitor or a transistor that is off has its width already, and hinders none.
    const isOff = sheetFromNetlist(
      '.subckt a x vdd\nM1 x x 0 0 nch w=1u l=1u\nM2 0 vdd 0 0 nch w=9u l=9u\n.ends\n.model nch nmos',
    ).pair!;
    expect(unsizedTransistors(filled(isOff))).toEqual(['M1']);
  });
});
