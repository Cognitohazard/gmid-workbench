import { describe, expect, it } from 'vitest';
import type { NodeMoves, WeakValue } from '@gmid/mostab-core';
import { movesHtml, rowHints, type RowHint } from './hints';
import { htmlPlain } from './labels';

const movesOf = (...moves: [string, number][]): NodeMoves => ({
  moves: moves.map(([device, by]) => ({ device, by })) as unknown as NodeMoves['moves'],
  gds: 1,
});
/** The sentence of a hint, with the plain names, and the rows of its list. */
const textOf = ({ beforeHtml, number, afterHtml }: RowHint): string =>
  htmlPlain(beforeHtml + number + afterHtml).replaceAll('\u00a0', ' ');
const listOf = ({ list }: RowHint): string[][] => {
  const { nameHtml, wordsHtml = '', rows, notes } = list();
  const plain = (html: string): string => htmlPlain(html).replaceAll('\u00a0', ' ');
  return [
    [plain(nameHtml), plain(wordsHtml)],
    ...rows.map((cells) => cells.map((cell) => plain(cell as string))),
    ...notes.map(({ html }) => [plain(html)]),
  ];
};

describe('the hint at a node that only output resistances hold', () => {
  const never = () => false;

  it('lists every transistor that moves the node, and leads to its feedback', () => {
    const out = movesOf(['in', -0.052], ['bias.M1', 0.051], ['far', 0.0001]);
    const hint = rowHints({ held: { nodes: { out }, loose: [{ node: 'out' }] } }, never).get(
      'V(out)',
    )!;
    expect(hint.feedback).toBe('out');
    expect(textOf(hint)).toBe('1 % of ID,in moves it ± 52 mV.');
    expect(listOf(hint)).toEqual([
      ['V(out)', 'for 1 % of a current'],
      ['ID,in', '± 52 mV'],
      ['ID of bias.M1', '± 51 mV'],
      ['Only output resistances hold V(out).'],
    ]);
  });

  it('lists the errors that take a transistor out of saturation, where that comes first', () => {
    const out = movesOf(['mir', 2], ['in', -1]);
    const errors = [
      { device: 'mir', error: 0.002 },
      { device: 'in', error: 0.003 },
      { device: 'far', error: 0.05 },
    ];
    const leaves = { device: 'casc_n', error: 0.002, errors };
    const held = { nodes: { out }, loose: [{ node: 'out', leaves }] };
    const hint = rowHints({ held }, never).get('V(out)')!;
    expect(hint.afterHtml).toContain('casc_n');
    expect(textOf(hint)).toBe('0.2 % of ID,mir takes casc_n out of saturation.');
    expect(listOf(hint).slice(0, -1)).toEqual([
      ['V(out)', 'the error that takes a transistor out of saturation'],
      ['ID,mir', '0.2 %'],
      ['ID,in', '0.3 %'],
    ]);
  });
});

describe('the hint at a value that typed ones fix only weakly', () => {
  const weak: WeakValue = {
    name: 'V(g)',
    of: { node: 'g' },
    value: 0.7766,
    isOpen: true,
    moves: [
      { typed: 'ref.L', by: 0.12 },
      { typed: 'out.id', by: -0.063 },
      { typed: 'I_ref.value', by: 0.062 },
    ],
  };
  const hintOf = (value: WeakValue): RowHint =>
    rowHints({ weak: [value] }, (_, typed) => typed !== 'ref.L').get(value.name)!;

  it('offers each typed value that the tool can find, and lists all of them', () => {
    const hint = hintOf(weak);
    expect(textOf(hint)).toBe('1 % of Lref moves it by more than 0.1 V.');
    expect(hint.inPlace!.parts.map(({ html }) => htmlPlain(html)).join('')).toBe(
      'Type V(g) in place of ID,out or Iref.',
    );
    expect(hint.inPlace!.parts.flatMap(({ typed }) => typed ?? [])).toEqual([
      'out.id',
      'I_ref.value',
    ]);
    expect(listOf(hint).slice(1, 4)).toEqual([
      ['Lref', 'more than 0.1 V'],
      ['ID,out', '± 63 mV'],
      ['Iref', '± 62 mV'],
    ]);
  });

  it('gives no advice where the sheet sets the value itself', () => {
    expect(hintOf({ ...weak, isOpen: false })).not.toHaveProperty('inPlace');
  });
});

describe('how far an error moves a node, in the list of its voltage', () => {
  const plain = (html: string): string => htmlPlain(html).replaceAll('\u00a0', ' ');

  it('is about the node, or about the difference where a loop holds only a mean', () => {
    const own = movesOf(['tail', 0.0005]);
    expect(plain(movesHtml('tail', own))).toBe('1 % of ID,tail moves it ± 500 µV.');
    const apart = { device: 'load', by: -2, node: 'outp' };
    expect(plain(movesHtml('outn', { ...movesOf(['load', 1]), apart }))).toBe(
      'The loop holds only the mean of V(outn) and V(outp). 1 % of ID,load moves their difference ± 2 V.',
    );
  });
});
