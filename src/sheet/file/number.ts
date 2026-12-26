// The numbers of a finished design by the names that a sheet file and its design have for them. Pure; zero DOM.

import { createEngine, scalarScope } from '../../expr';
import { nameAt } from '../types';
import type { SheetBlockReport } from '../types';
import { withJoinedNames } from './names';

const engine = createEngine();

/** The number of `expr` with the values of a result (SheetResult.values), or undefined where they have no
 *  number for a name in it. */
export function numberIn(
  expr: unknown,
  values: Readonly<Record<string, number>>,
): number | undefined {
  if (typeof expr === 'number') return expr;
  try {
    const v = engine.evaluate(withJoinedNames(String(expr)), scalarScope(values));
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

type Report = Pick<SheetBlockReport, 'values' | 'sizing' | 'blocks'>;

/**
 * The number that a result has under a name or an address of the file: `GBW`, `M1.W`, `V(out)`, `bias.L_ref`
 * or the limit of a requirement, `headroom:limit`. It is undefined where the result has none. A quantity
 * inside a block stands in the report of the block, and a voltage that no equation can read stands in the
 * report of its transistor.
 */
export function numberAt(result: Report, name: string): number | undefined {
  const path = name.split('.');
  const quantity = path.pop()!;
  const joined = withJoinedNames([...path.slice(-1), quantity].join('.'));
  const reportAt = (names: readonly string[]): Report | undefined =>
    names.reduce<Report | undefined>((at, n) => at?.blocks?.find((b) => b.name === n), result);
  const v =
    result.values?.[withJoinedNames(name)] ??
    result.values?.[nameAt(name)] ??
    (path.length
      ? (reportAt(path.slice(0, -1))?.values?.[joined] ??
        reportAt(path)?.values?.[quantity] ??
        reportAt(path)?.sizing?.bias?.[quantity])
      : undefined);
  return Number.isFinite(v) ? v : undefined;
}
