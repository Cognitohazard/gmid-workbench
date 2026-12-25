// Each node of a netlist has one voltage, and a transistor sits at the differences of its nodes. The
// other voltages that a sheet types are compared with the nodes, and no table is read at them.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { scaleQuantities } from '../demo';
import { runSheet } from './index';
import { REFS, block, relErr, sheet, table } from './library.fixtures';
import { olderForm } from './lines.fixtures';
import { resolvedSheet } from './resolve';
import type { SheetDoc } from './types';

/** A library sheet with other expressions for the params of its block `name`. */
const withPassed = (file: string, name: string, params: Record<string, string>): SheetDoc => {
  const doc = resolvedSheet(sheet(file), REFS).doc;
  return olderForm({
    ...doc,
    blocks: doc.blocks?.map((b) =>
      b.name === name ? { ...b, params: { ...b.params, ...params } } : b,
    ),
  });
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
    expect(said[0]).toMatch(
      /^The wiring does not close\. The sizes follow the nodes, not the typed voltage\. /,
    );
    expect(said[0]).not.toContain('changes the current');
  });

  it('says that the sizes are of different circuits only where a sizing gives a V_GS its nodes do not have', () => {
    const inverter = resolvedSheet(sheet('stages/cmos-inverter-amp.json'), REFS).doc;
    const doc: SheetDoc = { ...inverter, levels: { ...inverter.levels, in: '0.65' } };
    const said = runSheet(doc, table)
      .warnings.map((w) => w.message)
      .filter((m) => m.startsWith('The wiring does not close'));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /^The wiring does not close, so the sizes do not belong to one circuit\. /,
    );
  });

  it('names the nodes to change where the voltage between them is outside the table', () => {
    // Block p types its gate-source voltage from the one of transistor n. Its nodes are 1.3 V apart,
    // so another typed value does not move the transistor.
    const inverter = resolvedSheet(sheet('stages/cmos-inverter-amp.json'), REFS).doc;
    const doc: SheetDoc = { ...inverter, levels: { ...inverter.levels, in: '0.5' } };
    const [error] = runSheet(doc, table).warnings.filter((w) => w.severity === 'error');
    expect(error.message).toMatch(/^Transistor p asks for a gate-source voltage of 1\.3\sV\./);
    expect(error.message).toContain(
      'Change the voltage of node vdd or of node in, or load a table',
    );
  });

  it('sizes a transistor at the body voltage of its nodes where the sheet types none, with nothing to compare', () => {
    const doc = resolvedSheet(sheet('stages/source-degenerated-cs-amp.json'), REFS).doc;
    const { vsb: _, ...givens } = doc.givens!;
    const [typed, left] = [doc, { ...doc, givens }].map((d) => runSheet(olderForm(d), table));
    expect(typed.sizing!.bias!.vsb).toBeGreaterThan(0.01);
    expect(left.sizing).toEqual(typed.sizing);
    expect(left.nodes!.state).toBe('checked-clean');
    expect(left.nodes!.dof.bound).toBe(0);
  });

  it('finds a node that is stated twice where the value that the tool solves cancels', () => {
    const doc = resolvedSheet(sheet('mirrors-bias/degenerated-current-mirror.json'), REFS).doc;
    // The mirror misses its current error on this device, so the target is wider here. The verdict
    // then rests on the node only.
    const params = doc.params!.map((p) => (p.name === 'err_target' ? { ...p, value: 0.1 } : p));
    const twice = runSheet({ ...doc, params, levels: { ...doc.levels, out: '0.4' } }, table);
    expect(twice.verdict?.verdict).toBe('undetermined');
    expect(twice.warnings.map((w) => w.message).join(' ')).toContain(
      'close the loop, and no value that the tool solves can make them agree.',
    );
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
    const errors = runSheet(olderForm({ ...doc, givens }), table).warnings.filter(
      (w) => w.severity === 'error',
    );
    expect(errors.map((w) => [w.rule, w.location])).toEqual([['sheet-solve', 'I_out']]);
    expect(errors[0].message).toContain('The sheet states no drain-source voltage.');
  });
});
