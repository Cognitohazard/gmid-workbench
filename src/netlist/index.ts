// The netlist reader: a SPICE file in, its circuits and their parts, nodes and values out. Pure; zero
// DOM. `readSpice` reads the file and lists its circuits, and `spiceCircuit` opens one of them.

export { readSpice } from './read';
export { spiceCircuit } from './circuit';
export { spiceModelFacts, type SpiceModelFacts } from '../sheet/spiceprocess';
export type {
  CircuitElement,
  CircuitNode,
  CircuitOther,
  CircuitQuestion,
  CircuitRemark,
  CircuitTransistor,
  CircuitValue,
  SpiceCircuit,
  SpiceCircuitSummary,
  SpiceFile,
} from './types';
