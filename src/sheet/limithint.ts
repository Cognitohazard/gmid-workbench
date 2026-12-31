// What moves an input voltage that misses its limit towards it: "A lower V(x) or a larger W of M2 lowers it." Each
// typed value behind the voltage is taken 10 % larger, and then 10 % smaller, and the design is calculated with it.
// A value is named only where the voltage then moves towards its limit and the design misses nothing else. No verdict
// changes. Pure; zero DOM.

import { widthInvariant } from '../derive';
import { largestFirst } from '../smallsignal/moves';
import type { Order, Pass } from './calculate';
import { aloneIn, sumOf } from './calculated';
import { flatCircuit } from './flat';
import { lineSizedFrom, type LinedSheet, type TransistorLine } from './lines';
import { nameInFile, partsOf } from './meaning';
import type { Solution } from './search';
import type { Item } from './states';
import { addressOf, PATH_SEP, type InputVoltage, type SheetResult } from './types';
import { nodeId } from './voltages';
import { typedNumbers } from './weak';

/** How much a typed value is changed, as a share of it. */
const CHANGE = 0.1;
/** The most typed values that a hint names. */
const MOST_NAMED = 2;
/** What is typed for a transistor that can give it another V_GS, the first choice first. A quantity that grows with the
 *  width, such as a current or a gm, is not among them, because the design is asked for it. */
const typedForVgs = (line: TransistorLine): string[] => {
  const by = lineSizedFrom(line).filter((q) => q !== 'W' && widthInvariant(q));
  return ['W', ...by, 'L'];
};

/** A typed value that moves the voltage. */
export interface InputMove {
  /** The value, as the design writes it. */
  readonly typed: string;
  /** Whether a larger value moves the voltage towards its limit, or a smaller one. */
  readonly isLarger: boolean;
  /** Set for a width or a length. */
  readonly isSize?: true;
}

/** An input that misses its limit, with what moves its voltage towards it. */
export interface InputMoves extends Pick<InputVoltage, 'name'> {
  /** Whether the voltage has to go down. */
  readonly isAbove: boolean;
  readonly by: readonly [InputMove, ...InputMove[]];
}

/** The typed values that move each missed input of a sheet towards its limit. `design` is what sized the sheet
 *  `written`, and `designWith` calculates it again with other numbers for typed values. */
export function inputMoves(
  written: LinedSheet,
  { res, solution }: { readonly res: SheetResult; readonly solution?: Solution },
  designWith: (typed: Readonly<Record<string, number>>) => SheetResult,
): InputMoves[] {
  const missed = res.inputs?.filter((one) => one.missed) ?? [];
  if (!missed.length || !solution) return [];
  const { pass } = solution.report;
  const typed = new Map(typedNumbers(written).map((p) => [p.name, p.value]));
  const tried = new Map<string, SheetResult>();
  const at = (name: string, value: number): SheetResult => {
    const key = `${name} ${value}`;
    let design = tried.get(key);
    if (!design) tried.set(key, (design = designWith({ [name]: value })));
    return design;
  };
  return missed.flatMap(({ name: input, node, volts, missed: end }): InputMoves[] => {
    const isAbove = end === 'max';
    /** How far a typed value takes the voltage towards its limit, on the side that does. */
    const moveOf = ({ name, ...of }: Candidate): (InputMove & { by: number }) | undefined => {
      const value = typed.get(name);
      if (value === undefined) return undefined;
      for (const isLarger of [true, false]) {
        const design = at(name, value + (isLarger ? CHANGE : -CHANGE) * Math.abs(value));
        const there = design.inputs?.find((one) => one.name === input)?.volts ?? NaN;
        const by = (there - volts!) * (isAbove ? -1 : 1);
        if (by > 0 && !missesMore(design, res))
          return { typed: addressOf(name), isLarger, ...of, by };
      }
      return undefined;
    };
    const moves = valuesBehind(pass, node).flatMap((part) => {
      for (const one of part) {
        const move = moveOf(one);
        if (move) return [move];
      }
      return [];
    });
    const named = largestFirst(
      moves,
      ({ by }) => by,
      (move) => move.typed,
    ).slice(0, MOST_NAMED);
    const [first, ...more] = named.map(({ by: _, ...move }): InputMove => move);
    return first ? [{ name: input, isAbove, by: [first, ...more] }] : [];
  });
}

/** Whether a design misses something that `known` does not miss. */
function missesMore({ items = [] }: SheetResult, known: SheetResult): boolean {
  const idOf = ({ kind, path, name }: Item): string => [kind, ...path, name].join(PATH_SEP);
  const missedBefore = new Set(
    known.items?.flatMap((item) => (item.status === 'ok' ? [] : [idOf(item)])),
  );
  return items.some((item) => item.status !== 'ok' && !missedBefore.has(idOf(item)));
}

/** A value of the top sheet that can be typed. */
interface Candidate extends Pick<InputMove, 'isSize'> {
  readonly name: string;
}

/** What can stand behind the voltage of a node, for each part of its sum: the voltage of another node, or what is typed
 *  for a transistor. Where no sum gives the voltage, a requirement on the transistors at the node does. A supply is not
 *  among them, because it is what the limit comes from. */
function valuesBehind(pass: Pass, wire: string): Candidate[][] {
  const { order, circuit } = pass.of;
  const { devices, supplies } = flatCircuit(circuit.tree.levels.values());
  const ofTransistor = (path: string): Candidate[] =>
    typedForVgs(circuit.levels.get(path)!.line!).flatMap((q) => {
      const name = typedAs(order, `d:${path}${q}`);
      return name === undefined
        ? []
        : [{ name, ...(q === 'W' || q === 'L' ? { isSize: true } : {}) }];
    });
  const parts = new Set(sumOf(pass, nodeId(wire))?.parts.map(({ name }) => name));
  if (!parts.size)
    return devices.flatMap(({ at, on }) =>
      on.g === wire || on.s === wire ? [ofTransistor(at.path)] : [],
    );
  return [...order.cell.keys()].flatMap((id): Candidate[][] => {
    if (!parts.has(nameInFile(id))) return [];
    const { kind, path, name } = partsOf(id);
    if (kind === 'device') return [ofTransistor(path)];
    const typed = kind === 'node' && !supplies?.has(name) ? typedAs(order, id) : undefined;
    return typed === undefined ? [] : [[{ name: typed }]];
  });
}

/** The value of the top sheet that another one has as it is. */
function typedAs(order: Order, id: string): string | undefined {
  const { kind, path, name } = partsOf(id);
  if (kind === 'param' && path === '') return name;
  // What a transistor has of a quantity follows from what is stated about it.
  const step = order.givenBy.get(
    order.cell.get(kind === 'device' ? `s:${path}${name}` : id) as number,
  );
  const by = step && 'reading' in step ? aloneIn(order, step.reading) : undefined;
  return by === undefined ? undefined : typedAs(order, by);
}
