// For each library circuit, at each point where it is calculated: what shows that it has at most one
// operating point, or why nothing shows it. The points are the design point, each end of each operating
// range, and a second condition. At the design point, it is that no search ends at a second value. The
// devices are synthetic, so an answer depends on the wiring and on what the sheet states, and not on a
// process.

import { describe, expect, it } from 'vitest';
import type { Circuit } from '../sheet/circuit';
import { loadLibrary } from '../sheet/library.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { onePointOf } from '../sheet/lines.fixtures';
import { withParams, type SheetResult } from '../sheet/types';
import { SLOW, TYPICAL, deviceOf, devices } from './conditions.fixtures';
import { circuitOf } from '../sheet/held';
import { heldAt } from './held';
import { runConditions } from './index';

/** What shows at most one operating point at fixed sizes, or why nothing does. */
const atFixedSizes = (circuit: Circuit): string => {
  const one = onePointOf(circuit);
  return one.shown ? 'shown' : one.reason.kind;
};

/** Whether each search of a design ends at one value alone, or the first one that has another value too, with what breaks
 *  there. */
function atDesign(result: SheetResult): string {
  const [several] = result.ranges?.filter(({ others }) => others?.length) ?? [];
  if (!several) return 'shown';
  const [{ breaks }] = several.others!;
  return `${several.param}: ${breaks ? breaks.kind : 'another design'}`;
}

function rowsOf(doc: LinedSheet): Record<string, string> {
  const primary = devices.n;
  const runs = runConditions(doc, primary, [TYPICAL, SLOW], deviceOf, TYPICAL);
  const rows: Record<string, string> = {};
  for (const key of [TYPICAL, SLOW]) {
    const { run, sized, design } = heldAt(doc, primary, key, deviceOf, TYPICAL, {
      runs,
    });
    if (!design) return { design: 'no design' };
    if (key === TYPICAL) {
      rows.design = atDesign(sized.result!);
    } else rows.ss = atFixedSizes(circuitOf(design));
    for (const end of run.result?.rangeEnds ?? [])
      rows[key === TYPICAL ? end.name : `${end.name}, ss`] = atFixedSizes(
        circuitOf({ ...design, sheet: withParams(design.sheet, end.set) }),
      );
  }
  return rows;
}

describe('at most one operating point, over the library', () => {
  const rows = loadLibrary().flatMap(({ file, doc }) =>
    Object.entries(rowsOf(doc)).map(([at, says]) => ({
      path: file.replace('.json', ''),
      at,
      says,
    })),
  );
  const refused = (isDesign: boolean) =>
    rows.filter(
      ({ at, says }) => (at === 'design') === isDesign && !/^(shown|no search)$/.test(says),
    );

  it('has a row for each circuit at each point', () => {
    const points = (at: RegExp): number => rows.filter((r) => at.test(r.at)).length;
    expect(points(/^design$/)).toBe(loadLibrary().length);
    expect(points(/^ss$/)).toBe(loadLibrary().length);
    // Seven OTAs have an operating range, with two ends at each of the two conditions.
    expect(points(/^(?!design$|ss$)/)).toBe(28);
  });

  it('is shown at fixed sizes, except for a circuit with a state that carries no current', () => {
    expect(refused(false)).toEqual([
      { path: 'mirrors-bias/beta-multiplier-bias', at: 'ss', says: 'no-current' },
    ]);
  });

  it('is the only one that the tool finds at the design point', () => {
    expect(refused(true)).toEqual([]);
  });
});
