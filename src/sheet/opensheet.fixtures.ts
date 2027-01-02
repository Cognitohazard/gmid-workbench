// Finished designs with their typed values open, for the tests of what reads a sheet over ranges.

import { expect } from 'vitest';
import { scaleQuantities } from '../demo';
import { besideOf } from './beside';
import type { Pass } from './calculate';
import type { Circuit } from './circuit';
import { solveSheet } from './eval';
import { measuresOf } from './goal';
import { linesHeld } from './held';
import { table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { requirementsIn } from './requirements.fixtures';
import { designPointOf, numbersHeld, sizedDesign } from './sized';
import type { Range } from './span';
import type { RangePoint } from './types';
import type { SaidAt } from './unknowns';

/** The typed values of a sheet that are no lengths and no targets, and that give no node its voltage, each with a wide
 *  range. */
export function openedIn({ top: { at }, tree }: Circuit): ReadonlyMap<string, Range> {
  const { params, elements = [], levels = {} } = at as LinedSheet;
  const volts = [
    ...elements.filter(({ kind }) => kind === 'V').map(({ value }) => String(value)),
    ...Object.values(levels as Record<string, string>),
  ].flatMap((expr) => [...tree.reads(expr, '').ids]);
  const isOpened = ({ name, value, unit, role, open, expr }: LinedSheet['params'][number]) =>
    ![open, expr].some((x) => x !== undefined) &&
    role !== 'spec' &&
    value > 0 &&
    (unit !== 'm' || name.endsWith('W')) &&
    !name.endsWith('__L') &&
    !volts.includes(`p:${name}`);
  return new Map(
    params.filter(isOpened).map(({ name, value }) => [`p:${name}`, [value / 1e3, value * 1e3]]),
  );
}

/** The numbers of a design held at another point, each with the expression that gives it at the design point. */
export function heldBy({ of: { circuit } }: Pass, held: LinedSheet): ReadonlyMap<string, SaidAt> {
  return new Map(
    [...numbersHeld(held)].flatMap(([id, side]): [string, SaidAt][] => {
      if ('why' in side) throw new Error(side.why);
      if (side.expr.endsWith('__L')) return [];
      return [[id, { ...side, binds: circuit.tree.reads(side.expr, side.at).binds }]];
    }),
  );
}

/** Everything that a design has to meet and what its goal makes small, as expressions. */
export const saidIn = (pass: Pass, doc: LinedSheet): SaidAt[] => {
  const { tree } = pass.of.circuit;
  return [
    ...requirementsIn(pass)
      .flatMap(({ left, right }) => [left, right])
      .map(({ expr, at, binds }) => ({ expr, at, binds: binds ?? tree.reads(expr, at).binds })),
    ...Object.values(measuresOf(doc)).map((measure) => ({ ...measure, at: '' })),
  ];
};

/** The finished design that a sheet has on a table, with more exact values than a search leaves. */
export function finished(doc: LinedSheet, ...on: Tail<Parameters<typeof solveSheet>>) {
  const { solution } = solveSheet(doc, ...on);
  // A sheet without a search has nothing to make more exact.
  return { doc, pass: besideOf(solution!)?.({}) ?? solution!.report.pass };
}
type Tail<T> = T extends [unknown, ...infer R] ? R : never;

/** The same circuit where every transistor carries less current and has another gm/ID. */
export const slow = scaleQuantities(table, { id: 0.8, gm: 0.85, gds: 0.8 });

/** The lines that a design has at its own point or at an end of its operating range, with its sizes. */
export function linesFrom(doc: LinedSheet, pass: Pass, end?: RangePoint): LinedSheet {
  const at = designPointOf(pass);
  const { doc: held, unrecorded } = sizedDesign(doc, at, { ownNames: true });
  expect(unrecorded).toEqual([]);
  return linesHeld(held, at, end)!;
}
export const heldAt = (...of: Parameters<typeof linesFrom>) =>
  finished(linesFrom(...of), slow, undefined, { cornerCheck: true });
