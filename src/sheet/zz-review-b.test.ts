import { describe, it } from 'vitest';
import { runSheet } from './index';
import { table } from './library.fixtures';
import type { SheetDoc } from './types';

const sink = {
  title: 'Sink', formatVersion: 2, polarity: 'n',
  params: [
    { name: 'W_k', class: 'independent', value: 2e-5, unit: 'm', role: 'spec' },
    { name: 'vgs_k', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
    { name: 'L_k', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
    { name: 'vds_k', class: 'independent', value: 0.3, unit: 'V', role: 'spec' },
  ],
  givens: { L: 'L_k', W: 'W_k', vgs: 'vgs_k', vds: 'vds_k', region: 'saturation' },
  equations: [], checks: [], provides: ['id'],
} as unknown as SheetDoc;

function follower(vg: number, lhs: string): SheetDoc {
  return {
    title: 'Follower', formatVersion: 2, polarity: 'n',
    params: [
      { name: 'VDD', class: 'independent', value: 0.9, unit: 'V', role: 'spec' },
      { name: 'V_g', class: 'independent', value: vg, unit: 'V', role: 'spec' },
      { name: 'V_b', class: 'independent', value: 0.7, unit: 'V', role: 'spec' },
      { name: 'I_b', class: 'independent', value: 2e-5, unit: 'A', role: 'spec' },
      { name: 'W_m', class: 'independent', value: 1e-5, unit: 'm', role: 'spec' },
      { name: 'L_m', class: 'independent', value: 5e-7, unit: 'm', role: 'spec' },
      { name: 'V_s', value: 0.3, unit: 'V', role: 'choice', designConstraint: { lhs, rhs: 'V_g' } },
    ],
    givens: { L: 'L_m', W: 'W_m', id: 'I_b', vds: 'VDD - V_s', vsb: 'V_s', region: 'saturation' },
    equations: [], checks: [],
    blocks: [{ name: 'sink', doc: sink, params: { vgs_k: 'V_b', vds_k: 'V_s' }, nodes: { d: 'out', g: 'vb', s: 'gnd', b: 'gnd' } }],
    nodes: { d: 'vdd', g: 'in', s: 'out', b: 'gnd' },
    levels: { vdd: 'VDD', vb: 'V_b' },
    provides: ['V_s'],
  } as unknown as SheetDoc;
}

describe('review-b', () => {
  it('child proof at a parent root', () => {
    const top = {
      title: 'Top', formatVersion: 2, polarity: 'n',
      params: [
        { name: 'V_p', value: 0.3, unit: 'V', role: 'choice', min: Number(process.env.LO ?? 0), max: Number(process.env.HI ?? 0.45),
          designConstraint: { lhs: '(V_p - 0.3)*(V_p - 0.6)', rhs: '0' } },
      ],
      equations: [], checks: [],
      blocks: [{ name: 'f', doc: follower(0.2, 'V_s + vgs'), params: { V_g: 'V_p - 0.15' }, nodes: {} }],
      nodes: {},
    } as unknown as SheetDoc;
    const r = runSheet(top, table);
    console.log('TOPV', r.verdict?.verdict, r.values.V_p);
    for (const i of r.items ?? []) if (i.kind === 'search' || i.kind === 'sheet') console.log('ITEM', i.path, i.name, i.status, (i as any).cause?.kind, JSON.stringify((i as any).cause?.data?.range?.from), JSON.stringify((i as any).cause?.data?.direction)?.slice(0, 80));
    console.log(r.warnings.filter(w=>w.severity!=='info').map(w=>w.severity+' '+w.rule).join('\n').slice(0,2000));
  });
});
