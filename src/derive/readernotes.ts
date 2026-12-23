// Facts about a table that only some figures rest on: a gate capacitance without the overlap, and a
// flicker noise without its slope. A result says each one only where something reads such a figure,
// so a design that reads none carries no warning. Pure, DOM-free.

import { namesOf } from '../expr';
import type { DeviceTable } from '../types';
import { GATE_CAPACITANCES } from './capacitance';
import { derivedFrom, derivedForm, metaScalars, tableHolds } from './index';

/** Which figures a note is about. */
export type NotedFigures = 'gate-capacitance' | 'flicker-slope';

/** What a table owes to each reader of some figures. */
export interface ReaderNote {
  readonly about: NotedFigures;
  /** The sentence, without its period. */
  readonly note: string;
  /** What to do about it, as a sentence. */
  readonly fix: string;
}

/** Whether a name is one of the noted figures, or a derived quantity defined through one. */
const NOTED: Readonly<Record<NotedFigures, (name: string) => boolean>> = {
  'gate-capacitance': derivedFrom(GATE_CAPACITANCES),
  'flicker-slope': derivedFrom(['ef']),
};

export const readsNoted = (about: NotedFigures, name: string): boolean => NOTED[about](name);

/** Whether an expression reads one of the noted figures, itself or through a derived quantity. */
export const expressionReadsNoted = (about: NotedFigures, src: string): boolean =>
  namesOf(src).some(NOTED[about]);

/** The fix for a table that holds only the channel part of the gate capacitance. */
export const CAPACITANCE_FIX = 'Load a table that holds the total gate capacitance.';

/** Each note that `table` owes. `name` names the table in the sentences. */
export function readerNotes(table: DeviceTable, name = 'the table'): ReaderNote[] {
  const out: ReaderNote[] = [];
  if (table.meta.gateCapacitance === 'channel')
    out.push({
      about: 'gate-capacitance',
      note: `${name} has no overlap capacitance, so cgg, cgs and cgd read low and fT reads high`,
      fix: CAPACITANCE_FIX,
    });
  const slope = derivedForm('ef', tableHolds(table.grid, metaScalars(table.meta)))?.fallback;
  if (slope && !table.grid.quantities.has('ef'))
    out.push({
      about: 'flicker-slope',
      note:
        `${name} gives no slope of the flicker noise, so the noise corner and the noise over a ` +
        `band assume a slope of ${slope.expr}`,
      fix: 'Add a "# EF:" line with the slope to the table.',
    });
  return out;
}
