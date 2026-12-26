import { describe, expect, it } from 'vitest';
import { ADD_FEEDBACK, lineText, standardProblems } from './describe';
import { lineOfHint, looseText, movedText, weakAdvice, weakText } from './hinttext';
import type { TypedMove } from './weak';
import { UNIT_SPACE } from '../units';

const textOf = (line: ReturnType<typeof lineOfHint>): string => {
  expect(standardProblems(line)).toEqual([]);
  return lineText(line).replaceAll(UNIT_SPACE, ' ');
};

describe('the hint at a node that only output resistances hold', () => {
  const moves = { moves: [{ device: 'in', by: -0.0522 }], gds: 1 } as const;

  it('says how far an error in one current moves it', () => {
    expect(textOf(lineOfHint(looseText({ node: 'out' }, moves)))).toBe(
      '1 % of in.id moves it ± 52 mV.',
    );
    expect(textOf(ADD_FEEDBACK)).toBe('Add feedback.');
  });

  it('says which transistor leaves saturation where that comes first', () => {
    const leaves = { device: 'casc_n', error: 0.00215, errors: [] };
    const far = { moves: [{ device: 'mir', by: 2.1 }], gds: 2 } as const;
    expect(textOf(lineOfHint(looseText({ node: 'out', leaves }, far)))).toBe(
      '0.2 % of mir.id takes casc_n out of saturation.',
    );
  });

  it('says where the voltage is at another condition', () => {
    const moved = { node: 'out', from: 0.9, to: 1.6691 };
    expect(textOf(movedText(moved, 'at ff'))).toBe('V(out) is 1.669 V at ff, not 0.9 V.');
  });
});

describe('the hint at a value that the typed ones fix only weakly', () => {
  const by = (typed: string, by: number): TypedMove => ({ typed, by });
  const node = { name: 'V(g)', of: { node: 'g' }, value: 0.7, isOpen: true } as const;
  const width = { name: 'ref.W', of: { transistor: 'ref' }, value: 1e-6, isOpen: true } as const;

  it('says how far one typed value moves a node, up to 0.1 V', () => {
    const near = { ...node, moves: [by('out.id', -0.0618), by('K', 0.061)] } as const;
    expect(textOf(lineOfHint(weakText(near)))).toBe('1 % of out.id moves it ± 62 mV.');
    const far = { ...node, moves: [by('out.id', -0.137)] } as const;
    expect(textOf(lineOfHint(weakText(far)))).toBe('1 % of out.id moves it by more than 0.1 V.');
  });

  it('says how much one typed value changes a width, up to 2 times', () => {
    const near = { ...width, moves: [by('out.id', -Math.log(1.7))] } as const;
    expect(textOf(lineOfHint(weakText(near)))).toBe('1 % of out.id changes W 1.7 times.');
    const far = { ...width, moves: [by('out.id', Math.log(2.3))] } as const;
    expect(textOf(lineOfHint(weakText(far)))).toBe('1 % of out.id changes W more than 2 times.');
  });

  it('advises to type it in place of up to three others that can be open', () => {
    expect(textOf(weakAdvice(node, ['out.id', 'K', 'Iref.value', 'x'])!)).toBe(
      'Type V(g) in place of out.id, K or Iref.value.',
    );
    expect(textOf(weakAdvice(width, ['K'])!)).toBe('Type W in place of K.');
    expect(weakAdvice(node, [])).toBeUndefined();
  });
});
