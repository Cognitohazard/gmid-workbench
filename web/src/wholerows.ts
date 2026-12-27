// The fingers of each transistor beside the whole number that it gets, as rows for the table of two designs.
//
// It is data, so a test reads it without a browser.

import { andList, fingerText, sheetFile } from '@gmid/mostab-core';
import { numberRow, type ResultRow } from './designresults';
import { escapeHtml, qLabel } from './labels';

type FingersOf = sheetFile.FingersOf;

/** The transistors that share their fingers, such as the two of a mirror. */
export interface FingerGroup {
  /** Those with one number of fingers have one row. */
  readonly rows: readonly ResultRow[];
  /** Each ratio of two widths that no whole numbers of fingers give, and the one that is left. */
  readonly ratios: readonly string[];
}

/** The transistors on tables of one finger width. */
export interface FingerSection {
  readonly title: string;
  readonly groups: readonly FingerGroup[];
}

const numberText = (n: number): string => String(Number(n.toPrecision(4)));

/** Why a transistor keeps a number of fingers that is not whole. */
function reasonHtml(stays: sheetFile.Stays): string {
  switch (stays.by) {
    case 'circuit':
      return `${qLabel('W')} follows from the circuit`;
    case 'block':
      return `set in ${escapeHtml(stays.block)}`;
    case 'value':
      return escapeHtml(`shares ${stays.value} with ${andList(stays.others)}`);
    case 'expression': {
      const what = stays.quantity === 'nf' ? 'the number of fingers' : qLabel(stays.quantity);
      return `${what} is ${escapeHtml(stays.expr)}`;
    }
  }
}

/** One item for each different key, with the names of the transistors that have it. */
function byKey<T>(all: readonly FingersOf[], keyOf: (of: FingersOf) => T): [T, string[]][] {
  const found = new Map<string, [T, string[]]>();
  for (const of of all) {
    const key = keyOf(of);
    const id = JSON.stringify(key);
    const [, names] = found.get(id) ?? found.set(id, [key, []]).get(id)!;
    names.push(of.name);
  }
  return [...found.values()];
}

function rowsOf(group: readonly FingersOf[]): ResultRow[] {
  return byKey(group, ({ count, whole, stays }) => ({
    count: Number(count.toPrecision(6)),
    whole,
    ...(stays && !sheetFile.isWholeCount(count) ? { stays } : {}),
  })).map(([{ count, whole, stays }, names]) => {
    const row = numberRow(names.map(escapeHtml).join(', '), [count, whole], numberText);
    if (!stays) return row;
    const { nameHtml, one } = row;
    return { nameHtml, one, other: { reasonHtml: reasonHtml(stays) } };
  });
}

/** How near the ratio of two whole numbers is to the one of the widths, as a fraction, to count as that one. */
const SAME_RATIO = 1e-4;

function ratiosOf([first, ...others]: readonly FingersOf[]): string[] {
  const missed = others.filter(
    ({ count, whole, stays }) =>
      !stays && Math.abs((whole * first.count) / (first.whole * count) - 1) > SAME_RATIO,
  );
  const lines = byKey(missed, ({ count, whole }) => {
    const [asked, left] = [count / first.count, whole / first.whole].map(numberText);
    return `ratio ${asked} asked, ${whole} to ${first.whole} fingers give ${left}`;
  });
  return lines.map(([text, names]) => (others.length > 1 ? `${andList(names)}: ${text}` : text));
}

/** The fingers of a design in sections, one for each finger width of its tables. */
export function fingerSections({ groups }: sheetFile.WholeFingers): FingerSection[] {
  const widths = byKey(groups.flat(), ({ width }) => fingerText(width));
  return widths.map(([width]) => ({
    title: `fingers of ${width}`,
    groups: groups
      .map((group) => group.filter((of) => fingerText(of.width) === width))
      .filter((group) => group.length)
      .map((group) => ({ rows: rowsOf(group), ratios: ratiosOf(group) })),
  }));
}
