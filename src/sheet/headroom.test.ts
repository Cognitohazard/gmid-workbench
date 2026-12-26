// The headroom of each transistor that must be in saturation, over the design point and the ends of
// the operating range. Every expected number is the drain-source voltage that the transistor was
// sized at, less the V_DSAT of its full operating point, never a number read back from the function
// under test.

import { describe, expect, it } from 'vitest';
import { block, linesWithLibrary, regionOf, sheet, table } from './library.fixtures';
import {
  headroomOf,
  operatingPointOf,
  withParams,
  type SheetBlockReport,
  type SheetDoc,
} from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { wholeOlder } from './file/older.fixtures';
import { headroomOver } from './headroom';
import type { LinedSheet } from './lines';

const run = (doc: SheetDoc | LinedSheet): ReturnType<typeof runSheet> =>
  runSheet(doc, table, undefined, undefined, { operatingPoint: true });

type Sized = Pick<SheetBlockReport, 'sizing' | 'point'>;

/** V_DS less V_DSAT of a sized transistor, from its bias and its operating point. */
const expected = ({ sizing, point }: Sized): number =>
  Math.abs(sizing!.bias!.vds) - Math.abs(point!.vdsat);

/** The same of the transistor in a block at the design point. */
const fromSizing = (at: { blocks?: readonly SheetBlockReport[] }, name: string): number =>
  expected(at.blocks!.find((b) => b.name === name)!);

/** The same at a range end, whose report has no full operating point: V_DSAT is the limit of the
 *  transistor's own saturation check there. */
const atEnd = (e: { blocks?: SheetBlockReport[] }, name: string): number =>
  Math.abs(block(e as never, name).bias!.vds) - regionOf(e, name).rhsValue;

describe('the headroom of each transistor', () => {
  const ota = sheet('otas/five-transistor-ota.json');

  it('lists the transistors that must be in saturation, the least first, and no diode', () => {
    const res = run(ota);
    const list = headroomOf(res);
    // The mirror's diode side and the bias device are diode-connected, so they have no headroom.
    expect(list.map((d) => d.device).sort()).toEqual(['in', 'inr', 'ld', 'tail']);
    expect(list.map((d) => d.id).sort()).toEqual([
      'in.region',
      'inr.region',
      'ld.region',
      'tail.region',
    ]);
    const worst = list.map((d) => d.worst!.headroom);
    expect(worst).toEqual([...worst].sort((a, b) => a - b));
  });

  it('gives the value at the design point, and the least value with the range end where it is', () => {
    const res = run(ota);
    const ends = res.rangeEnds!;
    expect(ends.map((e) => e.name)).toEqual(['CM_dc=lo', 'CM_dc=hi']);
    for (const d of headroomOf(res)) {
      const points = [
        { at: {}, v: fromSizing(res, d.device) },
        ...ends.map((e) => ({ at: { rangeEnd: e.name }, v: atEnd(e, d.device) })),
      ];
      const least = points.reduce((a, b) => (b.v < a.v ? b : a));
      expect(d.here!.headroom).toBeCloseTo(points[0].v, 12);
      expect(d.worst!.headroom).toBeCloseTo(least.v, 12);
      expect(d.worst!.at).toEqual(least.at);
      expect(d.here!.vds - d.here!.vdsat).toBeCloseTo(d.here!.headroom, 12);
    }
    // A low input pulls the tail node down, and a high one lifts the source of the pair.
    const of = (name: string) => headroomOf(res).find((d) => d.device === name)!;
    expect(of('tail').worst!.at).toEqual({ rangeEnd: 'CM_dc=lo' });
    expect(of('inr').worst!.at).toEqual({ rangeEnd: 'CM_dc=hi' });
  });

  it('gives a negative headroom to a transistor that is out of saturation', () => {
    const res = run(withParams(ota, { CM_lo: 0.75 }));
    const [least] = headroomOf(res);
    const lo = res.rangeEnds!.find((e) => e.name === 'CM_dc=lo')!;
    expect(regionOf(lo, 'tail').status).toBe('fail');
    expect(least.device).toBe('tail');
    expect(least.worst!.headroom).toBeLessThan(0);
    expect(least.here!.headroom).toBeGreaterThan(0);
  });

  it('leaves out a range end that was not run', () => {
    const res = run(ota);
    const rangeEnds = res.rangeEnds!.map((e) => ({ ...e, verdict: undefined }));
    for (const d of headroomOf({ ...res, rangeEnds } as never)) {
      expect(d.worst!.headroom).toBe(d.here!.headroom);
      expect(d.worst!.at).toEqual({});
      expect(d.without).toEqual([{ rangeEnd: 'CM_dc=lo' }, { rangeEnd: 'CM_dc=hi' }]);
    }
  });

  it('counts a range end where another requirement has no number', () => {
    // The square root of a negative number at the lower end, and only there.
    const doc: LinedSheet = {
      ...ota,
      equations: [...ota.equations, { name: 'root', expr: 'sqrt(CM_dc - CM_lo - 0.01)' }],
      checks: [...ota.checks, { id: 'root', kind: 'spec', lhs: 'root', op: '>=', rhs: '0' }],
    };
    const res = run(doc);
    const lo = res.rangeEnds!.find((e) => e.name === 'CM_dc=lo')!;
    expect(lo.error).toContain('root');
    expect(headroomOf(res)).toEqual(headroomOf(run(ota)));
  });

  it('gives none to a switch, which must be in triode', () => {
    const res = run(sheet('stages/sampling-switch.json'));
    expect(regionOf(res, 'sw').region).toBe('triode');
    expect(headroomOf(res)).toEqual([]);
  });

  it('gives none to a diode-connected transistor', () => {
    const res = run(linesOfFile(oneTransistor({ L: 0.5e-6, id: 1e-5, gm_id: 10, diode: true })));
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(headroomOf(res)).toEqual([]);
  });

  it('names the older sheet’s own transistor by an empty path', () => {
    const res = run(wholeOlder('stages/source-follower'));
    const [own, ...rest] = headroomOf(res);
    expect(rest).toEqual([]);
    expect([own.id, own.device]).toEqual(['region', '']);
    expect(own.here!.headroom).toBeCloseTo(
      expected({ sizing: res.sizing, point: operatingPointOf(res.values, res.sizing!) }),
      12,
    );
  });

  it('names a transistor in a nested block by the path of the block', () => {
    const name = 'stages/cs-amp-current-source-load';
    const outer = linesWithLibrary({
      formatVersion: 3,
      title: 'outer',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'stage1', ref: name, ports: { in: null, vbp: null } }],
    });
    const res = run(outer);
    const inner = run(sheet('stages/cs-amp-current-source-load.json'));
    const list = headroomOf(res);
    expect(list.map((d) => d.device)).toEqual(headroomOf(inner).map((d) => `stage1.${d.device}`));
    expect(list.map((d) => d.device).sort()).toEqual(['stage1.in', 'stage1.load']);
    for (const d of list)
      expect(d.here!.headroom).toBeCloseTo(fromSizing(inner, d.device.split('.')[1]), 12);
  });

  it('puts a transistor whose headroom is not known last, with no number', () => {
    const check = (margin: number) => ({
      id: 'region',
      kind: 'region' as const,
      lhs: 'abs(vds)',
      op: '>=' as const,
      rhs: 'vdsat',
      lhsValue: 0.2 + margin,
      rhsValue: 0.2,
      margin,
      marginPct: margin / 0.2,
      status: Number.isFinite(margin) ? ('pass' as const) : ('na' as const),
      region: 'saturation' as const,
    });
    const blocks = [
      { name: 'a', checks: [check(NaN)] },
      { name: 'b', checks: [check(0.1)] },
    ] as unknown as SheetBlockReport[];
    const list = headroomOver([{ run: { checks: [], blocks }, at: 'here' }]);
    expect(list.map((d) => d.device)).toEqual(['b', 'a']);
    expect(list.map((d) => d.without)).toEqual([[], ['here']]);
    expect(list[1].worst).toBeUndefined();
  });
});
