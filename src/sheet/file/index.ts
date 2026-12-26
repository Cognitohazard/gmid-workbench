// The sheet file, for the screen and for a script: reading and writing it, the changes that a designer
// makes to it, the count of its statements, and what its connections tell. It is one name of the public
// API, `sheetFile`, because its functions have short names such as `add` and `remove`.

export { biasSources } from './bias';
export {
  add,
  remove,
  rename,
  replaceMissing,
  setKey,
  takeWidths,
  tieInputs,
  typeEquation,
  typeRequirement,
  typeFactor,
  typeValue,
  untie,
  untieInputs,
  type Change,
} from './change';
export { circuitOf } from './circuit';
export {
  countStatements,
  voltagePlaces,
  type StatementCount,
  type StatementPlace,
  type TooMany,
} from '../count';
export { differencesOf, versionOf, type Difference } from './compare';
export type { LinedSheet } from '../lines';
export { at, entryOf, listOf, nodesOf, readsOf, withEntry } from './entries';
export { fieldAt, fieldsOf, ownName, unitsIn, unitsOfNumber } from './fields';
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
export { nodeOfVoltage, withJoinedNames } from './names';
export { withDots } from '../types';
export { rangeFaults, type RangeFault } from './ranges';
export {
  outsideWords,
  tiedInputs,
  untiedInputs,
  type OutsideWord,
  type OutsideWords,
} from './outside';
export {
  pathOf,
  readProject,
  readSheet,
  readText,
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
export { writeDesign, writeProject, writeSheet } from './write';
