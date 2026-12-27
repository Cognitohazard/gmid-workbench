// A value that the designer typed and that lies outside a transistor's table is compared with the
// table before any search. The result names it once, on the sheet that holds it, with the range that
// the tables hold and the length that was meant where only its prefix is missing (typedOutside).

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { describe as describeItem } from './describe';
import { runSheet, typedOutside, withParams, type TypedOutside } from './index';
import { block, sheet } from './library.fixtures';
import type { FileBlock, FileSheet } from './file';
import { linesOfFile, linesOnTables, oneTransistor } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import type { SheetResult } from './types';

/** One transistor at a typed drain voltage `VD` and a typed length `L_dev`. */
const device = (VD = 0.6): FileSheet =>
  oneTransistor(
    { L: 'L_dev', gm_id: 12, id: '20u', vds: 'VD', vsb: 0 },
    {
      params: [
        { name: 'VD', owner: 'spec', value: VD, unit: 'V' },
        { name: 'L_dev', owner: 'choice', value: 5e-7, unit: 'm' },
      ],
    },
  );

describe('a typed value outside the table, on a sheet with a search', () => {
  const ekv = ekvTable();
  const HELD = [1.8e-7, 2e-6];
  // Every case is at the design point, so the ends of the common-mode range are left out.
  const OTA = { ...sheet('otas/five-transistor-ota.json'), operatingAxes: [] };
  const run = (doc: LinedSheet): { res: SheetResult; typed: ReturnType<typeof typedOutside> } => {
    const res = runSheet(doc, ekv);
    return { res, typed: typedOutside(doc, res) };
  };
  const errors = (res: SheetResult): string[] =>
    res.warnings.flatMap((w) => (w.severity === 'error' ? [w.message] : []));

  it('names the typed length, its table and the length that was meant, and searches nothing', () => {
    const { res, typed } = run(withParams(OTA, { L_in: 0.5 }));
    expect(typed).toEqual([
      {
        path: [],
        param: 'L_in',
        quantity: 'l',
        value: 0.5,
        reads: [
          { device: 'in', held: HELD },
          { device: 'inr', held: HELD },
        ],
        held: HELD,
        meant: { value: 5e-7, text: '0.5\u00a0µm' },
      },
    ]);
    // The tail node waits on the pair. The search for it does not run, so it is no failure.
    expect(res.items?.find((i) => i.name === 'V(tail)')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'transistor', path: [], name: 'in', cause: 'outside-table' }],
    });
    expect(res.solve).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.verdict?.failed.map((f) => [f.kind, ...f.path, f.name])).toEqual([
      ['transistor', 'in'],
      ['transistor', 'inr'],
    ]);
    expect(errors(res)).toEqual(
      ['in', 'inr'].map(
        (d) =>
          `Transistor ${d} asks for a length of 0.5\u00a0m. The table holds lengths from ` +
          '0.18\u00a0µm to 2\u00a0µm. Change L_in to 0.5\u00a0µm.',
      ),
    );
    // What reads neither the pair nor the tail node keeps its value.
    expect(block(res, 'bias.ref').ok).toBe(true);
  });

  it('gives the sheet its design again at the length that was meant', () => {
    const { typed } = run(withParams(OTA, { L_in: 0.5 }));
    const { res } = run(withParams(OTA, { L_in: typed[0].meant!.value }));
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values).toEqual(run(withParams(OTA, { L_in: 5e-7 })).res.values);
  });

  it('names each typed value once, on the sheet that holds it', () => {
    // The bias reference reads L_tail through a param of its own, and the tail through another.
    const { res, typed } = run(withParams(OTA, { L_tail: 500, L_ld: 5e-6 }));
    expect(
      typed.map((t) => [t.param, t.path, t.reads.map((r) => r.device), t.meant?.text]),
    ).toEqual([
      ['L_tail', [], ['bias.ref', 'tail'], '500\u00a0nm'],
      ['L_ld', [], ['ldr', 'ld'], undefined],
    ]);
    const said = errors(res);
    expect(said).toHaveLength(4);
    expect(said[0]).toMatch(/^Transistor bias\.ref .* Change L_tail to 500\u00a0nm\.$/);
    expect(said.at(-1)).toMatch(/^Transistor ld .* Change L_ld, or load a table/);
  });

  it('names a value that a block holds itself, and says so in the block’s own list', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'parent',
      params: [{ name: 'L_top', owner: 'choice', value: 0.5, unit: 'm' }],
      blocks: [
        { name: 'own', ref: 'own' },
        { name: 'set', ref: 'set', params: { L_dev: 'L_top' } },
      ],
      sheets: [
        { name: 'own', sheet: device(1.9) },
        { name: 'set', sheet: device() },
      ],
    });
    const res = runSheet(doc, ekv);
    const typed = typedOutside(doc, res);
    expect(typed.map((t) => [t.path, t.param, t.quantity, t.value])).toEqual([
      [['own'], 'VD', 'vds', 1.9],
      [[], 'L_top', 'l', 0.5],
    ]);
    expect(errors(res)).toEqual([
      expect.stringMatching(/Change VD in block own, or load a table/),
      expect.stringMatching(/Change L_top to 0\.5\u00a0µm\.$/),
    ]);
    // The block's own list reads the value where the block stands: in the sheet that holds it.
    const { items = [] } = res.blocks!.find((b) => b.name === 'set')!;
    const failed = items.find((i) => i.status === 'failed')!;
    expect(describeItem(failed, [], { list: items }).fixText).toBe(
      'Change L_top in a parent sheet to 0.5\u00a0µm.',
    );
  });

  it('names a gm/ID that the table does not reach', () => {
    const { typed } = run(withParams(OTA, { gm_id_tail: 900 }));
    expect(typed).toMatchObject([
      { param: 'gm_id_tail', quantity: 'gm_id', value: 900, reads: [{ device: 'bias.ref' }] },
    ]);
    expect(typed[0].meant).toBeUndefined();
  });

  it('names no entry for a voltage between two nodes, but searches nothing on top of it', () => {
    const { res, typed } = run(withParams(OTA, { V_out_dc: 900 }));
    expect(typed).toEqual([]);
    expect(res.solve).toBeUndefined();
    expect(errors(res)).toEqual([
      expect.stringMatching(/Change the voltage of node vdd or of node out, or load a table/),
    ]);
  });

  it('proposes a length only where every table that reads the value holds it', () => {
    const at = (...lengths: number[]) =>
      generateDemoDevice({
        lengths,
        vds: { min: 0, max: 1.2, step: 0.1 },
        vsb: { min: 0, max: 0.4, step: 0.2 },
      });
    /** One typed length that a transistor on each of two tables reads. */
    const read = (L: number, a: DeviceTable, b: DeviceTable): TypedOutside => {
      const block = (name: string): FileBlock => ({
        ...{ name, ref: 'one' },
        params: { L_dev: 'L_both' },
      });
      const doc = linesOnTables(
        {
          formatVersion: 3,
          title: 'two tables',
          params: [{ name: 'L_both', owner: 'choice', value: L, unit: 'm' }],
          blocks: [block('a'), block('b')],
          sheets: [{ name: 'one', sheet: device() }],
        },
        { 'a.M1': 'a', 'b.M1': 'b' },
      );
      return typedOutside(
        doc,
        runSheet(doc, a, (name) => (name === 'a' ? a : b)),
      )[0];
    };
    const n = at(1.5e-7, 1e-6);
    const p = at(3e-7, 2e-6);
    expect(read(0.5, n, p)).toMatchObject({
      held: [3e-7, 1e-6],
      meant: { value: 5e-7 },
    });
    expect(read(0.2, n, p).meant).toBeUndefined();
    const apart = read(0.5, n, at(2e-6, 4e-6));
    expect(apart.reads).toHaveLength(2);
    expect(apart.held).toBeUndefined();
    expect(apart.meant).toBeUndefined();
  });
});
