// For each library circuit, at each point where it is calculated: what shows that it has at most one
// operating point, or why nothing shows it. The points are the design point, each end of each operating
// range, and a second condition. The devices are synthetic, so an answer depends on the wiring and on
// what the sheet states, and not on a process.

import { describe, expect, it } from 'vitest';
import { scaleQuantities, signedMirrorDemo } from '../demo';
import { Calculation } from '../sheet/calculate';
import { openCircuit, type Circuit } from '../sheet/circuit';
import { onePointOf } from '../sheet/driven';
import { channelLookup } from '../sheet/eval';
import { REFS, loadLibrary, table } from '../sheet/library.fixtures';
import { linesOf, type LinedSheet } from '../sheet/lines';
import { bindDeclaredPolarity } from '../sheet/polarity';
import { resolveSheetRefs } from '../sheet/resolve';
import { rootParts } from '../sheet/stretches';
import { searchSets } from '../sheet/structure';
import { solvedValuesIn, withParams, type SheetDoc, type SheetResult } from '../sheet/types';
import type { ConditionKey, DeviceTable } from '../types';
import { circuitOf, heldAt } from './held';
import {
  groupDevices,
  projectingResolver,
  runConditions,
  tableAt,
  valuesOf,
  type DeviceLookup,
} from './index';

const TYPICAL: ConditionKey = { corner: 'tt', temp: 27 };
const SLOW: ConditionKey = { corner: 'ss', temp: 27 };
const slower = scaleQuantities(table, { id: 0.8, gm: 0.8, gds: 0.8, gmb: 0.8 });
const device = (name: string, channel: (t: DeviceTable) => DeviceTable) =>
  groupDevices(
    [[table, TYPICAL] as const, [slower, SLOW] as const].map(([t, condition]) => ({
      ...channel(t),
      id: { device: name, condition },
    })),
  )[0];
const devices = { n: device('n', (t) => t), p: device('p', signedMirrorDemo) };
const deviceOf: DeviceLookup = Object.assign((name: string) => devices[name as 'n' | 'p'], {
  byPolarity: (q: 'n' | 'p') => [q],
  nameOf: (x: string) => x,
});

/** What shows at most one operating point at fixed sizes, or why nothing does. */
const atFixedSizes = (circuit: Circuit): string => {
  const one = onePointOf(circuit);
  return one.shown ? 'shown' : one.reason.kind;
};

/** What shows, at the design point, that each search of a circuit has one root. It is read over the
 *  range that the circuit allows, or the range of the sheet where the circuit gives none. */
function atDesign(circuit: Circuit, result: SheetResult, sheet: LinedSheet): string {
  const searched = searchSets(circuit.graph).flat();
  if (!searched.length) return 'no search';
  const solved = solvedValuesIn(sheet, result);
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

function rowsOf(doc: SheetDoc): Record<string, string> {
  const primary = devices[doc.polarity === 'p' ? 'p' : 'n'];
  const runs = runConditions(doc, primary, [TYPICAL, SLOW], deviceOf, REFS, TYPICAL);
  const rows: Record<string, string> = {};
  for (const key of [TYPICAL, SLOW]) {
    const { run, sized, design } = heldAt(doc, primary, key, deviceOf, REFS, TYPICAL, { runs });
    if (!design) return { design: 'no design' };
    if (key === TYPICAL) {
      const written = linesOf(resolveSheetRefs(doc, REFS).doc);
      const resolve = projectingResolver(deviceOf, key);
      const circuit = openCircuit({
        ...bindDeclaredPolarity(
          written,
          'n',
          channelLookup(resolve, valuesOf(tableAt(primary, key, undefined))),
        ),
        table: valuesOf(tableAt(primary, key, undefined)),
        resolveDevice: resolve,
      });
      rows.design = atDesign(circuit, sized.result!, written);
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
  'applications/gm-c-filter-pole': 'V_tail: table-reach',
  'applications/strongarm-comparator': 'V_tail: table-reach',
  'mirrors-bias/cascode-current-mirror': 'k_x: table-reach',
  'multistage/two-stage-cascode-comp-ota': 'V_casco: table-reach',
  'otas/current-mirror-ota': 'out_share: table-reach',
  'otas/folded-cascode-ota': 'V_fold_r: table-reach',
  'otas/telescopic-cascode-ota': 'V_ar: table-reach',
  'stages/source-follower': 'vgs_est: table-reach',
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
