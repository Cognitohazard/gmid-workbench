// A search that finds no crossing over the range the wiring allows is a proof that no solution
// exists only where its relation is shown to move one way across that range. These cases force
// searches to fail on library sheets and on a sheet built for the purpose, on both test devices.

import { describe, expect, it } from 'vitest';
import { evaluateSheet, runSheet } from './index';
import { REFS, sheet, table } from './library.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import { causeMessage, describe as describeItem, standardProblems, textOf } from './describe';
import { heldDocument } from './lines.fixtures';
import { analyzeStructure } from './structure';
import { walkRelation, type WalkInput } from './proof';
import { verdictOf, type Cause, type Item } from './states';
import { withColumns } from '../demo';
import { CONSTANTS } from '../constants';
import { DEVICE_NAMES, META_PUBLISHED } from './types';
import type { DeviceTable } from '../types';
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
  return lines;
}

/** The pair with its tail, its common mode set above what the pair can reach. */
const pairTooHigh = (): SheetDoc =>
  withParams(sheet('otas/differential-pair-tail.json'), { CM_dc: { value: 1.75, max: 1.8 } });

describe.each(DEVICES)('a search forced to fail, on %s', (_, tableOf) => {
  it('is proved on the simplified circuit of the pair with tail, along the input body bias', () => {
    const r = runSheet(simplified(pairTooHigh()), tableOf(), undefined, REFS);
    const c = searchCause(r.simplified?.items, 'V_tail');
    expect(c.kind).toBe('no-solution');
    if (c.kind !== 'no-solution') return;
    expect(c.data.direction).toMatchObject({ shown: true, way: 'rising', strict: true });
    expect(c.data.direction?.shown && c.data.direction.checks).toEqual([
      expect.objectContaining({
        check: 'gm/ID along one bias axis',
        device: 'in',
        quantity: 'vgs',
        moving: { vsb: [0, 0.9] },
      }),
    ]);
    // The verdict of a proof on the simplified circuit stays with its open ruling.
    expect(r.verdict?.verdict).toBe('undetermined');
    const lines = expectStandard(c);
    expect(lines).toContain('CM_in minus CM_dc only rises with V_tail, so its size only shrinks.');
    expect(lines).toContain('It is below zero at both ends, so no solution exists.');
    expect(causeMessage(c)).toMatch(
      /so no solution exists\. Transistor in was checked at \d+ source-body voltages by /,
    );
  });

  it('is not a proof on the full circuit of the pair, and names why', () => {
    const r = runSheet(pairTooHigh(), tableOf(), undefined, REFS);
    const c = searchCause(r.items, 'V_tail');
    expect(c.kind).toBe('no-crossing');
    expect(r.verdict?.verdict).toBe('undetermined');
    if (c.kind !== 'no-crossing') return;
    if (c.data.endsRead)
      // The input device reads the tail node through its drain and its body.
      expect(c.data.direction).toEqual({
        shown: false,
        reason: { kind: 'two-axes', device: 'in', quantity: 'vgs', axes: ['vds', 'vsb'] },
      });
    else expect(c.data.notProof).toBe('end-not-read');
    const lines = expectStandard(c);
    expect(lines).toContain('This is not a proof.');
    if (c.data.endsRead)
      expect(lines).toContain(
        'Declaring no channel-length modulation removes the drain-source voltage, and the simplified circuit can then be proved.',
      );
  });

  it('is not a proof where it reads a node voltage not shown to have one root', () => {
    // The gain-boosted cascode with a low gm/ID on its bias: the search for V_ar has no crossing.
    const doc = withParams(sheet('otas/gain-boosted-cascode-ota.json'), {
      gm_id_cbn: { value: 4.5 },
    });
    const c = searchCause(runSheet(doc, tableOf(), undefined, REFS).items, 'V_ar');
    expect(c.kind).toBe('no-crossing');
    if (c.kind !== 'no-crossing') return;
    if (c.data.endsRead) {
      // V_tail was found in its search range on the sheet, which is not the whole range its
      // wiring allows, so its root is not shown to be the only one.
      expect(c.data.direction).toEqual({
        shown: false,
        reason: { kind: 'earlier', name: 'V_tail' },
      });
      expect(expectStandard(c)).toContain(
        'The relation reads V_tail, which is not shown to have only one solution.',
      );
    } else expect(c.data.notProof).toBe('end-not-read');
  });

  it('is not a proof where a width at a fixed gm/ID moves with the body bias', () => {
    const doc = withParams(sheet('otas/five-transistor-ota.json'), {
      CM_dc: { value: 1.75, max: 1.8 },
    });
    const r = runSheet(simplified(doc), tableOf(), undefined, REFS);
    const c = searchCause(r.simplified?.items, 'V_tail');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: {
        direction: {
          shown: false,
          reason: { kind: 'no-rule', device: 'in', quantity: 'W', moving: ['vsb'] },
        },
      },
    });
    expect(expectStandard(c)).toContain(
      'The engine has no rule for how the width of transistor in moves with V_tail.',
    );
    const full = searchCause(r.items, 'V_tail');
    expect(full.kind).toBe('no-crossing');
    expect(r.verdict?.verdict).toBe('undetermined');
  });

  it('shows a relation that no device reads with no table check', () => {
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
    const s = searchCause(
      runSheet(simplified(doc), tableOf(), undefined, REFS).simplified?.items,
      'V_bp',
    );
    expect(s).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'rising', strict: true, checks: [] } },
    });
    expectStandard(s);
    // On the full circuit the current of the bias device moves with the wire, which is no proof.
    const f = searchCause(runSheet(doc, tableOf(), undefined, REFS).items, 'V_bp');
    expect(f.kind).toBe('no-crossing');
  });
});

// A follower: the sheet's own transistor, sized from a width and a current, with its drain at the
// supply, its gate at V_g and its source on wire out; a second transistor below sinks its current to
// ground. The source voltage is the one unknown, searched over the range the wiring allows.
const sink = {
  title: 'Sink',
  formatVersion: 2,
  polarity: 'n',
  params: [
    { name: 'I_k', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
    { name: 'vgs_k', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
    { name: 'L_k', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
    { name: 'vds_k', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
  ],
  givens: { L: 'L_k', id: 'I_k', vgs: 'vgs_k', vds: 'vds_k', region: 'saturation' },
  equations: [],
  checks: [],
  provides: ['id'],
} as unknown as SheetDoc;

function follower(vg: number, more: Partial<SheetDoc> = {}): SheetDoc {
  return {
    title: 'Follower',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: vg, unit: 'V', role: 'spec' },
      { name: 'V_b', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      { name: 'I_b', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'W_m', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_m', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      {
        name: 'V_s',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: 'V_s + vgs', rhs: 'V_g' },
      },
    ],
    givens: { L: 'L_m', W: 'W_m', id: 'I_b', vds: 'VDD - V_s', vsb: 'V_s', region: 'saturation' },
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'sink',
        doc: sink,
        params: { vgs_k: 'V_b', vds_k: 'V_s' },
        nodes: { d: 'out', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    nodes: { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_b' },
    ...more,
  } as unknown as SheetDoc;
}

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
      data: {
        stage: 'physical',
        direction: {
          shown: true,
          way: 'rising',
          strict: true,
          checks: [
            {
              check: 'stored id',
              device: '',
              quantity: 'vgs',
              moving: { vds: [0, 0.9], vsb: [0, 0.9] },
            },
          ],
        },
      },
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

  it('is not a proof on the realistic device, whose table the device leaves near the top end', () => {
    const r = runSheet(follower(0.2), ekvTable());
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(searchCause(r.items, 'V_s')).toMatchObject({
      kind: 'no-crossing',
      data: { notProof: 'end-not-read' },
    });
  });

  it('reads the body bias at its default where the givens leave it out', () => {
    // The body tied to the source and no body bias given: the table is sliced at vsb = 0, which the
    // check must read too.
    const doc = follower(0.2, {
      nodes: { d: 'vdd', g: 'in', s: 'out', b: 'out' },
    } as Partial<SheetDoc>);
    const { vsb: _vsb, ...givens } = doc.givens as unknown as Record<string, string>;
    const r = runSheet({ ...doc, givens: givens as unknown as SheetDoc['givens'] }, table);
    expect(searchCause(r.items, 'V_s')).toMatchObject({
      kind: 'no-solution',
      data: { direction: { checks: [{ moving: { vds: [0, 0.9] } }] } },
    });
  });

  it('follows a name the sheet binds, though a constant has the same name', () => {
    // An equation named k, after the Boltzmann constant, falls as V_s rises: the relation then has
    // a rising and a falling part, and is not shown, rather than read as rising.
    const doc = follower(0.2, {
      equations: [{ name: 'k', expr: '-0.5*V_s', unit: 'V' }],
    } as Partial<SheetDoc>);
    const solved = {
      ...doc,
      params: doc.params.map((p) =>
        p.name === 'V_s' ? { ...p, designConstraint: { lhs: 'V_s + vgs + k', rhs: 'V_g' } } : p,
      ),
    } as SheetDoc;
    const c = searchCause(runSheet(solved, table).items, 'V_s');
    expect(c.kind).toBe('no-crossing');
    expect(c).toMatchObject({ data: { direction: { shown: false, reason: { kind: 'opposed' } } } });
  });
});

describe('the structure graph a proof walks', () => {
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

describe('a relation the walk cannot follow is not a proof', () => {
  /** The follower with its constraint replaced. */
  const constrained = (lhs: string, more: Partial<SheetDoc> = {}): SheetDoc => {
    const doc = follower(0.2, more);
    return {
      ...doc,
      params: doc.params.map((p) =>
        p.name === 'V_s' ? ({ ...p, designConstraint: { lhs, rhs: 'V_g' } } as SheetVar) : p,
      ),
    };
  };
  /** A column that is 0 everywhere but a 3 V peak at a body bias of 0.45 V: it moves with the
   *  node, and the relation crosses its target on either side of the peak. */
  const bumped = (t: DeviceTable, name: string): DeviceTable => {
    const vsb = t.grid.quantities.get('vsb') as Float64Array;
    const col = Float64Array.from(vsb, (v) => Math.max(0, 3 * (1 - Math.abs(v - 0.45) / 0.1)));
    const out = withColumns(t, { [name]: col });
    return name === 'gds' ? out : { ...out, passthrough: new Set([name]) };
  };

  it('does not take a column the table passes through for a constant', () => {
    const doc = constrained('V_s + vgs - bump');
    const t = bumped(table, 'bump');
    const r = runSheet(doc, t);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(searchCause(r.items, 'V_s')).toMatchObject({
      kind: 'no-crossing',
      data: {
        direction: { shown: false, reason: { kind: 'no-rule', device: '', quantity: 'bump' } },
      },
    });
    // A design exists: a search range on the sheet finds it beside the peak.
    const ranged = withParams(doc, { V_s: { min: 0.2, max: 0.45 } });
    expect(runSheet(ranged, t).items?.find((i) => i.name === 'V_s')?.status).toBe('ok');
  });

  it('does not take a param the sizing writes over for a constant', () => {
    const doc = constrained('V_s + vgs - 1e5*gds');
    const withGds = {
      ...doc,
      params: [
        ...doc.params,
        { name: 'gds', class: 'independent', value: 0, unit: 'S', role: 'spec' } as SheetVar,
      ],
    };
    const r = runSheet(withGds, bumped(table, 'gds'));
    expect(r.verdict?.verdict).not.toBe('infeasible');
    expect(searchCause(r.items, 'V_s')).toMatchObject({
      kind: 'no-crossing',
      data: {
        direction: { shown: false, reason: { kind: 'no-rule', device: '', quantity: 'gds' } },
      },
    });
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

describe('the review fixes', () => {
  const constrained = (lhs: string, rhs: string, more: Partial<SheetDoc> = {}): SheetDoc => {
    const doc = follower(0.2, more);
    return {
      ...doc,
      params: doc.params.map((p) =>
        p.name === 'V_s' ? ({ ...p, designConstraint: { lhs, rhs } } as SheetVar) : p,
      ),
    };
  };

  it('reads gamma at a sized level as the device quantity it is, not as the constant', () => {
    // The only constant names that are also device quantities read from a table, and not table
    // scalars, are these: each binds to the device where the level is sized.
    expect(
      Object.keys(CONSTANTS).filter((k) => DEVICE_NAMES.has(k) && !META_PUBLISHED.has(k)),
    ).toEqual(['gamma']);
    const vsb = table.grid.quantities.get('vsb') as Float64Array;
    const bump = Float64Array.from(vsb, (v) => Math.max(0, 3 * (1 - Math.abs(v - 0.45) / 0.1)));
    const t = withColumns(table, { gamma: bump });
    const doc = constrained('V_s + vgs - gamma', 'V_g');
    const r = runSheet(doc, t);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(searchCause(r.items, 'V_s')).toMatchObject({
      kind: 'no-crossing',
      data: { direction: { shown: false, reason: { kind: 'no-rule', quantity: 'gamma' } } },
    });
    expect(analyzeStructure(doc).relations.find((x) => x.id === 'c:V_s')?.binds).toMatchObject({
      gamma: 'd:gamma',
    });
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

  it('names each part of an opposed difference with its own direction', () => {
    const c = searchCause(runSheet(constrained('V_s', '0.2 + 2*V_s + vgs'), table).items, 'V_s');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: {
        direction: {
          shown: false,
          reason: {
            kind: 'opposed',
            form: 'difference',
            parts: [
              { expr: 'V_s', way: 'rising' },
              { expr: '0.2 + 2 * V_s + vgs', way: 'rising' },
            ],
          },
        },
      },
    });
    expect(expectStandard(c)).toContain('They move V_s - (0.2 + 2 * V_s + vgs) opposite ways.');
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

  it('says why where the engine kept no record of a search', () => {
    const c = searchCause(runSheet(constrained('V_s', '0.2 + 2*V_s + vgs'), table).items, 'V_s');
    if (c.kind !== 'no-crossing') throw new Error('expected no crossing');
    const lines = expectStandard({
      ...c,
      data: { ...c.data, direction: { shown: false, reason: { kind: 'no-record' } } },
    });
    expect(lines).toContain(
      'The engine kept no record of the ends of this search, so it did not check its direction.',
    );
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

// Two followers in a chain: the first puts node a one gate-source voltage below V_g, found over the
// range its wiring allows; the second hangs from node a and puts node s one more below it. Every
// transistor is a block, sized from a width and a current or held by its gate and width.
const nfet = {
  title: 'Transistor',
  formatVersion: 2,
  polarity: 'n',
  params: [
    { name: 'W_t', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
    { name: 'I_t', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
    { name: 'L_t', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
    { name: 'vds_t', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
    { name: 'vsb_t', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
  ],
  givens: { L: 'L_t', W: 'W_t', id: 'I_t', vds: 'vds_t', vsb: 'vsb_t', region: 'saturation' },
  equations: [],
  checks: [],
  provides: ['vgs'],
} as unknown as SheetDoc;

function chain(vg: number): SheetDoc {
  return {
    title: 'Two followers',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: vg, unit: 'V', role: 'spec' },
      { name: 'V_b', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      {
        name: 'V_a',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: 'V_a + ma__vgs', rhs: 'V_g' },
      },
      {
        name: 'V_s',
        value: 0.1,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: 'V_s + mb__vgs', rhs: 'V_a' },
      },
    ],
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'ma',
        doc: nfet,
        params: { vds_t: 'VDD - V_a', vsb_t: 'V_a' },
        nodes: { d: 'vdd', g: 'in', s: 'a', b: 'gnd' },
      },
      {
        name: 'ka',
        doc: sink,
        params: { vgs_k: 'V_b', vds_k: 'V_a' },
        nodes: { d: 'a', g: 'vb', s: 'gnd', b: 'gnd' },
      },
      {
        name: 'mb',
        doc: nfet,
        params: { vds_t: 'VDD - V_s', vsb_t: 'V_s' },
        nodes: { d: 'vdd', g: 'a', s: 's', b: 'gnd' },
      },
      {
        name: 'kb',
        doc: sink,
        params: { vgs_k: 'V_b', vds_k: 'V_s' },
        nodes: { d: 's', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_b' },
  } as unknown as SheetDoc;
}

describe('a proof that rests on another node found first', () => {
  it('is proved where that node was found strictly over the range its wiring allows', () => {
    const r = runSheet(chain(0.75), table);
    expect(r.items?.find((i) => i.kind === 'search' && i.name === 'V_a')?.status).toBe('ok');
    const c = searchCause(r.items, 'V_s');
    expect(c).toMatchObject({
      kind: 'no-solution',
      data: { direction: { shown: true, way: 'rising', strict: true } },
    });
    expect(r.verdict?.verdict).toBe('infeasible');
    expectStandard(c);
  });
});

/** Two source followers, each over its own current sink, so their sources `a` and `b` are node
 *  voltages that the wiring ranges from 0 V to VDD. The constraints couple the two levels
 *  algebraically: `la` = `ca` and `lb` = `cb`, by default V_a + 0.5*V_b = `ca` and 2*V_b = `cb`. With
 *  V_b alone on its side, V_b would be calculated, and only V_a searched. */
function twoNodes(ca: string, cb: string, la = 'V_a + 0.5*V_b', lb = '2*V_b'): SheetDoc {
  const follower: SheetDoc = {
    title: 'Follower',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'W_f', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_f', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      { name: 'I_f', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'vds_f', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
      { name: 'vsb_f', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
    ],
    givens: { L: 'L_f', W: 'W_f', id: 'I_f', vds: 'vds_f', vsb: 'vsb_f', region: 'saturation' },
    equations: [],
    checks: [],
    provides: ['vgs'],
  } as unknown as SheetDoc;
  return {
    title: 'Two nodes',
    formatVersion: 2,
    polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_bias', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      { name: 'I_b', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'W_m', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_m', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      {
        name: 'V_a',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: la, rhs: ca },
      },
      {
        name: 'V_b',
        value: 0.3,
        unit: 'V',
        role: 'choice',
        designConstraint: { lhs: lb, rhs: cb },
      },
    ],
    givens: { L: 'L_m', W: 'W_m', id: 'I_b', vds: 'VDD - V_a', vsb: 'V_a', region: 'saturation' },
    equations: [],
    checks: [],
    blocks: [
      {
        name: 'sa',
        doc: sink,
        params: { vgs_k: 'V_bias', vds_k: 'V_a' },
        nodes: { d: 'a', g: 'vb', s: 'gnd', b: 'gnd' },
      },
      {
        name: 'fb',
        doc: follower,
        params: { W_f: 'W_m', L_f: 'L_m', I_f: 'I_b', vds_f: 'VDD - V_b', vsb_f: 'V_b' },
        nodes: { d: 'vdd', g: 'in', s: 'b', b: 'gnd' },
      },
      {
        name: 'sb',
        doc: sink,
        params: { vgs_k: 'V_bias', vds_k: 'V_b' },
        nodes: { d: 'b', g: 'vb', s: 'gnd', b: 'gnd' },
      },
    ],
    nodes: { d: 'vdd', g: 'in', s: 'a', b: 'gnd' },
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_bias' },
  } as unknown as SheetDoc;
}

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

  it('proves there is none where both relations move one way across the corners of the two ranges', () => {
    // V_a + 0.5*V_b is at most 1.35 V across the two ranges, below 3 V, and the walk shows it: the
    // outer relation rises along the diagonal where both rise, the inner one moves one way along
    // the other diagonal, and it rises strictly in V_b at the high end of V_a.
    for (const [rhs, side] of [
      ['3', 'below'],
      ['-1', 'above'],
    ]) {
      const r = runSheet(twoNodes(rhs, '0.2 + 0.4*V_a'), table);
      expect(r.verdict?.verdict, rhs).toBe('infeasible');
      const c = searchCause(r.items, 'V_a');
      expect(c, rhs).toMatchObject({
        kind: 'no-solution',
        data: {
          stage: 'physical',
          nested: { inner: 'V_b' },
          direction: { shown: true, way: 'rising', nested: { inner: 'V_b' } },
        },
      });
      const lines = expectStandard(c);
      expect(lines).toContain(`It is ${side} zero at both ends, so no solution exists.`);
      expect(lines).toContain('This holds for every value of V_b that solves its own relation.');
      expect(lines).toContain('At each value of V_a that the engine tried, it searched for V_b.');
    }
  });

  it('is not a proof where the two members move the outer relation opposite ways', () => {
    // V_a + 0.5*V_b - (V_b - 3) has no root either, but V_b moves it down as V_a moves it up, and
    // V_b rises with V_a: nothing shows which way it moves along the pair.
    const r = runSheet(twoNodes('V_b - 3', '0.2 + 0.4*V_a'), table);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(searchCause(r.items, 'V_a')).toMatchObject({
      kind: 'no-crossing',
      data: { notProof: 'not-monotonic', direction: { shown: false, reason: { kind: 'opposed' } } },
    });
  });

  it('is not a proof where the inner relation is not shown to move one way', () => {
    // V_b = 0.3 + 0.2*(V_a - 0.45)^2 falls and then rises with V_a, so the inner relation moves
    // one way along neither diagonal of the two ranges, and the outer search says so.
    const r = runSheet(twoNodes('3', '0.6 + 0.4*(V_a - 0.45)^2'), table);
    expect(r.verdict?.verdict).toBe('undetermined');
    const c = searchCause(r.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: {
        direction: {
          shown: false,
          reason: {
            kind: 'nested',
            inner: 'V_b',
            step: 'across',
            why: { kind: 'sign', expr: 'V_a - 0.45' },
          },
        },
      },
    });
    const lines = expectStandard(c);
    expect(lines).toContain(
      'The engine did not show which way the relation of V_b moves across the physical ranges of V_a and V_b.',
    );
    expect(lines).toContain(
      'The engine needs the sign of V_a - 0.45, and it is not the same at both ends.',
    );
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
    expect(searchCause(r.items, 'V_a')).toMatchObject({
      kind: 'no-crossing',
      data: {
        notProof: 'not-monotonic',
        direction: { shown: false, reason: { kind: 'nested', inner: 'k', step: 'range' } },
      },
    });
  });
});

describe('a proof that reads a value another search landed on', () => {
  // exp(8*V_b) = 2 + 1e-9*V_a puts V_b near 86.6 mV. The search lands V_b within its tolerance of
  // that root, and the outer relation multiplies the error by `k`. Each constant puts the exact root
  // inside the range: V_a = 0.9 V - 5 µV for k = 100, and V_a = 0.899 V for k = 10000.
  it.each([
    ['100', '9.5643347626242851'],
    ['10000', '867.33297626180661'],
  ])('reads the outer relation across the inner bracket of a pair, at %s V/V', (k, rhs) => {
    const r = runSheet(twoNodes(rhs, '2 + 1e-9*V_a', `V_a + ${k}*V_b`, 'exp(8*V_b)'), table);
    expect(r.verdict?.verdict).not.toBe('infeasible');
    const c = searchCause(r.items, 'V_a');
    expect(c).toMatchObject({
      kind: 'no-crossing',
      data: {
        notProof: 'not-monotonic',
        direction: { shown: false, reason: { kind: 'landed', name: 'V_b', why: 'tolerance' } },
      },
    });
    expect(expectStandard(c)).toContain(
      'Within that tolerance the relation changes sign, so the engine could not exclude a root.',
    );
  });

  it('reads the relation across the bracket of a param found before it', () => {
    // exp(8*V_b) = 2 is found alone, before V_a. V_a + 10000*V_b reads it, and the exact root is at
    // V_a = 0.899 V.
    const r = runSheet(twoNodes('867.33297569993164', '2', 'V_a + 10000*V_b', 'exp(8*V_b)'), table);
    expect(r.items?.find((i) => i.kind === 'search' && i.name === 'V_b')?.status).toBe('ok');
    expect(r.verdict?.verdict).not.toBe('infeasible');
    expect(searchCause(r.items, 'V_a')).toMatchObject({
      kind: 'no-crossing',
      data: {
        direction: { shown: false, reason: { kind: 'landed', name: 'V_b', why: 'tolerance' } },
      },
    });
  });

  it('is not a proof where that value was searched in from an end that gives no number', () => {
    // V_a + V_b is at most 1.8 V, below 3 V, whatever V_b is. sqrt(V_b + 0.05) reads the whole range
    // that the wiring allows and only rises, so V_b has one root and the proof stands on it.
    const reads = (l: string, r: string): SheetResult =>
      runSheet(twoNodes('3', r, 'V_a + V_b', l), table);
    expect(searchCause(reads('sqrt(V_b + 0.05)', '0.5').items, 'V_a').kind).toBe('no-solution');
    // Each of these gives no number at 0 V. The first has one root. The second has two, 0.3 V and
    // 0.6 V, and the search lands on one of them.
    for (const [l, r, at] of [
      ['sqrt(V_b - 0.05)', '0.5', 0.3],
      ['V_b < 0.05 ? sqrt(-1) : (V_b - 0.3)*(V_b - 0.6)', '0', 0.6],
    ] as [string, string, number][]) {
      const res = reads(l, r);
      expect(res.values.V_b, l).toBeCloseTo(at, 5);
      expect(res.verdict?.verdict, l).not.toBe('infeasible');
      expect(searchCause(res.items, 'V_a'), l).toMatchObject({
        kind: 'no-crossing',
        data: { direction: { shown: false, reason: { kind: 'earlier', name: 'V_b' } } },
      });
    }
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

describe('the walk across more than two evaluations', () => {
  // x + k, with k a typed value that the graph reads as a constant. The two ends read k = 1, and a
  // third evaluation inside the stretch reads k = 2, so something the graph does not see moves k.
  const input = (more: number[]): WalkInput => ({
    relations: [
      {
        id: 'c:x',
        kind: 'constraint',
        level: '',
        about: 'x',
        determines: null,
        reads: ['p:x', 'p:k'],
        expr: 'x + k',
        binds: { x: 'p:x', k: 'p:k' },
      },
      { id: 'v:k', kind: 'value', level: '', about: 'k', determines: 'p:k', reads: ['p:k'] },
    ],
    unknowns: [
      { id: 'p:x', kind: 'param', level: '', name: 'x', solved: true },
      { id: 'p:k', kind: 'param', level: '', name: 'k' },
    ],
    relation: 'c:x',
    unknown: 'p:x',
    values: (id) => (id === 'p:x' ? [0, 1, ...more.map(() => 0.5)] : [1, 1, ...more]),
    level: () => ({ sizing: [] }),
  });

  it('follows a constant that reads the same at every evaluation', () => {
    expect(walkRelation(input([1])).direction).toMatchObject({ shown: true, way: 'rising' });
  });

  it('does not follow a constant that differs at another evaluation', () => {
    expect(walkRelation(input([2])).direction).toEqual({
      shown: false,
      reason: { kind: 'unknown-name', name: 'k' },
    });
  });
});
