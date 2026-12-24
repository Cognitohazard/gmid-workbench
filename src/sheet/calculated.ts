// The values that the engine calculates by itself, as a result carries them: each with the equation that
// gave it and what each part of the circuit has in it. The capacitance of a node is one. The terms are
// those of the order of calculation, so the equation in a result is the one that was evaluated. Pure;
// zero DOM.

import type { FallbackNote } from '../derive';
import { valueOf, type Pass, type Term } from './calculate';
import { capacitancesIn } from './capacitance';
import { capacitanceId } from './voltages';
import type { CalculatedPart, CalculatedValue } from './types';

/** What each value of the sheet at `path` that the engine calculates by itself is made of. One that the
 *  check before the calculation withholds is not here, because nothing evaluated it. */
export function calculatedAt(pass: Pass, path: string): CalculatedValue[] {
  const { circuit, order, held } = pass.of;
  const level = circuit.levels.get(path);
  if (!level || !order.sums.size) return [];
  return [...capacitancesIn(circuit.tree, level)].flatMap(([name, node]): CalculatedValue[] => {
    const id = capacitanceId(node);
    const terms = order.sums.get(id);
    if (!terms || held.withheld?.has(id)) return [];
    const value = pass.values[order.cell.get(id) as number];
    return [
      {
        name,
        unit: 'F',
        ...(value !== undefined ? { value } : {}),
        equation: terms.map(inWhole).join(' + ') || '0',
        parts: terms.map((term) => partOf(pass, term)),
      },
    ];
  });
}

/** A term in the names of the whole circuit: `M3.cgg + M3.cdd - 2*M3.cgd`, or the name of a component. */
const inWhole = ({ part, said, charge }: Term): string =>
  charge ? said.expr.replace(/c[a-z]{2}/g, (column) => `${part.name}.${column}`) : part.name;

function partOf(pass: Pass, { part, said, charge, reading }: Term): CalculatedPart {
  const value = valueOf(reading, pass);
  const of = {
    of: part.name,
    term: said.expr,
    ...(value !== undefined && Number.isFinite(value) ? { value } : {}),
  };
  if (part.kind === 'capacitor' || !charge) return of;
  const { table, names } = pass.of.circuit.levels.get(part.at) ?? {};
  const lacks = names && charge.columns.find((column) => !names.gives.has(column));
  return {
    ...of,
    terminals: part.on,
    ...(table ? { table: table.id.device } : {}),
    ...(charge.fallbacks.length ? { fallbacks: charge.fallbacks } : {}),
    ...(lacks ? { lacks } : {}),
  };
}

/** The lesser forms that some expressions read, each once: those of the values that the engine calculates
 *  by itself and that `names` has. */
export function fallbacksBehind(
  calculated: readonly CalculatedValue[] | undefined,
  names: readonly string[],
): FallbackNote[] {
  const read = (calculated ?? []).filter((c) => names.includes(c.name));
  const notes = read.flatMap((c) => c.parts.flatMap((p) => p.fallbacks ?? []));
  return [...new Map(notes.map((n) => [n.quantity, n])).values()];
}
