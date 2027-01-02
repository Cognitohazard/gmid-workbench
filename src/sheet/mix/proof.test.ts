// A proof that no design exists, against designs that exist. The proof reads a table that is off or too small, and the
// design comes from a better one.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../../demo';
import type { DeviceTable } from '../../types';
import type { Ranges } from '../divide';
import { loadLibrary } from '../library.fixtures';
import { proofWith, sweptAt, table, type OpenDesign } from './mix.fixtures';
import { MixSearch } from './search';

/** A table in place of that of the n-channel device, and the one in place of the p-channel device. */
const replaced = (other: DeviceTable) => (of: DeviceTable) =>
  of === table ? other : signedMirrorDemo(other);

/** Ranges around a design, in which the search comes near it soon. */
const around = ({ at, ranges: { low, high } }: OpenDesign, by: number): Ranges => ({
  low: low.map((x, i) => Math.max(Math.min(x, at[i]), at[i] - by)),
  high: high.map((x, i) => Math.min(Math.max(x, at[i]), at[i] + by)),
});

const ENDS_LOW = 'that ends at a lower V_DS';

describe('the proof that no design exists', () => {
  /** In these, the typed values alone put a transistor past a table that ends at a V_DS of 0.5 V. */
  const isPast = new Set(['nmos-mirror-output', 'stage2-current-source-load']);
  const tables = [
    ['whose steps are twice as wide', () => sweptAt([0, 0.025, 0.1, 0.2, 0.4, 0.8, 1.2, 1.6, 1.8])],
    [
      'that ends at a V_GS above the one of a transistor',
      () => sweptAt(undefined, { vgs: { min: 0.5, max: 1.8, step: 0.02 } }),
    ],
    [ENDS_LOW, () => sweptAt([0, 0.025, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5])],
    [
      'that ends at a lower V_SB',
      () => sweptAt(undefined, { vsb: { min: 0, max: 0.1, step: 0.05 } }),
    ],
  ] as const;
  // Each sheet has one of the tables, in turn.
  describe.each(tables.map(([which, other], i) => ({ which, other, i })))(
    'on a table $which',
    ({ which, other, i }) => {
      const tableOf = replaced(other());
      it.each(loadLibrary().filter((_, k) => k % tables.length === i))(
        'never rules out a real design: $file',
        ({ file, doc }) => {
          const name = file.replace(/.*\/|\.json$/g, '');
          if (which === ENDS_LOW && isPast.has(name)) {
            expect(() => proofWith(doc, 3, tableOf)).toThrow('outside its table');
            return;
          }
          const design = proofWith(doc, 3, tableOf);
          const proof = new MixSearch(design.places, around(design, 0.02));
          proof.goOn(12);
          expect(proof.isDone).toBe(false);
        },
      );
    },
  );
});
