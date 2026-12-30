// What a sheet says of the voltages between which its inputs have to be, for the rows of these voltages. A row
// also stands there while nothing is calculated, so this reads the sheet and takes each voltage from its caller.
//
// Pure; zero DOM.

import { nodeVoltageName } from '../../expr';
import { VOLTAGE_ROUNDING } from '../checks';
import { flatCircuit, supplyTest } from '../flat';
import type { LinedSheet } from '../lines';
import { endMissed } from '../ranges';
import { treeOf } from '../structure';
import { foundInputs, supplyLimit, typedNodes, type VoltageLimit } from '../supplies';
import { GROUND, PATH_SEP } from '../types';

/** The voltage under a name such as `V(vdd)`, or `ldo.V(vreg)` for a node inside a block. */
type VoltageOf = (name: string) => number | undefined;

const flatOf = (lines: LinedSheet) => flatCircuit(treeOf(lines).levels.values());

const nameOf = (wire: string): string => {
  const path = wire.split(PATH_SEP);
  const node = path.pop()!;
  return [...path, nodeVoltageName(node)].join(PATH_SEP);
};

/** The nodes of the sheet itself whose voltages the tool finds and the supplies limit. */
export const inputNodes = (lines: LinedSheet): readonly string[] =>
  foundInputs(lines).flatMap(({ sheet, name }) => (sheet === '' ? [name] : []));

/** Between which voltages these inputs have to be, each end with the node that gives it. Undefined where the sheet
 *  names no supply. Without an end where the voltage of a supply is not known, because it can be either end. */
export function supplyRange(lines: LinedSheet, voltageOf: VoltageOf): VoltageLimit | undefined {
  const flat = flatOf(lines);
  return flat.supplies?.size ? supplyLimit(flat, (wire) => voltageOf(nameOf(wire))) : undefined;
}

/** The nodes whose typed voltages lie past every supply, each with the end that it is past. The designer states such a
 *  voltage, so it changes no verdict. */
export function typedPastSupplies(
  lines: LinedSheet,
  voltageOf: VoltageOf,
): ReadonlyMap<string, 'min' | 'max'> {
  const { min, max } = supplyRange(lines, voltageOf) ?? {};
  if (!min || !max) return new Map();
  const range = { min: min.volts, max: max.volts };
  return new Map(
    typedNodes(lines).flatMap((wire): [string, 'min' | 'max'][] => {
      const volts = wire === GROUND ? undefined : voltageOf(nameOf(wire));
      const end = volts === undefined ? undefined : endMissed(range, volts, VOLTAGE_ROUNDING);
      return end ? [[wire, end]] : [];
    }),
  );
}

/** The nodes with a typed voltage that look like supplies, for a sheet that names none. */
export function likelySupplies(lines: LinedSheet): readonly string[] {
  const flat = flatOf(lines);
  if (flat.supplies) return [];
  const isSupply = supplyTest(flat);
  return typedNodes(lines).filter((wire) => wire !== GROUND && isSupply(wire));
}
