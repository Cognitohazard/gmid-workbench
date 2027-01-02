// The curves of a sheet's named results across a sweep: each equation's value at every sample of a
// one-parameter sweep, and at every design of a map of two choices — a gap
// wherever the sample withholds it, and its value wherever the sample's problem does not touch it.
import { pathOfItem } from './states';
import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { groupDevices, sweepAtCondition } from '../corners';
import { choiceMap } from '../find';
import { namedResults, runSheet, sweepSheet, withParams } from './index';
import { gapReason, lineText, sampleReason, withheldClause } from './describe';
import { noValueOn } from './items';
import { sheet, table } from './library.fixtures';
import { readSheet, type FileSheet } from './file';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import { cutTable } from './tables.fixtures';
import type { LinedSheet } from './lines';
import { withEnds, type SheetSweep } from './types';

const ekv = ekvTable();
const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

/** One device at a drain voltage `VD`, with an equation that reads the device (`gain`) and one
 *  that reads only params (`room`). */
const device = linesOfFile(
  oneTransistor(
    { L: 0.5e-6, gm_id: 'gm_id', id: 20e-6, vds: 'VD', vsb: 0 },
    {
      params: [
        { name: 'VD', owner: 'choice', value: 0.6, unit: 'V', range: { min: 0.2, max: 1.5 } },
        { name: 'gm_id', owner: 'choice', value: 12, range: { min: 6, max: 18 } },
        { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
      ],
      equations: [
        { name: 'gain', expr: 'M1.gm/M1.gds', unit: 'V/V' },
        { name: 'room', expr: 'VDD - VD', unit: 'V' },
      ],
      checks: [{ id: 'gain-spec', kind: 'critical', lhs: 'gain', op: '>=', rhs: 10 }],
    },
  ),
);

describe('a one-parameter sweep', () => {
  const sw = sweepSheet(device, 'VD', dev, 14);

  it('keeps every equation of the sheet, in order, with its unit, one value per sample', () => {
    expect(sw.values.slice(0, 2).map((c) => [c.name, c.unit])).toEqual([
      ['gain', 'V/V'],
      ['room', 'V'],
    ]);
    // Then come the values of the transistor.
    expect(sw.values.slice(2).every((c) => c.name.startsWith('M1__'))).toBe(true);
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
    expect(map.results.slice(0, 2).map((r) => [r.name, r.unit])).toEqual([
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
  const fiveT = sheet('otas/five-transistor-ota.json');
  // CM_dc up to 1.75 V: past about 1.5 V the tail voltage is not found, and the sweep crosses it.
  const doc = withEnds(fiveT, 'CM_dc', { min: 0.6, max: 1.75 });
  const sw = sweepSheet(doc, 'CM_dc', table, 7);
  const at = (name: string) => sw.values.find((c) => c.name === name)!;

  it('are the decisions view’s: equations, solved values, then what the parts have', () => {
    const names = sw.values.map((c) => c.name);
    const fromDesign = namedResults(doc).map((n) => n.name);
    expect(names.slice(0, fromDesign.length)).toEqual(fromDesign);
    // The tail voltage the engine solves for is a curve, and so is a quantity of a transistor.
    expect(names).toContain('V(tail)');
    expect(names).toContain('in__gm');
    expect(names.indexOf('V(tail)')).toBeLessThan(names.indexOf('in__gm'));
  });

  it('hold the size and the bias of each transistor, each with its unit', () => {
    const results = namedResults(doc).map((r) => r.name);
    for (const { name } of doc.transistors)
      for (const q of ['W', 'id', 'gm_id', 'vgs']) expect(results).toContain(`${name}__${q}`);
    expect(at('in__gm').unit).toBe('S');
    expect(at('Av').unit).toBe('V/V');
  });

  it('reads a solved value at each sample, with a gap where the solve did not find it', () => {
    const tail = at('V(tail)');
    let gaps = 0;
    sw.x.forEach((x, i) => {
      const res = runSheet(withParams(doc, { CM_dc: x }), table);
      if (res.withheld?.['V(tail)'] !== undefined) {
        expect(tail.y[i], `V(tail) at ${x}`).toBeNull();
        gaps++;
      } else expect(tail.y[i], `V(tail) at ${x}`).toBe(res.values['V(tail)']);
    });
    expect(gaps).toBeGreaterThan(0);
    expect(tail.y.some((v) => v !== null)).toBe(true);
  });

  it('name what leaves each gap: the search that found nothing, for each result that waits on it', () => {
    // V(vinn) is the gate that the feedback drives. Its gaps are at the same samples.
    for (const c of sw.values.filter((c) => c.name !== 'V(vinn)'))
      sw.x.forEach((x, i) => {
        if (c.y[i] !== null) return expect(c.on[i], `${c.name} at ${x}`).toBeNull();
        // A value a block provides joins at the first sample that holds it, and the samples
        // before it name their item too.
        expect(lineText(withheldClause(c.on[i]!)), `${c.name} at ${x}`).toBe(
          'no value was found for V(tail)',
        );
      });
    const gapsOf = (name: string) => at(name).y.map((y) => y === null);
    expect(gapsOf('V(vinn)')).toEqual(gapsOf('V(tail)'));
  });

  it('name what leaves the gaps before the first sample that has the value of a block', () => {
    // CM_dc from 0.2 V: the first sample leaves the tail no voltage.
    const low = withEnds(fiveT, 'CM_dc', { min: 0.2, max: 1.2 });
    const late = sweepSheet(low, 'CM_dc', table, 3);
    const id = late.values.find((c) => c.name === 'tail__id')!;
    expect(id.y.map((y) => y === null)).toEqual([true, false, false]);
    expect(lineText(withheldClause(id.on[0]!))).toBe('no value was found for V(tail)');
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
  const sweep = (doc: LinedSheet) =>
    sweepAtCondition(doc, 'VD', both, ss, () => undefined, {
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
      expect(lineText(sampleReason(sw, i).reason!)).toBe('Transistor M1 is outside its table.');
    }
    expect(sw.stops.slice(0, past[0]).every((s) => s === null)).toBe(true);
  });

  it('where validation refuses the sheet, as a sweep at the base condition does', () => {
    const doc = { ...device, checks: [...device.checks, ...device.checks] };
    const plain = sweepSheet(doc, 'VD', dev, 14);
    const sw = sweep(doc);
    sw.stops.forEach((s, i) => {
      expect(s?.unsized).toBeUndefined();
      expect(lineText(sampleReason(sw, i).reason!)).toBe(lineText(sampleReason(plain, i).reason!));
    });
  });
});

describe('what leaves a value of a block inside a block without a number', () => {
  const states = (id: string) => ({ L: 0.5e-6, id, gm_id: 10, vds: 0.5 });
  const inner = oneTransistor(states('1e-5*q/q'), {
    params: [{ name: 'q', owner: 'spec', value: 1 }],
    provides: ['M1.gm'],
  });
  const outer = oneTransistor(states('1e-5*w/w'), {
    params: [
      { name: 'w', owner: 'spec', value: 1 },
      { name: 'x', owner: 'spec', value: 1 },
    ],
    provides: ['in.M1.gm', 'M1.gm'],
    blocks: [{ name: 'in', ref: 'inner', params: { q: 'x' } }],
    sheets: [{ name: 'inner', sheet: inner }],
  });
  /** `a` holds a transistor and the block `in`; a zero for either leaves its drain current without
   *  a number. */
  const nested = (w: number, x: number): LinedSheet =>
    linesOfFile({
      formatVersion: 3,
      title: 'nested',
      blocks: [{ name: 'a', ref: 'outer', params: { w, x } }],
      sheets: [{ name: 'outer', sheet: outer }],
    });
  const on = (doc: LinedSheet, name: string) => {
    const res = runSheet(doc, dev);
    const why = noValueOn(res.items ?? [], name);
    return why && `${why.kind} ${pathOfItem(why)}`;
  };

  it('is the transistor of the inner block, not the one around it', () => {
    expect(on(nested(1, 0), 'a__in__M1__gm')).toBe('transistor a.in.M1');
    expect(on(nested(0, 0), 'a__in__M1__gm')).toBe('transistor a.in.M1');
    expect(on(nested(0, 1), 'a__M1__gm')).toBe('transistor a.M1');
  });
});

it('a sweep says that a found length comes in steps where no stored one gives an exact target', () => {
  const doc = (over: object = {}): LinedSheet =>
    linesOfFile(
      oneTransistor(
        { L: 'L', gm_id: 'gm_id', id: 20e-6, vds: 0.6, vsb: 0 },
        {
          params: [
            { name: 'L', owner: 'choice', value: 'find', unit: 'm' },
            { name: 'gm_id', owner: 'choice', value: 12, range: { min: 6, max: 18 } },
          ],
          ...over,
        },
      ),
    );
  // The gm/gds at 0.5 µm and a gm/ID of 12 per volt.
  const s = sweepSheet(doc({ required: { 'M1.gm_gds': 37.2 } }), 'gm_id', dev, 3);
  expect(s.x).toEqual([6, 12, 18]);
  expect(s.x.map((_, i) => lineText(sampleReason(s, i).reason ?? []))).toEqual([
    'No length in the table gives M1.gm_gds its exact target.',
    '',
    'No length in the table gives M1.gm_gds its exact target.',
  ]);
});

describe('the short reason of a sample', () => {
  /** A source follower: M1 carries IB, and M2 is a diode with the current I2. */
  const follower = linesOfFile({
    formatVersion: 3,
    title: 'follower',
    params: [
      { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V' },
      {
        name: 'VG',
        owner: 'spec',
        value: 0.9,
        unit: 'V',
        operatingRange: { min: 'VG_lo', max: 'VG_hi' },
      },
      { name: 'VG_lo', owner: 'spec', value: 0.55, unit: 'V' },
      { name: 'VG_hi', owner: 'spec', value: 1, unit: 'V' },
      { name: 'IB', owner: 'spec', value: 10e-6, unit: 'A' },
      { name: 'gm2', owner: 'spec', value: 100e-6, unit: 'S' },
      {
        name: 'I2',
        owner: 'choice',
        value: 'find',
        unit: 'A',
        range: { min: 1e-6, max: 15e-6 },
      },
      { name: 'gm_id_M1', owner: 'choice', value: 12, unit: '1/V' },
    ],
    ports: ['vdd', 'g'],
    imposed: { vdd: 'VDD', g: 'VG' },
    required: { 'M2.gm': 'gm2' },
    transistors: [
      { name: 'M1', type: 'n', d: 'vdd', g: 'g', s: 'x', b: 'gnd', L: 0.5e-6, gm_id: 'gm_id_M1' },
      { name: 'M2', type: 'n', d: 'y', g: 'y', s: 'gnd', b: 'gnd', L: 0.5e-6, gm_id: 10 },
    ],
    elements: [
      { name: 'IB', kind: 'I', between: ['x', 'gnd'], value: 'IB' },
      { name: 'I2', kind: 'I', between: ['vdd', 'y'], value: 'I2' },
    ],
    equations: [
      { name: 'gain', expr: 'M1.gm/(M1.gm + M1.gds)' },
      { name: 'own', expr: 'M2.gm/M2.gds' },
    ],
    checks: [
      { id: 'gain', kind: 'critical', lhs: 'gain', op: '>=', rhs: 0.8 },
      { id: 'own', kind: 'critical', lhs: 'own', op: '>=', rhs: 20 },
    ],
  });
  const sweep = (param: string, min: number, max: number, range?: 'checked') =>
    sweepSheet(follower, param, dev, 9, undefined, { ends: { min, max }, range });
  const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
  /** The reason of each sample beside its verdict. */
  const told = (s: SheetSweep) =>
    s.x.map((_, i) => {
      const { reason } = sampleReason(s, i);
      return `${s.verdicts[i]}${reason ? `: ${plain(lineText(reason))}` : ''}`;
    });

  it('is the same at every sample with the same cause, and the numbers of a sample follow in its lines', () => {
    const s = sweep('VG', 0.3, 0.9);
    expect([...new Set(told(s))]).toEqual([
      'no-operating-point: No V(x) gives M1 the V_GS that it needs with at least 0 V across IB.',
      'compliant',
    ]);
    const lines = [0, 1].map((i) =>
      lineText(sampleReason(s, i).lines[0]).replaceAll('\u00a0', ' '),
    );
    expect(lines[0]).toMatch(/^V_GS of M1 300 mV \/ /);
    expect(lines[1]).toMatch(/^V_GS of M1 375 mV \/ /);
    expect(s.failed).toHaveLength(s.x.length);
  });

  it('names the corner that fails by its values, and by its side where the sweep moves them', () => {
    const corner = 'No operating point at VG = 550 mV.';
    expect(told(sweep('gm_id_M1', 8, 20, 'checked'))[0]).toBe(`non-compliant: ${corner}`);
    const moved = sweep('VG_lo', 0.4, 0.9, 'checked');
    expect(told(moved)[0]).toBe('non-compliant: No operating point at low VG.');
    expect(moved.checks.flatMap((c) => (c.endName ? [plain(c.endName)] : []))).toEqual([
      'low VG',
      'VG = 1 V',
    ]);
  });

  it('is there where the design is missing, although a part with its own bias has a margin', () => {
    // Above about 0.97 V the bulk of M1 is outside the table, so no V(x) is found. M2 does not read V(x).
    const s = sweep('VG', 0.7, 1.1);
    const own = s.checks.find((c) => c.id === 'own')!;
    expect(told(s).at(-1)).toBe('undetermined: No value was found for V(x).');
    expect([s.designed[0], s.designed.at(-1)]).toEqual([true, false]);
    expect(own.marginPct.at(-1)).toBeGreaterThan(0);
  });

  it('gives a found value outside its typed range', () => {
    const s = sweep('gm2', 50e-6, 300e-6);
    expect([...new Set(told(s))]).toEqual(['compliant', 'non-compliant: I2 is outside its range.']);
  });

  it('names the region that no voltage of a node gives', () => {
    const ota = withEnds(sheet('otas/five-transistor-ota.json'), 'CM_dc', { min: 0.45, max: 0.5 });
    const s = sweepSheet(ota, 'CM_dc', table, 2);
    expect(told(s)[0]).toMatch(
      /^non-compliant: tail is out of saturation at every V\(tail\) that balances .*\.$/,
    );
    expect(told(s)[0]).not.toMatch(/\d (m?V|µ?A)/);
  });

  /** A diode below a current source, whose voltage the supply sets. */
  const below = linesOfFile({
    formatVersion: 3,
    title: 'diode',
    params: [
      { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V' },
      { name: 'I0', owner: 'spec', value: 10e-6, unit: 'A' },
    ],
    ports: ['vdd'],
    imposed: { vdd: 'VDD' },
    transistors: [
      { name: 'M1', type: 'n', d: 'x', g: 'x', s: 'gnd', b: 'gnd', L: 0.6e-6, gm_id: 10 },
    ],
    elements: [{ name: 'I0', kind: 'I', between: ['vdd', 'x'], value: 'I0' }],
  });

  it('claims no proof where a current source misses 0 V by less than the error of the table', () => {
    const at = runSheet(below, ekv).values['V(x)'];
    const ends = { min: at - 0.02, max: at + 0.02 };
    const s = sweepSheet(below, 'VDD', ekv, 41, undefined, { ends });
    expect([...new Set(told(s))]).toEqual([
      'no-operating-point: The source I0 would need less than 0 V across it.',
      'borderline: The voltage across I0 misses 0 V by less than the error of the table.',
      'compliant',
    ]);
  });

  it('holds no number where the sweep moves the value that no voltage gives in the region', () => {
    const file: FileSheet = {
      formatVersion: 3,
      title: 'one transistor',
      params: [
        { name: 'VDD', owner: 'spec', unit: 'V' },
        { name: 'I0', owner: 'spec', unit: 'A' },
      ],
      ports: ['vdd', 'b'],
      imposed: { vdd: 'VDD', b: 'find' },
      transistors: [
        { name: 'M1', type: 'n', d: 'x', g: 'b', s: 'gnd', b: 'gnd', region: 'saturation' },
      ],
      elements: [{ name: 'I0', kind: 'I', between: ['vdd', 'x'], value: 'I0' }],
    };
    const values = { VDD: 1.2, I0: 10e-6, 'M1.L': 0.5e-6, 'M1.W': 10e-6, 'M1.gds': 0.1e-6 };
    const { lines } = readSheet(file, { formatVersion: 3, title: 'd', sheet: file.title, values });
    const s = sweepSheet(lines!, 'M1.gds', ekv, 4, undefined, {
      ends: { min: 0.01e-6, max: 0.3e-6 },
    });
    expect([...new Set(told(s))]).toEqual([
      'non-compliant: M1 is out of saturation at every V(x) that gives M1.gds the value that it needs.',
    ]);
    expect(plain(lineText(sampleReason(s, 0).lines[0]))).toContain('M1.gds = 10 nS');
  });

  describe('of a gap in the curve of a result', () => {
    /** The reason at each sample where `name` has no value, and nothing where it has one. */
    const gapsOf = (s: SheetSweep, name: string) => reasonsOf(s, name).map((r) => r && r.text);
    const reasonsOf = (s: SheetSweep, name: string) => {
      const curve = s.values.find((c) => c.name === name)!;
      return curve.on.map((on, i) => {
        if (!on) return null;
        const { clause, isProved } = gapReason(s, i, on);
        return { text: plain(lineText(clause)), isProved };
      });
    };

    it('is the proof of its row, also where a requirement fails with a number', () => {
      // A line of the margin chart shows that the input misses its own requirement, so the chart has no mark there.
      const ota = sheet('otas/five-transistor-ota.json');
      const least = { id: 'least', kind: 'spec', lhs: 'CM_dc', op: '>=', rhs: '0.6' } as const;
      const doc = { ...ota, checks: [...ota.checks, least] };
      const s = sweepSheet(doc, 'CM_dc', table, 2, undefined, { ends: { min: 0.45, max: 0.5 } });
      const [reason] = gapsOf(s, 'Av');
      expect(reason).toMatch(/^tail is out of saturation at every V\(tail\) that balances /);
      expect(told(s)[0]).toBe(`non-compliant: ${reason}.`);
    });

    it('says only that no value was found where the verdict rests on something else', () => {
      const most = { id: 'most', kind: 'spec', lhs: 'VG', op: '<=', rhs: '1' } as const;
      const doc = { ...follower, checks: [...follower.checks, most] };
      // At 1.1 V the bulk of M1 is outside the table.
      const s = sweepSheet(doc, 'VG', dev, 2, undefined, { ends: { min: 0.9, max: 1.1 } });
      expect(told(s)).toEqual(['compliant', 'non-compliant: most fails.']);
      expect(reasonsOf(s, 'gain')).toEqual([
        null,
        { text: 'no value was found for V(x)', isProved: false },
      ]);
    });

    it('claims no proof of the full circuit where only the simplified one is proved', () => {
      const ota = sheet('otas/five-transistor-ota.json');
      const doc: LinedSheet = { ...ota, simplifications: ['no-channel-length-modulation'] };
      // The full circuit needs a larger V_DS than this table has.
      const short = cutTable(table, 'vds', (v) => v < 1.01);
      const s = sweepSheet(doc, 'CM_dc', short, 2, undefined, { ends: { min: 0.33, max: 0.34 } });
      const [gap] = reasonsOf(s, 'Av');
      expect(gap?.text).toMatch(/^with drain effects ignored, /);
      expect(gap?.isProved).toBe(false);
    });

    it('claims no proof where the miss is smaller than the error of the table', () => {
      // No table has the length 0.6 µm, so a read there has an error. V(x) is 0 V at the lowest gate voltage.
      const at = (VG: number): LinedSheet =>
        linesOfFile({
          formatVersion: 3,
          title: 'follower',
          params: [
            { name: 'VG', owner: 'spec', value: VG, unit: 'V' },
            { name: 'IB', owner: 'spec', value: 10e-6, unit: 'A' },
          ],
          ports: ['vdd', 'g'],
          imposed: { vdd: 1.2, g: 'VG' },
          transistors: [
            { name: 'M1', type: 'n', d: 'vdd', g: 'g', s: 'x', b: 'gnd', L: 0.6e-6, gm_id: 10 },
          ],
          elements: [{ name: 'IB', kind: 'I', between: ['x', 'gnd'], value: 'IB' }],
        });
      const vgs = runSheet(below, ekv).values['V(x)'];
      const s = sweepSheet(at(0.9), 'VG', ekv, 3, undefined, {
        ends: { min: vgs - 0.11, max: vgs + 0.09 },
      });
      const gaps = gapsOf(s, 'V(x)');
      expect(s.verdicts.map((v, i) => `${v}: ${gaps[i]}`)).toEqual([
        'no-operating-point: no V(x) gives M1 the V_GS that it needs with at least 0 V across IB',
        'borderline: no value was found for V(x), but the error of the table allows one',
        'compliant: null',
      ]);
      expect(reasonsOf(s, 'V(x)').map((r) => r?.isProved)).toEqual([true, false, undefined]);
    });
  });
});
