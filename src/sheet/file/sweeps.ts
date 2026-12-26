// The ends of a sweep that `metadata` of a design keeps for a number, by its address. No result reads them.
// A conversion writes the ends of a slider there. Pure; zero DOM.

import type { SweepEnds } from '../types';
import { at } from './entries';
import type { FileDesign } from './form';

/** The two ends for each address that has them. The reader doesn't check `metadata`, so an entry without
 *  two numbers in order is left out. */
export function sweepEnds(design: FileDesign): ReadonlyMap<string, SweepEnds> {
  const kept = at(design, ['metadata', 'sweeps']);
  const ends = new Map<string, SweepEnds>();
  if (typeof kept !== 'object' || kept === null) return ends;
  for (const name of Object.keys(kept)) {
    const [min, max] = ['min', 'max'].map((end) => at(kept, [name, end]));
    if (Number.isFinite(min) && Number.isFinite(max) && (min as number) < (max as number))
      ends.set(name, { min: min as number, max: max as number });
  }
  return ends;
}
