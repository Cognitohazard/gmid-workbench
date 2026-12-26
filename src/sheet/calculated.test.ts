// How each value of a result was calculated. On every sheet of the library, the equation with the numbers of
// its parts gives the value again, and so does a new read of the table at the point that the record states.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo, withoutColumns } from '../demo';
import { sizeDevice } from '../device';
import { scalarScope } from '../expr';
import { fixTable } from '../series';
import { SOLVE_TOL_REL, evaluateSheet } from './eval';
import { loadLibrary, sheet, table } from './library.fixtures';
import { readSheet, type FileSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { evalScalar } from './scalar';
import { diodeFolded } from './transistor';
import {
  isMadeName,
  splitProvide,
  withParams,
  type CalculatedValue,
  type CheckResult,
  type SheetBlockReport,
  type SheetResult,
} from './types';

/** An expression with the numbers of the parts of a record in place of their names. */
function numberOf(expr: string, { parts }: Pick<CalculatedValue, 'parts'>): number {
  // The longest name comes first, so that no name is taken for the start of another.
  const longest = [...parts].sort((a, b) => b.name.length - a.name.length);
  const values = Object.fromEntries(longest.map((p, i) => [`part${i}`, p.value ?? NaN]));
  const src = longest.reduce((all, p, i) => all.replaceAll(p.name, ` part${i} `), expr);
  return evalScalar(src, values, scalarScope(values), () => {}, expr) ?? NaN;
}

const apart = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));

/** What the table gives for a quantity at the point that its record states. */
function readAgain(
  name: string,
  { at, isDiode }: { at: Readonly<Record<string, number>>; isDiode?: true },
) {
  const { L, W = 1e-6, vds, vsb, id_w, ...first } = at;
  const own = isDiode ? diodeFolded(table).table : fixTable(table, { vds });
  return sizeDevice({
    table: fixTable(own, { vsb }),
    L,
    W,
    ...first,
    ...(id_w ? { id: id_w * W } : {}),
    isAtRest: vds === 0,
  }).quantities[name.split('.').at(-1)!];
}

/** Every record of a result, each with the path of the block or the transistor that it is about. */
function recordsOf(res: SheetResult): { at: string; c: CalculatedValue }[] {
  const ofChecks = (checks: readonly CheckResult[]) =>
    checks.flatMap(({ calculated: c }) => [c?.value, c?.margin].filter((x) => x !== undefined));
  const under = (
    x: SheetResult | SheetBlockReport,
    path: string,
  ): { at: string; c: CalculatedValue }[] => [
    ...[...(x.calculated ?? []), ...ofChecks(x.checks)].map((c) => ({ at: path, c })),
    ...(x.blocks ?? []).flatMap((b) => under(b, `${path}${b.name}.`)),
  ];
  return under(res, '');
}

/** Each record that does not give its value again, with how far off it is. */
function wrongIn(records: ReturnType<typeof recordsOf>): string[] {
  return records.flatMap(({ at, c }) => {
    const off = (by: number, limit: number) =>
      by <= limit ? [] : [`${at}${c.name} = ${c.value}: ${by}`];
    if (c.kind === 'search') {
      const [a, b] = c.sides;
      return [
        ...off(apart(numberOf(a.expr, c), a.value!), 1e-9),
        ...off(apart(numberOf(b.expr, c), b.value!), 1e-9),
        ...off(apart(a.value!, b.value!), 10 * SOLVE_TOL_REL),
      ];
    }
    const again =
      c.kind === 'table'
        ? readAgain(c.name, c.read)
        : c.kind === 'sum'
          ? c.parts.reduce((all, p) => all + p.value!, 0)
          : numberOf(c.equation, c);
    return off(apart(again, c.value!), 1e-9);
  });
}

const asked = { operatingPoint: true, calculated: true } as const;

describe.each(loadLibrary())('$file', ({ doc, design }) => {
  const res = evaluateSheet(doc, table, undefined, asked);
  const records = recordsOf(res);

  it('calculates each value again from its record', () => {
    expect(wrongIn(records)).toEqual([]);
  });

  it('says it of every number but the typed ones, in the names of the sheet file', () => {
    const given = ['T', 'UT', 'V(gnd)', ...Object.keys(design.values ?? {})];
    const left = Object.keys(res.values).filter((n) => !isMadeName(n) && !splitProvide(n));
    const said = res.calculated?.map((c) => c.name);
    expect(left.filter((n) => !said?.includes(n) && !given.includes(n))).toEqual([]);
    const inPoints = (blocks: readonly SheetBlockReport[] = [], path = ''): string[] =>
      blocks.flatMap(({ name, point = {}, calculated, blocks: below }) => [
        ...Object.keys(point)
          .filter((q) => !calculated?.some((c) => c.name === q))
          // The columns of the size have the numbers of L and W.
          .map((q) => `${path}${name}.${['l', 'w'].includes(q) ? q.toUpperCase() : q}`),
        ...inPoints(below, `${path}${name}.`),
      ]);
    expect(inPoints(res.blocks).filter((n) => !given.includes(n))).toEqual([]);
    expect(records.filter(({ c }) => JSON.stringify(c).includes('__'))).toEqual([]);
  });
});

const OTA = 'otas/five-transistor-ota.json';
/** The record of a number by its address, such as `ld.vgs`, `V(tail)` or `bias.ref.W`. */
function recordOf(res: SheetResult, address: string): CalculatedValue | undefined {
  const [name, ...path] = address.split('.').reverse();
  const at = path
    .reverse()
    .reduce<Pick<SheetResult, 'blocks' | 'calculated'>>(
      (x, block) => x.blocks!.find((b) => b.name === block)!,
      res,
    );
  return at.calculated?.find((c) => c.name === name);
}
const partsIn = (c: CalculatedValue | undefined): Record<string, number | undefined> =>
  Object.fromEntries(c!.parts.map((p) => [p.name, p.value]));

describe('the record of a value', () => {
  const res = evaluateSheet(sheet(OTA), table, undefined, asked);
  const at = (address: string) => recordOf(res, address);

  it('is the relation of the size for a width, and the law that gives the current', () => {
    expect(at('in.W')).toMatchObject({ kind: 'size', unit: 'm', equation: 'in.id/in.id_w' });
    expect(at('in.gm')).toMatchObject({ kind: 'size', equation: 'in.gm_id*in.id' });
    expect(at('tail.id')).toMatchObject({ kind: 'size', equation: 'tail.W*tail.id_w' });
    expect(at('ld.id')).toMatchObject({ kind: 'law', law: 'KCL', node: 'out', equation: 'in.id' });
    // The current source is typed, so no other current shows the node.
    expect(at('bias.ref.id')).toMatchObject({ kind: 'law', law: 'KCL', equation: 'I_tail' });
    expect(at('bias.ref.id')).not.toHaveProperty('node');
  });

  it('has both sides of the relation that a search meets, and the node has that of the found value', () => {
    const c = at('V(tail)')!;
    expect(c).toMatchObject({
      kind: 'search',
      law: 'KCL',
      unit: 'V',
      value: res.values['V(tail)'],
    });
    expect(c.parts.map((p) => p.name)).toContain('inr.id_w');
    expect(res.calculated!.filter((x) => x.name === 'V(tail)')).toHaveLength(1);
  });

  it('is a difference of node voltages where Kirchhoff’s voltage law gives it', () => {
    expect(at('V(mir)')).toMatchObject({ kind: 'law', law: 'KVL', equation: 'VDD - ldr.vgs' });
    expect(at('in.vds')).toMatchObject({ kind: 'law', law: 'KVL', equation: 'V_out_dc - V(tail)' });
    expect(at('ldr.vds')).toMatchObject({ kind: 'law', law: 'KVL', equation: 'ldr.vgs' });
  });

  it('names Kirchhoff’s voltage law for a node that a resistor or a voltage source sets', () => {
    const { lines, findings } = readSheet({
      formatVersion: 3,
      title: 'a stack on a diode',
      ports: ['vdd'],
      imposed: { vdd: 1.8 },
      transistors: [
        { ...wired('M1', 'n', 'b b gnd gnd'), L: 1e-6, gm_id: 10 },
        { ...wired('M2', 'n', 'vdd c gnd gnd'), L: 1e-6, W: 1e-6 },
      ],
      elements: [
        { name: 'I1', kind: 'I', between: ['vdd', 'a'], value: 1e-5 },
        { name: 'R1', kind: 'R', between: ['a', 'b'], value: 1e4 },
        { name: 'V1', kind: 'V', between: ['c', 'b'], value: 0.1 },
      ],
    } as unknown as FileSheet);
    expect(findings).toEqual([]);
    const res = evaluateSheet(lines!, table, undefined, asked);
    const law = { kind: 'law', law: 'KVL' };
    expect(recordOf(res, 'V(a)')).toMatchObject({ ...law, value: res.values['V(b)'] + 0.1 });
    expect(recordOf(res, 'V(c)')).toMatchObject({ ...law, value: res.values['V(b)'] + 0.1 });
    // A voltage that the sheet states follows from no law.
    expect(recordOf(res, 'V(vdd)')).toBeUndefined();
    expect(wrongIn(recordsOf(res))).toEqual([]);
  });

  it('says that no current flows, for the nodes behind a closed switch and for its gm', () => {
    const size = { L: 1e-6, W: 1e-6 };
    const { lines, findings } = readSheet({
      formatVersion: 3,
      title: 'a closed switch',
      ports: ['in', 'ck'],
      imposed: { in: 0.6, ck: 1.8 },
      transistors: [
        { ...wired('M1', 'n', 'in ck x gnd'), ...size, region: 'triode' },
        { ...wired('MC', 'n', 'gnd out gnd gnd'), ...size, region: 'none' },
      ],
      elements: [{ name: 'R1', kind: 'R', between: ['x', 'out'], value: 1e4 }],
    } as unknown as FileSheet);
    expect(findings).toEqual([]);
    const res = evaluateSheet(lines!, table, undefined, asked);
    const law = { kind: 'law', law: 'no-current' };
    for (const node of ['x', 'out'])
      expect(recordOf(res, `V(${node})`)).toMatchObject({ ...law, value: 0.6 });
    for (const quantity of ['id', 'gm', 'gmb'])
      expect(recordOf(res, `M1.${quantity}`)).toMatchObject({ ...law, value: 0, equation: '0' });
    expect(recordOf(res, 'M1.gds')).toMatchObject({ kind: 'table', read: { at: { vds: 0 } } });
    expect(recordOf(res, 'MC.cgg')).toMatchObject({ kind: 'table' });
    expect(wrongIn(recordsOf(res))).toEqual([]);
  });

  it('is the read of the table with the point, which is on the diagonal for a diode', () => {
    const width = at('in.W')!.value;
    const { vds, vsb } = res.blocks!.find((b) => b.name === 'in')!.point!;
    expect(at('in.gds')).toMatchObject({
      kind: 'table',
      read: { table: table.id.device, at: { gm_id: 16, L: 1e-6, vds, vsb, W: width } },
    });
    const diode = at('ldr.vgs')!;
    expect(diode).toMatchObject({ kind: 'table', read: { isDiode: true } });
    expect(diode.kind === 'table' && Object.keys(diode.read.at)).toEqual(['gm_id', 'L', 'vsb']);
  });

  it('is there for a number inside a block, with names from the sheet at the top', () => {
    expect(at('bias.ref.W')).toMatchObject({ equation: 'bias.ref.id/bias.ref.id_w' });
    expect(at('bias.V(vb)')).toMatchObject({ law: 'KVL', equation: 'bias.ref.vgs' });
  });

  it('is not there for a typed number, in the sheet or on a transistor', () => {
    expect(at('CL')).toBeUndefined();
    expect(at('in.gm_id')).toBeUndefined();
    const typed = evaluateSheet(sheet('stages/sampling-switch.json'), table, undefined, asked);
    const [sw] = typed.blocks!;
    expect(sw.sizing?.W).toBeGreaterThan(0);
    expect(recordOf(typed, `${sw.name}.W`)).toBeUndefined();
    expect(recordOf(typed, `${sw.name}.id`)).toMatchObject({ kind: 'size' });
  });

  it('is not there for a number that is withheld', () => {
    const none = evaluateSheet(withParams(sheet(OTA), { CM_dc: 1.75 }), table, undefined, asked);
    expect(none.withheld).toHaveProperty(['V(tail)']);
    for (const name of ['V(tail)', 'Av', 'in.W'])
      expect(recordOf(none, name), name).toBeUndefined();
    expect(recordOf(none, 'bias.ref.W')).toMatchObject({ kind: 'size' });
  });

  it('is only in a run that asks for it, but for the capacitance of a node', () => {
    const plain = evaluateSheet(sheet(OTA), table, undefined, { operatingPoint: true });
    expect(plain.calculated!.map((c) => c.name)).toEqual(['C(out)', 'C(mir)']);
    expect(plain.checks.some((c) => c.calculated)).toBe(false);
    expect(recordOf(plain, 'in.W')).toBeUndefined();
  });

  it('names the lesser form that a table without a column gives', () => {
    const less = evaluateSheet(sheet(OTA), withoutColumns(table, ['gmb']), undefined, asked);
    expect(recordOf(less, 'in.vnth_m')?.fallbacks).toMatchObject([
      { quantity: 'vnth_m', missing: ['gmb'] },
    ]);
    expect(recordOf(less, 'in.gds')).not.toHaveProperty('fallbacks');
  });

  it('keeps the signs of a p-channel table, and compares the size of the voltage', () => {
    const p = signedMirrorDemo(table);
    const signed = evaluateSheet(
      sheet(OTA),
      table,
      Object.assign(() => p, { byPolarity: () => ['p'] }),
      asked,
    );
    const vgs = recordOf(signed, 'ld.vgs')!;
    expect(vgs.value).toBeLessThan(0);
    expect(vgs).toMatchObject({ law: 'KVL', equation: 'V(mir) - V(vdd)' });
    const [region] = signed.blocks!.find((b) => b.name === 'ld')!.checks;
    expect(region.calculated?.margin).toMatchObject({
      unit: 'V',
      equation: 'abs(ld.vds) - ld.vdsat',
      value: region.margin,
    });
  });
});

/** A transistor between typed voltages, with two of its quantities typed. */
const sized = (states: object): FileSheet =>
  ({
    formatVersion: 3,
    title: 'one transistor',
    imposed: { d: 0.9, g: 'find' },
    transistors: [{ ...wired('M1', 'n', 'd g gnd gnd'), L: 1e-6, ...states }],
  }) as unknown as FileSheet;

describe('the size of a transistor', () => {
  it.each([
    [{ gm_id: 12, id: 1e-5 }, { W: 'M1.id/M1.id_w', gm: 'M1.gm_id*M1.id' }, ['gm_id']],
    [{ gm_id: 12, W: 1e-5 }, { id: 'M1.W*M1.id_w', gm: 'M1.gm_id*M1.id' }, ['gm_id']],
    [{ gm_id: 12, gm: 1e-4 }, { W: 'M1.id/M1.id_w', id: 'M1.gm/M1.gm_id' }, ['gm_id']],
    [{ gm: 1e-4, id: 1e-5 }, { W: 'M1.id/M1.id_w', gm_id: 'M1.gm/M1.id' }, ['gm_id']],
    [{ W: 1e-5, id: 1e-5 }, { id_w: 'M1.id/M1.W', gm: 'M1.gm_id*M1.id' }, ['id_w']],
    [{ W: 1e-5, gm: 1e-4 }, { id: 'M1.gm/M1.gm_id' }, ['gm', 'W']],
  ])('with %o has the relation that gives each other quantity', (states, equations, placedBy) => {
    const { lines, findings } = readSheet(sized(states));
    expect(findings).toEqual([]);
    const res = evaluateSheet(lines!, table, undefined, asked);
    const { calculated } = res.blocks![0];
    const said = Object.fromEntries(calculated!.map((c) => [c.name, c]));
    for (const [name, equation] of Object.entries(equations))
      expect(said[name]).toMatchObject({ kind: 'size', equation });
    for (const name of Object.keys(states)) expect(said).not.toHaveProperty(name);
    const { vgs } = said;
    const read = Object.keys(vgs.kind === 'table' ? vgs.read.at : {});
    expect(read).toEqual([...placedBy, 'L', 'vds', 'vsb']);
    expect(wrongIn(recordsOf(res))).toEqual([]);
  });
});

describe('the record of a requirement', () => {
  const of = (path: string, id: string) =>
    evaluateSheet(sheet(path), table, undefined, asked).checks.find((c) => c.id === id)!;

  it('has the value and the margin to a limit with a name', () => {
    const { calculated: c, marginPct } = of(OTA, 'offset-spec');
    expect(c!.value).toMatchObject({ name: 'vos_max', equation: 'n_sigma*vos + vos_sys' });
    expect(c!.margin).toMatchObject({
      kind: 'margin',
      value: marginPct,
      equation: '(vos_target - vos_max)/vos_target',
    });
  });

  it('has the expression of a side that is no name, in the unit of the other side', () => {
    const { calculated: c } = of('applications/sc-settling-to-ota-spec.json', 'device-fast-enough');
    expect(c!.margin).toMatchObject({ equation: '(ft_in - limit)/limit' });
    expect(c!.margin!.parts[1]).toMatchObject({ unit: 'Hz', expr: 'ft_margin*GBW_req' });
  });

  it('has the tolerance of an equality', () => {
    const { calculated: c } = of('mirrors-bias/beta-multiplier-bias.json', 'gm-identity');
    expect(partsIn(c!.margin)).toMatchObject({ tolerance: 0.25 });
  });

  it('has the headroom of a transistor in volts', () => {
    const headroom = { min: 0.1, kind: 'critical' } as const;
    const { checks } = evaluateSheet(
      sheet(OTA, (file) => ({ ...file, headroom })),
      table,
      undefined,
      asked,
    );
    const { calculated: c, margin, transistor: at } = checks.find((x) => x.transistor)!;
    expect(c!.value).toMatchObject({
      name: `${at}.headroom`,
      equation: `${at}.vds - ${at}.vdsat`,
    });
    expect(c!.margin).toMatchObject({
      unit: 'V',
      value: margin,
      equation: `${at}.headroom - limit`,
    });
  });

  it('has no margin where the limit is zero', () => {
    const { calculated: c } = of('mirrors-bias/pmos-cascode-bias.json', 'stack-fits');
    expect(c).toMatchObject({ value: { name: 'V_c' } });
    expect(c).not.toHaveProperty('margin');
  });
});
