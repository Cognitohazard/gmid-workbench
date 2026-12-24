// The texts of the row of the input range, and the marks of its bar. The numbers and the names come
// from the core, so each range here is written by hand, one for each case that the row tells apart.
import { describe, expect, it } from 'vitest';
import {
  VERDICT_WORDS,
  type InputEnd,
  type InputGap,
  type InputRange,
  type SampleStop,
} from '@gmid/mostab-core';
import { rangeRow, worstLine, type RangeAt } from './inputrangerow';

const by = (value: number, device: string): InputEnd => ({
  value,
  by: { kind: 'transistor', device },
});
const table = (value: number): InputEnd => ({
  value,
  by: {
    kind: 'table',
    outside: { device: 'in', quantity: 'vsb', asked: 0.95, held: [0, 0.9] },
  },
});
const rail = (value: number): InputEnd => ({ value, by: { kind: 'rail' } });
const range = (over: Partial<InputRange>): InputRange => ({
  input: 'CM_dc',
  typed: 1.1,
  set: {},
  rails: [0, 2],
  low: by(0.9576, 'tail'),
  high: by(1.3946, 'inr'),
  asked: [1, 1.25],
  status: 'pass',
  margin: 0.0424,
  ...over,
});
const { asked: _asked, status: _status, margin: _margin, ...unasked } = range({});
const plain = (s: string | undefined): string | undefined => s?.replace(/\u00a0/g, ' ');

describe('the row of the input range', () => {
  it('gives the range, the asked range and the smaller margin', () => {
    const row = rangeRow(range({}));
    expect(plain(row.value)).toBe('0.958 to 1.395 V');
    expect(plain(row.asked)).toBe('1 to 1.25 V');
    expect(plain(row.margin)).toBe('+42 mV');
    expect(row.fails).toBe(false);
    expect(row.why).toEqual([]);
    expect(row.bar).toMatchObject({
      typed: expect.closeTo(55),
      asked: [50, 62.5],
      spans: [
        { kind: 'removed', from: 0, to: expect.closeTo(47.88) },
        { kind: 'removed', from: expect.closeTo(69.73), to: 100 },
      ],
      brackets: [{ opens: 'right' }, { opens: 'left' }],
      labels: [
        { text: 'tail', side: 'left', device: 'tail' },
        { text: 'inr', side: 'right', device: 'inr' },
      ],
    });
    expect(row.bar!.labels.map((l) => plain(l.title))).toEqual([
      'leaves saturation below 0.958 V',
      'leaves saturation above 1.395 V',
    ]);
    expect(plain(row.bar!.spoken)).toBe(
      'input range from 0 V to 2 V, transistor tail leaves saturation below 0.958 V, ' +
        'transistor inr leaves saturation above 1.395 V, asked for 1 to 1.25 V, typed 1.1 V',
    );
  });

  it('gives the range alone where the sheet asks for none', () => {
    const row = rangeRow(unasked);
    expect(plain(row.value)).toBe('0.958 to 1.395 V');
    expect([row.asked, row.margin, row.bar!.asked]).toEqual([undefined, undefined, undefined]);
    expect(row.why).toEqual([]);
  });

  it('writes a margin below 10 mV with two digits, and a miss with its sign', () => {
    const row = rangeRow(range({ asked: [0.95, 1.25], status: 'fail', margin: -0.00704 }));
    expect(plain(row.margin)).toBe('−7 mV');
    expect(row.fails).toBe(true);
    expect(plain(rangeRow(range({ margin: 0.00246 })).margin)).toBe('+2.5 mV');
  });

  it('names the supply where no transistor limits the end, with no bracket', () => {
    const { bar, value } = rangeRow(range({ high: rail(2) }));
    expect(plain(value)).toBe('0.958 to 2 V');
    expect(bar!.brackets).toHaveLength(1);
    expect(bar!.labels[1]).toEqual({ text: 'supply', side: 'right', x: 100 });
    expect(bar!.spans).toHaveLength(1);
    expect(rangeRow(range({ low: rail(0) })).bar!.labels[0]).toMatchObject({ text: 'ground' });
  });

  it('says that the end of a table is not an end of the circuit', () => {
    const row = rangeRow(range({ high: table(1.775), margin: 0.015, atLeast: true }));
    expect(plain(row.value)).toBe('0.958 to ≥ 1.775 V');
    expect(plain(row.margin)).toBe('≥ +15 mV');
    expect(row.bar!.spans[1]).toEqual({ kind: 'open', from: expect.closeTo(88.75), to: 100 });
    expect(row.bar!.labels[1]).toMatchObject({ text: 'table', x: expect.closeTo(88.75) });
    expect(plain(row.bar!.labels[1].title)).toBe('the table ends at V_SB = 900 mV');
  });

  it('gives no margin where the asked range goes past the end of the table, and says why', () => {
    const row = rangeRow({ ...unasked, asked: [1, 1.79], high: table(1.775) });
    expect(row.margin).toBeUndefined();
    expect(row.why.map(plain)).toEqual(['The table ends at V_SB = 900 mV.']);
  });

  it('gives none where the ends cross, with each name away from the other bracket', () => {
    const crossed = { low: by(1.2, 'tail'), high: by(1.1, 'inr') };
    const row = rangeRow(range({ ...crossed, status: 'fail', margin: -0.2 }));
    expect(row.value).toBe('none found');
    expect(row.bar!.spans).toEqual([{ kind: 'removed', from: 0, to: 100 }]);
    expect(row.bar!.brackets).toHaveLength(2);
    expect(row.bar!.labels).toMatchObject([
      { text: 'tail', side: 'right' },
      { text: 'inr', side: 'left' },
    ]);
  });

  it('names a transistor that is out of saturation whatever the input voltage is', () => {
    const why: InputGap = { kind: 'out', device: 'casc' };
    const row = rangeRow({
      ...unasked,
      asked: [1, 1.25],
      status: 'fail',
      low: { why },
      high: { why },
    });
    expect(row.value).toBe('none found');
    expect(row.why.map(plain)).toEqual([
      'Transistor casc is out of saturation at 1.1 V, and no input voltage was found where it enters saturation.',
    ]);
    expect(row.bar).toMatchObject({
      spans: [{ kind: 'removed', from: 0, to: 100 }],
      brackets: [],
      labels: [{ text: 'casc', device: 'casc' }],
    });
  });

  it('names the least headroom where the sheet asks for more than saturation', () => {
    const least = 0.05;
    const inr = { kind: 'transistor', device: 'inr', least } as const;
    const row = rangeRow({ ...unasked, high: { value: 1.345, by: inr } });
    expect(row.within).toBe('has the headroom that the sheet asks for');
    expect(row.limits.map(plain)).toEqual([
      'Transistor tail leaves saturation below 0.958 V.',
      'Transistor inr has less than 50 mV of headroom above 1.345 V.',
    ]);
    const inside: InputGap = { kind: 'inside', device: 'in', at: 1.2, least };
    expect(rangeRow({ ...unasked, high: { why: inside } }).why.map(plain)).toEqual([
      'Transistor in has less than 50 mV of headroom at 1.2 V, and the voltage where it has just that was not found.',
    ]);
    const why: InputGap = { kind: 'out', device: 'casc', least };
    const out = rangeRow({ ...unasked, low: { why }, high: { why } });
    expect(out.why.map(plain)).toEqual([
      'Transistor casc has less than 50 mV of headroom at 1.1 V, and no input voltage was found where it has more.',
    ]);
    expect(plain(out.bar!.labels[0].title)).toBe('less than 50 mV of headroom at 1.1 V');
  });

  it('gives the end that is known where the other one was not found', () => {
    const why: InputGap = { kind: 'inside', device: 'in', at: 1.2 };
    const row = rangeRow({ ...unasked, high: { why } });
    expect(plain(row.value)).toBe('from 0.958 V');
    expect(row.why.map(plain)).toEqual([
      'Transistor in is out of saturation at 1.2 V, and the voltage where it leaves saturation was not found.',
    ]);
    expect(row.bar!.spans.slice(1)).toEqual([
      { kind: 'removed', from: expect.closeTo(60), to: 100 },
      { kind: 'open', from: expect.closeTo(55), to: expect.closeTo(60) },
    ]);
  });

  it('has no value and no bar where the design gives no answer', () => {
    const stop: SampleStop = { failed: [] };
    const why: InputGap = { kind: 'no-answer', stop };
    const { rails: _rails, ...bare } = unasked;
    const row = rangeRow({ ...bare, low: { why }, high: { why } });
    expect([row.value, row.bar]).toEqual([undefined, undefined]);
    expect(row.why).toEqual(['The design gives no answer at either end.']);
  });
});

describe('the second line over several conditions', () => {
  const at = (corner: string, over: Partial<InputRange>): RangeAt => ({
    key: { corner, temp: 27 },
    range: range(over),
  });
  const line = (all: readonly RangeAt[]): string[] =>
    worstLine(all, ({ key }) => String(key.corner)).map(
      (l) => `${l.fails ? '✗ ' : ''}${plain(l.text)}`,
    );
  const tt = at('tt', {});

  it('gives the smallest margin and its condition', () => {
    expect(line([tt])).toEqual([]);
    expect(line([tt, at('ss', { margin: 0.012 })])).toEqual(['worst +12 mV at ss']);
    expect(line([tt, at('ss', { margin: -0.03, status: 'fail' })])).toEqual([
      '✗ worst −30 mV at ss',
    ]);
  });

  it('names each condition that has no margin', () => {
    const fails = { status: 'fail', margin: undefined } as const;
    expect(line([tt, at('ss', fails), at('ff', fails)])).toEqual(['✗ fails at ss; ff']);
    expect(line([tt, at('ss', { status: undefined, margin: undefined })])).toEqual([
      'worst +42 mV at tt',
      `${VERDICT_WORDS['not-calculated']} at ss`,
    ]);
  });
});
