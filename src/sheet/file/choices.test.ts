// The choices of a sheet with its design: which numbers they are, the range of each, and which of them the
// design holds.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { designOf, fileOf, LIBRARY, withSheets } from '../library.fixtures';
import { hold, typeValue, type Change } from './change';
import { choicesOf, type Choice } from './choices';
import { amplifier, example } from './file.fixtures';
import type { DesignValue, FileDesign, FileSheet } from './form';
import { emptyPair, type Pair } from './pair';
import { readSheet } from './read';
import { split } from './split';

const of = (pair: Pair): Choice[] => choicesOf(pair, readSheet(pair.sheet, pair.design).lines!);
const at = (pair: Pair, address: string): Choice => of(pair).find((c) => c.address === address)!;
const made = (change: Change): Pair => {
  if ('refused' in change) throw new Error(change.refused);
  return change.pair;
};
/** The pair with this text in the field of a choice. */
const typeAt = (pair: Pair, address: string, text: string): Change =>
  typeValue(pair, at(pair, address).path, text);
const refused = (change: Change): string => ('refused' in change ? change.refused : 'not refused');
const stage = (over: Parameters<typeof amplifier>[0] = {}): Pair => split(amplifier(over));
/** The design with something else at some of its addresses. */
const holding = ({ sheet, design }: Pair, values: FileDesign['values']): Pair => ({
  sheet,
  design: { ...design, values: { ...design.values, ...values } },
});

describe('the choices of a sheet', () => {
  it('are the numbers that the designer picks, also at a transistor, and no supply or load', () => {
    expect(of(stage()).map(({ address, value }) => [address, value])).toEqual([
      ['I1', 2e-5],
      ['gm_id_in', 12],
      ['L_in', 5e-7],
      ['M2.L', 5e-7],
      ['M2.gm_id', 9],
    ]);
  });

  it('name the transistors whose length or gm/ID they are', () => {
    const pair = split(example('five-transistor-ota'));
    const lengths = of(pair).flatMap((c) => (c.of?.quantity === 'L' ? [c.of.transistors] : []));
    expect(lengths).toContainEqual(['in', 'inr']);
    expect(at(stage(), 'I1').of).toBeUndefined();
    expect(at(stage(), 'M2.gm_id').of).toEqual({ quantity: 'gm_id', transistors: ['M2'] });
  });

  it('have a number that is still to set at a transistor or in a block', () => {
    const pair = made(typeAt(stage(), 'M2.gm_id', ''));
    expect(readSheet(pair.sheet, pair.design).lines!.params.map((p) => p.name)).not.toContain(
      at(pair, 'M2.gm_id').name,
    );
    expect(at(pair, 'M2.gm_id')).toMatchObject({
      isHeld: false,
      isInRange: true,
      noEnd: [],
      of: { quantity: 'gm_id', transistors: ['M2'] },
    });
    expect(at(pair, 'M2.gm_id').value).toBeUndefined();
    // An empty sheet of the library has the same choices as its example.
    const sheet = withSheets(fileOf('otas/five-transistor-ota.json'));
    const filled = of({ sheet, design: designOf('otas/five-transistor-ota') });
    const names = (choices: Choice[]): string[] => choices.map((c) => c.address).sort();
    expect(names(of(emptyPair(sheet)))).toEqual(names(filled));
  });

  it('leave out what the sheet itself leaves to the tool, and keep what the design does', () => {
    for (const path of LIBRARY.keys()) {
      const sheet = withSheets(fileOf(`${path}.json`));
      const toFind = (sheet.params ?? []).filter((p) => p.value === 'find').map((p) => p.name);
      const names = of({ sheet, design: designOf(path) }).map((c) => c.address);
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((name) => toFind.includes(name))).toEqual([]);
    }
    const pair = made(typeAt(stage(), 'L_in', 'find'));
    expect(at(pair, 'L_in').value).toBe('find');
  });
});

describe('a range without an end', () => {
  const ends = (range: object, address = 'I1'): readonly string[] =>
    at(holding(stage(), { [address]: { value: 2e-5, range } }), address).noEnd;

  it('is one of a current, which no table and no supply limits', () => {
    expect(ends({ min: 1e-6, max: 1e-4 })).toEqual([]);
    expect(ends({ min: 1e-6 })).toEqual(['max']);
    expect(ends({})).toEqual(['min', 'max']);
  });

  it('is none of a length and of a gm/ID, because the table ends there', () => {
    expect(at(stage(), 'M2.L').noEnd).toEqual([]);
    expect(at(stage(), 'M2.gm_id').noEnd).toEqual([]);
    expect(ends({ min: 1e-6 }, 'L_in')).toEqual([]);
  });

  it('is the same before the number is there', () => {
    const noEnds = (pair: Pair) =>
      Object.fromEntries(of(pair).map((c) => [c.address, c.noEnd.length > 0]));
    for (const path of LIBRARY.keys()) {
      const sheet = withSheets(fileOf(`${path}.json`));
      const design = designOf(path);
      const values = Object.entries(design.values ?? {}).map(([address, stated]) => {
        const { value = stated } = Object(stated) as { value?: unknown };
        return [address, value];
      });
      const typed = { sheet, design: { ...design, values: Object.fromEntries(values) } };
      const filled = noEnds(typed);
      // An example can state another quantity of a transistor than the one that the empty sheet asks for.
      for (const [address, isEndless] of Object.entries(noEnds(emptyPair(sheet))))
        if (address in filled)
          expect(`${path} ${address} ${isEndless}`).toBe(`${path} ${address} ${filled[address]}`);
    }
  });

  it('is none where the design holds the number', () => {
    const pair = holding(stage(), { I1: { value: 2e-5, held: true } });
    expect(at(pair, 'I1')).toMatchObject({ isHeld: true, noEnd: [], isInRange: true });
  });
});

describe('a number that is cleared', () => {
  const ota: Pair = {
    sheet: withSheets(fileOf('otas/five-transistor-ota.json')),
    design: designOf('otas/five-transistor-ota'),
  };

  it('leaves its range for the next one, also at a transistor and in a block', () => {
    const range = { min: 5, max: 20 };
    const pairs = [holding(stage(), { 'M2.gm_id': { value: 9, range } }), ota];
    for (const pair of pairs)
      for (const { address, value, range } of of(pair)) {
        const cleared = made(typeAt(pair, address, ''));
        expect(at(cleared, address)).toMatchObject({ range });
        expect(at(cleared, address).value).toBeUndefined();
        const again = made(typeAt(cleared, address, String(value)));
        expect(again).toEqual(pair);
      }
  });

  it('leaves its range as a limit where something else gives the quantity', () => {
    const leftIn = ({ sheet, design }: Pair) =>
      countStatements(readSheet(sheet, design).lines!).left;
    const M2 = { 'M2.gm_id': { value: 9, range: { min: 5, max: 20 } }, 'M2.W': 5e-6 };
    const byWidth = holding(stage(), M2);
    const byFingers = holding(ota, { 'in.nf': 4 });
    for (const [pair, address] of [
      [byWidth, 'M2.gm_id'],
      [byFingers, 'in.gm_id'],
    ] as const) {
      const { value: _, ...others } = pair.design.values![address] as DesignValue;
      expect(others.range).toBeDefined();
      const cleared = made(typeAt(pair, address, ''));
      expect(cleared.design.values![address]).toEqual(others);
      expect(leftIn(cleared)).toEqual([]);
    }
  });
});

describe('a number that is held', () => {
  it('stays outside its range, where one that can change is not in it', () => {
    const range = { min: 3e-5, max: 1e-4 };
    expect(at(holding(stage(), { I1: { value: 2e-5, range } }), 'I1').isInRange).toBe(false);
    const held = holding(stage(), { I1: { value: 2e-5, range, held: true } });
    expect(at(held, 'I1').isInRange).toBe(true);
  });

  it('is a mark in the design, which comes and goes without another change', () => {
    const was = stage();
    const next = made(hold(was, 'L_in', true));
    expect(next.sheet).toEqual(was.sheet);
    expect(next.design.values!.L_in).toEqual({ ...Object(was.design.values!.L_in), held: true });
    expect(made(hold(next, 'L_in', false))).toEqual(was);
    // A number that has no name in the sheet and no range in the design is written as a number again.
    const typed = made(hold(was, 'M2.L', true));
    expect(typed.design.values!['M2.L']).toEqual({ value: 5e-7, held: true });
    expect(made(hold(typed, 'M2.L', false)).design.values!['M2.L']).toBe(5e-7);
  });

  it('keeps the mark for the next number, and loses it where the tool finds the value', () => {
    for (const address of ['I1', 'M2.L', 'M2.gm_id']) {
      const pair = made(hold(stage(), address, true));
      const held = (p: Pair): unknown => Object(p.design.values![address]).held;
      expect(held(made(typeAt(pair, address, '10')))).toBe(true);
      const cleared = made(typeAt(pair, address, ''));
      expect(at(cleared, address)).toMatchObject({ isHeld: true, noEnd: [] });
      expect(at(cleared, address).value).toBeUndefined();
      expect(readSheet(cleared.sheet as FileSheet, cleared.design).findings).toEqual([]);
      expect(at(made(typeAt(cleared, address, '10')), address)).toMatchObject({
        ...{ isHeld: true, value: 10 },
      });
      expect(held(made(typeAt(pair, address, 'find')))).toBeUndefined();
    }
  });

  it('needs a number, and leaves one choice to change', () => {
    const found = made(typeAt(stage(), 'L_in', 'find'));
    expect(refused(hold(found, 'L_in', true))).toBe(
      'The tool finds this value, so there is no number to hold.',
    );
    const all = of(stage()).map((c) => c.address);
    const last = all.pop()!;
    const pair = all.reduce((p, address) => made(hold(p, address, true)), stage());
    expect(refused(hold(pair, last, true))).toBe(
      'At least one choice has to change. With none, This design has the answer.',
    );
    expect(refused(hold(stage(), 'VDD', true))).not.toBe('not refused');
  });

  it('is reported where a file marks a value that has no number', () => {
    const pair = holding(stage(), { L_in: { value: 'find', held: true } });
    const { findings } = readSheet(pair.sheet as FileSheet, pair.design);
    expect(findings.map((f) => [f.severity, f.message])).toEqual([
      ['warning', "L_in has no number to hold. The design's mark for it is not used."],
    ]);
  });
});
