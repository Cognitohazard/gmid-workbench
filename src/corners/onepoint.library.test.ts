// For each library circuit, at each point where it is calculated: what shows that it has at most one
// operating point, or why nothing shows it. The points are the design point, each end of each operating
// range, and a second condition. The devices are synthetic, so an answer depends on the wiring and on
// what the sheet states, and not on a process.

import { describe, expect, it } from 'vitest';
import { Calculation } from '../sheet/calculate';
import { openCircuit, type Circuit } from '../sheet/circuit';
import { channelLookup } from '../sheet/eval';
import { loadLibrary } from '../sheet/library.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { onePointOf } from '../sheet/lines.fixtures';
import { bindDeclaredPolarity } from '../sheet/polarity';
import { rootParts } from '../sheet/stretches';
import { solvedValuesIn, withParams, type SheetResult } from '../sheet/types';
import { SLOW, TYPICAL, deviceOf, devices } from './conditions.fixtures';
import { circuitOf } from '../sheet/held';
import { heldAt } from './held';
import { projectingResolver, runConditions, tableAt, valuesOf } from './index';

/** What shows at most one operating point at fixed sizes, or why nothing does. */
const atFixedSizes = (circuit: Circuit): string => {
  const one = onePointOf(circuit);
  return one.shown ? 'shown' : one.reason.kind;
};

/** What shows, at the design point, that each search of a circuit has one root. It is read over the
 *  range that the circuit allows, or the range of the sheet where the circuit gives none. */
function atDesign(circuit: Circuit, result: SheetResult, sheet: LinedSheet): string {
  const searched = circuit.graph.searched.flat();
  if (!searched.length) return 'no search';
  const solved = solvedValuesIn(result);
  const pass = new Calculation(circuit).run(solved);
  const rangeOf = (name: string): readonly [number, number] => {
    const read = result.ranges?.find((r) => r.param === name);
    if (read?.wiring) return read.wiring.range;
    if (read?.from === 'wiring') return read.range;
    const { min, max } = sheet.params.find((p) => p.name === name)!;
    return [min!, max!];
  };
  for (const name of searched) {
    const others = searched.filter((x) => x !== name);
    const known = new Map(
      others.map((x) => [x, { value: [solved[x], solved[x]], slope: [0, 0] }] as const),
    );
    const parts = rootParts({ pass, of: name, known }, rangeOf(name));
    const why = parts.find((p) => p.why)?.why;
    if (why) return `${name}: ${why.kind}`;
    if (parts.filter((p) => p.roots === 1).length > 1) return `${name}: more than one root`;
  }
  return 'shown';
}

function rowsOf(doc: LinedSheet): Record<string, string> {
  const primary = devices[doc.polarity === 'p' ? 'p' : 'n'];
  const runs = runConditions(doc, primary, [TYPICAL, SLOW], deviceOf, undefined, TYPICAL);
  const rows: Record<string, string> = {};
  for (const key of [TYPICAL, SLOW]) {
    const { run, sized, design } = heldAt(doc, primary, key, deviceOf, undefined, TYPICAL, {
      runs,
    });
    if (!design) return { design: 'no design' };
    if (key === TYPICAL) {
      const resolve = projectingResolver(deviceOf, key);
      const circuit = openCircuit({
        ...bindDeclaredPolarity(
          doc,
          'n',
          channelLookup(resolve, valuesOf(tableAt(primary, key, undefined))),
        ),
        table: valuesOf(tableAt(primary, key, undefined)),
        resolveDevice: resolve,
      });
      rows.design = atDesign(circuit, sized.result!, doc);
    } else rows.ss = atFixedSizes(circuitOf(design));
    for (const end of run.result?.rangeEnds ?? [])
      rows[key === TYPICAL ? end.name : `${end.name}, ss`] = atFixedSizes(
        circuitOf({ ...design, sheet: withParams(design.sheet, end.set) }),
      );
  }
  return rows;
}

/** Each design point where a search isn't shown to have one root, with the first reason. At each of
 *  them, part of the range asks a transistor for values beyond its table. */
const NOT_AT_DESIGN = {
  'applications/strongarm-comparator': 'V(tail): table-reach',
  'mirrors-bias/beta-multiplier-bias': 'V(src): table-reach',
  'mirrors-bias/cascode-current-mirror': 'V(x): table-reach',
  'mirrors-bias/wide-swing-cascode-mirror': 'V(nref): table-reach',
  'multistage/two-stage-cascode-comp-ota': 'V(xo): table-reach',
  'otas/degenerated-differential-pair': 'V(tail): table-reach',
  'otas/folded-cascode-ota': 'V(cr): table-reach',
  'otas/gain-boosted-cascode-ota': 'V(br): table-reach',
  'otas/telescopic-cascode-ota': 'V(br): table-reach',
  'stages/cs-amp-resistive-load': 'V(out): table-reach',
  'stages/source-follower': 'V(out): table-reach',
};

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

  it('is shown at the design point, or has a reason', () => {
    expect(Object.fromEntries(refused(true).map(({ path, says }) => [path, says]))).toEqual(
      NOT_AT_DESIGN,
    );
  });
});
