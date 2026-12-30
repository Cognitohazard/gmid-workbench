import { sheetFile } from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { designOf, fileOf, withSheets } from '../../src/sheet/library.fixtures';
import { countedOf, fileRows } from './filerows';
import { htmlPlain } from './labels';
import { made } from './pairs.fixtures';
import {
  choiceRowsOf,
  isAskedFor,
  numbersOf,
  sideOf,
  stillOpen,
  targetsOf,
  topologyReason,
  withoutEnd,
  type StillOpen,
} from './topologyrows';

type Pair = sheetFile.Pair;

const PATH = 'otas/five-transistor-ota';
const file = withSheets(fileOf(`${PATH}.json`));
const ota: Pair = { sheet: file, design: designOf(PATH) };
const empty: Pair = sheetFile.emptyPair(file);

const choicesOf = (pair: Pair) => choiceRowsOf(countedOf(pair));
const openIn = (pair: Pair): StillOpen => stillOpen(fileRows(countedOf(pair)), choicesOf(pair));
/** The pair with other texts in the fields of its choices, by their names on the screen. */
const typed = (pair: Pair, texts: Record<string, string>): Pair =>
  Object.entries(texts).reduce((now, [name, text]) => {
    const row = choicesOf(now).find(({ nameHtml }) => htmlPlain(nameHtml) === name)!;
    return made(sheetFile.typeValue(now, row.value.path, text));
  }, pair);

describe('the side of the topology', () => {
  it('has the choices in the order of the transistors, each with its range', () => {
    const rows = choicesOf(ota);
    expect(rows.map(({ nameHtml }) => htmlPlain(nameHtml))).toEqual([
      'L of tail, bias.ref',
      'L of in, inr',
      'gm/ID of in',
      'L of ldr, ld',
      'gm/ID of ldr',
      'gm/ID of bias.ref',
      'Itail',
    ]);
    const current = rows.at(-1)!;
    expect([current.min.text, current.max.text, current.value.unit]).toEqual(['2 µ', '200 µ', 'A']);
  });

  it('has the critical requirements as targets, and no relation that the sheet states', () => {
    const names = targetsOf(fileRows(countedOf(ota))).map(({ nameHtml }) => htmlPlain(nameHtml));
    expect(names).toEqual(['gain', 'GBW', 'phase margin', 'slew rate', 'offset']);
  });

  it('asks for each design whose numbers are in the ranges, and that has the ones that are held', () => {
    const numbers = numbersOf(choicesOf(ota));
    const at = (pair: Pair, name: string) =>
      choicesOf(pair).find(({ nameHtml }) => htmlPlain(nameHtml) === name)!;
    const ended = (text: string): Pair =>
      made(sheetFile.typeValue(ota, at(ota, 'Itail').max.path, text));
    const held = (pair: Pair): Pair =>
      made(sheetFile.hold(pair, at(pair, 'Itail').choice.address, true));
    const isAsked = (pair: Pair): boolean => isAskedFor(numbers, choicesOf(pair));
    expect(isAsked(typed(ota, { Itail: '40u' }))).toBe(true);
    expect(isAsked(ended('300u'))).toBe(true);
    expect(isAsked(ended('10u'))).toBe(false);
    expect(isAsked(held(ota))).toBe(true);
    expect(isAsked(held(typed(ota, { Itail: '40u' })))).toBe(false);
  });

  it('names a range that lacks an end, and leads to the empty field', () => {
    expect(withoutEnd(choicesOf(ota))).toEqual([]);
    const { max } = choicesOf(ota).at(-1)!;
    const cleared = made(sheetFile.typeValue(ota, max.path, ''));
    const [item, ...others] = withoutEnd(choicesOf(cleared));
    expect(others).toEqual([]);
    expect(item.to).toBe(max.id);
    expect(choicesOf(cleared).at(-1)!.max.isLeft).toBe(true);
  });

  it('says what ends a range with an empty end, and gives a gm/ID no unit', () => {
    const rows = choicesOf(ota);
    const at = (name: string) => rows.find(({ nameHtml }) => htmlPlain(nameHtml) === name)!;
    expect(at('L of in, inr')).toMatchObject({ endedBy: ['table', 'table'], unit: 'm' });
    expect(at('gm/ID of in')).toMatchObject({ endedBy: ['table', 'table'], unit: '' });
    expect(at('Itail').endedBy).toBeUndefined();
  });

  it('has a reversed range at its two ends, by the name of the row', () => {
    const reversed = (pair: Pair, ...names: string[]): Pair =>
      names.reduce((now, name) => {
        const { min, max } = choicesOf(now).find((row) => htmlPlain(row.nameHtml) === name)!;
        const lowest = made(sheetFile.typeValue(now, min.path, '3'));
        return made(sheetFile.typeValue(lowest, max.path, '2'));
      }, pair);
    // One stands in the list of the values, and the other at its transistor.
    const pair = reversed(ota, 'L of ldr, ld', 'gm/ID of ldr');
    const wrong = choicesOf(pair).filter(({ fault }) => fault);
    expect(wrong.map(({ fault }) => fault!.html)).toEqual(
      Array(2).fill('The lowest value is above the highest.'),
    );
    expect(openIn(pair)).toEqual({
      stops: {
        kind: 'to correct',
        items: wrong.map(({ nameHtml, min }) => ({ nameHtml, to: min.id })),
      },
      choices: 0,
    });
  });
});

describe('a choice that is held and has no number', () => {
  it.each(['gm/ID of in', 'L of in, inr'])('stops the question until it has one: %s', (name) => {
    const rowIn = (pair: Pair) =>
      choicesOf(pair).find(({ nameHtml }) => htmlPlain(nameHtml) === name)!;
    const { nameHtml, choice, value } = rowIn(ota);
    const held = made(sheetFile.hold(ota, choice.address, true));
    const cleared = typed(held, { [name]: '' });
    const row = rowIn(cleared);
    expect([row.choice.isHeld, row.value.state, row.value.isLeft]).toEqual([true, 'empty', true]);
    // Its name leads to its field in the list of the choices.
    const items = [{ nameHtml, to: value.id }];
    expect(openIn(cleared)).toEqual({ stops: { items, kind: 'left to set' }, choices: 0 });
    expect(openIn(typed(ota, { [name]: '' }))).toEqual({ choices: 1 });
    // The design with the number that it had meets the question again only with this number.
    const numbers = numbersOf(choicesOf(ota));
    const isAsked = (text: string): boolean =>
      isAskedFor(numbers, choicesOf(typed(cleared, { [name]: text })));
    expect([isAsked(''), isAsked(value.text), isAsked(`1.1*${choice.value}`)]).toEqual([
      false,
      true,
      false,
    ]);
  });
});

describe('the side that a sheet opens on', () => {
  it('is the design while a supply, a load or a target has no number', () => {
    const { stops } = openIn(empty);
    expect(stops?.kind).toBe('left to set');
    const names = stops!.items.map(({ nameHtml }) => htmlPlain(nameHtml));
    expect(names).toEqual(expect.arrayContaining(['V(vdd) VDD', 'CL', 'gain']));
    expect(names.join()).not.toMatch(/tail|L of|^in$/);
    expect(sideOf(openIn(empty), true)).toBe('design');
  });

  it('is the topology where only choices are open and the sheet has a target', () => {
    const some = typed(ota, { Itail: '', 'L of in, inr': '', 'gm/ID of in': '' });
    expect(openIn(some)).toEqual({ choices: 3 });
    expect(sideOf(openIn(some), true)).toBe('topology');
    expect(sideOf(openIn(some), false)).toBe('design');
    expect(openIn(ota)).toEqual({ choices: 0 });
    expect(sideOf(openIn(ota), true)).toBe('design');
  });

  it('counts a choice that is left to the tool and that nothing sets', () => {
    const found = typed(ota, { 'gm/ID of in': 'find' });
    expect(openIn(found)).toEqual({ choices: 1 });
  });
});

describe('the reason of the verdict of a topology', () => {
  const none = { missedHtml: [], outsideHtml: [], open: 0, hasTarget: true };

  it('names the design that meets every target', () => {
    expect(topologyReason({ ...none, design: 'compliant' })).toBe('this design meets every target');
    const earlier = { current: 14.1e-6, area: 80e-12 };
    expect(htmlPlain(topologyReason({ ...none, design: 'non-compliant', earlier }))).toBe(
      'an earlier design with 14.1\u00a0µA and 80.0\u00a0µm² meets every target',
    );
    expect(topologyReason({ ...none, design: 'calculating', earlier: {} })).toBe(
      'an earlier design meets every target',
    );
  });

  it('says that a sheet has no target', () => {
    const of = { ...none, hasTarget: false, design: 'compliant' } as const;
    expect(topologyReason(of)).toBe('the sheet has no target');
    expect(topologyReason({ ...of, design: 'calculating', earlier: {} })).toBe(
      'the sheet has no target',
    );
    expect(topologyReason({ ...of, outsideHtml: ['I_tail'] })).toBe(
      'the sheet has no target, but I_tail is outside its range',
    );
  });

  it('names what this design misses, and that no other values were tried', () => {
    const missed = (...missedHtml: string[]) =>
      topologyReason({ ...none, design: 'non-compliant', missedHtml });
    expect(missed('gain')).toBe('this design misses gain, and other values were not tried');
    expect(missed('gain', 'GBW', 'offset')).toBe(
      'this design misses gain, GBW and offset, and other values were not tried',
    );
    expect(missed()).toBe('this design is non-compliant, and other values were not tried');
    expect(topologyReason({ ...none, design: 'no-operating-point' })).toBe(
      'this design has no operating point, and other values were not tried',
    );
    expect(topologyReason({ ...none, design: 'undetermined' })).toBe(
      'this design is undetermined, and other values were not tried',
    );
    expect(topologyReason({ ...none, design: 'borderline', missedHtml: ['gain'] })).toBe(
      'this design misses gain by less than the table error',
    );
  });

  it('names a choice outside its range, and the choices that are open', () => {
    const outside = (...outsideHtml: string[]) =>
      topologyReason({ ...none, design: 'compliant', outsideHtml });
    expect(outside('I_tail')).toBe(
      'this design meets every target, but I_tail is outside its range',
    );
    expect(outside('I_tail', 'R1')).toBe(
      'this design meets every target, but I_tail and R1 are outside their ranges',
    );
    const open = (n: number) => topologyReason({ ...none, design: 'undetermined', open: n });
    expect(open(3)).toBe('3 choices are open, and no values were tried');
    expect(open(1)).toBe('1 choice is open, and no values were tried');
  });
});
