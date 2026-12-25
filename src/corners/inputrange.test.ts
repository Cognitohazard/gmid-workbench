// The input range of a sized design. The expectations on one differential pair are formed by hand
// from the closed forms of the demo model. On the library, the ends are held against the range ends
// that the evaluation already checks.

import { describe, it, expect } from 'vitest';
import {
  groupDevices,
  type CharacterizedDevice,
  type ConditionKey,
  type DeviceLookup,
} from './index';
import { runTrials as runConditions } from './trial.fixtures';
import { inputRanges, inputVoltage, type InputEnd, type InputRange } from './inputrange';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { treeCheckResults, type SheetDoc } from '../sheet';
import {
  REFS,
  VA_PER_L,
  VGS_GMID10_L05,
  VGS_GMID12_L05,
  loadLibrary,
  sourceNodeUnder,
  table,
  vdsatDemo,
  vgsAtBody,
  vgsForCurrentRatio,
} from '../sheet/library.fixtures';
import { olderForm } from '../sheet/lines.fixtures';
import type { DeviceTable } from '../types';

const TT: ConditionKey = { corner: 'tt', temp: 27 };
const deviceOn = (t: DeviceTable): CharacterizedDevice => groupDevices([t])[0];
const demo = deviceOn(table);
const none: DeviceLookup = () => undefined;

const L = 0.5e-6;
const TYPED = { VDD: 1.8, V_out: 0.9, CM: 1.05, CM_lo: 1, CM_hi: 1.15 };

type Block = NonNullable<SheetDoc['blocks']>[number];

/** A block that sizes one transistor for a current and a gm/ID. */
const transistor = (
  name: string,
  at: { id: string; gm_id: number; vds: string; vsb?: string },
  nodes: Block['nodes'],
  doc: Partial<SheetDoc> = {},
): Block => ({
  name,
  nodes,
  params: { I: at.id, vd: at.vds, vb: at.vsb ?? '0' },
  doc: {
    title: name,
    polarity: 'n',
    params: [
      { name: 'I', value: 1e-5, unit: 'A' },
      { name: 'vd', value: 0.4, unit: 'V' },
      { name: 'vb', value: 0, unit: 'V' },
    ],
    givens: { L: String(L), id: 'I', gm_id: String(at.gm_id), vds: 'vd', vsb: 'vb' },
    equations: [],
    checks: [],
    provides: ['vgs', 'id'],
    ...doc,
  },
});

const PAIR = [
  { d: 'outn', g: 'inp', s: 'tail', b: 'gnd' },
  { d: 'outp', g: 'inn', s: 'tail', b: 'gnd' },
];
const TAIL = { d: 'tail', g: 'vb', s: 'gnd', b: 'gnd' };

/** An NMOS pair on a tail transistor, with its outputs held at `V_out`. `inputRanges` reads only a sheet
 *  of the older form. */
const pair = (typed: Partial<typeof TYPED> = {}, more: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    title: 'Pair',
    formatVersion: 2,
    params: [
      ...Object.entries({ ...TYPED, ...typed }).map(([name, value]) => ({
        name,
        value,
        unit: 'V',
        class: 'independent' as const,
      })),
      {
        name: 'V_tail',
        value: 0.4,
        min: 0.05,
        max: 0.85,
        unit: 'V',
        designConstraint: { lhs: 'V_tail + in__vgs', rhs: 'CM' },
      },
    ],
    blocks: [
      transistor('tail', { id: '2e-5', gm_id: 10, vds: 'V_tail' }, TAIL),
      transistor('in', { id: '1e-5', gm_id: 12, vds: 'V_out - V_tail', vsb: 'V_tail' }, PAIR),
    ],
    equations: [],
    checks: [],
    operatingAxes: [{ param: 'CM', lo: 'CM_lo', hi: 'CM_hi' }],
    levels: { inp: 'CM', inn: 'CM', outn: 'V_out', outp: 'V_out', vdd: 'VDD' },
    ports: ['vb', 'vdd'],
    ...more,
  } satisfies SheetDoc as SheetDoc);

const rangesOf = (doc: SheetDoc, device = demo, deviceOf = none): InputRange[] =>
  inputRanges(doc, device, TT, deviceOf, REFS);
const rangeOf = (doc: SheetDoc, device = demo): InputRange => {
  const ranges = rangesOf(doc, device);
  expect(ranges).toHaveLength(1);
  return ranges[0];
};
const valueOf = (end: InputEnd): number => end.value ?? NaN;
const deviceAt = (end: InputEnd): string | undefined =>
  end.value !== undefined && end.by.kind === 'transistor' ? end.by.device : undefined;

/** The input voltages at which the tail transistor and the pair of `pair` have V_DS = V_DSAT, by hand.
 *  `drain` is the drain voltage of the transistor above the node: the pair's own, or that of another
 *  one with the same gm/ID and current. The widths and the currents stay from the design, so V_GS
 *  moves only with the term 1 + V_DS/V_A of the current. `least` is the headroom that both must keep,
 *  at a voltage of the node between them. */
const byHand = (
  typed: Partial<typeof TYPED> = {},
  drain = { ...TYPED, ...typed }.V_out,
  least = (_node: number): number => 0,
): { tail: number; above: number } => {
  const { V_out, CM } = { ...TYPED, ...typed };
  const VA = VA_PER_L * L;
  const node = sourceNodeUnder(CM, VGS_GMID12_L05);
  const held = (vgs: number, vdsSized: number, vds: number): number =>
    vgsForCurrentRatio(vgs, (1 + vdsSized / VA) / (1 + vds / VA));
  const input = (v: number): number =>
    v + vgsAtBody(held(VGS_GMID12_L05, V_out - node, V_out - v), v);
  let [low, high] = [0.2, drain - 0.2];
  // V_DSAT moves far less than the voltage it is read at, so each pass is closer than the last.
  for (let i = 0; i < 40; i++) {
    low = vdsatDemo(held(VGS_GMID10_L05, node, low), L) + least(low);
    high = drain - vdsatDemo(held(VGS_GMID12_L05, drain - node, drain - high), L) - least(high);
  }
  return { tail: input(low), above: input(high) };
};

/** Each end that a transistor sets, with the transistors out of saturation 1 mV inside it and 1 mV
 *  outside it. The same design is evaluated there, as a range end of the sheet. The search range of
 *  the node is widened, because the author's suits the typed input voltages. */
function aroundEnds(doc: SheetDoc, { input, low, high }: InputRange) {
  const ends = [low, high].flatMap((end, i) =>
    end.value !== undefined && end.by.kind === 'transistor'
      ? [{ at: end.value, device: end.by.device, out: i === 0 ? -1e-3 : 1e-3 }]
      : [],
  );
  const operatingRange = ends.flatMap(({ at, out }, i) => [
    { name: `in${i}`, set: { [input]: String(at - out) } },
    { name: `out${i}`, set: { [input]: String(at + out) } },
  ]);
  const params = doc.params.map((p) =>
    p.designConstraint?.rhs === input ? { ...p, max: 0.9 } : p,
  );
  const [run] = runConditions({ ...doc, params, operatingRange }, demo, [TT], none, REFS);
  const verdicts = new Map(run.result!.rangeEnds!.map((e) => [e.name, e.verdict?.verdict]));
  const outAt = (point: string): string[] => {
    expect(verdicts.get(point)).toMatch(/^(non-)?compliant$/);
    return [...treeCheckResults(run.result!)].flatMap(([id, c]) =>
      id.startsWith(`${point}@`) && id.endsWith('.region') && c.margin < 0
        ? [id.slice(point.length + 1, -'.region'.length)]
        : [],
    );
  };
  return ends.map(({ device }, i) => ({
    device,
    inside: outAt(`in${i}`),
    outside: outAt(`out${i}`),
  }));
}

describe('the input range of a differential pair', () => {
  it('ends where the tail transistor and the pair leave saturation', () => {
    const r = rangeOf(pair());
    const hand = byHand();
    expect([deviceAt(r.low), deviceAt(r.high)]).toEqual(['tail', 'in']);
    expect(valueOf(r.low)).toBeCloseTo(hand.tail, 3);
    expect(valueOf(r.high)).toBeCloseTo(hand.above, 3);
    expect(r).toMatchObject({ input: 'CM', typed: 1.05, set: {}, rails: [0, 1.8] });
  });

  it('compares the asked range with the ends', () => {
    const { low, high, ...r } = rangeOf(pair());
    expect(r.asked).toEqual([1, 1.15]);
    expect(r.status).toBe('pass');
    expect(r.margin).toBeCloseTo(Math.min(1 - valueOf(low), valueOf(high) - 1.15), 12);
    const past = rangeOf(pair({ CM_lo: valueOf(low) - 0.02 }));
    expect(past.status).toBe('fail');
    expect(past.margin).toBeCloseTo(-0.02, 9);
  });

  it('asks for nothing where the sheet has no operating range', () => {
    const r = rangeOf(pair({}, { operatingAxes: undefined }));
    expect(deviceAt(r.low)).toBe('tail');
    expect(r).not.toHaveProperty('asked');
    expect(r).not.toHaveProperty('status');
    expect(r).not.toHaveProperty('margin');
  });

  it('is found where the typed input voltage lies outside it', () => {
    const typed = { CM: 0.7, CM_lo: 0.7, CM_hi: 0.9 };
    const r = rangeOf(pair(typed));
    const hand = byHand(typed);
    expect(hand.tail).toBeGreaterThan(0.7);
    expect([deviceAt(r.low), deviceAt(r.high)]).toEqual(['tail', 'in']);
    expect(valueOf(r.low)).toBeCloseTo(hand.tail, 3);
    expect(valueOf(r.high)).toBeCloseTo(hand.above, 3);
    expect(r.status).toBe('fail');
    expect(r.margin).toBeCloseTo(0.7 - valueOf(r.low), 12);
  });

  it('has an end at the typed input voltage where a transistor is at its limit there', () => {
    const end = valueOf(rangeOf(pair()).low);
    const r = rangeOf(pair({}, { operatingRange: [{ name: 'lo', set: { CM: String(end) } }] }));
    expect(deviceAt(r.low)).toBe('tail');
    expect(r.margin).toBeCloseTo(0, 6);
  });

  it('has a low end above its high end where no input voltage does', () => {
    const typed = { V_out: 0.4, CM: 0.83, CM_lo: 0.8, CM_hi: 0.9 };
    const r = rangeOf(pair(typed));
    const hand = byHand(typed);
    expect(hand.tail).toBeGreaterThan(hand.above);
    expect([deviceAt(r.low), deviceAt(r.high)]).toEqual(['tail', 'in']);
    expect(valueOf(r.low)).toBeCloseTo(hand.tail, 3);
    expect(valueOf(r.high)).toBeCloseTo(hand.above, 3);
    expect(r.status).toBe('fail');
    expect(r.margin).toBeLessThan(0);
  });
});

describe('a least headroom', () => {
  /** `doc` with a least headroom for the whole sheet, which only its lines can state. */
  const withLeast = (min: string, kind: 'spec' | 'advisory' = 'spec', doc = pair()): SheetDoc =>
    Object.assign(doc, { headroom: { min, kind } });

  it('sets both ends where it is critical', () => {
    const r = rangeOf(withLeast('60m'));
    const hand = byHand({}, TYPED.V_out, () => 0.06);
    expect(valueOf(r.low)).toBeCloseTo(hand.tail, 4);
    expect(valueOf(r.high)).toBeCloseTo(hand.above, 4);
    expect(r.low).toMatchObject({ by: { kind: 'transistor', device: 'tail', least: 0.06 } });
    expect(r.high).toMatchObject({ by: { kind: 'transistor', device: 'in', least: 0.06 } });
  });

  it('leaves the ends as they are where it is advisory', () => {
    expect(rangeOf(withLeast('60m', 'advisory'))).toEqual(rangeOf(pair()));
  });

  it('is read at the end itself where it moves with the input voltage', () => {
    const r = rangeOf(withLeast('V_tail/5'));
    const hand = byHand({}, TYPED.V_out, (node) => node / 5);
    expect(valueOf(r.low)).toBeCloseTo(hand.tail, 4);
    expect(valueOf(r.high)).toBeCloseTo(hand.above, 4);
  });

  it('is read in the names of the block that states it, and the larger one counts', () => {
    const m = transistor(
      'm',
      { id: '2e-5', gm_id: 10, vds: 'V' },
      { d: 'd', g: 'g', s: 'gnd', b: 'gnd' },
    );
    const block = (min: string): Block => ({
      name: 'source',
      params: { V: 'V_tail' },
      ports: { d: 'tail', g: 'vb' },
      doc: withLeast(min, 'spec', {
        title: 'Source',
        formatVersion: 2,
        params: [{ name: 'V', value: 0.4, unit: 'V' }],
        ports: ['d', 'g'],
        blocks: [m],
        equations: [],
        checks: [],
      }),
    });
    const at = (min: string): InputEnd =>
      rangeOf(withLeast('20m', 'spec', { ...pair(), blocks: [block(min), pair().blocks![1]] })).low;
    const hand = (least: (node: number) => number): number => byHand({}, TYPED.V_out, least).tail;
    expect(deviceAt(at('V/5'))).toBe('source.m');
    expect(valueOf(at('V/5'))).toBeCloseTo(
      hand((node) => node / 5),
      4,
    );
    expect(valueOf(at('5m'))).toBeCloseTo(
      hand(() => 0.02),
      4,
    );
  });

  it('leaves no end where its limit has no number', () => {
    const why = { kind: 'no-answer', stop: { failed: [{ name: 'least headroom' }] } };
    expect(rangeOf(withLeast('nosuch'))).toMatchObject({ low: { why }, high: { why } });
  });
});

describe('an end that no transistor sets', () => {
  const highOut = { V_out: 1.8, CM_hi: 1.5 };
  const reaching = (vsb: number): CharacterizedDevice =>
    deviceOn(
      generateDemoDevice({
        vds: { min: 0, max: 1.8, step: 0.05 },
        vsb: { min: 0, max: vsb, step: 0.05 },
      }),
    );

  it('is the supply where every transistor is in saturation there', () => {
    const r = rangeOf(pair(highOut), reaching(1.2));
    expect(r.high).toEqual({ value: 1.8, by: { kind: 'rail' } });
    expect(r.status).toBe('pass');
    expect(r).not.toHaveProperty('atLeast');
  });

  it('is the end of the table where a device is read beyond it first', () => {
    const r = rangeOf(pair({ ...highOut, CM_lo: 1.05 }), reaching(0.8));
    // The pair's source is at 0.8 V there, and its V_GS is what the current asks for.
    const VA = VA_PER_L * L;
    const sized = sourceNodeUnder(1.05, VGS_GMID12_L05);
    const vgs = vgsForCurrentRatio(VGS_GMID12_L05, (1 + (1.8 - sized) / VA) / (1 + 1 / VA));
    expect(valueOf(r.high)).toBeCloseTo(0.8 + vgsAtBody(vgs, 0.8), 3);
    expect(r.high).toMatchObject({
      by: { kind: 'table', outside: { device: 'in', quantity: 'vsb', held: [0, 0.8] } },
    });
  });

  it('gives a margin that is at least a number, or none where the asked range goes past it', () => {
    const at = valueOf(rangeOf(pair({ ...highOut, CM_lo: 1.05 }), reaching(0.8)).high);
    const near = rangeOf(pair({ ...highOut, CM_lo: 1.05, CM_hi: at - 0.01 }), reaching(0.8));
    expect(near).toMatchObject({ status: 'pass', atLeast: true });
    expect(near.margin).toBeCloseTo(0.01, 9);
    const past = rangeOf(pair({ ...highOut, CM_lo: 1.05, CM_hi: at + 0.01 }), reaching(0.8));
    expect(past).not.toHaveProperty('status');
    expect(past).not.toHaveProperty('margin');
    // The low end still decides a range that goes past it.
    const low = rangeOf(pair({ ...highOut, CM_lo: 0.7, CM_hi: at + 0.01 }), reaching(0.8));
    expect(low.status).toBe('fail');
    expect(low.margin).toBeCloseTo(0.7 - valueOf(low.low), 12);
  });

  it('is ground for the same pair upside down, with PMOS transistors', () => {
    const n = rangeOf(pair({ ...highOut, CM_lo: 1.05 }), reaching(1.2));
    const p = deviceOn(
      signedMirrorDemo(
        generateDemoDevice({
          vds: { min: 0, max: 1.8, step: 0.05 },
          vsb: { min: 0, max: 1.2, step: 0.05 },
        }),
      ),
    );
    const flip = (doc: SheetDoc): SheetDoc => ({
      ...doc,
      params: [
        ...Object.entries({ VDD: 1.8, V_out: 0, CM: 0.75, CM_lo: 0.3, CM_hi: 0.75 }).map(
          ([name, value]) => ({ name, value, unit: 'V', class: 'independent' as const }),
        ),
        {
          name: 'V_tail',
          value: 1.4,
          min: 0.95,
          max: 1.75,
          unit: 'V',
          designConstraint: { lhs: 'CM', rhs: 'V_tail + in__vgs' },
        },
      ],
      blocks: [
        transistor(
          'tail',
          { id: '2e-5', gm_id: 10, vds: 'V_tail - VDD' },
          { d: 'tail', g: 'vb', s: 'vdd', b: 'vdd' },
          { polarity: 'p' },
        ),
        transistor(
          'in',
          { id: '1e-5', gm_id: 12, vds: 'V_out - V_tail', vsb: 'VDD - V_tail' },
          PAIR.map((w) => ({ ...w, b: 'vdd' })),
          { polarity: 'p' },
        ),
      ],
    });
    const r = rangeOf(flip(pair()), p);
    expect(r.low).toEqual({ value: 0, by: { kind: 'rail' } });
    expect(deviceAt(r.high)).toBe('tail');
    expect(valueOf(r.high)).toBeCloseTo(1.8 - valueOf(n.low), 6);
  });
});

describe('a transistor away from the node', () => {
  /** A transistor of its own branch at a typed drain-source voltage. */
  const branch = (vds: string): Block =>
    transistor('out', { id: '1e-5', gm_id: 12, vds }, { d: 'x', g: 'vb', s: 'gnd', b: 'gnd' });
  const withBranch = (vds: string): SheetDoc => {
    const doc = pair();
    return { ...doc, blocks: [...doc.blocks!, branch(vds)], ports: [...doc.ports!, 'x'] };
  };

  it('leaves no range where it is out of saturation whatever the input is', () => {
    const r = rangeOf(withBranch('0.05'));
    expect(r.low).toEqual({ why: { kind: 'out', device: 'out' } });
    expect(r.high).toEqual(r.low);
    expect(r.status).toBe('fail');
    expect(r).not.toHaveProperty('margin');
  });

  it('sets an end where it leaves saturation first', () => {
    // Its drain falls as the input rises, and it leaves saturation before the pair does.
    const r = rangeOf(withBranch('0.5 - V_tail'));
    const hand = byHand({}, 0.5);
    expect(deviceAt(r.low)).toBe('tail');
    expect(deviceAt(r.high)).toBe('out');
    expect(hand.above).toBeLessThan(byHand().above);
    expect(valueOf(r.high)).toBeCloseTo(hand.above, 3);
  });

  it('has its limit found from the voltages beside it where the sheet has two of them', () => {
    // Its V_DS is smallest at one voltage of the node. It is out of saturation around that voltage and
    // in saturation on both sides, so a search over the whole range of the node sees no change of sign.
    const doc = withBranch('0.05 + 1.5*abs(V_tail - 0.35)');
    const r = rangeOf(doc);
    expect([deviceAt(r.low), deviceAt(r.high)]).toEqual(['tail', 'out']);
    expect(valueOf(r.high)).toBeLessThan(r.typed);
    expect(aroundEnds(doc, r)).toEqual([
      { device: 'tail', inside: [], outside: ['tail'] },
      { device: 'out', inside: [], outside: ['out'] },
    ]);
    expect(r.status).toBe('fail');
    expect(r.margin).toBeCloseTo(valueOf(r.high) - 1.15, 12);
  });

  it('leaves no number for an end where it is out of saturation halfway there', () => {
    const r = rangeOf(withBranch('0.05 + 1.5*abs(V_tail - 0.55)'));
    expect(deviceAt(r.low)).toBe('tail');
    const halfway = (r.typed + byHand().above) / 2;
    expect(r.high).toEqual({
      why: { kind: 'inside', device: 'out', at: expect.closeTo(halfway, 3) },
    });
    expect(r).not.toHaveProperty('status');
  });

  it('is named by its path where it is inside a block', () => {
    const doc = pair();
    const [tail, input] = doc.blocks!;
    const [flat] = rangesOf(doc);
    // The equation keeps the block a sheet of its own.
    const equations = [{ name: 'twice', expr: '2*id', unit: 'A' }];
    const own = { ...tail, doc: { ...tail.doc!, equations } };
    const block: Block = {
      name: 'source',
      params: { V: 'V_tail' },
      ports: { d: 'tail', g: 'vb' },
      doc: {
        title: 'Source',
        formatVersion: 2,
        params: [{ name: 'V', value: 0.4, unit: 'V' }],
        ports: ['d', 'g'],
        blocks: [
          transistor(
            'm',
            { id: '2e-5', gm_id: 10, vds: 'V' },
            { d: 'd', g: 'g', s: 'gnd', b: 'gnd' },
          ),
        ],
        equations: [],
        checks: [],
      },
    };
    for (const [b, path] of [
      [own, 'tail'],
      [block, 'source.m'],
    ] as const) {
      const r = rangeOf({ ...doc, blocks: [b, input] });
      expect(deviceAt(r.low)).toBe(path);
      expect(valueOf(r.low)).toBeCloseTo(valueOf(flat.low), 6);
    }
  });

  it('does not set an end where the sheet states another region for it', () => {
    const doc = pair();
    const [tail, input] = doc.blocks!;
    const free = { ...tail.doc!, givens: { ...tail.doc!.givens!, region: 'none' as const } };
    const r = rangeOf({ ...doc, blocks: [{ ...tail, doc: free }, input] });
    expect(deviceAt(r.low)).toBeUndefined();
    expect(deviceAt(r.high)).toBe('in');
  });
});

describe('what the operating range sets beside the input', () => {
  it('gives one range for each of its values', () => {
    const typed = { V_out: 1.1, CM_hi: 1.1 };
    const doc = pair(typed, {
      operatingAxes: [
        { param: 'V_out', lo: '0.9', hi: '1.1' },
        { param: 'CM', lo: 'CM_lo', hi: 'CM_hi' },
      ],
    });
    const ranges = rangesOf(doc);
    expect(ranges.map((r) => r.set)).toEqual([{ V_out: 0.9 }, { V_out: 1.1 }]);
    expect(ranges.map((r) => r.asked)).toEqual([
      [1, 1.1],
      [1, 1.1],
    ]);
    expect(valueOf(ranges[1].high) - valueOf(ranges[0].high)).toBeGreaterThan(0.15);
  });
});

describe('a sheet without an answer', () => {
  it('has no input range where no pair takes the typed voltage', () => {
    // Both gates of a cascode pair sit on one bias wire, so the typed voltage is not an input.
    const doc = pair();
    const [tail, input] = doc.blocks!;
    const nodes = PAIR.map((w) => ({ ...w, g: 'inp' }));
    expect(rangesOf({ ...doc, blocks: [tail, { ...input, nodes }] })).toEqual([]);
  });

  it('has no input range where an ideal current source is the tail', () => {
    // The source works at any voltage, so the sheet cannot say where a real tail stops working.
    const doc = pair();
    const ideal: SheetDoc = {
      ...doc,
      blocks: [doc.blocks![1]],
      elements: [{ name: 'itail', kind: 'I', between: ['tail', 'gnd'], value: '2e-5' }],
      ports: ['vdd'],
    };
    expect(rangesOf(ideal)).toEqual([]);
    expect(inputVoltage(ideal, REFS)).toBeUndefined();
    expect(runConditions(ideal, demo, [TT], none, REFS)[0].result?.verdict?.verdict).toBe(
      'feasible',
    );
  });

  it('says what failed where the sheet has no sized design', () => {
    const r = rangeOf(pair({ CM: 3 }));
    expect(r.low).toEqual(r.high);
    expect(r.low).toMatchObject({ why: { kind: 'no-answer', stop: { failed: [{}] } } });
    expect(r).not.toHaveProperty('status');
  });
});

describe('the library', () => {
  const sheets = loadLibrary();
  const ranged = sheets.filter(
    ({ doc }) =>
      doc.params.some((p) => p.name === 'CM_dc') && !doc.elements?.some((e) => e.kind === 'I'),
  );

  it('has an input range on each amplifier with a tail transistor, and on no other sheet', () => {
    const files = ranged.map((s) => s.file);
    const found = sheets.filter(({ doc }) => rangesOf(doc).length > 0);
    expect(found.map((s) => s.file)).toEqual(files);
    const stated = sheets.filter(({ doc }) => inputVoltage(doc, REFS)?.name === 'CM_dc');
    expect(stated.map((s) => s.file)).toEqual(files);
    expect(files.length).toBeGreaterThan(8);
  });

  it('names the checks that compare the input voltage with the asked range', () => {
    for (const { doc } of ranged)
      expect(inputVoltage(doc, REFS)!.checks).toEqual(
        doc.operatingAxes ? ['cm-not-below', 'cm-not-above'] : [],
      );
  });

  it('finds an end between two input voltages where the other searches of the sheet fail', () => {
    const { doc } = ranged.find(({ file }) => file.includes('two-stage-cascode-comp'))!;
    const params = doc.params.map((p) => (p.name === 'CM_dc' ? { ...p, value: 0.9 } : p));
    const lower = { ...doc, params };
    const r = rangeOf(lower);
    expect(deviceAt(r.high)).toBe('casc');
    expect(aroundEnds(lower, r)[1]).toEqual({
      device: 'casc',
      inside: [],
      outside: ['casc'],
    });
  });

  it.each(ranged.map((s) => [s.file, s.doc] as const))(
    '%s: the saturation checks flip at each end, and agree with the asked range',
    (_, doc) => {
      const r = rangeOf(doc);
      const probed = aroundEnds(doc, r);
      expect(probed.length).toBeGreaterThan(0);
      for (const end of probed) {
        expect(end.inside).toEqual([]);
        expect(end.outside).toContain(end.device);
      }
      if (!r.asked) return;
      const [run] = runConditions(doc, demo, [TT], none, REFS);
      const asked = [...treeCheckResults(run.result!)].filter(
        ([id]) => id.startsWith('CM_dc=') && id.endsWith('.region'),
      );
      expect(asked.length).toBeGreaterThan(0);
      expect(r.status).toBe(asked.some(([, c]) => c.margin < 0) ? 'fail' : 'pass');
    },
  );
});
