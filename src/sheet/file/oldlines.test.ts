// The lines of an old sheet as a sheet file says them.

import { describe, expect, it } from 'vitest';
import { linesOf } from '../lines';
import type { SheetDoc } from '../types';
import { asFileLines } from './oldlines';

const sheet = (over: Partial<SheetDoc>): SheetDoc => ({
  formatVersion: 2,
  title: 'pair',
  params: [
    { name: 'VDD', value: 1.8, unit: 'V' },
    { name: 'sign_p', value: 1, convention: 'axis-sign' },
  ],
  equations: [],
  checks: [],
  ...over,
});

describe('the lines of an old sheet', () => {
  it('have what the sheet sets for a value in the small sheet of a transistor', () => {
    const { lines, inside } = asFileLines(
      linesOf(
        sheet({
          blocks: [
            {
              name: 'M1',
              params: { margin: 'V_ov/2', I: 'I_ref' },
              doc: {
                ...sheet({}),
                params: [
                  { name: 'margin', value: 0.1 },
                  { name: 'I', value: 1e-5 },
                  { name: 'gm_id', value: 12 },
                ],
                polarity: 'n',
                givens: { L: '5e-7', id: 'I', gm_id: 'gm_id', vds: '0.5' },
              },
            },
          ],
          equations: [{ name: 'top', expr: 'M1__margin + M1__gm_id/M1__I' }],
        } as unknown as Partial<SheetDoc>),
      ),
    );
    expect([...inside]).toEqual([
      ['M1__margin', 'V_ov/2'],
      ['M1__I', 'I_ref'],
    ]);
    // A transistor of a file has its gm/ID, and no margin.
    expect(lines.equations[0].expr).toBe('(V_ov/2) + M1__gm_id/I_ref');
  });

  it('have each searched value as one to find, with its relation as a requirement', () => {
    const searched = (name: string, rhs: string) => ({
      ...{ name, value: 0.9, min: 0, max: 1.8 },
      designConstraint: { lhs: 'M1__id', rhs },
    });
    const { lines, searched: by } = asFileLines(
      linesOf(
        sheet({
          params: [searched('Va', 'Ia'), searched('Vb', 'Ib'), { name: 'Vc', value: 0.5 }],
        }),
      ),
    );
    expect(lines.fromFile).toBe(true);
    expect(lines.params.map(({ name, open }) => [name, open])).toEqual([
      ['Va', 'find'],
      ['Vb', 'find'],
      ['Vc', undefined],
    ]);
    // Both relations have the same left side.
    expect(lines.required).toEqual({ M1__id: 'Ia', '(M1__id)': 'Ib' });
    expect([...by]).toEqual([
      ['M1__id', 'Va'],
      ['(M1__id)', 'Vb'],
    ]);
  });

  it('have one for each placement, at one operating point and without the sign of the table', () => {
    const at = (d: string) => ({ d, g: 'x', s: 'vdd', b: 'vdd' });
    const { lines } = asFileLines(
      linesOf(
        sheet({
          blocks: [
            {
              name: 'M1',
              nodes: [at('x'), at('y')],
              params: { V: 'sign_p*(VDD - V_x)', I: '1e-5' },
              doc: {
                ...sheet({}),
                params: [
                  { name: 'V', value: 0.5 },
                  { name: 'I', value: 1e-5 },
                ],
                polarity: 'p',
                givens: { L: '5e-7', id: 'I', gm_id: '12', vds: 'V' },
              },
            },
          ],
        } as unknown as Partial<SheetDoc>),
      ),
    );
    const [first, second] = lines.transistors;
    const said = ({ states }: typeof first) =>
      Object.fromEntries(Object.entries(states).map(([q, s]) => [q, s?.written]));
    expect([first.nodes, second.nodes]).toEqual([at('x'), at('y')]);
    expect(said(first)).toMatchObject({ vds: '1*(VDD - V_x)', gm_id: '12' });
    expect(second).toMatchObject({ name: 'M1_2', placed: 'M1' });
    expect(said(second)).toEqual({
      ...{ L: 'M1__L', W: 'M1__W' },
      ...{ vgs: 'M1__vgs', vds: '1*(VDD - V_x)' },
    });
  });
});
