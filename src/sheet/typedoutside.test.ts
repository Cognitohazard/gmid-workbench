// A value that the designer typed and that lies outside a transistor's table is compared with the
// table before any search. The result names it once, on the sheet that holds it, with the range that
// the tables hold and the length that was meant where only its prefix is missing (typedOutside).

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { describe as describeItem } from './describe';
import { resolveSheetRefs, runSheet, typedOutside, withParams, type TypedOutside } from './index';
import { sheet, REFS } from './library.fixtures';
import type { SheetBlock, SheetDoc, SheetResult } from './types';

/** One device at a typed drain voltage `VD` and a typed length `L_dev`. */
const device = (VD = 0.6): SheetDoc => ({
  title: 'one device',
  polarity: 'n',
  formatVersion: 2,
  nodes: 'none',
  params: [
    { name: 'VD', value: VD, unit: 'V', class: 'independent' },
    { name: 'L_dev', value: 5e-7, unit: 'm' },
  ],
  givens: { L: 'L_dev', gm_id: '12', id: '20u', vds: 'VD', vsb: '0' },
  equations: [],
  checks: [],
});

describe('a typed value outside the table, on a sheet with a search', () => {
  const ekv = ekvTable();
  const HELD = [1.8e-7, 2e-6];
  const OTA = sheet('otas/five-transistor-ota.json');
  const run = (doc: SheetDoc): { res: SheetResult; typed: ReturnType<typeof typedOutside> } => {
    const res = runSheet(doc, ekv, undefined, REFS);
    return { res, typed: typedOutside(resolveSheetRefs(doc, REFS).doc, res) };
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
    // The tail node waits on the transistor of the pair whose gate is at the common mode. The search
    // for it does not run, so it is no failure.
    expect(res.items?.find((i) => i.name === 'V_tail')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'device', path: ['inr'], cause: 'outside-table' }],
    });
    expect(res.solve).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.verdict?.failed.map((f) => [f.kind, ...f.path])).toEqual([
      ['device', 'in'],
      ['device', 'inr'],
    ]);
    expect(errors(res)).toEqual(
      ['in', 'inr'].map(
        (d) =>
          `Transistor ${d} asks for a length of 0.5\u00a0m. The table holds lengths from ` +
          '0.18\u00a0µm to 2\u00a0µm. Change L_in to 0.5\u00a0µm.',
      ),
    );
    // What reads neither the pair nor the tail node keeps its value.
    expect(res.blocks?.find((b) => b.name === 'bias')?.sizing?.ok).toBe(true);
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
      ['L_tail', [], ['bias', 'tail'], '500\u00a0nm'],
      ['L_ld', [], ['ldr', 'ld'], undefined],
    ]);
    const said = errors(res);
    expect(said).toHaveLength(4);
    expect(said[0]).toMatch(/^Transistor bias .* Change L_tail to 500\u00a0nm\.$/);
    expect(said.at(-1)).toMatch(/^Transistor ld .* Change L_ld, or load a table/);
  });

  it('names a value that a block holds itself, and says so in the block’s own list', () => {
    const { res, typed } = run({
      title: 'parent',
      polarity: 'n',
      params: [{ name: 'L_top', value: 0.5, unit: 'm' }],
      equations: [],
      checks: [],
      blocks: [
        { name: 'own', doc: device(1.9) },
        { name: 'set', doc: device(), params: { L_dev: 'L_top' } },
      ],
    });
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
      { param: 'gm_id_tail', quantity: 'gm_id', value: 900, reads: [{ device: 'bias' }] },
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
      const block = (name: string): SheetBlock => ({
        name,
        device: name,
        doc: device(),
        params: { L_dev: 'L_both' },
      });
      const doc: SheetDoc = {
        title: 'two tables',
        polarity: 'n',
        params: [{ name: 'L_both', value: L, unit: 'm' }],
        equations: [],
        checks: [],
        blocks: [block('a'), block('b')],
      };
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
