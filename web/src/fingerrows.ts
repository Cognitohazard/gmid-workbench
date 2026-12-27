// The finger widths in the Design tab: the field of the sheet, those of the transistors that have one of their own,
// what each field offers, and the messages at the widths that no table has.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  andLines,
  fingerProblemText,
  fingerText,
  isSameFinger,
  lacksFinger,
  lineText,
  nm,
  sheetFile,
  t,
  type FingerAsked,
} from '@gmid/mostab-core';
import { fieldText } from './eng';
import { idOf, type Fields, type FieldView } from './filefields';
import type { FieldOffers } from './filerows';
import { escapeHtml } from './labels';

const { FINGER, entryOf } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;

/** The finger width of a transistor in its row. */
export interface FingerView {
  /** The one that it follows, as a field writes it. Absent where the place that gives it is empty. */
  readonly follows?: string;
  /** The field of one of its own. Absent until the designer opens it. */
  readonly field?: FieldView;
}

/** Whether the path of a field leads to a finger width. */
export const isFinger = (path: Path): boolean =>
  path.at(-1) === FINGER && ['transistors', FINGER].includes(String(path[0]));

/** Whether there is something to do about the finger widths: a choice between several, or one that no table has.
 *  With tables of one finger width there is nothing to choose. */
export const hasFingers = (asked: readonly FingerAsked[]): boolean =>
  asked.some((a) => a.loaded.length > 1 || lacksFinger(a));

/** Whether a transistor has tables of several finger widths and nothing states which one. */
export const isFingerOpen = ({ finger, loaded }: FingerAsked): boolean =>
  finger === undefined && loaded.length > 1;

/** The finger width of the transistor `name` that it takes from somewhere else, as a field writes it. */
export function followed(asked: readonly FingerAsked[], name: string): string | undefined {
  const { finger } = asked.find(({ transistor }) => transistor === name) ?? {};
  return finger !== undefined && Number.isFinite(finger) ? fieldText(finger, 'm') : undefined;
}

/** The loaded finger widths as the list under an empty field, with the channel types that have a table of each.
 *  The field of the transistor `own` has only the widths of its device. */
export function fingerOffers(
  asked: readonly FingerAsked[],
  own?: unknown,
): FieldOffers | undefined {
  const of = own === undefined ? asked : asked.filter(({ transistor }) => transistor === own);
  const widths: number[] = [];
  for (const width of of.flatMap(({ loaded }) => loaded))
    if (!widths.some((w) => isSameFinger(w, width))) widths.push(width);
  const isLoaded = (width: number) => (a: FingerAsked) =>
    a.loaded.some((w) => isSameFinger(w, width));
  /** The types whose transistors all have a table of this width, or else the devices that have one. */
  const onTables = (width: number): string =>
    (['n', 'p', undefined] as const)
      .flatMap((type) => {
        const all = of.filter((a) => a.type === type);
        const having = all.filter(isLoaded(width));
        return type && having.length && having.length === all.length
          ? [type === 'n' ? 'NMOS' : 'PMOS']
          : [...new Set(having.map(({ device }) => device))];
      })
      .join(', ');
  if (!widths.length) return undefined;
  return {
    offers: widths
      .sort((a, b) => a - b)
      .map((width) => ({
        nameHtml: escapeHtml(fingerText(width)),
        ...(own === undefined ? { meaningHtml: escapeHtml(onTables(width)) } : {}),
        typed: String(width),
      })),
  };
}

/** A finger width that no table of a device has. */
export interface FingerFault {
  /** The transistors that have it, by their paths. */
  readonly transistors: readonly string[];
  /** The field that states it. Absent for one inside a block, which has no field here. */
  readonly field?: FieldView;
  /** The id of the row of the block, for transistors inside one. Their message stands there. */
  readonly block?: string;
  readonly text: string;
}

/** The finger widths that no table has, with one text for the transistors that have one from the same place. */
export function fingerFaults(
  asked: readonly FingerAsked[],
  file: FileSheet,
  fields: Fields,
): FingerFault[] {
  const rowOf = (path: string): Path | undefined => entryOf(file, 'part', path.split('.')[0]);
  const found = new Map<string, { of: FingerAsked; names: string[]; block?: Path }>();
  for (const of of asked) {
    // The count names a choice without a value.
    if (!Number.isFinite(of.finger) || !lacksFinger(of)) continue;
    const row = rowOf(of.transistor);
    const block = row?.[0] === 'blocks' ? row : undefined;
    const id = [block && idOf(block), of.by, of.device, of.finger].join('|');
    const known = found.get(id) ?? { of, names: [], block };
    found.set(id, known);
    known.names.push(of.transistor);
  }
  // The blocks stand below the transistors.
  const inOrder = [...found.values()].sort((a, b) => Number(!!a.block) - Number(!!b.block));
  return inOrder.map(({ of, names, block }) => {
    const { device, finger, by = '', loaded } = of;
    const [what, fix] = fingerProblemText(nm(device), {
      candidates: loaded.map(fingerText),
      finger,
      has: t`${andLines(names.map((name) => [nm(name)]))} ${names.length > 1 ? 'have' : 'has'}`,
    });
    const holder = by && rowOf(by);
    return {
      transistors: names,
      field: fields.at(holder ? [...holder, FINGER] : by ? undefined : [FINGER]),
      ...(block ? { block: idOf(block) } : {}),
      text: `${lineText(what)}. ${lineText(fix)}`,
    };
  });
}
