// A search that finds no solution over the range that the wiring allows proves that none exists only
// where every part of that range is shown to hold none. In each part, the relation keeps one sign, or
// moves one way with the same sign at both ends, or a transistor is outside the region that its line
// requires. These cases force searches to fail on library sheets and on small sheets.

import { describe, expect, it } from 'vitest';
import { runSheet } from './index';
import { REFS, sheet, table, wideTable } from './library.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import { describe as describeItem, fixOf, lineText, standardProblems, textOf } from './describe';
import type { FileTransistor } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import { chain, constrained, follower, twoNodes } from './followers.fixtures';
import { analyzeStructure } from './structure';
import type { ProofReason } from './proof';
import { type Cause, type Item } from './states';
import { verdictOf } from './verdict';
import { withColumns } from '../demo';
import { CONSTANTS } from '../constants';
import { DEVICE_NAMES, META_PUBLISHED } from './types';
import type { DeviceTable } from '../types';
import { UNIT_SPACE } from '../units';
import type { SheetDoc, SheetResult, SheetVar } from './types';
import { columnOf } from '../read';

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

describe('a full circuit proved to have no solution', () => {
  it('reads infeasible, and says that the difference is never zero', () => {
    // With the gate higher there is a solution, and the search finds it.
    const found = runSheet(follower(0.6), table);
    expect(found.items?.find((i) => i.kind === 'search' && i.name === 'V(out)')?.status).toBe('ok');
    const r = runSheet(follower(0.2), table);
    expect(r.verdict?.verdict).toBe('infeasible');
    const c = searchCause(r.items, 'V(out)');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { stage: 'physical', direction: { shown: true, way: 'falling' } },
    });
    expect(expectStandard(c)).toEqual([
      'No V(out) meets V(out) = V(in) − V_GS of transistor M1.',
      'It is closest at V(out) = 0 V, where M1 needs a V_GS of 0.447 V and gets 0.2 V.',
      'It searched from 0 V to 0.9 V, all that node out can take.',
      'The difference is never zero in this range, so no solution exists.',
    ]);
  });

  it('leaves out the part of the range where a transistor is outside its region', () => {
    // On the realistic device, the follower has no size near the top end, where its drain is at its
    // source. It is out of saturation there, so no design that satisfies the sheet has V(out) there.
    const r = runSheet(follower(0.2), ekvTable());
    expect(r.verdict?.verdict).toBe('infeasible');
    const c = searchCause(r.items, 'V(out)');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, outside: [{ device: 'M1', at: [0.84375, 0.9] }] } },
    });
    const lines = expectStandard(c);
    expect(lines).toContain(
      'With V(out) from 0.844 V to 0.9 V, transistor M1 is outside its region.',
    );
    expect(lines).toContain(
      'In the rest of the range, the difference is never zero, so no solution exists.',
    );
    // A follower that may be in any region has no such part. Its width is known, so the currents alone show
    // that no V(out) is left.
    const free = runSheet(follower(0.2, {}, { region: 'none' }), ekvTable());
    expect(free.verdict?.verdict).toBe('infeasible');
    const { data } = searchCause(free.items, 'V(out)');
    expect(data).toMatchObject({ direction: { shown: true, checks: [] } });
    expect(data).not.toHaveProperty('direction.outside');
  });

  it('reads a body bias of zero where the body is on the source', () => {
    const r = runSheet(follower(0.2, {}, { b: 'out' }), table);
    expect(searchCause(r.items, 'V(out)')).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'falling' } },
    });
  });

  it('follows a name the sheet binds, though a constant has the same name', () => {
    // An equation named k, after the Boltzmann constant. Its fall takes back the rise of the rest, so
    // the relation both rises and falls, and it never meets the required value.
    const doc = constrained('V(in) + k', 0.2, {
      equations: [{ name: 'k', expr: '-1.2*V(out)', unit: 'V' }],
    });
    const c = searchCause(runSheet(doc, table).items, 'V(out)');
    expect(c).toMatchObject({ kind: 'no-solution', data: { direction: { shown: true } } });
    if (c.kind === 'no-solution')
      expect(c.data.direction?.shown && c.data.direction.way).toBeUndefined();
    expect(expectStandard(c)).toContain(
      'The difference is never zero in this range, so no solution exists.',
    );
  });
});

describe('the structure graph of a circuit', () => {
  it('keeps each relation expression and what each name in it stands for', () => {
    const r = analyzeStructure(follower(0.2));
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

  it('reads each transistor with the quantities that the caller gives it', () => {
    const r = analyzeStructure(follower(0.2), {
      givensAt: (path, g) => (path === 'M2.' ? { ...g, vds: undefined, diode: true } : g),
    });
    expect(r.relations.find((x) => x.id === 'g:M2.diode')).toMatchObject({ kind: 'diode' });
    expect(r.relations.find((x) => x.id === 'g:M1.vds')).toMatchObject({ kind: 'given' });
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
    expect(r.values['V(out)']).toBeGreaterThan(0.35);
    expect(r.values['V(out)']).toBeLessThan(0.45);
  });

  it('has the constant names that are also device quantities, and not table scalars', () => {
    expect(
      Object.keys(CONSTANTS).filter((k) => DEVICE_NAMES.has(k) && !META_PUBLISHED.has(k)),
    ).toEqual(['gamma']);
    expect(
      analyzeStructure(constrained('V(in) + M1.gamma')).relations.find((x) => x.id === 'n:in')
        ?.binds,
    ).toMatchObject({ M1__gamma: 'd:M1.gamma' });
  });
});

describe('a search that proves nothing', () => {
  it('says where the relation can jump', () => {
    const c = searchCause(
      runSheet(constrained('V(in) + (V(out) > 0.4 ? 0 : 0.001)'), table).items,
      'V(out)',
    );
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'jump', form: '>' } } },
    });
    expect(expectStandard(c)).toHaveLength(3);
  });

  it('proves nothing inside a block with an open width, whose inputs its parent may still be finding', () => {
    // The follower of the tests above, with its gate at 0.2 V, as a block.
    const inBlock = (sizes: object): SheetResult => {
      const M1 = { ...wired('M1', 'n', 'vdd in out gnd'), L: 5e-7, id: 2e-5, ...sizes };
      const M2 = { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7 };
      const ports = ['vdd', 'in', 'vb'];
      const transistors = [M1, M2] as FileTransistor[];
      return runSheet(
        linesOfFile({
          formatVersion: 3,
          title: 'Parent',
          imposed: { vdd: 0.9, in: 0.2, vb: 0.7 },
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
    const open = inBlock({ gm_id: 10 });
    expect(open.verdict?.verdict).toBe('undetermined');
    expect(causeOf(open)).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'block' } } },
    });
    // With known sizes, the currents of the whole circuit show it.
    const sized = inBlock({ W: 1e-5 });
    expect(sized.verdict?.verdict).toBe('infeasible');
    expect(causeOf(sized)).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true } },
    });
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
  it('give each reason to the message standard, in the words for a sheet of the older form', () => {
    const c = searchCause(
      runSheet(constrained('V(out) + (V(out) > 0.4 ? 2 : 3)'), table).items,
      'V(out)',
    );
    if (c.kind !== 'no-crossing') throw new Error('expected no crossing');
    // The words for a sheet file name the law, and they leave out why a search proves nothing.
    const { law: _law, ...relation } = c.data.relation;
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
        data: { ...c.data, relation, direction: { shown: false, reason } },
      });
      // One reason or more after the sentence that this is no proof.
      expect(lines.indexOf('This is not a proof.'), reason.kind).toBeGreaterThan(0);
      expect(lines.at(-1), reason.kind).not.toBe('This is not a proof.');
      expect(lines.join(' '), reason.kind).not.toMatch(/undefined|NaN/);
    }
  });

  it('says that a relation both of whose sides move is never met', () => {
    for (const [left, right] of [
      ['V(in)', '3 - 0.5*V(out)'],
      ['V(out)', '5 - 2*V(out) - M1.vgs'],
    ]) {
      const c = searchCause(runSheet(constrained(left, right), table).items, 'V(out)');
      expect(c).toMatchObject({
        kind: 'no-solution',
        data: { direction: { shown: true, way: 'rising' } },
      });
      expect(expectStandard(c)[0]).toBe(`No V(out) meets ${left} = ${right}.`);
    }
  });

  it('marks a proof on a sheet that declares a simplification as one of the full circuit', () => {
    const r = runSheet(follower(0.2, { simplifications: ['no-channel-length-modulation'] }), table);
    const c = searchCause(r.items, 'V(out)');
    expect(c).toMatchObject({ kind: 'no-solution', data: { direction: { fullCircuit: true } } });
    expect(r.verdict?.verdict).toBe('infeasible');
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
    expect(r.verdict?.verdict).toBe('infeasible');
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

describe('a pair of node voltages found by a search inside a search', () => {
  it('lands on the root, and both items say how they were found', () => {
    // V(a) = 0.5 V and V(b) = 0.2 V give 0.29 V² on one side, and 0.44 V² on each side of the other.
    const r = runSheet(
      twoNodes({ 'V(a)^2 + V(b)^2': 0.29, '2*V(b) + V(b)^2': '0.24 + 0.8*V(a)^2' }),
      table,
    );
    expect(r.values['V(a)']).toBeCloseTo(0.5, 6);
    expect(r.values['V(b)']).toBeCloseTo(0.2, 6);
    const items = (r.items ?? []).filter((i) => i.kind === 'search');
    expect(items).toHaveLength(2);
    for (const i of items)
      expect(i).toMatchObject({
        status: 'ok',
        attributes: { kind: 'search', nested: { outer: 'V(a)', inner: 'V(b)' } },
      });
    expect(describeItem(items[0]).lines).toEqual([
      'V(a) and V(b) depend on each other.',
      'The engine found them by a search inside a search.',
      'At each value of V(a) that it tried, it searched for V(b).',
    ]);
  });

  it.each([
    ['a constant above the relation', 'V(a)^2 + 0.1*V(b)^2', 3],
    ['a constant below it', 'V(a)^2 + 0.1*V(b)^2', -1],
    // V(a) moves the relation up and V(b) moves it down, and V(b) rises with V(a).
    ['two members that move it opposite ways', 'V(a)^2 - 0.1*V(b)^2', -3],
  ])('proves that there is none, with %s', (_, left, right) => {
    const r = runSheet(twoNodes({ [left]: right, '2*V(b) + V(b)^2': '0.24 + 0.08*V(a)^2' }), table);
    expect(r.verdict?.verdict).toBe('infeasible');
    const c = searchCause(r.items, 'V(b)');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: {
        stage: 'physical',
        nested: { inner: 'V(a)' },
        direction: {
          shown: true,
          nested: { inner: 'V(a)' },
          outside: [
            { device: 'M4', at: [0, 0.28125] },
            { device: 'M3', at: [0.84375, 0.9] },
          ],
        },
      },
    });
    const lines = expectStandard(c);
    expect(lines).toContain('With V(b) from 0 V to 0.281 V, transistor M4 is outside its region.');
    expect(lines).toContain(
      'V(b) and V(a) depend on each other, so each try of V(b) takes a whole search for V(a).',
    );
  });
});

describe('a pair of a node voltage and a value with a typed range', () => {
  // k is no node voltage, so nothing but the typed range limits it. A pair that has no solution up to
  // k = 1 has one at k = 1.38, so the smaller range must not read as a proof.
  const pair = (max: number) =>
    runSheet(
      constrained('V(in) + V(out)^2 + k^2', 3.2, {
        params: [sought('k', 0, max)],
        required: { 'k + k^3': '8*V(out) + 0.1*V(out)^2' },
      }),
      table,
    );

  it('is not proved to have no solution', () => {
    const r = pair(1);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(r.items?.find((i) => i.name === 'V(out)')).toMatchObject({
      cause: {
        kind: 'no-crossing',
        data: { direction: { shown: false, reason: { kind: 'inner-range', name: 'k' } } },
      },
    });
  });

  it('is found where the range holds the solution', () => {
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
      expect(near(10000, right, other).verdict?.verdict).toBe('infeasible');
    },
  );

  it.each(['sqrt(V(b) + 0.05)', 'sqrt(V(b) - 0.05)'])(
    'is proved to have no value where the sum of the two is above the supply twice, with %s',
    (left) => {
      // V(a) + V(b) is at most 1.8 V, below 3 V, whatever V(b) is.
      const r = runSheet(twoNodes({ 'V(a) + V(b)': 3, [left]: 0.5 }), table);
      expect(searchCause(r.items, 'V(a)').kind).toBe('no-solution');
      expect(r.verdict?.verdict).toBe('infeasible');
    },
  );
});
