// The equations and requirements of a sized design that read a typed value where the circuit has another
// one. `id: I_bias` on a transistor sizes it for the current I_bias. At another condition the transistor
// has its size, and the circuit gives it another current. `SR = I_bias/CL` is then not the slew rate of
// the circuit, and `SR = n.id/CL` is.
//
// Pure; zero DOM.

import { scalarScope } from '../expr';
import type { QAWarning } from '../types';
import { isLine, type LinedSheet, type TypedRead } from './lines';
import { apartText, quantityText } from './quantity';
import type { Relations, StatementPlace } from './relations';
import { NO_WARN, evalFinite } from './scalar';
import { partsOf } from './structure';
import {
  PATH_SEP,
  PROVIDE_SEP,
  joinProvide,
  prefixBlockPath,
  type SheetBlockReport,
} from './types';

/** Each statement that gives a quantity of the circuit a typed value by its name alone, with what reads
 *  that value. An equation that a statement or a component follows from is part of the sizing, so it is
 *  not one of them. Neither is what compares the value with the quantity, or a requirement on the value
 *  itself, such as `gm_id_in <= 25`. */
export function typedReads(all: Relations): TypedRead[] {
  const { tree } = all;
  const sizing = all.behind([
    ...all.statements.flatMap((r) => r.reads),
    ...all.laws.flatMap((r) => (r.said ? r.reads : [])),
  ]);
  const isResult = (id: string): boolean => partsOf(id).kind === 'equation' && !sizing.has(id);
  const readers = [...tree.levels.values()].flatMap(({ at, path, equations }) => {
    const of = (name: string, exprs: readonly string[], isRequirement = false) => {
      const said = exprs.map((expr) => ({ expr, ...tree.reads(expr, path) }));
      const isOf = isRequirement ? said.map((side) => all.namedBy(side)) : [];
      const reads = all.behind(
        said.flatMap(({ ids }) => ids),
        isResult,
      );
      return { sheet: path, name, reads, isOf };
    };
    return [
      ...equations.flatMap((e) => (isResult(`e:${path}${e.name}`) ? [of(e.name, [e.expr])] : [])),
      ...(isLine(at) ? [] : at.checks.map((c) => of(c.label ?? c.id, [c.lhs, c.rhs], true))),
    ];
  });
  return all.statements.flatMap(({ at, said = [], reads }) => {
    const typed = said.length ? all.namedBy(said[said.length - 1]) : undefined;
    const left = at && leftOf(at);
    if (!left || typed === undefined || partsOf(typed).kind !== 'param') return [];
    const quantity = reads.filter((id) => !['param', 'equation'].includes(partsOf(id).kind));
    const by = readers
      .filter(
        ({ reads, isOf }) =>
          reads.has(typed) && !isOf.includes(typed) && !quantity.some((id) => reads.has(id)),
      )
      .map(({ sheet, name }) => ({ sheet, name }));
    const { path, name } = partsOf(typed);
    const unit = tree.levels.get(path)?.params.find((p) => p.name === name)?.unit;
    return by.length ? [{ sheet: at.sheet, left, typed: { sheet: path, name }, unit, by }] : [];
  });
}

/** The quantity that a statement of a transistor or a requirement gives a value to. */
const leftOf = ({ list, name, key }: StatementPlace): string | undefined =>
  list === 'required'
    ? name
    : list === 'transistors' && key !== undefined && key !== 'W' && key !== 'L'
      ? joinProvide(name, key)
      : undefined;

/** A sheet of a result, with its numbers by the names that the sheet reads. */
interface SheetNumbers {
  readonly values?: Readonly<Record<string, number>>;
  readonly blocks?: readonly SheetBlockReport[];
}

/**
 * What a sized design says of each equation and requirement that reads a typed value which the circuit
 * does not have at this point. A difference up to `tolRel` counts as none, because the currents of a node
 * balance to that.
 */
export function typedReadWarnings(
  { sized }: LinedSheet,
  res: SheetNumbers,
  tolRel: number,
): QAWarning[] {
  const numbersOf = (sheet: string): Readonly<Record<string, number>> =>
    sheet
      .split(PATH_SEP)
      .slice(0, -1)
      .reduce<SheetNumbers | undefined>((at, name) => at?.blocks?.find((b) => b.name === name), res)
      ?.values ?? {};
  const said = new Set<string>();
  return (sized?.typedReads ?? []).flatMap(({ sheet, left, typed, unit, by }) => {
    const values = numbersOf(sheet);
    const has = evalFinite(left, values, scalarScope(values), NO_WARN, left);
    const wants = numbersOf(typed.sheet)[typed.name];
    if (has === undefined || !Number.isFinite(wants)) return [];
    if (Math.abs(has - wants) <= tolRel * Math.max(Math.abs(has), Math.abs(wants))) return [];
    return by.flatMap(({ sheet: from, name }): QAWarning[] => {
      const key = [from, name, typed.sheet, typed.name].join('\n');
      if (said.has(key)) return [];
      said.add(key);
      const seen = (at: string, what: string): string => (at === from ? what : `${at}${what}`);
      const quantity = seen(sheet, left.replaceAll(PROVIDE_SEP, PATH_SEP));
      const message =
        `${name} reads ${seen(typed.sheet, typed.name)}, which is ${quantityText(wants, unit)}, but ` +
        `${quantity} is ${apartText(has, wants, unit)} at this point. Write ${quantity} in ${name} to ` +
        `use the value of the circuit.`;
      return [
        prefixBlockPath(from.split(PATH_SEP).slice(0, -1), {
          rule: 'sheet-typed-read',
          severity: 'warning',
          message,
          location: name,
        }),
      ];
    });
  });
}
