// The structure gate: before a sheet is evaluated, its structural analysis must show that its
// statements determine one design. What a problem touches, and what reads it, is withheld; the
// rest is evaluated. Each case is a small sheet whose structure can be read off by eye.

import { describe, expect, it } from 'vitest';
import type { DeviceTable } from '../types';
import { evaluateSheet } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { describe as describeItem } from './describe';
import { loadLibrary, REFS, sheet, table } from './library.fixtures';
import { structureGates } from './gate';
import type { FileParam, FileSheet } from './file';
import { amplifier, linesOfFile, oneTransistor, sought } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { analyzeStructure, treeOf } from './structure';
import { heldDocument, heldShape, olderForm } from './lines.fixtures';
import { resolvedSheet } from './resolve';
import type { Item } from './states';
import type { SheetDoc, SheetResult } from './types';

const item = (res: SheetResult, name: string): Item | undefined =>
  res.items?.find((i) => i.name === name && !i.path.length);
/** The item of the transistor M1. */
const deviceItem = (res: SheetResult): Item | undefined =>
  res.items?.find((i) => i.kind === 'device' && i.path.join() === 'M1');
const sheetItem = (res: SheetResult): Item | undefined =>
  res.items?.find((i) => i.kind === 'sheet' && !i.path.length);

type Equations = FileSheet['equations'];
/** A sheet of one typed param `a` and the equations and checks given. */
const algebraFile = (equations: Equations, checks: FileSheet['checks'] = []): FileSheet => ({
  formatVersion: 3,
  title: 'algebra',
  params: [{ name: 'a', owner: 'choice', value: 1 }],
  equations,
  checks,
});
const algebra = (equations: Equations, checks?: FileSheet['checks']): LinedSheet =>
  linesOfFile(algebraFile(equations, checks));

const B: FileParam = { name: 'b', owner: 'choice', value: 2 };
const STATES = { L: 0.5e-6, id: 1e-6, gm_id: 10 };
/** A sheet that sizes one transistor M1 at a typed current and gm/ID, with the equations given. */
const sized = (equations: Equations, params: FileParam[] = []): LinedSheet =>
  linesOfFile(oneTransistor({ ...STATES, vds: 0.6 }, { params: [B, ...params], equations }));

/** The same transistor on nodes, and a value V to find that is required to be a name that nothing
 *  defines. */
const unknown: FileSheet = {
  formatVersion: 3,
  title: 'unknown',
  params: [B, sought('V', 0, 1)],
  imposed: { d: 0.6, g: 'find' },
  transistors: [{ name: 'M1', type: 'n', d: 'd', g: 'g', s: 'gnd', b: 'gnd', ...STATES }],
  required: { V: 'nope' },
  equations: [{ name: 'vv', expr: 'V*2' }],
};

/** The older form of `algebra`. */
const olderAlgebra = (equations: SheetDoc['equations'], params: SheetDoc['params']): SheetDoc =>
  olderForm({ title: 'algebra', polarity: 'n', params, equations, checks: [] });
/** The older form of `sized`, whose transistor is the sheet's own. */
const olderSized = (equations: SheetDoc['equations'], params: SheetDoc['params'] = []): SheetDoc =>
  olderForm({
    title: 'sized',
    polarity: 'n',
    formatVersion: 2,
    nodes: 'none',
    params: [{ name: 'b', value: 2 }, ...params],
    givens: { L: '0.5e-6', id: '1e-6', gm_id: '10', vds: '0.6' },
    equations,
    checks: [],
  });

describe('the structure gate', () => {
  it('withholds an equation that reads a name nothing defines, and what reads it, and evaluates the rest', () => {
    const res = evaluateSheet(
      algebra(
        [
          { name: 'x', expr: 'a + nope' },
          { name: 'y', expr: 'x*2' },
          { name: 'z', expr: 'a*3' },
        ],
        [
          { id: 'cz', kind: 'critical', lhs: 'z', op: '>=', rhs: 1 },
          { id: 'cy', kind: 'critical', lhs: 'y', op: '>=', rhs: 1 },
        ],
      ),
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(item(res, 'x')).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: {
          why: 'unresolved',
          names: ['nope'],
          structure: [
            {
              why: 'unresolved',
              names: ['nope'],
              relations: ['x'],
              fix: 'Define nope, or change x.',
            },
          ],
        },
      },
    });
    expect(item(res, 'y')).toMatchObject({ status: 'withheld', on: [{ name: 'x' }] });
    expect(item(res, 'cy')).toMatchObject({ status: 'withheld' });
    // What the problem does not touch is evaluated, and the design stands.
    expect(res.values.z).toBe(3);
    expect(item(res, 'cz')?.status).toBe('ok');
    expect(sheetItem(res)?.status).toBe('ok');
    expect(res.withheld).toEqual({ x: '', y: '' });
    expect(res.warnings.filter((w) => w.rule === 'sheet-structure').map((w) => w.message)).toEqual([
      'Nothing defines nope, which x reads. Define nope, or change x.',
    ]);
    // Nothing else says the name is not defined: the gate's finding is the one.
    expect(res.warnings.filter((w) => w.rule === 'sheet-undeclared')).toEqual([]);
    // The finding's fix, as the text module gives it beside its lines.
    expect(describeItem(item(res, 'x') as Item).fixText).toBe('Define nope, or change x.');
  });

  it('reads a pass-through column as a quantity of the device, where the table carries it', () => {
    const id = table.grid.quantities.get('id') as Float64Array;
    const carrying: DeviceTable = {
      ...table,
      grid: {
        ...table.grid,
        quantities: new Map([...table.grid.quantities, ['xcol', id.map((v) => v * 2)]]),
      },
      passthrough: new Set(['xcol']),
    };
    const doc = sized([
      { name: 'x2', expr: 'M1.xcol*b' },
      { name: 'bb', expr: 'b*2' },
    ]);
    const on = runSheet(doc, carrying);
    expect(on.verdict?.verdict).toBe('feasible');
    expect(Number.isFinite(on.values.x2)).toBe(true);
    expect(on.structure).toBeUndefined();
    // On a table without the column the name resolves to nothing.
    const off = runSheet(doc, table);
    expect(off.verdict?.verdict).toBe('undetermined');
    expect(item(off, 'x2')).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'unresolved', names: ['M1__xcol'] } },
    });
    expect(off.values.bb).toBe(4);
    expect(deviceItem(off)?.status).toBe('ok');
  });

  it('reads a column under the name the sizing gives it, and no other', () => {
    // A column named like a constant is in scope only as table__<name>; any other column only
    // under its own name.
    const id = table.grid.quantities.get('id') as Float64Array;
    const withK: DeviceTable = {
      ...table,
      grid: {
        ...table.grid,
        quantities: new Map([
          ...table.grid.quantities,
          ['k', id.map((v) => v * 3)],
          ['xcol', id.map((v) => v * 2)],
        ]),
      },
      passthrough: new Set(['k', 'xcol']),
    };
    const affixed = runSheet(olderSized([{ name: 'kk', expr: 'table__k*b' }]), withK);
    expect(affixed.structure).toBeUndefined();
    expect(Number.isFinite(affixed.values.kk)).toBe(true);
    // A sheet file reads it under the same name, as a quantity of the transistor.
    const ofM1 = runSheet(sized([{ name: 'kk', expr: 'M1.table.k*b' }]), withK);
    expect(ofM1.structure).toBeUndefined();
    expect(ofM1.values.kk).toBe(affixed.values.kk);
    const notAffixed = runSheet(olderSized([{ name: 'xx', expr: 'table__xcol*b' }]), withK);
    expect(item(notAffixed, 'xx')).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'unresolved', names: ['table__xcol'] } },
    });
  });

  it('reads a column whose name the sheet already uses under its affixed name, as the sizing does', () => {
    // The sheet has a param called xcol, so the sizing puts the column of that name in scope as
    // table__xcol; the gate reads it there too, and under its own name the param.
    const id = table.grid.quantities.get('id') as Float64Array;
    const carrying: DeviceTable = {
      ...table,
      grid: {
        ...table.grid,
        quantities: new Map([...table.grid.quantities, ['xcol', id.map((v) => v * 2)]]),
      },
      passthrough: new Set(['xcol']),
    };
    const own = runSheet(
      olderSized([{ name: 'both', expr: 'table__xcol*xcol' }], [{ name: 'xcol', value: 3 }]),
      carrying,
    );
    expect(own.structure).toBeUndefined();
    expect(Number.isFinite(own.values.both)).toBe(true);
    const ofM1 = runSheet(
      sized(
        [{ name: 'both', expr: 'M1.xcol*xcol' }],
        [{ name: 'xcol', owner: 'choice', value: 3 }],
      ),
      carrying,
    );
    expect(ofM1.structure).toBeUndefined();
    expect(ofM1.values.both).toBe(own.values.both);
  });

  it('withholds equations that define each other, naming the loop', () => {
    const res = evaluateSheet(
      algebra([
        { name: 'p', expr: 'q + 1' },
        { name: 'q', expr: 'p*2' },
        { name: 'r', expr: 'p + a' },
        { name: 'z', expr: 'a*3' },
      ]),
    );
    expect(res.verdict?.verdict).toBe('undetermined');
    for (const n of ['p', 'q'])
      expect(item(res, n)).toMatchObject({
        status: 'failed',
        cause: {
          kind: 'not-determined',
          data: { why: 'cycle', structure: [{ why: 'cycle', names: ['p', 'q'] }] },
        },
      });
    expect(item(res, 'r')?.status).toBe('withheld');
    expect(res.values.z).toBe(3);
    expect(res.warnings.find((w) => w.rule === 'sheet-structure')?.message).toBe(
      'p and q are defined in terms of each other. Give p or q a value, or let a constraint solve one of them.',
    );
  });

  it.each<[string, string, Equations]>([
    [
      'the other',
      'q',
      [
        { name: 'p', expr: 'q' },
        { name: 'q', expr: 'p' },
      ],
    ],
    ['itself', 'p', [{ name: 'p', expr: 'p' }]],
    [
      'one that is the name of itself',
      'q',
      [
        { name: 'p', expr: 'q' },
        { name: 'q', expr: 'q' },
      ],
    ],
  ])('withholds a requirement on an equation that is only the name of %s', (_, last, equations) => {
    // A circuit with a range end, because a sized design follows the names in a requirement.
    const checks = [{ id: 'least', kind: 'critical', lhs: 'p', op: '>=', rhs: 1 }];
    const res = runSheet(linesOfFile(amplifier({ equations, checks })), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(item(res, last)?.status).toBe('failed');
    expect(item(res, 'least')?.status).toBe('withheld');
  });

  it('withholds a solved param whose relation reads a name nothing defines, before any search', () => {
    // V would be searched against a relation nothing evaluates; it is not determined instead, and
    // nothing is searched. The device and the rest are evaluated.
    const res = runSheet(linesOfFile(unknown), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(sheetItem(res)).toMatchObject({
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: {
          why: 'unresolved',
          names: ['V'],
          structure: [{ why: 'unresolved', names: ['nope'], relations: ['V'] }],
        },
      },
    });
    expect(item(res, 'V')).toMatchObject({ status: 'withheld', on: [{ kind: 'sheet' }] });
    expect(item(res, 'vv')?.status).toBe('withheld');
    expect(deviceItem(res)?.status).toBe('ok');
    expect(res.values.b).toBe(2);
    expect(res.solve?.kind).toBe('not-settled');
  });

  it('reads the same at a range end, whose evaluation is gated on its own', () => {
    // The problem is confined to an equation: the design stands, so the end is run, and its
    // evaluation finds the same problem.
    const doc = linesOfFile(
      oneTransistor(
        { ...STATES, vds: 0.6 },
        {
          params: [{ name: 'b', owner: 'spec', value: 2, operatingRange: { max: 3 } }],
          equations: [
            { name: 'ghost', expr: 'nope*2' },
            { name: 'bb', expr: 'b*2' },
          ],
          checks: [{ id: 'c', kind: 'critical', lhs: 'bb', op: '>=', rhs: 1 }],
        },
      ),
    );
    const res = evaluateSheet(doc, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    const end = res.rangeEnds!.find((e) => e.name === 'b=hi')!;
    expect(end.verdict?.verdict).toBe('undetermined');
    expect(end.items?.find((i) => i.name === 'ghost')).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'unresolved' } },
    });
    expect(end.checks.find((c) => c.id === 'c')?.lhsValue).toBe(6);
  });

  it('is the root of what follows from it, and no block is blamed for it', () => {
    const res = runSheet(linesOfFile(unknown), table);
    const root = res.warnings.find((w) => w.rule === 'sheet-solve');
    expect(root?.cause).toBeUndefined();
    expect(res.warnings.some((w) => /block whose outputs/.test(w.message))).toBe(false);
    // The voltages and the open values of all blocks are found together. So the problem is one of the
    // whole design, and the finding names the block.
    const parent = linesOfFile({
      formatVersion: 3,
      title: 'parent',
      blocks: [{ name: 'kid', ref: 'kid', ports: {} }],
      sheets: [{ name: 'kid', sheet: { ...unknown, provides: ['vv'] } }],
      equations: [{ name: 'y', expr: 'kid.vv*2' }],
    });
    const up = runSheet(parent, table);
    const said = up.warnings.filter((w) => w.severity === 'error');
    expect(said.map((w) => w.cause)).toEqual([undefined]);
    expect(said[0].message).toMatch(/^Nothing defines nope, which V of kid reads\./);
    expect(up.withheld).toMatchObject({ kid__vv: '', y: '' });
  });

  it("withholds in the parent what a block's gate withholds, on that block", () => {
    const kid = { ...algebraFile([{ name: 'x', expr: 'a + nope' }]), provides: ['x'] };
    const parent = linesOfFile({
      formatVersion: 3,
      title: 'parent',
      blocks: [{ name: 'kid', ref: 'kid' }],
      sheets: [{ name: 'kid', sheet: kid }],
      equations: [{ name: 'y', expr: 'kid.x*2' }],
    });
    const res = evaluateSheet(parent);
    expect(res.withheld?.kid__x).toBe('kid');
    expect(item(res, 'y')?.status).toBe('withheld');
    // What the parent cannot read follows from the block, as for any output a block withholds, so it
    // is no finding of its own.
    expect(res.withheld?.y).toBe('kid');
    expect(res.warnings.filter((w) => w.rule === 'sheet-undeclared')).toEqual([]);
  });

  it('keeps its finding on the equations it is about beside a failure of something else', () => {
    // The sheet's own item fails for a half-written constraint on Z; the loop p, q is still the
    // loop's, and fixing Z would not fix it.
    const res = evaluateSheet(
      olderAlgebra(
        [
          { name: 'p', expr: 'q + 1' },
          { name: 'q', expr: 'p*2' },
        ],
        [
          { name: 'a', value: 1 },
          { name: 'Z', value: 0, min: 0, max: 1, designConstraint: { lhs: 'Z' } as never },
        ],
      ),
    );
    expect(sheetItem(res)?.status).toBe('failed');
    for (const n of ['p', 'q'])
      expect(item(res, n)).toMatchObject({
        status: 'failed',
        cause: { kind: 'not-determined', data: { why: 'cycle' } },
      });
  });

  it('withholds a solved param whose relation does not move with it, before any search', () => {
    // With gm/ID fixed, the gate-source voltage does not depend on the current: the relation of I
    // reads the device, which validation's whole-device reading takes to read I, but no quantity
    // it reads moves with I. Nothing determines I.
    const doc = olderForm({
      title: 'current',
      polarity: 'n',
      formatVersion: 2,
      nodes: 'none',
      params: [
        {
          name: 'I',
          value: 1e-5,
          min: 1e-6,
          max: 1e-4,
          designConstraint: { lhs: 'vgs', rhs: '0.5' },
        },
      ],
      givens: { L: '1e-6', gm_id: '12', id: 'I', vds: '0.9' },
      equations: [],
      checks: [],
    } as SheetDoc);
    const res = runSheet(doc, table);
    expect(res.verdict?.verdict).toBe('undetermined');
    // The finding is on the item of I, and no search of I ran.
    expect(item(res, 'I')).toMatchObject({
      kind: 'search',
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: {
          why: 'under',
          structure: [
            {
              why: 'under',
              names: ['I'],
              relations: ['I'],
              fix: 'Give I a relation that moves with it, or type its value.',
            },
          ],
        },
      },
    });
    expect(sheetItem(res)?.status).toBe('ok');
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve').map((w) => w.message)).toEqual([
      'Nothing determines I, since no relation moves with it. Give I a relation that moves with ' +
        'it, or type its value.',
    ]);
  });

  it('leaves to validation a relation that does not read its param, and reports it once', () => {
    const doc = olderAlgebra(
      [],
      [
        { name: 'x', value: 0, min: 0, max: 1, designConstraint: { lhs: 'q', rhs: '2' } },
        { name: 'q', value: 1 },
      ],
    );
    const res = runSheet(doc);
    expect(res.structure).toBeUndefined();
    // Every error is about x, and there is exactly one: validation's refusal, which the solve
    // repeats word for word and the result keeps once.
    const errors = res.warnings.filter((w) => w.severity === 'error');
    expect(errors.map((w) => w.message)).toEqual([
      'Nothing determines x, since no relation moves with it. Give x a relation that moves with ' +
        'it, or type its value.',
    ]);
    // x was not searched: no search reads the same value everywhere and reports that.
    expect(
      res.items?.some(
        (i) =>
          i.status === 'failed' &&
          ['no-solution', 'no-crossing', 'none-in-range'].includes(i.cause.kind),
      ),
    ).toBe(false);
    expect(res.verdict?.verdict).toBe('undetermined');
    // One failed item, x's own, in the verdict too.
    expect(res.verdict?.failed.map((f) => [f.kind, f.name, f.cause.kind])).toEqual([
      ['search', 'x', 'not-determined'],
    ]);
    // The engine refuses it in the same words, on the same item, when evaluated without validation.
    const bare = evaluateSheet(doc);
    expect(bare.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual(
      errors.map((w) => w.message),
    );
    expect(bare.items?.map((i) => [i.kind, i.name, i.status])).toEqual(
      res.items?.map((i) => [i.kind, i.name, i.status]),
    );
    // Two such params: each refused once, on its own item.
    const two: SheetDoc = {
      ...doc,
      params: [
        { name: 'x', value: 0, min: 0, max: 1, designConstraint: { lhs: 'q', rhs: '2' } },
        { name: 'y', value: 0, min: 0, max: 1, designConstraint: { lhs: 'q', rhs: '3' } },
        { name: 'q', value: 1 },
      ],
    };
    for (const r of [runSheet(two), evaluateSheet(two)]) {
      expect(
        r.warnings.filter((w) => w.severity === 'error').map((w) => w.message.slice(0, 20)),
      ).toEqual(['Nothing determines x', 'Nothing determines y']);
      expect(r.verdict?.failed.map((f) => [f.kind, f.name])).toEqual([
        ['search', 'x'],
        ['search', 'y'],
      ]);
    }
  });

  it('leaves such a param out of the simplified circuit, whose outcome stands without it', () => {
    // The telescopic OTA solved on its simplified circuit, with and without a solved param whose
    // relation reads only VDD. The simplified circuit neither searches it nor reports it, so the
    // full circuit keeps its starting values, and the param is refused once, by the full circuit.
    const ota = sheet('otas/telescopic-cascode-ota.json');
    const simplified = { ...ota, simplifications: ['no-channel-length-modulation'] } as SheetDoc;
    const withZz: SheetDoc = olderForm({
      ...simplified,
      params: [
        ...simplified.params,
        { name: 'zz', value: 0.5, min: 0, max: 1, designConstraint: { lhs: 'VDD', rhs: '2' } },
      ],
    });
    const base = runSheet(simplified, table, undefined, REFS);
    const res = runSheet(withZz, table, undefined, REFS);
    expect(base.simplified?.outcome).toBe('found');
    expect(res.simplified?.outcome).toBe('found');
    expect(res.simplified?.values).toEqual(base.simplified?.values);
    expect(res.simplified?.items.some((i) => i.name === 'zz')).toBe(false);
    expect(res.simplified?.order).toEqual(base.simplified?.order);
    // zz is refused once, on its own item, by the full circuit; the verdict is the base sheet's.
    expect(
      res.items
        ?.filter((i) => i.name === 'zz')
        .map((i) => [i.kind, i.status, i.status === 'failed' && i.cause.kind]),
    ).toEqual([['search', 'failed', 'not-determined']]);
    expect(res.verdict?.verdict).toBe(base.verdict?.verdict);
    expect(
      res.warnings.filter(
        (w) => w.severity === 'error' && w.message.startsWith('Nothing determines zz'),
      ),
    ).toHaveLength(1);
  });

  it('takes an imposed param as a value: what reads it is evaluated', () => {
    const doc = (equations: Equations): LinedSheet =>
      linesOfFile({ ...unknown, required: { V: 0.5 }, equations });
    const direct = evaluateSheet(doc([{ name: 'y', expr: 'V*2' }]), table, undefined, {
      imposed: { V: 3 },
    });
    expect(direct.values.y).toBe(6);
    expect(direct.withheld).toBeUndefined();
    expect(direct.structure).toBeUndefined();
    const through = evaluateSheet(
      doc([
        { name: 'z', expr: 'V + 1' },
        { name: 'y', expr: 'z*2' },
      ]),
      table,
      undefined,
      { imposed: { V: 3 } },
    );
    expect(through.values.y).toBe(8);
    expect(through.withheld).toBeUndefined();
  });

  it('finds at a range end a problem only the sized design has', () => {
    // gm/ID is solved against the gate-source voltage. At the design point the voltage reads the
    // gm/ID the device is placed by; held, the device keeps its width and current, its voltage no
    // longer reads gm/ID, and nothing determines G there. Validation reads the sheet as written,
    // where G is determined, so the gate reports it at the end.
    const doc = olderForm({
      title: 'held only',
      polarity: 'n',
      formatVersion: 2,
      nodes: 'none',
      params: [
        { name: 'b', value: 0.9, min: 0.8, max: 1, class: 'independent' },
        { name: 'G', value: 12, min: 5, max: 20, designConstraint: { lhs: 'vgs', rhs: '0.5' } },
      ],
      givens: { L: '1e-6', gm_id: 'G', id: '1e-6', vds: 'b' },
      equations: [{ name: 'gg', expr: 'G*2' }],
      checks: [],
      operatingRange: [{ name: 'hi', set: { b: '1' } }],
    } as unknown as SheetDoc);
    const res = runSheet(doc, table);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.structure).toBeUndefined();
    const [end] = res.rangeEnds ?? [];
    expect(end.verdict?.verdict).toBe('undetermined');
    expect(end.items?.find((i) => i.kind === 'search' && i.name === 'G')).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'under', structure: [{ names: ['G'] }] } },
    });
    expect(end.items?.find((i) => i.name === 'gg')?.status).toBe('withheld');
    // The shape that validation reads before a run has the same problem as the held design.
    const held = analyzeStructure(heldDocument(doc, res).doc);
    const shape = analyzeStructure(heldShape(doc));
    expect({ over: held.over, under: held.under }).toEqual({
      over: shape.over,
      under: shape.under,
    });
    expect(held.under).toEqual(['p:G']);
  });

  it('withholds what reads an unknown that something outside the graph leaves without a value', () => {
    const { graph } = treeOf(
      algebra([
        { name: 'x', expr: 'a + 1' },
        { name: 'y', expr: 'x*2' },
        { name: 'z', expr: 'a*3' },
      ]),
    );
    const from = { level: 'bias.', name: 'Q1' };
    const { levels, withheld } = structureGates(graph, { without: new Map([['e:x', from]]) });
    // The part has a finding of its own, so the sheet has none.
    expect(levels.size).toBe(0);
    expect([...withheld]).toEqual([
      ['e:x', from],
      ['e:y', from],
    ]);
  });

  it('gives a script the result the app gets', () => {
    const doc = algebra([
      { name: 'x', expr: 'a + nope' },
      { name: 'z', expr: 'a*3' },
    ]);
    const a = evaluateSheet(doc);
    const b = runSheet(doc);
    expect(b.verdict).toEqual(a.verdict);
    expect(b.items).toEqual(a.items);
    expect(b.values).toEqual(a.values);
    expect(b.withheld).toEqual(a.withheld);
  });

  it('finds nothing on any library sheet, at the design point or held', () => {
    for (const { file, doc } of loadLibrary()) {
      const read = resolvedSheet(doc, REFS).doc;
      for (const d of [read, heldShape(read)]) {
        const r = analyzeStructure(d);
        expect(
          { over: r.over, under: r.under, cycles: r.cycles, unresolved: r.unresolved },
          file,
        ).toEqual({ over: [], under: [], cycles: [], unresolved: [] });
      }
    }
    for (const { file, doc } of loadLibrary()) {
      const res = runSheet(doc, table, undefined, REFS);
      expect(res.structure, file).toBeUndefined();
      for (const e of res.rangeEnds ?? []) expect(e.items?.some(gated), file).toBe(false);
    }
  });
});

/** Whether an item failed with a cause of the structure gate. */
const gated = (i: Item): boolean =>
  i.status === 'failed' &&
  i.cause.kind === 'not-determined' &&
  ['over', 'under', 'cycle', 'unresolved'].includes(i.cause.data.why);
