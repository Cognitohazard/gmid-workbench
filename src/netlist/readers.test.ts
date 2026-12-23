// The expressions that read a part at a node, by what each terminal of a part belongs to.

import { describe, expect, it } from 'vitest';
import type { SheetDoc } from '../sheet';
import { load, twoStage } from './compare.fixtures';
import type { Terminal } from './compare';
import { equationsAt } from './readers';

const doc = {
  title: 'readers',
  polarity: 'n',
  params: [
    { name: 'I', value: 1e-6, unit: 'A', role: 'spec' },
    { name: 'C_load', value: 1e-12, unit: 'F', role: 'spec' },
  ],
  givens: {},
  blocks: [
    {
      name: 'other',
      doc: {
        title: 'other',
        polarity: 'n',
        params: [],
        givens: {},
        provides: ['gds'],
        equations: [],
        checks: [],
      },
    },
    {
      name: 'm',
      params: { g: '2*other__gds' },
      doc: {
        title: 'm',
        polarity: 'n',
        params: [{ name: 'g', value: 1e-6, unit: 'S', role: 'spec' }],
        givens: {},
        provides: ['gm', 'vgs', 'cdb', 'Rout'],
        equations: [
          { name: 'Rout', expr: '1/gds' },
          { name: 'half', expr: 'Rout/2' },
          { name: 'cin', expr: 'cgg' },
        ],
        checks: [{ id: 'enough', lhs: 'gm_gds', op: '>=', rhs: '10' }],
      },
    },
  ],
  elements: [{ name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'C_load' }],
  equations: [
    { name: 'gain', expr: 'm__gm*m__Rout' },
    { name: 'pole', expr: '1/(C_load + m__cdb)' },
    { name: 'text', expr: 'm__vgs' },
  ],
  checks: [],
} as unknown as SheetDoc;

const at = (part: string, terminal: Terminal | 'end'): string[] =>
  equationsAt(doc, [{ part, terminal }]).direct.map(
    (r) => `${r.kind} ${r.block ? `${r.block}.` : ''}${r.name}`,
  );

describe('the expressions that read a part at a node', () => {
  it('take the output conductance, the current and the junction at a drain', () => {
    expect(at('m', 'd')).toEqual(['value m.Rout', 'check m.enough', 'value pole']);
  });
  it('take the gate capacitances at a gate', () => {
    expect(at('m', 'g')).toEqual(['value m.cin']);
  });
  it('take the value of a component', () => {
    expect(at('CL', 'end')).toEqual(['value pole']);
  });
  it('take the value that another block is given', () => {
    expect(at('other', 'd')).toEqual(['input m.g']);
  });
  it('take nothing at a body, or for a part that no expression reads', () => {
    expect([at('m', 'b'), at('unread', 'd')]).toEqual([[], []]);
  });
  it('count the expressions that read those results in turn', () => {
    // half reads Rout, and gain reads it too.
    expect(equationsAt(doc, [{ part: 'm', terminal: 'd' }]).later).toBe(2);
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
    // The gain and the bandwidth read Rout and not the parts, so they are only counted.
    expect(names).not.toContain('GBW');
  });
  it('names what reads the compensation capacitor', () => {
    const { doc: two } = twoStage();
    expect(equationsAt(two, [{ part: 'Cc', terminal: 'end' }]).direct).toEqual([]);
  });
});
