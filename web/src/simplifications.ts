// Where a design says that drain effects are ignored: in the whole sheet, in a block or in a transistor. Each
// place holds one such statement, and the nearest one counts for a transistor. An edit gives the change of the
// sheet and its design.

import { SIMPLIFICATION_NAMES, firstSimplification, sheetFile } from '@gmid/mostab-core';

const { at, filled, listOf, setKey } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;
type LinedSheet = sheetFile.LinedSheet;
type Path = sheetFile.EntryPath;

const KEY = 'simplifications';
const [DRAIN_EFFECTS_IGNORED] = SIMPLIFICATION_NAMES;

/** What a statement covers. */
export interface CoveredPlace {
  /** The entry in the file. It is empty for the whole sheet. */
  readonly path: Path;
  readonly kind: 'sheet' | 'block' | 'transistor';
  readonly name: string;
}

/** Where the statement of a place stands in the file, and where the V_DS stands that it types. */
export const statementOf = ({ path }: CoveredPlace): Path => [...path, KEY];
export const heldPathOf = (place: CoveredPlace): Path => [...statementOf(place), 0, 'vds'];

/** Every place that can have a statement. A second placement has that of the first one. */
export function placesToCover(file: FileSheet): CoveredPlace[] {
  const placesIn = (list: 'blocks' | 'transistors', kind: CoveredPlace['kind']): CoveredPlace[] =>
    listOf(file, list).flatMap((entry, i) =>
      entry.placed === undefined ? [{ path: [list, i], kind, name: String(entry.name) }] : [],
    );
  return [
    { path: [], kind: 'sheet', name: 'the whole sheet' },
    ...placesIn('blocks', 'block'),
    ...placesIn('transistors', 'transistor'),
  ];
}

const isStated = (file: FileSheet, place: CoveredPlace): boolean =>
  firstSimplification(at(file, statementOf(place))) !== undefined;

export const statedPlaces = (file: FileSheet): CoveredPlace[] =>
  placesToCover(file).filter((place) => isStated(file, place));

/** The places without a statement that one would change. A diode-connected transistor has the same V_DS in
 *  both circuits. */
export const freePlaces = (file: FileSheet): CoveredPlace[] =>
  placesToCover(file).filter((place) => {
    const { d, g } = (at(file, place.path) ?? {}) as { d?: unknown; g?: unknown };
    return !isStated(file, place) && !(place.kind === 'transistor' && d === g);
  });

/** Ignores drain effects in a place, with V_DS at a typed size or else at V_GS. */
export const ignoredIn = (pair: Pair, place: CoveredPlace, vds?: number): sheetFile.Change =>
  setKey(pair, statementOf(place), [
    vds === undefined ? DRAIN_EFFECTS_IGNORED : { name: DRAIN_EFFECTS_IGNORED, vds },
  ]);

/** Moves the statement of a place to another one. */
export function movedTo(pair: Pair, from: CoveredPlace, to: CoveredPlace): sheetFile.Change {
  const without = withoutStatement(pair, from);
  const stated = at(filled(pair), statementOf(from));
  return 'refused' in without ? without : setKey(without.pair, statementOf(to), stated);
}

export const withoutStatement = (pair: Pair, place: CoveredPlace): sheetFile.Change =>
  setKey(pair, statementOf(place), undefined);

/** The V_DS that a typed value starts at [V]: the size that the first transistor of the place has in the
 *  design, to three digits. A diode-connected transistor is left out. Undefined while there is none. */
export function drainOfDesign(
  lines: LinedSheet,
  { kind, name }: CoveredPlace,
  numberOf: (name: string) => number | undefined,
): number | undefined {
  const inSheet = (sheet: LinedSheet | undefined, within: string): string[] => [
    ...(sheet?.transistors ?? []).flatMap((t) => (t.diode ? [] : [`${within}${t.name}`])),
    ...(sheet?.blocks ?? []).flatMap((b) => inSheet(b.doc, `${within}${b.name}.`)),
  ];
  const covered =
    kind === 'transistor'
      ? [name]
      : kind === 'sheet'
        ? inSheet(lines, '')
        : inSheet(lines.blocks.find((b) => b.name === name)?.doc, `${name}.`);
  for (const transistor of covered) {
    const vds = numberOf(`${transistor}.vds`);
    if (vds !== undefined) return Number(Math.abs(vds).toPrecision(3));
  }
  return undefined;
}
