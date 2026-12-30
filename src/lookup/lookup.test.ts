import { describe, it, expect } from 'vitest';
import { beyondHeld, gateVoltages, lookup, pastTurnNote, turnBetween, type Stated } from './index';
import { sizeDevice } from '../device';
import { fixTable, invertX } from '../series';
import { foldedDemo, foldedPmos, leakyDemo } from './fold.fixtures';
import { makeGrid } from '../grid';
import { standardProblems } from '../sheet/describe';
import { type Axis, type DeviceTable, LookupError, LookupRangeError } from '../types';
import { generateDemoDevice, scaleQuantities, withColumns, withoutColumns } from '../demo';
import { importMostab } from '../import';
import { PHYS, GAMMA_DEFAULT } from '../constants';
import { ueffAt, withUeff } from '../import/passthrough.fixtures';
import { columnOf } from '../read';

/** Build a single-L (l, vgs) DeviceTable from explicit gm/id columns so a slice's
 *  gm/id-vs-vgs curve can be made deliberately degenerate (all id==0) or folded
 *  (non-monotone), exercising the inverse guardrail. gm[i]/id[i] is gm/id at vgs[i]. */
function makeFixedLTable(L: number, vgs: number[], gm: number[], id: number[]): DeviceTable {
  const axes: Axis[] = [
    { name: 'l', values: Float64Array.from([L]) },
    { name: 'vgs', values: Float64Array.from(vgs) },
  ];
  const quantities = new Map<string, Float64Array>([
    ['gm', Float64Array.from(gm)],
    ['id', Float64Array.from(id)],
  ]);
  return {
    id: { device: 'fixture', corner: 'tt', temp: 27 },
    grid: makeGrid(axes, quantities),
    meta: { polarity: { device: 'n', signedInput: false } },
  };
}

/** Read the stored column value at the (li, vi) lattice node of a 2-D (l,vgs) grid. */
function nodeValue(table: DeviceTable, key: string, li: number, vi: number): number {
  const col = columnOf(table.grid, key);
  if (!col) throw new Error(`missing column ${key}`);
  const nVgs = table.grid.shape[1];
  return col[li * nVgs + vi];
}

describe('lookup (forward)', () => {
  it('at an exact grid (l,vgs) node returns the stored column values', () => {
    const table = generateDemoDevice();
    const lAxis = table.grid.axes[0].values;
    const vgsAxis = table.grid.axes[1].values;

    const li = 2;
    const vi = 37;
    const L = lAxis[li];
    const vgs = vgsAxis[vi];

    const out = lookup(table, { l: L, vgs }).values;

    for (const key of ['id', 'gm', 'gds', 'cgg', 'vth', 'vdsat']) {
      expect(out[key]).toBeCloseTo(nodeValue(table, key, li, vi), 9);
    }
    // Axis coordinates are returned exactly.
    expect(out.l).toBeCloseTo(L, 12);
    expect(out.vgs).toBeCloseTo(vgs, 12);
  });

  it('default keys include base columns plus computable standard derived', () => {
    const table = generateDemoDevice();
    const out = lookup(table, { l: table.grid.axes[0].values[0], vgs: 0.6 }).values;

    // Present base columns.
    for (const key of ['id', 'gm', 'gds', 'cgg', 'vth', 'vdsat', 'l', 'vgs']) {
      expect(out[key]).toBeDefined();
    }
    // Standard derived that are computable from {gm,id,gds,gmb,cgg}.
    for (const key of [
      'gm_id',
      'gm_gds',
      'av0',
      'ro',
      'ft',
      'vstar',
      'ft_eff',
      'av0_ft',
      'gmb_gm',
    ]) {
      expect(out[key]).toBeDefined();
      expect(Number.isFinite(out[key])).toBe(true);
    }
    // id_w resolves through the metadata width (meta.W → w), same as tableScope.
    expect(out.id_w).toBeCloseTo(out.id / (table.meta.W as number), 12);
    // Not computable: cgd_cgg / gm_cgd (no cgd column or scalar).
    for (const key of ['cgd_cgg', 'gm_cgd']) {
      expect(out[key]).toBeUndefined();
    }
    // …and gmb_gm goes back to not-computable on a table that omits the base column.
    const noGmb = lookup(withoutColumns(table, ['gmb']), {
      l: table.grid.axes[0].values[0],
      vgs: 0.6,
    }).values;
    expect(noGmb.gmb_gm).toBeUndefined();
    expect(noGmb.av0).toBeDefined();
  });

  it('derived are evaluated from the interpolated base scalars (self-consistent)', () => {
    const table = generateDemoDevice();
    const out = lookup(table, { l: 0.5e-6, vgs: 0.55 }).values;

    expect(out.gm_id).toBeCloseTo(out.gm / out.id, 12);
    expect(out.vstar).toBeCloseTo((2 * out.id) / out.gm, 12);
    expect(out.vstar).toBeCloseTo(2 / out.gm_id, 12);
    expect(out.av0).toBeCloseTo(out.gm / out.gds, 12);
    expect(out.ro).toBeCloseTo(1 / out.gds, 12);
    expect(out.ft).toBeCloseTo(out.gm / (2 * Math.PI * out.cgg), 12);
  });

  it('honours an explicit keys list', () => {
    const table = generateDemoDevice();
    const out = lookup(table, { l: 1e-6, vgs: 0.7 }, ['gm', 'gm_id']).values;
    expect(Object.keys(out).sort()).toEqual(['gm', 'gm_id']);
  });

  it('throws for an unknown requested key', () => {
    const table = generateDemoDevice();
    expect(() => lookup(table, { l: 1e-6, vgs: 0.7 }, ['nope']).values).toThrow(
      /neither a present column/,
    );
  });
});

/** The transistor that has the value of `q`: of several, the one with the smallest current times width. */
const lookupBy = (table: DeviceTable, q: string, value: number, L: number, keys?: string[]) => {
  const stated: Stated[] = [
    [q, value],
    [q === 'id' ? 'W' : 'id', 1e-6],
  ];
  return lookup(table, { l: L, vgs: gateVoltages(table, L, stated)[0] }, keys);
};

describe('gateVoltages', () => {
  it('round-trips: pick a vgs, compute its gm/id, recover the vgs', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1]; // an exact L node

    // Pick interior vgs values, forward-lookup gm/id, then invert.
    for (const vgs of [0.45, 0.6, 0.75, 0.9]) {
      const fwd = lookup(table, { l: L, vgs }).values;
      const back = lookupBy(table, 'gm_id', fwd.gm_id, L).values;
      expect(back.vgs).toBeCloseTo(vgs, 4);
      // gm/id at the recovered point matches the target.
      expect(back.gm_id).toBeCloseTo(fwd.gm_id, 6);
    }
  });

  it('recovers an exact-node vgs to high precision', () => {
    const table = generateDemoDevice();
    const li = 0;
    const vi = 70;
    const L = table.grid.axes[0].values[li];
    const vgs = table.grid.axes[1].values[vi];

    const gmId = nodeValue(table, 'gm', li, vi) / nodeValue(table, 'id', li, vi);
    const back = lookupBy(table, 'gm_id', gmId, L).values;
    expect(back.vgs).toBeCloseTo(vgs, 6);
  });

  it('throws when gm/id is outside the slice range', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[0];
    // gm/id ceiling is ~1/(n·UT) ≈ 29.9 for the demo; 1e6 is well above.
    expect(() => lookupBy(table, 'gm_id', 1e6, L).values).toThrow(/out of range/);
    expect(() => lookupBy(table, 'gm_id', -1, L).values).toThrow(/out of range/);
  });

  it('shares its inverse kernel with series.invertX (agree interior + at endpoints)', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    const vgsAxis = table.grid.axes.find((a) => a.name === 'vgs')!.values;

    // An interior gm/ID plus BOTH curve endpoints (max gm/ID at the lowest vgs, min at
    // the highest) — the spots where the old hand-rolled bracket, lacking interp1's ULP
    // clamp, could disagree with the cursor's invertX. They must now match exactly.
    const interior = lookup(table, { l: L, vgs: 0.6 }).values.gm_id;
    const hiEnd = lookup(table, { l: L, vgs: vgsAxis[0] }).values.gm_id;
    const loEnd = lookup(table, { l: L, vgs: vgsAxis[vgsAxis.length - 1] }).values.gm_id;

    for (const gmId of [interior, hiEnd, loEnd]) {
      const viaLookup = lookupBy(table, 'gm_id', gmId, L).values.vgs;
      const viaCursor = invertX(table, 'gm/id', gmId, 'vgs', { l: L });
      expect(viaCursor).not.toBeNull();
      expect(viaLookup).toBeCloseTo(viaCursor as number, 12);
    }
  });

  it.each([
    ['id', 'cgg'],
    ['id', 'gm_gds'],
    ['id', 'ft'],
    ['gm', 'gds'],
  ])('finds the gate voltage at which %s and %s have their values, between two points', (a, b) => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[1];
    for (const vgs of [0.553, 0.8237]) {
      const has = { ...lookup(table, { l: L, vgs }, ['id', 'gm', b]).values, W: table.meta.W! };
      const stated = [a, b].map((q): Stated => [q, has[q as keyof typeof has]]);
      expect(gateVoltages(table, L, stated)[0]).toBeCloseTo(vgs, 10);
    }
  });

  it('forwards an explicit keys list through to the recovered point', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[0];
    const fwd = lookup(table, { l: L, vgs: 0.6 }).values;
    const back = lookupBy(table, 'gm_id', fwd.gm_id, L, ['vgs', 'id']).values;
    expect(Object.keys(back).sort()).toEqual(['id', 'vgs']);
  });

  it('models input-referred thermal noise vnth_m = √(4kTγ·(gm + gmb))/gm, falling as gm rises', () => {
    const table = generateDemoDevice();
    const L = table.grid.axes[0].values[0];
    const weak = lookup(table, { l: L, vgs: 0.45 }).values; // low gm
    const strong = lookup(table, { l: L, vgs: 0.9 }).values; // high gm

    // The γ-model quantity is exactly the closed form with the default γ, body effect included.
    const expected =
      Math.sqrt(4 * PHYS.k * PHYS.T * GAMMA_DEFAULT * (weak.gm + weak.gmb)) / weak.gm;
    expect(weak.vnth_m).toBeCloseTo(expected, 18);
    expect(weak.svth_m).toBeCloseTo(weak.vnth_m * weak.vnth_m, 30); // PSD = density²

    // Higher gm (stronger inversion) ⇒ lower input-referred thermal noise.
    expect(strong.gm).toBeGreaterThan(weak.gm);
    expect(strong.vnth_m).toBeLessThan(weak.vnth_m);

    // The MEASURED keys need stored PSDs: a device WITHOUT them reports no measured
    // thermal (sth) or flicker (sfl) noise — no model masquerades as data.
    const bare = withoutColumns(table, ['sth', 'sfl', 'gamma']);
    const w2 = lookup(bare, { l: L, vgs: 0.45 }).values;
    expect(w2.vnth).toBeUndefined();
    expect(w2.svth).toBeUndefined();
    expect(w2.vnfl).toBeUndefined();
    expect(w2.svfl).toBeUndefined();
  });

  it('reports MEASURED thermal + flicker noise from stored sth/sfl PSDs', () => {
    const csv = [
      '# device: noisy',
      '# W: 1e-6',
      'L,VGS,ID,GM,STH,SFL',
      '1e-7,0.4,1e-6,1e-5,4e-21,1e-20',
      '1e-7,0.6,2e-6,3e-5,9e-21,4e-20',
    ].join('\n');
    const res = importMostab(new TextEncoder().encode(csv), { filename: 'noisy.mostab.csv' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const out = lookup(res.dataset.tables[0], { l: 1e-7, vgs: 0.4 }).values; // node: sth=4e-21, sfl=1e-20, gm=1e-5
    expect(out.svth).toBeCloseTo(4e-21 / 1e-5 ** 2, 18); // thermal input-referred PSD
    expect(out.vnth).toBeCloseTo(Math.sqrt(4e-21) / 1e-5, 18); // thermal density = √PSD
    expect(out.svfl).toBeCloseTo(1e-20 / 1e-5 ** 2, 18); // flicker input-referred PSD @1Hz
    expect(out.vnfl).toBeCloseTo(Math.sqrt(1e-20) / 1e-5, 18); // flicker density @1Hz
  });

  it('fails closed on a degenerate slice where every id==0 (gm/id is ±∞ everywhere)', () => {
    // id==0 at every vgs node makes gm/id = ±∞, so orient drops every node and its
    // bounds are NaN; the range gate (gmId < NaN || gmId > NaN) is false, so the old
    // code interpolated an empty curve to NaN and forward-looked-up at vgs:NaN —
    // fabricating an operating point. The sizer must throw instead.
    const L = 1e-7;
    const vgs = [0.3, 0.4, 0.5, 0.6];
    const gm = [1e-5, 2e-5, 3e-5, 4e-5]; // nonzero
    const id = [0, 0, 0, 0]; // every sample id==0
    const table = makeFixedLTable(L, vgs, gm, id);

    let result: Record<string, number> | null = null;
    let threw = false;
    try {
      result = lookupBy(table, 'gm_id', 10, L).values;
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    // And specifically: no fabricated record with a NaN vgs/quantity leaked out.
    expect(result).toBeNull();
    expect(() => lookupBy(table, 'gm_id', 10, L).values).toThrow(/invertible/);
  });

  it('gives each transistor on a curve that turns, the smallest current times width first', () => {
    const L = 1e-7;
    const vgs = [0.3, 0.4, 0.5, 0.6, 0.7];
    const id = [1e-6, 2e-6, 3e-6, 4e-6, 5e-6];
    const gm = [1e-6, 2e-6, 3e-6, 2e-6, 1e-6];
    const table = { ...makeFixedLTable(L, vgs, gm, id), meta: { W: 1e-6 } };
    const at = (...stated: Stated[]): number[] => gateVoltages(table, L, stated);
    expect(at(['gm', 2e-6], ['W', 1e-6])).toEqual([0.4, 0.6]);
    // Twice the width carries twice the gm, whichever of the two is stated first.
    expect(at(['W', 2e-6], ['gm', 4e-6])).toEqual([0.4, 0.6]);
    expect(() => at(['gm', 3.1e-6], ['W', 1e-6])).toThrow(LookupRangeError);
    // A length can help where the table does not reach a value, and none helps where it has no column.
    expect(() => at(['ft', 1e9], ['W', 1e-6])).not.toThrow(LookupError);
  });

  it('gives the turn of the quantity between two of them', () => {
    const L = 1e-7;
    const vgs = [0.3, 0.4, 0.5, 0.6, 0.7];
    const id = [1e-6, 2e-6, 3e-6, 4e-6, 5e-6];
    const gm = [1e-6, 2e-6, 3e-6, 2e-6, 1e-6];
    const table = { ...makeFixedLTable(L, vgs, gm, id), meta: { W: 1e-6 } };
    const twice: Stated[] = [
      ['W', 2e-6],
      ['gm', 4e-6],
    ];
    const top = turnBetween(table, L, twice, [0.6, 0.4])!;
    expect([top.quantity, top.isHigher]).toEqual(['gm', true]);
    // The gm at the turn is that of the stated width. The smooth curve goes a little past the highest point.
    expect(top.value / 6e-6).toBeCloseTo(1, 1);
    expect(Math.abs(top.gmId - 1)).toBeLessThan(0.1);
    // A curve that passes the value on the way has no single turn between the two.
    const waves = {
      ...makeFixedLTable(L, vgs, [2e-6, 3e-6, 2e-6, 1e-6, 2e-6], id),
      meta: { W: 1e-6 },
    };
    const once: Stated[] = [
      ['W', 1e-6],
      ['gm', 2e-6],
    ];
    expect(turnBetween(waves, L, once, [0.3, 0.7])).toBeUndefined();
  });

  it('refuses two quantities where one follows from the other', () => {
    const table = fixTable(generateDemoDevice(), { vds: 0.9 });
    const L = table.grid.axes[0].values[0];
    expect(() =>
      gateVoltages(table, L, [
        ['ro', 1e5],
        ['gds', 1e-5],
      ]),
    ).toThrow('gds and ro say the same');
    // The thermal noise of the demo device follows from its gm, apart from the rounding of the table.
    expect(() =>
      gateVoltages(table, L, [
        ['gm', 1e-4],
        ['svth', 1e-16],
      ]),
    ).toThrow('gm and svth say the same');
  });
});

describe('gm/ID that several gate voltages give', () => {
  const sentences = (text: string): string[] => text.split(/(?<=\.) /);
  const folded = foldedDemo();
  const L = folded.grid.axes[0].values[0];
  /** The turn nearest strong inversion: the greatest gm/ID from there to the bottom of the dip. */
  const turn = (t: DeviceTable, sign: number): { vgs: number; gmId: number } => {
    let best = { vgs: 0, gmId: 0 };
    for (let v = 1.2; v > 0.3; v -= 0.001) {
      const gmId = lookup(t, { l: L, vgs: sign * v }, ['gm_id']).values.gm_id;
      if (gmId > best.gmId) best = { vgs: sign * v, gmId };
    }
    return best;
  };

  it('is read at the one nearest strong inversion, and has the value asked for there', () => {
    for (const [t, sign] of [
      [folded, 1],
      [foldedPmos(), -1],
    ] as const) {
      const top = turn(t, sign);
      let before = Infinity;
      for (let g = 5; g < top.gmId; g += 0.25) {
        const { values, at } = lookupBy(t, 'gm_id', g, L);
        expect(values.gm_id / g).toBeCloseTo(1, 2);
        // On the strong-inversion side of the turn, and moving one way along it.
        expect(Math.abs(at.vgs)).toBeGreaterThanOrEqual(Math.abs(top.vgs) - 0.01);
        expect(Math.abs(at.vgs)).toBeLessThan(before);
        before = Math.abs(at.vgs);
        expect(lookupBy(t, 'vstar', 2 / g, L).at.vgs).toBeCloseTo(at.vgs, 3);
      }
    }
  });

  it('gives each of them', () => {
    const at = (gmId: number): number[] =>
      gateVoltages(folded, L, [
        ['gm_id', gmId],
        ['id', 1e-6],
      ]);
    expect(at(20).map((v) => Number(v.toFixed(3)))).toEqual([0.433, 0.328, 0.285]);
    for (const vgs of at(20))
      expect(lookup(folded, { l: L, vgs }, ['gm_id']).values.gm_id).toBeCloseTo(20, 0);
    // Below the dip, one gate voltage gives a gm/ID.
    expect(at(15)).toHaveLength(1);
    // The narrowest one is first for a fixed current, and the one with the smallest current for a fixed width.
    const beside = (width?: string): number[] =>
      gateVoltages(
        folded,
        L,
        [
          ['gm_id', 20],
          ['W', 1e-6],
        ],
        width,
      );
    expect(beside('id')).toEqual(at(20));
    expect(beside()).toEqual([...at(20)].reverse());
  });

  it('past the turn is read at the far smaller current that gives it, and says how far', () => {
    const top = turn(folded, 1);
    // Rounding past the turn is the turn, not the far side.
    const vgsAxis = folded.grid.axes[1].values;
    const node = vgsAxis.reduce((a, v) => (Math.abs(v - top.vgs) < Math.abs(a - top.vgs) ? v : a));
    const peak = lookup(folded, { l: L, vgs: node }, ['gm_id']).values.gm_id;
    expect(lookupBy(folded, 'gm_id', peak * (1 + 1e-12), L).at.vgs).toBeCloseTo(node, 9);

    const past = lookupBy(folded, 'gm_id', 25, L);
    expect(past.values.gm_id).toBeCloseTo(25, 1);
    expect(past.at.vgs).toBeLessThan(0.28);
    const note = pastTurnNote(folded, L, past.at.vgs, 25)!;
    expect(note).toMatch(
      /^This device is \d+ times as wide as one with the same current at gm\/ID = 22\.5\u00a01\/V\. At L = 180\u00a0nm, gm\/ID in this table rises to 22\.5\u00a01\/V, falls to [\d.]+\u00a01\/V and rises again\. Lower gm\/ID below that peak for a narrower device\.$/,
    );
    expect(sentences(note).flatMap(standardProblems)).toEqual([]);
    const times = Number(/is (\d+) times as wide/.exec(note)![1]);
    const j = (vgs: number): number => lookup(folded, { l: L, vgs }, ['id']).values.id;
    expect(times / (j(node) / j(past.at.vgs))).toBeCloseTo(1, 1);
  });

  it('is read the same way, with nothing said, where leakage ends the rise', () => {
    // gm/ID falls from 28.8 at 0.2 V to 6 at 0 V, so each value between has two gate voltages.
    const leaky = leakyDemo();
    for (const g of [10, 20, 28]) {
      const { at, values } = lookupBy(leaky, 'gm_id', g, L);
      expect(values.gm_id).toBeCloseTo(g, 1);
      expect(at.vgs).toBeGreaterThan(0.2);
      expect(pastTurnNote(leaky, L, at.vgs, g)).toBeUndefined();
    }
  });

  it('has no turn where the dip is within the rounding of a table', () => {
    const level = foldedDemo(0.004);
    for (let g = 5; g < 29; g += 0.5)
      expect(pastTurnNote(level, L, lookupBy(level, 'gm_id', g, L).at.vgs, g)).toBeUndefined();
  });
});

describe('lookup — γ from the table where it carries thermal noise', () => {
  // sth doubled and the stored gamma column dropped, so a γ read from the data is 2, not the
  // default.
  const dev = generateDemoDevice();
  const L = dev.grid.axes[0].values[1];
  const measured = scaleQuantities(withoutColumns(dev, ['gamma']), { sth: 2 });
  const bare = withoutColumns(dev, ['gamma', 'sth']);

  it('reports the measured γ at the point, and the γ-model keys read it', () => {
    const out = lookup(measured, { l: L, vgs: 0.6 }).values;
    expect(out.gamma).toBeCloseTo(out.sth / (4 * PHYS.k * PHYS.T * (out.gm + out.gmb)), 12);
    expect(out.gamma).toBeCloseTo(2 * GAMMA_DEFAULT, 12);
    expect(out.vnth_m / out.vnth).toBeCloseTo(1, 12);
    expect(out.svth_m / out.svth).toBeCloseTo(1, 12);
    // Asked for alone, the γ-model key still reads the measured γ.
    const alone = lookup(measured, { l: L, vgs: 0.6 }, ['vnth_m']).values;
    expect(alone.vnth_m).toBe(out.vnth_m);
  });

  it('takes the default where the table carries no sth, and says so when asked by name', () => {
    const out = lookup(bare, { l: L, vgs: 0.6 }).values;
    expect(out).not.toHaveProperty('gamma');
    expect(out.vnth_m).toBeCloseTo(
      Math.sqrt(4 * PHYS.k * PHYS.T * GAMMA_DEFAULT * (out.gm + out.gmb)) / out.gm,
      18,
    );
    expect(lookup(bare, { l: L, vgs: 0.6 }, ['gamma']).values).toEqual({ gamma: GAMMA_DEFAULT });
    // Without gmb the point reads the form the table does, without the body-effect term.
    const noGmb = lookup(withoutColumns(bare, ['gmb']), { l: L, vgs: 0.6 }).values;
    expect(noGmb.vnth_m).toBeCloseTo(
      Math.sqrt((4 * PHYS.k * PHYS.T * GAMMA_DEFAULT) / noGmb.gm),
      18,
    );
  });
});

describe('inverse lookup by γ reads it the way the forward lookup does', () => {
  const dev = generateDemoDevice();
  const L = dev.grid.axes[0].values[1];

  it('refuses the stand-in on a table without sth, naming the column, as before', () => {
    // A flat curve of the 1.0 default is no reading of the table: inverting it would land on an
    // arbitrary gate voltage.
    const bare = withoutColumns(dev, ['gamma', 'sth']);
    expect(() => lookupBy(bare, 'gamma', 1, L).values).toThrow(
      'gamma cannot be bound on this table: it has no sth column. Bind gm/ID, gm or ID instead.',
    );
  });

  it('inverts a stored gamma column as stored, not the γ its sth would give', () => {
    // The column is 1.5 everywhere while sth/(4kT·(gm + gmb)) is 1: the forward lookup reports
    // the column, so the inverse looks for the target on the column too (a flat one here, which
    // the target 1 is outside).
    const own = scaleQuantities(dev, { gamma: 1.5 });
    expect(lookup(own, { l: L, vgs: 0.6 }).values.gamma).toBeCloseTo(1.5, 12);
    expect(() => lookupBy(own, 'gamma', 1, L).values).toThrow('gamma is 1.5 at every gate voltage');
  });
});

describe('lookup temperature', () => {
  it('evaluates the γ-model noise at the table temperature, not the 27 °C default', () => {
    const dev = generateDemoDevice();
    const hot = { ...dev, meta: { ...dev.meta, temp: 125 } };
    const L = dev.grid.axes[0].values[1];
    const a = lookup(dev, { l: L, vgs: 0.6 }).values;
    const b = lookup(hot, { l: L, vgs: 0.6 }).values;
    // svth_m = 4kTγ·(gm + gmb)/gm²: same interpolated point, T scaled 300.15 K → 398.15 K.
    expect(b.svth_m / a.svth_m).toBeCloseTo((125 + 273.15) / PHYS.T, 12);
    expect(a.gm).toBeCloseTo(b.gm, 15); // the data itself is untouched
  });
});

describe('lookup pass-through columns', () => {
  // A header the importer does not recognize becomes a quantity under its lower-cased name, and
  // the format promises it is available to lookup like any built-in one.
  const table = withUeff();
  const l = table.grid.axes.find((a) => a.name === 'l') as Axis;
  const vds = table.grid.axes.find((a) => a.name === 'vds') as Axis;
  const vgs = table.grid.axes.find((a) => a.name === 'vgs') as Axis;

  it('the import keeps the column as a stored quantity', () => {
    expect(table.grid.quantities.has('ueff')).toBe(true);
    expect(table.passthrough?.has('ueff')).toBe(true);
  });

  it('reports the column at a grid node, in the default key set', () => {
    const p = { l: l.values[1], vds: vds.values[2], vgs: vgs.values[60] };
    const out = lookup(table, p).values;
    expect(out.ueff).toBeCloseTo(ueffAt(p), 12);
  });

  it('interpolates the column between nodes like any quantity', () => {
    const p = { l: 0.33e-6, vds: 0.75, vgs: 0.537 };
    const out = lookup(table, p).values;
    expect(out.ueff / ueffAt(p)).toBeCloseTo(1, 5);
    // It is read at the same point as the base columns.
    expect(out.vgs).toBe(p.vgs);
  });

  it('answers when asked for by name', () => {
    const p = { l: 0.5e-6, vds: 0.6, vgs: 0.6 };
    expect(lookup(table, p, ['ueff']).values).toEqual({ ueff: ueffAt(p) });
    expect(() => lookup(table, p, ['cjx']).values).toThrow(/"cjx" is neither/);
  });

  it('sets no transistor by the column, because nothing says how it grows with the width', () => {
    const at = fixTable(table, { vds: 0.6 });
    expect(() => sizeDevice({ table: at, L: 0.5e-6, ueff: 0.03, id: 1e-6 })).toThrow(
      '"ueff" is no quantity that sets a transistor',
    );
  });

  it('leaves the derived layer as the base columns define it', () => {
    // Every derived quantity reads base columns and constants only, so a pass-through column —
    // even one named like a constant — cannot change one. A column called `k` must not replace
    // Boltzmann's constant in the γ-model noise. It is reported as `table__k`, the name it is read
    // by everywhere (passthroughName).
    const plain = generateDemoDevice();
    const withK = withColumns(plain, { k: 1 });
    const p = { l: plain.grid.axes[0].values[1], vgs: 0.55 };
    const a = lookup(plain, p).values;
    const b = lookup(withK, p).values;
    expect(b.table__k).toBe(1);
    const { table__k: _k, ...rest } = b;
    expect(rest).toEqual(a);
  });

  it('does not report a stored column under a derived name in place of the definition', () => {
    // qa/validate flags such a column (derived-shadow); lookup keeps reading the definition, as
    // the inverse path and sizing do, so one name never carries two numbers.
    const plain = generateDemoDevice();
    const shadowed = withColumns(plain, { ft: 42 });
    const p = { l: plain.grid.axes[0].values[1], vgs: 0.55 };
    expect(lookup(shadowed, p).values.ft).toBe(lookup(plain, p).values.ft);
    expect(lookup(shadowed, p, ['ft']).values.ft).toBe(lookup(plain, p).values.ft);
  });
});

describe('lookup refuses a point it cannot read as asked, and reports a clamp', () => {
  // A three-axis table: l, vds, vgs. Upper-case keys used to be ignored, so every axis was read
  // at its first node with no word said.
  const t = generateDemoDevice({ vds: { min: 0.3, max: 1.8, step: 0.1 } });
  const axes = t.grid.axes.map((a) => a.name);

  it('upper-case keys are refused, naming the key and the axes', () => {
    expect(axes).toEqual(['l', 'vds', 'vgs']);
    expect(() => lookup(t, { L: 0.5e-6, VGS: 0.7, VDS: 0.9 })).toThrow(LookupError);
    expect(() => lookup(t, { L: 0.5e-6, VGS: 0.7, VDS: 0.9 })).toThrow(
      'lookup: the point gives "L" = 5e-7, but this table has no axis called "L"; its axes are "l", "vds", "vgs". Axis names are lower-case: write "l" instead of "L".',
    );
    // Written as the axes are named, the same point reads a different device from the one the
    // ignored keys used to read (every axis at its first node).
    const right = lookup(t, { l: 0.5e-6, vgs: 0.7, vds: 0.9 });
    const firstNodes = lookup(t, Object.fromEntries(t.grid.axes.map((a) => [a.name, a.values[0]])));
    expect(right.clamped).toEqual([]);
    expect(right.warnings).toEqual([]);
    expect(right.at).toEqual({ l: 0.5e-6, vds: 0.9, vgs: 0.7 });
    // 7.16 is the device at the point asked; 29.7 is what the ignored keys
    // returned, the table's first nodes (weak inversion at the shortest length).
    expect(right.values.gm_id).toBeCloseTo(7.16, 2);
    expect(firstNodes.values.gm_id).toBeCloseTo(29.7, 1);
  });

  it('a misspelled key is refused and told to check the spelling', () => {
    expect(() => lookup(t, { l: 0.5e-6, vgs: 0.7, vsd: 0.9 })).toThrow(
      /no axis called "vsd"; its axes are "l", "vds", "vgs"\. Check the spelling/,
    );
  });

  it('a stored column given as a coordinate is refused as a quantity, not an axis', () => {
    expect(() => lookup(t, { l: 0.5e-6, vgs: 0.7, vds: 0.9, id: 1e-6 })).toThrow(
      /"id" is a quantity this table stores, not one it is swept over/,
    );
  });

  it('a swept axis left out is refused, naming it and its range', () => {
    expect(() => lookup(t, { l: 0.5e-6, vgs: 0.7 })).toThrow(
      /does not give "vds", which this table sweeps over 16 values from 300\u00a0mV to 1\.8\u00a0V/,
    );
  });

  it('an axis with one value may be left out: it is read at that value', () => {
    const one = fixTable(t, { vds: 0.9 });
    const r = lookup(one, { l: 0.5e-6, vgs: 0.7 });
    expect(r.clamped).toEqual([]);
    expect(r.values.gm_id).toBeCloseTo(
      lookup(t, { l: 0.5e-6, vgs: 0.7, vds: 0.9 }).values.gm_id,
      9,
    );
  });

  it('a coordinate that is not a finite number is refused', () => {
    expect(() => lookup(t, { l: 0.5e-6, vgs: NaN, vds: 0.9 })).toThrow(
      /"vgs" = NaN, which is not a finite number/,
    );
  });

  it('vgs = 5 is read at the edge and the result says so', () => {
    const vgs = t.grid.axes[2].values;
    const hi = vgs[vgs.length - 1];
    const r = lookup(t, { l: 0.5e-6, vgs: 5, vds: 0.9 });
    expect(r.clamped).toEqual(['vgs']);
    expect(r.at.vgs).toBe(hi);
    expect(r.values.vgs).toBe(hi);
    expect(r.warnings).toHaveLength(1);
    expect(hi).toBe(1.2);
    expect(r.warnings).toEqual([
      "vgs = 5\u00a0V is outside this table's vgs range 0\u00a0V to 1.2\u00a0V, 3.8\u00a0V past the edge; it was read at 1.2\u00a0V, the nearest characterized value, so every quantity here describes vgs = 1.2\u00a0V, not the value asked for. Ask within the range, or characterize the device further.",
    ]);
    expect(r.values.gm_id).toBeCloseTo(
      lookup(t, { l: 0.5e-6, vgs: hi, vds: 0.9 }).values.gm_id,
      12,
    );
  });

  it('L = 50 µm is read at the longest length and the result says so', () => {
    const lAx = t.grid.axes[0].values;
    const r = lookup(t, { l: 50e-6, vgs: 0.7, vds: 0.9 });
    expect(r.clamped).toEqual(['l']);
    expect(r.at.l).toBe(lAx[lAx.length - 1]);
    expect(r.warnings[0]).toMatch(
      /^l = 50\u00a0µm is outside this table's l range 180\u00a0nm to 2\u00a0µm, 48\u00a0µm past the edge; it was read at 2\u00a0µm/,
    );
  });

  it('a coordinate past the edge by float rounding only is the edge, not a clamp', () => {
    const vgs = t.grid.axes[2].values;
    const r = lookup(t, { l: 0.5e-6, vgs: vgs[vgs.length - 1] * (1 + 1e-15), vds: 0.9 });
    expect(r.clamped).toEqual([]);
  });

  it('the inverse lookup reports a length it had to clamp', () => {
    const two = generateDemoDevice();
    const lAx = two.grid.axes[0].values;
    const r = lookupBy(two, 'gm_id', 10, 50e-6);
    expect(r.clamped).toEqual(['l']);
    expect(r.at.l).toBe(lAx[lAx.length - 1]);
    expect(r.values.gm_id).toBeCloseTo(10, 1);
    expect(lookupBy(two, 'gm_id', 10, lAx[1]).clamped).toEqual([]);
  });
});

describe('beyondHeld', () => {
  // The second of the three lengths has twice the gm of the others at each voltage.
  const t = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
  const [short, long] = t.grid.axes[0].values;
  const perLength = columnOf(t.grid, 'gm')!.length / t.grid.axes[0].values.length;
  const uneven: DeviceTable = {
    ...t,
    grid: makeGrid(
      [...t.grid.axes],
      new Map(t.grid.quantities).set(
        'gm',
        columnOf(t.grid, 'gm')!.map((gm, i) => (Math.floor(i / perLength) === 1 ? 2 * gm : gm)),
      ),
    ),
  };
  const ends = (L: number): readonly [number, number] => beyondHeld(uneven, 'gm_id', L, 1e3)!;

  it('gives the ends over every voltage at one length', () => {
    const gm = columnOf(uneven.grid, 'gm')!;
    const id = columnOf(uneven.grid, 'id')!;
    const all = [...gm.map((x, i) => x / id[i])].slice(0, perLength).filter(Number.isFinite);
    expect(ends(short)).toEqual([Math.min(...all), Math.max(...all)]);
    expect(ends(long)[1]).toBeCloseTo(2 * ends(short)[1], 1);
  });

  it('counts the ends of both lengths between two of them', () => {
    expect(ends((short + long) / 2)).toEqual([ends(short)[0], ends(long)[1]]);
  });

  it('takes a value beside the stored ones as one that a voltage gives', () => {
    const [lo, hi] = ends(short);
    for (const inside of [lo, hi, 1.019 * hi, 0.981 * lo])
      expect(beyondHeld(uneven, 'gm_id', short, inside)).toBeUndefined();
    for (const outside of [1.021 * hi, 0.979 * lo])
      expect(beyondHeld(uneven, 'gm_id', short, outside)).toEqual([lo, hi]);
  });

  it('gives a V* the ends that its gm/ID has', () => {
    const [lo, hi] = beyondHeld(uneven, 'vstar', short, 1e3)!;
    expect(2 / hi).toBeCloseTo(ends(short)[0], 9);
    expect(2 / lo).toBeCloseTo(ends(short)[1], 9);
  });
});
