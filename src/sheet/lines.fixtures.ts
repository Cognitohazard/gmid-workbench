// What the tests of the engine read of a circuit with its transistors as lines (lines.ts).

import type { Circuit } from './circuit';
import { circuitOfVoltages } from './driven';
import { atMostOnePoint, type OnePoint } from './onepoint';

/** Whether a sheet with fixed sizes has at most one operating point, from the circuit of its searched voltages. */
export const onePointOf = (circuit: Circuit): OnePoint =>
  atMostOnePoint(circuitOfVoltages(circuit, circuit.graph.searched.flat(), false));
