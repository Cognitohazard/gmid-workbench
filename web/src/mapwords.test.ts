// The words of the map of two choices, on one transistor of the demo device at two corners.

import { describe, expect, it } from 'vitest';
import {
  GOAL,
  WITHHELD_NAME,
  choiceMap,
  groupDevices,
  runConditions,
  treeCheckResults,
  withParams,
  type ChoiceMap,
  type DeviceTable,
  type Limit,
  type SearchedRange,
  type SheetCheck,
  type SheetDoc,
} from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import {
  alsoText,
  areaText,
  axisWords,
  colourText,
  cornerText,
  comparedText,
  edgeText,
  failWords,
  inSheetOrder,
  noneText,
  placeText,
  roomText,
  spokenMap,
  type MapWords,
} from './mapwords';
import { plotAxis } from './mapshape';

const demo = generateDemoDevice({
  lengths: [0.18e-6, 0.5e-6, 1e-6, 2e-6],
  vds: { min: 0, max: 1, step: 0.5 },
});
const at = (corner: string): DeviceTable => ({
  ...demo,
  id: { device: demo.id.device, condition: { corner, temp: 27 } },
});
const device = groupDevices([at('tt'), at('ss')])[0];
const [tt, ss] = ['tt', 'ss'].map((corner) => ({ corner, temp: 27 }));

const check = (id: string, lhs: string, op: SheetCheck['op'], rhs: string, more = {}) =>
  ({ id, kind: 'spec', lhs, op, rhs, ...more }) as SheetCheck;
const doc: SheetDoc = {
  formatVersion: 2,
  nodes: 'none',
  title: 'amp',
  description: '',
  params: [
    { name: 'Av_target', value: 40, unit: 'V/V', displayUnit: 'dB', role: 'spec' },
    { name: 'L_x', value: 1e-6, unit: 'm', role: 'choice', label: 'length' },
    { name: 'gmid', value: 12, unit: '1/V', role: 'choice', range: { min: 8, max: 20 } },
  ],
  givens: { gm_id: 'gmid', id: '20u', L: 'L_x', vds: '0.5', region: 'saturation' },
  equations: [
    { name: 'Av', expr: 'gm/gds' },
    { name: 'span', expr: 'L_x*2', unit: 'm' },
  ],
  checks: [
    check('gain', 'Av', '>=', 'Av_target', { label: 'gain' }),
    check('size', 'span', '<=', '3u', { label: 'size' }),
    check('ratio', 'gmid*L_x', '<=', 'gmid*1.9u', { label: 'gm/ID against L' }),
  ],
};
const none = (): undefined => undefined;
const runsOf = (values: Record<string, number>) =>
  runConditions(withParams(doc, values), device, [tt, ss], none, undefined, tt);
const words: MapWords = {
  doc,
  keys: [tt],
  device,
  checks: treeCheckResults(runsOf({})[0].result!),
};
const both: MapWords = { ...words, keys: [tt, ss] };
const limit = (id: string, key = tt, rangeEnd?: Record<string, number>): Limit =>
  ({ id, at: { key, ...(rangeEnd ? { rangeEnd } : {}) } }) as Limit;

describe('the label of an edge', () => {
  it('says what fails beyond it, with the target in the unit of its field', () => {
    expect(failWords(limit('gain'), words)).toEqual({ text: 'Gain below 32.04\u00a0dB' });
    expect(failWords(limit('size'), words)).toEqual({ text: 'Size above 3\u00a0µm' });
  });
  it('uses the name of a requirement that is not compared with a typed number', () => {
    expect(failWords(limit('ratio'), words).text).toBe('gm/ID against L');
  });
  it('says which region the transistor leaves', () => {
    const id = [...words.checks.keys()].find((k) => words.checks.get(k)?.region)!;
    expect(failWords(limit(id), words)).toEqual({ text: 'Leaves saturation' });
  });
  it('names the condition only where several are checked', () => {
    expect(cornerText(limit('gain', ss), words)).toBeUndefined();
    expect(cornerText(limit('gain', ss), both)).toContain('ss');
  });
});

describe('an edge under the pointer', () => {
  it('gives the requirement, and the checked point where there is a choice of them', () => {
    expect(edgeText(limit('gain'), words)).toBe('gain ≥ 32.04\u00a0dB');
    expect(edgeText(limit('gain', ss), both)).toMatch(/^gain ≥ 32.04\u00a0dB · ss/);
  });
  it('gives what is compared, with a number for the target', () => {
    expect(comparedText(limit('gain'), words)).toBe('Av ≥ 32.04\u00a0dB');
    expect(comparedText(limit('ratio'), words)).toBeUndefined();
  });
});

it('orders the edges as the sheet lists the requirements, with the physical limits last', () => {
  const ids = ['sat', 'size', 'gain'].map((id) => ({ id }));
  expect(inSheetOrder(ids, words).map((e) => e.id)).toEqual(['gain', 'size', 'sat']);
});

describe('the numbers of a design', () => {
  it('rounds the room down, and takes the smaller of the step up and the step down', () => {
    // 15 % up is 13 % down.
    expect(roomText(1.15)).toBe('±13\u00a0%');
    expect(roomText(2)).toBe('±50\u00a0%');
    expect(roomText(1.005)).toBe('0\u00a0%');
    expect(roomText(1)).toBe('0\u00a0%');
  });
  it('writes a gate area with three digits', () => {
    expect([5.5567e-12, 0.0126e-12, 123.4e-12].map(areaText)).toEqual([
      '5.56\u00a0µm²',
      '0.0126\u00a0µm²',
      '123\u00a0µm²',
    ]);
  });
  it('writes a colour in the unit of the requirement on that result', () => {
    expect(colourText(100, { name: 'Av', unit: 'V/V' }, words)).toBe('40\u00a0dB');
    expect(colourText(2e-12, { name: GOAL }, words)).toBe('2.00\u00a0µm²');
  });
});

describe('a calculated place', () => {
  it('gives the tightest requirement and the gate area', () => {
    expect(placeText(runsOf({ L_x: 1.2e-6 }), words)).toMatch(
      /^\S.* [+−]\d+\u00a0% · [\d.]+\u00a0µm²$/,
    );
  });
  it('gives the value of the result that colours the map', () => {
    const [runs, plain] = [runsOf({ L_x: 1.2e-6 }), placeText(runsOf({ L_x: 1.2e-6 }), words)];
    expect(placeText(runs, words, { name: 'span', unit: 'm' })).toBe(`${plain} · span 2.4\u00a0µm`);
    expect(placeText(runs, words, { name: GOAL })).toBe(plain);
    expect(placeText(runs, words, { name: 'gone' })).toBe(`${plain} · gone ${WITHHELD_NAME}`);
  });
  it('names the other requirements that fail beyond an edge', () => {
    const fails = runsOf({ L_x: 2e-6 });
    expect(alsoText(fails, 'size', words)).toBe('also gm/ID against L');
    expect(alsoText(runsOf({ L_x: 1.6e-6 }), 'size', words)).toBe('nothing else fails here');
  });
});

describe('the whole map', () => {
  const mapOf = (over: Partial<SheetDoc> = {}): ChoiceMap =>
    choiceMap(['L_x', 'gmid'], { ...doc, ...over }, device, [tt], none, undefined, tt);
  const params = [doc.params[1], doc.params[2]] as const;

  it('is spoken as the values of both choices and what limits them', () => {
    const map = mapOf();
    const by = map.rows.flatMap((r) =>
      r.pieces.flatMap((p) => p.ends.flatMap((e) => (e.by ? [e.by] : []))),
    );
    const said = spokenMap(map, by, params, words);
    expect(said).toMatch(/^length \d.* to 1\.5\u00a0µm, gmid [\d.]+ to 20, limited by .*gain/);
    expect(noneText(map, words)).toBeUndefined();
  });

  it('names the requirement that fails everywhere where no pair passes', () => {
    const never = { checks: [check('gain', 'Av', '>=', '1e6', { label: 'gain' })] };
    const map = mapOf(never);
    const w = { ...words, doc: { ...doc, ...never } };
    expect(noneText(map, w)).toBe('none found · gain fails everywhere');
    expect(spokenMap(map, [], params, w)).toBe(
      'Map of length and gmid: none found · gain fails everywhere',
    );
    // A map that still runs says nothing of that.
    expect(noneText({ ...map, rowsLeft: 1 }, w)).toBeUndefined();
  });

  it('says which choice has no values to search', () => {
    const { range: _range, ...bare } = doc.params[2];
    const map = mapOf({
      params: [doc.params[0], doc.params[1], bare],
      givens: { ...doc.givens, L: 'L_x', gm_id: '12', id: 'gmid*1u' },
    });
    expect(noneText(map, words)).toBe('none found · no range is given for gmid');
  });
});

describe('the axis of a choice', () => {
  const searched = (lo: number, hi: number, scale: SearchedRange['scale']): SearchedRange => ({
    lo,
    hi,
    scale,
    ends: ['range', 'range'],
  });
  it('has its unit in the title and bare numbers on the ticks', () => {
    const range = searched(0.18e-6, 2e-6, 'log');
    const { title, ticks } = axisWords(
      { name: 'L_x', searched: range },
      doc.params[1],
      words,
      plotAxis(range, 600),
      40,
    );
    expect(title).toBe('length, µm');
    expect(ticks.map((t) => t.text)).toContain('1');
    for (const t of ticks) expect(t.text).toMatch(/^[\d.]+$/);
  });
  it('reads in the unit of the field, with round values there', () => {
    const range = searched(10, 100, 'log');
    const axis = plotAxis(range, 600);
    const { title, ticks } = axisWords(
      { name: 'Av_target', searched: range },
      doc.params[0],
      words,
      axis,
      40,
    );
    expect(title).toBe('Av_target, dB');
    const thirty = ticks.find((t) => t.text === '30')!;
    expect(thirty.at).toBeCloseTo(axis.at(10 ** 1.5), 6);
  });
});
