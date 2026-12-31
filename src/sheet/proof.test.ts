// A search that finds no solution over the range that the wiring allows proves that none exists only
// where every part of that range is shown to hold none. In each part, the relation keeps one sign, or
// moves one way with the same sign at both ends, or a transistor is outside the region that its line
// requires. These cases force searches to fail on library sheets and on small sheets.

import { describe, expect, it } from 'vitest';
import { runSheet, withParams } from './index';
import { sheet, table, wideTable } from './library.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import { describe as describeItem, fixOf, lineText, standardProblems, textOf } from './describe';
import type { FileSheet, FileTransistor } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import { chain, constrained, follower, twoNodes } from './followers.fixtures';
import type { LinedSheet } from './lines';
import { circuitGraph } from './structure';
import type { InRegions, ProofReason } from './proof';
import { inRegionsOf, type Cause, type Item, type SearchData } from './states';
import { verdictOf } from './verdict';
import { generateDemoDevice, withColumns } from '../demo';
import { CONSTANTS } from '../constants';
import { DEVICE_NAMES, META_PUBLISHED, type Region } from './types';
import type { DeviceTable } from '../types';
import { UNIT_SPACE } from '../units';
import type { SheetResult } from './types';
import { columnOf } from '../read';

/** The library table with gate and drain voltages up to the 1.8 V supply of the library. */
const toSupply = generateDemoDevice({
  vgs: { min: 0, max: 1.8, step: 0.01 },
  vds: { min: 0, max: 1.8, step: 0.05 },
  vsb: { min: 0, max: 0.9, step: 0.05 },
});

const simplified = (doc: LinedSheet): LinedSheet => ({
  ...doc,
  simplifications: ['no-channel-length-modulation'],
});

/** The cause of the failed search for `name` in a list. */
function searchCause(items: readonly Item[] | undefined, name: string): Cause {
  const item = (items ?? []).find(
    (i) => i.kind === 'search' && i.name === name && i.status === 'failed',
  );
  if (!item || item.status !== 'failed') throw new Error(`no failed search for ${name}`);
  return item.cause;
}

/** What the stated regions rule out, where the proof rests on them. */
const regionsOf = (c: Cause): InRegions | undefined => inRegionsOf(c.data as SearchData);

/** Every line a reader sees for a cause keeps the message standard. */
function expectStandard(c: Cause): readonly string[] {
  const { segments, lines } = textOf(c);
  // The line that quotes the constraint as the sheet writes it is the relation's own words. A name
  // or an expression stands as one word, as the standard reads it.
  segments.forEach((seg, k) => {
    if (!lines[k].startsWith('The constraint of'))
      expect(standardProblems(seg), lines[k]).toEqual([]);
  });
  return lines.map((l) => l.replaceAll(UNIT_SPACE, ' '));
}

describe.each<[string, () => DeviceTable]>([
  // A gate at the supply over a source at ground has all of the supply voltage across it.
  ['the simple device', () => toSupply],
  ['the realistic device', ekvTable],
])('a search forced to fail, on %s', (_, tableOf) => {
  const t = tableOf();

  it.each(['otas/differential-pair-tail', 'otas/five-transistor-ota'])(
    'is proved for the tail node of %s, on the full circuit and on the simplified one',
    (path) => {
      const doc = withParams(sheet(`${path}.json`), { CM_dc: 1.75 });
      const r = runSheet(simplified(doc), t);
      const alone = searchCause(r.simplified?.items, 'V(tail)');
      expect(alone).toMatchObject({ kind: 'no-solution', data: { direction: { shown: true } } });
      expect(expectStandard(alone).at(-1)).toMatch(
        /^(A lower V\(tail\) .* no value fits|No V\(tail\) .*)\.$/,
      );
      // The full circuit has its own proof. On the realistic device, the input pair has no gm/ID near
      // the top end, where its drain is at its source.
      const full = searchCause(r.items, 'V(tail)');
      expect(full).toMatchObject({
        kind: 'no-solution',
        data: { direction: { shown: true, fullCircuit: true } },
      });
      expect(expectStandard(full).at(-1)).toMatch(/ V\(tail\) .*\.$/);
      expect(r.verdict?.verdict).toBe('no-operating-point');
    },
  );
});

describe('a full circuit proved to have no solution', () => {
  it('reads no operating point, and says how far the circuit is from what the transistor needs', () => {
    // With the gate higher there is a solution, and the search finds it.
    const found = runSheet(follower(0.6), table);
    expect(found.items?.find((i) => i.kind === 'search' && i.name === 'V(out)')?.status).toBe('ok');
    const r = runSheet(follower(0.2), table);
    expect(r.verdict?.verdict).toBe('no-operating-point');
    const c = searchCause(r.items, 'V(out)');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { stage: 'physical', direction: { shown: true, way: 'falling' } },
    });
    expect(expectStandard(c)).toEqual([
      'V_GS of M1 200 mV / 447 mV −247 mV at V(out) = 0 V.',
      'A higher V(out) leaves less V_GS for M1, so no value fits.',
    ]);
  });

  it('names the transistor that is out of its region wherever the relation holds', () => {
    // The relation takes V(out) up to the supply, where M1 has no V_DS and can need any V_GS. It is out of saturation
    // there, so no design that satisfies the sheet has V(out) there.
    const r = runSheet(constrained('V(out)', '5 - 2*V(out) - M1.vgs'), table);
    expect(r.verdict?.verdict).toBe('non-compliant');
    const c = searchCause(r.items, 'V(out)');
    // The table does not reach such a V_GS, so V_DSAT has no number there.
    const { at, outside } = regionsOf(c)!;
    const vds = expect.closeTo(0.9 - at!, 9);
    expect(outside).toEqual([{ device: 'M1', region: 'saturation', vds }]);
    const text =
      'M1 is out of saturation at every V(out) that meets V(out) = 5 - 2*V(out) - M1.vgs';
    expect(expectStandard(c)).toEqual([`${text}.`]);
    const row = (of: InRegions['outside']): string => {
      const inRegions = { at, outside: of };
      const { data } = c as Extract<Cause, { kind: 'no-solution' }>;
      const said = { ...c, data: { ...data, direction: { shown: true, inRegions } } } as Cause;
      return lineText(textOf(said).because!.line);
    };
    const each = (names: string, region: Region) =>
      [...names].map((device) => ({ device, region }));
    const where = 'at every V(out) that meets V(out) = 5 - 2*V(out) - M1.vgs';
    expect(row(each('ABCDE', 'saturation'))).toBe(
      `A, B, C and 2 more are out of saturation ${where}`,
    );
    expect(row([...each('A', 'triode'), ...each('BC', 'saturation')])).toBe(
      `B and C are out of saturation and A is out of triode ${where}`,
    );
    // Where the width is typed, the currents alone show that no V(out) is left in any region.
    for (const region of ['saturation', 'none']) {
      const typed = runSheet(follower(0.2, {}, { region }), ekvTable());
      expect(typed.verdict?.verdict).toBe('no-operating-point');
      const { data } = searchCause(typed.items, 'V(out)');
      expect(data).toMatchObject({ direction: { shown: true } });
      expect(data).not.toHaveProperty('direction.inRegions');
    }
  });

  it('finds the operating point of a cascode whose input transistor is outside saturation', () => {
    // The gm/ID of M2 is the largest, 5.3 /V, where V(x) is about 0.09 V. Below this gm/ID, two values of V(x) give it.
    const cascode = (gm_id: number) => {
      const L = 5e-7;
      const doc = linesOfFile({
        formatVersion: 3,
        title: 'A cascode',
        imposed: { vdd: 0.9, in: 1.1, vc: 0.9 },
        transistors: [
          { ...wired('M1', 'n', 'x in gnd gnd'), L, W: 5e-6 },
          { ...wired('M2', 'n', 'out vc x gnd'), L, gm_id },
        ],
        elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1.6e3 }],
      });
      return runSheet(doc, ekvTable());
    };
    const { verdict, values } = cascode(5.2);
    expect(verdict).toMatchObject({
      verdict: 'non-compliant',
      failed: [{ path: ['M1'], name: 'region' }],
    });
    expect(values['V(x)']).toBeCloseTo(0.0724, 4);
    expect(cascode(5.4).verdict!.verdict).toBe('no-operating-point');
  });

  it('reads a body bias of zero where the body is on the source', () => {
    const r = runSheet(follower(0.2, {}, { b: 'out' }), table);
    expect(searchCause(r.items, 'V(out)')).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'falling' } },
    });
  });

  it('follows a name the sheet binds, though a constant has the same name', () => {
    // An equation named k, after the Boltzmann constant. It takes back more than the rise of the rest at first and less
    // later, so the relation both rises and falls, and it never meets the required value.
    const doc = constrained('V(in) + k', 0.1, {
      equations: [{ name: 'k', expr: '-2*V(out) + 1.2*V(out)^2', unit: 'V' }],
    });
    const c = searchCause(runSheet(doc, table).items, 'V(out)');
    expect(c).toMatchObject({ kind: 'no-solution', data: { direction: { shown: true } } });
    if (c.kind === 'no-solution')
      expect(c.data.direction?.shown && c.data.direction.way).toBeUndefined();
    expect(expectStandard(c)).toEqual([
      'V_GS of M1 299 mV / 517 mV −219 mV at V(out) = 326 mV.',
      'No V(out) gives M1 the V_GS that it needs.',
    ]);
  });
});

describe('the structure graph of a circuit', () => {
  it('keeps each relation expression and what each name in it stands for', () => {
    const r = circuitGraph(follower(0.2));
    // Kirchhoff's voltage law from the gate of the follower to its source.
    expect(r.relations.find((x) => x.id === 'c:V(out)')).toMatchObject({
      expr: '(V_in - V_out) - (vgs)',
      at: '',
      binds: { V_in: 'n:in', V_out: 'n:out', vgs: 'd:M1.vgs' },
    });
    expect(r.relations.find((x) => x.id === 'g:M2.vds')).toMatchObject({
      expr: 'V(out)',
      at: '',
      binds: { 'V(out)': 'p:V(out)' },
    });
  });
});

describe('a relation with a peak', () => {
  /** A column that is 0 everywhere but a 3 V peak at a body bias of 0.45 V: it moves with the
   *  node, and the relation crosses its target on either side of the peak. */
  const wide = wideTable();
  const bumped = (name: string): DeviceTable => {
    const vsb = columnOf(wide.grid, 'vsb')!;
    const col = Float64Array.from(vsb, (v) => Math.max(0, 3 * (1 - Math.abs(v - 0.45) / 0.1)));
    const out = withColumns(wide, { [name]: col });
    return name === 'bump' ? { ...out, passthrough: new Set([name]) } : out;
  };

  it.each([
    ['a column that the table passes through', 'bump', 'M1.bump'],
    ['the conductance of the transistor', 'gds', '1e5*M1.gds'],
    // The one constant that is also a device quantity read from a table.
    ['a device quantity with the name of a constant', 'gamma', 'M1.gamma'],
  ])('has a solution beside it, found at %s', (_, name, peak) => {
    // Both ends of the range read above the target, and the two roots lie at the feet of the peak.
    const doc = constrained('V(in) - peak', 0.2, { equations: [{ name: 'peak', expr: peak }] });
    const r = runSheet(doc, bumped(name));
    expect(r.items?.find((i) => i.name === 'V(out)')?.status).toBe('ok');
    expect(Math.abs(r.values['V(out)'] - 0.45)).toBeLessThan(0.1);
  });

  it('has the constant names that are also device quantities, and not table scalars', () => {
    expect(
      Object.keys(CONSTANTS).filter((k) => DEVICE_NAMES.has(k) && !META_PUBLISHED.has(k)),
    ).toEqual(['gamma']);
    expect(
      circuitGraph(constrained('V(in) + M1.gamma')).relations.find((x) => x.id === 'n:in')?.binds,
    ).toMatchObject({ M1__gamma: 'd:M1.gamma' });
  });
});

describe('a search that proves nothing', () => {
  it('says where the relation jumps over the required value', () => {
    const line = 'V(in) + (V(out) > 0.4 ? 0.3 : 0)';
    const c = searchCause(runSheet(constrained(line, 1), table).items, 'V(out)');
    expect(c).toMatchObject({ kind: 'no-crossing', data: { ended: { kind: 'step' } } });
    expect(c).not.toHaveProperty('data.direction');
    expect(expectStandard(c)).toEqual([
      `${line} 447 mV / 1 V −553 mV at V(out) = 0 V.`,
      `The tool found no V(out) that meets ${line} = 1 V.`,
      'The difference changes its sign at V(out) = 0.4 V without reaching zero.',
    ]);
  });

  it('proves something of a block with all that its parent sets, and nothing where the parent can set another value', () => {
    // The follower of the tests above, with its gate at 0.2 V, as a block.
    const inBlock = (sizes: object, more: Partial<FileSheet> = {}): SheetResult => {
      const M1 = { ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, id: 2e-5, ...sizes };
      const M2 = { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7 };
      const ports = ['vdd', 'in', 'vb'];
      const transistors = [M1, M2] as FileTransistor[];
      return runSheet(
        linesOfFile({
          formatVersion: 3,
          title: 'Parent',
          ...more,
          imposed: { vdd: 0.9, in: 0.2, vb: 0.7, ...more.imposed },
          sheets: [
            { name: 's', sheet: { formatVersion: 3, title: 'Follower', ports, transistors } },
          ],
          blocks: [{ name: 'f', ref: 's', ports: { vdd: 'vdd', in: 'in', vb: 'vb' } }],
        }),
        table,
      );
    };
    const causeOf = (r: SheetResult): Cause | false | undefined => {
      const c = (r.items ?? []).find((i) => i.kind === 'search' && i.path[0] === 'f');
      return c?.status === 'failed' && c.cause;
    };
    // The parent finds 0.2 V, and 0.8 V meets its relation too.
    const found: Partial<FileSheet> = {
      imposed: { in: 'V_in' },
      params: [sought('V_in', 0.1, 0.4)],
      required: { '(V_in - 0.2)*(V_in - 0.8)': 0 },
    };
    for (const sizes of [{ gm_id: 10 }, { W: 1e-5 }]) {
      const typed = inBlock(sizes);
      expect(typed.verdict?.verdict).toBe('no-operating-point');
      expect(causeOf(typed)).toMatchObject({
        kind: 'no-solution',
        data: { direction: { shown: true } },
      });
      const open = inBlock(sizes, found);
      expect(open.verdict?.verdict).toBe('undetermined');
      expect(causeOf(open)).toMatchObject({
        kind: 'no-crossing',
        data: { direction: { shown: false, reason: { kind: 'earlier', name: 'V_in' } } },
      });
    }
  });

  it('proves nothing on a sheet that does not determine one design', () => {
    const items = runSheet(follower(0.2), table).items ?? [];
    expect(verdictOf(items).verdict).toBe('no-operating-point');
    const notDetermined: Item = {
      kind: 'sheet',
      path: [],
      name: '',
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: { why: 'not-set', names: ['V_x'], message: 'not determined' },
      },
    } as unknown as Item;
    expect(verdictOf([notDetermined, ...items]).verdict).toBe('undetermined');
  });
});

describe('a search whose node can go beyond a table', () => {
  it('is not a proof, and names the voltage that the table lacks', () => {
    // The tail node is the source of the pair. It would have to be at 1 V, and the table holds
    // source-body voltages up to 0.9 V.
    const doc = withParams(sheet('otas/five-transistor-ota.json'), { CM_dc: 1.7, V_out_dc: 1.3 });
    const res = runSheet(doc, toSupply);
    const c = searchCause(res.items, 'V(tail)');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'table-reach', axis: 'vsb' } } },
    });
    expect(expectStandard(c)).toContain('Above 0.9 V, V_SB of in is past the end of its table.');
    // At the end of the table, the currents are far from balance, so no wider table is advised.
    expect(fixOf(c)).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('has the advice to load a wider table where the currents are close to balance at its end', () => {
    // The gain-boosted cascode with a low gm/ID on its bias.
    const doc = withParams(sheet('otas/gain-boosted-cascode-ota.json'), { gm_id_cbn: 4.5 });
    const res = runSheet(doc, table);
    const c = searchCause(res.items, 'V(ar)');
    expect(c).toMatchObject({ kind: 'no-crossing', data: { direction: { shown: false } } });
    expect(lineText(fixOf(c)!).replaceAll(UNIT_SPACE, ' ')).toBe('Load a table to V_SB = 1.25 V.');
    expect(res.verdict?.verdict).toBe('undetermined');
  });
});

describe('the sentences of a proof', () => {
  it('say what the circuit or a table leaves open, to the message standard', () => {
    const open = constrained('V(in) + 0.2*(3 - k)', 0.6, {
      params: [sought('k', 0.5, 1.5)],
      required: { '(k - 1)*(k - 3)': 0 },
    });
    const c = searchCause(runSheet(open, table).items, 'V(out)');
    if (c.kind !== 'no-crossing') throw new Error('expected no crossing');
    const reasons: ProofReason[] = [
      ...(['below', 'above'] as const).flatMap((side): ProofReason[] => [
        { kind: 'free-node', name: 'V_s', wire: 'tail', side },
        { kind: 'free-node', name: 'V_s', wire: 'tail', side, source: { name: 'I0', kind: 'I' } },
        { kind: 'free-node', name: 'V_s', wire: 'out', side, source: { name: 'V0', kind: 'V' } },
        { kind: 'free-node', name: 'V_s', wire: 'out', side, part: 'Q1' },
      ]),
      ...(
        [
          { error: 0.02 },
          {},
          { gap: { why: 'two-points', axis: 'vsb', table: 'nfet', devices: ['inr'] } },
          { gap: { why: 'first-step', axis: 'vds', step: 0.05, devices: ['M1'] } },
          { gap: { why: 'no-result', axis: 'l' } },
        ] as const
      ).flatMap((more): ProofReason[] => [
        { kind: 'table-error', miss: 0.01, lengths: [], ...more },
        {
          kind: 'table-error',
          miss: 0.01,
          lengths: ['ld', 'ldr'].map((device) => ({
            device,
            axis: 'l',
            at: 6e-7,
            points: [5e-7, 1e-6],
          })),
          ...more,
        },
      ]),
    ];
    const linesOf = (reason: ProofReason): readonly string[] =>
      expectStandard({ ...c, data: { ...c.data, direction: { shown: false, reason } } });
    // A gap in the proof that the designer can do nothing about gets no words.
    const without = linesOf({ kind: 'circuit' });
    for (const reason of reasons) {
      const lines = linesOf(reason);
      expect(lines, reason.kind).not.toEqual(without);
      expect(lines.join(' '), reason.kind).not.toMatch(/undefined|NaN/);
    }
  });

  it('says that a relation both of whose sides move is never met', () => {
    for (const [left, right, numbers] of [
      ['V(in)', '0.2 - 0.1*V(out)', '447 mV / 200 mV +247 mV'],
      ['V(out)', '-0.1*V(in)', '0 V / −44.7 mV +45 mV'],
    ]) {
      const c = searchCause(runSheet(constrained(left, right), table).items, 'V(out)');
      expect(c).toMatchObject({
        kind: 'no-solution',
        data: { direction: { shown: true, way: 'rising' } },
      });
      expect(expectStandard(c)).toEqual([
        `${left} ${numbers} at V(out) = 0 V.`,
        `A higher V(out) takes ${left} further from ${right}, so no value fits.`,
      ]);
    }
  });

  it('marks a proof on a sheet that declares a simplification as one of the full circuit', () => {
    const r = runSheet(follower(0.2, { simplifications: ['no-channel-length-modulation'] }), table);
    const c = searchCause(r.items, 'V(out)');
    expect(c).toMatchObject({ kind: 'no-solution', data: { direction: { fullCircuit: true } } });
    expect(r.verdict?.verdict).toBe('no-operating-point');
  });

  it('proves nothing on a sheet that does not determine one design', () => {
    // A second value to find has no range and no wire to read one from, so it is not determined. The
    // search for V(out) still proves, and the verdict stays undetermined.
    const r = runSheet(
      follower(0.2, {
        params: [{ name: 'Z', owner: 'choice', value: 'find' }],
        required: { 'Z + Z^3': 1 },
      }),
      table,
    );
    expect(searchCause(r.items, 'V(out)').kind).toBe('no-solution');
    expect(
      (r.items ?? []).some((i) => i.status === 'failed' && i.cause.kind === 'not-determined'),
    ).toBe(true);
    expect(r.verdict?.verdict).toBe('undetermined');
  });
});

describe('a proof that rests on another value found first', () => {
  it('is proved where that node has one root in the range its wiring allows', () => {
    const r = runSheet(chain(0.75), table);
    expect(r.items?.find((i) => i.kind === 'search' && i.name === 'V(a)')?.status).toBe('ok');
    const c = searchCause(r.items, 'V(s)');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'falling' } },
    });
    expect(r.verdict?.verdict).toBe('no-operating-point');
    expectStandard(c);
  });

  it('is not a proof where the other value has a range that the sheet states', () => {
    // The other value k has two solutions, 1 and 3, and each range below holds one of them.
    const doc = (min: number, max: number) =>
      constrained('V(in) + 0.2*(3 - k)', 0.6, {
        params: [sought('k', min, max)],
        required: { '(k - 1)*(k - 3)': 0 },
      });
    const r = runSheet(doc(0.5, 1.5), table);
    expect(r.values.k).toBeCloseTo(1, 5);
    expect(r.verdict?.verdict).toBe('undetermined');
    const c = searchCause(r.items, 'V(out)');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'earlier', name: 'k' } } },
    });
    expectStandard(c);
    const other = runSheet(doc(2.5, 3.5), table);
    expect(other.solve).toEqual({ kind: 'settled' });
    expect(other.values['V(out)']).toBeGreaterThan(0.1);
  });
});

describe('two node voltages that depend on each other', () => {
  it('are found together, and both items say so', () => {
    // V(a) = 0.5 V and V(b) = 0.2 V give 0.29 V² on one side, and 0.44 V² on each side of the other.
    const r = runSheet(
      twoNodes({ 'V(a)^2 + V(b)^2': 0.29, '2*V(b) + V(b)^2': '0.24 + 0.8*V(a)^2' }),
      table,
    );
    expect(r.values['V(a)']).toBeCloseTo(0.5, 6);
    expect(r.values['V(b)']).toBeCloseTo(0.2, 6);
    const items = (r.items ?? []).filter((i) => i.kind === 'search');
    expect(items.map((i) => 'attributes' in i && i.attributes)).toMatchObject([
      { kind: 'search', foundWith: ['V(b)'] },
      { kind: 'search', foundWith: ['V(a)'] },
    ]);
    expect(describeItem(items[0]).lines).toEqual([
      'V(a) and V(b) depend on each other, so the tool found them together.',
    ]);
  });

  /** V(b) rises from 0.11 V to 0.14 V while V(a) goes from 0 V to 0.9 V. */
  const coupled = { '2*V(b) + V(b)^2': '0.24 + 0.08*V(a)^2' };

  it.each([
    ['a constant above the relation', 'V(a)^2 + 0.1*V(b)^2', 3],
    ['a constant below it', 'V(a)^2 + 0.1*V(b)^2', -1],
    // V(a) moves the relation up and V(b) moves it down, and V(b) rises with V(a).
    ['two members that move it opposite ways', 'V(a)^2 - 0.1*V(b)^2', -3],
    // M1 needs a V_GS of 0.48 V or more.
    ['a voltage that a table gives', 'V(ia) + 0.1*V(ib)', 0.3],
  ])('are proved to have no solution, with %s', (_, left, right) => {
    const r = runSheet(twoNodes({ [left]: right, ...coupled }), table);
    expect(r.verdict?.verdict).toBe('no-operating-point');
    const c = searchCause(r.items, 'V(b)');
    expect(c).toMatchObject({ kind: 'no-point', data: { direction: { shown: true } } });
    expect(expectStandard(c)).toEqual([
      'KCL and the lines of the sheet have no solution for V(a) and V(b) together.',
    ]);
  });

  it('are not determined where a solution needs a V_DS at which the table does not show its error', () => {
    // The highest sum is 1.605 V, where M1 has no V_DS left. The table has no current between V_DS = 0 V and 50 mV.
    const sum = (volts: number) =>
      runSheet(twoNodes({ 'V(ia) + 0.1*V(ib)': volts, ...coupled }), table);
    expect(sum(1.6).solve).toEqual({ kind: 'settled' });
    const r = sum(1.62);
    expect(r.verdict?.verdict).toBe('undetermined');
    const c = searchCause(r.items, 'V(b)');
    expect(c).toMatchObject({
      kind: 'no-point',
      data: { direction: { shown: false, reason: { kind: 'table-error' } } },
    });
    expect(expectStandard(c).slice(-3)).toEqual([
      'The error of the tables may still allow a solution.',
      'Transistor M1 is read below the first stored drain-source voltage of 50 mV.',
      'The table does not show its error there.',
    ]);
  });

  it('are not determined where a transistor can have them outside its table', () => {
    // With almost no V_DS, M1 needs a V_GS of 2.1 V.
    const r = runSheet(twoNodes({ 'V(ia) + 0.1*V(ib)': 3, ...coupled }), table);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(expectStandard(searchCause(r.items, 'V(b)'))).toEqual([
      'V_GS of M1 over 1.2 V, the end of its table.',
      'Where every transistor is inside its table, there is no solution for V(a) and V(b) together.',
    ]);
  });
});

describe('a node voltage and a value with a typed range', () => {
  // k is no node voltage, so nothing but the typed range limits it. They have no solution up to k = 1 and one at
  // k = 1.38, so the smaller range must not read as a proof.
  const pair = (max: number) =>
    runSheet(
      constrained('V(in) + V(out)^2 + k^2', 3.2, {
        params: [sought('k', 0, max)],
        required: { 'k + k^3': '8*V(out) + 0.1*V(out)^2' },
      }),
      table,
    );

  it('are not proved to have no solution, and the text names the range that was tried', () => {
    const r = pair(1);
    expect(r.verdict?.verdict).toBe('undetermined');
    const c = searchCause(r.items, 'V(out)');
    expect(c.kind).toBe('no-point');
    expect(expectStandard(c)).toEqual([
      'KCL and the lines of the sheet have no solution for V(out) and k together.',
    ]);
    // The range up to 1.38 has a solution, but nothing shows it, so no hint names the range.
    expect(fixOf(c)).toBeUndefined();
  });

  it('are found where the range holds the solution', () => {
    expect(pair(3).values.k).toBeCloseTo(1.379, 3);
  });
});

describe('a node voltage that follows from another one', () => {
  // exp(8*V(b)) = 2 + 1e-9*V(a) puts V(b) near 86.6 mV, and the other relation multiplies an error of
  // V(b) by `k`. Each constant puts the root just inside the range: V(a) = 0.9 V - 5 µV for k = 100, and
  // V(a) = 0.899 V for k = 10000.
  const near = (k: number, right: string, other: number | string = '2 + 1e-9*V(a)') =>
    runSheet(twoNodes({ [`V(a) + ${k}*V(b)`]: right, 'exp(8*V(b))': other }), table);

  it.each([
    [100, '9.5643347626242851', '2 + 1e-9*V(a)', 0.899995],
    [10000, '867.33297626180661', '2 + 1e-9*V(a)', 0.899],
    [10000, '867.33297569993164', 2, 0.899],
  ])('is found near the end of its range, at %s V/V', (k, right, other, at) => {
    const r = near(k, right, other);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.values['V(a)']).toBeCloseTo(at, 5);
  });

  it.each([
    ['868.33297626180661', '2 + 1e-9*V(a)'],
    ['868.33297569993164', 2],
  ] as const)(
    'is proved to have no value where the root is 1 V beyond the range, at %s',
    (right, other) => {
      expect(near(10000, right, other).verdict?.verdict).toBe('no-operating-point');
    },
  );

  it.each(['sqrt(V(b) + 0.05)', 'sqrt(V(b) - 0.05)'])(
    'is proved to have no value where the sum of the two is above the supply twice, with %s',
    (left) => {
      // V(a) + V(b) is at most 1.8 V, below 3 V, whatever V(b) is.
      const r = runSheet(twoNodes({ 'V(a) + V(b)': 3, [left]: 0.5 }), table);
      expect(searchCause(r.items, 'V(a)').kind).toBe('no-solution');
      expect(r.verdict?.verdict).toBe('no-operating-point');
    },
  );
});
