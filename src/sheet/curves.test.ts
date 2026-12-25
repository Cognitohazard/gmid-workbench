// The curves of a sheet's named results across a sweep: each equation's value at every sample of a
// one-parameter sweep, and at every design of a map of two choices — a gap
// wherever the sample withholds it, and its value wherever the sample's problem does not touch it.
import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { groupDevices, sweepAtCondition } from '../corners';
import { choiceMap } from '../find';
import { namedResults, resolveSheetRefs, runSheet, sweepSheet, withParams } from './index';
import { gapGroups, lineText, stopClause } from './describe';
import { noValueOn } from './items';
import { loadLibrary, table, REFS } from './library.fixtures';
import type { SheetDoc } from './types';

const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

/** One device at a drain voltage `VD`, with an equation that reads the device (`gain`) and one
 *  that reads only params (`room`). */
const device: SheetDoc = {
  title: 'one device',
  polarity: 'n',
  formatVersion: 2,
  nodes: 'none',
  params: [
    { name: 'VD', value: 0.6, unit: 'V', min: 0.2, max: 1.5, role: 'choice', class: 'independent' },
    { name: 'gm_id', value: 12, min: 6, max: 18, role: 'choice' },
    { name: 'VDD', value: 1.8, unit: 'V' },
  ],
  givens: { L: '0.5u', gm_id: 'gm_id', id: '20u', vds: 'VD', vsb: '0' },
  equations: [
    { name: 'gain', expr: 'gm/gds', unit: 'V/V' },
    { name: 'room', expr: 'VDD - VD', unit: 'V' },
  ],
  checks: [{ id: 'gain-spec', kind: 'spec', lhs: 'gain', op: '>=', rhs: '10' }],
};

describe('a one-parameter sweep', () => {
  const sw = sweepSheet(device, 'VD', dev, 14);

  it('keeps every equation of the sheet, in order, with its unit, one value per sample', () => {
    expect(sw.values.map((c) => [c.name, c.unit])).toEqual([
      ['gain', 'V/V'],
      ['room', 'V'],
    ]);
    for (const c of sw.values) expect(c.y).toHaveLength(sw.x.length);
  });

  it('reads at each sample what the sheet evaluated there alone reads', () => {
    sw.x.forEach((x, i) => {
      const res = runSheet(withParams(device, { VD: x }), dev);
      expect(sw.values[1].y[i]).toBe(res.values.room);
      if (!sw.outside[i].length) expect(sw.values[0].y[i]).toBe(res.values.gain);
    });
  });

  it('leaves a gap where a sample withholds the result, and keeps one the problem does not touch', () => {
    const beyond = sw.x.map((_, i) => sw.outside[i].length > 0);
    expect(beyond).toContain(true);
    expect(beyond).toContain(false);
    const [gain, room] = sw.values;
    sw.x.forEach((x, i) => {
      // `gain` reads the device: withheld where the device is read beyond its table.
      if (beyond[i]) expect(gain.y[i], `gain at ${x}`).toBeNull();
      else expect(Number.isFinite(gain.y[i]), `gain at ${x}`).toBe(true);
      // `room` reads only params, so the device's problem does not touch it.
      expect(room.y[i], `room at ${x}`).toBeCloseTo(1.8 - x, 12);
    });
  });
});

describe('a map of two choices', () => {
  it('keeps a result that the problem does not touch at a design beyond the table, and no other', () => {
    const map = choiceMap(['gm_id', 'VD'], device, dev);
    expect(map.results.map((r) => [r.name, r.unit])).toEqual([
      ['gain', 'V/V'],
      ['room', 'V'],
    ]);
    // The table holds a drain voltage of up to 1.2 V.
    const [on, beyond] = [map.pairs.filter((p) => p.y <= 1.2), map.pairs.filter((p) => p.y > 1.2)];
    expect(on.length).toBeGreaterThan(0);
    expect(beyond.length).toBeGreaterThan(0);
    for (const { y, values } of map.pairs) expect(values[1]).toBeCloseTo(1.8 - y, 12);
    for (const { x, y, values } of on)
      expect(values[0]).toBe(runSheet(withParams(device, { gm_id: x, VD: y }), dev).values.gain);
    for (const { state, values } of beyond) expect([state, values[0]]).toEqual(['fails', null]);
    const clear = map.rows.flatMap((r) => r.pieces);
    expect(clear.length).toBeGreaterThan(0);
    for (const { ends } of clear) {
      const [, end] = ends;
      expect(end.at).toBeCloseTo(1.2, 3);
      // No requirement stops it: the design has no answer there, and the reason says why.
      expect(end.by?.id).toBeUndefined();
      expect(end.by?.reason?.map(lineText).join(' ')).toContain('table');
    }
  });
});

describe('the named results a sweep follows', () => {
  const lib = loadLibrary();
  const fiveT = lib.find((s) => s.file === 'otas/five-transistor-ota.json')!.doc;
  // CM_dc up to 1.75 V: past about 1.5 V the tail voltage is not found, and the sweep crosses it.
  const doc = {
    ...fiveT,
    params: fiveT.params.map((p) => (p.name === 'CM_dc' ? { ...p, max: 1.75 } : p)),
  };
  const sw = sweepSheet(doc, 'CM_dc', table, 7, undefined, REFS);
  const at = (name: string) => sw.values.find((c) => c.name === name)!;

  it('are the decisions view’s: equations, solved values, then what the blocks provide', () => {
    const names = sw.values.map((c) => c.name);
    const design = runSheet(doc, table, undefined, REFS);
    const fromDesign = namedResults(resolveSheetRefs(doc, REFS).doc, design).map((n) => n.name);
    expect(names.slice(0, fromDesign.length)).toEqual(fromDesign);
    // The tail voltage the engine solves for is a curve, and so is a value a block provides.
    expect(names).toContain('V_tail');
    expect(names).toContain('in__gm');
    expect(names.indexOf('V_tail')).toBeLessThan(names.indexOf('in__gm'));
  });

  it('hold every value of each block, each with its unit', () => {
    const { doc: resolved } = resolveSheetRefs(doc, REFS);
    const { values } = runSheet(doc, table, undefined, REFS);
    const ofBlocks = resolved.blocks!.flatMap((b) =>
      Object.keys(values).filter((name) => name.startsWith(`${b.name}__`)),
    );
    const results = namedResults(resolved, { values });
    expect(results.slice(-ofBlocks.length).map((r) => r.name)).toEqual(ofBlocks);
    expect(at('in__gm').unit).toBe('S');
    expect(at('Av').unit).toBe('V/V');
  });

  it('reads a solved value at each sample, with a gap where the solve did not find it', () => {
    const tail = at('V_tail');
    let gaps = 0;
    sw.x.forEach((x, i) => {
      const res = runSheet(withParams(doc, { CM_dc: x }), table, undefined, REFS);
      if (res.withheld?.V_tail !== undefined) {
        expect(tail.y[i], `V_tail at ${x}`).toBeNull();
        gaps++;
      } else expect(tail.y[i], `V_tail at ${x}`).toBe(res.values.V_tail);
    });
    expect(gaps).toBeGreaterThan(0);
    expect(tail.y.some((v) => v !== null)).toBe(true);
  });

  it('name what leaves each gap: the search that found nothing, for each result that waits on it', () => {
    for (const c of sw.values)
      sw.x.forEach((x, i) => {
        if (c.y[i] !== null) return expect(c.on[i], `${c.name} at ${x}`).toBeNull();
        // A value a block provides joins at the first sample that holds it, and the samples
        // before it name their item too.
        const [why] = gapGroups([{ on: c.on[i] }]);
        expect(lineText(why.clause), `${c.name} at ${x}`).toBe('V_tail has no solution');
      });
  });

  it('name what leaves the gaps before the first sample that has the value of a block', () => {
    // CM_dc from 0.2 V: the first sample leaves the tail no voltage.
    const low = {
      ...doc,
      params: doc.params.map((p) => (p.name === 'CM_dc' ? { ...p, min: 0.2, max: 1.2 } : p)),
    };
    const late = sweepSheet(low, 'CM_dc', table, 3, undefined, REFS);
    const id = late.values.find((c) => c.name === 'tail__id')!;
    expect(id.y.map((y) => y === null)).toEqual([true, false, false]);
    expect(lineText(gapGroups([{ on: id.on[0] }])[0].clause)).toBe('V_tail has no solution');
  });

  it('are all gaps on a held sweep at a condition nothing was evaluated at', () => {
    const tt = { ...table, id: { device: table.id.device, condition: { corner: 'tt', temp: 27 } } };
    const [device] = groupDevices([tt]);
    // The design is sized at tt and held at ss, which has no table: no sample is evaluated there.
    const held = sweepAtCondition(
      fiveT,
      'I_tail',
      device,
      { corner: 'ss', temp: 27 },
      () => undefined,
      REFS,
      {
        base: { corner: 'tt', temp: 27 },
        points: 4,
      },
    );
    expect(held.design).toBe('checked');
    expect(held.x).toHaveLength(4);
    expect(held.values.length).toBeGreaterThan(0);
    for (const c of held.values) expect(c.y, c.name).toEqual([null, null, null, null]);
  });
});

describe('a corner sweep names why a sample has no design', () => {
  const at = (corner: string) => ({
    ...dev,
    id: { device: dev.id.device, condition: { corner, temp: 27 } },
  });
  const [both] = groupDevices([at('tt'), at('ss')]);
  const ss = { corner: 'ss', temp: 27 };
  const sweep = (doc: SheetDoc) =>
    sweepAtCondition(doc, 'VD', both, ss, () => undefined, undefined, {
      base: { corner: 'tt', temp: 27 },
      points: 14,
    });

  it('where a requirement fails at the base condition and the design has no size there', () => {
    // `room` fails above 0.9 V, and the device leaves its table above 1.2 V.
    const sw = sweep({
      ...device,
      checks: [{ id: 'room-spec', kind: 'spec', lhs: 'room', op: '>=', rhs: '0.9' }],
    });
    const past = sw.x.flatMap((x, i) => (x > 1.2001 ? [i] : []));
    expect(past.length).toBeGreaterThan(0);
    for (const i of past) {
      expect(sw.stops[i]?.unsized).toBe(true);
      expect(lineText(stopClause(sw.stops[i]!)!)).toBe(
        'the device of this sheet is outside its table',
      );
    }
    expect(sw.stops.slice(0, past[0]).every((s) => s === null)).toBe(true);
  });

  it('where validation refuses the sheet, as a sweep at the base condition does', () => {
    const doc: SheetDoc = { ...device, checks: [...device.checks, ...device.checks] };
    const plain = sweepSheet(doc, 'VD', dev, 14);
    const sw = sweep(doc);
    sw.stops.forEach((s, i) => {
      expect(s?.unsized).toBeUndefined();
      expect(lineText(stopClause(s!)!)).toBe(lineText(stopClause(plain.stops[i]!)!));
    });
  });
});

describe('what leaves a value of a block inside a block without a number', () => {
  const givens = (id: string) => ({ L: '0.5u', id, gm_id: '10', vds: '0.5' });
  const part = (over: Partial<SheetDoc>): SheetDoc => ({
    title: 'part',
    polarity: 'n',
    formatVersion: 2,
    nodes: 'none',
    params: [],
    equations: [],
    checks: [],
    ...over,
  });
  /** `a` holds a transistor and the block `in`; a zero for either leaves its drain current without
   *  a number. */
  const nested = (outer: number, inner: number): SheetDoc =>
    part({
      blocks: [
        {
          name: 'a',
          params: { w: String(outer), x: String(inner) },
          doc: part({
            params: [
              { name: 'w', value: 1 },
              { name: 'x', value: 1 },
            ],
            givens: givens('10u*w/w'),
            provides: ['in__gm', 'gm'],
            blocks: [
              {
                name: 'in',
                params: { q: 'x' },
                doc: part({
                  params: [{ name: 'q', value: 1 }],
                  givens: givens('10u*q/q'),
                  provides: ['gm'],
                }),
              },
            ],
          }),
        },
      ],
    });
  const on = (doc: SheetDoc, name: string) => {
    const res = runSheet(doc, dev);
    const why = noValueOn(res.items ?? [], name);
    return why && [...why.path, why.kind].join('.');
  };

  it('is the transistor of the inner block, not the one around it', () => {
    expect(on(nested(1, 0), 'a__in__gm')).toBe('a.in.device');
    expect(on(nested(0, 0), 'a__in__gm')).toBe('a.in.device');
    expect(on(nested(0, 1), 'a__gm')).toBe('a.device');
  });
});
