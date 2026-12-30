// The searches over the values of the choices of a sheet. The engine never sees them: each trial is one
// complete design with the choice typed. Pure; zero DOM.

export * from './result';
export { type EndSource, type FindRange, type SearchedRange } from './places';
export * from './inputs';
export * from './lengths';
export {
  feasibleRange,
  nextLengths,
  searchedRanges,
  type FeasibleRange,
  type NearValue,
  type NearValues,
  type RangeEnd,
} from './range';
export { worksOver, type WorksOver } from './worksover';
export {
  choiceMap,
  inRowOrder,
  roomAt,
  type ChoiceMap,
  type MapAxis,
  type MapDesign,
  type MapEnd,
  type MapOptions,
  type MapPair,
  type MapPiece,
  type MapResult,
  type MapRow,
} from './map';
export { GONE } from './fade';
export { joined, readsOn, type Join, type Reads, type Span } from './room';
