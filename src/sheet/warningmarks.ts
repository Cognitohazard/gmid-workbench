// The warnings of a calculated sheet, each at the parts of the sheet that it is about, and with values where it has
// them. Pure; zero DOM.

import type { QAWarning } from '../types';
import { describe, finding, sym, typedOutsideText, type FindingText, type Line } from './describe';
import { itemOfWarning, itemToldBy } from './items';
import type { LinedSheet } from './lines';
import { transistorRef, type Item, type ItemRef } from './states';
import { narrowText } from './widths';

/** One warning at its place. */
export interface WarningMark {
  readonly warning: QAWarning;
  /** What it is about. Empty where it is about the whole sheet or a table. */
  readonly items: readonly ItemRef[];
  readonly text: FindingText;
  /** The item without a value, where the warning gives the reason. */
  readonly failed?: Item & { readonly status: 'failed' };
}

/** The warnings of a run, in its order. A note is none, and two about one item without a value are one. */
export function warningMarks(
  sheet: LinedSheet,
  warnings: readonly QAWarning[],
  items: readonly Item[] = [],
): WarningMark[] {
  const marks = warnings
    .filter(({ severity }) => severity !== 'info')
    .map((warning): WarningMark => {
      const about = warning.transistors?.map(transistorRef) ?? itemOfWarning(sheet, warning);
      if (warning.about?.kind === 'narrow')
        return { warning, items: about, text: narrowText(warning.location!, warning.about) };
      if (warning.about?.kind === 'outside-range')
        return { warning, items: about, text: typedOutsideText(about[0], warning.about) };
      const failed = itemToldBy(items, warning, about);
      if (!failed) return { warning, items: about, text: sentencesText(warning.message) };
      const text = describe(failed, [], { list: items });
      return { warning, items: about.length ? about : [failed], text, failed };
    });
  return marks.filter(
    ({ failed }, i) => !failed || marks.findIndex((m) => m.failed === failed) === i,
  );
}

/** A message as its first sentence, with the others behind it. */
function sentencesText(message: string): FindingText {
  const [first, ...others] = message.split(/(?<=\.)\s+(?=[A-Z])/);
  const line = withSymbols(first);
  const text = finding('', [line, ...others.map(withSymbols)]);
  const why = { name: line, words: '', sentence: withSymbols(others.join(' ')), rows: [] };
  return others.length ? { ...text, why } : text;
}

/** A message with the voltages of a transistor as symbols. */
const withSymbols = (text: string): Line =>
  text
    .split(/\b(V_(?:GS|DS|SB))\b/)
    .flatMap((part, i): Line => (i % 2 ? [sym(part)] : part ? [{ kind: 'text', text: part }] : []));
