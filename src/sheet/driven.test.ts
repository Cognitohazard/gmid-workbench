// What a sheet with fixed sizes shows about its operating points: at most one for the whole circuit, and
// which way the relation of a search moves. The library is covered in corners/onepoint.library.test.ts.

import { describe, expect, it } from 'vitest';
import { runSheet } from './index';
import { openCircuit, type Circuit } from './circuit';
import { onePointOf, oneWayOf } from './driven';
import { evaluateSheet } from './eval';
import { REFS, sheet, table } from './library.fixtures';
import { signedMirrorDemo } from '../demo';
import { heldDocument, olderForm } from './lines.fixtures';
import { linesOf } from './lines';
import { resolveSheetRefs } from './resolve';
import type { SheetDoc, SheetVar } from './types';

/** A transistor with its current and width, or its current and gate voltage. */
const part = (from: 'W' | 'vgs'): SheetDoc =>
  olderForm({
    title: 'Transistor',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'I_m', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'x_m', value: 0.7, unit: from === 'W' ? 'm' : 'V', role: 'spec' },
      { name: 'V_ds', value: 0.3, unit: 'V', role: 'spec' },
      { name: 'V_sb', value: 0, unit: 'V', role: 'spec' },
    ],
    givens: { L: '0.5e-6', id: 'I_m', [from]: 'x_m', vds: 'V_ds', vsb: 'V_sb' },
    equations: [],
    checks: [],
    provides: ['id', 'vgs'],
  }) as unknown as SheetDoc;

/** Two followers: the output of the first, `a`, drives the gate of the second, whose output is `b`. A
 *  transistor under each one sinks its current. Searches find both outputs. */
const followers = (VG: number, more: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    title: 'Two followers',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'VG', class: 'independent', value: VG, unit: 'V', role: 'spec' },
      { name: 'VB', class: 'independent', value: 0.5, unit: 'V', role: 'spec' },
      ...[
        ['V_a', 'V_a + m1__vgs', 'VG'],
        ['V_b', 'V_b + m2__vgs', 'V_a'],
      ].map(([name, lhs, rhs]) => ({
        name,
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs, rhs },
      })),
    ] as SheetVar[],
    equations: [],
    checks: [],
    blocks: [
      ['m1', 'W', '1e-5', 'VDD - V_a', 'V_a', 'vdd in a gnd'],
      ['s1', 'vgs', 'VB', 'V_a', '0', 'a vb gnd gnd'],
      ['m2', 'W', '1e-5', 'VDD - V_b', 'V_b', 'vdd a b gnd'],
      ['s2', 'vgs', 'VB', 'V_b', '0', 'b vb gnd gnd'],
    ].map(([name, from, x_m, V_ds, V_sb, nodes]) => {
      const [d, g, s, b] = nodes.split(' ');
      const doc = part(from as 'W' | 'vgs');
      return { name, doc, params: { x_m, V_ds, V_sb }, nodes: { d, g, s, b } };
    }),
    levels: { vdd: 'VDD', in: 'VG', vb: 'VB' },
    ...more,
  }) as unknown as SheetDoc;

const pTable = signedMirrorDemo(table);
/** The circuit of a sheet with the sizes of its design held, on the demo tables. */
function held(doc: SheetDoc, at: SheetDoc = doc): Circuit {
  const devices = Object.assign((name: string) => (name === 'p' ? pTable : table), {
    byPolarity: (q: 'n' | 'p') => [q],
  });
  const primary = doc.polarity === 'p' ? pTable : table;
  const full = resolveSheetRefs(doc, REFS).doc;
  const base = evaluateSheet(full, primary, devices);
  const { doc: fixed } = heldDocument(resolveSheetRefs(at, REFS).doc, base);
  return openCircuit({ doc: linesOf(fixed), table: primary, resolveDevice: devices });
}

describe('a sheet with fixed sizes', () => {
  it('has at most one operating point, and each relation moves one way', () => {
    const circuit = held(followers(1.3));
    expect(onePointOf(circuit).shown).toBe(true);
    const first = oneWayOf(circuit, 'p:V_a');
    expect(first.earlier).toEqual([]);
    expect(first.across.shown).toBe(true);
    const second = oneWayOf(circuit, 'p:V_b');
    expect(second.earlier).toEqual(['p:V_a']);
    expect(second.across.shown).toBe(true);
    expect(second.with('p:V_a').shown).toBe(true);
  });

  it('needs nothing of a transistor that is a capacitor', () => {
    const doc = followers(1.3);
    const givens = { L: '1e-6', W: '1e-5', vgs: 'x_m', vds: '0', vsb: 'V_sb', region: 'none' };
    doc.blocks!.push({
      name: 'c',
      doc: { ...part('vgs'), givens } as SheetDoc,
      params: { x_m: 'VDD - V_b', V_sb: 'V_b' },
      nodes: { d: 'b', g: 'vdd', s: 'b', b: 'gnd' },
    });
    const circuit = held(doc);
    expect(onePointOf(circuit)).toEqual(onePointOf(held(followers(1.3))));
    expect(oneWayOf(circuit, 'p:V_b').across.shown).toBe(true);
  });

  it('proves no operating point where a search reads the result of an earlier one', () => {
    const base = runSheet(followers(1.1), table);
    expect(base.values.V_b).toBeGreaterThan(0);
    // The gate is so low that the second output would lie below ground.
    const { doc } = heldDocument(followers(0.8), base);
    const r = evaluateSheet(doc, table, undefined, { cornerCheck: true });
    expect(r.designPoint?.verdict).toBe('no-operating-point');
    const search = r.items?.find((i) => i.kind === 'search' && i.name === 'V_b');
    expect(search).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'no-solution',
        data: { direction: { shown: true, way: 'rising' } },
      },
    });
  });

  it('reads a voltage source, also one that follows a node', () => {
    const driven = (value: string): SheetDoc => {
      const doc = followers(1.1, { levels: { vdd: 'VDD' } });
      return {
        ...doc,
        params: doc.params
          .filter((p) => p.name !== 'VB')
          .map((p) =>
            p.name === 'V_a' ? { ...p, designConstraint: { lhs: 'V_a + m1__vgs', rhs: value } } : p,
          ),
        blocks: doc.blocks?.filter((b) => b.name.startsWith('m')),
        elements: [
          { name: 'Vin', kind: 'V', between: ['in', 'gnd'], value },
          { name: 'Ia', kind: 'I', between: ['a', 'gnd'], value: 2e-5 },
          { name: 'Ib', kind: 'I', between: ['b', 'gnd'], value: 2e-5 },
        ],
      };
    };
    const at = (value: string) => onePointOf(held(driven('VG'), driven(value)));
    expect(at('VG').shown).toBe(true);
    // The gate follows the second output. A follower has a gain below one, so a gain of a tenth around
    // the loop leaves one operating point, and a gain of two can give more.
    expect(at('VG + V_b/10').shown).toBe(true);
    expect(at('VG + 2*V_b')).toMatchObject({ shown: false, reason: { kind: 'both-signs' } });
  });

  it('says nothing about a ratio of two voltages, or about one of two values that move together', () => {
    // The output node is a multiple of a gate voltage that the table gives.
    const mirror = held(sheet('mirrors-bias/cascode-current-mirror.json'));
    expect(oneWayOf(mirror, 'p:k_x').across).toEqual({
      shown: false,
      reason: { kind: 'open', nodes: ['x'] },
    });
    expect(onePointOf(mirror).shown).toBe(true);
    const ota = held(sheet('multistage/fd-telescopic-ota.json'));
    expect(oneWayOf(ota, 'p:V_s')).toMatchObject({
      earlier: ['p:V_a'],
      across: { shown: false, reason: { kind: 'open', nodes: [] } },
    });
    expect(onePointOf(ota).shown).toBe(true);
  });
});
