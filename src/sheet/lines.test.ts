// A block that embeds a sheet of one transistor is read as one line of the sheet that holds it: the
// nodes the transistor sits on and what the designer states about it, in the names of that sheet.
// The file keeps its form. These tests hold what becomes a line, what stays a block, and that both
// give the same transistor. In a sheet file, each transistor is already a line.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { groupDevices } from '../corners';
import { inputRanges } from '../corners/inputrange';
import { foundFor } from '../find';
import { conditionKeyOf } from '../condition';
import { devicePropertySensitivities, evaluateSheet, runSheet, sweepSheet } from './index';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { inSheetNames, olderForm, writtenOf } from './lines.fixtures';
import { linesOf, membersOf, isLine, ownLine, replaceTyped, type LinedSheet } from './lines';
import { REFS, loadLibrary, sheet, table } from './library.fixtures';
import { resolvedSheet } from './resolve';
import { sameStructure } from './types';
import type { SheetBlock, SheetDoc, SheetGivens, SheetVar } from './types';

/** A sheet of one transistor: its current, its gm/ID and its drain voltage are its values. */
const small = (over: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    title: 'one transistor',
    polarity: 'n',
    params: [
      { name: 'Ix', value: 1e-6 },
      { name: 'gx', value: 10 },
      { name: 'vx', value: 0.6 },
    ],
    givens: { L: '0.5e-6', id: 'Ix', gm_id: 'gx', vds: 'vx' },
    equations: [],
    checks: [],
    provides: ['gm', 'id', 'vgs'],
    ...over,
  } satisfies SheetDoc as SheetDoc);

/** A sheet that holds one block `m`. */
const holding = (doc: SheetDoc, block: Partial<SheetBlock> = {}): SheetDoc =>
  olderForm({
    title: 'top',
    polarity: 'n',
    formatVersion: 2,
    nodes: 'none',
    params: [
      { name: 'I_bias', value: 20e-6 },
      { name: 'V_dd', value: 1.2 },
    ],
    equations: [],
    checks: [],
    blocks: [{ name: 'm', doc, ...block }],
  } satisfies SheetDoc as SheetDoc);

const line = (form: LinedSheet, name: string) => {
  const found = form.transistors.find((t) => t.name === name);
  if (!found) throw new Error(`no line ${name}`);
  return found;
};
const isBlock = (doc: SheetDoc): boolean => {
  const form = linesOf(doc);
  return form.transistors.length === 0 && form.blocks.map((b) => b.name).join() === 'm';
};
const exprs = (form: LinedSheet, name: string) =>
  Object.fromEntries(Object.entries(line(form, name).states).map(([k, s]) => [k, s?.expr]));

describe('a block of one transistor as a line of its sheet', () => {
  it('states each quantity in the names of the sheet that holds it', () => {
    const doc = holding(small(), { params: { Ix: 'I_bias/2', vx: 'V_dd - 0.4' } });
    const form = linesOf(doc);
    expect(form.blocks).toEqual([]);
    expect(exprs(form, 'm')).toEqual({
      L: '0.5e-6',
      id: 'I_bias/2',
      gm_id: '10',
      vds: 'V_dd - 0.4',
    });
  });

  it('puts what the sheet sets in brackets inside a larger expression', () => {
    const givens = { L: '0.5e-6', id: '3*Ix', gm_id: 'gx', vds: 'vx - max(Ix, 0)' };
    const form = linesOf(holding(small({ givens }), { params: { Ix: 'I_bias - 1e-6' } }));
    expect(exprs(form, 'm')).toMatchObject({
      id: '3*(I_bias - 1e-6)',
      vds: '(0.6) - max((I_bias - 1e-6), 0)',
    });
  });

  it('keeps the exact value of a number the sheet does not set', () => {
    const value = 0.1 + 0.2;
    const params: SheetVar[] = [
      { name: 'Ix', value: 1.2345678901234567e-7 },
      { name: 'gx', value: 10 },
      { name: 'vx', value },
    ];
    const { id, vds } = exprs(linesOf(holding(small({ params }))), 'm');
    expect(Number(id)).toBe(1.2345678901234567e-7);
    expect(Number(vds)).toBe(value);
  });

  it("makes the sheet's own transistor a line without a name, placed after its blocks", () => {
    const own: SheetGivens = { L: '0.5e-6', id: 'I_bias', gm_id: '12', vds: '0.6' };
    const form = linesOf({ ...holding(small()), givens: own });
    expect(form.transistors.map((t) => t.name)).toEqual(['m', '']);
    expect(ownLine(form)?.states.id).toEqual({ expr: 'I_bias', written: 'I_bias' });
    expect(membersOf(form).map((m) => m.name)).toEqual(['m']);
  });

  it('is diode-connected where its nodes put the gate on the drain', () => {
    const givens = { L: '0.5e-6', id: 'Ix', gm_id: 'gx' };
    const nodes = { d: 'x', g: 'x', s: 'gnd', b: 'gnd' };
    const doc = { ...holding(small({ givens }), { nodes }), nodes: undefined };
    expect(line(linesOf(doc), 'm').diode).toBe(true);
    const res = evaluateSheet(doc, table, undefined, { operatingPoint: true });
    const { vds, vgs } = res.blocks?.[0]?.point ?? {};
    expect(vgs).toBeGreaterThan(0.3);
    expect(vds).toBeCloseTo(vgs, 9);
  });

  it('gives the report of a block, at its place in the file, without a ceiling check', () => {
    const ceiling = {
      id: 'feasible-inversion',
      kind: 'physical',
      lhs: 'gx',
      op: '<=',
      rhs: 'ceiling',
    } as const;
    const first = holding(small({ checks: [ceiling] }), { params: { Ix: 'I_bias' } });
    const doc: SheetDoc = {
      ...first,
      blocks: [
        ...(first.blocks as SheetBlock[]),
        { name: 'n', doc: small(), params: { Ix: 'm__id/4' } },
      ],
    };
    const res = runSheet(doc, table);
    expect(res.blocks?.map((b) => b.name)).toEqual(['m', 'n']);
    expect(res.blocks?.[0]?.checks.map((c) => c.id)).not.toContain('feasible-inversion');
    expect(res.values.n__id).toBeCloseTo(5e-6, 15);
  });

  it('is not sized above the largest gm/ID of its table, and the sheet says so', () => {
    const doc = holding(small(), { params: { gx: '60' } });
    const res = runSheet(doc, table);
    expect(linesOf(doc).blocks).toEqual([]);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.blocks?.[0]).toMatchObject({ name: 'm', verdict: { verdict: 'undetermined' } });
  });
});

describe('a transistor of a sheet file', () => {
  it('is diode-connected where its nodes put the gate on the drain', () => {
    const lines = linesOfFile({
      formatVersion: 3,
      title: 'diode',
      transistors: [
        {
          ...{ name: 'M1', type: 'n', d: 'x', g: 'x', s: 'gnd', b: 'gnd' },
          ...{ L: 0.5e-6, id: 1e-6, gm_id: 10 },
        },
      ],
    });
    expect(line(lines, 'M1').diode).toBe(true);
    const { vds, vgs } = m1Of(
      evaluateSheet(lines, table, undefined, { operatingPoint: true }),
    ).point!;
    expect(vgs).toBeGreaterThan(0.3);
    expect(vds).toBeCloseTo(vgs, 9);
  });

  it('is not sized above the largest gm/ID of its table, and the sheet says so', () => {
    const res = runSheet(
      linesOfFile(oneTransistor({ L: 0.5e-6, id: 1e-6, gm_id: 60, vds: 0.6 })),
      table,
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(m1Of(res)).toMatchObject({ verdict: { verdict: 'undetermined' } });
  });
});

describe('a block that stays a sheet of its own', () => {
  it('reads a quantity of its own table', () => {
    for (const id of ['Ix*T/300', '1e-6*UT/0.0259', 'Ix*w/1e-5']) {
      const doc = holding(small({ givens: { L: '0.5e-6', id, gm_id: 'gx', vds: 'vx' } }));
      expect(isBlock(doc), id).toBe(true);
    }
    const givens = { L: '0.5e-6', id: 'Ix*T/300', gm_id: 'gx', vds: 'vx' };
    const res = runSheet(holding(small({ givens }), { params: { Ix: 'I_bias' } }), table);
    const T = 300.15; // the temperature of the table
    expect(res.values.m__id).toBeCloseTo((20e-6 * T) / 300, 15);
  });

  it('reads another quantity of its own transistor', () => {
    const givens = { L: '0.5e-6', id: 'Ix', gm_id: 'gx', vds: 'gm*1000' };
    expect(isBlock(holding(small({ givens })))).toBe(true);
  });

  it('has a value that the sheet does not set and that is no number', () => {
    const params = small().params.map((p) =>
      p.name === 'Ix' ? { ...p, value: undefined as unknown as number } : p,
    );
    const doc = holding(small({ params }));
    expect(isBlock(doc)).toBe(true);
    const res = runSheet(doc, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.values.m__id).toBeUndefined();
    // The sheet sets the value, so the same block is a line.
    expect(isBlock(holding(small({ params }), { params: { Ix: 'I_bias' } }))).toBe(false);
  });

  it('calculates, checks or solves something', () => {
    const vgs = { id: 'v', kind: 'spec', lhs: 'vgs', op: '<=', rhs: '1' } as const;
    const cases: Partial<SheetDoc>[] = [
      { equations: [{ name: 'gain', expr: 'gm/gds' }] },
      { checks: [vgs] },
      { params: small().params.map((p) => (p.name === 'Ix' ? { ...p, solveFor: 'vgs' } : p)) },
      { blocks: [{ name: 'below', doc: small() }] },
      { formatVersion: 2, nodes: { d: 'd', g: 'g', s: 'gnd', b: 'gnd' } },
    ];
    for (const over of cases)
      expect(isBlock(holding(small(over))), Object.keys(over).join()).toBe(true);
  });
});

describe('the lines of the library', () => {
  const resolved = loadLibrary().map(({ file, doc }) => ({
    file,
    doc: resolvedSheet(doc, REFS).doc,
  }));

  it('reads every embedded sheet of one transistor as a line', () => {
    let lines = 0;
    for (const { file, doc } of loadLibrary()) {
      const form = linesOf(doc);
      const small = (doc.blocks ?? []).filter((b) => b.doc?.givens).map((b) => b.name);
      const named = form.transistors.filter((t) => t.name !== '').map((t) => t.name);
      expect(named, file).toEqual(small);
      lines += named.length;
    }
    expect(lines).toBe(103);
  });

  it('gives each document back without the ceiling checks of its lines', () => {
    const bare = (doc: SheetDoc): unknown => ({
      ...doc,
      blocks: doc.blocks?.map((b) => {
        if (!b.doc) return b;
        const { givens, checks, ...rest } = bare(b.doc) as SheetDoc;
        const { diode: _diode, ...stated } = givens ?? {};
        return {
          ...b,
          doc: {
            ...rest,
            givens: stated,
            checks: checks.filter((c) => c.id !== 'feasible-inversion' || b.ref !== undefined),
          },
        };
      }),
    });
    for (const { file, doc } of resolved) {
      const form = linesOf(doc);
      const { givens: a, ...written } = bare(writtenOf(form)) as SheetDoc;
      const { givens: b, ...file_ } = bare(doc) as SheetDoc;
      expect(written, file).toEqual(file_);
      expect({ ...a, diode: undefined }, file).toEqual({ ...b, diode: undefined });
    }
  });
});

describe('a line with two placements', () => {
  it('is one transistor of the pair, and the shared node carries the current of both', () => {
    const doc = sheet('otas/differential-pair-tail.json');
    const pair = line(linesOf(resolvedSheet(doc, REFS).doc), 'in');
    expect(pair.nodes).toHaveLength(2);
    expect(pair.states.id?.expr).toBe('tail__id/2');
    const res = runSheet(doc, table, undefined, REFS);
    expect(res.values.in__id).toBeCloseTo((res.values.tail__id as number) / 2, 15);
    const atTail = (of: typeof res) => of.nodes?.balance?.find((b) => b.wire === 'tail');
    expect(atTail(res)?.branches.map((b) => b.terminal)).toEqual(['in[0].s', 'in[1].s', 'tail.d']);
    expect(atTail(res)?.residual).toBeCloseTo(0, 15);

    // The balance of the node gives each half its current. Where the line states the whole tail
    // current, that is twice as much, and the check says so.
    const twice: SheetDoc = {
      ...doc,
      blocks: doc.blocks?.map((b) =>
        b.name === 'in' ? { ...b, params: { ...b.params, I_half: 'tail__id' } } : b,
      ),
    };
    const off = runSheet(twice, table, undefined, REFS);
    expect(off.values.in__id).toBe(res.values.in__id);
    expect(off.warnings.map((w) => w.message)).toContainEqual(
      expect.stringMatching(
        /^Transistor in states a drain current of .+, and the other currents at node tail give it .+\. The difference is 100%/,
      ),
    );
  });
});

describe('a line that has no small sheet', () => {
  const at = (path: string) => {
    const lines = linesOf(resolvedSheet(sheet(path), REFS).doc);
    return [lines, inSheetNames(lines)] as const;
  };
  const [ota, inNames] = at('otas/five-transistor-ota.json');
  const [device] = groupDevices([table]);
  const key = conditionKeyOf(table.id);

  it('gives the same values', () => {
    const [small, own] = [ota, inNames].map((s) => runSheet(s, table));
    expect(own.verdict).toEqual(small.verdict);
    expect(own.values).toMatchObject(small.values);
  });

  it('gives the same input range', () => {
    // One table sizes the NMOS and the PMOS transistors here, so it states no channel type.
    const { polarity: _, ...meta } = table.meta;
    const [both] = groupDevices([{ ...table, meta }]);
    const [small, own] = [ota, inNames].map((s) => inputRanges(s, both, key, () => undefined));
    expect(small[0].status).toBe('pass');
    expect(own).toEqual(small);
  });

  it('waits on the search that fails, so a sweep names that search', () => {
    const [small, own] = at('otas/folded-cascode-ota.json').map((s) => {
      const params = s.params.map((p) => (p.name === 'CM_dc' ? { ...p, min: 0, max: 3 } : p));
      const { values, stops } = sweepSheet({ ...s, params }, 'CM_dc', table, 4);
      return { on: Object.fromEntries(values.map((v) => [v.name, v.on])), stops };
    });
    const first = { kind: 'search', name: 'V_tail', cause: 'no-crossing' };
    // The nodes give the drain voltage of inr, in other words than its line.
    expect([small.on.Av?.[0], small.on.inr__gm?.[0]]).toMatchObject([first, first]);
    expect(own.on).toMatchObject(small.on);
    expect(own.stops).toEqual(small.stops);
  });

  it('counts its placements beside what the results owe to its properties', () => {
    const counts = at('otas/differential-pair-tail.json').map((s) =>
      devicePropertySensitivities(s, table)?.columns.map((c) => [c.device, c.key, c.placements]),
    );
    expect(counts[0]).toContainEqual(['in', 'gm', 2]);
    expect(counts[1]).toEqual(counts[0]);
  });

  it('has the lengths that were found for the same circuit', () => {
    const [small, own] = [ota, inNames].map((s) => {
      const params = s.params.map(({ convention: _, ...p }) => p);
      return foundFor({ ...s, params }, device, [key], () => undefined);
    });
    expect(own).toBe(small);
  });
});

describe('a PMOS line whose voltages take the sign of the table', () => {
  it('reads its drain voltage at that sign, whatever the sheet types', () => {
    const doc = sheet('multistage/class-ab-output-monticelli.json');
    const pmos = signedMirrorDemo(table);
    const at = (typed: number) => {
      const signed: SheetDoc = {
        ...doc,
        params: doc.params.map((p) => (p.name === 'p_sign' ? { ...p, value: typed } : p)),
        blocks: doc.blocks?.map((b) => (b.name === 'mp' ? { ...b, device: 'p' } : b)),
      };
      const mp = line(linesOf(signed), 'mp');
      expect(mp).toMatchObject({ polarity: 'p', device: 'p' });
      expect(mp.states.vds?.expr).toBe('p_sign*(VDD - V_out)');
      return runSheet(signed, table, (id) => (id === 'p' ? pmos : undefined), REFS);
    };
    const res = at(1);
    expect(res.values.p_sign).toBe(-1);
    const mp = res.blocks?.find((b) => b.name === 'mp');
    expect(mp?.sizing?.bias?.vds).toBeCloseTo(-0.9, 12);
    expect(mp?.checks.find((c) => c.id === 'region')?.status).toBe('pass');
    expect(at(-1).values).toEqual(res.values);
  });
});

describe('a line in a block that is included by reference', () => {
  it('is sized in the sheet it is written in, and reports below that block', () => {
    const doc = sheet('otas/telescopic-cascode-ota.json');
    const form = linesOf(resolvedSheet(doc, REFS).doc);
    const bias = membersOf(form).find((m) => m.name === 'cbn');
    if (!bias || isLine(bias) || !bias.doc) throw new Error('cbn is a block with a sheet');
    expect(bias.ref).toBe('mirrors-bias/nmos-cascode-bias');
    expect(membersOf(bias.doc).map((m) => [m.name, isLine(m)])).toEqual([['base', true]]);

    const res = runSheet(doc, table, undefined, REFS);
    const report = res.blocks?.find((b) => b.name === 'cbn');
    const base = report?.blocks?.find((b) => b.name === 'base');
    expect(base?.sizing?.ok).toBe(true);
    expect(base?.provides.vgs).toBeGreaterThan(0);
  });
});

describe('when a document is converted', () => {
  it('converts once, and again after a script edits it in place', () => {
    const doc = holding(small(), { params: { Ix: 'I_bias' } });
    expect(linesOf(doc)).toBe(linesOf(doc));
    expect(runSheet(doc, table).values.m__id).toBeCloseTo(20e-6, 15);
    (doc.blocks as SheetBlock[])[0].params = { Ix: 'I_bias/2' };
    expect(exprs(linesOf(doc), 'm').id).toBe('I_bias/2');
    expect(runSheet(doc, table).values.m__id).toBeCloseTo(10e-6, 15);
  });

  it('gives a sample of a sweep the lines of the sheet it is a sample of', () => {
    const doc = holding(small(), { params: { Ix: 'I_bias' } });
    const params = doc.params.map((p) => (p.name === 'I_bias' ? { ...p, value: 1e-6 } : p));
    const sample = { ...doc, params };
    sameStructure(sample, doc);
    expect(linesOf(sample).transistors).toBe(linesOf(doc).transistors);
    expect(linesOf(sample).params[0].value).toBe(1e-6);
  });
});

describe('a statement in the place of a typed value', () => {
  const pair = linesOf(holding(small(), {}));
  const said = { lhs: 'm__vsat', rhs: '0' };
  const withParams = (params: SheetVar[]): LinedSheet => ({ ...pair, params, equations: [] });

  it('opens the value itself where no other statement gives it', () => {
    const { doc, open } = replaceTyped(withParams([{ name: 'CM', value: 1 }]), 'CM', said);
    expect(open).toBe('CM');
    expect(doc.params).toEqual([{ name: 'CM', value: 1, designConstraint: said }]);
    expect(doc.equations).toEqual([]);
  });

  it('opens the value that another statement finds, and gives the typed one from that statement', () => {
    const tail = {
      name: 'V_tail',
      value: 0.4,
      min: 0.1,
      max: 0.8,
      designConstraint: { lhs: 'V_tail + m__vgs', rhs: 'CM' },
    };
    const { doc, open } = replaceTyped(
      withParams([{ name: 'CM', value: 1, unit: 'V' }, tail]),
      'CM',
      said,
    );
    expect(open).toBe('V_tail');
    expect(doc.params).toEqual([{ ...tail, designConstraint: said }]);
    expect(doc.equations).toEqual([{ name: 'CM', expr: 'V_tail + m__vgs', unit: 'V' }]);
  });
});
