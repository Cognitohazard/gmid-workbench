// A search that finds no solution over the range that the wiring allows proves that none exists only
// where every part of that range is shown to hold none. In each part, the relation keeps one sign, or
// moves one way with the same sign at both ends, or a transistor is outside the region that its line
// requires. These cases force searches to fail on library sheets and on small sheets.

import { describe, expect, it } from 'vitest';
import { evaluateSheet, runSheet } from './index';
import { REFS, sheet, table, wideTable } from './library.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import { describe as describeItem, fixOf, lineText, standardProblems, textOf } from './describe';
import { chain, follower, twoNodes } from './followers.fixtures';
import { heldDocument } from './lines.fixtures';
import { analyzeStructure } from './structure';
import type { ProofReason } from './proof';
import { verdictOf, type Cause, type Item } from './states';
import { withColumns } from '../demo';
import { CONSTANTS } from '../constants';
import { DEVICE_NAMES, META_PUBLISHED } from './types';
import type { DeviceTable } from '../types';
import { UNIT_SPACE } from '../units';
import type { SheetDoc, SheetResult, SheetVar } from './types';

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
];

/** `doc` with some params changed. */
const withParams = (doc: SheetDoc, change: Record<string, Partial<SheetVar>>): SheetDoc => ({
  ...doc,
  params: doc.params.map((p) => (p.name in change ? ({ ...p, ...change[p.name] } as SheetVar) : p)),
});

const simplified = (doc: SheetDoc): SheetDoc => ({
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

describe.each(DEVICES)('a search forced to fail, on %s', (_, tableOf) => {
  const t = tableOf();

  it.each(['otas/differential-pair-tail', 'otas/five-transistor-ota'])(
    'is proved for the tail node of %s, on the full circuit and on the simplified one',
    (path) => {
      const doc = withParams(sheet(`${path}.json`), { CM_dc: { value: 1.75, max: 1.8 } });
      const r = runSheet(simplified(doc), t, undefined, REFS);
      const alone = searchCause(r.simplified?.items, 'V_tail');
      expect(alone).toMatchObject({
        kind: 'no-solution',
        data: { direction: { shown: true, way: 'rising' } },
      });
      const lines = expectStandard(alone);
      expect(lines).toContain(
        'CM_in minus CM_dc only rises with V_tail, so its size only shrinks.',
      );
      expect(lines).toContain('It is below zero at both ends, so no solution exists.');
      // The full circuit has its own proof. On the realistic device, the input pair has no gm/ID near
      // the top end, where its drain is at its source.
      const full = searchCause(r.items, 'V_tail');
      expect(full).toMatchObject({
        kind: 'no-solution',
        data: { direction: { shown: true, fullCircuit: true } },
      });
      expect(expectStandard(full)).toContain('This proof is about the full circuit.');
      expect(r.verdict?.verdict).toBe('infeasible');
    },
  );

  it('is not a proof where the sheet’s own range is the only one', () => {
    // The gain-boosted cascode with a low gm/ID on its bias. The nodes around V_ar are inside blocks,
    // so the circuit gives it no range.
    const doc = withParams(sheet('otas/gain-boosted-cascode-ota.json'), {
      gm_id_cbn: { value: 4.5 },
    });
    const c = searchCause(runSheet(doc, t, undefined, REFS).items, 'V_ar');
    expect(c).toMatchObject({ kind: 'no-crossing', data: { range: { from: 'author' } } });
    expect(c.data).not.toHaveProperty('direction');
    expect(expectStandard(c)).toContain('This is not a proof.');
  });

  it('shows a relation where another transistor moves with the node', () => {
    // The folded cascode's bias wire, made unreachable and given the range its wiring allows.
    const base = sheet('otas/folded-cascode-ota.json');
    const doc: SheetDoc = {
      ...base,
      params: base.params.map((p) => {
        if (p.name !== 'V_bp') return p;
        const { min: _min, max: _max, solveFor: _solveFor, ...rest } = p;
        return { ...rest, designConstraint: { lhs: '2*V_bp', rhs: 'pbias__V_b + 5' } } as SheetVar;
      }),
    };
    const c = searchCause(runSheet(doc, t, undefined, REFS).items, 'V_bp');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'rising' } },
    });
    expectStandard(c);
  });
});

/** The follower with its gate at 0.2 V and its constraint replaced. */
const constrained = (lhs: string, rhs = 'V_g', more: Partial<SheetDoc> = {}): SheetDoc => {
  const doc = follower(0.2, more);
  return {
    ...doc,
    params: doc.params.map((p) =>
      p.name === 'V_s' ? ({ ...p, designConstraint: { lhs, rhs } } as SheetVar) : p,
    ),
  };
};

describe('a full circuit proved to have no solution', () => {
  it('reads infeasible, and its held form has no operating point', () => {
    // With the gate higher there is a solution, and the search finds it.
    const found = runSheet(follower(0.6), table);
    expect(found.items?.find((i) => i.kind === 'search' && i.name === 'V_s')?.status).toBe('ok');
    const r = runSheet(follower(0.2), table);
    expect(r.verdict?.verdict).toBe('infeasible');
    const c = searchCause(r.items, 'V_s');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { stage: 'physical', direction: { shown: true, way: 'rising' } },
    });
    const proved = expectStandard(c);
    expect(proved).toContain(
      'The left side minus the right side only rises with V_s, so its size only grows.',
    );
    expect(proved).toContain('It is above zero at both ends, so no solution exists.');

    // The hardware of a design that has a solution, asked where it has none.
    const base = evaluateSheet(follower(0.6), table, undefined);
    const held = heldDocument(follower(0.2), base);
    const h = evaluateSheet(held.doc, table, undefined, { cornerCheck: true });
    expect(h.designPoint?.verdict).toBe('no-operating-point');
    expect(h.verdict?.verdict).toBe('non-compliant');
    expect(searchCause(h.items, 'V_s').kind).toBe('no-solution');
  });

  it('leaves out the part of the range where a transistor is outside its region', () => {
    // On the realistic device, the follower has no size near the top end, where its drain is at its
    // source. It is out of saturation there, so no design that satisfies the sheet has V_s there.
    const r = runSheet(follower(0.2), ekvTable());
    expect(r.verdict?.verdict).toBe('infeasible');
    const c = searchCause(r.items, 'V_s');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, outside: [{ device: '', at: [0.84375, 0.9] }] } },
    });
    const lines = expectStandard(c);
    expect(lines).toContain(
      'With V_s from 0.844 V to 0.9 V, the device of this sheet is outside its region.',
    );
    expect(lines).toContain(
      'In the rest of the range, the left side minus the right side is never zero, so no solution exists.',
    );
    // A follower that may be in any region has no such part.
    const doc = follower(0.2);
    const free = { ...doc, givens: { ...doc.givens, region: 'none' } } as SheetDoc;
    expect(runSheet(free, ekvTable()).verdict?.verdict).toBe('undetermined');
  });

  it('reads the body bias at its default where the givens leave it out', () => {
    // The body tied to the source and no body bias given: the table is sliced at vsb = 0, which the
    // proof must read too.
    const doc = follower(0.2, {
      nodes: { d: 'vdd', g: 'in', s: 'out', b: 'out' },
    } as Partial<SheetDoc>);
    const { vsb: _vsb, ...givens } = doc.givens as unknown as Record<string, string>;
    const r = runSheet({ ...doc, givens: givens as unknown as SheetDoc['givens'] }, table);
    expect(searchCause(r.items, 'V_s')).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'rising' } },
    });
  });

  it('follows a name the sheet binds, though a constant has the same name', () => {
    // An equation named k, after the Boltzmann constant. Its fall takes back the rise of the rest, so
    // the relation both rises and falls, and it stays above zero.
    const doc = constrained('V_s + vgs + k', 'V_g', {
      equations: [{ name: 'k', expr: '-1.2*V_s', unit: 'V' }],
    } as Partial<SheetDoc>);
    const c = searchCause(runSheet(doc, table).items, 'V_s');
    expect(c).toMatchObject({ kind: 'no-solution', data: { direction: { shown: true } } });
    if (c.kind === 'no-solution')
      expect(c.data.direction?.shown && c.data.direction.way).toBeUndefined();
    expect(expectStandard(c)).toContain(
      'The left side minus the right side stays above zero, so no solution exists.',
    );
  });
});

describe('the structure graph of a circuit', () => {
  it('keeps each relation expression and what each name in it stands for', () => {
    const r = analyzeStructure(follower(0.2));
    expect(r.relations.find((x) => x.id === 'c:V_s')).toMatchObject({
      expr: '(V_s + vgs) - (V_g)',
      at: '',
      binds: { V_s: 'p:V_s', vgs: 'd:vgs', V_g: 'p:V_g' },
    });
    expect(r.relations.find((x) => x.id === 'o:sink.vds_k')).toMatchObject({
      expr: 'V_s',
      at: '',
      binds: { V_s: 'p:V_s' },
    });
  });

  it('reads each level device with the givens the caller gives it', () => {
    const r = analyzeStructure(follower(0.2), {
      givensAt: (path, g) => (path === 'sink.' ? { ...g, vds: undefined, diode: true } : g),
    });
    expect(r.relations.find((x) => x.id === 'g:sink.diode')).toMatchObject({ kind: 'diode' });
    expect(r.relations.find((x) => x.id === 'g:vds')).toMatchObject({ kind: 'given' });
  });
});

describe('a relation with a peak', () => {
  /** A column that is 0 everywhere but a 3 V peak at a body bias of 0.45 V: it moves with the
   *  node, and the relation crosses its target on either side of the peak. */
  const wide = wideTable();
  const bumped = (name: string): DeviceTable => {
    const vsb = wide.grid.quantities.get('vsb') as Float64Array;
    const col = Float64Array.from(vsb, (v) => Math.max(0, 3 * (1 - Math.abs(v - 0.45) / 0.1)));
    const out = withColumns(wide, { [name]: col });
    return name === 'bump' ? { ...out, passthrough: new Set([name]) } : out;
  };

  it.each([
    ['a column that the table passes through', 'bump', 'V_s + vgs - bump', []],
    [
      'a param that the sizing writes over',
      'gds',
      'V_s + vgs - 1e5*gds',
      [{ name: 'gds', class: 'independent', value: 0, unit: 'S', role: 'spec' }],
    ],
    // The one constant that is also a device quantity read from a table.
    ['a device quantity with the name of a constant', 'gamma', 'V_s + vgs - gamma', []],
  ])('has a solution beside it, found at %s', (_, name, lhs, params) => {
    // Both ends of the range read above the target, and the two roots lie at the feet of the peak.
    const doc = constrained(lhs);
    const r = runSheet(
      { ...doc, params: [...doc.params, ...(params as unknown as SheetVar[])] },
      bumped(name),
    );
    expect(r.items?.find((i) => i.name === 'V_s')?.status).toBe('ok');
    expect(r.values.V_s).toBeGreaterThan(0.35);
    expect(r.values.V_s).toBeLessThan(0.45);
  });

  it('has the constant names that are also device quantities, and not table scalars', () => {
    expect(
      Object.keys(CONSTANTS).filter((k) => DEVICE_NAMES.has(k) && !META_PUBLISHED.has(k)),
    ).toEqual(['gamma']);
    expect(
      analyzeStructure(constrained('V_s + vgs - gamma')).relations.find((x) => x.id === 'c:V_s')
        ?.binds,
    ).toMatchObject({ gamma: 'd:gamma' });
  });
});

describe('a search that proves nothing', () => {
  it('says where the relation can jump', () => {
    const c = searchCause(
      runSheet(constrained('V_s + vgs + (V_s > 0.4 ? 0 : 0.001)'), table).items,
      'V_s',
    );
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'jump', form: '>' } } },
    });
    expect(expectStandard(c)).toContain('The > in V_s > 0.4 can jump as V_s moves.');
  });

  it('proves nothing inside a block, whose inputs its parent may still be finding', () => {
    const parent = {
      title: 'Parent',
      formatVersion: 2,
      polarity: 'n',
      params: [{ name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' }],
      equations: [],
      checks: [],
      blocks: [{ name: 'f', doc: follower(0.2) }],
      levels: { vdd: 'VDD' },
    } as unknown as SheetDoc;
    const r = runSheet(parent, table);
    expect(r.verdict?.verdict).toBe('undetermined');
    const c = (r.items ?? []).find((i) => i.kind === 'search' && i.path[0] === 'f');
    expect(c?.status === 'failed' && c.cause).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'block' } } },
    });
    const line = 'The search runs inside a block, whose inputs its parent may still be finding.';
    if (c?.status === 'failed') expect(textOf(c.cause).lines).toContain(line);
    expect(standardProblems(line)).toEqual([]);
  });

  it('proves nothing on a sheet that does not determine one design', () => {
    const items = runSheet(follower(0.2), table).items ?? [];
    expect(verdictOf(items).verdict).toBe('infeasible');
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

it('a search is not a proof where its node can go beyond a table, and the advice names that quantity', () => {
  // The tail node is the source of the pair. It would have to be at 1 V, and the table holds source-body
  // voltages up to 0.9 V.
  const doc = withParams(sheet('otas/five-transistor-ota.json'), {
    CM_dc: { value: 1.7, max: 1.8 },
    V_out_dc: { value: 1.3 },
  });
  const res = runSheet(doc, table, undefined, REFS);
  const c = searchCause(res.items, 'V_tail');
  expect(c).toMatchObject({
    kind: 'no-crossing',
    data: { direction: { shown: false, reason: { kind: 'table-reach', axis: 'vsb' } } },
  });
  const lines = expectStandard(c);
  expect(lines).toContain('Transistor in needs source-body voltages from 0.9 V to 1.22 V.');
  expect(lines).toContain('Its table holds source-body voltages from 0 V to 0.9 V.');
  expect(lineText(fixOf(c)!).replaceAll(UNIT_SPACE, ' ')).toBe(
    'Load a table of transistor in that holds source-body voltages above 0.9 V.',
  );
  expect(res.verdict?.verdict).toBe('undetermined');
});

describe('the sentences of a proof', () => {
  it('give each reason to the message standard', () => {
    const c = searchCause(runSheet(constrained('V_s + (V_s > 0.4 ? 2 : 3)'), table).items, 'V_s');
    if (c.kind !== 'no-crossing') throw new Error('expected no crossing');
    const at = [0.28125, 0.9] as const;
    const on = { device: 'inr' };
    const reasons: ProofReason[] = [
      ...['', 'inr'].flatMap((device): ProofReason[] => [
        { kind: 'both-ways', at, device, quantity: 'vgs' },
        { kind: 'table-turns', device, quantity: 'gm_id', vgs: at, at: {} },
        { kind: 'table-turns', device, quantity: 'id_w', vgs: at, at: {} },
      ]),
      { kind: 'both-ways', at },
      { kind: 'near-zero', at: 0.9 },
      { kind: 'limit', at },
      { kind: 'root', at },
      { kind: 'jump', form: '>', expr: 'V_s > 0.4' },
      { kind: 'no-rule', form: '^', expr: '2^V_s' },
      { kind: 'no-rule', ...on, quantity: 'cgg' },
      { kind: 'sign', expr: 'V_s - 0.4', values: [-0.4, 0.5] },
      { kind: 'unknown-name', name: 'V_x' },
      { kind: 'table-reach', ...on, axis: 'vsb', asked: [0, 1.2], held: [0, 0.9] },
      { kind: 'table-reach', ...on, axis: 'gm_id', asked: [30, 30], held: [2, 28] },
      { kind: 'table-reach', ...on, axis: 'id_w', asked: [1, 2], held: [3, 4] },
      { kind: 'table-shape', ...on, axis: 'vsb' },
      { kind: 'table-id-not-positive', ...on },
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
          { gap: { why: 'first-step', axis: 'vds', step: 0.05, devices: ['givens'] } },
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
      { kind: 'inner-range', name: 'k' },
      { kind: 'group', members: ['V_s', 'V_x', 'V_y'] },
      { kind: 'earlier', name: 'V_x' },
      { kind: 'block-search', name: 'amp.V_x' },
      { kind: 'block' },
    ];
    for (const reason of reasons) {
      const lines = expectStandard({
        ...c,
        data: { ...c.data, direction: { shown: false, reason } },
      });
      // One reason or more after the sentence that this is no proof.
      expect(lines.indexOf('This is not a proof.'), reason.kind).toBeGreaterThan(0);
      expect(lines.at(-1), reason.kind).not.toBe('This is not a proof.');
      expect(lines.join(' '), reason.kind).not.toMatch(/undefined|NaN/);
    }
  });

  it('says which way the difference moves and whether its size grows or shrinks', () => {
    // The difference rises from below zero: its size shrinks.
    const a = expectStandard(
      searchCause(runSheet(constrained('V_s + vgs', '3 - 0.5*V_s'), table).items, 'V_s'),
    );
    expect(a).toContain(
      'The left side minus the right side only rises with V_s, so its size only shrinks.',
    );
    expect(a).toContain('It is below zero at both ends, so no solution exists.');
    // The right side moves twice as fast as the unknown: nothing is said about its pace.
    const b = expectStandard(
      searchCause(runSheet(constrained('V_s', '5 - 2*V_s - vgs'), table).items, 'V_s'),
    );
    expect(b).toContain(
      'The left side minus the right side only rises with V_s, so its size only shrinks.',
    );
    expect(b.join(' ')).not.toMatch(/more slowly/);
  });

  it('says that a proof on a sheet that declares a simplification is about the full circuit', () => {
    const r = runSheet(
      { ...follower(0.2), simplifications: ['no-channel-length-modulation'] },
      table,
    );
    const c = searchCause(r.items, 'V_s');
    expect(c).toMatchObject({ kind: 'no-solution', data: { direction: { fullCircuit: true } } });
    expect(expectStandard(c)).toContain('This proof is about the full circuit.');
    expect(r.verdict?.verdict).toBe('infeasible');
  });

  it('proves nothing on a sheet that does not determine one design', () => {
    // A second solved param with no range and no wire to read one from is not determined; the
    // search for V_s still proves, and the verdict stays undetermined.
    const doc = follower(0.2);
    const r = runSheet(
      {
        ...doc,
        params: [
          ...doc.params,
          {
            name: 'Z',
            value: 0.5,
            unit: 'V',
            role: 'choice',
            designConstraint: { lhs: 'Z', rhs: '1' },
          } as SheetVar,
        ],
      },
      table,
    );
    expect(searchCause(r.items, 'V_s').kind).toBe('no-solution');
    expect(
      (r.items ?? []).some((i) => i.status === 'failed' && i.cause.kind === 'not-determined'),
    ).toBe(true);
    expect(r.verdict?.verdict).toBe('undetermined');
  });
});

describe('a proof that rests on another node found first', () => {
  it('is proved where that node has one root in the range its wiring allows', () => {
    const r = runSheet(chain(0.75), table);
    expect(r.items?.find((i) => i.kind === 'search' && i.name === 'V_a')?.status).toBe('ok');
    const c = searchCause(r.items, 'V_s');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'rising' } },
    });
    expect(r.verdict?.verdict).toBe('infeasible');
    expectStandard(c);
  });

  it('is not a proof where the other value has a range that the sheet states', () => {
    // The other value k has two solutions, 1 and 3, and each range below holds one of them.
    const doc = (min: number, max: number): SheetDoc => {
      const base = constrained('V_s + vgs', 'V_g - 0.2*(3 - k)');
      const k: SheetVar = {
        name: 'k',
        value: min,
        min,
        max,
        designConstraint: { lhs: '(k - 1)*(k - 3)', rhs: '0' },
      };
      const params = base.params.map((p) => (p.name === 'V_g' ? { ...p, value: 0.6 } : p));
      return { ...base, params: [...params, k] };
    };
    const r = runSheet(doc(0.5, 1.5), table);
    expect(r.values.k).toBeCloseTo(1, 5);
    expect(r.verdict?.verdict).toBe('undetermined');
    const c = searchCause(r.items, 'V_s');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'earlier', name: 'k' } } },
    });
    expectStandard(c);
    const other = runSheet(doc(2.5, 3.5), table);
    expect(other.solve).toEqual({ kind: 'settled' });
    expect(other.values.V_s).toBeGreaterThan(0.1);
  });
});

describe('a pair of node voltages found by a search inside a search', () => {
  it('lands on the root, and both items say how they were found', () => {
    // V_b = 0.1 + 0.2*V_a, so V_a + 0.05 + 0.1*V_a = 0.6 gives V_a = 0.5 and V_b = 0.2.
    const r = runSheet(twoNodes('0.6', '0.2 + 0.4*V_a'), table);
    expect(r.values.V_a).toBeCloseTo(0.5, 6);
    expect(r.values.V_b).toBeCloseTo(0.2, 6);
    const items = (r.items ?? []).filter((i) => i.kind === 'search');
    for (const i of items)
      expect(i).toMatchObject({
        status: 'ok',
        attributes: { kind: 'search', nested: { outer: 'V_a', inner: 'V_b' } },
      });
    expect(describeItem(items[0]).lines).toEqual([
      'V_a and V_b depend on each other.',
      'The engine found them by a search inside a search.',
      'At each value of V_a that it tried, it searched for V_b.',
    ]);
  });

  it.each([
    ['a constant above the relation', '3', '0.2 + 0.4*V_a'],
    ['a constant below it', '-1', '0.2 + 0.4*V_a'],
    // V_a moves the relation up and V_b moves it down, and V_b rises with V_a.
    ['two members that move it opposite ways', 'V_b - 3', '0.2 + 0.4*V_a'],
    // V_b = 0.3 + 0.2*(V_a - 0.45)^2 falls and then rises with V_a.
    ['an inner value that turns back', '3', '0.6 + 0.4*(V_a - 0.45)^2'],
  ])('proves that there is none, with %s', (_, rhs, inner) => {
    const r = runSheet(twoNodes(rhs, inner), table);
    expect(r.verdict?.verdict).toBe('infeasible');
    const c = searchCause(r.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: {
        stage: 'physical',
        nested: { inner: 'V_b' },
        direction: {
          shown: true,
          nested: { inner: 'V_b' },
          outside: [
            { device: 'sa', at: [0, 0.28125] },
            { device: '', at: [0.84375, 0.9] },
          ],
        },
      },
    });
    const lines = expectStandard(c);
    expect(lines).toContain('With V_a from 0 V to 0.281 V, transistor sa is outside its region.');
    expect(lines).toContain('This holds for every value of V_b that solves its own relation.');
    expect(lines).toContain('At each value of V_a that the engine tried, it searched for V_b.');
  });

  it('is not a proof where the inner member has no physical range', () => {
    // `k` is no node voltage, so it is searched in its range on the sheet alone. V_a + V_a/2 is at most
    // 1.35 V, but nothing says that `k` lies in that range.
    const doc = twoNodes('3', '0.6', 'V_a + k');
    const ratio: SheetVar = {
      name: 'k',
      value: 0.5,
      min: 0,
      max: 1,
      designConstraint: { lhs: '2*k', rhs: 'V_a' },
    };
    const r = runSheet({ ...doc, params: [...doc.params, ratio] }, table);
    expect(r.verdict?.verdict).not.toBe('infeasible');
    const c = searchCause(r.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: {
        notProof: 'not-monotonic',
        direction: { shown: false, reason: { kind: 'inner-range', name: 'k' } },
      },
    });
    expect(expectStandard(c)).toContain(
      'k is not the voltage of a node, so the engine has no physical range for it.',
    );
  });
});

describe('a proof that reads a value another search landed on', () => {
  /** A transistor that may be in any region, so none is a reason to leave out a part of the range. */
  const anyRegion = (doc: SheetDoc): SheetDoc =>
    ({ ...doc, givens: { ...doc.givens, region: 'none' } }) as SheetDoc;

  // exp(8*V_b) = 2 + 1e-9*V_a puts V_b near 86.6 mV. The search lands V_b within its tolerance of
  // that root, and the outer relation multiplies the error by `k`. Each constant puts the exact root
  // inside the range: V_a = 0.9 V - 5 µV for k = 100, and V_a = 0.899 V for k = 10000.
  it.each([
    ['100', '9.5643347626242851'],
    ['10000', '867.33297626180661'],
  ])('shows the root of a pair that the search missed, at %s V/V', (k, rhs) => {
    const doc = twoNodes(rhs, '2 + 1e-9*V_a', `V_a + ${k}*V_b`, 'exp(8*V_b)');
    const r = runSheet(anyRegion(doc), table);
    expect(r.verdict?.verdict).not.toBe('infeasible');
    const c = searchCause(r.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'root', at: [0.28125, 0.9] } } },
    });
    const lines = expectStandard(c);
    expect(lines).toContain('The relation has a solution with V_a from 0.281 V to 0.9 V.');
    expect(lines).toContain('The search did not land on it.');
    // In saturation, the transistor of the sheet cannot stand there, with its drain at its source.
    expect(runSheet(doc, table).verdict?.verdict).toBe('infeasible');
  });

  it('is not a proof where the tolerance of a value found before leaves the sign open', () => {
    // exp(8*V_b) = 2 is found alone, before V_a. V_a + 10000*V_b reads it, and the exact root is at
    // V_a = 0.899 V.
    const r = runSheet(twoNodes('867.33297569993164', '2', 'V_a + 10000*V_b', 'exp(8*V_b)'), table);
    expect(r.items?.find((i) => i.kind === 'search' && i.name === 'V_b')?.status).toBe('ok');
    expect(r.verdict?.verdict).not.toBe('infeasible');
    const c = searchCause(r.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'near-zero', at: 0.9 } } },
    });
    expect(expectStandard(c)).toContain(
      'At V_a = 0.9 V, the left side minus the right side is too near zero.',
    );
  });

  it('is a proof only where that value has one root', () => {
    // V_a + V_b is at most 1.8 V, below 3 V, whatever V_b is. Each of these has the root 0.3 V.
    const reads = (l: string, r: string): SheetResult =>
      runSheet(twoNodes('3', r, 'V_a + V_b', l), table);
    expect(searchCause(reads('sqrt(V_b + 0.05)', '0.5').items, 'V_a').kind).toBe('no-solution');
    // This one gives no number below 50 mV, and the transistor under V_b is out of saturation there.
    expect(searchCause(reads('sqrt(V_b - 0.05)', '0.5').items, 'V_a').kind).toBe('no-solution');
    // This one has a second root, 0.6 V.
    const two = reads('V_b < 0.05 ? sqrt(-1) : (V_b - 0.3)*(V_b - 0.6)', '0');
    expect(two.values.V_b).toBeCloseTo(0.6, 5);
    expect(two.verdict?.verdict).not.toBe('infeasible');
    const c = searchCause(two.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'earlier', name: 'V_b' } } },
    });
    expect(expectStandard(c)).toContain(
      'The relation reads V_b, which is not shown to have only one solution.',
    );
  });

  it('still proves a pair with no root where the inner bracket keeps the sign', () => {
    // The same pair with its constant 1 V higher has no root, and the bracket ends say so.
    const r = runSheet(
      twoNodes('868.33297626180661', '2 + 1e-9*V_a', 'V_a + 10000*V_b', 'exp(8*V_b)'),
      table,
    );
    expect(r.verdict?.verdict).toBe('infeasible');
  });

  it('still proves a single search with no root where the bracket keeps the sign', () => {
    const r = runSheet(twoNodes('868.33297569993164', '2', 'V_a + 10000*V_b', 'exp(8*V_b)'), table);
    expect(r.verdict?.verdict).toBe('infeasible');
  });
});
