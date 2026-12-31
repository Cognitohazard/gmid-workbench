// Reads the requirements of a calculated sheet through the unknowns of its circuit, for the tests.

import type { Pass } from './calculate';
import { componentId } from './currents';
import { partsOf } from './meaning';
import { openChoices } from './readings';
import { requirementsOf, type KnownAt, type Requirement, type Side } from './requirements';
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

const knownIn = (pass: Pass): KnownAt => {
  const numberOf = numbersOf(pass);
  return {
    numberOf,
    currentOf: (source) => numberOf(componentId(source)),
    isOff: (path) => !!pass.sized.get(path)?.report.off,
  };
};

export const requirementsIn = (pass: Pass): Requirement[] =>
  requirementsOf(pass.of.circuit, knownIn(pass), (level) => openChoices(pass, level));
