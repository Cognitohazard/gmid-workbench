// The words of the map of two choices, on one transistor of the demo device at two corners.

import { describe, expect, it } from 'vitest';
import {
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
} from '@gmid/mostab-core';
import { generateDemoDevice } from '../../src/demo';
import { linesOfFile, oneTransistor } from '../../src/sheet/file/file.fixtures';
import type { FileCheck, FileSheet } from '../../src/sheet/file';
import {
  GATE_AREA,
  alsoText,
  areaText,
  axisWords,
  colourText,
  costOnMap,
  estimatedText,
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

const check = (
  id: string,
  lhs: string,
  op: FileCheck['op'],
  rhs: FileCheck['rhs'],
  more: Partial<FileCheck> = {},
): FileCheck => ({ id, kind: 'critical', lhs, op, rhs, ...more });
const params: NonNullable<FileSheet['params']> = [
  { name: 'Av_target', owner: 'spec', value: 40, unit: 'V/V', displayUnit: 'dB' },
  { name: 'L_x', owner: 'choice', value: 1e-6, unit: 'm', label: 'length' },
  { name: 'gmid', owner: 'choice', value: 12, unit: '1/V', range: { min: 8, max: 20 } },
];
const STATES = { gm_id: 'gmid', id: 20e-6, L: 'L_x', vds: 0.5, region: 'saturation' };
const amp = (over: Partial<FileSheet> = {}, states: object = STATES) =>
  linesOfFile(
    oneTransistor(states, {
      title: 'amp',
      params,
      equations: [
        { name: 'Av', expr: 'M1.gm/M1.gds' },
        { name: 'span', expr: 'L_x*2', unit: 'm' },
      ],
      checks: [
        check('gain', 'Av', '>=', 'Av_target', { label: 'gain' }),
        check('size', 'span', '<=', 3e-6, { label: 'size' }),
        check('ratio', 'gmid*L_x', '<=', 'gmid*1.9e-6', { label: 'gm/ID against L' }),
      ],
      ...over,
    }),
  );
const doc = amp();
const none = (): undefined => undefined;
const runsOf = (values: Record<string, number>) =>
  runConditions(withParams(doc, values), device, [tt, ss], none, tt);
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
    expect(failWords(limit(id), words)).toEqual({ device: 'M1', text: 'leaves saturation' });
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
  it('gives the cost of a design with the two numbers that it multiplies', () => {
    const cost = { current: 38.6e-6, area: 43.7e-12 };
    const shown = costOnMap(cost, true);
    expect(shown).toMatchObject({ html: '1687 µA·µm²' });
    expect(shown && 'list' in shown && shown.list?.()).toMatchObject({
      ...{ nameHtml: 'current × area', totalHtml: '1687\u00a0µA·µm²' },
      rows: [
        ['supply current', '38.6\u00a0µA'],
        ['gate area', '43.7\u00a0µm²'],
      ],
    });
    // The gate area alone has no parts, and a current that is not known leaves no product.
    expect(costOnMap(cost, false)).toEqual({ html: '43.7 µm²' });
    expect(costOnMap({ area: 43.7e-12 }, true)).toBeUndefined();
  });
  it('writes a colour in the unit of the requirement on that result', () => {
    expect(colourText(100, { name: 'Av', unit: 'V/V' }, words)).toBe('40\u00a0dB');
    expect(colourText(2e-12, { name: GATE_AREA }, words)).toBe('2.00\u00a0µm²');
  });
});

describe('a calculated place', () => {
  it('gives the tightest requirement and the gate area', () => {
    expect(placeText(runsOf({ L_x: 1.2e-6 }), words)).toEqual({
      text: expect.stringMatching(/^[a-zA-Z].* [+−]\d+\u00a0% · [\d.]+\u00a0µm²$/),
      isNear: false,
    });
  });
  it('has a mark before a requirement that fails', () => {
    expect(placeText(runsOf({ L_x: 2e-6 }), words)).toEqual({
      text: expect.stringMatching(/^✗\u00a0\S.* −\d+\u00a0% · /),
      isNear: false,
    });
  });
  it('gives the value of the result that colours the map', () => {
    const runs = runsOf({ L_x: 1.2e-6 });
    const text = (colour?: Parameters<typeof placeText>[2]) => placeText(runs, words, colour).text;
    expect(text({ name: 'span', unit: 'm' })).toBe(`${text()} · span 2.4\u00a0µm`);
    expect(text({ name: GATE_AREA })).toBe(text());
    expect(text({ name: 'gone' })).toBe(`${text()} · gone ${WITHHELD_NAME}`);
  });
  it('names the other requirements that fail beyond an edge', () => {
    const fails = runsOf({ L_x: 2e-6 });
    expect(alsoText(fails, 'size', words)).toBe('also gm/ID against L');
    expect(alsoText(runsOf({ L_x: 1.6e-6 }), 'size', words)).toBe('nothing else fails here');
  });
});

describe('the whole map', () => {
  const mapOf = (sheet = doc): ChoiceMap =>
    choiceMap(['L_x', 'gmid'], sheet, device, [tt], none, tt);
  const choices = [doc.params[1], doc.params[2]] as const;

  it('is spoken as the values of both choices and what limits them', () => {
    const map = mapOf();
    const by = map.rows.flatMap((r) =>
      r.pieces.flatMap((p) => p.ends.flatMap((e) => (e.by ? [e.by] : []))),
    );
    const said = spokenMap(map, by, choices, words);
    expect(said).toBe('length 500\u00a0nm to 1\u00a0µm, gmid 8 to 20, limited by gain');
    expect(noneText(map, words)).toBeUndefined();
    // The rows are the lengths also where the length stands up the plot, and one length is named once.
    const { x, y } = map;
    const [row] = map.rows.filter((r) => r.pieces.length);
    const turned = { ...map, x: y, y: x, rowsOf: 'y', rows: [row] } as const;
    expect(spokenMap(turned, [], [choices[1], choices[0]], words)).toBe(
      'gmid 13.34 to 20, length 500\u00a0nm',
    );
  });

  it('says that a design between two lengths of the table is estimated', () => {
    const { searched: y } = mapOf().x;
    const both = { ...mapOf(), y: { name: 'L_x', searched: y } };
    expect(estimatedText(both, { x: 1e-6, y: 0.5e-6 })).toBeUndefined();
    expect(estimatedText(both, { x: 0.46e-6, y: 1e-6 })).toBe(
      '460\u00a0nm is not in the table, so your design is estimated.',
    );
    expect(estimatedText(both, { x: 0.46e-6, y: 1.2e-6 })).toBe(
      '460\u00a0nm and 1.2\u00a0µm are not in the table, so your design is estimated.',
    );
    // Two equal lengths are one length.
    expect(estimatedText(both, { x: 0.7e-6, y: 0.7e-6 })).toBe(
      '700\u00a0nm is not in the table, so your design is estimated.',
    );
    // A design beside the map has no mark on it.
    expect(estimatedText(both, { x: 3e-6, y: 1e-6 })).toBeUndefined();
    expect(estimatedText(mapOf(), { x: 1e-6, y: 12.3 })).toBeUndefined();
  });

  it('names the requirement that fails everywhere where no pair passes', () => {
    const never = amp({ checks: [check('gain', 'Av', '>=', 1e6, { label: 'gain' })] });
    const map = mapOf(never);
    const w = { ...words, doc: never };
    expect(noneText(map, w)).toBe('none found · gain fails everywhere');
    expect(spokenMap(map, [], choices, w)).toBe(
      'Map of length and gmid: none found · gain fails everywhere',
    );
    // A map that still runs says nothing of that.
    expect(noneText({ ...map, rowsLeft: 1 }, w)).toBeUndefined();
  });

  it('says which choice has no values to search', () => {
    const [target, length, gmid] = params;
    const map = mapOf(
      amp(
        { params: [target, length, { ...gmid, range: undefined } as typeof gmid] },
        { ...STATES, gm_id: 12, id: 'gmid*1e-6' },
      ),
    );
    expect(noneText(map, words)).toBe('none found · no range is given for gmid');
    const range = { min: 0.6e-6, max: 0.9e-6 };
    const between = mapOf(amp({ params: [target, { ...length, range } as typeof gmid, gmid] }));
    expect(noneText(between, words)).toBe(
      'none found · the table has no length in the range of length',
    );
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
  it('has a line at each length of the table, with a number where there is room', () => {
    const lengths = [150, 165, 180, 220, 250, 280, 400, 500, 560, 700, 1000, 1400, 2000].map((nm) =>
      Number((nm * 1e-9).toPrecision(12)),
    );
    const range = { ...searched(lengths[0], lengths[12], 'log'), lengths };
    const wordsAt = (width: number, room: number) =>
      axisWords(
        { name: 'L_x', searched: range },
        doc.params[1],
        words,
        plotAxis(range, width),
        room,
      );
    const { title, ticks } = wordsAt(590, 36);
    expect(title).toBe('length, µm');
    expect(ticks).toHaveLength(13);
    const shown = (list: typeof ticks): string => list.flatMap((t) => t.text || []).join(' ');
    expect(shown(ticks)).toBe('0.15 0.18 0.22 0.28 0.4 0.5 0.7 1 1.4 2');
    // The two ends stay where little fits.
    expect(shown(wordsAt(120, 36).ticks)).toBe('0.15 0.4 2');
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
