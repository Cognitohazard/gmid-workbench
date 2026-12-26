// The one function that opens a sheet. A file, a stored copy, a sheet of the library and the data of a
// script all come in here. Each goes out as a sheet without numbers, which holds the sheet of every block,
// and the design that has the numbers. A sheet in an earlier format is converted.
//
// What comes back was read from these two parts, so a function for scripts finds each number at its address.
//
// Pure; zero DOM.

import { DESCRIPTIVE_KEYS, isObject, PATH_SEP } from '../types';
import { addressAt, numberOf } from './address';
import { convertSheet, type ConversionReport } from './convert';
import { at, entryOf, isSheetFile, listOf, stated, withEntry } from './entries';
import { fieldsOf } from './fields';
import type { FileCopy, FileDesign, FileParam, FileProject, FileSheet } from './form';
import { keptAgainst, withSheets, type Library } from './library';
import { withNames } from './names';
import { filled, type Pair } from './pair';
import { readProject, readSheet, refused, type FileRead } from './read';
import { split } from './split';
import { parseText } from './text';

/** A sheet as it was opened. Without a `pair`, the findings say why it can't be read. */
export interface OpenedSheet extends Omit<FileRead, 'file' | 'design'> {
  /** The sheet without numbers, with the sheet of each block, and the design that has the numbers. A sheet
   *  that comes without a design gets its first one, with each number that the sheet has. */
  readonly pair?: Pair;
  /** What the conversion of a sheet in an earlier format changed, and what it left to set. Absent for a
   *  sheet that was in this format. */
  readonly report?: ConversionReport;
}

/** The numbers of a library sheet by its name, or undefined where it has none. */
export type Examples = (name: string) => FileDesign | undefined;

/**
 * Opens a sheet, from the text of a file or from its data. The file can also have a design with its sheet, or
 * a design alone, whose sheet is then the one of that name in `library`. A block whose sheet is not there
 * gets its sheet from there too. `notInFile` names each block that has no sheet after that.
 *
 * A sheet in an earlier format can leave a number to the library sheet of a block. It gets the one of
 * `examples`.
 */
export function openSheet(
  source: unknown,
  library: Library = new Map(),
  examples: Examples = () => undefined,
): OpenedSheet {
  if (typeof source !== 'string') return openData(source, library, examples);
  const parsed = parseText(source);
  if ('problem' in parsed)
    return refused(`${parsed.problem} See line ${parsed.at.line} of the file.`);
  // The data has only the last of the two values, so nothing after this could name the mistake.
  const twice = parsed.twice.flatMap((path) => {
    const key = String(path.at(-1));
    return refused(`The key ${key} is written twice. Keep one of the two.`, path).findings;
  });
  return twice.length ? { ...NOTHING, findings: twice } : openData(parsed.value, library, examples);
}

const NOTHING: Omit<FileRead, 'findings'> = { notYet: [], notInFile: [] };

function openData(data: unknown, library: Library, examples: Examples): OpenedSheet {
  if (isSheetFile(data)) {
    if ('designs' in data) return openProject(data as object as FileProject, library);
    if ('values' in data || 'sheet' in data)
      return openDesign(data as object as FileDesign, library);
    return openPair(split(withSheets(data, library)));
  }
  const {
    file,
    refused: why,
    report,
  } = convertSheet(data, {
    library: earlierSheets(library, examples),
  });
  if (!file) return refused(why!);
  const lost = damaged(report!);
  if (lost.length) return { ...refused(lossText(lost)), report };
  const { sheet, design } = split(file);
  const pair = { sheet: withVersions(sheet, library), design };
  return { ...openPair(pair), report: withAddresses(report!, file, pair.sheet) };
}

/** A sheet and its design, with what reading the two gives. */
const openPair = ({ sheet, design }: Pair): OpenedSheet => withPair(readSheet(sheet, design));

/** What reading gives, with the sheet and the design as one pair. */
const withPair = ({ file, design, ...read }: FileRead): OpenedSheet => ({
  ...read,
  ...(file && design ? { pair: { sheet: file, design } } : {}),
});

/**
 * The parts of a sheet in an earlier format that can't be read and that its verdict can depend on, which
 * is everything but a description (DESCRIPTIVE_KEYS). Without a requirement or a typed value, the rest
 * could read compliant, so such a sheet isn't opened.
 */
const damaged = ({ toSet }: ConversionReport): readonly string[] =>
  toSet
    .filter(
      ({ what, why }) =>
        why === 'damaged' && !DESCRIPTIVE_KEYS.has(what.slice(what.lastIndexOf(PATH_SEP) + 1)),
    )
    .map(({ what }) => what);

const lossText = ([first, ...others]: readonly string[]): string =>
  `The tool can't read ${first}. A sheet has no such key, or its value is of the wrong kind. Correct or remove it.` +
  (others.length
    ? ` The tool can't read ${others.length} other ${others.length === 1 ? 'key' : 'keys'} either.`
    : '');

/** The design of a file that also has its sheet. */
function openProject(project: FileProject, library: Library): OpenedSheet {
  const whole = (copy: FileCopy): FileCopy =>
    isObject(copy) && isSheetFile(copy.sheet)
      ? { ...copy, sheet: withSheets(copy.sheet, library, [copy.name]) }
      : copy;
  const { sheets } = project;
  const { designs: read, findings } = readProject({
    ...project,
    ...(Array.isArray(sheets) ? { sheets: sheets.map(whole) } : {}),
  });
  if (findings.length) return { ...NOTHING, findings };
  if (read.length === 1) return withPair(read[0]);
  return refused(
    read.length
      ? `The file has ${read.length} designs. Keep one of them in the file.`
      : 'The file has no design. Load a sheet, or a design with its sheet.',
    ['designs'],
  );
}

/** A design whose sheet is in the library. */
function openDesign(design: FileDesign, library: Library): OpenedSheet {
  const sheet = library.get(design.sheet);
  return isSheetFile(sheet)
    ? openPair({ sheet: withSheets(sheet, library, [design.sheet]), design })
    : refused(
        `The file has a design and not its sheet, ${design.sheet}. Load a design with its sheet.`,
        ['sheet'],
      );
}

/** The report of a conversion with the address of each number whose name is not in the sheet any more. */
function withAddresses(
  report: ConversionReport,
  before: FileSheet,
  after: FileSheet,
): ConversionReport {
  const inCopy = (file: FileSheet, copy: string | undefined): FileSheet =>
    (copy?.split(', ') ?? []).reduce(
      (around, name) => listOf(around, 'sheets').find((c) => c.name === name)?.sheet ?? around,
      file,
    );
  const removed = report.removed.map((entry) => {
    if (typeof entry.is !== 'string') return entry;
    const [was, now] = [inCopy(before, entry.sheet), inCopy(after, entry.sheet)];
    const addressOf = (name: string): string => {
      const field =
        entryOf(was, 'value', name) &&
        !entryOf(now, 'value', name) &&
        fieldsOf(was).find(({ path }) => at(was, path) === name);
      return field ? addressAt(was, field.path) : name;
    };
    return { ...entry, is: withNames(entry.is, addressOf) };
  });
  return { ...report, removed };
}

/** The library as a sheet in an earlier format reads it. Each sheet has the sheets of its blocks, and its
 *  numbers have the names that a block gave them, such as `L_ref` for the length of `ref`. */
const earlierSheets = (library: Library, examples: Examples): Library =>
  new Map(
    [...library].map(([name, sheet]) => {
      if (!isSheetFile(sheet)) return [name, sheet];
      const whole = withSheets(sheet, library, [name]);
      const design = examples(name);
      return [name, design ? named(filled({ sheet: whole, design })) : whole];
    }),
  );

/** The sheet with a value of its own for each number in a field. The value has the name that belongs to the
 *  field, and `split` takes it out again. */
const named = (file: FileSheet): FileSheet =>
  fieldsOf(file).reduce((to, { path, field: { name, ...is } }) => {
    const value = numberOf(at(file, path));
    if (value === undefined || entryOf(to, 'value', name)) return to;
    const param = stated(Object.entries({ name, ...is, value })) as object as FileParam;
    return withEntry({ ...to, params: [...(to.params ?? []), param] }, path, name);
  }, file);

/** The sheet of each block that comes from the library, marked with the version of the library's sheet. The
 *  converter had that sheet with its numbers. */
const withVersions = (file: FileSheet, library: Library): FileSheet =>
  file.sheets
    ? {
        ...file,
        sheets: file.sheets.map((copy) => {
          const sheet = library.get(copy.name);
          return copy.libraryVersion !== undefined && isSheetFile(sheet)
            ? keptAgainst(copy, withSheets(sheet, library, [copy.name]))
            : copy;
        }),
      }
    : file;
