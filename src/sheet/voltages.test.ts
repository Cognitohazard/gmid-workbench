// Each node of a netlist has one voltage, and a transistor sits at the differences of its nodes. The
// other voltages that a sheet types are compared with the nodes, and no table is read at them.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { scaleQuantities } from '../demo';
import { runSheet } from './index';
import { REFS, block, relErr, sheet, table } from './library.fixtures';
import { resolvedSheet } from './resolve';
import type { SheetDoc } from './types';

/** A library sheet with other expressions for the params of its block `name`. */
const withPassed = (file: string, name: string, params: Record<string, string>): SheetDoc => {
  const doc = resolvedSheet(sheet(file), REFS).doc;
  return {
    ...doc,
    blocks: doc.blocks?.map((b) =>
      b.name === name ? { ...b, params: { ...b.params, ...params } } : b,
    ),
  };
};

describe('the voltages of a transistor are differences of node voltages', () => {
  it('has the transistor and the resistor on one node, also where a corner check holds the sizes', () => {
    // The drain voltage is typed from the gm/ID that sizes the stage. At the second condition the
    // transistor has another gm/ID, and the node keeps the voltage that the sheet types.
    const weak = scaleQuantities(table, { id: 0.8, gm: 0.7 });
    const [tt, ss] = [
      { corner: 'tt', temp: 27 },
      { corner: 'ss', temp: -40 },
    ];
    const [device] = groupDevices([
      { ...table, id: { device: table.id.device, condition: tt } },
      { ...weak, id: { device: table.id.device, condition: ss } },
    ]);
    const typed = sheet('stages/cs-amp-resistive-load.json');
    // The same voltage on the node itself leaves the one that is typed for the transistor to compare.
    const value = 1.8 - (2 * Math.PI * 10e6 * 2e-12 * 1.25 * 50e3) / 12;
    const imposed: SheetDoc = {
      ...typed,
      params: [...typed.params, { name: 'V_o', value, unit: 'V', class: 'independent' }],
      levels: { ...typed.levels, out: 'V_o' },
    };
    for (const doc of [typed, imposed])
      for (const run of runConditions(doc, device, [tt, ss], () => undefined, REFS, tt)) {
        if (run.state !== 'evaluated') throw new Error(JSON.stringify(run));
        const { nodes, sizing, values, warnings } = run.result;
        const level = nodes!.levels.out.level!;
        expect(level).toBe(sizing!.bias!.vds);
        expect(relErr((values.VDD - level) / values.R_load, sizing!.id)).toBeLessThan(1e-12);
        expect(warnings.filter((w) => w.rule === 'sheet-nodes')).toEqual([]);
      }
  });

  it('sizes a transistor at its nodes, and names both numbers where a typed voltage differs', () => {
    const file = 'stages/cmos-inverter-amp.json';
    const sized = runSheet(sheet(file), table, undefined, REFS);
    const off = runSheet(withPassed(file, 'n', { vds_d: 'V_out + 0.1' }), table);
    expect(block(off, 'n').bias).toEqual(block(sized, 'n').bias);
    expect(off.values).toEqual(sized.values);
    const said = off.warnings.filter((w) => w.rule === 'sheet-nodes').map((w) => w.message);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /The drain-source voltage of transistor n puts node gnd 1\sV below node out\./,
    );
    expect(said[0]).toMatch(/The imposed voltage of node out puts it 0\.9\sV below\./);
  });

  it('answers where a typed voltage that no node needs gives no number, and says that it is not checked', () => {
    const file = 'stages/cmos-inverter-amp.json';
    const sized = runSheet(sheet(file), table, undefined, REFS);
    const left = 'The wiring check leaves out transistor n, because its vds gives no number.';
    for (const [vds_d, said] of [
      ['nosuch', [`${left} The sheet does not define nosuch.`]],
      ['1/0', [left]],
      ['V_out + 0*n__gds', []],
    ] as const) {
      const res = runSheet(withPassed(file, 'n', { vds_d }), table);
      expect([vds_d, res.verdict?.verdict]).toEqual([vds_d, sized.verdict?.verdict]);
      expect(block(res, 'n').bias).toEqual(block(sized, 'n').bias);
      expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
      const nodes = res.warnings.filter((w) => w.rule === 'sheet-nodes');
      expect([vds_d, nodes.map((w) => w.message)]).toEqual([vds_d, said]);
    }
  });

  it('asks for the drain voltage where the sheet types none, before anything that waits on the transistor', () => {
    const doc = resolvedSheet(sheet('mirrors-bias/widlar-current-source.json'), REFS).doc;
    const { vds: _, ...givens } = doc.givens!;
    const errors = runSheet({ ...doc, givens }, table).warnings.filter(
      (w) => w.severity === 'error',
    );
    expect(errors.map((w) => [w.rule, w.location])).toEqual([['sheet-solve', 'I_out']]);
    expect(errors[0].message).toContain('The sheet states no drain-source voltage.');
  });
});
