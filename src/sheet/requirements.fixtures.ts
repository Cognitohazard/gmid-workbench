// Reads the requirements of a calculated sheet through the unknowns of its circuit, for the tests.

import type { Pass } from './calculate';
import { partsOf } from './meaning';
import type { Side } from './requirements';
import { evalBound } from './scalar';

/** The number of an unknown in a calculation. */
export const numbersOf = (pass: Pass) => {
  const numberOf = pass.of.numbersIn(pass);
  return (id: string): number | undefined => {
    const { kind, path, name } = partsOf(id);
    return (
      numberOf(id) ?? (kind === 'device' ? pass.sized.get(path)?.quantities?.[name] : undefined)
    );
  };
};

/** Reads a side with what the circuit says that its names stand for. */
export function readerOf(pass: Pass): (side: Side) => number | undefined {
  const { tree, levels } = pass.of.circuit;
  const numberOf = numbersOf(pass);
  return ({ expr, at, binds = tree.reads(expr, at).binds }) => {
    const scalars = Object.keys(levels.get(at)?.scalars ?? {});
    const own = scalars.filter((name) => !Object.hasOwn(binds, name));
    const all = { ...Object.fromEntries(own.map((name) => [name, `scalar ${name}`])), ...binds };
    const scalarOf = (id: string) => levels.get(at)!.scalars[id.slice('scalar '.length)];
    return evalBound({ expr, binds: all }, (id) =>
      id.startsWith('s') ? scalarOf(id) : numberOf(id),
    );
  };
}
