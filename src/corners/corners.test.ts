// Characterized devices: identity derived from the data, one run at one condition, and the four
// outcomes an aggregate is allowed to report.
//
// The device fixtures are hand-built (grouping and QA only ever read identity and shape) or
// the demo model retagged, and every numeric expectation is derived from the model's closed
// forms — gm/gds = (gm/ID)·VA with VA = VA_PER_L·L — never read back off the engine.

import { conditionOf } from '../condition';
import { findingLines, lineText, verdictText } from '../sheet/describe';
import { conditionIssueText, issueFindings, pointReason } from './describe';
import { describe, it, expect } from 'vitest';
import {
  generateDemoDevice,
  scaleQuantities,
  signedMirrorDemo,
  VA_PER_L,
  withoutColumns,
} from '../demo';
import { makeGrid } from '../grid';
import { validateDevices, validateDeviceConditions } from '../qa';
import {
  loadLibrary,
  REFS,
  sheet as librarySheet,
  table as libTable,
  notACircuit,
  twoWayVgs,
  BODY_FACTOR,
  gmIdDemo,
} from '../sheet/library.fixtures';
import { incompleteOn, isComplete, type Item } from '../sheet/states';
import {
  outsideIn,
  evaluateSheet,
  headroomOf,
  runSheet,
  sheetFile,
  namedBindings,
  buildSheetRefIndex,
  sweepable,
  sweepSheet,
  validateSheet,
  withParams,
} from '../sheet';
import { EXAMPLES } from '../sheet/examples';
import { ota, wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor, sought } from '../sheet/file/file.fixtures';
import { olderForm } from '../sheet/lines.fixtures';
import type {
  BindingNamer,
  CheckResult,
  SizedVerdict,
  LinedSheet,
  SheetBlockReport,
  SheetDoc,
  RangeEndReport,
  SheetResult,
  Verdict,
} from '../sheet';
import { quantityText } from '../sheet/quantity';
import type { Axis, DeviceTable, TableMeta } from '../types';
import {
  aggregateConditionRuns,
  headroomOfRuns,
  missedChecks,
  deviceIdentityOf,
  deviceUidFrom,
  deviceUidOf,
  groupDevices,
  preflightCondition,
  projectingResolver,
  sameCondition,
  sweepAtCondition,
  worstPointByCheck,
  pointCheck,
  tableAt,
  valuesOf,
  conditionKeyId,
  conditionKeyOf,
  conditionLabel,
  conditionLabelIn,
  conditionText,
  conditionTextIn,
  type CharacterizedDevice,
  type CompliancePoint,
  type ConditionAggregate,
  type ConditionKey,
  type ConditionRun,
} from './index';
import { runTrial as runCondition, runTrials as runConditions } from './trial.fixtures';

// --- fixtures ----------------------------------------------------------------

interface TableSpec {
  device?: string;
  corner?: string;
  temp?: number;
  meta?: TableMeta;
  /** Axis name → values, in grid order. */
  axes?: Record<string, number[]>;
  /** Quantity column keys (values are irrelevant to identity and shape checks). */
  quantities?: string[];
}

function table(spec: TableSpec = {}): DeviceTable {
  const axes: Axis[] = Object.entries(spec.axes ?? { vgs: [0, 0.1, 0.2] }).map(
    ([name, values]) => ({ name, values: Float64Array.from(values) }),
  );
  const size = axes.reduce((n, a) => n * a.values.length, 1);
  const quantities = new Map<string, Float64Array>();
  for (const key of spec.quantities ?? ['id', 'gm']) quantities.set(key, new Float64Array(size));
  return {
    id: {
      device: spec.device ?? 'nch',
      corner: spec.corner ?? 'tt',
      temp: spec.temp ?? 27,
    },
    grid: makeGrid(axes, quantities),
    meta: spec.meta ?? {},
  };
}

/** The one device `tables` group into — the shape most tests below assert on. */
function soleDevice(tables: DeviceTable[]): CharacterizedDevice {
  const devices = groupDevices(tables);
  expect(devices).toHaveLength(1);
  return devices[0];
}

const key = (corner: string, temp = 27): ConditionKey => ({ corner, temp });

/** Why the design has no passing verdict at one point of a run, as the lines a reader is shown.
 *  `base` is the run that sized the design. */
const why = (run: ConditionRun, index = 0, base?: ConditionRun): string[] =>
  pointReason({ run, index, base: base?.result }).lines.map(lineText);
/** The verdict beside each point: a design verdict at the centre of the condition the design is
 *  sized at, a sized-design verdict everywhere else. */
const verdicts = (points: readonly CompliancePoint[]): (string | undefined)[] =>
  points.map((p) => p.verdict?.verdict);

/** A count of the checked points by verdict (ConditionAggregate.checkedPoints), the rest zero. */
const checked = (
  counts: Partial<Omit<ConditionAggregate['checkedPoints'], 'total'>>,
): ConditionAggregate['checkedPoints'] => ({
  compliant: 0,
  nonCompliant: 0,
  noOperatingPoint: 0,
  borderline: 0,
  undetermined: 0,
  notCalculated: 0,
  ...counts,
  total: Object.values(counts).reduce((sum, n) => sum + n, 0),
});

// The demo device characterized over drain voltage. Every sized device states its drain voltage,
// so the documents below state one — 0.5 V, unless the test is about another — and the
// conditions they run at carry a vds sweep that holds it.
const dev = generateDemoDevice({ vds: { min: 0, max: 1, step: 0.5 } });

/** The demo device presented as another condition of the same logical device. */
function retag(t: DeviceTable, corner: string, temp = 27, meta: TableMeta = {}): DeviceTable {
  return {
    ...t,
    id: { device: t.id.device, condition: { corner, temp } },
    meta: { ...t.meta, ...meta },
  };
}

// --- condition identity --------------------------------------------------------

describe('condition identity', () => {
  it('canonicalizes the corner spelling, so one condition is one key', () => {
    expect(
      sameCondition(conditionKeyOf({ device: 'a', corner: ' TT ', temp: 27 }), key('tt')),
    ).toBe(true);
    expect(sameCondition(key('tt'), key('ss'))).toBe(false);
    expect(sameCondition(key('tt', 27), key('tt', 85))).toBe(false);
  });

  it('is one condition whichever way a zero temperature was written', () => {
    const zero = conditionKeyOf({ device: 'a', corner: 'tt', temp: -0 });
    expect(sameCondition(zero, key('tt', 0))).toBe(true);
    // And the same through the map-key form, which duplicate detection and aggregation use.
    expect(conditionKeyId(zero)).toBe(conditionKeyId(key('tt', 0)));
  });

  it('labels with the source spelling and elides the default temperature', () => {
    expect(conditionLabel({ corner: 'TT', temp: 27 })).toBe('TT');
    expect(conditionLabel({ corner: 'ss', temp: -40 })).toBe('ss@-40');
  });
});

// --- membership --------------------------------------------------------------

describe('device membership', () => {
  it('separates two devices that share a name but declare different process namespaces', () => {
    const devices = groupDevices([
      table({ device: 'nch', meta: { pdk: 'sky130A' } }),
      table({ device: 'nch', meta: { pdk: 'gf180mcuC' } }),
    ]);
    expect(devices).toHaveLength(2);
    expect(devices[0].deviceUid).not.toBe(devices[1].deviceUid);
  });

  it('joins tables whose name, namespace and corner differ only in case or spacing', () => {
    const f = soleDevice([
      table({ device: 'NCH', corner: 'TT', meta: { pdk: 'Sky130A' } }),
      table({ device: ' nch ', corner: 'tt', temp: 85, meta: { pdk: 'sky130A ' } }),
    ]);
    expect(f.conditions).toHaveLength(2);
    expect(f.duplicates).toEqual([]);
    // The display name is the first member's own spelling, not the normalized key.
    expect(f.device).toBe('NCH');
  });

  it('never merges a declared N device with a declared P device of the same name', () => {
    const devices = groupDevices([
      table({ device: 'dev', meta: { polarity: { device: 'n', signedInput: false } } }),
      table({
        device: 'dev',
        corner: 'ss',
        meta: { polarity: { device: 'p', signedInput: true } },
      }),
    ]);
    expect(devices).toHaveLength(2);
  });

  it('does not separate two tables that declare no polarity at all', () => {
    // Undeclared is one value, not two: refusing to guess is not the same as knowing they
    // differ, and claiming a split here would be a claim the data does not support.
    const f = soleDevice([table({ device: 'dev' }), table({ device: 'dev', corner: 'ss' })]);
    expect(f.conditions).toHaveLength(2);
  });

  it('joins an undeclared identity to the sole declared one of the same name', () => {
    // The ordinary upgrade path: one corner re-exported with newly stamped `# pdk:` and
    // `# polarity:` headers must not silently split away from the older corners of the same
    // device — undeclared never separates, against declared tables included. The merged device
    // carries the declared identity.
    const f = soleDevice([
      table({ device: 'dev', corner: 'ss' }),
      table({
        device: 'dev',
        meta: { pdk: 'sky130A', polarity: { device: 'n', signedInput: false } },
      }),
    ]);
    expect(f.conditions).toHaveLength(2);
    expect(deviceIdentityOf(f.deviceUid)).toEqual({
      pdk: 'sky130a',
      device: 'dev',
      polarity: 'n',
    });
  });

  it('keeps an undeclared identity separate when several declared candidates exist', () => {
    // Joining would be a guess between them; validateDevices is the warning surface.
    const devices = groupDevices([
      table({ device: 'dev', meta: { pdk: 'sky130A' } }),
      table({ device: 'dev', meta: { pdk: 'gf180mcuC' } }),
      table({ device: 'dev', corner: 'ss' }),
    ]);
    expect(devices).toHaveLength(3);
  });

  it('never lets an unknown polarity bridge a declared N and a declared P', () => {
    const devices = groupDevices([
      table({ device: 'dev', meta: { polarity: { device: 'n', signedInput: false } } }),
      table({
        device: 'dev',
        corner: 'ff',
        meta: { polarity: { device: 'p', signedInput: true } },
      }),
      table({ device: 'dev', corner: 'ss' }),
    ]);
    expect(devices).toHaveLength(3);
  });

  it('reads a process namespace still stored as a passthrough header', () => {
    // A table imported before `# pdk:` was promoted keeps it in `extra`, under whatever case
    // the file used. It must land in the same device as a freshly imported copy.
    const f = soleDevice([
      table({ meta: { pdk: 'sky130A' } }),
      table({ corner: 'ss', temp: -40, meta: { extra: { PDK: 'sky130A' } } }),
    ]);
    expect(f.conditions).toHaveLength(2);
  });

  it('keeps load order within a device and between devices', () => {
    const devices = groupDevices([
      table({ device: 'b', corner: 'ss' }),
      table({ device: 'a', corner: 'tt' }),
      table({ device: 'b', corner: 'tt' }),
    ]);
    expect(devices.map((f) => f.device)).toEqual(['b', 'a']);
    expect(devices[0].conditions.map((t) => conditionOf(t.id).corner)).toEqual(['ss', 'tt']);
  });

  it('reads an identity back into the tuple it was built from', () => {
    // The bench shows what a stored binding NAMES while nothing loaded answers to it, so the
    // serialization needs an inverse in the same file as the forward direction — a caller
    // decoding it by position would mislabel silently the day the tuple grows.
    const t = table({
      device: 'NCH',
      meta: { pdk: 'Sky130A', polarity: { device: 'n', signedInput: false } },
    });
    expect(deviceIdentityOf(deviceUidOf(t))).toEqual({
      pdk: 'sky130a',
      device: 'nch',
      polarity: 'n',
    });
    // And forward again from the tuple alone, for a device no loaded table declares.
    expect(deviceUidFrom({ pdk: 'sky130a', device: 'nch', polarity: 'n' })).toBe(deviceUidOf(t));
    expect(deviceIdentityOf('nch')).toBeUndefined();
    expect(deviceIdentityOf('{"pdk":"sky130a"}')).toBeUndefined();
  });

  it('derives the same identity for a recharacterized table', () => {
    // deviceUid reads headers only — a table regenerated with a different lattice is the same
    // logical device, which is what lets a stored binding survive recharacterization.
    const before = table({ axes: { vgs: [0, 0.1, 0.2] } });
    const after = table({ axes: { vgs: [0, 0.05, 0.1, 0.15] } });
    expect(deviceUidOf(after)).toBe(deviceUidOf(before));
  });
});

// --- nominal designation -----------------------------------------------------

describe('nominal designation', () => {
  it('prefers tt at 27 °C over every other loaded condition', () => {
    const f = soleDevice([
      table({ corner: 'ss', temp: -40 }),
      table({ corner: 'tt', temp: 85 }),
      table({ corner: 'tt', temp: 27 }),
    ]);
    expect(f.nominal!.temp).toBe(27);
    expect(f.nominalSource).toBe('auto');
  });

  it('falls to the tt condition nearest 27 °C when none sits there', () => {
    // |85 − 27| = 58 against |125 − 27| = 98.
    const f = soleDevice([table({ corner: 'tt', temp: 125 }), table({ corner: 'tt', temp: 85 })]);
    expect(f.nominal!.temp).toBe(85);
  });

  it('designates nothing when two tt conditions are equidistant from 27 °C', () => {
    // |17 − 27| = |37 − 27| = 10: picking either would be picking by load order.
    const f = soleDevice([table({ corner: 'tt', temp: 17 }), table({ corner: 'tt', temp: 37 })]);
    expect(f.nominal).toBeUndefined();
    expect(f.nominalSource).toBe('none');
  });

  it('lets a sole member speak for itself, whatever condition it names', () => {
    const f = soleDevice([table({ corner: 'ss', temp: -40 })]);
    expect(f.nominal!.corner).toBe('ss');
    expect(f.nominalSource).toBe('auto');
  });

  it('designates nothing when the winning condition is claimed twice', () => {
    const f = soleDevice([table(), table()]);
    expect(f.duplicates.map(conditionLabel)).toEqual(['tt']);
    expect(f.nominal).toBeUndefined();
  });

  it('takes a bench designation over the automatic rule', () => {
    const chosen = table({ corner: 'ss', temp: -40 });
    const [f] = groupDevices([table({ corner: 'tt' }), chosen], {
      nominalByDevice: new Map([[deviceUidOf(chosen), conditionKeyOf(chosen.id)]]),
    });
    expect(f.nominal).toEqual(conditionKeyOf(chosen.id));
    expect(f.nominalSource).toBe('designated');
  });

  it('leaves a designation that names no loaded member visibly unresolved', () => {
    // Silently reapplying the automatic rule would slide the bench onto tt without anyone
    // choosing it, and the stale designation would never be noticed.
    const tt = table({ corner: 'tt' });
    const [f] = groupDevices([tt], {
      nominalByDevice: new Map([[deviceUidOf(tt), { corner: 'ss', temp: 27 }]]),
    });
    expect(f.nominal).toBeUndefined();
    expect(f.nominalSource).toBe('unresolved');
  });

  it('reads a designation landing on a duplicated condition as unresolved', () => {
    // The designated condition is loaded, but every projection at it refuses — so
    // advertising it as the nominal would advertise a condition no run can use.
    const chosen = table({ corner: 'tt' });
    const [f] = groupDevices([chosen, table({ corner: 'tt' })], {
      nominalByDevice: new Map([[deviceUidOf(chosen), conditionKeyOf(chosen.id)]]),
    });
    expect(f.nominal).toBeUndefined();
    expect(f.nominalSource).toBe('unresolved');
    // The condition it lands on is still where a nominal design is sized.
    expect(f.ambiguousAt).toEqual(conditionKeyOf(chosen.id));
  });
});

// --- projection --------------------------------------------------------------

describe('projection to one condition', () => {
  it('resolves the unique member at a condition, and nothing at an unclaimed one', () => {
    const f = soleDevice([table({ corner: 'tt' }), table({ corner: 'ss', temp: -40 })]);
    expect(conditionOf(tableAt(f, key('tt'), undefined)!.id).corner).toBe('tt');
    expect(tableAt(f, key('ff'), undefined)).toBeUndefined();
  });

  it('refuses a condition two tables claim, rather than picking the later one', () => {
    const first = table({ corner: 'ss', temp: -40 });
    const f = soleDevice([first, table({ corner: 'ss', temp: -40 })]);
    expect(tableAt(f, key('ss', -40), undefined)).toBeUndefined();
  });

  it('keeps a duplicate at one condition from poisoning the others', () => {
    // The refusal is scoped to the ambiguous condition — the device's unambiguous conditions
    // keep projecting, so one bad re-import does not take the whole device off the bench.
    const f = soleDevice([
      table({ corner: 'tt' }),
      table({ corner: 'ss', temp: -40 }),
      table({ corner: 'ss', temp: -40 }),
    ]);
    expect(tableAt(f, key('ss', -40), undefined)).toBeUndefined();
    expect(conditionOf(tableAt(f, key('tt'), undefined)!.id).corner).toBe('tt');
  });

  it('lists the conditions it holds once each, in load order', () => {
    // A condition two tables claim is still ONE condition: a mode that offers it offers the
    // condition, and the ambiguity is answered where the condition is projected, not by
    // hiding it from the list.
    const f = soleDevice([
      table({ corner: 'ss', temp: -40 }),
      table({ corner: 'tt' }),
      table({ corner: 'ss', temp: -40 }),
    ]);
    expect(f.keys).toEqual([key('ss', -40), key('tt')]);
  });
});

// --- device QA ---------------------------------------------------------------

describe('validateFamily', () => {
  const rules = (f: CharacterizedDevice): string[] =>
    validateDeviceConditions(f).map((w) => w.rule);

  it('says nothing about a single-condition device', () => {
    expect(validateDeviceConditions(soleDevice([table()]))).toEqual([]);
  });

  it('says nothing about tables that agree on everything but their condition', () => {
    const meta = { W: 1e-5, simulator: 'ngspice', pdk: 'sky130A' };
    expect(
      validateDeviceConditions(
        soleDevice([table({ meta }), table({ corner: 'ss', temp: -40, meta })]),
      ),
    ).toEqual([]);
  });

  it('reports a duplicated condition as an error, naming it and the count', () => {
    const w = validateDeviceConditions(
      soleDevice([table({ corner: 'ss', temp: -40 }), table({ corner: 'ss', temp: -40 })]),
    );
    expect(w).toHaveLength(1);
    expect(w[0].rule).toBe('device-duplicate-condition');
    expect(w[0].severity).toBe('error');
    // The condition and how many tables claim it: what a bench needs to find and remove one.
    expect(w[0].message).toContain('ss\u00a0·\u00a0−40\u00a0°C');
    expect(w[0].message).toMatch(/\b2\b/);
  });

  it('reports conditions that sweep different axes as an error', () => {
    const w = validateDeviceConditions(
      soleDevice([
        table({ axes: { l: [1e-7], vgs: [0, 0.1] } }),
        table({ corner: 'ss', axes: { l: [1e-7], vds: [0.5], vgs: [0, 0.1] } }),
      ]),
    );
    expect(w.map((x) => x.rule)).toEqual(['device-axes']);
    expect(w[0].severity).toBe('error');
    expect(w[0].message).toContain('vds');
  });

  it('reports a different sweep range over the same axes as a warning, not a blocker', () => {
    // Coverage is legitimately corner-specific; gating on it would refuse valid data.
    const w = validateDeviceConditions(
      soleDevice([
        table({ axes: { vgs: [0, 0.1, 0.2] } }),
        table({ corner: 'ss', axes: { vgs: [0, 0.1] } }),
      ]),
    );
    expect(w.map((x) => x.rule)).toEqual(['device-sweep-range']);
    expect(w[0].severity).toBe('warning');
  });

  it('sees a sweep that shares its ends and its count but not its sample points', () => {
    // Both run 0…0.4 in three points; only the middle one moves.
    expect(
      rules(
        soleDevice([
          table({ axes: { vgs: [0, 0.2, 0.4] } }),
          table({ corner: 'ss', axes: { vgs: [0, 0.1, 0.4] } }),
        ]),
      ),
    ).toEqual(['device-sweep-range']);
  });

  it('reports differing quantity columns within one finger width, and not between two', () => {
    const at = (corner: string, W: number, quantities: string[]) =>
      table({ corner, meta: { W }, quantities });
    const one = [at('tt', 1e-5, ['id', 'gm', 'gds']), at('ss', 1e-5, ['id', 'gm'])];
    expect(rules(soleDevice(one))).toEqual(['device-quantities']);
    const two = [at('tt', 1e-5, ['id', 'gm', 'gds']), at('ss', 2e-5, ['id', 'gm'])];
    expect(rules(soleDevice(two))).toEqual([]);
  });

  it('warns that a name-only device may not be one device when its provenance disagrees', () => {
    const w = validateDeviceConditions(
      soleDevice([
        table({ meta: { simulator: 'ngspice', extra: { source: 'lab-a' } } }),
        table({ corner: 'ss', meta: { simulator: 'ngspice', extra: { source: 'lab-b' } } }),
      ]),
    );
    expect(w.map((x) => x.rule)).toEqual(['device-provenance']);
    expect(w[0].message).toContain('lab-a');
    expect(w[0].message).toContain('# pdk:');
  });

  it('keeps doubting an inferred membership, whichever file arrived first', () => {
    // Grouping joined the undeclared file to the declared one, so this device's membership is
    // INFERRED — the provenance disagreement is identity evidence and must stay visible, and
    // which file the user happened to import first is not a fact about the data.
    const blank = table({ device: 'dev', meta: { simulator: 'ngspice' } });
    const declared = table({
      device: 'dev',
      corner: 'ss',
      meta: { pdk: 'sky130A', simulator: 'spectre' },
    });
    for (const order of [
      [blank, declared],
      [declared, blank],
    ]) {
      const w = validateDeviceConditions(soleDevice(order));
      expect(w.map((x) => x.rule)).toContain('device-provenance');
    }
  });

  it('does not doubt the identity of a device whose namespace is declared', () => {
    // The same disagreement, with `pdk` present: identity is settled, so the finding is about
    // the data instead — different simulators, reported as such.
    const w = validateDeviceConditions(
      soleDevice([
        table({ meta: { pdk: 'sky130A', simulator: 'ngspice' } }),
        table({ corner: 'ss', meta: { pdk: 'sky130A', simulator: 'spectre' } }),
      ]),
    );
    expect(w.map((x) => x.rule)).toEqual(['device-simulator']);
    expect(w[0].severity).toBe('warning');
  });
});

describe('validateFamilies', () => {
  it('warns when an undeclared identity had to stay apart from declared ones', () => {
    // The bench-level counterpart of the join rule: grouping refused this join (two declared
    // namespaces to choose from), and no single device can see the sibling it stayed apart
    // from, so the refusal is said here.
    const devices = groupDevices([
      table({ device: 'dev', meta: { pdk: 'sky130A' } }),
      table({ device: 'dev', meta: { pdk: 'gf180mcuC' } }),
      table({ device: 'dev', corner: 'ss' }),
    ]);
    const w = validateDevices(devices);
    expect(w).toHaveLength(1);
    expect(w[0].rule).toBe('device-split');
    expect(w[0].severity).toBe('warning');
    expect(w[0].message).toContain('# pdk:');
    expect(w[0].message).not.toContain('# polarity:');
  });

  it('says nothing about fully declared same-name devices', () => {
    // Two PDKs both shipping an `nch` is legitimate, and both files said which they are.
    const n = { polarity: { device: 'n', signedInput: false } } as const;
    const w = validateDevices(
      groupDevices([
        table({ device: 'dev', meta: { pdk: 'sky130A', ...n } }),
        table({ device: 'dev', meta: { pdk: 'gf180mcuC', ...n } }),
      ]),
    );
    expect(w).toEqual([]);
  });
});

// --- named bindings ----------------------------------------------------------

describe('namedBindings', () => {
  const leaf = (title: string): SheetDoc =>
    olderForm({
      title,
      polarity: 'n',
      params: [],
      equations: [],
      checks: [],
    });

  it('collects only the blocks and transistors that name a device, with their paths', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'top',
      sheets: [
        {
          name: 'part',
          sheet: {
            ...oneTransistor({}),
            transistors: [
              { ...wired('M1', 'n', 'd g gnd gnd'), L: 5e-7, W: 1e-6 },
              { ...wired('M2', 'n', 'd g gnd gnd'), L: 5e-7, W: 1e-6, device: 'deep' },
            ],
            ports: ['d', 'g'],
          },
        },
      ],
      ports: ['d', 'g'],
      blocks: [
        { name: 'inherits', ref: 'part', ports: { d: 'd', g: 'g' } },
        { name: 'tail', ref: 'part', ports: { d: 'd', g: 'g' }, device: 'mid' },
      ],
    });
    expect(namedBindings(doc).bindings).toEqual([
      { path: 'inherits.M2', binding: 'deep' },
      { path: 'tail', binding: 'mid' },
      { path: 'tail.M2', binding: 'deep' },
    ]);
  });

  it('walks the tree as it will evaluate, materializing references first', () => {
    const refs = buildSheetRefIndex([
      {
        path: 'lib/mirror',
        doc: { ...leaf('mirror'), blocks: [{ name: 'out', doc: leaf('o'), device: 'ref-dev' }] },
      },
    ]);
    const doc: SheetDoc = olderForm({
      ...leaf('top'),
      blocks: [{ name: 'cm', ref: 'lib/mirror' }],
    });
    const got = namedBindings(doc, refs);
    expect(got.warnings).toEqual([]);
    expect(got.bindings).toEqual([{ path: 'cm.out', binding: 'ref-dev' }]);
  });

  it('returns the resolution failure that makes the binding list incomplete', () => {
    const doc: SheetDoc = olderForm({
      ...leaf('top'),
      blocks: [{ name: 'cm', ref: 'lib/absent' }],
    });
    const got = namedBindings(doc, buildSheetRefIndex([]));
    expect(got.bindings).toEqual([]);
    expect(got.warnings.map((w) => w.severity)).toEqual(['error']);
  });
});

// --- one run, one condition --------------------------------------------------

/** The constrained-node idiom the library writes: y = 2x + 1 solved to the typed spec T, with the
 *  claimed range [T_lo, T_hi] checked as range ends. Base T = 5 lands x = 2; the lo
 *  range end (T = 3) lands x = 1 and the hi range end (T = 7) lands x = 3. */
const constrainedDoc = (over: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    title: 'constrained',
    polarity: 'n',
    params: [
      { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
      { name: 'T', value: 5 },
      { name: 'T_lo', value: 3 },
      { name: 'T_hi', value: 7 },
      { name: 'x_floor', value: 0.5 },
    ],
    equations: [{ name: 'y', expr: '2*x + 1' }],
    checks: [{ id: 'floor', kind: 'physical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
    ...over,
  });

describe('runCondition', () => {
  const primary = soleDevice([retag(dev, 'tt', 27), retag(dev, 'tt', 85)]);
  const noDevices = (): undefined => undefined;

  const states = { L: 'L', gm_id: 12, id: 2e-5, vds: 0.5 };
  /** One transistor whose intrinsic gain has the floor `aMin`. */
  const gainFile = (aMin: number, over: Partial<sheetFile.FileSheet> = {}): sheetFile.FileSheet =>
    oneTransistor(states, {
      title: 'gain',
      params: [
        { name: 'L', owner: 'choice', value: 0.5e-6, unit: 'm' },
        { name: 'A_min', owner: 'spec', value: aMin },
      ],
      equations: [{ name: 'A', expr: 'M1.gm_gds' }],
      checks: [{ id: 'gain', kind: 'critical', lhs: 'A', op: '>=', rhs: 'A_min' }],
      ...over,
    });
  const gainDoc = (aMin: number): LinedSheet => linesOfFile(gainFile(aMin));
  /** The sheet of `gainFile` whose transistor states `other` too. */
  const gainWith = (other: object, over: Partial<sheetFile.FileSheet> = {}): LinedSheet =>
    linesOfFile(
      gainFile(0, { transistors: [{ name: 'M1', type: 'n', ...states, ...other }], ...over }),
    );

  /** The transistor of `gainFile` as a sheet of the older form. */
  const olderGain: SheetDoc = olderForm(
    notACircuit({
      title: 'gain',
      polarity: 'n',
      params: [],
      givens: { L: '5e-7', gm_id: '12', id: '2e-5', vds: '0.5' },
      equations: [],
      checks: [],
    }),
  );

  /** A second transistor, sized on the device that `binding` names. */
  const tailOn = (binding?: string, name = 'M2'): sheetFile.FileSized => ({
    name,
    type: 'n',
    ...(binding === undefined ? {} : { device: binding }),
    ...{ L: 5e-7, gm_id: 10, id: 2e-5, vds: 0.5 },
  });
  /** `gainFile` with more transistors beside its own. */
  const withParts = (...parts: sheetFile.FileSized[]): LinedSheet =>
    linesOfFile(gainFile(20, { transistors: [...gainFile(20).transistors!, ...parts] }));
  /** `gainFile` with one transistor that names its device. */
  const withTail = (binding: string): LinedSheet => withParts(tailOn(binding));

  /** The given tables presented as one child device named `nch_tail`. */
  const tailDevice = (...tables: DeviceTable[]): CharacterizedDevice =>
    soleDevice(tables.map((t) => ({ ...t, id: { ...t.id, device: 'nch_tail' } })));

  it('evaluates at the requested condition and reports the verdict of each of its points', () => {
    const run = runCondition(gainDoc(20), primary, key('tt', 85), noDevices);
    expect(run.state).toBe('evaluated');
    if (run.state !== 'evaluated') return;
    expect(run.key).toEqual(key('tt', 85));
    expect(run.design).toBe('sized');
    // No operating range declared: the one point is the design's own centre.
    expect(verdicts(run.points)).toEqual(['compliant']);
  });

  it('reports the two conditions differently when the characterizations differ', () => {
    // The demo model's intrinsic gain is closed-form. Its drain current and gm rise as
    // 1 + vds/VA with VA = VA_PER_L·L while gds stays put, so gm/gds = (gm/ID)·(VA + vds):
    // giving gm/ID = 12 at L = 0.5 µm and vds = 0.5 V gives 12 × (2.5 + 0.5) V = 36. The slow
    // condition's table carries a doubled gds column, halving that to 18 at the same sized point
    // — so a 20 V/V spec check must pass at tt and fail at ss, with no other difference between
    // the runs.
    expect(VA_PER_L * 0.5e-6).toBe(2.5);
    const slow = retag(scaleQuantities(dev, { gds: 2 }), 'ss', -40);
    const device = soleDevice([retag(dev, 'tt', 27), slow]);
    const doc = gainDoc(20);

    const fast = runCondition(doc, device, key('tt'), noDevices);
    const cold = runCondition(doc, device, key('ss', -40), noDevices);
    expect([fast.state, cold.state]).toEqual(['evaluated', 'evaluated']);
    if (fast.state !== 'evaluated' || cold.state !== 'evaluated') return;
    expect(verdicts(fast.points)).toEqual(['compliant']);
    expect(verdicts(cold.points)).toEqual(['non-compliant']);
    expect(cold.points[0].verdict?.failed.map((f) => [f.name, f.cause.kind])).toEqual([
      ['gain', 'fails'],
    ]);
    expect(fast.result.values.A / cold.result.values.A).toBeCloseTo(2, 6);
  });

  it('refuses a condition the primary device is not characterized at', () => {
    const run = runCondition(gainDoc(20), primary, key('ff'), noDevices);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['absent-condition']);
    expect(why(run)).toEqual([
      'The device nmos_demo has no table at ff\u00a0·\u00a027\u00a0°C, so the engine did not run this condition.',
      'Load a table of nmos_demo at ff\u00a0·\u00a027\u00a0°C.',
    ]);
    expect(run.result).toBeUndefined();
  });

  it('says beside every refusal what the engine assumes of the condition it names', () => {
    // The primary's tt@27 is a file that declared neither corner nor temperature.
    const device = soleDevice([
      retag(dev, 'tt', 27, { filled: ['corner', 'temp'] }),
      retag(dev, 'ss', -40),
    ]);
    const notes = [
      'The engine assumes 27\u00a0°C, because the table of nmos_demo states no temperature.',
      'The engine assumes the corner tt, because the table of nmos_demo states no corner.',
    ];
    // A child characterized only at ss@-40 has no table at tt.
    const child = tailDevice(retag(dev, 'ss', -40));
    const deviceOf = (b: string): CharacterizedDevice | undefined =>
      b === 'tail-binding' ? child : undefined;
    const doc = withTail('tail-binding');
    const at = runCondition(doc, device, key('tt'), deviceOf);
    expect(at.state).toBe('not-evaluated');
    if (at.state !== 'not-evaluated') return;
    const said = conditionIssueText(at.issues[0], at.key, device);
    expect(said.lines.map(lineText)[0]).toBe(
      'The device nch_tail has no table at tt\u00a0·\u00a027\u00a0°C, so the engine did not run this condition.',
    );
    expect(said.notes.map(lineText)).toEqual(notes);
    // Sized there, the design is not evaluated, so there is none to check at ss.
    const runs = runConditions(
      doc,
      device,
      [key('tt'), key('ss', -40)],
      deviceOf,
      undefined,
      key('tt'),
    );
    const held = runs.find((r) => sameCondition(r.key, key('ss', -40)));
    expect(held?.state).toBe('not-evaluated');
    if (held?.state !== 'not-evaluated') return;
    expect(why(held, 0, runs[0])).toEqual(['The design point is undetermined.']);
    const twice = soleDevice([
      retag(dev, 'tt', 27, { filled: ['temp'] }),
      retag(dev, 'tt', 27, { filled: ['temp'] }),
    ]);
    const dup = runCondition(gainDoc(20), twice, key('tt'), noDevices);
    expect(dup.state).toBe('not-evaluated');
    if (dup.state !== 'not-evaluated') return;
    const two = conditionIssueText(dup.issues[0], dup.key, twice);
    expect(two.lines.map(lineText)[0]).toBe(
      'More than one table of the device nmos_demo claims tt\u00a0·\u00a027\u00a0°C, so the engine did not run this condition.',
    );
    expect(two.notes.map(lineText)).toEqual(notes.slice(0, 1));
  });

  it('sizes around the sheet’s own device where more than one table claims the condition', () => {
    // The design's verdict is the engine's: undetermined, naming the device and its fix, and the
    // same as runSheet gives with no table and a resolver that says why.
    const ambiguous = soleDevice([retag(dev, 'tt'), retag(dev, 'tt'), retag(dev, 'tt')]);
    const run = runCondition(gainDoc(20), ambiguous, key('tt'), noDevices);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['ambiguous-condition', 'runtime-evaluation']);
    const why = Object.assign((): undefined => undefined, {
      ownDevice: { name: ambiguous.device, problem: 'ambiguous' as const },
    });
    const script = runSheet(gainDoc(20), undefined, why);
    expect(script.verdict?.verdict).toBe('undetermined');
    expect(run.result?.verdict).toEqual(script.verdict);
    expect(run.result?.items).toEqual(script.items);
    expect(run.points[0].verdict).toEqual(script.designPoint);
    expect(verdictText(script.verdict!).map(lineText)).toEqual([
      `The verdict is undetermined, because more than one table of the device ${ambiguous.device} claims this condition, and transistor M1 is sized on it. Remove all but one of them.`,
    ]);
    expect(script.warnings.map((w) => w.message)).toContain(
      `More than one table of the device ${ambiguous.device} claims this condition. Remove all but one of them.`,
    );
    // The aggregate reads the engine's verdict, not a refusal.
    expect(aggregateConditionRuns([run]).verdict?.verdict).toBe('undetermined');

    // A block on the sheet's own table, and one bound to the sheet's device by a binding the
    // lookup names: one device, one clause, naming both with the sheet.
    const shared = withParts(tailOn(undefined, 'M2'), tailOn('own-binding', 'M3'));
    const lookup = Object.assign((b: string) => (b === 'own-binding' ? ambiguous : undefined), {
      nameOf: (b: string) => (b === 'own-binding' ? 'nmos_demo · pdkA' : b),
    });
    const sharedRun = runCondition(shared, ambiguous, key('tt'), lookup);
    expect(verdictText(sharedRun.result!.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because more than one table of the device nmos_demo · pdkA claims this condition, and transistors M1, M2 and M3 are sized on it. Remove all but one of them.',
    ]);

    // A sheet with no device of its own, sized through a block on a device that is loaded, does
    // not read its own device: the run is complete, and reads the design's own verdict.
    const child = tailDevice(retag(dev, 'tt'));
    const noOwn = linesOfFile({
      ...oneTransistor({}),
      transistors: [tailOn('tail-binding')],
    });
    const through = runCondition(noOwn, ambiguous, key('tt'), (b) =>
      b === 'tail-binding' ? child : undefined,
    );
    expect(through.state).toBe('evaluated');
    expect(verdicts(through.points)).toEqual(['compliant']);
    // A checked condition is still refused while the sheet's device cannot project there.
    const both = soleDevice([retag(dev, 'tt'), retag(dev, 'tt', 85), retag(dev, 'tt', 85)]);
    const [, held] = runConditions(
      gainDoc(20),
      both,
      [key('tt'), key('tt', 85)],
      noDevices,
      undefined,
      key('tt'),
    );
    expect(held.state === 'not-evaluated' && held.result).toBeUndefined();
  });

  it('projects every named child to the run’s condition, never to the child’s own nominal', () => {
    // The child device is characterized ONLY at tt@85 — its own nominal. A tt@27 run that
    // silently used it would report a verdict for a chip that was never at one temperature.
    const child = tailDevice(retag(dev, 'tt', 85));
    const doc = withTail('tail-binding');
    const deviceOf = (b: string): CharacterizedDevice | undefined =>
      b === 'tail-binding' ? child : undefined;

    const mixed = runCondition(doc, primary, key('tt', 27), deviceOf);
    expect(mixed.state).toBe('not-evaluated');
    if (mixed.state !== 'not-evaluated') return;
    // The design is still sized, around the block: the engine withholds it and says why, and the
    // issue names the device to load at this condition.
    expect(mixed.issues.map((i) => i.kind)).toEqual(['absent-condition', 'runtime-evaluation']);
    expect(mixed.result?.verdict?.verdict).toBe('undetermined');
    expect(mixed.issues[0]).toMatchObject({
      kind: 'absent-condition',
      device: 'nch_tail',
      missing: 'condition',
      block: 'M2',
    });

    // Loaded, but with no table here: the verdict says so, and names that condition's fix.
    expect(verdictText(mixed.result!.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because the device nch_tail has no table at this condition, and transistor M2 is sized on it. Load a table of nch_tail at this condition.',
    ]);
    // A lookup that names its bindings names the device so, here as in the preflight.
    const named = Object.assign(deviceOf, { nameOf: () => 'nch_tail · pdkA' });
    expect(projectingResolver(named, key('tt', 27)).nameOf?.('tail-binding')).toBe(
      'nch_tail · pdkA',
    );

    // At the condition both are characterized at, the same sheet runs.
    expect(runCondition(doc, primary, key('tt', 85), deviceOf).state).toBe('evaluated');
  });

  it('sizes a design whose block names a device that is not loaded, as runSheet does', () => {
    // The design's verdict is one of the four: undetermined, for the engine's own reason, with the
    // same items and centre as runSheet gives for the same sheet with that device missing. The
    // run also names the device to load. A checked condition has no design of its own to read, so it
    // is still refused, and reads as not calculated.
    const doc = withTail('tail-binding');
    const sizedAt = key('tt', 27);
    const runs = runConditions(
      doc,
      primary,
      [sizedAt, key('tt', 85)],
      noDevices,
      undefined,
      sizedAt,
    );
    const script = runSheet(doc, valuesOf(tableAt(primary, sizedAt, undefined)), noDevices);
    expect(script.verdict?.verdict).toBe('undetermined');

    const [sized, held] = runs;
    expect(sized.design).toBe('sized');
    expect(sized.state).toBe('not-evaluated');
    if (sized.state !== 'not-evaluated') return;
    expect(sized.result?.verdict).toEqual(script.verdict);
    expect(sized.result?.items).toEqual(script.items);
    expect(sized.points[0].verdict).toEqual(script.designPoint);
    expect(sized.issues[0]).toMatchObject({
      kind: 'absent-condition',
      device: 'tail-binding',
      missing: 'device',
      block: 'M2',
    });
    const agg = aggregateConditionRuns(runs);
    // The design complies nowhere that is known: its own point is undetermined, and the engine did
    // not calculate the other condition.
    expect(agg.verdict).toEqual({
      verdict: 'undetermined',
      decidedBy: [{ key: sized.key }, { key: held.key }],
    });

    expect(held.design).toBe('checked');
    expect(held.state === 'not-evaluated' && held.result).toBeUndefined();
    expect(held.points[0].verdict).toBeUndefined();

    // Two blocks naming the one missing device: one issue, naming both blocks.
    const twice = withParts(tailOn('tail-binding'), tailOn('tail-binding', 'M3'));
    // A missing device beside a child that two tables claim: both are blocks the engine sizes
    // around, so the design is still sized, and the verdict names the fix of each.
    const ambiguous = tailDevice(retag(dev, 'tt'), retag(dev, 'tt'));
    const mixedDoc = withParts(tailOn('tail-binding'), tailOn('two-tables', 'M3'));
    const mixedLookup = (b: string) => (b === 'two-tables' ? ambiguous : undefined);
    const mixed = runCondition(mixedDoc, primary, sizedAt, mixedLookup);
    expect(mixed.state === 'not-evaluated' && mixed.issues.slice(0, 2).map((i) => i.kind)).toEqual([
      'absent-condition',
      'ambiguous-condition',
    ]);
    const mixedScript = runSheet(
      mixedDoc,
      valuesOf(tableAt(primary, sizedAt, undefined)),
      projectingResolver(mixedLookup, sizedAt),
    );
    expect(mixed.state === 'not-evaluated' && mixed.result?.verdict).toEqual(mixedScript.verdict);
    expect(verdictText(mixedScript.verdict!, [], { lead: false }).map(lineText)).toEqual([
      'No table of tail-binding is loaded, and transistor M2 is sized on it. Load a table of tail-binding.',
      'More than one table of the device nch_tail claims this condition, and transistor M3 is sized on it. Remove all but one of them.',
    ]);

    const both = runCondition(twice, primary, sizedAt, noDevices);
    expect(
      both.state === 'not-evaluated' && both.issues.filter((i) => i.kind === 'absent-condition'),
    ).toMatchObject([{ block: 'M2', blocks: ['M2', 'M3'] }]);
  });

  it('names the table to load once, and withholds what follows from the blocks sized on it', () => {
    // The parent reads an output of the block. With the block's device missing, that output is
    // withheld on the block, so no finding downstream names a fix of its own ("Define …"): the
    // verdict says once which table to load and which blocks it sizes.
    const reading = linesOfFile(
      gainFile(20, {
        transistors: [
          ...gainFile(20).transistors!,
          tailOn('tail-binding'),
          tailOn('tail-binding', 'M3'),
        ],
        equations: [...gainFile(20).equations!, { name: 'g_tail', expr: 'M2.gm + M3.gm' }],
      }),
    );
    const res = runSheet(reading, valuesOf(tableAt(primary, key('tt', 27), undefined)), noDevices);
    expect(res.verdict?.verdict).toBe('undetermined');
    const text = verdictText(res.verdict!).map(lineText);
    expect(text).toEqual([
      'The verdict is undetermined, because no table of tail-binding is loaded, and transistors M2 and M3 are sized on it. Load a table of tail-binding.',
    ]);
    // A resolver that names the binding names it so here too.
    const said = verdictText(
      runSheet(
        reading,
        valuesOf(tableAt(primary, key('tt', 27), undefined)),
        Object.assign((): undefined => undefined, { nameOf: () => 'pmos_demo · demo_c' }),
      ).verdict!,
      [],
      { lead: false },
    ).map(lineText);
    expect(said).toEqual([
      'No table of pmos_demo · demo_c is loaded, and transistors M2 and M3 are sized on it. Load a table of pmos_demo · demo_c.',
    ]);
    // The equation that reads the block is withheld on it, not a name the sheet does not define.
    const g = res.items?.find((i) => i.name === 'g_tail');
    expect(g?.status).toBe('withheld');
  });

  it('refuses a child device that is ambiguous at the run’s condition, naming the block', () => {
    const child = tailDevice(retag(dev, 'tt'), retag(dev, 'tt'));
    const run = runCondition(withTail('tail-binding'), primary, key('tt'), () => child);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    // The design is sized around the block, as runSheet sizes it on the same resolver; the issue
    // stays on the run, naming the block.
    expect(run.issues.map((i) => i.kind)).toEqual(['ambiguous-condition', 'runtime-evaluation']);
    expect(run.issues[0]).toMatchObject({ device: 'nch_tail', block: 'M2' });
    const script = runSheet(
      withTail('tail-binding'),
      valuesOf(tableAt(primary, key('tt'), undefined)),
      projectingResolver(() => child, key('tt')),
    );
    expect(run.result?.verdict).toEqual(script.verdict);
    expect(run.result?.items).toEqual(script.items);
    expect(run.points[0].verdict).toEqual(script.designPoint);
    expect(verdictText(script.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because more than one table of the device nch_tail claims this condition, and transistor M2 is sized on it. Remove all but one of them.',
    ]);
    // A checked condition where the child is ambiguous too is still refused, with no result.
    const both = tailDevice(
      retag(dev, 'tt'),
      retag(dev, 'tt'),
      retag(dev, 'tt', 85),
      retag(dev, 'tt', 85),
    );
    const [, held] = runConditions(
      withTail('tail-binding'),
      primary,
      [key('tt'), key('tt', 85)],
      () => both,
      undefined,
      key('tt'),
    );
    expect(held.state === 'not-evaluated' && held.result).toBeUndefined();
    expect(held.state === 'not-evaluated' && held.issues.map((i) => i.kind)).toContain(
      'ambiguous-condition',
    );
  });

  it('says more than one table, not a count, where three tables of a child claim the condition', () => {
    const three = tailDevice(retag(dev, 'tt'), retag(dev, 'tt'), retag(dev, 'tt'));
    const res = runSheet(
      withTail('tail-binding'),
      valuesOf(tableAt(primary, key('tt'), undefined)),
      projectingResolver(() => three, key('tt')),
    );
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because more than one table of the device nch_tail claims this condition, and transistor M2 is sized on it. Remove all but one of them.',
    ]);
    expect(res.warnings.map((w) => w.message)).toContain(
      'Transistor M2 is not calculated, because more than one table of the device nch_tail claims this condition. Remove all but one of them.',
    );
    const run = runCondition(withTail('tail-binding'), primary, key('tt'), () => three);
    expect(run.result?.verdict).toEqual(res.verdict);
  });

  it('sizes around a child device whose tables do not sweep the same axes, as runSheet does', () => {
    const child = soleDevice(
      [
        table({ axes: { vgs: [0, 0.1, 0.2] } }),
        table({ corner: 'ss', temp: -40, axes: { vgs: [0, 0.1, 0.2], vds: [0, 0.9] } }),
      ].map((t) => ({ ...t, id: { ...t.id, device: 'nch_tail' } })),
    );
    const run = runCondition(withTail('tail-binding'), primary, key('tt'), () => child);
    expect(run.state === 'not-evaluated' && run.issues.map((i) => i.kind)).toEqual([
      'incompatible-table',
      'runtime-evaluation',
    ]);
    const script = runSheet(
      withTail('tail-binding'),
      valuesOf(tableAt(primary, key('tt'), undefined)),
      projectingResolver(() => child, key('tt')),
    );
    expect(script.verdict?.verdict).toBe('undetermined');
    expect(run.result?.verdict).toEqual(script.verdict);
    expect(run.result?.items).toEqual(script.items);
    expect(run.points[0].verdict).toEqual(script.designPoint);
    expect(verdictText(script.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because the tables of the device nch_tail do not sweep the same axes, and transistor M2 is sized on it. Load tables of nch_tail that sweep the same axes.',
    ]);
    // A checked condition is still refused while the child cannot project there.
    const [, held] = runConditions(
      withTail('tail-binding'),
      primary,
      [key('tt'), key('tt', 85)],
      () => child,
      undefined,
      key('tt'),
    );
    expect(held.state === 'not-evaluated' && held.result).toBeUndefined();
  });

  it('lists every missing device in one refusal, not only the first', () => {
    // Neither the primary nor the child is characterized at ff. A refusal that stopped at the
    // first hole would send the user importing tables one round trip at a time.
    const child = tailDevice(retag(dev, 'ss', -40));
    const run = runCondition(withTail('tail-binding'), primary, key('ff'), () => child);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['absent-condition', 'absent-condition']);
    expect(new Set(run.issues.map((i) => ('device' in i ? i.device : undefined))).size).toBe(2);
  });

  it('refuses a device whose members do not sweep the same axes, at every condition', () => {
    // Which member is wrongly grouped is unknowable from the data, so the refusal is
    // device-wide rather than scoped to the oddly-shaped member's own condition — the run
    // here asks for tt, whose table is the ordinary one.
    const device = soleDevice([
      table({ axes: { vgs: [0, 0.1, 0.2] } }),
      table({ corner: 'ss', temp: -40, axes: { vgs: [0, 0.1, 0.2], vds: [0, 0.9] } }),
    ]);
    const run = runCondition(gainDoc(20), device, key('tt'), noDevices);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['incompatible-table', 'runtime-evaluation']);
    // The design is sized around the sheet's own device, as runSheet does when told why.
    const why = Object.assign((): undefined => undefined, {
      ownDevice: { name: device.device, problem: 'incompatible' as const },
    });
    const script = runSheet(gainDoc(20), undefined, why);
    expect(run.result?.verdict).toEqual(script.verdict);
    expect(run.result?.items).toEqual(script.items);
    expect(verdictText(script.verdict!).map(lineText)).toEqual([
      `The verdict is undetermined, because the tables of the device ${device.device} do not sweep the same axes, and transistor M1 is sized on it. Load tables of ${device.device} that sweep the same axes.`,
    ]);
  });

  it('screens a condition on the same grounds without evaluating it', () => {
    // What a search asks before spending an evaluation. It must answer with the run's own
    // refusals — the PRIMARY device's included, which is the ground a hand-written child-only
    // walk drops: a device whose members sweep different axes would then be searched and
    // ranked, and refused afterwards by every panel that tried to evaluate it.
    const mixed = soleDevice([
      table({ axes: { vgs: [0, 0.1, 0.2] } }),
      table({ corner: 'ss', temp: -40, axes: { vgs: [0, 0.1, 0.2], vds: [0, 0.9] } }),
    ]);
    const screened = preflightCondition(gainDoc(20), mixed, key('tt'), noDevices);
    expect(screened.issues.map((i) => i.kind)).toEqual(['incompatible-table']);
    expect(screened.primary).toBeUndefined();

    // A named child nothing answers to, reported in the run's words rather than the caller's.
    const missing = preflightCondition(withTail('tail-binding'), primary, key('tt'), noDevices);
    expect(missing.issues.map((i) => i.kind)).toEqual(['absent-condition']);
    const [notLoaded] = missing.issues;
    const text = (nameOf?: BindingNamer): string =>
      lineText(conditionIssueText(notLoaded, key('tt'), primary, undefined, nameOf).lines[0]);
    expect(text()).toBe(
      'Transistor M2 names the device tail-binding, and no table of tail-binding is loaded.',
    );
    // In a sheet file, a transistor names it.
    const M2 = { name: 'M2', type: 'n', device: 'tail', L: 1e-6, id: 2e-5, gm_id: 12, vds: 0.8 };
    const { lines } = sheetFile.readSheet({ formatVersion: 3, title: 'one', transistors: [M2] });
    const { issues } = preflightCondition(lines!, primary, key('tt'), noDevices);
    expect(lineText(conditionIssueText(issues[0], key('tt'), primary).lines[0])).toBe(
      'Transistor M2 names the device tail, and no table of tail is loaded.',
    );
    // A lookup that says how it names a binding gives the text those words; the issue carries the
    // binding as stored, for a caller that matches on it.
    const namedLookup = Object.assign((): undefined => undefined, {
      nameOf: (b: string) => `the ${b} device`,
    });
    expect(text(namedLookup.nameOf)).toBe(
      'Transistor M2 names the device the tail-binding device, and no table of the tail-binding device is loaded.',
    );
    const named = preflightCondition(withTail('tail-binding'), primary, key('tt'), namedLookup);
    expect(named.issues).toEqual(missing.issues);
    // A whole run carries the same issue, so the words do not depend on which path refused it.
    const run = runCondition(withTail('tail-binding'), primary, key('tt'), namedLookup);
    expect(run.state === 'not-evaluated' && run.issues[0]).toEqual(notLoaded);
    // The table resolver built from the lookup names a binding the same way, for the evaluator's
    // own message about a block device that has no table; without a namer it has none.
    expect(projectingResolver(namedLookup, key('tt')).nameOf?.('x')).toBe('the x device');
    expect(projectingResolver(noDevices, key('tt')).nameOf?.('x')).toBe('x');

    // Nothing in the way: the primary's table at the condition comes back, and no evaluation
    // has happened.
    const clear = preflightCondition(gainDoc(20), primary, key('tt', 85), noDevices);
    expect(clear.issues).toEqual([]);
    expect(conditionOf(clear.primary!.id).temp).toBe(85);
  });

  it('refuses a condition with a dimension one bound device does not have, naming it', () => {
    // The primary is characterized at a supply; the child is not, so its table's condition has
    // no supply and cannot answer for one.
    const atSupply: CharacterizedDevice = soleDevice([
      { ...dev, id: { device: dev.id.device, condition: { corner: 'tt', temp: 27, vdd: 1.8 } } },
    ]);
    const child = tailDevice(retag(dev, 'tt', 27));
    const run = preflightCondition(
      withTail('tail-binding'),
      atSupply,
      { corner: 'tt', temp: 27, vdd: 1.8 },
      () => child,
    );
    expect(run.primary).toBeDefined();
    expect(run.issues.map((i) => i.kind)).toEqual(['absent-condition']);
    expect(run.issues[0]).toMatchObject({ device: 'nch_tail', missing: 'condition' });
  });

  // --- one design across a set of conditions --------------------------------------------

  /** A second characterization with half the drain current and half the transconductance at
   *  every gate voltage: gm/ID is unchanged point for point, the current density is halved. */
  const weak = (): DeviceTable => retag(scaleQuantities(dev, { id: 0.5, gm: 0.5 }), 'ss', -40);
  const twoCorners = (): CharacterizedDevice => soleDevice([retag(dev, 'tt', 27), weak()]);
  /** A run's whole answer apart from the numbers: state, verdicts, and any refusals. */
  const verdict = (r: ConditionRun): unknown =>
    r.state === 'evaluated' ? [r.state, r.key, r.points] : [r.state, r.key, r.issues, r.points];

  it('sizes the design at the base condition exactly as a single run does', () => {
    // The set shares the single run's state machine for the condition the design is sized at;
    // only what does not depend on the condition is lifted out of the loop.
    const device = twoCorners();
    const [base] = runConditions(
      gainDoc(20),
      device,
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const alone = runCondition(gainDoc(20), device, key('tt'), noDevices);
    expect(verdict(base)).toEqual(verdict(alone));
    expect(base.result?.warnings).toEqual(alone.result?.warnings);
    expect(base.state === 'evaluated' && base.design).toBe('sized');
  });

  it('holds that design at another condition instead of sizing a second one', () => {
    // The sheet asks for gm/ID = 12 at 20 µA. At the weak condition every gate voltage carries
    // half the current density at the same gm/ID, so a design sized THERE lands on the same gate
    // voltage with twice the width. The design sized at tt has the tt width; held at the weak
    // condition it must pull twice the density out of the weak table, which takes a higher gate
    // voltage and so a lower gm/ID. Same transistor, different operating point.
    const device = twoCorners();
    const doc = sheetFile.readSheet(
      gainFile(0, { equations: [{ name: 'eff', expr: 'M1.gm_id' }] }),
    ).lines!;
    const [tt, ss] = runConditions(
      doc,
      device,
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const resized = runCondition(doc, device, key('ss', -40), noDevices);
    expect([tt.state, ss.state, resized.state]).toEqual(['evaluated', 'evaluated', 'evaluated']);
    if (tt.state !== 'evaluated' || ss.state !== 'evaluated' || resized.state !== 'evaluated')
      return;
    const [wTt, wHeld, wResized] = [tt, ss, resized].map((r) => m1Of(r.result).sizing!.W);
    expect(wResized / wTt).toBeCloseTo(2, 6); // what a per-condition re-size would have built
    expect(m1Of(resized.result).sizing!.vgs).toBeCloseTo(m1Of(tt.result).sizing!.vgs, 9);
    expect(ss.design).toBe('checked');
    expect(wHeld).toBe(wTt); // to the last bit: this is the tt transistor
    expect(m1Of(ss.result).sizing!.id).toBe(m1Of(tt.result).sizing!.id); // the authored current, unchanged
    expect(m1Of(ss.result).sizing!.vgs).toBeGreaterThan(m1Of(tt.result).sizing!.vgs);
    expect(tt.result.values.eff).toBeCloseTo(12, 9);
    expect(ss.result.values.eff).toBeLessThan(12);
    // The sheet's gain check reads A, which no equation here defines: every number is there, so
    // each run is complete, and the check that could not be evaluated leaves the verdict
    // undetermined.
    expect([tt, ss, resized].map((r) => verdicts(r.points))).toEqual([
      ['undetermined'],
      ['undetermined'],
      ['undetermined'],
    ]);
    expect(tt.points[0].verdict?.failed.map((f) => [f.name, f.cause.kind])).toEqual([
      ['gain', 'cannot-evaluate'],
    ]);
  });

  it('holds a gate on a shared node at another condition, and solves the current it balances', () => {
    // An inverter's two halves: the NMOS sized from a typed bias and gm/ID = 12, the PMOS given
    // that current and the gate voltage the supply leaves. At the slow condition the NMOS's
    // threshold sits 40 mV higher and the PMOS's 20 mV lower. Held there, the design keeps its
    // supply: both gates stay on one node, the bias carries the `hold` that balances the two
    // currents, and the input level moves to where they agree. The supply is twice the demo's
    // gate voltage at gm/ID = 12 and the output half of it, so both halves are the same device at
    // the design point and the balance sits at V_in = (VDD + 0.04 + 0.02)/2 in closed form.
    const V0 = 0.567023; // the demo at gm/ID = 12, L = 0.5\u00a0µm, body grounded
    const VDD = 2 * V0;
    const slower = (t: DeviceTable, dv: number): DeviceTable => {
      const axisNames = new Set(t.grid.axes.map((a) => a.name));
      const axes = t.grid.axes.map((a) =>
        a.name === 'vgs' ? { name: a.name, values: a.values.map((v) => v + dv) } : a,
      );
      const quantities = new Map([...t.grid.quantities].filter(([k]) => !axisNames.has(k)));
      return retag({ ...t, grid: makeGrid(axes, quantities) }, 'ss');
    };
    const pmos: DeviceTable = {
      ...dev,
      id: { ...dev.id, device: 'pmos_demo' },
      meta: { ...dev.meta, polarity: { device: 'p', signedInput: false } },
    };
    const nDevice = soleDevice([retag(dev, 'tt'), slower(dev, 0.04)]);
    const pDevice = soleDevice([retag(pmos, 'tt'), slower(pmos, -0.02)]);
    const half = (title: string, givens: SheetDoc['givens']): SheetDoc =>
      olderForm({
        title,
        polarity: title === 'p' ? 'p' : 'n',
        params: [
          { name: 'I_d', value: 2e-5, unit: 'A' },
          { name: 'vgs_d', value: 0.5, unit: 'V' },
          { name: 'vds_d', value: 0.5, unit: 'V' },
        ],
        givens,
        equations: [],
        checks: [],
        provides: ['vgs', 'id'],
      });
    const doc = olderForm(
      notACircuit({
        title: 'inverter',
        polarity: 'n',
        params: [
          { name: 'VDD', value: VDD, unit: 'V', class: 'independent' },
          { name: 'V_out', value: V0, unit: 'V', class: 'independent' },
          { name: 'I_bias', value: 2e-5, min: 2e-6, max: 2e-4, unit: 'A', hold: 'I_bias - p__id' },
        ],
        blocks: [
          {
            name: 'n',
            doc: half('n', { L: '5e-7', id: 'I_d', gm_id: '12', vds: 'vds_d' }),
            params: { I_d: 'I_bias', vds_d: 'V_out' },
          },
          {
            name: 'p',
            device: 'pmos',
            doc: half('p', { L: '5e-7', id: 'I_d', vgs: 'vgs_d', vds: 'vds_d' }),
            params: { I_d: 'n__id', vgs_d: 'VDD - n__vgs', vds_d: 'VDD - V_out' },
          },
        ],
        equations: [{ name: 'V_in', expr: 'n__vgs', unit: 'V' }],
        checks: [],
      }),
    );
    const [tt, ss] = runConditions(
      doc,
      nDevice,
      [key('tt'), key('ss')],
      (b) => (b === 'pmos' ? pDevice : undefined),
      undefined,
      key('tt'),
    );
    expect([tt.state, ss.state]).toEqual(['evaluated', 'evaluated']);
    if (tt.state !== 'evaluated' || ss.state !== 'evaluated') return;
    expect(ss.design).toBe('checked');
    expect(ss.points[0].verdict?.verdict).toBe('compliant');
    const v = ss.result.values;
    expect(v.n__vgs + v.p__vgs).toBeCloseTo(VDD, 12);
    expect(Math.abs(v.n__id - v.p__id) / v.n__id).toBeLessThan(1e-5);
    expect(v.V_in).toBeCloseTo((VDD + 0.04 + 0.02) / 2, 3);
    expect(v.I_bias).toBe(v.n__id);
    expect(v.I_bias).toBeLessThan(tt.result.values.I_bias);
  });

  it('answers at the base first, even when the base is not one of the conditions asked about', () => {
    // Feasibility is the base condition's verdict, so its run is part of every answer: asked
    // about ss alone with tt as the base, the set is tt (sized) and then ss (held).
    const device = twoCorners();
    const doc = gainDoc(0);
    const runs = runConditions(doc, device, [key('ss', -40)], noDevices, undefined, key('tt'));
    expect(runs.map((r) => [r.key, r.design])).toEqual([
      [key('tt'), 'sized'],
      [key('ss', -40), 'checked'],
    ]);
    const tt = runCondition(doc, device, key('tt'), noDevices);
    expect(runs[0]).toEqual(tt);
    expect(m1Of(runs[1].result!).sizing!.W).toBe(m1Of(tt.result!).sizing!.W);
  });

  it('takes a single condition as its own base', () => {
    const [only] = runConditions(gainDoc(20), twoCorners(), [key('ss', -40)], noDevices);
    expect(only.state === 'evaluated' && only.design).toBe('sized');
  });

  it('declines a set of conditions when nothing says where the design is sized', () => {
    const runs = runConditions(gainDoc(20), twoCorners(), [key('tt'), key('ss', -40)], noDevices);
    expect(runs.map((r) => r.state)).toEqual(['not-evaluated', 'not-evaluated']);
    for (const r of runs)
      expect(r.state === 'not-evaluated' && r.issues.map((i) => i.kind)).toEqual(['no-design']);
  });

  it('has nothing to hold when the base condition does not evaluate', () => {
    // ff is not characterized: the base is refused for its own reason, and the other condition
    // is told there is no design — never evaluated on its own as if it were one.
    const [ff, ss] = runConditions(
      gainDoc(20),
      twoCorners(),
      [key('ff'), key('ss', -40)],
      noDevices,
      undefined,
      key('ff'),
    );
    expect(ff.state === 'not-evaluated' && ff.issues.map((i) => i.kind)).toEqual([
      'absent-condition',
    ]);
    expect(ss.state === 'not-evaluated' && ss.issues.map((i) => i.kind)).toEqual(['no-design']);
    expect(ss.result).toBeUndefined();
  });

  it('reports what is wrong with a condition itself ahead of there being no design', () => {
    // The base (ff) is not characterized, so nothing can be held anywhere. But xx is not
    // characterized either, and that is the more useful thing to say about xx: importing the
    // missing table is its fix, whatever happens at the base.
    const [ff, ss, xx] = runConditions(
      gainDoc(20),
      twoCorners(),
      [key('ss', -40), key('xx')],
      noDevices,
      undefined,
      key('ff'),
    );
    expect(ff.design).toBe('sized');
    expect(ff.state === 'not-evaluated' && ff.issues.map((i) => i.kind)).toEqual([
      'absent-condition',
    ]);
    expect(ss.state === 'not-evaluated' && ss.issues.map((i) => i.kind)).toEqual(['no-design']);
    expect(xx.state === 'not-evaluated' && xx.issues.map((i) => i.kind)).toEqual([
      'absent-condition',
    ]);
    // None of the three was asked anything: no table, or no design to hold.
    expect([ff, ss, xx].flatMap((r) => r.points.map((p) => p.verdict?.verdict))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('names the transistors whose current is held as an ideal source', () => {
    // Bound by gm and gm/ID, the sheet never says where the current comes from, so holding the
    // design holds the current the base run arrived at. Bound by an authored current, it does.
    const device = twoCorners();
    const derived = linesOfFile(
      gainFile(0, {
        ports: ['in', 'out'],
        imposed: { in: 'find', out: 0.5 },
        transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 'L', gm_id: 12, gm: 2.4e-4 }],
      }),
    );
    const run = (doc: LinedSheet): ConditionRun =>
      runConditions(doc, device, [key('ss', -40)], noDevices, undefined, key('tt'))[1];
    const a = run(derived);
    const b = run(gainDoc(0));
    expect(a.state === 'evaluated' && a.assumedSource).toEqual(['M1']);
    expect(b.state === 'evaluated' && b.assumedSource).toBeUndefined();
  });

  it('says, once per ideal bias, that a checked condition keeps that gate at its design-point value', () => {
    // The cascode example holds its cascode's gate (the node under it plus its gate-source
    // voltage). At the condition it is sized at nothing is held, so nothing is said; at the other
    // condition the gate stays at the base run's value where a real bias branch would move it,
    // and the run says so, once.
    const quad = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.05 },
      vsb: { min: 0, max: 0.4, step: 0.05 },
    });
    const device = soleDevice([
      retag(quad, 'tt', 27),
      retag(scaleQuantities(quad, { id: 0.8, gm: 0.8 }), 'ss', -40),
    ]);
    const cascode = EXAMPLES.find((d) => d.title === 'NMOS cascode (gain-boosted output)')!;
    const [tt, ss] = runConditions(
      cascode,
      device,
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const notes = (r: ConditionRun): string[] =>
      (r.result?.warnings ?? []).filter((w) => w.rule === 'sheet-ideal-bias').map((w) => w.message);
    expect(tt.state === 'evaluated' && tt.design).toBe('sized');
    expect(notes(tt)).toEqual([]);
    expect(ss.state === 'evaluated' && ss.design).toBe('checked');
    const gate = tt.result!.holdValues!.V_x;
    expect(notes(ss)).toEqual([
      `the gate of this sheet's own device has an ideal bias at its design-point value, ` +
        `${quantityText(gate, 'V', 4)} (the hold of "V_x", V_x + vgs) — a real bias branch ` +
        `would move it with the corner or condition, so the figures at this point are approximate`,
    ]);
  });

  it('declines to hold a design that rests on an assumed voltage', () => {
    // V_d is classed assumed and feeds the device's sizing. At the base that is reported with
    // the result; at another condition the typed value would be held as if it were hardware, so
    // the question is declined by name. Classed independent, the same sheet is held and answered.
    const withDrain = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
    const device = soleDevice([retag(withDrain, 'tt', 27), retag(withDrain, 'tt', 85)]);
    const drained = (cls: 'assumed' | 'independent'): SheetDoc =>
      olderForm({
        ...olderGain,
        params: [{ name: 'V_d', value: 0.6, unit: 'V', class: cls }],
        givens: { ...olderGain.givens!, vds: 'V_d' },
      });
    const ask = (cls: 'assumed' | 'independent'): ConditionRun[] =>
      runConditions(
        drained(cls),
        device,
        [key('tt', 27), key('tt', 85)],
        noDevices,
        undefined,
        key('tt', 27),
      );

    const [base, other] = ask('assumed');
    expect(base.state).toBe('evaluated');
    expect(base.result?.assumptions).toEqual(['V_d']);
    // The run is complete, since an assumed level leaves its number in place; the design it gives
    // is not determined, so the verdict is undetermined, with the assumed level as its cause.
    expect(verdicts(base.points)).toEqual(['undetermined']);
    expect(
      base.points[0].verdict?.failed.map((f) => [
        f.name,
        f.cause.kind,
        (f.cause.data as { why?: string }).why,
      ]),
    ).toEqual([['V_d', 'not-determined', 'assumed-level']]);
    expect(verdicts(other.points)).toEqual([undefined]);
    expect(other.state === 'not-evaluated' && other.issues.map((i) => i.kind)).toEqual([
      'assumed-level',
    ]);
    expect(why(other)).toEqual([
      'The engine does not check the sized design at tt\u00a0·\u00a085\u00a0°C, because V_d is marked assumed.',
      'Write the relation that sets V_d, or mark it independent where nothing on the sheet sets it.',
    ]);

    // The design point is the one undetermined result, and the other condition waits for it.
    const fenced = aggregateConditionRuns([base, other]);
    expect(fenced.verdict?.verdict).toBe('undetermined');
    expect(fenced.checkedPoints).toEqual(checked({ undetermined: 1, notCalculated: 1 }));
    expect(why(base).join(' ')).toContain('V_d');

    expect(ask('independent').map((r) => r.state === 'evaluated' && r.design)).toEqual([
      'sized',
      'checked',
    ]);
    expect(evaluateSheet(drained('assumed'), withDrain).assumptions).toBeUndefined();
  });

  it('gives no answer where a held device would need a gate voltage past its table', () => {
    // Sized at gm/ID = 4 for 20 µA, the device sits near the top of its swept gate-voltage
    // range. At a condition where every gate voltage carries a quarter of the current, no
    // characterized gate voltage reaches 20 µA at that width (the table tops out near 12 µA).
    // The table does not show the transistor fails there — only that it stops short — so the
    // point is a read beyond the table: no answer, with the record of what was asked. Biased that
    // hard, the device is in triode at 0.5 V, which this design allows.
    const quarter = retag(scaleQuantities(dev, { id: 0.25, gm: 0.25 }), 'ss', -40);
    const doc = gainWith({ gm_id: 4, region: 'none' });
    const [tt, ss] = runConditions(
      doc,
      soleDevice([retag(dev, 'tt', 27), quarter]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    expect(tt.state).toBe('evaluated');
    // The run produced no usable numbers, so it is not shown as evaluated — and its one point
    // still carries the verdict.
    expect(ss.state).toBe('not-evaluated');
    expect(ss.points).toHaveLength(1);
    expect(ss.points[0].verdict?.verdict).toBe('undetermined');
    expect(why(ss).join(' ')).toMatch(
      /^Transistor M1 is outside its table\. Transistor M1 asks for a drain current of 20\u00a0µA\. The table holds drain currents from /,
    );
    expect(ss.points[0].outside?.map((r) => [r.device, r.quantity])).toEqual([['M1', 'id']]);
    expect(aggregateConditionRuns([tt, ss]).checkedPoints).toEqual(
      checked({ compliant: 1, undetermined: 1 }),
    );
  });

  it("gives no answer at a condition whose table was taken at one drain voltage, not the design's", () => {
    // Both conditions carry a vds column holding a single value, so they sweep the same axes
    // and are one device. The nominal one was taken at 0.9 V, where the design sits: it is
    // sized there with nothing to say. The other was taken at 0.6 V, so the held device has no
    // table to be read from — refused, which at a compliance point is no answer, not a failure.
    const takenAt = (vds: number): DeviceTable =>
      generateDemoDevice({ vds: { min: vds, max: vds, step: 0.1 } });
    expect(takenAt(0.6).grid.axes.map((a) => a.values.length)).toEqual([4, 1, 121]);
    const doc = gainWith({ vds: 0.9 });
    const runs = runConditions(
      doc,
      soleDevice([retag(takenAt(0.9), 'tt', 27), retag(takenAt(0.6), 'ss', -40)]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const [tt, ss] = runs;
    expect(tt.state === 'evaluated' && tt.design).toBe('sized');
    expect(tt.result?.warnings).toEqual([]);
    expect(verdicts(tt.points)).toEqual(['compliant']);

    expect(ss.state).toBe('not-evaluated');
    expect(ss.design).toBe('checked');
    expect(ss.points).toHaveLength(1);
    expect(ss.points[0].verdict?.verdict).toBe('undetermined');
    expect(why(ss).join(' ')).toBe(
      'Transistor M1 cannot be sized. The table holds only one drain-source voltage, ' +
        '0.6\u00a0V. The sheet asks for a drain-source voltage of 0.9\u00a0V. Load a table that ' +
        'holds a drain-source voltage of 0.9\u00a0V.',
    );
    expect(ss.state === 'not-evaluated' && ss.issues.map((i) => i.kind)).toEqual([
      'runtime-evaluation',
    ]);
    expect(m1Of(ss.result!).sizing?.ok).toBe(false);
    expect(aggregateConditionRuns(runs).checkedPoints).toEqual(
      checked({ compliant: 1, undetermined: 1 }),
    );
    // Nothing fails, and one condition gives no answer.
    expect(aggregateConditionRuns(runs).verdict).toEqual({
      verdict: 'undetermined',
      decidedBy: [{ key: key('ss', -40) }],
    });
  });

  it('names the block a checked condition cannot size, and gives no answer there', () => {
    // A composed design whose `pair` sits with its source at the body. The nominal table was
    // taken body-grounded and the other with the body biased 0.3 V — one vsb value each, so
    // one device. Held at the second, `pair` asks for vsb = 0 on a table taken at 0.3.
    const takenAt = (vsb: number): DeviceTable =>
      generateDemoDevice({
        vds: { min: 0, max: 1.2, step: 0.3 },
        vsb: { min: vsb, max: vsb, step: 0.1 },
      });
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'composed',
      sheets: [
        {
          name: 'part',
          sheet: {
            ...oneTransistor({ L: 5e-7, gm_id: 12, id: 2e-5, vds: 0.6, vsb: 0 }),
            provides: ['M1.vstar'],
          },
        },
      ],
      blocks: [{ name: 'pair', ref: 'part' }],
      checks: [{ id: 'headroom', kind: 'critical', lhs: 'pair.M1.vstar', op: '>=', rhs: 0.1 }],
    });
    const runs = runConditions(
      doc,
      soleDevice([retag(takenAt(0), 'tt', 27), retag(takenAt(0.3), 'ss', -40)]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const [tt, ss] = runs;
    expect(tt.state).toBe('evaluated');
    expect(verdicts(tt.points)).toEqual(['compliant']);

    expect(ss.state).toBe('not-evaluated');
    expect(ss.points[0].verdict?.verdict).toBe('undetermined');
    expect(why(ss).join(' ')).toBe(
      'Transistor pair.M1 cannot be sized. The table holds only one source-body voltage, ' +
        '0.3\u00a0V. The sheet asks for a source-body voltage of 0\u00a0V. Load a table that holds ' +
        'a source-body voltage of 0\u00a0V.',
    );
    expect(ss.result?.blocks?.[0].verdict?.verdict).toBe('undetermined');
    expect(aggregateConditionRuns(runs).checkedPoints).toEqual(
      checked({ compliant: 1, undetermined: 1 }),
    );
  });

  it('gives no answer at a condition whose table does not reach the bias the design sits at', () => {
    // The design is biased at vds = 1.0 V. The second condition was characterized only to
    // 0.8 V, so the held device would be read 0.2 V away from where it sits. It is not sized
    // there, and the point is neither a pass nor a failure.
    const wide = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
    const narrow = generateDemoDevice({ vds: { min: 0, max: 0.8, step: 0.05 } });
    const doc = gainWith({ vds: 1 });
    const runs = runConditions(
      doc,
      soleDevice([retag(wide, 'tt', 27), retag(narrow, 'ss', -40)]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const ss = runs[1];
    expect(ss.state).toBe('not-evaluated');
    expect(ss.points[0].verdict?.verdict).toBe('undetermined');
    expect(ss.points[0].outside).toEqual([
      { device: 'M1', quantity: 'vds', asked: 1, held: [0, expect.closeTo(0.8, 12)] },
    ]);
    expect(why(ss).join(' ')).toMatch(
      /^Transistor M1 is outside its table\. Transistor M1 asks for a drain-source voltage of 1\u00a0V\. The table holds drain-source voltages from 0\u00a0V to 0\.8\u00a0V\./,
    );
    const agg = aggregateConditionRuns(runs);
    expect(agg.checkedPoints).toEqual(checked({ compliant: 1, undetermined: 1 }));
    // And its margin is not quoted: the only measured point is the base's.
    expect(agg.worst?.key).toEqual(key('tt'));
  });

  /** The gain has a floor of 17 with an operating range, and `Target` is the gain at the base. */
  const withFloor = (operatingRange: { min?: string; max?: string }): LinedSheet =>
    linesOfFile(
      gainFile(0, {
        params: [
          { name: 'L', owner: 'choice', value: 0.5e-6, unit: 'm' },
          { name: 'Floor', owner: 'spec', value: 17, operatingRange },
          { name: 'Target', owner: 'spec', value: (VA_PER_L * 0.5e-6 + 0.5) * 12 },
        ],
        checks: [{ id: 'gain', kind: 'critical', lhs: 'A', op: '>=', rhs: 'Floor' }],
      }),
    );

  it('asks every condition about the same range, resolved once at the base', () => {
    // The range end is written against a typed param: "a floor 10 below Target", with Target = 36,
    // so that end is Floor = 26. The second condition halves the gain to 18 — and the end it is
    // asked about is still Floor = 26, the number worked out at the base. There the sized design
    // has A = 18 against a floor of 26 and does not comply.
    const slow = retag(scaleQuantities(dev, { gds: 2 }), 'ss', -40);
    const doc = withFloor({ max: 'Target - 10' });
    const [tt, ss] = runConditions(
      doc,
      soleDevice([retag(dev, 'tt', 27), slow]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const at = (r: ConditionRun): number | undefined =>
      r.result?.rangeEnds?.find((e) => e.name === 'Floor=hi')?.set.Floor;
    expect(at(tt)).toBeCloseTo((VA_PER_L * 0.5e-6 + 0.5) * 12 - 10, 1); // 36 - 10
    expect(at(ss)).toBe(at(tt));
    expect(ss.result?.values.A).toBeCloseTo(18, 1);
    expect(tt.points.map((p) => p.verdict?.verdict)).toEqual([
      'compliant',
      'compliant',
      'compliant',
    ]);
    expect(ss.points.map((p) => p.verdict?.verdict)).toEqual([
      'compliant',
      'compliant',
      'non-compliant',
    ]);
  });

  it('answers the same at a condition identical to the one the design was sized at', () => {
    // The whole library, each sheet asked about two conditions whose tables are the SAME table
    // under two labels. A design held at a condition identical to its base is the same circuit
    // on the same silicon, so anything that differs between the two rows is a defect in the
    // holding, not a property of the design: every transistor keeps its width to the last bit,
    // and every point has the same verdict.
    const device = soleDevice([retag(libTable, 'tt', 27), retag(libTable, 'ss', -40)]);
    const widths = (r: ConditionRun): unknown => {
      const walk = (n: { sizing?: { W: number }; blocks?: readonly unknown[] }): unknown => [
        n.sizing?.W,
        (n.blocks ?? []).map((c) => walk(c as never)),
      ];
      return r.result ? walk(r.result as never) : undefined;
    };
    let held = 0;
    for (const { file, doc } of loadLibrary()) {
      const [sized, other] = runConditions(
        doc,
        device,
        [key('tt'), key('ss', -40)],
        noDevices,
        REFS,
        key('tt'),
      );
      expect([sized.design, other.design], file).toEqual(['sized', 'checked']);
      if (sized.state !== 'evaluated') {
        // Nothing was sized, so nothing was asked of the other condition.
        expect(verdicts(other.points), file).toEqual(other.points.map(() => undefined));
        continue;
      }
      held++;
      expect(other.state, file).toBe('evaluated');
      if (other.state !== 'evaluated') continue;
      expect(widths(other), file).toEqual(widths(sized));
      // No shipped sheet sits off this table at its own centre, and this is where that would show.
      expect(outsideIn(sized.result), file).toEqual([]);
      expect(verdicts(other.points), file).toEqual(verdicts(sized.points));
    }
    // Not vacuous: the library does evaluate on this table.
    expect(held).toBeGreaterThan(30);
  });

  describe('a formula that needs gm/ID takes the gm/ID of the transistor at the condition it is read at', () => {
    // A process that gives twice the current at each gate voltage. A transistor held at its width
    // and current then sits closer to weak inversion there, at a higher gm/ID than the typed one.
    const fast = retag(scaleQuantities(libTable, { id: 2, gm: 2, gds: 2, gmb: 2 }), 'ff', -40);
    const both = soleDevice([retag(libTable, 'tt', 27), fast]);
    const atBoth = (file: string): SheetResult[] =>
      runConditions(
        librarySheet(file),
        both,
        [key('tt'), key('ff', -40)],
        noDevices,
        REFS,
        key('tt'),
      ).map((r) => r.result!);
    /** A block's transistor, with the gm/ID that the demo model has at its gate-source voltage. The
     *  fast process scales gm and the current alike, so one closed form serves both. */
    const transistor = (r: SheetResult, block: string) => {
      const { vgs, id, W, L, bias } = r.blocks!.find((b) => b.name === block)!.sizing!;
      return { gmId: gmIdDemo(vgs - BODY_FACTOR * (bias?.vsb ?? 0), L), id, W, L };
    };

    it.each([
      ['mirrors-bias/simple-mirror.json', 'ref', 'irel_ref'],
      ['mirrors-bias/cascode-current-mirror.json', 'ref', 'irel_ref'],
      ['mirrors-bias/wide-swing-cascode-mirror.json', 'ref', 'irel_ref'],
      ['mirrors-bias/degenerated-current-mirror.json', 'ref', 'irel_ref'],
      ['mirrors-bias/matched-mirror-bank.json', 'unit', 'sigma_leg'],
    ])('%s: the current spread of the reference transistor', (file, block, spread) => {
      const [tt, ff] = atBoth(file);
      for (const r of [tt, ff]) {
        const { gmId, W, L } = transistor(r, block);
        const { avt, abeta } = r.values;
        const want = Math.hypot(gmId * avt, abeta) / Math.sqrt(2 * W * L);
        expect(Math.abs(r.values[spread] / want - 1)).toBeLessThan(2e-3);
      }
      // The width is the same at both conditions, so the higher gm/ID alone raises the spread.
      expect(ff.values[spread] / tt.values[spread]).toBeGreaterThan(1.1);
    });

    it('otas/degenerated-differential-pair.json: the linear range of the pair', () => {
      const [tt, ff] = atBoth('otas/degenerated-differential-pair.json');
      for (const r of [tt, ff]) {
        const { gmId, id } = transistor(r, 'in');
        const want = 2 / gmId + id * r.values.R_s;
        expect(Math.abs(r.values.linrange / want - 1)).toBeLessThan(2e-3);
      }
      expect(ff.values.linrange).toBeLessThan(tt.values.linrange);
    });
  });

  it('fixes every range end at the base, not only the first', () => {
    // Two ends, both written against a typed param equal to the base's gain (36; the gain is 18
    // at the slow condition). Each must be asked at the base's number at both conditions: 31
    // and 16.
    const slow = retag(scaleQuantities(dev, { gds: 2 }), 'ss', -40);
    const doc = withFloor({ min: 'Target - 20', max: 'Target - 5' });
    const runs = runConditions(
      doc,
      soleDevice([retag(dev, 'tt', 27), slow]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    const asked = (r: ConditionRun): (number | undefined)[] =>
      (r.result?.rangeEnds ?? []).map((e) => e.set.Floor);
    expect(asked(runs[0])[0]).toBeCloseTo(16, 1);
    expect(asked(runs[0])[1]).toBeCloseTo(31, 1);
    expect(asked(runs[1])).toEqual(asked(runs[0]));
    // Held at the slow condition the gain is 18: short of the near end's 31, clear of the far
    // end's 16 — and the aggregate names the end that owns the tightest margin.
    expect(runs[1].points.map((p) => [p.rangeEnd, p.verdict?.verdict])).toEqual([
      [undefined, 'compliant'],
      ['Floor=lo', 'compliant'],
      ['Floor=hi', 'non-compliant'],
    ]);
    const worst = aggregateConditionRuns(runs).worst;
    expect(worst).toMatchObject({ id: 'gain', key: key('ss', -40), rangeEnd: 'Floor=hi' });
    expect(worst?.marginPct).toBeCloseTo((18 - 31) / 31, 2);
  });

  it('asks the range ends of a checked condition even when its own centre does not settle', () => {
    // A solved node whose relation reads the device: y = A + x must equal 41, with A the
    // intrinsic gain. At the base A = 36, so x lands at 5. The slow condition halves the gain to
    // 18, the sized design then needs x = 23, and the search range [0, 10] does not contain it:
    // the held centre is undetermined. The hardware comes from the design point, which has a
    // design, so the range end is still asked, and it is undetermined for its own reason.
    const slow = retag(scaleQuantities(dev, { gds: 2 }), 'ss', -40);
    const doc = linesOfFile(
      oneTransistor(
        { ...wired('M1', 'n', 'd g gnd gnd'), L: 0.5e-6, gm_id: 12, id: 2e-5 },
        {
          params: [
            sought('x', 0, 10),
            { name: 'Spec', owner: 'spec', value: 1, operatingRange: { max: 2 } },
          ],
          imposed: { d: 0.5, g: 'find' },
          equations: [
            { name: 'A', expr: 'M1.gm_gds' },
            { name: 'y', expr: 'A + x' },
          ],
          required: { y: 41 },
        },
      ),
    );
    const [tt, ss] = runConditions(
      doc,
      soleDevice([retag(dev, 'tt', 27), slow]),
      [key('tt'), key('ss', -40)],
      noDevices,
      undefined,
      key('tt'),
    );
    expect(tt.points.map((p) => p.verdict?.verdict)).toEqual([
      'compliant',
      'compliant',
      'compliant',
    ]);
    expect(tt.result?.values.x).toBeCloseTo(5, 1);
    expect(ss.state).toBe('not-evaluated');
    expect(ss.points.map((p) => [p.rangeEnd, p.verdict?.verdict])).toEqual([
      [undefined, 'undetermined'],
      ['Spec=lo', 'undetermined'],
      ['Spec=hi', 'undetermined'],
    ]);
    expect(why(ss).join(' ')).toMatch(/^The tool found no x that meets y = 41\sV\/V\./);
  });

  it('says what is wrong with a condition even when no condition is the base', () => {
    // Several conditions and no nominal: nothing is sized, so every row is declined. A row
    // whose own table is missing still says THAT, since importing it is a different fix.
    const [tt, xx] = runConditions(gainDoc(20), twoCorners(), [key('tt'), key('xx')], noDevices);
    expect(tt.state === 'not-evaluated' && tt.issues.map((i) => i.kind)).toEqual(['no-design']);
    expect(xx.state === 'not-evaluated' && xx.issues.map((i) => i.kind)).toEqual([
      'absent-condition',
    ]);
  });

  it('carries a curated library sheet across two conditions', () => {
    // A real library document, not a synthetic one: the CS amp with a current-source load
    // computes Av = gm·Rout with Rout = 1/(gds + load__gds) and gm set by its GBW spec, so
    // a slow characterization with every gds doubled halves Av exactly — the load inherits
    // the projected primary table, so both gds terms scale together.
    const entry = loadLibrary().find((s) => s.file === 'stages/cs-amp-current-source-load.json');
    expect(entry).toBeDefined();
    if (!entry) return;
    // Both of its devices state a drain voltage, so the conditions carry a vds sweep: a device
    // is sized only on a table that has the sweeps its givens use.
    const withDrain = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
    const device = soleDevice([
      retag(withDrain, 'tt', 27),
      retag(scaleQuantities(withDrain, { gds: 2 }), 'ss', -40),
    ]);
    const fast = runCondition(entry.doc, device, key('tt'), noDevices);
    const slow = runCondition(entry.doc, device, key('ss', -40), noDevices);
    expect([fast.state, slow.state]).toEqual(['evaluated', 'evaluated']);
    if (fast.state !== 'evaluated' || slow.state !== 'evaluated') return;
    expect(fast.result.values.Av / slow.result.values.Av).toBeCloseTo(2, 6);
    // Each condition is judged from its own numbers.
    const gainMargin = (r: typeof fast): number =>
      r.result.checks.find((x) => x.id === 'gain-spec')?.marginPct ?? NaN;
    expect(gainMargin(slow)).toBeLessThan(gainMargin(fast));
  });

  it('preflights a device named two levels down, and a device named through a reference', () => {
    // Both are blocks the top sheet never mentions: one nested inside an embedded child, one
    // materialized from the library. Neither may reach the engine unpreflighted.
    const nested = linesOfFile(
      gainFile(20, {
        sheets: [
          {
            name: 'mid',
            sheet: {
              formatVersion: 3,
              title: 'mid',
              sheets: [{ name: 'inner', sheet: { ...oneTransistor({}), transistors: [tailOn()] } }],
              blocks: [{ name: 'deep', ref: 'inner', device: 'deep-binding' }],
            },
          },
        ],
        blocks: [{ name: 'mid', ref: 'mid' }],
      }),
    );
    const deep = runCondition(nested, primary, key('tt'), noDevices);
    expect(deep.state).toBe('not-evaluated');
    if (deep.state !== 'not-evaluated') return;
    expect(deep.issues[0]).toMatchObject({ kind: 'absent-condition', block: 'mid.deep' });

    const refs = buildSheetRefIndex([
      {
        path: 'lib/blk',
        doc: olderForm({
          ...olderGain,
          blocks: [{ name: 'ref-child', doc: olderGain, device: 'deep-binding' }],
        }),
      },
    ]);
    const byRef = olderForm({ ...olderGain, blocks: [{ name: 'cm', ref: 'lib/blk' }] });
    const viaRef = runCondition(byRef, primary, key('tt'), noDevices, refs);
    expect(viaRef.state).toBe('not-evaluated');
    if (viaRef.state !== 'not-evaluated') return;
    expect(viaRef.issues[0]).toMatchObject({ kind: 'absent-condition', block: 'cm.ref-child' });
  });

  it('refuses a sheet whose reference does not resolve, before any device is projected', () => {
    const doc = olderForm({ ...olderGain, blocks: [{ name: 'cm', ref: 'lib/absent' }] });
    const run = runCondition(doc, primary, key('tt'), noDevices, buildSheetRefIndex([]));
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['invalid-sheet-or-ref']);
    expect(run.result).toBeUndefined();
  });

  it('names a binding that no loaded device answers to', () => {
    const doc = withParts(tailOn('nothing-loaded'));
    const run = runCondition(doc, primary, key('tt'), noDevices);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues[0]).toMatchObject({ device: 'nothing-loaded', missing: 'device' });
  });

  it('never consults the resolver for a child that inherits its parent’s device', () => {
    const doc = withParts(tailOn());
    expect(runCondition(doc, primary, key('tt'), noDevices).state).toBe('evaluated');
  });

  it('refuses a structurally broken sheet before any device is projected', () => {
    const run = runCondition(
      olderForm({ ...olderGain, givens: { L: '5e-7', gm_id: '12', ft: '2e9', vds: '0.5' } }),
      primary,
      key('tt'),
      noDevices,
    );
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['invalid-sheet-or-ref']);
  });

  const open = { name: 'M9', type: 'n', s: 'gnd', b: 'gnd', L: 5e-7, W: 1e-6 };
  it.each<[string, Partial<Record<keyof sheetFile.FileSheet, unknown>>]>([
    [
      'a gate with nothing else on its node',
      { transistors: [...ota().transistors!, { ...open, d: 'vdd', g: 'q' }] },
    ],
    [
      'a drain with nothing else on its node',
      { transistors: [...ota().transistors!, { ...open, d: 'q', g: 'inp' }] },
    ],
    ['feedback to a node without a part', { feedback: { out: 'q' } }],
  ])('gives an unfinished sheet from a file the result of runSheet: %s', (_what, over) => {
    const { lines } = sheetFile.readSheet(ota(over));
    expect(validateSheet(lines!).some((w) => w.severity === 'error')).toBe(true);
    const device = soleDevice([retag(libTable, 'tt', 27), retag(libTable, 'ss', 27)]);
    const keys = [key('tt'), key('ss')];
    const [run, elsewhere] = runConditions(lines!, device, keys, noDevices, undefined, keys[0]);
    const plain = runSheet(lines!, valuesOf(tableAt(device, keys[0], undefined)));
    const verdictOf = (r: SheetResult | undefined) => verdictText(r!.verdict!).map(lineText);
    expect(plain.verdict?.verdict).toBe('undetermined');
    expect(verdictOf(run.result)).toEqual(verdictOf(plain));
    expect(run.result?.values).toEqual(plain.values);
    // The whole amplifier is calculated beside the open end.
    const whole = runSheet(sheetFile.readSheet(ota()).lines!, libTable).values;
    expect(plain.values.M1__gm / whole.M1__gm).toBeCloseTo(1, 9);
    // A design that is not finished has no sizes to check at another condition.
    expect(elsewhere).toMatchObject({ state: 'not-evaluated', design: 'checked' });
    expect(elsewhere).not.toHaveProperty('result');
  });

  it('still runs a sheet with a transistor that states no drain voltage, and says what is missing', () => {
    const { vds: _, ...noDrain } = tailOn();
    const run = runCondition(
      withParts(noDrain as sheetFile.FileSized),
      primary,
      key('tt'),
      () => primary,
    );
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['runtime-evaluation']);
    expect(why(run).join(' ')).toBe(
      'The statements of the sheet do not determine one design. The drain-source voltage of M2 is left to set. Give it a value.',
    );
    // Neither a design that fails nor one that was not calculated.
    expect(verdicts(run.points)).toEqual(['undetermined']);
    // The other transistor of the sheet has its sizes.
    expect(m1Of(run.result!).sizing!.ok).toBe(true);
  });

  it('refuses a run that did not complete, even though a hard check also failed', () => {
    // Both signals are present at once: the design constraint cannot reach T = 0.5 (y = 2x + 1
    // spans [1, 21] over the bracket), and `0 >= 1` fails outright. A run that could not be
    // completed is not an infeasible design, so the check failure must not promote it to an
    // evaluated verdict — while its diagnostics stay reachable.
    const doc = constrainedDoc({
      params: [
        { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
        { name: 'T', value: 0.5 },
      ],
      checks: [{ id: 'impossible', kind: 'physical', lhs: '0', op: '>=', rhs: '1' }],
    });
    const run = runCondition(doc, primary, key('tt'), noDevices);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['runtime-evaluation']);
    expect(run.result?.checks.find((r) => r.id === 'impossible')?.status).toBe('fail');
    expect(run.result?.verdict?.verdict).toBe('non-compliant');
    // The run is not complete, and says why. The requirement that fails still decides the verdict of
    // the point.
    expect(issueFindings(run).flatMap(findingLines).map(lineText)[0]).toBe(
      'No value of x from 0 to 10 makes y equal to T.',
    );
    expect(verdicts(run.points)).toEqual(['non-compliant']);
    expect(why(run)[0]).toBe('impossible fails.');
    expect(aggregateConditionRuns([run]).verdict?.verdict).toBe('non-compliant');
  });

  it('is non-compliant where the design fails at one range end alone, and names the end', () => {
    // Base T = 5 lands x = 2, clearing a 1.6 floor; the lo end holds the same hardware at
    // T = 3, landing x = 1, which does not. The sheet follows its worst point, and each point keeps
    // its own verdict.
    const doc = constrainedDoc({
      params: [
        { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
        { name: 'T', value: 5 },
        { name: 'T_lo', value: 3 },
        { name: 'x_floor', value: 1.6 },
      ],
      operatingRange: [{ name: 'lo', set: { T: 'T_lo' } }],
    });
    const run = runCondition(doc, primary, key('tt'), noDevices);
    expect(run.state).toBe('evaluated');
    if (run.state !== 'evaluated') return;
    expect(run.result.verdict).toMatchObject({
      verdict: 'non-compliant',
      decidedBy: [{ rangeEnd: 'lo' }],
      failed: [{ kind: 'requirement', end: 'lo', cause: { kind: 'fails' } }],
    });
    expect(run.points.map((p) => p.rangeEnd)).toEqual([undefined, 'lo']);
    expect(verdicts(run.points)).toEqual(['compliant', 'non-compliant']);
  });

  it('is undetermined where the design complies and a range end is undetermined', () => {
    // Base T = 5 lands x = 2 and the floor passes; the lo end asks for T = 0.5, which
    // y = 2x + 1 cannot reach over the bracket, so nothing is measured there. The end is
    // undetermined, never a failure, never a pass, and never a reason to drop the run.
    const doc = constrainedDoc({
      params: [
        { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
        { name: 'T', value: 5 },
        { name: 'T_bad', value: 0.5 },
        { name: 'x_floor', value: 0.5 },
      ],
      operatingRange: [{ name: 'lo', set: { T: 'T_bad' } }],
    });
    const run = runCondition(doc, primary, key('tt'), noDevices);
    expect(run.state).toBe('evaluated');
    if (run.state !== 'evaluated') return;
    expect(run.points.map((p) => [p.rangeEnd, p.verdict?.verdict])).toEqual([
      [undefined, 'compliant'],
      ['lo', 'undetermined'],
    ]);
    expect(aggregateConditionRuns([run]).verdict).toEqual({
      verdict: 'undetermined',
      decidedBy: [{ key: key('tt'), rangeEnd: 'lo' }],
    });
    expect(verdictText(run.result.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because x has no solution in its search range at range end lo.',
    ]);
    // The end's own reason travels with its point.
    expect(why(run, 1).join(' ')).toMatch(/^No value of x from 0 to 10 makes y equal to T\./);
  });

  it('gives a refused condition one point with no verdict per point it was not asked at', () => {
    const doc = constrainedDoc({
      params: [
        { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
        { name: 'T', value: 5 },
        { name: 'T_lo', value: 3 },
        { name: 'x_floor', value: 0.5 },
      ],
      operatingRange: [{ name: 'lo', set: { T: 'T_lo' } }],
    });
    const run = runCondition(doc, primary, key('ff'), noDevices);
    expect(run.state).toBe('not-evaluated');
    expect(run.points.map((p) => [p.rangeEnd, p.verdict?.verdict])).toEqual([
      [undefined, undefined],
      ['lo', undefined],
    ]);
    // Each point says what stopped the condition.
    expect(why(run)[0]).toMatch(/^The device nmos_demo has no table at ff/);
    expect(why(run, 1)).toEqual(why(run));
  });

  it('does not report the primary twice when a child is bound to the primary device', () => {
    const run = runCondition(withTail('self-binding'), primary, key('ff'), () => primary);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues).toHaveLength(1);
  });
});

// --- aggregation -------------------------------------------------------------

const hardCheck = (marginPct: number, id = 'r'): CheckResult => ({
  id,
  kind: 'physical',
  op: '>=',
  text: id,
  lhsValue: 0,
  rhsValue: 0,
  // The SI distance is a different quantity from the relative margin; keeping them distinct
  // here makes visible that the folds under test read only the relative one.
  margin: marginPct * 3,
  marginPct,
  rawMargin: marginPct,
  status: marginPct >= 0 ? 'pass' : 'fail',
});

/** Whether a point is complete. Only a complete point carries the items of its requirements. */
const complete = (verdict: SizedVerdict, error?: string): boolean =>
  error === undefined && verdict !== 'undetermined';
/** The requirement items of a complete point, one per check outcome: ok where it holds, failed
 *  with "fails" where it does not — the two a margin is read from. */
const requirementItems = (
  tree: { checks: readonly CheckResult[]; blocks?: readonly SheetBlockReport[] },
  path: string[] = [],
): Item[] => [
  ...tree.checks.map(
    (c) =>
      ({
        kind: 'requirement',
        path,
        name: c.id,
        ...(c.status === 'fail'
          ? { status: 'failed', cause: { kind: 'fails', data: {} } }
          : { status: 'ok' }),
      }) as Item,
  ),
  ...(tree.blocks ?? []).flatMap((b) => requirementItems(b, [...path, b.name])),
];

/** One range end's report: measured (a check at `marginPct`), or — given an `error` — not. */
const end = (
  name: string,
  verdict: SizedVerdict,
  marginPct = 0.5,
  error?: string,
): RangeEndReport => ({
  name,
  set: {},
  checks: [hardCheck(marginPct, 'e')],
  solved: {},
  warnings: [],
  ...(error === undefined ? {} : { error }),
  ...(complete(verdict, error)
    ? { items: requirementItems({ checks: [hardCheck(marginPct, 'e')] }) }
    : {}),
  verdict: { verdict, failed: [] },
});

/** A run built the way the runner builds one: the centre first, then a point per range end,
 *  each mirroring its report. `centre` is the centre point's verdict; the run's own check sits at
 *  `marginPct`. */
const ran = (
  corner: string,
  design: 'sized' | 'checked',
  centre: SizedVerdict,
  marginPct = 0.5,
  ends: RangeEndReport[] = [],
  centreError?: string,
): ConditionRun => ({
  state: 'evaluated',
  key: key(corner),
  design,
  points: [
    { verdict: { verdict: centre, failed: [] } },
    ...ends.map((e) => ({ rangeEnd: e.name, ...(e.verdict ? { verdict: e.verdict } : {}) })),
  ],
  result: {
    values: {},
    checks: [hardCheck(marginPct)],
    warnings: [],
    ...(ends.length ? { rangeEnds: ends } : {}),
    ...(complete(centre, centreError)
      ? { items: requirementItems({ checks: [hardCheck(marginPct)] }) }
      : {}),
  },
});

/** A condition nothing was evaluated at, with `points` points that all have one verdict or none. */
const refusedAt = (
  corner: string,
  verdict?: 'undetermined',
  points = 1,
  design: 'sized' | 'checked' = 'checked',
): ConditionRun => ({
  state: 'not-evaluated',
  key: key(corner),
  design,
  issues: [
    {
      kind: 'absent-condition',
      device: 'demo',
      missing: 'condition',
    },
  ],
  points: Array.from({ length: points }, () =>
    verdict ? { verdict: { verdict, failed: [] } } : {},
  ),
});

describe('aggregateConditionRuns — the verdict of the sheet', () => {
  it('follows the worst point of every condition, and names it', () => {
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4),
      ran('ss', 'checked', 'non-compliant', -0.3),
    ]);
    expect(agg.verdict).toEqual({ verdict: 'non-compliant', decidedBy: [{ key: key('ss') }] });
    expect(agg.base).toEqual(key('tt'));
    expect(
      aggregateConditionRuns([
        ran('tt', 'sized', 'compliant', 0.4),
        ran('ss', 'checked', 'compliant', 0.3),
      ]).verdict,
    ).toEqual({ verdict: 'feasible', decidedBy: [] });
    expect(
      aggregateConditionRuns([ran('tt', 'sized', 'non-compliant', -0.1)]).verdict?.verdict,
    ).toBe('non-compliant');
  });

  it('is infeasible only where the engine proved it at the condition that the design is sized at', () => {
    const none = (corner: string, design: 'sized' | 'checked'): ConditionRun =>
      ran(corner, design, 'no-operating-point');
    const sized = aggregateConditionRuns([
      none('tt', 'sized'),
      ran('ss', 'checked', 'non-compliant', -0.3),
    ]);
    expect(sized.verdict).toEqual({ verdict: 'infeasible', decidedBy: [{ key: key('tt') }] });
    const held = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant'),
      none('ss', 'checked'),
      refusedAt('ff'),
    ]);
    expect(held.verdict).toEqual({ verdict: 'non-compliant', decidedBy: [{ key: key('ss') }] });
  });

  it('tells a base that was not calculated from one that is undetermined', () => {
    expect(
      aggregateConditionRuns([refusedAt('tt', undefined, 1, 'sized')]).verdict,
    ).toBeUndefined();
    expect(
      aggregateConditionRuns([refusedAt('tt', 'undetermined', 1, 'sized')]).verdict?.verdict,
    ).toBe('undetermined');
    // Nothing was sized anywhere: several conditions, none of them the base.
    const none = aggregateConditionRuns([refusedAt('tt'), refusedAt('ss')]);
    expect(none.verdict).toBeUndefined();
    expect(none.base).toBeUndefined();
  });
});

describe('aggregateConditionRuns — the count of checked points', () => {
  it('counts every point once, by its verdict', () => {
    // Three conditions × (the centre + two range ends) = nine points.
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4, [end('lo', 'compliant'), end('hi', 'compliant')]),
      ran('ss', 'checked', 'compliant', 0.2, [
        end('lo', 'non-compliant', -0.1),
        end('hi', 'undetermined', 0.5, 'did not land'),
      ]),
      refusedAt('ff', undefined, 3),
    ]);
    expect(agg.checkedPoints).toEqual(
      checked({ compliant: 4, nonCompliant: 1, undetermined: 1, notCalculated: 3 }),
    );
  });

  it('never counts a point that is undetermined or was not calculated as compliant or non-compliant', () => {
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant'),
      refusedAt('ss', 'undetermined'),
      refusedAt('ff'),
    ]);
    expect(agg.checkedPoints).toEqual(checked({ compliant: 1, undetermined: 1, notCalculated: 1 }));
  });

  it('denominates in unique conditions, not in runs handed over', () => {
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant'),
      ran('ss', 'checked', 'compliant'),
      ran('ss', 'checked', 'compliant'),
    ]);
    expect(agg.checkedPoints.total).toBe(2);
  });
});

describe('aggregateConditionRuns — the worst margin, and where', () => {
  it('names the check, the condition and the range end that own it', () => {
    // The tightest point anywhere is the ss corner's lo end, at -0.1.
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4, [end('lo', 'compliant', 0.05)]),
      ran('ss', 'checked', 'compliant', 0.12, [end('lo', 'non-compliant', -0.1)]),
    ]);
    expect(agg.worst).toEqual({
      id: 'e',
      marginPct: -0.1,
      status: 'fail',
      key: key('ss'),
      rangeEnd: 'lo',
    });
  });

  it('names no range end when the centre owns it', () => {
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4, [end('lo', 'compliant', 0.3)]),
      ran('ss', 'checked', 'compliant', 0.12, [end('lo', 'compliant', 0.3)]),
    ]);
    expect(agg.worst).toEqual({ id: 'r', marginPct: 0.12, status: 'pass', key: key('ss') });
  });

  it('reads no margin from a point whose checks were not measured there', () => {
    // The ss centre was read off the table's hull and its lo end did not land: both carry check
    // outcomes that are tighter than anything real, and neither may be quoted.
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4),
      ran(
        'ss',
        'checked',
        'undetermined',
        -0.9,
        [end('lo', 'undetermined', -0.8, 'did not land')],
        'off-hull',
      ),
    ]);
    expect(agg.worst).toEqual({ id: 'r', marginPct: 0.4, status: 'pass', key: key('tt') });
  });

  it('is null when nothing was measured anywhere', () => {
    expect(aggregateConditionRuns([refusedAt('tt', undefined, 1, 'sized')]).worst).toBeNull();
  });

  it('gives the tightest requirement apart from a tighter physical limit, and where it is', () => {
    const slow = ran('ss', 'checked', 'compliant', 0.3, [end('lo', 'compliant', 0.05)]);
    const spec = { ...hardCheck(0.12, 'gain'), kind: 'spec' as const };
    const [lo] = slow.result!.rangeEnds!;
    const checks = [...lo.checks, spec];
    const rangeEnds = [{ ...lo, checks, items: requirementItems({ checks }) }];
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4),
      { ...slow, result: { ...slow.result!, rangeEnds } },
    ]);
    expect(agg.worst).toMatchObject({ id: 'e', marginPct: 0.05 });
    expect(agg.tightest).toEqual({ id: 'gain', marginPct: 0.12, key: key('ss'), rangeEnd: 'lo' });
    const none = aggregateConditionRuns([ran('tt', 'sized', 'compliant', 0.4)]);
    expect(none.tightest).toBeUndefined();
  });

  it('reports a hard check on its limit beside the tightest margin it skips', () => {
    // The slow corner's own operating point sits exactly on its limit (a snapped 0). `worst`
    // skips a zero, so it names a larger margin elsewhere; the check on its limit is reported
    // beside it, with the point where it sits there.
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4, [end('lo', 'compliant', 0.3)]),
      ran('ss', 'checked', 'compliant', 0, [end('lo', 'compliant', 0.25)]),
    ]);
    expect(agg.worst).toEqual({
      id: 'e',
      marginPct: 0.25,
      status: 'pass',
      key: key('ss'),
      rangeEnd: 'lo',
    });
    expect(agg.onLimit).toEqual([{ id: 'r', points: [{ key: key('ss') }] }]);
  });

  it('reports nothing on its limit when no check sits there', () => {
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4, [end('lo', 'compliant', 0.05)]),
      ran('ss', 'checked', 'compliant', 0.12, [end('lo', 'non-compliant', -0.1)]),
    ]);
    expect(agg.worst).toEqual({
      id: 'e',
      marginPct: -0.1,
      status: 'fail',
      key: key('ss'),
      rangeEnd: 'lo',
    });
    expect(agg.onLimit).toEqual([]);
  });
});

describe('worstPointByCheck — where each check is tightest', () => {
  it('names, per check, the condition and the range end where its margin is smallest', () => {
    // The run's own check `r` is tightest at the ss centre (0.12); the range-end check `e` at
    // the ss lo end (-0.1), where it fails.
    const worst = worstPointByCheck([
      ran('tt', 'sized', 'compliant', 0.4, [end('lo', 'compliant', 0.05), end('hi', 'compliant')]),
      ran('ss', 'checked', 'compliant', 0.12, [
        end('lo', 'non-compliant', -0.1),
        end('hi', 'compliant', 0.2),
      ]),
    ]);
    expect(worst.get('r')).toEqual({
      id: 'r',
      kind: 'physical',
      marginPct: 0.12,
      status: 'pass',
      key: key('ss'),
    });
    expect(worst.get('e')).toEqual({
      id: 'e',
      kind: 'physical',
      marginPct: -0.1,
      status: 'fail',
      key: key('ss'),
      rangeEnd: 'lo',
    });
  });

  it('pointCheck gives the limiting check of one point of a run, not of its centre', () => {
    const run = ran('ss', 'checked', 'compliant', 0.12, [
      end('lo', 'non-compliant', -0.1),
      end('hi', 'compliant', 0.2),
    ]);
    expect(pointCheck(run, 0)).toEqual({ id: 'r', marginPct: 0.12 });
    expect(pointCheck(run, 1)).toEqual({ id: 'e', marginPct: -0.1 });
    expect(pointCheck(run, 2)).toEqual({ id: 'e', marginPct: 0.2 });
    // A point that was not measured has no check to report.
    expect(
      pointCheck(ran('ss', 'checked', 'undetermined', -0.9, [], 'off-hull'), 0),
    ).toBeUndefined();
  });

  // The size of a transistor is the same at every corner. A width that is too small is said at the
  // design point, and it does not hide what fails at a corner alone.
  it('pointCheck names a failing width at a corner only where nothing else fails, and no other width', () => {
    const at = (design: 'sized' | 'checked', own: number, width: number) => {
      const run = ran('tt', design, 'non-compliant');
      const checks = [
        hardCheck(own),
        { ...hardCheck(width, 'min-width'), minWidth: true as const },
      ];
      return pointCheck(
        { ...run, result: { ...run.result, checks, items: requirementItems({ checks }) } } as never,
        0,
      )?.id;
    };
    expect(at('sized', -0.1, -0.3)).toBe('min-width');
    expect(at('checked', -0.1, -0.3)).toBe('r');
    expect(at('checked', 0.2, -0.3)).toBe('min-width');
    expect(at('sized', 0.2, 0.1)).toBe('r');
    expect(at('checked', 0.2, 0.1)).toBe('r');
  });

  it('lists every check that has a margin, gating or not, a block’s by its path', () => {
    const run = ran('tt', 'sized', 'compliant', 0.4);
    const advisory: CheckResult = { ...hardCheck(0.02, 'adv'), kind: 'advisory' };
    const withMore: ConditionRun = {
      ...run,
      result: {
        ...(run.result as SheetResult),
        checks: [hardCheck(0.4), advisory],
        blocks: [{ name: 'tail', title: 't', provides: {}, checks: [hardCheck(0.3, 'h')] }],
        items: requirementItems({
          checks: [hardCheck(0.4), advisory],
          blocks: [
            {
              name: 'tail',
              title: 't',
              provides: {},
              checks: [hardCheck(0.3, 'h')],
            },
          ],
        }),
      },
    };
    const worst = worstPointByCheck([withMore]);
    expect([...worst.keys()]).toEqual(['r', 'adv', 'tail.h']);
    expect(worst.get('adv')?.kind).toBe('advisory');
    expect(worst.get('tail.h')?.marginPct).toBe(0.3);
  });

  it('reads nothing from a point that was not measured, or from a check that read n/a', () => {
    const na: CheckResult = { ...hardCheck(NaN), status: 'na' };
    const unread = ran('ss', 'checked', 'undetermined', -0.9, [], 'off-hull');
    const blank: ConditionRun = {
      ...ran('ff', 'checked', 'compliant', 0.3),
      result: { values: {}, checks: [na], warnings: [] },
    };
    const worst = worstPointByCheck([ran('tt', 'sized', 'compliant', 0.4), unread, blank]);
    expect(worst.get('r')).toMatchObject({ marginPct: 0.4, key: key('tt') });
  });

  it('gives a tie to the earlier point, the centre before a range end', () => {
    const worst = worstPointByCheck([
      ran('tt', 'sized', 'compliant', 0.2, [end('lo', 'compliant', 0.2, undefined)]),
      ran('ss', 'checked', 'compliant', 0.2),
    ]);
    // `r` is 0.2 at both centres; `e` is 0.2 at the tt lo end only.
    expect(worst.get('r')).toMatchObject({ key: key('tt') });
    expect(worst.get('r')?.rangeEnd).toBeUndefined();
  });

  it('never reads a check looser than it is at the design’s own centre, on a library sheet', () => {
    const device = soleDevice([
      retag(libTable, 'tt', 27),
      retag(scaleQuantities(libTable, { id: 0.85, gm: 0.85, gds: 0.85 }), 'ss', -40),
    ]);
    const doc = loadLibrary().find((s) => s.file === 'otas/five-transistor-ota.json')!.doc;
    const runs = runConditions(
      doc,
      device,
      [key('tt'), key('ss', -40)],
      () => undefined,
      REFS,
      key('tt'),
    );
    const worst = worstPointByCheck(runs);
    const centre = runs[0].result!;
    let read = 0;
    for (const c of centre.checks) {
      if (c.status === 'na') continue;
      read++;
      expect(worst.get(c.id)!.marginPct, c.id).toBeLessThanOrEqual(c.marginPct);
    }
    expect(read).toBeGreaterThan(5);
    // Some check is tightest away from the centre: the two conditions and the range matter.
    expect([...worst.values()].some((w) => w.rangeEnd !== undefined || w.key.corner === 'ss')).toBe(
      true,
    );
  });

  it('says once per condition run that a block is sized on a table of the other polarity', () => {
    // The 5T OTA's p-channel mirror-load blocks name no device; both conditions of the demo
    // device declare n. Each run — the sized one and the held one — says so once, and its range
    // ends, which re-evaluate the same binding, do not repeat it.
    const device = soleDevice([retag(libTable, 'tt', 27), retag(libTable, 'ss', -40)]);
    const doc = loadLibrary().find((s) => s.file === 'otas/five-transistor-ota.json')!.doc;
    const runs = runConditions(
      doc,
      device,
      [key('tt'), key('ss', -40)],
      () => undefined,
      REFS,
      key('tt'),
    );
    expect(runs.map((r) => r.design)).toEqual(['sized', 'checked']);
    for (const r of runs) {
      const said = r.result!.warnings.filter((w) => w.rule === 'sheet-polarity');
      expect(said.map((w) => w.location)).toEqual(['ldr', 'ld']);
      for (const e of r.result!.rangeEnds ?? [])
        expect(e.warnings.filter((w) => w.rule === 'sheet-polarity')).toEqual([]);
    }
  });
});

describe('missedChecks', () => {
  const ref = (name: string) => ({ kind: 'requirement' as const, path: [], name });
  const missedAt = (name: string, marginPct: number, hard = false) => ({
    ...ref(name),
    cause: {
      kind: 'fails' as const,
      data: {
        text: { lhs: name, op: '>=' as const, rhs: 'limit' },
        lhs: 1 + marginPct,
        rhs: 1,
        margin: marginPct,
        marginPct,
        hard,
      },
    },
  });
  /** `run` with the lists of its points' verdicts, the centre first. */
  const withLists = (
    run: ConditionRun,
    ...lists: Partial<Pick<Verdict, 'failed' | 'missed' | 'notCalculated'>>[]
  ): ConditionRun => ({
    ...run,
    points: run.points.map((p, i) => ({
      ...p,
      ...(p.verdict ? { verdict: { ...p.verdict, ...lists[i] } } : {}),
    })),
  });

  it('lists each one once, at the design point before a corner, then the worst first', () => {
    const tt = withLists(
      ran('tt', 'sized', 'compliant', 0.4, [end('hi', 'compliant')]),
      { missed: [missedAt('gbw', -0.1)] },
      { missed: [missedAt('gbw', -0.5), missedAt('room', -0.2)] },
    );
    const ss = withLists(ran('ss', 'checked', 'compliant', 0.4), {
      missed: [missedAt('room', -0.3), missedAt('noise', -0.9)],
    });
    const missed = missedChecks([tt, ss]);
    expect(missed.map((m) => [m.ref.name, m.at.key, m.at.rangeEnd, m.fails?.marginPct])).toEqual([
      ['gbw', key('tt'), undefined, -0.1],
      ['noise', key('ss'), undefined, -0.9],
      ['room', key('ss'), undefined, -0.3],
    ]);
    expect(missed.map((m) => m.atDesign)).toEqual([true, false, false]);
  });

  it('lists one with no number only where no point misses it', () => {
    const tt = withLists(
      ran('tt', 'sized', 'compliant', 0.4, [end('hi', 'compliant')]),
      { notCalculated: [ref('gbw'), ref('noise')] },
      { missed: [missedAt('gbw', -0.5)] },
    );
    expect(missedChecks([tt]).map((m) => [m.ref.name, !!m.fails, m.at.rangeEnd])).toEqual([
      ['gbw', true, 'hi'],
      ['noise', false, undefined],
    ]);
  });

  it('names a critical one before an advisory one, also where the critical one fails at a corner', () => {
    const tt = withLists(
      ran('tt', 'sized', 'compliant', 0.4, [end('hi', 'non-compliant')]),
      { missed: [missedAt('gbw', -0.9)] },
      { failed: [missedAt('gain', -0.1, true)], missed: [missedAt('gbw', -0.9)] },
    );
    expect(missedChecks([tt]).map((m) => [m.ref.name, m.critical, m.atDesign])).toEqual([
      ['gain', true, false],
      ['gbw', false, true],
    ]);
  });

  it('reads nothing from a point whose verdict does not say what the design is', () => {
    const open = withLists(ran('tt', 'sized', 'undetermined', 0.4, [], 'off-hull'), {
      missed: [missedAt('gbw', -0.1)],
    });
    expect(missedChecks([open])).toEqual([]);
  });
});

describe('headroomOfRuns', () => {
  const ota = librarySheet('otas/five-transistor-ota.json');
  const nominal = soleDevice([libTable]);
  const at = nominal.keys[0];
  const runs = runConditions(ota, nominal, [at], () => undefined, REFS, at);

  it('gives what the result of the one condition gives, with the condition of each point', () => {
    const [run] = runs;
    const own = headroomOf(run.result!);
    expect(own).toHaveLength(4);
    expect(headroomOfRuns(runs, at)).toEqual(
      own.map((d) => ({ ...d, worst: { ...d.worst, at: { key: at, ...d.worst!.at } } })),
    );
  });

  it('counts a range end where another requirement has no number', () => {
    const doc: SheetDoc = {
      ...ota,
      equations: [...ota.equations, { name: 'root', expr: 'sqrt(CM_dc - CM_lo - 0.01)' }],
      checks: [...ota.checks, { id: 'root', kind: 'spec', lhs: 'root', op: '>=', rhs: '0' }],
    };
    const open = runConditions(doc, nominal, [at], () => undefined, REFS, at);
    const [lo] = open[0].result!.rangeEnds!;
    expect(lo.error).toContain('root');
    expect(headroomOfRuns(open, at)).toEqual(headroomOfRuns(runs, at));
  });

  it('names the points without a number', () => {
    const [run] = runs;
    const open = [{ ...run, result: { ...run.result!, rangeEnds: [] } }] as typeof runs;
    for (const { here, worst, without } of headroomOfRuns(open, at)) {
      expect(worst).toEqual({ ...here, at: { key: at } });
      expect(without).toEqual(run.points.slice(1).map((p) => ({ key: at, rangeEnd: p.rangeEnd })));
    }
  });

  it('gives no headroom at the design point where that condition was not run', () => {
    const other = { corner: 'ss', temp: 125 };
    for (const [i, d] of headroomOfRuns(runs, other).entries()) {
      expect(d.here).toBeUndefined();
      expect(d.worst).toEqual(headroomOfRuns(runs, at)[i].worst);
    }
  });

  it('finds each transistor closest to its limit where worstPointByCheck does', () => {
    const worst = worstPointByCheck(runs);
    for (const d of headroomOfRuns(runs, at)) {
      const w = worst.get(d.id)!;
      expect(w.region).toBe('saturation');
      expect(w.margin).toBe(d.worst!.headroom);
      expect(w.rangeEnd).toBe(d.worst!.at.rangeEnd);
    }
  });
});

describe('sweepAtCondition — one condition, sized there or held there', () => {
  const tt = key('tt');
  const ss = key('ss', -40);
  const device = soleDevice([
    retag(libTable, 'tt', 27),
    retag(scaleQuantities(libTable, { id: 0.85, gm: 0.85, gds: 0.85 }), 'ss', -40),
  ]);
  const noDevices = (): undefined => undefined;
  const doc = loadLibrary().find((s) => s.file === 'otas/five-transistor-ota.json')!.doc;
  const param = doc.params.find((p) => sweepable(p))!.name;

  it('draws exactly the plain sweep at the condition the design is sized at', () => {
    const plain = sweepSheet(
      doc,
      param,
      valuesOf(tableAt(device, tt, undefined)),
      4,
      projectingResolver(noDevices, tt),
      REFS,
      { range: 'checked' },
    );
    const {
      key: at,
      base,
      design,
      ...sweep
    } = sweepAtCondition(doc, param, device, tt, noDevices, REFS, {
      base: tt,
      points: 4,
      range: 'checked',
    });
    expect([at, base, design]).toEqual([tt, tt, 'sized']);
    expect(sweep).toEqual(plain);
    expect(plain.verdicts.length).toBe(plain.x.length);
    // Not vacuous: the sweep carries checks, range-end curves and samples that evaluated.
    expect(plain.checks.some((c) => c.rangeEnd !== undefined)).toBe(true);
    expect(plain.complete.some(Boolean)).toBe(true);
  });

  it('takes its ends from the caller, and names what is missing', () => {
    const swept = (name: string, ends?: { min: number; max: number }) =>
      sweepAtCondition(doc, name, device, ss, noDevices, REFS, { base: tt, points: 2, ends });
    const [min, max] = [1.5e-5, 2e-5];
    expect(swept('I_tail', { min, max }).x).toEqual([min, max]);
    expect(swept('I_tail', { min: max, max: min })).toMatchObject({ x: [], none: 'no-ends' });
    expect(swept('other', { min, max })).toMatchObject({ x: [], none: 'no-value' });
  });

  it('reads, at every sample, the design sized at the base with that value and held here', () => {
    const swept = sweepAtCondition(doc, param, device, ss, noDevices, REFS, {
      base: tt,
      points: 3,
    });
    expect([swept.key, swept.base, swept.design]).toEqual([ss, tt, 'checked']);
    swept.x.forEach((x, i) => {
      const [, held] = runConditions(
        withParams(doc, { [param]: x }),
        device,
        [ss],
        noDevices,
        REFS,
        tt,
      );
      expect(held.design).toBe('checked');
      for (const c of swept.checks) {
        if (c.rangeEnd !== undefined || c.id.includes('.')) continue;
        const r = held.result?.checks.find((k) => k.id === c.id);
        const want = !r || r.status === 'na' || !Number.isFinite(r.marginPct) ? null : r.marginPct;
        expect(c.marginPct[i], `${c.id} at ${x}`).toBe(want);
      }
      // The held sweep gives each sample the sized-design verdict of the centre, and its completeness.
      expect(swept.verdicts[i]).toBe(held.points[0].verdict?.verdict ?? null);
      expect(swept.complete[i]).toBe(held.state === 'evaluated');
    });
    expect(
      swept.verdicts.every(
        (v) =>
          v === null ||
          ['compliant', 'non-compliant', 'no-operating-point', 'undetermined'].includes(v),
      ),
    ).toBe(true);
    expect(swept.verdicts.some((v) => v !== null)).toBe(true);
    // The sized design is not the design sized at ss: the two sweeps differ.
    const sizedThere = sweepAtCondition(doc, param, device, ss, noDevices, REFS, { points: 3 });
    expect(sizedThere.design).toBe('sized');
    expect(sizedThere.checks.map((c) => c.marginPct)).not.toEqual(
      swept.checks.map((c) => c.marginPct),
    );
  });

  it('carries no margins where the base cannot be evaluated, and gives no sample a verdict', () => {
    // The base condition is not characterized: nothing is sized, so nothing is held.
    const swept = sweepAtCondition(doc, param, device, ss, noDevices, REFS, {
      base: key('ff'),
      points: 2,
    });
    expect(swept.complete).toEqual([false, false]);
    expect(swept.verdicts).toEqual([null, null]);
    expect(swept.checks.every((c) => c.marginPct.every((m) => m === null))).toBe(true);
  });
});

// --- identity the importer filled in -------------------------------------------

describe('a condition its file did not declare', () => {
  const filled = (f: TableMeta['filled'], spec: TableSpec = {}): DeviceTable =>
    table({ ...spec, meta: { ...spec.meta, filled: f } });

  it('is labelled as assumed, never with the default elided as if declared', () => {
    expect(conditionLabel(table())).toBe('tt');
    expect(conditionLabel(filled(['temp']))).toBe('tt@27 °C (assumed)');
    expect(conditionLabel(filled(['corner']))).toBe('tt (assumed)');
    expect(conditionLabel(filled(['corner'], { temp: 85 }))).toBe('tt (assumed)@85');
    expect(conditionLabel(filled(['corner', 'temp']))).toBe(
      'tt@27 °C (corner and temperature assumed)',
    );
    // A device name taken from the file is no part of the condition.
    expect(conditionLabel(filled(['device']))).toBe('tt');
    // A bare key carries no record and labels as written.
    expect(conditionLabel({ corner: 'tt', temp: 27 })).toBe('tt');
  });

  it('labels a key by the member of the device that holds it', () => {
    const f = soleDevice([filled(['temp']), table({ corner: 'ss', temp: -40 })]);
    expect(conditionLabelIn(f, { corner: 'tt', temp: 27 })).toBe('tt@27 °C (assumed)');
    expect(conditionLabelIn(f, { corner: 'ss', temp: -40 })).toBe('ss@-40');
    // A reader reads the same condition with its temperature written as one.
    expect(conditionTextIn(f, { corner: 'ss', temp: -40 })).toBe('ss\u00a0·\u00a0−40\u00a0°C');
    expect(conditionText({ corner: 'tt', temp: 125, vdd: 1.62 })).toBe(
      'tt\u00a0·\u00a0125\u00a0°C, vdd\u00a01.62',
    );
    expect(conditionText({ corner: 'tt', temp: 27 })).toBe('tt');
    expect(conditionLabelIn(f, { corner: 'ff', temp: 27 })).toBe('ff');
    expect(conditionLabelIn(undefined, { corner: 'tt', temp: 27 })).toBe('tt');
  });

  it('never wins the automatic nominal over a declared condition', () => {
    // A headerless file reads as tt@27, but a declared tt@85 beside it is the nominal ...
    const hot = table({ temp: 85 });
    const f = soleDevice([filled(['corner', 'temp']), hot]);
    expect(f.nominal).toEqual(conditionKeyOf(hot.id));
    expect(f.nominalSource).toBe('auto');
    expect(f.nominalAssumed).toBeUndefined();
    // ... and with only a declared ss beside it, the device has no automatic nominal at all.
    const blank = filled(['corner', 'temp']);
    const g = soleDevice([blank, table({ corner: 'ss', temp: 27 })]);
    expect(g.nominal).toBeUndefined();
    expect(g.nominalSource).toBe('none');
    // Either way the device names the member it set aside, so the bench can say why.
    expect(f.nominalPassedOver?.map((t) => t.meta.filled)).toEqual([['corner', 'temp']]);
    expect(g.nominalPassedOver).toEqual([blank]);
  });

  it('is the nominal only where no member declares its condition, and the device says so', () => {
    const a = filled(['temp']);
    const f = soleDevice([a, filled(['temp'], { corner: 'ss' })]);
    expect(f.nominal).toEqual(conditionKeyOf(a.id));
    expect(f.nominalAssumed).toEqual(['temp']);
    expect(f.nominalPassedOver).toBeUndefined();
    // A sole member speaks for itself, assumed fields and all.
    const only = soleDevice([filled(['device', 'corner', 'temp'])]);
    expect(only.nominalSource).toBe('auto');
    expect(only.nominalAssumed).toEqual(['corner', 'temp']);
    // A bench designation is the bench's statement, whatever the file declared.
    const designated = groupDevices([a, table({ corner: 'ss' })], {
      nominalByDevice: new Map([[deviceUidOf(a), conditionKeyOf(a.id)]]),
    })[0];
    expect(designated.nominalSource).toBe('designated');
    expect(designated.nominalAssumed).toBeUndefined();
  });

  it('names the assumed field in device QA labels', () => {
    const w = validateDeviceConditions(
      soleDevice([
        filled(['temp'], { quantities: ['id', 'gm', 'gds'] }),
        table({ corner: 'ss', quantities: ['id', 'gm'] }),
      ]),
    );
    expect(w.find((x) => x.rule === 'device-quantities')?.message).toContain(
      'tt\u00a0·\u00a027\u00a0°C (assumed)',
    );
  });
});

describe('device QA: conditions that carry different columns', () => {
  it('says the noise figures fall back where a column is missing, not that they go na', () => {
    const dev = generateDemoDevice();
    // The same device at another corner, exported without its gamma and gmb columns: γ is then
    // read back from sth against gm alone, and the γ-model figures drop the body-effect term.
    const bare = withoutColumns(dev, ['gamma', 'gmb']);
    const lacking: DeviceTable = {
      ...bare,
      id: { device: bare.id.device, condition: { corner: 'ss', temp: -40 } },
    };
    const w = validateDeviceConditions(soleDevice([dev, lacking])).find(
      (x) => x.rule === 'device-quantities',
    );
    expect(w?.message).toContain('the thermal-noise figures fall back');
    expect(w?.message).toContain('tt: γ from the table');
    expect(w?.message).toContain(
      'ss\u00a0·\u00a0−40\u00a0°C: measured · no gmb column: gamma, svth_m, vnth_m',
    );
  });
});

describe('the verdict of a point beside its completeness', () => {
  const tt = key('tt');
  const at = (t: DeviceTable): CharacterizedDevice => soleDevice([retag(t, 'tt', 27)]);
  const noDevices = (): undefined => undefined;

  it('reads a design that fails a requirement and is not complete as both', () => {
    // The matched mirror bank with its output rail at the top of its range: the output device is
    // asked for 1.6 V across it, above the 1.2 V the table holds, so it is not sized and what reads
    // it is withheld, while the matching budget, which does not read it, fails outright at a limit
    // of 2 % of one element's current. The verdict is non-compliant, since a requirement that fails
    // decides it whatever else is unknown, and completeness says the run is not complete.
    const doc0 = librarySheet('mirrors-bias/matched-mirror-bank.json');
    const max = doc0.params.find((p) => p.name === 'V_out')?.max;
    expect(max).toBe(1.6);
    const [run] = runConditions(
      withParams(doc0, { V_out: 1.6, match_target: 0.02 }),
      at(libTable),
      [tt],
      noDevices,
      REFS,
      tt,
    );
    expect(run.state).toBe('not-evaluated');
    expect(run.state === 'not-evaluated' && run.issues.map((i) => i.kind)).toEqual([
      'runtime-evaluation',
    ]);
    const v = run.points[0].verdict;
    expect(v?.verdict).toBe('non-compliant');
    expect(v?.failed.map((f) => [f.name, f.cause.kind])).toEqual([
      ['accumulated-matching', 'fails'],
    ]);
    expect(isComplete(run.result!)).toBe(false);
    expect(
      incompleteOn(run.result!.items!).find((i) => i.status === 'failed' && i.kind === 'device'),
    ).toMatchObject({
      name: 'givens',
      cause: { kind: 'outside-table', data: { quantity: 'vds' } },
    });
    const agg = aggregateConditionRuns([run]);
    expect(agg.verdict?.verdict).toBe('non-compliant');
    // Nothing was measured there, so no margin is read from it.
    expect(agg.worst).toBeNull();
  });

  it('keeps a wiring error found after the point is read apart from the failed requirement', () => {
    // A p cascode on a signed p table whose gate voltages cross zero, so the table records no
    // direction and the typed axis-sign selector (+1) stands. Its drain expression is written so
    // the device still sizes at -0.5 V; the DC walk then holds the selector to the table, an error
    // raised after the operating point was read. One hard check fails outright as well.
    const p = at(twoWayVgs(signedMirrorDemo(libTable)));
    const doc: SheetDoc = olderForm({
      title: 'p cascode',
      polarity: 'n',
      formatVersion: 2,
      params: [
        { name: 'VDD', value: 1.8, unit: 'V', class: 'independent' },
        { name: 'V_b', value: 1.4, unit: 'V', class: 'independent' },
        { name: 'V_out', value: 0.9, unit: 'V', class: 'independent' },
        { name: 'sp', value: 1, convention: 'axis-sign' },
      ],
      blocks: [
        {
          name: 'c',
          device: 'p',
          doc: {
            title: 'p device',
            polarity: 'p',
            params: [
              { name: 'vd', value: -0.5 },
              { name: 'vs', value: 0.4 },
            ],
            givens: { L: '0.5e-6', id: '10e-6', gm_id: '10', vds: 'vd', vsb: 'vs' },
            equations: [],
            checks: [],
            provides: ['vgs', 'id', 'gm', 'gds', 'W'],
          },
          params: { vd: 'sp*(V_out - V_b)', vs: 'VDD - V_b' },
          nodes: { d: 'out', g: 'g', s: 'b', b: 'vdd' },
        },
      ],
      levels: { vdd: 'VDD', b: 'V_b', out: 'V_out' },
      ports: ['g'],
      equations: [],
      checks: [{ id: 'never', kind: 'physical', lhs: '0', op: '>=', rhs: '1' }],
    });
    const [run] = runConditions(
      doc,
      at(libTable),
      [tt],
      (b) => (b === 'p' ? p : undefined),
      undefined,
      tt,
    );
    expect(run.state).toBe('not-evaluated');
    expect(aggregateConditionRuns([run]).verdict?.verdict).toBe('non-compliant');
    expect(run.result?.sizing).toBeUndefined();
    expect(run.result?.blocks?.[0].sizing?.ok).toBe(true);
    // The verdict is non-compliant, decided by the failed check alone.
    const v = run.points[0].verdict;
    expect(v?.verdict).toBe('non-compliant');
    expect(v?.failed.map((f) => [f.name, f.cause.kind])).toEqual([['never', 'fails']]);
    // The wiring error is the completeness answer: the selector, not determined by the netlist.
    expect(
      incompleteOn(run.result!.items!).map((i) => [
        i.name,
        i.status === 'failed' ? i.cause.kind : i.status,
        i.status === 'failed' ? i.cause.data : undefined,
      ]),
    ).toEqual([
      [
        'sp',
        'not-determined',
        expect.objectContaining({
          why: 'netlist',
          netlist: [{ problem: 'selector', devices: ['c'], param: 'sp' }],
        }),
      ],
    ]);
  });

  it('reads a margin only where the point is complete, whatever its verdict', () => {
    // The hi end is held and fails its check by 90 %. Complete, it owns the worst margin; with an
    // error it is not complete, its verdict alone does not admit it, and the centre owns it.
    const failing = end('hi', 'non-compliant', -0.9);
    const whole = aggregateConditionRuns([ran('tt', 'sized', 'compliant', 0.5, [failing])]);
    expect(whole.worst).toEqual({
      id: 'e',
      marginPct: -0.9,
      status: 'fail',
      key: tt,
      rangeEnd: 'hi',
    });
    const { items: _items, ...broke } = { ...failing, error: 'x' };
    expect(broke.verdict?.verdict).toBe('non-compliant');
    const unanswered = aggregateConditionRuns([ran('tt', 'sized', 'compliant', 0.5, [broke])]);
    expect(unanswered.worst).toEqual({ id: 'r', marginPct: 0.5, status: 'pass', key: tt });
  });

  it('reads no margin from a requirement that failed for a cause other than failing', () => {
    // A complete centre whose one check carries a number, while its requirement item failed
    // because its entry is not well formed: the number says nothing about the design.
    const run = ran('tt', 'sized', 'compliant', 0.5);
    const malformed: ConditionRun = {
      ...run,
      result: {
        ...(run.result as SheetResult),
        items: [
          {
            kind: 'requirement',
            path: [],
            name: 'r',
            status: 'failed',
            cause: {
              kind: 'not-read',
              data: { why: 'field', where: 'r', message: 'x', entry: 'tolerance' },
            },
          },
        ],
      },
    };
    expect(isComplete(malformed.result!)).toBe(true);
    const agg = aggregateConditionRuns([malformed]);
    expect(agg.worst).toBeNull();
    expect(agg.onLimit).toEqual([]);
    expect(worstPointByCheck([malformed]).size).toBe(0);
    // The same centre with its requirement ok gives the margin.
    expect(aggregateConditionRuns([run]).worst).toEqual({
      id: 'r',
      marginPct: 0.5,
      status: 'pass',
      key: tt,
    });
  });

  it('gives the verdict of the sheet beside the count of its points', () => {
    const noOp: RangeEndReport = {
      ...end('lo', 'undetermined', 0.5, 'no operating point'),
      verdict: { verdict: 'no-operating-point', failed: [] },
    };
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.5, [
        end('lo', 'compliant'),
        end('hi', 'non-compliant', -0.1),
      ]),
      ran('ss', 'checked', 'non-compliant', -0.2, [noOp, end('hi', 'undetermined', 0.5, 'broke')]),
      refusedAt('ff', undefined, 3),
    ]);
    expect(agg.verdict).toEqual({
      verdict: 'non-compliant',
      decidedBy: [{ key: tt, rangeEnd: 'hi' }, { key: key('ss') }],
    });
    expect(agg.checkedPoints).toEqual({
      compliant: 2,
      nonCompliant: 2,
      noOperatingPoint: 1,
      borderline: 0,
      undetermined: 1,
      notCalculated: 3,
      total: 9,
    });
  });
});

describe('what a set of condition runs says as data', () => {
  const noDevices = (): undefined => undefined;
  const primary = soleDevice([retag(dev, 'tt', 27), retag(dev, 'ss', 125)]);
  const tt = key('tt');
  const ss = key('ss', 125);

  it('gives the aggregate its verdict, the points its margins read and the status of the worst', () => {
    const agg = aggregateConditionRuns([
      ran('tt', 'sized', 'compliant', 0.4, [
        end('lo', 'compliant'),
        end('hi', 'non-compliant', -0.1),
      ]),
      ran('ss', 'checked', 'compliant', 0.2, [end('lo', 'undetermined', 0.5, 'broke')]),
      refusedAt('ff', undefined, 2),
    ]);
    expect(agg.verdict).toEqual({
      verdict: 'non-compliant',
      decidedBy: [{ key: key('tt'), rangeEnd: 'hi' }],
    });
    // Read: tt's three points and ss's centre; not ss lo (an error) nor ff's two (not calculated).
    expect(agg.marginPoints).toEqual({ read: 4, unreadable: 1, notCalculated: 2, total: 7 });
    expect(agg.worst).toMatchObject({ id: 'e', marginPct: -0.1, status: 'fail', rangeEnd: 'hi' });
  });

  it('says why a set of conditions was declined, as data', () => {
    // Several conditions and no base.
    const [none] = runConditions(constrainedDoc(), primary, [tt, ss], noDevices);
    expect(none.state === 'not-evaluated' && none.issues).toEqual([
      expect.objectContaining({ kind: 'no-design', reason: 'no-base' }),
    ]);
    // The base was not evaluated: T = 0.5 cannot be reached, so nothing is held at ss.
    const unreachable = constrainedDoc({
      params: [
        { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'T' } },
        { name: 'T', value: 0.5 },
      ],
      checks: [],
    });
    const [base, other] = runConditions(unreachable, primary, [tt, ss], noDevices, undefined, tt);
    expect(other.state === 'not-evaluated' && other.issues).toEqual([
      expect.objectContaining({ kind: 'no-design', reason: 'no-design-at-base', base: tt }),
    ]);
    // The base itself did not complete: its issue points at the failed items, and nothing else.
    expect(base.state).toBe('not-evaluated');
    if (base.state !== 'not-evaluated') return;
    const on = base.issues[0].kind === 'runtime-evaluation' ? base.issues[0].on : [];
    expect(on.length).toBeGreaterThan(0);
    const failed = incompleteOn(base.result!.items!).filter((i) => i.status === 'failed');
    expect(on).toEqual(failed.map((i) => ({ kind: i.kind, path: i.path, name: i.name })));
  });

  it('names the assumed levels a sized design is declined for, as item references', () => {
    const withDrain = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
    const device = soleDevice([retag(withDrain, 'tt', 27), retag(withDrain, 'tt', 85)]);
    const doc = olderForm(
      notACircuit({
        title: 'assumed drain',
        polarity: 'n',
        params: [
          { name: 'L', value: 0.5e-6 },
          { name: 'V_d', value: 0.6, unit: 'V', class: 'assumed' },
        ],
        givens: { L: 'L', gm_id: '12', id: '2e-5', vds: 'V_d' },
        equations: [],
        checks: [],
      }),
    );
    const [, held] = runConditions(
      doc,
      device,
      [key('tt'), key('tt', 85)],
      noDevices,
      undefined,
      key('tt'),
    );
    expect(held.state === 'not-evaluated' && held.issues).toEqual([
      expect.objectContaining({
        kind: 'assumed-level',
        names: [{ kind: 'value', path: [], name: 'V_d' }],
      }),
    ]);
  });

  it('points a sheet that does not validate at the item the sheet itself shows, with its cause', () => {
    const doc = constrainedDoc({
      checks: [{ id: 'floor', kind: 'physical', lhs: 'x', op: '>=', rhs: 'x_floor', tolPct: -1 }],
    });
    const run = runCondition(doc, primary, tt, noDevices);
    expect(run.state).toBe('not-evaluated');
    if (run.state !== 'not-evaluated') return;
    expect(run.issues.map((i) => i.kind)).toEqual(['invalid-sheet-or-ref']);
    const on = run.issues[0].kind === 'invalid-sheet-or-ref' ? run.issues[0].on : [];
    expect(on).toEqual([{ kind: 'requirement', path: [], name: 'floor' }]);
    // The same item, failed with the same cause, as in the list the sheet's own run gives.
    const mine = run.items?.find((i) => i.kind === 'requirement' && i.name === 'floor');
    const sheets = runSheet(doc, valuesOf(tableAt(primary, tt, undefined))).items?.find(
      (i) => i.kind === 'requirement' && i.name === 'floor',
    );
    expect(mine?.status).toBe('failed');
    expect(mine).toEqual(sheets);
  });

  it('runs a sheet that declares a name twice as runSheet does, and withholds what reads it', () => {
    const base = constrainedDoc({});
    const doc: SheetDoc = {
      ...base,
      equations: [
        ...base.equations,
        { name: 'twice', expr: '1' },
        { name: 'twice', expr: '2' },
        { name: 'reads', expr: 'twice+1' },
      ],
    };
    const run = runCondition(doc, primary, tt, noDevices);
    const alone = runSheet(doc, valuesOf(tableAt(primary, tt, undefined)));
    expect(run.result?.verdict?.verdict).toBe('undetermined');
    expect(run.result?.values).toEqual(alone.values);
    expect(run.result?.items).toEqual(alone.items);
    expect(run.result?.values.reads).toBeUndefined();
  });
});
