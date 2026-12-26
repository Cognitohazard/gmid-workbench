// The expressions that read a part at a node, by what each terminal of a part belongs to.

import { describe, expect, it } from 'vitest';
import { linesOfFile } from '../sheet/file/file.fixtures';
import { load, twoStage } from './compare.fixtures';
import type { Terminal } from './compare';
import { equationsAt } from './readers';

const doc = linesOfFile({
  formatVersion: 3,
  title: 'readers',
  params: [{ name: 'C_load', owner: 'spec', value: 1e-12, unit: 'F' }],
  ports: ['vdd', 'in'],
  sheets: [
    {
      name: 'stage',
      sheet: {
        formatVersion: 3,
        title: 'stage',
        params: [{ name: 'g', label: 'load', owner: 'spec', value: 1e-6, unit: 'S' }],
        ports: ['d', 'g'],
        transistors: [
          {
            name: 'M1',
            type: 'n',
            d: 'd',
            g: 'g',
            s: 'gnd',
            b: 'gnd',
            L: 5e-7,
            id: 1e-5,
            gm_id: 12,
          },
        ],
        equations: [
          { name: 'Rout', expr: '1/M1.gds' },
          { name: 'half', expr: 'Rout/2' },
          { name: 'cin', expr: 'M1.cgg' },
        ],
        checks: [{ id: 'enough', kind: 'critical', lhs: 'M1.gm_gds', op: '>=', rhs: 10 }],
        provides: ['M1.gm', 'M1.vgs', 'M1.cdb', 'Rout'],
      },
    },
  ],
  transistors: [
    { name: 'other', type: 'p', d: 'out', g: 'out', s: 'vdd', b: 'vdd', L: 5e-7, gm_id: 10 },
  ],
  blocks: [{ name: 'm', ref: 'stage', ports: { d: 'out', g: 'in' }, params: { g: '2*other.gds' } }],
  elements: [{ name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'C_load' }],
  equations: [
    { name: 'gain', expr: 'm.M1.gm*m.Rout' },
    { name: 'pole', expr: '1/(C_load + m.M1.cdb)' },
    { name: 'text', expr: 'm.M1.vgs' },
  ],
});

const at = (part: string, terminal: Terminal | 'end'): string[] =>
  equationsAt(doc, [{ part, terminal }]).direct.map(
    (r) => `${r.kind} ${r.block ? `${r.block}.` : ''}${r.name}`,
  );

describe('the expressions that read a part at a node', () => {
  it('take the output conductance, the current and the junction at a drain', () => {
    expect(at('m.M1', 'd')).toEqual(['value m.Rout', 'check m.enough', 'value pole']);
  });
  it('take the gate capacitances at a gate', () => {
    expect(at('m.M1', 'g')).toEqual(['value m.cin']);
  });
  it('take the value of a component', () => {
    expect(at('CL', 'end')).toEqual(['value pole']);
  });
  it('take the value that another block is given', () => {
    expect(at('other', 'd')).toEqual(['input m.g']);
    // The screen shows the label of a value, so it is given beside the name.
    const [given] = equationsAt(doc, [{ part: 'other', terminal: 'd' }]).direct;
    expect(given.label).toBe('load');
  });
  it('take nothing at a body, or for a part that no expression reads', () => {
    expect([at('m.M1', 'b'), at('unread', 'd')]).toEqual([[], []]);
  });
  it('count the expressions that read those results in turn', () => {
    // half reads Rout, and gain reads it too.
    expect(equationsAt(doc, [{ part: 'm.M1', terminal: 'd' }]).later).toBe(2);
  });
});

describe('the library', () => {
  it('names what reads the output of the 5T OTA', () => {
    const five = load('otas/five-transistor-ota.json');
    const names = equationsAt(five.doc, [
      { part: 'in', terminal: 'd' },
      { part: 'ld', terminal: 'd' },
      { part: 'CL', terminal: 'end' },
    ]).direct.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['Rout', 'p_out', 'SR', 'vos']));
    // The output pole reads the parts through C(out), the capacitance of the node. The gain and the
    // bandwidth read Rout and not the parts, so they are only counted.
    expect(names).not.toContain('GBW');
  });
  it('names what reads the compensation capacitor', () => {
    const { doc: two } = twoStage();
    const { direct } = equationsAt(two, [{ part: 'Cc', terminal: 'end' }]);
    // C1 and C2 read it through the capacitances of its two nodes. The phase margin reads it for the zero
    // that the nulling resistor leaves at a corner.
    expect(direct.map((r) => r.name)).toEqual(['C1', 'C2', 'Cf', 'p3', 'PM', 'SR', 'z_rhp']);
  });
});
