import { describe, it, expect } from 'vitest';
import { validate, canonicalizeTable } from './index';
import { generateDemoDevice, scaleQuantities, signedMirrorDemo } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { makeGrid } from '../grid';
import { UNIT_SPACE } from '../units';
import type { Axis, DeviceTable, Grid, TableMeta } from '../types';

// --- builders ----------------------------------------------------------------

function axis(name: string, values: number[]): Axis {
  return { name, values: Float64Array.from(values) };
}

function makeTable(
  axes: Axis[],
  quantities: Record<string, number[]>,
  meta: TableMeta = {},
): DeviceTable {
  const shape = axes.map((a) => a.values.length);
  const q = new Map<string, Float64Array>();
  for (const [k, v] of Object.entries(quantities)) q.set(k, Float64Array.from(v));
  const grid: Grid = { axes, shape, quantities: q };
  return {
    id: { device: 'nch', corner: 'tt', temp: 27 },
    grid,
    meta,
  };
}

/** Build flat row-major gm/id columns from per-(l,vgs) functions. */
function fill(
  lvals: number[],
  vgsvals: number[],
  fn: (l: number, vgs: number) => number,
): number[] {
  const out: number[] = [];
  for (const l of lvals) for (const vgs of vgsvals) out.push(fn(l, vgs));
  return out;
}

// --- vgs-step ----------------------------------------------------------------

describe('validate: vgs step', () => {
  it('flags a 50 mV vgs step as a vgs-step warning', () => {
    const vgs = [0, 0.05, 0.1, 0.15]; // 50\u00a0mV spacing
    const t = makeTable([axis('vgs', vgs)], {
      gm: [1e-3, 1e-3, 1e-3, 1e-3],
      id: [1e-3, 1e-3, 1e-3, 1e-3],
    });
    const w = validate(t);
    const step = w.find((x) => x.rule === 'vgs-step');
    expect(step).toBeDefined();
    expect(step?.severity).toBe('warning');
    expect(step?.message).toMatch(/vgs step up to 50\u00a0mV exceeds 10\u00a0mV/);
  });

  it('does not flag a 10 mV step', () => {
    const vgs = [0, 0.01, 0.02, 0.03];
    const t = makeTable([axis('vgs', vgs)], {
      gm: [1e-3, 1e-3, 1e-3, 1e-3],
      id: [1e-3, 1e-3, 1e-3, 1e-3],
    });
    expect(validate(t).some((x) => x.rule === 'vgs-step')).toBe(false);
  });

  // A step is a difference of floats, so an axis at exactly 10 mV measures a hair either side of
  // 0.01 — 0.07 - 0.06 is 0.010000000000000009. None of these is a coarse sweep.
  const flatTable = (vgs: number[]): DeviceTable =>
    makeTable([axis('vgs', vgs)], {
      gm: vgs.map(() => 1e-3),
      id: vgs.map(() => 1e-3),
    });
  const stepWarning = (vgs: number[]) =>
    validate(flatTable(vgs)).find((x) => x.rule === 'vgs-step');

  it('does not flag a 10 mV axis built from floats', () => {
    const n = 121; // 0 … 1.2\u00a0V
    // As the demo device and most exporters build it: start + i·step.
    const scaled = Array.from({ length: n }, (_, i) => i * 0.01);
    // As a running sum, which drifts further from the decimal values with every step.
    const summed: number[] = [];
    for (let i = 0, v = 0; i < n; i++, v += 0.01) summed.push(v);
    // As parsed from decimal text ("0.07", …): the nearest double to each value.
    const parsed = scaled.map((v) => Number(v.toFixed(2)));
    // Far from zero too, where one ULP is larger: a PMOS sweep from -1.8 V.
    const negative = Array.from({ length: n }, (_, i) => -1.8 + i * 0.01);
    for (const vgs of [scaled, summed, parsed, negative]) {
      expect(Math.max(...vgs.slice(1).map((v, i) => v - vgs[i]))).toBeGreaterThan(0.01); // past it in floats
      expect(stepWarning(vgs)).toBeUndefined();
    }
  });

  it('still flags a step just past 10 mV, and says by how much', () => {
    const w = stepWarning([0, 0.01, 0.02004, 0.03]);
    expect(w).toBeDefined();
    expect(w?.message).toMatch(/10\.04\u00a0mV exceeds 10\u00a0mV/);
  });
});

// --- gm/ID ceiling -----------------------------------------------------------

describe('validate: gm/ID ceiling', () => {
  it('flags a gm/ID peaking at 60 as a gm-id-ceiling error', () => {
    // id chosen so gm/id reaches 60 at one sample.
    const vgs = [0.2, 0.4, 0.6];
    const gm = [6e-3, 6e-3, 6e-3];
    const id = [1e-4, 6e-3, 6e-3]; // gm/id = 60 at first sample
    const t = makeTable([axis('vgs', vgs)], { gm, id });
    const w = validate(t);
    const c = w.find((x) => x.rule === 'gm-id-ceiling');
    expect(c).toBeDefined();
    expect(c?.severity).toBe('error');
  });

  it('warns (not errors) when gm/ID is between 38.7 and 45', () => {
    const vgs = [0.2, 0.4];
    const gm = [4e-3, 4e-3];
    const id = [1e-4, 4e-3]; // gm/id = 40 -> above ceiling, below unit-error
    const t = makeTable([axis('vgs', vgs)], { gm, id });
    const c = validate(t).find((x) => x.rule === 'gm-id-ceiling');
    expect(c?.severity).toBe('warning');
  });

  it('is silent for physical gm/ID values', () => {
    const vgs = [0.2, 0.4];
    const gm = [4e-3, 4e-3];
    const id = [2e-4, 4e-3]; // gm/id = 20 max
    const t = makeTable([axis('vgs', vgs)], { gm, id });
    expect(validate(t).some((x) => x.rule === 'gm-id-ceiling')).toBe(false);
  });

  it('does not flag cold-corner gm/ID that is physical at −40 °C but would error at 27 °C', () => {
    const vgs = [0.2, 0.4];
    const gm = [4.8e-3, 4.8e-3];
    const id = [1e-4, 4.8e-3]; // gm/id = 48 at the first sample
    // 48 is under the −40 °C ceiling (1/U_T ≈ 49.8), so no flag …
    const cold = makeTable([axis('vgs', vgs)], { gm, id }, { temp: -40 });
    expect(validate(cold).some((x) => x.rule === 'gm-id-ceiling')).toBe(false);
    // … but the SAME data at 27 °C exceeds the 45 unit-error line → error.
    const room = makeTable([axis('vgs', vgs)], { gm, id }, { temp: 27 });
    expect(validate(room).find((x) => x.rule === 'gm-id-ceiling')?.severity).toBe('error');
  });

  it('tightens the ceiling at hot temperature (125 °C)', () => {
    const vgs = [0.2, 0.4];
    const gm = [3.2e-3, 3.2e-3];
    const id = [1e-4, 3.2e-3]; // gm/id = 32
    // At 125 °C the ceiling drops to ~29.2 (unit-error ~34), so 32 warns …
    const hot = makeTable([axis('vgs', vgs)], { gm, id }, { temp: 125 });
    expect(validate(hot).find((x) => x.rule === 'gm-id-ceiling')?.severity).toBe('warning');
    // … while 32 is comfortably physical at 27 °C (< 38.7).
    const room = makeTable([axis('vgs', vgs)], { gm, id }, { temp: 27 });
    expect(validate(room).some((x) => x.rule === 'gm-id-ceiling')).toBe(false);
  });

  it('skips the check gracefully when gm or id is absent', () => {
    const t = makeTable([axis('vgs', [0.2, 0.4])], { gm: [1e-3, 1e-3] });
    expect(validate(t).some((x) => x.rule === 'gm-id-ceiling')).toBe(false);
  });

  it('on an assumed temperature, names the colder reading and is no stronger than a warning', () => {
    // 48 at 27 °C is past the unit-error line; on a table that declared 27 °C that is an error.
    // Where the temperature was only assumed, a characterization at or below about -32 °C makes it
    // physical, so the finding names that reading and stays a warning.
    const vgs = [0.2, 0.4];
    const gm = [4.8e-3, 4.8e-3];
    const id = [1e-4, 4.8e-3];
    const filled = makeTable([axis('vgs', vgs)], { gm, id }, { filled: ['temp'] });
    const c = validate(filled).find((x) => x.rule === 'gm-id-ceiling');
    expect(c?.severity).toBe('warning');
    expect(c?.message).toContain('27\u00a0°C (assumed: no readable # temp:)');
    expect(c?.message).toMatch(
      /or a characterization at or below about -32\u00a0°C, where it is physical/,
    );
    const declared = makeTable([axis('vgs', vgs)], { gm, id }, { temp: 27 });
    const d = validate(declared).find((x) => x.rule === 'gm-id-ceiling');
    expect(d?.severity).toBe('error');
    expect(d?.message).not.toContain('assumed');
  });

  it('stays an error on an assumed temperature where no characterization temperature reaches it', () => {
    // gm/ID 1e4: a unit error at any temperature a table is taken at.
    const t = makeTable(
      [axis('vgs', [0.2, 0.4])],
      { gm: [1, 1], id: [1e-4, 1] },
      { filled: ['temp'] },
    );
    const c = validate(t).find((x) => x.rule === 'gm-id-ceiling');
    expect(c?.severity).toBe('error');
    expect(c?.message).not.toContain('or a characterization');
  });
});

// --- a dent in gm/ID ------------------------------------------------------------

describe('validate: gm/ID dent', () => {
  const LENGTHS = [0.18e-6, 0.5e-6, 1e-6, 2e-6];
  // The sweep of vds has 0.8 V and 1 V at equal distances from half of its end.
  const small = {
    W: 10e-6,
    lengths: LENGTHS,
    vds: { min: 0, max: 1.8, step: 0.2 },
    vsb: { min: -0.2, max: 0.2, step: 0.2 },
  };
  const ekv = generateEkvDevice(small);

  /** One point of a table: the value on each axis, the drain current and gm. */
  type Point = Record<'l' | 'vds' | 'vsb' | 'vgs' | 'id' | 'gm', number>;
  /** `t` with the id and gm that `change` gives at each point. */
  const changed = (t: DeviceTable, change: (p: Point) => { id?: number; gm?: number }) => {
    const col = (k: string) => t.grid.quantities.get(k) ?? new Float64Array(0);
    const [l, vds, vsb, vgs, id, gm] = ['l', 'vds', 'vsb', 'vgs', 'id', 'gm'].map(col);
    const nextId = id.slice();
    const nextGm = gm.slice();
    for (let i = 0; i < id.length; i++) {
      const p = { l: l[i], vds: vds[i], vsb: vsb[i], vgs: vgs[i], id: id[i], gm: gm[i] };
      const to = change(p);
      nextId[i] = to.id ?? p.id;
      nextGm[i] = to.gm ?? p.gm;
    }
    const quantities = new Map(t.grid.quantities).set('id', nextId).set('gm', nextGm);
    return { ...t, grid: { ...t.grid, quantities } };
  };
  /** `t` with gm/ID lowered by `depth` over a third of a decade of current, near gm/ID 20, at the
   *  points that `where` picks. */
  const dented = (depth: number, where: (p: Point) => boolean = () => true, t = ekv) =>
    changed(t, (p) => {
      const current = (p.id * p.l) / 10e-6;
      const inside = current > 4e-7 && current < 4e-7 * 10 ** (1 / 3);
      return inside && where(p) ? { gm: p.gm * (1 - depth) } : {};
    });
  const dent = (t: DeviceTable) => validate(t).filter((x) => x.rule === 'gm-id-dent');
  const skipped = (t: DeviceTable) =>
    validate(t).flatMap((x) =>
      x.rule === 'not-checked' && x.message.includes('dent') ? [x.message] : [],
    );

  it('finds none on either synthetic device, at any temperature', () => {
    const tables = [
      generateDemoDevice(),
      generateDemoDevice({ vds: small.vds, vsb: small.vsb }),
      ...[-40, 27, 125].map((tempC) => generateEkvDevice({ ...small, tempC })),
    ];
    for (const t of tables) {
      expect(dent(t)).toEqual([]);
      expect(skipped(t)).toEqual([]);
    }
  });

  it('warns once for the table, with the lengths, the depth and the range of gm/ID', () => {
    const w = dent(dented(0.05, (p) => p.l !== 0.5e-6));
    expect(w).toHaveLength(1);
    expect(w[0].severity).toBe('warning');
    // gm/ID was 23.1 to 19.7 S/A there before it was lowered. The curve bends, so the envelope that
    // spans the dent lies a little below it, and the dent is a little less than 5 %.
    expect(w[0].message).toBe(
      'gm/ID has a dent at L 180\u00a0nm and 1\u00a0µm to 2\u00a0µm, up to 4.6\u00a0% deep, ' +
        'at gm/ID 18.7 to 21.9\u00a0S/A. A real transistor does not have one, so the model may be ' +
        'wrong there. The tool uses the table as it is.',
    );
  });

  it('stays silent on a dent of 2 %', () => {
    expect(dent(dented(0.02))).toEqual([]);
  });

  it('changes no value of the table', () => {
    const t = dented(0.05);
    const before = ['id', 'gm'].map((k) => t.grid.quantities.get(k)?.slice());
    validate(t);
    expect(['id', 'gm'].map((k) => t.grid.quantities.get(k))).toEqual(before);
  });

  it('reads the middle drain voltage with the source at the body', () => {
    expect(dent(dented(0.05, (p) => p.vsb === 0 && Math.abs(p.vds - 1) < 0.01))).toHaveLength(1);
    expect(dent(dented(0.05, (p) => p.vsb !== 0 || Math.abs(p.vds - 1) > 0.01))).toEqual([]);
  });

  it('gives a signed p-channel export the same finding, before and after its signs are folded', () => {
    // Only the drain voltage that the check reads has the dent, so reading another one shows.
    const t = dented(0.05, (p) => Math.abs(p.vds - 1) < 0.01);
    const signed = scaleQuantities(signedMirrorDemo(t), { id: -1, gm: -1 });
    expect(dent(t)).toHaveLength(1);
    expect(dent(signed)).toEqual(dent(t));
    expect(dent(canonicalizeTable(signed))).toEqual(dent(t));
  });

  it('finds none where leakage sets the current at a low gate voltage', () => {
    // ID·L/W of 10 nA, above the smallest current that the check reads.
    const floor = (p: Point) => (10e-9 * 10e-6) / p.l;
    expect(dent(changed(ekv, (p) => ({ id: p.id + floor(p) })))).toEqual([]);
    // Leakage that falls as the gate voltage rises, with gm stored as a magnitude.
    const falling = changed(ekv, (p) => {
      const leak = 100 * floor(p) * Math.exp(-p.vgs / 0.05);
      return { id: p.id + leak, gm: Math.abs(p.gm - leak / 0.05) };
    });
    expect(dent(falling)).toEqual([]);
    expect(dent(dented(0.05, undefined, falling))).toHaveLength(1);
  });

  it('says that it did not run where the table lacks what it reads', () => {
    const NOT_CHECKED =
      'not checked: whether gm/ID has a dent that a real transistor does not have';
    const { W: _W, ...noWidth } = ekv.meta;
    expect(skipped({ ...ekv, meta: noWidth })).toEqual([
      `${NOT_CHECKED} — the table does not give the width of the simulated device`,
    ]);
    const column = { gm: [1e-3, 1e-3], id: [1e-4, 1e-4] };
    expect(skipped(makeTable([axis('vgs', [0.2, 0.4])], column, { W: 1e-6 }))).toEqual([
      `${NOT_CHECKED} — the table has no length column`,
    ]);
    const across = generateEkvDevice({ ...small, vds: { min: -0.6, max: 1.8, step: 0.6 } });
    const { polarity: _polarity, ...undeclared } = across.meta;
    expect(skipped({ ...across, meta: undeclared })[0]).toMatch(/through zero.* no polarity/);
    // At one length the current stays below the smallest one that the check reads.
    const off = changed(ekv, (p) => (p.l === 1e-6 ? { id: p.id * 1e-9, gm: p.gm * 1e-9 } : {}));
    expect(skipped(off)).toEqual([
      `${NOT_CHECKED}, at L 1\u00a0µm — fewer than three points have ID·L/W above 1\u00a0nA and gm/ID above 4\u00a0S/A`,
    ]);
  });
});

describe('validate: identity the importer filled in', () => {
  const findings = (meta: TableMeta) =>
    validate(makeTable([axis('vgs', [0.2, 0.4])], { gm: [1e-3, 1e-3], id: [1e-4, 1e-4] }, meta))
      .filter((w) => ['no-temp', 'no-corner', 'no-device'].includes(w.rule))
      .map((w) => [w.rule, w.severity]);

  it('says nothing on a table that declares its identity', () => {
    expect(findings({})).toEqual([]);
  });

  it('reports each filled-in field as information, in the order the record lists them', () => {
    expect(findings({ filled: ['device', 'corner', 'temp'] })).toEqual([
      ['no-device', 'info'],
      ['no-corner', 'info'],
      ['no-temp', 'info'],
    ]);
  });

  it('names what rests on an assumed temperature', () => {
    const t = makeTable([axis('vgs', [0.2, 0.4])], { gm: [1e-3, 1e-3] }, { filled: ['temp'] });
    const w = validate(t).find((x) => x.rule === 'no-temp');
    expect(w?.message).toContain('read at 27\u00a0°C');
    expect(w?.message).toContain('kT');
    expect(w?.message).toContain('gm/ID ceiling');
  });
});

describe('validate: recognized headers it could not read', () => {
  const unread = (extra: Record<string, string>, meta: TableMeta = {}) =>
    validate(makeTable([axis('vgs', [0.2, 0.4])], { gm: [1e-3, 1e-3] }, { ...meta, extra }))
      .filter((w) => w.rule === 'unreadable-header')
      .map((w) => ({ severity: w.severity, location: w.location, message: w.message }));

  it('names the header, what it holds, what it should hold and what goes unread', () => {
    const [w] = unread({ W: '1u' });
    expect(w.severity).toBe('warning');
    expect(w.location).toBe('W');
    expect(w.message).toContain('its # W: header reads "1u", which could not be read');
    expect(w.message).toContain('a number in metres');
    expect(w.message).toContain('no device can be sized');
  });

  it('warns on the temperature, the width and the polarity, and informs on the rest', () => {
    const got = unread({
      Temp: '300K',
      AVT: '5m',
      abeta: '1%um',
      FCO: '2meg',
      EF: '0',
      polarity: 'pmos4',
      type: 'core',
    });
    expect(got.map((w) => [w.location, w.severity])).toEqual([
      ['Temp', 'warning'],
      ['AVT', 'info'],
      ['abeta', 'info'],
      ['FCO', 'info'],
      ['EF', 'warning'],
      ['polarity', 'warning'],
      ['type', 'warning'],
    ]);
    expect(got[0].message).toContain('read at 27\u00a0°C');
    expect(got[4].message).toContain('flicker noise is taken to fall as 1/f');
    expect(got[5].message).toContain('declares no polarity');
  });

  it('says the temperature header could not be read, not that there was none', () => {
    const t = makeTable(
      [axis('vgs', [0.2, 0.4])],
      { gm: [1e-3, 1e-3] },
      { filled: ['temp'], extra: { temp: '125C' } },
    );
    const w = validate(t);
    expect(w.some((x) => x.rule === 'no-temp')).toBe(false);
    expect(w.find((x) => x.rule === 'unreadable-header')?.message).toMatch(
      /^its # temp: header reads "125C", which could not be read/,
    );
  });

  it('is information only where another header of the file gave the value', () => {
    const [t] = unread({ temp: '85C' }, { temp: 85 });
    expect(t.severity).toBe('info');
    expect(t.message).toContain('read from another header of the file instead (85)');
    const [w] = unread({ width: '1u' }, { W: 1e-6 });
    expect(w.severity).toBe('info');
    expect(w.message).not.toContain('no device can be sized');
  });

  it('leaves every other carried header alone', () => {
    expect(unread({ mostab: '0.1', source: 'lab', license: 'CC-BY' })).toEqual([]);
  });
});

describe('validate: the smallest width of the device', () => {
  const of = (meta: TableMeta) =>
    validate(makeTable([axis('vgs', [0.2, 0.4])], { gm: [1e-3, 1e-3] }, meta)).filter(
      (w) => w.location === 'min_width',
    );

  it('warns on a value that it could not read, because no width is then checked', () => {
    const [w] = of({ W: 1e-6, extra: { min_width: '0.42u' } });
    expect(w.severity).toBe('warning');
    expect(w.message).toContain('its # min_width: header reads "0.42u", which could not be read');
    expect(w.message).toContain('no width sized on the table is checked');
  });

  it('warns on a value above the width of the simulated device, and on no other', () => {
    const [w] = of({ W: 1e-6, minWidth: 1.2e-6 });
    expect([w.rule, w.severity]).toEqual(['min-width', 'warning']);
    expect(w.message).toMatch(
      /1\.2\u00a0µm, which is above the finger width of the simulated device, 1\u00a0µm/,
    );
    for (const minWidth of [undefined, 4.2e-7, 1e-6]) expect(of({ W: 1e-6, minWidth })).toEqual([]);
    expect(of({ minWidth: 4.2e-7 })).toEqual([]);
  });
});

describe('validate: a signed p-channel export without a readable polarity', () => {
  const signed = generateDemoDevice();
  const negated = scaleQuantities(signed, { id: -1 });
  const ids = (meta: TableMeta) =>
    validate({ ...negated, meta: { ...negated.meta, ...meta } }).filter(
      (w) => w.rule === 'id-sign',
    );

  it('names the missing polarity where the drain current is negative over most of the table', () => {
    const [w] = ids({ polarity: undefined });
    expect(w.severity).toBe('warning');
    expect(w.message).toContain('the table declares no polarity (# polarity:)');
    expect(w.message).toContain('write # polarity: p');
  });

  it('names a polarity header that could not be read', () => {
    const [w] = ids({ polarity: undefined, extra: { polarity: 'pmos4' } });
    expect(w.message).toContain('its # polarity: header reads "pmos4"');
  });

  it('says nothing of a declared polarity, or of a table whose current is positive', () => {
    expect(ids({ polarity: { device: 'p', signedInput: false } })).toEqual([]);
    expect(validate(signed).some((w) => w.rule === 'id-sign')).toBe(false);
  });
});

// --- unit-vgs ----------------------------------------------------------------

describe('validate: unit-vgs', () => {
  it('flags |vgs|=300 as a unit-vgs error', () => {
    const vgs = [0, 100, 200, 300]; // looks like mV stored as V
    const t = makeTable([axis('vgs', vgs)], {
      gm: [1e-3, 1e-3, 1e-3, 1e-3],
      id: [1e-3, 1e-3, 1e-3, 1e-3],
    });
    const w = validate(t);
    const u = w.find((x) => x.rule === 'unit-vgs');
    expect(u).toBeDefined();
    expect(u?.severity).toBe('error');
    // The value in the prefix that fits it, no bars.
    expect(u?.message).toBe('vgs reaches 300\u00a0V in magnitude — axis is likely in mV, not V');
  });
});

// --- non-monotonic -----------------------------------------------------------

describe('validate: monotonicity', () => {
  it('flags a non-strictly-increasing vgs axis', () => {
    const vgs = [0, 0.1, 0.1, 0.2]; // duplicate -> not strictly increasing
    const t = makeTable([axis('vgs', vgs)], {
      gm: [1e-3, 1e-3, 1e-3, 1e-3],
      id: [1e-3, 1e-3, 1e-3, 1e-3],
    });
    const m = validate(t).find((x) => x.rule === 'non-monotonic');
    expect(m).toBeDefined();
    expect(m?.severity).toBe('error');
  });
});

// --- gds along vds (info) -------------------------------------------------------

describe('validate: gds along vds', () => {
  it('emits an info when gds never falls along vds in a slice', () => {
    const l = [1e-7];
    const vds = [0.1, 0.2, 0.3];
    const vgs = [0.5];
    // axes order: l, vds, vgs -> gds rising monotonically
    const gdsCol = [1e-6, 2e-6, 3e-6]; // rising along vds, never falls
    const t = makeTable([axis('l', l), axis('vds', vds), axis('vgs', vgs)], {
      gds: gdsCol,
      gm: [1, 1, 1],
      id: [1, 1, 1],
    });
    const info = validate(t).find((x) => x.rule === 'gds-never-falls');
    expect(info).toBeDefined();
    expect(info?.severity).toBe('info');
  });

  it('does not emit gds-never-falls when gds falls', () => {
    const l = [1e-7];
    const vds = [0.1, 0.2, 0.3];
    const vgs = [0.5];
    const gdsCol = [3e-6, 2e-6, 1e-6]; // falls along vds
    const t = makeTable([axis('l', l), axis('vds', vds), axis('vgs', vgs)], { gds: gdsCol });
    expect(validate(t).some((x) => x.rule === 'gds-never-falls')).toBe(false);
    expect(validate(t).some((x) => x.rule === 'not-checked')).toBe(false);
  });

  describe('gds at vds = 0', () => {
    const table = generateEkvDevice({
      lengths: [5e-7],
      vds: { min: 0, max: 0.6, step: 0.05 },
      vsb: { min: 0, max: 0.6, step: 0.3 },
      vgs: { min: 0, max: 1, step: 0.1 },
    });
    const [vsb, vgs] = table.grid.shape.slice(2);
    const found = (t: DeviceTable) => validate(t).filter((x) => x.rule === 'gds-at-zero');
    const withGds = (gds: (g: number, at: number) => number): DeviceTable => ({
      ...table,
      grid: makeGrid(
        [...table.grid.axes],
        new Map(table.grid.quantities).set('gds', table.grid.quantities.get('gds')!.map(gds)),
      ),
    });

    it('is a finding where one point does not fit the current, on a signed table too', () => {
      expect(found(table)).toEqual([]);
      const one = withGds((g, at) => (at === vgs + 6 ? 5 * g : g));
      const said =
        'at 1 of 33 points, the first at l = 500 nm, vsb = 300 mV and vgs = 600 mV. So the tool reads ' +
        'the whole table between 0 V and 50 mV without gds, and a current there is less exact.';
      expect(found(one)).toMatchObject([{ severity: 'warning', location: 'gds' }]);
      expect(found(one)[0].message).toContain(said.replace(/ (?=[nm]?[mV]\b)/g, UNIT_SPACE));
      expect(found(signedMirrorDemo(one))).toHaveLength(1);
      // Away from 0 V, gds is not what the current starts from.
      expect(found(withGds((g, at) => (at >= vsb * vgs ? 5 * g : g)))).toEqual([]);
    });

    it('is no finding for a model with a current at vds = 0', () => {
      const saturated = generateDemoDevice({ vds: { min: 0, max: 0.9, step: 0.3 } });
      expect(found(saturated)).toEqual([]);
    });
  });

  it('records the check as not run, naming the column, where the table has no gds', () => {
    const t = makeTable([axis('l', [1e-7]), axis('vds', [0.1, 0.2, 0.3]), axis('vgs', [0.5])], {
      gm: [1, 1, 1],
      id: [1, 1, 1],
    });
    const skipped = validate(t).filter((x) => x.rule === 'not-checked' && x.location === 'gds');
    expect(skipped).toEqual([
      {
        rule: 'not-checked',
        severity: 'info',
        message: 'not checked: whether gds falls along vds — ' + 'the table has no gds column',
        location: 'gds',
      },
    ]);
    // A skipped check is not a passed one, and not a failed one either.
    expect(validate(t).some((x) => x.rule === 'gds-never-falls')).toBe(false);
  });

  it('records the check as not run along a sweep of one value', () => {
    const t = makeTable([axis('l', [1e-7]), axis('vds', [0.6]), axis('vgs', [0.4, 0.5, 0.6])], {
      gds: [1e-6, 2e-6, 3e-6],
      gm: [1, 2, 3],
      id: [1, 2, 3],
    });
    const skipped = validate(t).filter((x) => x.rule === 'not-checked' && x.location === 'vds');
    expect(skipped.map((x) => [x.location, x.message])).toEqual([
      [
        'vds',
        'not checked: whether gds falls along vds — ' + 'the table holds vds at a single value',
      ],
    ]);
  });

  // gds along vds, in the axis's own ascending order, for a one-L table with vgs held at one
  // value, and the polarity the table declares (none by default).
  const alongVds = (values: number[], gds: number[], meta: TableMeta = {}) =>
    makeTable([axis('l', [1e-6]), axis('vds', values), axis('vgs', [0.9])], { gds }, meta);
  const flagged = (t: DeviceTable) => validate(t).some((x) => x.rule === 'gds-never-falls');
  const skipped = (t: DeviceTable) =>
    validate(t)
      .filter((x) => x.rule === 'not-checked')
      .map((x) => [x.location, x.message]);
  const NOT_CHECKED = 'not checked: whether gds falls along vds — ';
  const nPol: TableMeta = { polarity: { device: 'n', signedInput: false } };
  const pPol: TableMeta = { polarity: { device: 'p', signedInput: true } };

  // Saturating: gds falls as |vds| grows.
  const falling = [6.7e-8, 2e-8, 5e-9, 8.8e-10]; // at |vds| 0.1, 0.6, 1.2, 1.8
  const neg = [-1.8, -1.2, -0.6, -0.1];
  const pos = [0.1, 0.6, 1.2, 1.8];

  it('does not flag a signed PMOS slice whose gds falls with |vds|', () => {
    // Stored ascending (-1.8 first), so the column reads the falling curve back to front.
    expect(flagged(alongVds(neg, [...falling].reverse()))).toBe(false);
    expect(flagged(alongVds(neg, [...falling].reverse(), pPol))).toBe(false);
  });

  it('flags a signed PMOS slice whose gds never falls with |vds|', () => {
    // Rising with |vds|: read ascending from -1.8 it falls, which must not pass.
    expect(flagged(alongVds(neg, [...falling]))).toBe(true);
  });

  it('does not flag an NMOS slice whose gds falls with vds', () => {
    expect(flagged(alongVds(pos, [...falling]))).toBe(false);
  });

  it('flags an NMOS slice whose gds never falls with vds', () => {
    expect(flagged(alongVds(pos, [...falling].reverse()))).toBe(true);
  });

  it('walks a p-channel table exported as magnitudes toward larger vds', () => {
    // A p-channel device characterized with positive vds: the magnitude, not the declared
    // polarity, orders a sweep that does not cross zero.
    expect(flagged(alongVds(pos, [...falling], pPol))).toBe(false);
    expect(flagged(alongVds(pos, [...falling].reverse(), pPol))).toBe(true);
  });

  // A typical export ends its sweep at exactly zero: -VDD..0 for PMOS, 0..VDD for NMOS.
  it('walks a signed PMOS sweep that ends at 0 toward larger |vds|', () => {
    const to0 = [-1.8, -1.2, -0.6, 0];
    expect(flagged(alongVds(to0, [1e-9, 5e-9, 2e-8, 7e-8]))).toBe(false);
    expect(flagged(alongVds(to0, [7e-8, 2e-8, 5e-9, 1e-9]))).toBe(true);
  });

  it('walks an NMOS sweep that starts at 0 toward larger vds', () => {
    const from0 = [0, 0.6, 1.2, 1.8];
    expect(flagged(alongVds(from0, [7e-8, 2e-8, 5e-9, 1e-9]))).toBe(false);
    expect(flagged(alongVds(from0, [1e-9, 5e-9, 2e-8, 7e-8]))).toBe(true);
  });

  describe('along a vds sweep that crosses zero', () => {
    const cross = [-0.6, -0.1, 0.1, 0.6];
    // Saturating toward positive vds (an n-channel device) and toward negative (a p-channel one).
    const nSat = [2e-6, 1e-6, 5e-8, 1e-8];
    const pSat = [1e-8, 5e-8, 1e-6, 2e-6];

    it('walks toward positive vds on a declared n-channel table', () => {
      expect(flagged(alongVds(cross, nSat, nPol))).toBe(false);
      expect(flagged(alongVds(cross, pSat, nPol))).toBe(true);
      expect(skipped(alongVds(cross, nSat, nPol))).toEqual([]);
    });

    it('walks toward negative vds on a declared p-channel table', () => {
      expect(flagged(alongVds(cross, pSat, pPol))).toBe(false);
      expect(flagged(alongVds(cross, nSat, pPol))).toBe(true);
      expect(skipped(alongVds(cross, pSat, pPol))).toEqual([]);
    });

    it('does not run the check on a table that declares no polarity, and says why, once', () => {
      // Two lengths: the reason is given once for the shared axis, and no slice is judged.
      const t = makeTable([axis('l', [1e-6, 2e-6]), axis('vds', cross), axis('vgs', [0.9])], {
        gds: [...nSat, ...pSat],
      });
      expect(flagged(t)).toBe(false);
      expect(skipped(t)).toEqual([
        [
          'vds',
          NOT_CHECKED +
            'vds runs from -0.6\u00a0V to 0.6\u00a0V, through zero, and the table declares no polarity, ' +
            'so the direction in which the device saturates is not known',
        ],
      ]);
    });
  });

  describe('without a vds axis', () => {
    // At fixed vds a healthy device's gds rises with |vgs|: there is nothing to judge from.
    const vgsOnly = (values: number[], gds: number[]) =>
      makeTable([axis('l', [1e-6]), axis('vgs', values)], { gds });

    it('does not flag a healthy NMOS or signed PMOS table, and says why', () => {
      for (const t of [
        vgsOnly([0.3, 0.6, 0.9, 1.2], [1e-9, 2e-8, 3e-7, 1e-6]),
        vgsOnly([-1.2, -0.9, -0.6, -0.3], [1e-6, 3e-7, 2e-8, 1e-9]),
      ]) {
        expect(flagged(t)).toBe(false);
        expect(skipped(t)).toEqual([['vds', NOT_CHECKED + 'the table has no vds axis']]);
      }
    });
  });

  it('says nothing about a check the demo table can run', () => {
    const swept = generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.05 } });
    // It stores no cgd, so what its cgg holds is the one thing left open.
    const overlap = [
      'cgd',
      'not checked: whether cgg, cgs and cgd include the overlap capacitance — ' +
        'the table has no cgd column',
    ];
    expect(skipped(swept)).toEqual([overlap]);
    // The default demo device sweeps no vds, so the check of gds along vds is the one it cannot run.
    expect(skipped(generateDemoDevice())).toEqual([
      ['vds', NOT_CHECKED + 'the table has no vds axis'],
      overlap,
    ]);
  });
});

// --- per-L-slice multi-slice -------------------------------------------------

describe('validate: multi L-slice', () => {
  it('reports a coarse vgs step ONCE for the shared axis, not per L-slice', () => {
    const l = [1e-7, 2e-7];
    const vgs = [0, 0.05, 0.1];
    const gm = fill(l, vgs, () => 1e-3);
    const id = fill(l, vgs, () => 1e-3);
    const t = makeTable([axis('l', l), axis('vgs', vgs)], { gm, id });
    const steps = validate(t).filter((x) => x.rule === 'vgs-step');
    // One vgs values array serves every slice — one defect is one finding.
    expect(steps.length).toBe(1);
    expect(steps[0].location).toBe('vgs');
  });
});

// --- deepened data-trust checks ----------------------------------------------

describe('validate: gm consistency with d(id)/d(vgs)', () => {
  const vgs = [0.1, 0.2, 0.3, 0.4];
  const id = [1e-3, 1.1e-3, 1.2e-3, 1.3e-3]; // slope 1e-3 ⇒ FD gm = 1e-3

  it('warns when stored gm disagrees with the id derivative', () => {
    const t = makeTable([axis('vgs', vgs)], { id, gm: [5e-3, 5e-3, 5e-3, 5e-3] }); // 5× FD
    const c = validate(t).find((x) => x.rule === 'gm-consistency');
    expect(c).toBeDefined();
    expect(c?.severity).toBe('warning');
    // A percentage is set off from its number, as every unit is.
    expect(c?.message).toMatch(/on \d+\u00a0% of a vgs sweep/);
  });

  it('is silent when stored gm equals the id derivative', () => {
    const t = makeTable([axis('vgs', vgs)], { id, gm: [1e-3, 1e-3, 1e-3, 1e-3] });
    expect(validate(t).some((x) => x.rule === 'gm-consistency')).toBe(false);
  });

  it('does NOT warn on a valid signed PMOS sweep (magnitude comparison)', () => {
    // vgs ascends (signed, left untouched by canonicalization); |id| decreases, so
    // d(id)/d(vgs) is negative while magnitude gm is positive. Compared as magnitudes
    // these agree: |−5e-3| == 5e-3 — no false "mislabeled" flag.
    const t = makeTable([axis('vgs', [-0.6, -0.4, -0.2])], {
      id: [3e-3, 2e-3, 1e-3], // magnitudes, falling with ascending vgs
      gm: [5e-3, 5e-3, 5e-3], // = |d(id)/d(vgs)| = |−2e-3/0.4|
    });
    expect(validate(t).some((x) => x.rule === 'gm-consistency')).toBe(false);
    expect(validate(t).some((x) => x.rule === 'id-non-monotonic')).toBe(false);
  });

  it('catches a single corrupted bias plane (per-line, not slice-wide median)', () => {
    // 3 vds planes over the same L; gm is 10× wrong on ONLY the last plane. A pooled
    // slice median (33% bad) would miss it; a per-line bad-fraction must catch it.
    const vds = [0.4, 0.8, 1.2];
    const idLine = [1e-3, 1.1e-3, 1.2e-3, 1.3e-3]; // FD gm = 1e-3
    const id3 = [...idLine, ...idLine, ...idLine];
    const gm3 = [
      1e-3,
      1e-3,
      1e-3,
      1e-3, // plane 0 correct
      1e-3,
      1e-3,
      1e-3,
      1e-3, // plane 1 correct
      1e-2,
      1e-2,
      1e-2,
      1e-2, // plane 2 corrupted (10×)
    ];
    const t = makeTable([axis('l', [1e-7]), axis('vds', vds), axis('vgs', vgs)], {
      id: id3,
      gm: gm3,
    });
    expect(validate(t).some((x) => x.rule === 'gm-consistency')).toBe(true);
  });
});

describe('validate: non-finite / id-monotonic / gm-sign', () => {
  it('flags a NaN/Inf island as a non-finite error', () => {
    const vgs = [0.1, 0.2, 0.3];
    const t = makeTable([axis('vgs', vgs)], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      gds: [1e-6, NaN, 1e-6],
    });
    const f = validate(t).find((x) => x.rule === 'non-finite');
    expect(f?.severity).toBe('error');
    expect(f?.message).toMatch(/gds/);
  });

  it('flags id that both rises and falls along vgs', () => {
    const t = makeTable([axis('vgs', [0.1, 0.2, 0.3, 0.4])], {
      id: [1e-3, 2e-3, 1.5e-3, 3e-3], // up, down, up
      gm: [1e-3, 1e-3, 1e-3, 1e-3],
    });
    const m = validate(t).find((x) => x.rule === 'id-non-monotonic');
    expect(m?.severity).toBe('warning');
  });

  it('flags a negative gm value', () => {
    const t = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, -1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
    });
    const s = validate(t).find((x) => x.rule === 'gm-sign');
    expect(s?.severity).toBe('warning');
  });

  it('does NOT flag id rising in one bias plane and falling in another (per-line)', () => {
    // Two vds planes, each individually monotonic (one up, one down). Tracking
    // up/down slice-wide would falsely cry "glitch"; per-line must not.
    const t = makeTable(
      [axis('l', [1e-7]), axis('vds', [0.4, 0.8]), axis('vgs', [0.1, 0.2, 0.3, 0.4])],
      {
        id: [
          1e-3, 2e-3, 3e-3, 4e-3, /* plane 1 rising */ 4e-3, 3e-3, 2e-3, 1e-3 /* plane 2 falling */,
        ],
        gm: new Array(8).fill(1e-2), // = |central FD| on both planes ⇒ no gm-consistency noise
      },
    );
    expect(validate(t).some((x) => x.rule === 'id-non-monotonic')).toBe(false);
  });
});

describe('validate: clean demo triggers none of the deepened checks', () => {
  it('the analytic EKV demo is consistent, finite, monotonic, and noise-clean', () => {
    const w = validate(generateDemoDevice({ vds: { min: 0.3, max: 1.2, step: 0.05 } }));
    // Including the noise/sign checks: the demo ships a constant gamma, sth>0, sfl>0, gds>0, cgg>0.
    const noisy = new Set([
      'gm-consistency',
      'id-non-monotonic',
      'non-finite',
      'gm-sign',
      'gds-sign',
      'cap-sign',
      'noise-psd',
      'gamma-range',
    ]);
    expect(w.filter((x) => noisy.has(x.rule))).toEqual([]);
  });
});

describe('validate: the bias sweeps a table does not carry', () => {
  // What a table can be used for, said at import: information about valid data, so never a
  // warning, and never said of a table that has the sweep.
  const VDS = { min: 0, max: 1.2, step: 0.3 };
  const VSB = { min: 0, max: 0.6, step: 0.3 };
  const sweepFindings = (t: DeviceTable) =>
    validate(t).filter((w) => w.rule === 'no-vds-sweep' || w.rule === 'no-vsb-sweep');

  it('is silent on a table that sweeps both, in either polarity', () => {
    const swept = generateDemoDevice({ vds: VDS, vsb: VSB });
    expect(sweepFindings(swept)).toEqual([]);
    // A signed PMOS table sweeps vds downward from zero; a negative sweep is still a sweep.
    const pmos = signedMirrorDemo(swept);
    expect(pmos.grid.axes.find((a) => a.name === 'vds')?.values[0]).toBeLessThan(0);
    expect(sweepFindings(pmos)).toEqual([]);
    expect(sweepFindings(canonicalizeTable(pmos))).toEqual([]);
  });

  it('says what a table with no vds column cannot size — as information, not a warning', () => {
    const w = sweepFindings(generateDemoDevice({ vsb: VSB }));
    expect(w.map((x) => [x.rule, x.severity, x.location])).toEqual([
      ['no-vds-sweep', 'info', 'vds'],
    ]);
    // What it rules out: every device a design sheet sizes, since each one states its drain
    // voltage and the table records none.
    expect(w[0].message).toMatch(/no vds sweep \(no vds column\): it plots, but no design sheet/);
    expect(w[0].message).toMatch(/can size a device from it/);
    expect(w[0].message).toMatch(/drain voltage/);
  });

  it('says a table with no vsb column is taken as vsb = 0, and what that rules out', () => {
    const w = sweepFindings(generateDemoDevice({ vds: VDS }));
    expect(w.map((x) => [x.rule, x.severity, x.location])).toEqual([
      ['no-vsb-sweep', 'info', 'vsb'],
    ]);
    expect(w[0].message).toMatch(/no vsb sweep/);
    expect(w[0].message).toMatch(/vsb = 0(?![.\d])/);
  });

  it('raises both on a table that sweeps only length and gate voltage', () => {
    expect(sweepFindings(generateDemoDevice()).map((x) => x.rule)).toEqual([
      'no-vds-sweep',
      'no-vsb-sweep',
    ]);
  });

  it('names the one value of an axis that is there but not swept', () => {
    const once = generateDemoDevice({
      vds: { min: 0.9, max: 0.9, step: 0.1 },
      vsb: { min: 0.3, max: 0.3, step: 0.1 },
    });
    const w = sweepFindings(once);
    expect(w.map((x) => [x.rule, x.severity])).toEqual([
      ['no-vds-sweep', 'info'],
      ['no-vsb-sweep', 'info'],
    ]);
    expect(w[0].message).toMatch(/no vds sweep/);
    expect(w[0].message).toMatch(/vds = 0\.9/);
    // One drain voltage is one a device can state, so the message excludes only the others.
    expect(w[0].message).toMatch(/any other drain voltage, or connects as a diode/);
    expect(w[0].message).not.toMatch(/no design sheet/);
    // A table taken with the body biased is not a body-grounded table, and is not called one.
    expect(w[1].message).toMatch(/no vsb sweep/);
    expect(w[1].message).toMatch(/vsb = 0\.3/);
    expect(w[1].message).not.toMatch(/vsb = 0(?![.\d])/);
    // Nor does it answer for a sheet that says nothing about the body, which means vsb = 0.
    expect(w[1].message).toMatch(/leaves the body bias out has to state it/);
    const atBody = sweepFindings(generateDemoDevice({ vsb: { min: 0, max: 0, step: 0.1 } }));
    expect(atBody.at(-1)?.message).not.toMatch(/has to state it/);
  });

  it('says what a table with one length, or none, can size', () => {
    const lengthFindings = (t: DeviceTable) => validate(t).filter((w) => w.rule === 'no-l-sweep');
    expect(lengthFindings(generateDemoDevice())).toEqual([]);
    const one = lengthFindings(generateDemoDevice({ lengths: [0.5e-6] }));
    expect(one.map((x) => [x.severity, x.location])).toEqual([['info', 'l']]);
    expect(one[0].message).toMatch(/l = 5e-7\): it plots, and .* at that length only/);
    const none = lengthFindings(
      makeTable([axis('vgs', [0.1, 0.2, 0.3])], { gm: [1e-3, 1e-3, 1e-3] }),
    );
    expect(none.map((x) => x.severity)).toEqual(['info']);
    expect(none[0].message).toMatch(/no l column\): it plots, but no device can be sized from it/);
  });

  it('adds nothing above information severity to a table that lacks the sweeps', () => {
    const bare = validate(generateDemoDevice());
    const swept = validate(generateDemoDevice({ vds: VDS, vsb: VSB }));
    const loud = (ws: readonly { severity: string; rule: string }[]): string[] =>
      ws.filter((w) => w.severity !== 'info').map((w) => w.rule);
    expect(loud(bare)).toEqual(loud(swept));
  });
});

describe('validate: deepened sign / noise / gamma checks', () => {
  it('flags a flicker slope no device has, from its column or its header', () => {
    const cols = { gm: [1e-3, 1e-3, 1e-3], id: [1e-3, 2e-3, 3e-3] };
    const vgs = [axis('vgs', [0.1, 0.2, 0.3])];
    const said = (t: DeviceTable) =>
      validate(t)
        .filter((x) => x.rule === 'ef-range')
        .map((x) => [x.severity, x.message.split(',')[0]]);
    expect(said(makeTable(vgs, { ...cols, ef: [0.9, 1.1, 0.8] }))).toEqual([]);
    expect(said(makeTable(vgs, { ...cols, ef: [0.9, 11, 0.8] }))).toEqual([
      ['warning', 'the flicker slope ef has 1 value(s) outside [0.5'],
    ]);
    const plain = makeTable(vgs, cols);
    expect(said({ ...plain, meta: { ...plain.meta, EF: 0.9 } })).toEqual([]);
    expect(said({ ...plain, meta: { ...plain.meta, EF: 9 } })).toHaveLength(1);
  });

  it('flags a negative gds value', () => {
    const t = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      gds: [1e-6, -1e-6, 1e-6],
    });
    expect(validate(t).find((x) => x.rule === 'gds-sign')?.severity).toBe('warning');
  });

  it('flags a negative cgg but NOT a legitimately-signed cross-capacitance', () => {
    const badCgg = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      cgg: [1e-15, -1e-15, 1e-15],
    });
    expect(validate(badCgg).find((x) => x.rule === 'cap-sign')?.severity).toBe('warning');
    // cross/trans-caps (cgd, …) are legitimately negative by convention → must NOT warn.
    const signedCgd = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      cgg: [1e-15, 1e-15, 1e-15],
      cgd: [-1e-16, -1e-16, -1e-16],
    });
    expect(validate(signedCgd).some((x) => x.rule === 'cap-sign')).toBe(false);
  });

  it('flags a non-positive noise PSD as an error (it poisons input-referred noise)', () => {
    const t = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      sth: [1e-20, 0, 1e-20],
      sfl: [1e-20, 1e-20, -1e-20],
    });
    const w = validate(t).filter((x) => x.rule === 'noise-psd');
    expect(w.length).toBe(2); // one for sth, one for sfl
    expect(w.every((x) => x.severity === 'error')).toBe(true);
  });

  it('allows flicker noise of exactly 0 where no drain current flows, and nowhere else', () => {
    // A table swept from vds = 0 carries points with id = 0, where a simulator's flicker noise
    // is exactly 0. That is the data, not a defect; thermal noise never reads 0.
    const atZero = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [0, 2e-3, 3e-3],
      sth: [1e-25, 1e-25, 1e-25],
      sfl: [0, 1e-20, 1e-20],
    });
    expect(validate(atZero).filter((x) => x.rule === 'noise-psd')).toEqual([]);
    // Zero flicker noise where current flows is still an error, as is zero thermal noise at id 0.
    const flowing = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [0, 2e-3, 3e-3],
      sth: [0, 1e-25, 1e-25],
      sfl: [0, 0, 1e-20],
    });
    expect(
      validate(flowing)
        .filter((x) => x.rule === 'noise-psd')
        .map((x) => x.location),
    ).toEqual(['sth', 'sfl']);
  });

  it('flags an out-of-band gamma but allows a high short-channel gamma', () => {
    const bad = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      gamma: [0.7, 5.0, 0.7], // 5.0 > 4.0 → unit/model error
    });
    expect(validate(bad).find((x) => x.rule === 'gamma-range')?.severity).toBe('warning');
    // Valid deep-submicron γ (up to ~3) must NOT be flagged.
    const shortChan = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      gm: [1e-3, 1e-3, 1e-3],
      id: [1e-3, 2e-3, 3e-3],
      gamma: [0.7, 2.5, 3.5],
    });
    expect(validate(shortChan).some((x) => x.rule === 'gamma-range')).toBe(false);
  });

  it('flags a thermal-noise column whose γ at full drive no transistor reaches', () => {
    // The demo's sth is 4kT·(gm + gmb) with γ = 1. Scaled by 1e6 — a µ-prefixed export — it reads γ = 1e6
    // at the full-drive point (shortest L, largest vgs and vds, body at the source), which is a
    // unit error and nothing a device does.
    const dev = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.6, step: 0.3 },
    });
    expect(validate(dev).filter((x) => x.rule === 'noise-factor')).toEqual([]);
    // Where gm collapses and the channel noise does not — the low-vds triode corner of real data —
    // γ runs far out of any band, and that is the device, not the unit: those points are not read.
    const vds = dev.grid.quantities.get('vds') as Float64Array;
    const sth = dev.grid.quantities.get('sth') as Float64Array;
    const triode = new Map(dev.grid.quantities);
    triode.set(
      'sth',
      sth.map((x, i) => (vds[i] < 0.6 ? x * 1e6 : x)),
    );
    const noisyTriode = { ...dev, grid: makeGrid([...dev.grid.axes], triode) };
    expect(validate(noisyTriode).filter((x) => x.rule === 'noise-factor')).toEqual([]);
    const slipped = validate(scaleQuantities(dev, { sth: 1e6 })).filter(
      (x) => x.rule === 'noise-factor',
    );
    expect(slipped.map((x) => x.severity)).toEqual(['warning']);
    expect(slipped[0].message).toMatch(
      /γ = sth\/\(4\*k\*T\*\(gm\+gmb\)\) = 1\.00e\+6 at the table's full-drive point \(l = 1\.8e-7, vds = 1\.2, vsb = 0, vgs = 1\.2\)/,
    );
    // Low by the same factor is the same slip.
    expect(validate(scaleQuantities(dev, { sth: 1e-6 })).map((x) => x.rule)).toContain(
      'noise-factor',
    );
    // A signed PMOS export is read at its most negative gate and drain voltages.
    expect(validate(signedMirrorDemo(dev)).filter((x) => x.rule === 'noise-factor')).toEqual([]);
    const pSlip = validate(scaleQuantities(signedMirrorDemo(dev), { sth: 1e6 })).find(
      (x) => x.rule === 'noise-factor',
    );
    expect(pSlip?.message).toMatch(/vds = -1\.2, vsb = 0, vgs = -1\.2/);
  });

  it('names a stored column that shadows a derived quantity, but not a stored gamma', () => {
    // `gamma` is a base quantity the namespace also derives from sth. A stored column of it is the
    // documented input, kept as read by the charts and the sizer alike, so there is no
    // disagreement to name; a stored `ft` is read by charts and re-derived by the sizer.
    const cols = { gm: [1e-3, 2e-3, 3e-3], id: [1e-4, 2e-4, 3e-4], sth: [1e-24, 2e-24, 3e-24] };
    const ownGamma = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      ...cols,
      gamma: [1.2, 1.2, 1.2],
    });
    expect(validate(ownGamma).filter((x) => x.rule === 'derived-shadow')).toEqual([]);
    const ownFt = makeTable([axis('vgs', [0.1, 0.2, 0.3])], { ...cols, ft: [1e9, 2e9, 3e9] });
    expect(validate(ownFt).map((x) => x.rule)).toContain('derived-shadow');
    // The form quoted is the one a sizing uses on this table: without gmb, the fallback.
    const ownVnth = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      ...cols,
      vnth_m: [1e-9, 1e-9, 1e-9],
    });
    expect(validate(ownVnth).find((x) => x.rule === 'derived-shadow')?.message).toContain(
      'computed from sqrt(4*k*T*gamma/gm) —',
    );
    const withGmb = makeTable([axis('vgs', [0.1, 0.2, 0.3])], {
      ...cols,
      gmb: [2e-4, 4e-4, 6e-4],
      vnth_m: [1e-9, 1e-9, 1e-9],
    });
    expect(validate(withGmb).find((x) => x.rule === 'derived-shadow')?.message).toContain(
      'computed from sqrt(4*k*T*gamma*(gm+gmb))/gm —',
    );
  });

  it('flags a negative gmb, which lowers the thermal floor, but not a canonicalized signed PMOS one', () => {
    const dev = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.6, step: 0.3 },
    });
    expect(validate(dev).filter((x) => x.rule === 'gmb-sign')).toEqual([]);
    const flipped = validate(scaleQuantities(dev, { gmb: -1 })).filter(
      (x) => x.rule === 'gmb-sign',
    );
    expect(flipped.map((x) => [x.severity, x.location])).toEqual([['warning', 'gmb']]);
    // A signed PMOS export carries its gmb signed like its gm; the import folds both to
    // magnitudes before validating, so the table that reaches QA is clean.
    const signed = signedMirrorDemo(dev);
    const raw = scaleQuantities(
      { ...signed, meta: { ...signed.meta, polarity: { device: 'p', signedInput: true } } },
      { id: -1, gm: -1, gmb: -1 },
    );
    expect(validate(canonicalizeTable(raw)).filter((x) => x.rule === 'gmb-sign')).toEqual([]);
    expect(validate(signed).filter((x) => x.rule === 'gmb-sign')).toEqual([]);
  });

  it('compares a stored gamma column with the γ its sth gives, warning past a factor of 1.5', () => {
    // The demo's gamma column and its sth = 4kTγ·(gm + gmb) agree exactly.
    const dev = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.6, step: 0.3 },
    });
    const apart = (t: DeviceTable) => validate(t).filter((x) => x.rule === 'gamma-vs-sth');
    expect(apart(dev)).toEqual([]);
    // A column built against gm alone reads 1 + gmb/gm = 1.2 high here: inside the factor.
    expect(apart(scaleQuantities(dev, { gamma: 1 + 0.2 }))).toEqual([]);
    // Twice the noise the table stores is not this device's.
    const twice = apart(scaleQuantities(dev, { gamma: 2 }));
    expect(twice.map((x) => [x.severity, x.location])).toEqual([['warning', 'gamma']]);
    expect(twice[0].message).toMatch(
      /^the stored gamma column reads 2\.00 at the table's full-drive point \(l = 1\.8e-7, vds = 1\.2, vsb = 0, vgs = 1\.2\), where the stored thermal noise gives γ = sth\/\(4\*k\*T\*\(gm\+gmb\)\) = 1\.00, 2\.0× apart/,
    );
    // Low by the same factor is the same disagreement.
    expect(apart(scaleQuantities(dev, { gamma: 0.5 }))).toHaveLength(1);
  });
});

// --- canonicalization --------------------------------------------------------

describe('canonicalizeTable', () => {
  it('returns the same reference when not signed', () => {
    const t = makeTable([axis('vgs', [0.2, 0.4])], { gm: [1e-3, 1e-3], id: [1e-3, 1e-3] });
    expect(canonicalizeTable(t)).toBe(t);
  });

  it('folds signed PMOS quantity columns to magnitudes; leaves sweep axes signed', () => {
    const vgs = [-0.6, -0.4, -0.2]; // ascending negative
    const t = makeTable(
      [axis('vgs', vgs)],
      {
        id: [-3e-3, -2e-3, -1e-3],
        gm: [-1e-3, -1e-3, -1e-3],
        gds: [-1e-6, -1e-6, -1e-6],
        cgg: [-1e-15, -1e-15, -1e-15],
        vth: [-0.4, -0.4, -0.4],
      },
      { polarity: { device: 'p', signedInput: true } },
    );
    const c = canonicalizeTable(t);
    expect(c).not.toBe(t);

    // Sweep axis stays signed/ascending (folding it without reindexing would corrupt alignment).
    expect(Array.from(c.grid.axes[0].values)).toEqual([-0.6, -0.4, -0.2]);

    // Signed columns -> magnitude, in row order aligned to the (signed) axis.
    expect(Array.from(c.grid.quantities.get('id')!)).toEqual([3e-3, 2e-3, 1e-3]);
    expect(Array.from(c.grid.quantities.get('gm')!).every((x) => x > 0)).toBe(true);
    expect(Array.from(c.grid.quantities.get('gds')!).every((x) => x > 0)).toBe(true);
    expect(Array.from(c.grid.quantities.get('cgg')!).every((x) => x > 0)).toBe(true);
    expect(Array.from(c.grid.quantities.get('vth')!).every((x) => x > 0)).toBe(true);

    // Polarity recorded; signedInput cleared after folding.
    expect(c.meta.polarity).toEqual({ device: 'p', signedInput: false });
  });

  it('folds the self-term cgg but PRESERVES a signed cross-capacitance cgd', () => {
    const t = makeTable(
      [axis('vgs', [-0.6, -0.4, -0.2])],
      {
        id: [-3e-3, -2e-3, -1e-3],
        gm: [-1e-3, -1e-3, -1e-3],
        cgg: [-1e-15, -1e-15, -1e-15], // self-term gate cap → folded to magnitude
        cgd: [-1e-16, -1e-16, -1e-16], // cross/trans-cap → legitimately signed, left as-is
      },
      { polarity: { device: 'p', signedInput: true } },
    );
    const c = canonicalizeTable(t);
    expect(Array.from(c.grid.quantities.get('cgg')!).every((x) => x > 0)).toBe(true);
    // cgd is NOT abs-ed: its sign carries ∂Qg/∂Vd information that a fold would destroy.
    expect(Array.from(c.grid.quantities.get('cgd')!)).toEqual([-1e-16, -1e-16, -1e-16]);
  });

  it('does not mutate the source table', () => {
    const id = [-3e-3, -2e-3];
    const t = makeTable(
      [axis('vgs', [-0.4, -0.2])],
      { id, gm: [-1e-3, -1e-3] },
      { polarity: { device: 'p', signedInput: true } },
    );
    canonicalizeTable(t);
    expect(Array.from(t.grid.quantities.get('id')!)).toEqual([-3e-3, -2e-3]);
    expect(Array.from(t.grid.axes[0].values)).toEqual([-0.4, -0.2]);
  });
});

// --- a column that is zero wherever the device conducts ---------------------

describe('validate: zero-column', () => {
  // One length, vds 0 and 0.5 V, two gate voltages: no current flows at vds = 0, exactly.
  const axes = [axis('l', [1e-7]), axis('vds', [0, 0.5]), axis('vgs', [0.4, 0.8])];
  const id = [0, 0, 1e-6, 5e-6];
  const base = { id, gm: [0, 0, 2e-5, 5e-5], gds: [0, 0, 1e-7, 2e-7], cgd: [0, 0, 1e-16, 2e-16] };
  const table = (cols: Record<string, number[]>) => makeTable(axes, { ...base, ...cols });
  const zeroFindings = (t: DeviceTable) => validate(t).filter((w) => w.rule === 'zero-column');
  const zeros = [0, 0, 0, 0];

  it('warns on a capacitance that is 0 everywhere, naming what reads it and what goes infinite', () => {
    const found = zeroFindings(table({ cgg: zeros }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', location: 'cgg' });
    expect(found[0].message).toMatch(/^cgg is 0 at every point that carries drain current/);
    expect(found[0].message).toContain('ft, cgd_cgg, ft_eff and av0_ft are infinite on it');
    // A column read but not divided by is named as read, not as infinite.
    const cgd = zeroFindings(table({ cgg: [1e-15, 1e-15, 1e-15, 1e-15], cgd: zeros }))[0].message;
    expect(cgd).toContain('gm_cgd is infinite on it, and cgd_cgg reads it');
  });

  it('does not fire on zeros only where no current flows, nor on the demo table', () => {
    expect(zeroFindings(generateDemoDevice())).toEqual([]);
    // cgd, gm and gds above are 0 exactly where id is 0 and positive elsewhere, the way flicker
    // noise is written: data, not a missing quantity.
    expect(zeroFindings(table({}))).toEqual([]);
    // One conducting point that is not zero is enough.
    expect(zeroFindings(table({ cgg: [0, 0, 0, 1e-15] }))).toEqual([]);
    // A table that conducts nowhere is left to the other checks.
    expect(zeroFindings(table({ id: zeros, cgg: zeros }))).toEqual([]);
  });

  it('leaves the noise PSDs, gamma and pass-through columns to their own checks', () => {
    for (const key of ['sth', 'sfl', 'gamma', 'my_flag'])
      expect(zeroFindings(table({ [key]: zeros }))).toEqual([]);
  });
});
