// The share that a quantity has of a sum in the equations of a sheet, such as the g_ds of one transistor in an
// output conductance. It says how much a change of this quantity can do. Pure; zero DOM.

import { compileExpr } from '../derive';
import { parse, type ExprNode } from '../expr';
import { printExpr } from '../expr/print';
import { valueOf, type Pass, type Reading } from './calculate';

/** An equation of the calculation, with the unknown that it gives and the place of its value. The left side of a
 *  requirement is one too, and it has neither. */
export interface Equation {
  readonly id?: string;
  readonly cell?: number;
  readonly reading: Reading;
}

/** What some quantities are of a sum. */
export interface Share {
  /** The equation that has the sum. */
  readonly in: Equation;
  /** How much of the sum they are, above 0 and below 1. */
  readonly of: number;
}

/** Where a quantity stands in an equation: in a term of its sum, by the place of the term, outside of the sum, or
 *  where a share would not say what the quantity does. */
type Place = number | 'outside' | 'unclear';

/** An equation as its sum. A share is clear where the equation has one sum, all terms of it have one sign, and none
 *  of them is a plain number, as in `1 + Ai`. It is not clear in a sum within this one. */
interface Summed {
  readonly terms: readonly number[];
  readonly places: ReadonlyMap<number, ReadonlySet<Place>>;
}

type Signed = readonly [node: ExprNode, sign: number];

/** The terms of a sum or a difference, each with its sign. None for anything else. */
function termsOf(node: ExprNode, sign = 1): Signed[] {
  if (node.type !== 'BinaryExpression' || !['+', '-'].includes(node.operator)) return [];
  const { left, right, operator } = node;
  return [...signedTerms(left, sign), ...signedTerms(right, operator === '-' ? -sign : sign)];
}

/** The same, with anything else as one term. */
function signedTerms(node: ExprNode, sign = 1): Signed[] {
  const terms = termsOf(node, sign);
  return terms.length ? terms : [[node, sign]];
}

function partsIn(node: ExprNode): readonly ExprNode[] {
  switch (node.type) {
    case 'UnaryExpression':
      return [node.argument];
    case 'BinaryExpression':
      return [node.left, node.right];
    case 'CallExpression':
      return node.arguments;
    case 'ConditionalExpression':
      return [node.test, node.consequent, node.alternate];
    default:
      return [];
  }
}

function summed({ id, reading }: Equation, pass: Pass): Summed {
  const places = new Map<number, Set<Place>>();
  const sums: number[][] = [];
  const visit = (node: ExprNode, from: Reading, place: Place): void => {
    const cell = node.type === 'Identifier' ? from.cells.get(node.name) : undefined;
    if (cell !== undefined) places.set(cell, (places.get(cell) ?? new Set()).add(place));
    const terms = termsOf(node);
    if (terms.length && place === 'outside') add(terms.map(([part, sign]) => [part, sign, from]));
    else for (const part of partsIn(node)) visit(part, from, terms.length ? 'unclear' : place);
  };
  const add = (terms: readonly (readonly [...Signed, from: Reading])[]): void => {
    sums.push(
      terms.map(([node, sign, from], i) => {
        visit(node, from, i);
        if (node.type === 'Literal' && from === reading) return NaN;
        const src = printExpr(node);
        const { literal: _, ...rest } = from;
        return sign * (valueOf({ ...rest, src, compiled: compileExpr(src) }, pass) ?? NaN);
      }),
    );
  };
  // The engine adds up the capacitances on a node by itself, so no expression of the sheet has this sum.
  const summands = id === undefined ? undefined : pass.of.order.sums.get(id);
  if (summands)
    add(
      summands.flatMap(({ reading: from }) =>
        signedTerms(parse(from.src)).map(([node, sign]) => [node, sign, from] as const),
      ),
    );
  else if (reading.compiled) visit(parse(reading.src), reading, 'outside');
  const [terms = [], ...others] = sums;
  const isClear = !others.length && (terms.every((x) => x > 0) || terms.every((x) => x < 0));
  return { terms: isClear ? terms : [], places };
}

/**
 * Tells what some quantities, by their places, are of the first sum on the way to the result. They have a share where
 * each way there leads into this one sum, and where the share is clear.
 *
 * `equations` are those between the quantities and the result, in the order of calculation, the result last.
 */
export function sharesOf(
  equations: readonly Equation[],
  pass: Pass,
): (cells: readonly number[]) => Share | undefined {
  const sums = new Map(equations.map((equation) => [equation, summed(equation, pass)] as const));
  /** The sums that each quantity goes into first, with its places in them. */
  const into = new Map<number, Map<Equation, Set<Place>>>();
  const add = (cell: number, equation: Equation, place: Place): void => {
    const of = into.get(cell) ?? new Map<Equation, Set<Place>>();
    into.set(cell, of.set(equation, (of.get(equation) ?? new Set()).add(place)));
  };
  // Each equation comes after all that read it, so what it goes into is known.
  for (const [equation, { places }] of [...sums].reverse())
    for (const [cell, some] of places)
      for (const place of some)
        if (place !== 'outside' || equation.cell === undefined) add(cell, equation, place);
        else
          for (const [next, others] of into.get(equation.cell) ?? [])
            for (const other of others) add(cell, next, other);
  return (cells) => {
    const ways = cells.flatMap((cell) => [...(into.get(cell) ?? [])]);
    const [[first] = []] = ways;
    if (!first || ways.some(([equation]) => equation !== first)) return undefined;
    const { terms } = sums.get(first)!;
    const own = new Set(ways.flatMap(([, places]) => [...places]));
    if (own.size === terms.length) return undefined;
    const total = (some: readonly number[]): number => some.reduce((x, y) => x + y, 0);
    const of = total([...own].map((i) => (typeof i === 'number' ? terms[i] : NaN))) / total(terms);
    return Number.isFinite(of) ? { in: first, of } : undefined;
  };
}
