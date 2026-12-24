// The netlist reader: a SPICE file in, its circuits and their parts, nodes and values out. Pure; zero
// DOM. `readSpice` reads the file and lists its circuits, and `spiceCircuit` opens one of them.
// `circuitFromNetlist` gives the plain list that a circuit is drawn from.
// `compareNetlist` compares such a circuit with a sheet, and `differenceTexts` puts what it found in
// sentences.

export { readSpice } from './read';
export { spiceCircuit } from './circuit';
export { circuitFromNetlist, type PlainNetlist, type PlainNetlistOptions } from './plain';
export {
  channelInName,
  processOfModel,
  spiceModelFacts,
  spiceProcessOf,
  type SpiceModelFacts,
} from '../sheet/spiceprocess';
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
export {
  compareNetlist,
  deviceOfName,
  differencesIn,
  isSameCircuit,
  sizesDiffer,
  uncheckedDevices,
  uncheckedPorts,
} from './compare';
export type {
  CompareOptions,
  ComparedComponent,
  ComparedNode,
  ComparedTransistor,
  Comparison,
  DeviceTypePair,
  NodeDifference,
  NotCompared,
  PortPair,
  Size,
  FingerDifference,
  SizeDifference,
} from './compare';
export {
  comparisonOutcome,
  componentName,
  componentText,
  deviceTypeText,
  differenceTexts,
  extraSummary,
  foundTexts,
  namesText,
  notComparedTexts,
  portsSummary,
  sizeText,
  transistorName,
  transistorsSummary,
  undecidedText,
} from './describe';
export type { DifferenceRow, DifferenceText } from './describe';
export { equationsAt } from './readers';
export { tableLines, tableModelFacts, type TableLines } from './tablelines';
export {
  cornerOfModels,
  loadedFile,
  modelsAtCorner,
  processLines,
  type LinesFault,
  type ProcessLines,
  type ProcessTable,
} from './processlines';
