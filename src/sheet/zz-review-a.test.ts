import { describe, expect, it } from 'vitest';
import { runSheet } from './index';
import { table } from './library.fixtures';
import { strides } from '../grid';
import type { DeviceTable } from '../types';
import type { SheetDoc } from './types';

function withBump(t: DeviceTable, name: string, f: (vsb: number) => number): DeviceTable {
  const g = t.grid;
  const ax = g.axes.findIndex((a) => a.name === 'vsb');
  const st = strides(g.shape);
  const n = g.shape.reduce((a, b) => a * b, 1);
  const col = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / st[ax]) % g.shape[ax];
    col[i] = f(g.axes[ax].values[k]);
  }
  const q = new Map(g.quantities);
  q.set(name, col);
  return { ...t, grid: { ...g, quantities: q }, passthrough: new Set([name]) };
}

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
    levels: { vdd: 'VDD', in: 'V_g', vb: 'V_b' },
  } as unknown as SheetDoc;
}

describe('review', () => {
  it('passthrough bump', () => {
    // bump peaks at vsb=0.45 with height 3 V; relation V_s + vgs - bump - V_g
    const t = withBump(table, 'bump', (v) => 3 * Math.max(0, 1 - Math.abs(v - 0.45) / 0.2));
    const r = runSheet(follower(0.2, 'V_s + vgs - bump'), t);
    const s = r.items?.find((i) => i.kind === 'search' && i.name === 'V_s');
    console.log(JSON.stringify(s, null, 1).slice(0, 1500));
    console.log('verdict', r.verdict?.verdict);
    console.log(r.warnings?.map((w) => w.rule + ': ' + w.message).join('\n'));
  });
});
describe('review2', () => {
  it('root exists', () => {
    const t = withBump(table, 'bump', (v) => 3 * Math.max(0, 1 - Math.abs(v - 0.45) / 0.2));
    const d = follower(0.2, 'V_s + vgs - bump');
    d.params = d.params.map((p) => (p.name === 'V_s' ? ({ ...p, min: 0.2, max: 0.45 } as never) : p));
    const r = runSheet(d, t);
    const s = r.items?.find((i) => i.kind === 'search' && i.name === 'V_s');
    console.log('ROOT', s?.status, r.values?.V_s, r.verdict?.verdict);
  });
});
describe('review3', () => {
  it('param shadowed by device quantity', () => {
    const d = follower(0.2, 'V_s + vgs');
    d.params = [...d.params, { name: 'vgs', class: 'independent', value: 0, unit: 'V', role: 'spec' } as never];
    const r = runSheet(d, table);
    const s = r.items?.find((i) => i.kind === 'search' && i.name === 'V_s');
    console.log('SHADOW', s?.status, JSON.stringify((s as any)?.cause?.kind), JSON.stringify((s as any)?.cause?.data?.direction)?.slice(0,200), r.verdict?.verdict);
    console.log('SHADOWW', r.warnings?.filter(w=>w.severity==='error').map((w) => w.rule + ': ' + w.message).join('\n'));
  });
});
import { evaluateSheet } from './index';
describe('review4', () => {
  it('scan', () => {
    const d = follower(0.2, 'V_s + vgs');
    const out: string[] = [];
    for (let x = 0; x <= 0.9001; x += 0.05) {
      const r = evaluateSheet(d, table, undefined, { pinned: { V_s: x } });
      out.push(`${x.toFixed(2)} vgs=${r.values.vgs?.toFixed(4)} gds=${r.values.gds?.toExponential(3)} vdsat=${r.values.vdsat?.toFixed(4)} gm=${r.values.gm?.toExponential(3)}`);
    }
    console.log('SCAN\n' + out.join('\n'));
  });
});
describe('review5', () => {
  it('param shadowed by a stored column with a bump', () => {
    const t0 = withBump(table, 'gds', (v) => 1e-9 + 3e-5 * Math.max(0, 1 - Math.abs(v - 0.45) / 0.2));
    const t = { ...t0, passthrough: undefined } as DeviceTable;
    const d = follower(0.2, 'V_s + vgs - 1e5*gds');
    d.params = [...d.params, { name: 'gds', class: 'independent', value: 0, unit: 'S', role: 'spec' } as never];
    const r = runSheet(d, t);
    const s = r.items?.find((i) => i.kind === 'search' && i.name === 'V_s');
    console.log('SH5', s?.status, JSON.stringify((s as any)?.cause?.kind), JSON.stringify((s as any)?.cause?.data?.direction)?.slice(0,120), r.verdict?.verdict);
    const d2 = { ...d, params: d.params.map((p) => (p.name === 'V_s' ? ({ ...p, min: 0.2, max: 0.45 } as never) : p)) };
    const r2 = runSheet(d2, t);
    console.log('SH5b', r2.items?.find((i) => i.kind === 'search' && i.name === 'V_s')?.status, r2.values.V_s, r2.verdict?.verdict);
  });
});
describe('review6', () => {
  it('proof beside a structural problem', () => {
    const d = follower(0.2, 'V_s + vgs');
    const d2 = { ...d, equations: [{ name: 'a', expr: 'b', unit: 'V' }, { name: 'b', expr: 'a', unit: 'V' }] } as SheetDoc;
    const r = runSheet(d2, table);
    for (const i of r.items ?? []) if (i.kind === 'search' || i.kind === 'sheet') console.log('R6', i.kind, i.name, i.status, (i as any).cause?.kind);
    console.log('R6V', r.verdict?.verdict);
  });
});
