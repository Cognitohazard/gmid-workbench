// A small sheet in an earlier format, for the tests of what a conversion changes.

/** A common-source transistor on a current source. The sheet types its drain-source voltage as `vds`,
 *  while its output node has 0.9 V. */
export const earlierStage = (vds: string, over: Record<string, unknown> = {}) => ({
  formatVersion: 2,
  title: 'stage',
  params: [
    { name: 'I1', value: 2e-5, unit: 'A', role: 'choice', min: 1e-6, max: 1e-4 },
    { name: 'V_out', value: 0.9, unit: 'V', role: 'spec' },
  ],
  equations: [{ name: 'A0', expr: 'M1__gm/M1__gds' }],
  checks: [],
  provides: ['A0'],
  ports: ['in', 'net-1', 'vdd'],
  levels: { 'net-1': 'V_out', vdd: '1.8' },
  elements: [{ name: 'Ib', kind: 'I', between: ['vdd', 'net-1'], value: 'I1' }],
  blocks: [
    {
      name: 'M1',
      doc: {
        title: 'input',
        polarity: 'n',
        params: ['I_d', 'V_ds'].map((name) => ({ name, value: 1, role: 'spec' })),
        equations: [],
        checks: [],
        givens: { L: '1e-6', vds: 'V_ds', vsb: '0', gm_id: '10', id: 'I_d' },
        provides: ['gm', 'gds'],
      },
      params: { I_d: 'I1', V_ds: vds },
      nodes: { d: 'net-1', g: 'in', s: 'gnd', b: 'gnd' },
    },
  ],
  ...over,
});

/** What else a conversion has a word for: an end that moves two values, a damaged note and a block
 *  without a sheet. */
export const changedStage = () => {
  const { params, blocks } = earlierStage('0.5');
  return earlierStage('0.5', {
    params: params.map((p) => (p.name === 'V_out' ? { ...p, note: 5 } : p)),
    operatingRange: [{ name: 'cm_lo', set: { I1: '1e-5', V_out: '0.8' } }],
    blocks: [...blocks, { name: 'bias', ref: 'lib/reference', ports: { vb: 'in' } }],
  });
};
