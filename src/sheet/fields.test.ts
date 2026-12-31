import { describe, expect, it } from 'vitest';
import { UNIT_SPACE } from '../units';
import { clauseOf, fieldsOf, lineText, nm, type Brief, type Field, type Line } from './index';
import { textOf } from './describe';
import { stepsSaid } from './fields';

const text = (words: string): Line => [{ kind: 'text', text: words }];
/** The fields as a reader sees them: the name, the value, and how far it misses. */
const shown = (fields: readonly Field[]) =>
  fields.map(({ name = [], value, isMiss, difference, error }) =>
    [
      ...(name.length ? [lineText(name)] : []),
      ...(isMiss ? ['misses'] : []),
      ...[lineText(value), difference, error && `±${error}`].filter(Boolean),
    ].join(' | '),
  );

describe('the fields of a finding', () => {
  it.each<[string, Brief, string[]]>([
    [
      'a requirement with its limit first',
      {
        name: [nm('gain')],
        value: '45.2',
        limit: '60',
        limitIs: 'the minimum',
        required: { sign: '≥', isAdvisory: false },
        difference: '−24.7 %',
      },
      ['target missed | gain ≥ 60', 'calculated | misses | 45.2 | −24.7 %'],
    ],
    [
      'an advisory requirement by its own name',
      {
        name: [nm('f_u')],
        value: '9.98 MHz',
        limit: '10 MHz',
        required: { sign: '≥', isAdvisory: true },
        ...{ difference: '−0.2 %', error: '1.1 %' },
      },
      ['advisory target missed | f_u ≥ 10 MHz', 'calculated | misses | 9.98 MHz | −0.2 % | ±1.1 %'],
    ],
    [
      'an input with the supply that limits it',
      { name: [nm('V(cas)')], value: '0.98 V', limit: '0.9 V', limitName: 'limit, vdd' },
      ['V(cas) | misses | 0.98 V', 'limit, vdd | 0.9 V'],
    ],
    [
      'a value that has no limit, with where it was read',
      {
        name: [nm('M1.gmid')],
        value: '31 /V',
        at: [{ name: [nm('V(x)')], value: '0.3 V' }],
      },
      ['M1.gmid | misses | 31 /V', 'at V(x) | 0.3 V'],
    ],
  ])('give %s', (_, brief, fields) => {
    expect(shown(fieldsOf(brief))).toEqual(fields);
  });

  it('say what to change, and the line has the same steps', () => {
    const { line, fields } = stepsSaid([
      { name: text('raise W of M1'), is: ' to ', value: text('2 µm') },
      { after: ', or', value: text('widen its range') },
    ]);
    expect(lineText(line)).toBe('raise W of M1 to 2 µm, or widen its range');
    expect(shown(fields)).toEqual(['raise W of M1 | 2 µm', 'or | widen its range']);
  });

  it('give a second clause without the word that joins it', () => {
    const { line, fields } = stepsSaid([
      { value: text('no V(x) found'), isMiss: true },
      { after: ', but', value: text('the table error allows one') },
    ]);
    expect(lineText(line)).toBe('no V(x) found, but the table error allows one');
    expect(shown(fields)).toEqual(['misses | no V(x) found', 'the table error allows one']);
  });
});

it('a sentence becomes a part of a line without its capital and its full stop', () => {
  const hint: Line = [...text('Raise '), nm('V(in)'), ...text(' or W of '), nm('M1'), ...text('.')];
  expect(lineText(clauseOf(hint))).toBe('raise V(in) or W of M1');
  expect(lineText(clauseOf([...text('Raise '), nm('V(in)')]))).toBe('raise V(in)');
});

describe('typed values that contradict each other', () => {
  it('stand as fields, with what the transistor between them would need', () => {
    const typed = [
      { name: 'M1.id', value: 2e-5, unit: 'A' },
      { name: 'M5.id', value: 1e-5, unit: 'A' },
    ];
    const { because, change } = textOf(
      { kind: 'impossible', data: { why: 'negative', typed, value: -1e-5, unit: 'A' } },
      { kind: 'transistor', path: [], name: 'M2' },
    );
    expect(shown(because!.fields).map((x) => x.replaceAll(UNIT_SPACE, ' '))).toEqual([
      'typed M1.id | 20 µA',
      'typed M5.id | 10 µA',
      'M2 would need | misses | −10 µA',
    ]);
    expect(shown(change!)).toEqual([
      'change one of the two, or swap the drain and the source of M2',
    ]);
  });
});
