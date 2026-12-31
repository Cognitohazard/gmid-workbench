// The inputs of a circuit whose voltages the tool finds, as the result of a sheet names them: each one with its limit, and
// what the result says of one that misses it. Pure; zero DOM.

import type { Pass } from './calculate';
import { sumOf } from './calculated';
import type { CircuitLevel } from './circuit';
import { paramKind } from './items';
import { lawBehind, namesAt } from './laws';
import { inputsAt, type InputAt } from './readings';
import type { Cause, ItemRef } from './states';
import { foundAs } from './supplies';
import type { InputVoltage, LimitEnd, Limits } from './types';
import { nodeId } from './voltages';

/** A choice that misses its range, or a value that the circuit cannot take, as the item that it is and with the
 *  reason. */
export interface MissedValue {
  readonly ref: ItemRef;
  readonly cause: Cause;
  /** Why it is not known whether the value misses (Status.openBy). */
  readonly openBy?: Cause;
}

/** The voltage of an input that was found outside its limit. */
export interface PastInput {
  readonly wire: string;
  readonly volts: number;
  readonly limit: Limits;
}

/** What the search inside the limit of an input shows, where its voltage was found outside. */
export interface InLimit {
  /** Why the input can still have a voltage inside. Absent where it cannot. */
  readonly open?: Cause;
  /** The range that was searched. It goes on as far as the tables where nothing states an end of the limit. */
  readonly searched?: readonly [number, number];
}

/** The inputs that a sheet names, each with the end of its limit as the sheet names the supply there. */
export function inputsOf(pass: Pass, { path }: CircuitLevel): InputVoltage[] {
  return named(pass, path).map(({ input, limit: { min, max }, ...at }): InputVoltage => {
    const { node } = namesAt(pass.of.circuit.tree.levels.get(path)!);
    const endOf = ({ volts, supply }: LimitEnd): LimitEnd =>
      supply === undefined ? { volts } : { volts, supply: node(supply) };
    const limit = { ...(min && { min: endOf(min) }), ...(max && { max: endOf(max) }) };
    const equation = at.volts === undefined ? undefined : sumOf(pass, nodeId(input.wire))?.equation;
    return {
      ...{ name: foundAs(input).name, node: node(input.wire), ...at, limit },
      ...(equation === undefined ? {} : { equation }),
    };
  });
}

/** The inputs of a sheet whose voltage is found outside its limit, also at another condition. `openInLimit` says why
 *  one can still have a voltage inside. */
export function inputsMissed(
  pass: Pass,
  level: CircuitLevel,
  openInLimit?: (id: string, at: PastInput) => InLimit,
): MissedValue[] {
  const { path, place } = level;
  const wires = named(pass, path).map(({ input }) => input.wire);
  return inputsOf(pass, level).flatMap(
    ({ name, volts, limit: { min, max }, equation, missed: end }, i): MissedValue[] => {
      if (volts === undefined || !end) return [];
      const p = place.params.find((one) => one.name === name);
      const { volts: at, ...by } = { min, max }[end]!;
      const law = lawBehind(pass.of.circuit, path, name);
      const limit = { ...(min && { min: min.volts }), ...(max && { max: max.volts }) };
      // A typed minimum above the supply leaves no voltage inside.
      const isEmpty = min && max && min.volts > max.volts;
      const { open, searched } =
        (!isEmpty && openInLimit?.(path + name, { wire: wires[i], volts, limit })) || {};
      const beyond = searched && !(min && max) ? { searched } : {};
      const parts = sumOf(pass, nodeId(wires[i]))?.parts;
      const data = {
        value: volts,
        unit: 'V',
        end,
        limit: at,
        ...by,
        within: limit,
        law,
        equation,
        parts,
        ...beyond,
      };
      const openBy =
        open?.kind === 'several-points'
          ? { ...open, data: { ...open.data, pastLimit: { volts, limit, law } } }
          : open;
      return [
        {
          ref: { kind: p ? paramKind(p) : 'value', path: [], name },
          cause: { kind: 'outside-range', data },
          ...(openBy && { openBy }),
        },
      ];
    },
  );
}

const named = (pass: Pass, path: string): readonly InputAt[] =>
  inputsAt(pass).filter(({ input }) => foundAs(input).sheet === path);
