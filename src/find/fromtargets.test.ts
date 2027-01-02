// The search for a design from its targets, over whole sheets at two conditions.

import { describe, expect, it } from 'vitest';
import { groupDevices, missedChecks, runConditions } from '../corners';
import { lookupOf, SLOW, TYPICAL } from '../corners/conditions.fixtures';
import { signedMirrorDemo } from '../demo';
import { linesOfFile, reversed } from '../sheet/file/file.fixtures';
import { sheet, wholeFile } from '../sheet/library.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { slow, table } from '../sheet/mix/mix.fixtures';
import { finished, openedIn } from '../sheet/opensheet.fixtures';
import type { Range } from '../sheet/span';
import { withParams } from '../sheet/types';
import type { DeviceTable } from '../types';
import { designFromTargets, designsFromTargets, type TargetsAsked } from './fromtargets';

const deviceOf = (name: string, channel: (t: DeviceTable) => DeviceTable) =>
  groupDevices(
    [[table, TYPICAL] as const, [slow, SLOW] as const].map(([t, condition]) => ({
      ...channel(t),
      id: { device: name, condition },
    })),
  )[0];
const devices = { n: deviceOf('n', (t) => t), p: deviceOf('p', signedMirrorDemo) };

/** A sheet with each choice up to three times smaller or larger than its number. */
function asked(doc: LinedSheet): TargetsAsked & { readonly open: ReadonlyMap<string, Range> } {
  const { pass } = finished(doc, table, undefined, {});
  const numberOf = new Map(doc.params.map(({ name, value }) => [`p:${name}`, value]));
  return {
    doc,
    open: new Map(
      [...openedIn(pass.of.circuit).keys()].map((id) => {
        const value = numberOf.get(id)!;
        return [id.slice(2), [value / 3, value * 3]];
      }),
    ),
    device: devices.n,
    keys: [TYPICAL, SLOW],
    deviceOf: lookupOf(devices),
  };
}

const OTA = 'otas/five-transistor-ota.json';
const MIRROR = 'mirrors-bias/wide-swing-cascode-mirror.json';
const STAGE = 'stages/common-gate.json';

describe('a design from its targets', () => {
  it.each([OTA, MIRROR, 'stages/cs-amp-diode-load.json'])(
    'meets them at every condition and at the ends of the operating range: %s',
    (path) => {
      const of = asked(sheet(path));
      const { runs, chosen, why, isFound } = designFromTargets(of);
      expect([why, isFound]).toEqual([undefined, true]);
      const verdicts = runs!.flatMap(({ points }) => points.map(({ verdict }) => verdict?.verdict));
      expect(verdicts.length).toBeGreaterThan(1);
      expect(new Set(verdicts)).toEqual(new Set(['compliant']));
      expect(Object.keys(chosen!).sort()).toEqual([...of.open.keys()].sort());
      for (const [name, [low, high]] of of.open) {
        expect(chosen![name]).toBeGreaterThanOrEqual(low);
        expect(chosen![name]).toBeLessThanOrEqual(high);
      }
    },
  );

  it('has no transistor below the smallest width of its table', () => {
    const of = asked(sheet('stages/cs-amp-diode-load.json'));
    const narrowest = ({ runs }: ReturnType<typeof designFromTargets>): number =>
      Math.min(...runs![0].result!.transistors!.map(({ values }) => values.W!));
    const free = narrowest(designFromTargets(of));
    const minWidth = 3 * free;
    const wide = (t: DeviceTable): DeviceTable => ({ ...t, meta: { ...t.meta, minWidth } });
    const own = {
      n: deviceOf('n', wide),
      p: deviceOf('p', (t) => wide(signedMirrorDemo(t))),
    };
    const found = designFromTargets({ ...of, device: own.n, deviceOf: lookupOf(own) });
    expect(found.isFound).toBe(true);
    expect(narrowest(found)).toBeGreaterThanOrEqual(minWidth);
  });

  it('does not depend on the numbers that the sheet has for its choices', () => {
    const of = asked(sheet(MIRROR));
    const others = withParams(
      of.doc,
      Object.fromEntries([...of.open].map(([name, [low, high]], i) => [name, i % 2 ? low : high])),
    );
    expect(designFromTargets({ ...of, doc: others }).chosen).toEqual(designFromTargets(of).chosen);
  });

  it.each([OTA, MIRROR, 'stages/cascode-cs-amp.json'])(
    'is the same for any order of the entries in the file: %s',
    (path) => {
      const file = wholeFile(path.replace('.json', ''));
      const [one, other] = [file, reversed(file)].map((of) => asked(linesOfFile(of)));
      const turned = { ...other, open: new Map([...other.open].reverse()) };
      expect(turned.doc.params.map(({ name }) => name)).not.toEqual(
        one.doc.params.map(({ name }) => name),
      );
      const [{ chosen, goal }, again] = [one, turned].map((of) => designFromTargets(of));
      expect(again.chosen).toEqual(chosen);
      expect(again.goal).toBe(goal);
    },
  );

  it('needs no design in the middle of the ranges', () => {
    const of = asked(sheet(STAGE));
    const [low, high] = of.open.get('R_load')!;
    const wide: Range = [low, 1000 * high];
    const open = new Map([...of.open, ['R_load', wide] as const]);
    const middle = Object.fromEntries([...open].map(([name, [a, b]]) => [name, Math.sqrt(a * b)]));
    const { device, keys, deviceOf } = of;
    const [inTheMiddle] = runConditions(
      withParams(of.doc, middle),
      device,
      keys,
      deviceOf,
      keys[0],
    );
    expect(inTheMiddle.points[0].verdict?.verdict).toBe('no-operating-point');
    const { isFound, why } = designFromTargets({ ...of, open });
    expect([why, isFound]).toEqual([undefined, true]);
  });

  it('gives the design that it has after each step, and then better ones', () => {
    const steps = [...designsFromTargets(asked(sheet(MIRROR)))];
    const found = steps.findIndex(({ isFound }) => isFound);
    expect(found).toBeGreaterThan(0);
    for (const { chosen } of steps) expect(chosen).toBeDefined();
    const goals = steps.slice(found).map(({ runs, goal }) => {
      const verdicts = runs!.flatMap(({ points }) => points.map((point) => point.verdict?.verdict));
      expect(new Set(verdicts)).toEqual(new Set(['compliant']));
      return goal!;
    });
    goals.forEach((goal, i) => expect(goal).toBeLessThanOrEqual(goals[Math.max(i - 1, 0)]));
    expect(goals.at(-1)).toBeLessThan(goals[0] - 0.01);
  });

  it('takes no transistor out of its region and no choice out of its range for a target that none can meet', () => {
    const of = asked(sheet(STAGE));
    const { value } = of.doc.params.find(({ name }) => name === 'GBW_target')!;
    const doc = withParams(of.doc, { GBW_target: 16 * value });
    const missedBy = [5e-6, 1e-5].map((low) => {
      const open = new Map([...of.open, ['I_bias', [low, 6e-5]] as const]);
      const missed = missedChecks(designFromTargets({ ...of, doc, open }).runs!);
      expect(missed.map(({ ref }) => ref.name)).toEqual(['gbw-margin']);
      return missed[0].fails!.marginPct;
    });
    // The low end of the current limits nothing, so the design does not depend on it.
    expect(missedBy[0]).toBeLessThan(-0.02);
    expect(Math.abs(missedBy[0] - missedBy[1])).toBeLessThan(0.002);
  });

  it('says that none exists where the lines rule out every part', () => {
    const doc = sheet(STAGE);
    const targets = doc.params.filter(({ name }) => name === 'GBW_target' || name === 'GBW');
    expect(targets).toHaveLength(1);
    const harder = withParams(doc, { [targets[0].name]: 1000 * targets[0].value });
    const { isNone, isFound, runs } = designFromTargets({ ...asked(doc), doc: harder });
    expect([isNone, isFound]).toEqual([true, false]);
    // The closest design stands beside that, with what it misses.
    const verdicts = runs!.flatMap(({ points }) => points.map(({ verdict }) => verdict?.verdict));
    expect(verdicts).toContain('non-compliant');
  });
});
