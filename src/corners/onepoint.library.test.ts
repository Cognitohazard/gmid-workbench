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
import { bindLinesByPolarity } from '../sheet/polarity';
import { relationDirection } from '../sheet/proof';
import { resolveSheetRefs } from '../sheet/resolve';
import { searchSets } from '../sheet/structure';
import { solvedValuesIn, withParams, type SheetDoc } from '../sheet/types';
import type { ConditionKey, DeviceTable } from '../types';
import { circuitOf, heldAt } from './held';
import {
  groupDevices,
  projectingResolver,
  runConditions,
  tableAt,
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

/** What shows, at the design point, that each search of a circuit has one root: its relation moves one
 *  way over the range that the sheet states. */
function atDesign(circuit: Circuit, solved: Readonly<Record<string, number>>): string {
  const { graph, levels } = circuit;
  const sets = searchSets(graph);
  if (!sets.length) return 'no search';
  const { params } = levels.get('')!.at as LinedSheet;
  const calculation = new Calculation(circuit);
  for (const set of sets) {
    if (set.length > 1) return `${set.join(', ')}: found together`;
    const [name] = set;
    const { min, max } = params.find((p) => p.name === name)!;
    const ends = [min, max].map((x) => calculation.run({ ...solved, [name]: x as number }));
    const { direction } = relationDirection({
      relations: graph.relations,
      unknowns: graph.unknowns,
      relation: `c:${name}`,
      unknown: `p:${name}`,
      values: (id) => ends.map(({ of, values }) => values[of.order.cell.get(id) as number]),
      level: (path) => {
        const at = levels.get(path);
        return at && { ...at, sizing: ends.map((p) => p.sized.get(path)?.report) };
      },
    });
    if (!direction.shown) return `${name}: ${direction.reason.kind}`;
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
        ...bindLinesByPolarity(written, 'n', channelLookup(resolve, tableAt(primary, key))),
        table: tableAt(primary, key),
        resolveDevice: resolve,
      });
      rows.design = atDesign(circuit, solvedValuesIn(written, sized.result!));
    } else rows.ss = atFixedSizes(circuitOf(design));
    for (const end of run.result?.rangeEnds ?? [])
      rows[key === TYPICAL ? end.name : `${end.name}, ss`] = atFixedSizes(
        circuitOf({ ...design, sheet: withParams(design.sheet, end.set) }),
      );
  }
  return rows;
}

/** Each design point whose searches aren't shown to have one root, with the first reason. Values that
 *  are found together have no proof there, and the walk of the relation covers few of the others. */
const NOT_AT_DESIGN = {
  'applications/gm-c-filter-pole': 'V_tail: no-rule',
  'applications/preamp-latch-comparator': 'V_tail: no-rule',
  'applications/sc-settling-to-ota-spec': 'beta: no-rule',
  'applications/strongarm-comparator': 'V_tail: no-rule',
  'mirrors-bias/beta-multiplier-bias': 'I_bias: opposed-inputs',
  'mirrors-bias/cascode-current-mirror': 'k_x: no-rule',
  'mirrors-bias/wide-swing-cascode-mirror': 'vds_lo: table-mixed',
  'multistage/fd-telescopic-ota': 'V_a: two-axes',
  'multistage/fd-two-stage-ota': 'V_tail: two-axes',
  'multistage/rail-to-rail-input-stage': 'V_tail_n: two-axes',
  'multistage/two-stage-cascode-comp-ota': 'V_tail, out_share, V_casco: found together',
  'multistage/two-stage-miller-ota': 'V_tail, out_share: found together',
  'otas/current-mirror-ota': 'V_tail, out_share: found together',
  'otas/degenerated-differential-pair': 'V_tail: two-axes',
  'otas/differential-pair-tail': 'V_tail: two-axes',
  'otas/five-transistor-ota': 'V_tail, mir_err: found together',
  'otas/folded-cascode-ota': 'V_fold: two-axes',
  'otas/gain-boosted-cascode-ota': 'V_tail: two-axes',
  'otas/telescopic-cascode-ota': 'V_a: two-axes',
  'stages/cascode-cs-amp': 'V_x: two-axes',
  'stages/source-follower': 'vgs_est: no-rule',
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
