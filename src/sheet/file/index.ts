// The sheet file, for the screen and for a script: reading and writing it, the changes that a designer
// makes to it, the count of its statements, and what its connections tell. It is one name of the public
// API, `sheetFile`, because its functions have short names such as `add` and `remove`.

export { biasSources } from './bias';
export {
  add,
  hold,
  regionOf,
  remove,
  rename,
  replaceMissing,
  requireInstead,
  setBothWays,
  setKey,
  setTable,
  setNumbers,
  setSign,
  swapEnds,
  takeExample,
  takeWidths,
  tieInputs,
  typeEquation,
  typeRequirement,
  typeFactor,
  typeValue,
  typeWord,
  untie,
  untieInputs,
  type Change,
} from './change';
export { choicesOf, type Choice } from './choices';
export { circuitOf } from './circuit';
export {
  countStatements,
  voltagePlaces,
  type StatementCount,
  type StatementPlace,
  type TooMany,
} from '../count';
export { differencesOf, versionOf, type Difference } from './compare';
export { fingersFrom } from '../fingers';
export {
  FINGER,
  VOLTAGES_AGAINST,
  againstDrawing,
  conductsOneWay,
  type LineEntry,
  type LinedSheet,
} from '../lines';
export { fieldPath } from './address';
export { at, entryOf, listOf, nodesOf, readsOf, withEntry } from './entries';
export { fieldAt, fieldsOf, isFinger, ownName, unitsIn, unitsOfNumber } from './fields';
export {
  FILE_VERSION,
  QUANTITIES,
  type FileBlock,
  type DesignRequirement,
  type DesignValue,
  type FileCheck,
  type FileDesign,
  type FileElement,
  type FileEquation,
  type FileFound,
  type FileParam,
  type FilePlaced,
  type FileProject,
  type FileSheet,
  type FileSized,
  type FileTransistor,
  type FileUnsupported,
} from './form';
export {
  otherFingers,
  otherFingersText,
  sheetFromNetlist,
  type FromNetlist,
  type FromNetlistOptions,
  type OtherFingers,
} from './fromnetlist';
export { blocksOf, movedValues, type MovedValue } from './moved';
export { heldAt, requirementAt, withHeld, withRequirement } from './held';
export { feedbackOf, setFeedback, typeInPlace, type FeedbackField } from './inplace';
export { nodeOfVoltage, withJoinedNames } from './names';
export { calculatedAs, numberAt, numberIn } from './number';
export { withDots } from '../types';
export { rangeFaults, type RangeFault } from './ranges';
export {
  outsideWords,
  tiedInputs,
  untiedInputs,
  type OutsideWord,
  type OutsideWords,
} from './outside';
export { inputNodes, likelySupplies, supplyRange, typedPastSupplies } from './supply';
export type { ConversionReport, Removed, ToSet } from './convert';
export type { Library, VersionMark } from './library';
export { openSheet, type Examples, type OpenedSheet } from './open';
export { sweepEnds } from './sweeps';
export {
  emptyPair,
  filled,
  isEmpty,
  placeInSheet,
  projectOf,
  statedAt,
  type Pair,
  type Stated,
} from './pair';
export {
  pathOf,
  readProject,
  readSheet,
  type FileFinding,
  type FileRead,
  type ProjectRead,
} from './read';
export { split } from './split';
export type { EntryPath } from './text';
export {
  lengthTie,
  tiedGroups,
  unsizedTransistors,
  widthTie,
  type TiedGroup,
  type TiedKind,
  type WidthTie,
} from './ties';
export {
  lineReader,
  type ColumnsOf,
  type LineKind,
  type LineReader,
  type MissingName,
  type ReadableName,
} from './reads';
export { readEquation, readRequirement, readTyped, type Refused } from './typed';
export { isWholeCount, wholeFingers, type FingersOf, type Stays, type WholeFingers } from './whole';
export { writeDesign, writeProject, writeSheet } from './write';
