// A transistor that goes past an end of its table while a node voltage is searched. Below the lowest V_GS, its
// current is at most twice the one at the end of the table. Above the largest V_SB, a stated gm/ID needs a
// larger V_GS than at the end. Each can show that no design exists.

import { describe, expect, it } from 'vitest';
import { generateEkvDevice } from '../demo/ekv';
import { ekvTable } from '../demo/ekv.fixtures';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { lookup } from '../lookup';
import type { DeviceTable } from '../types';
import { describe as wordsOf, findingLines, lineText, standardProblems } from './describe';
import { evaluateSheet } from './eval';
import { wired } from './file/circuits.fixtures';
import type { FileSheet } from './file';
import { linesOfFile, numbersFrom } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { wholeFile } from './library.fixtures';
import type { Item } from './states';
import { cutTable } from './tables.fixtures';
import { columnOf } from '../read';
import type { SheetResult } from './types';

const table = ekvTable();
const [L, W, VDD] = [5e-7, 1e-5, 0.9];
const W0 = table.meta.W as number;
/** The supply of the random circuits, and a small table that holds all of their voltages. */
const SUPPLY = 1.2;
const small = generateEkvDevice({
  lengths: [L],
  vds: { min: 0, max: SUPPLY, step: 0.1 },
  vsb: { min: 0, max: SUPPLY, step: 0.1 },
  vgs: { min: 0, max: SUPPLY, step: 0.02 },
});
/** The largest V_DS, V_SB and V_GS of the transistors of a circuit, and their smallest V_GS. */
type Reached = Readonly<Record<'vds' | 'vsb' | 'vgs' | 'off', number>>;
/** A gate voltage at which a transistor has less than twice its current at 0 V. */
const LOW = 0.01;

const run = (
  sheet: LinedSheet,
  n: DeviceTable = table,
  p: DeviceTable = signedMirrorDemo(n),
): SheetResult =>
  evaluateSheet(
    sheet,
    n,
    Object.assign((name: string) => ({ n, p })[name], {
      byPolarity: (polarity: 'n' | 'p') => [polarity],
    }),
    { rangePoint: 'none' },
  );

/** Two followers with typed widths and their gates at `gate`, over one current source. Only the voltage of
 *  node out tells how the current divides, so each transistor is read at its V_GS. */
const followers = (gate: number, current: number): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'Two followers',
    imposed: { vdd: VDD, in: gate },
    transistors: ['M1', 'M2'].map((name) => ({ ...wired(name, 'n', 'vdd in out gnd'), L, W })),
    elements: [{ name: 'I1', kind: 'I', between: ['out', 'gnd'], value: current }],
  });

const searchOf = (res: SheetResult): Item => res.items!.find((i) => i.kind === 'search')!;
const linesOf = (res: SheetResult): string[] =>
  findingLines(wordsOf(searchOf(res), [], { list: res.items })).map((l) =>
    lineText(l).replaceAll('\u00a0', ' '),
  );
/** The rows of the list behind the finding. One of them names what the proof takes past the end of a table. */
const rowsOf = (res: SheetResult): string[] =>
  wordsOf(searchOf(res), [], { list: res.items }).why!.rows.map(({ name, words = [], value }) =>
    [lineText(name), lineText(words), value].join(' ').replaceAll('\u00a0', ' '),
  );

/** A follower with its gm/ID typed and its gate at `gate`, over a resistor. */
const onResistor = (gate: number): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'A follower on a resistor',
    imposed: { vdd: 1.8, in: gate },
    transistors: [{ ...wired('M1', 'n', 'vdd in out gnd'), L, gm_id: 15 }],
    elements: [{ name: 'R1', kind: 'R', between: ['out', 'gnd'], value: 1e4 }],
  });

describe('a V_SB above the table during a search', () => {
  it('leaves no design where the gate is lower than any V_GS that the transistor needs', () => {
    const cut = cutTable(table, 'vsb', (v) => v <= 0.4 + 1e-9);
    const res = run(onResistor(0.2), cut);
    expect(res.verdict?.verdict).toBe('no-operating-point');
    const lines = linesOf(res);
    expect(rowsOf(res)).toContain('V_SB of M1 past the end of its table above 0.4 V');
    expect(lines.flatMap(standardProblems)).toEqual([]);
    // The table that goes further shows the same, and a higher gate gives a design.
    expect(run(onResistor(0.2)).verdict?.verdict).toBe('no-operating-point');
    expect(run(onResistor(0.8), cut).verdict?.verdict).toBe('compliant');
  });

  it('says so of a p-channel transistor, whose table has negative voltages', () => {
    const cut = cutTable(signedMirrorDemo(table), 'vsb', (v) => Math.abs(v) <= 0.4 + 1e-9);
    const res = run(
      linesOfFile({
        formatVersion: 3,
        title: 'A p-channel follower on a resistor',
        imposed: { vdd: 1.8, in: 1.6 },
        transistors: [{ ...wired('M1', 'p', 'gnd in out vdd'), L, gm_id: 15 }],
        elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 1e4 }],
      }),
      table,
      cut,
    );
    expect(res.verdict?.verdict).toBe('no-operating-point');
    const lines = linesOf(res);
    expect(rowsOf(res)).toContain('V_SB of M1 past the end of its table above 0.4 V');
    expect(lines.flatMap(standardProblems)).toEqual([]);
  });
});

describe('a diode-connected transistor above the last V_DS of its table', () => {
  const [END, VDD] = [0.6, 1.2];
  const upTo = (t: DeviceTable): DeviceTable =>
    cutTable(t, 'vds', (v) => Math.abs(v) <= END + 1e-9);
  const at = (vds: number): number =>
    (lookup(table, { l: L, vgs: VDD, vds, vsb: 0 }).values.id * W) / W0;
  /** A current that the transistor has at V_GS = VDD and a V_DS between the end of the shorter table and VDD. */
  const current = (at(END) + 3 * at(VDD)) / 4;
  const p = signedMirrorDemo(table);
  const verdictOf = (sheet: LinedSheet, tables: readonly DeviceTable[]): string | undefined =>
    run(sheet, ...tables).verdict?.verdict;

  it.each([
    ['n-channel', 'n', 'out out gnd gnd', ['vdd', 'out']],
    ['p-channel', 'p', 'out out vdd vdd', ['out', 'gnd']],
  ] as const)('has no voltage that is shown to be wrong, for %s', (_, type, nodes, between) => {
    const sheet = linesOfFile({
      formatVersion: 3,
      title: 'A diode under a current source',
      imposed: { vdd: VDD },
      transistors: [{ ...wired('M1', type, nodes), L, W }],
      elements: [{ name: 'I1', kind: 'I', between: [...between], value: current }],
    });
    expect(verdictOf(sheet, [table, p])).toBe('compliant');
    expect(verdictOf(sheet, [upTo(table), upTo(p)])).toBe('undetermined');
  });

  it('proves nothing of the node voltage under it either', () => {
    const sheet = linesOfFile({
      formatVersion: 3,
      title: 'A diode over a transistor of open width',
      imposed: { vdd: VDD, bias: 'find' },
      transistors: [
        { ...wired('M1', 'n', 'vdd vdd x gnd'), L, W, region: 'none' },
        { ...wired('M2', 'n', 'x bias gnd gnd'), L, gm_id: 5, id: current, region: 'none' },
      ],
    });
    expect(verdictOf(sheet, [table, p])).toBe('compliant');
    const res = run(sheet, upTo(table), p);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(searchOf(res)).toMatchObject({ cause: { kind: 'cannot-evaluate' } });
  });
});

describe('a V_GS below the table during a search', () => {
  /** The current of both followers with their gates and node out at ground, where their table starts. */
  const least =
    (2 * lookup(table, { l: L, vgs: 0, vds: VDD, vsb: 0 }).values.id * W) /
    (table.meta.W as number);

  it('leaves no design where the transistor needs more than twice its last current', () => {
    const res = run(followers(LOW, 2.5 * least));
    expect(res.verdict?.verdict).toBe('no-operating-point');
    // With a higher gate, the same transistors pass this current.
    expect(run(followers(0.6, 2.5 * least)).verdict?.verdict).toBe('compliant');
  });

  it('says the same of p-channel followers with their gates near the supply', () => {
    const res = run(
      linesOfFile({
        formatVersion: 3,
        title: 'Two p-channel followers under a tail transistor',
        imposed: { vdd: VDD, in: VDD - 0.2, bias: VDD - 0.5 },
        transistors: [
          ...['M1', 'M2'].map((name) => ({ ...wired(name, 'p', 'gnd in out vdd'), L, W })),
          { ...wired('M3', 'p', 'out bias vdd vdd'), L, id: 1e-6 },
        ],
      }),
    );
    expect(res.verdict?.verdict).toBe('no-operating-point');
    const lines = linesOf(res);
    expect(rowsOf(res)).toContain('V_GS of M1 past the end of its table above 0 V');
    expect(lines.flatMap(standardProblems)).toEqual([]);
  });

  it('proves nothing within twice the last current, or where a leakage current can be in it', () => {
    expect(run(followers(LOW, 1.5 * least)).verdict?.verdict).toBe('undetermined');
    const id = columnOf(table.grid, 'id')!;
    const leak = (3 * least * (table.meta.W as number)) / W;
    expect(run(followers(LOW, 20 * least)).verdict?.verdict).toBe('no-operating-point');
    const leaking = withColumns(table, { id: id.map((i) => (i ? i + leak : 0)) });
    expect(run(followers(LOW, 20 * least), leaking).verdict?.verdict).toBe('undetermined');
  });

  it('leaves no tail voltage for a differential pair with its input too low', () => {
    const ota = wholeFile('otas/five-transistor-ota');
    const params = ota.params!.map((p) => (p.name === 'CM_dc' ? { ...p, value: 0.27 } : p));
    const res = run(linesOfFile({ ...ota, params }));
    expect(res.verdict?.verdict).toBe('no-operating-point');
    const lines = linesOf(res);
    expect(lines[1]).toBe(
      'A higher V(tail) takes the currents further from balance, so no value fits.',
    );
    expect(rowsOf(res)).toContain('V_GS of inr past the end of its table below 0 V');
    expect(lines.flatMap(standardProblems)).toEqual([]);
  });
});

/** Random circuits of known sizes. The voltages of their nodes come first, half of them close to a supply. An ideal
 *  current source or a resistor at each node then takes the current that is left there, so these voltages are an
 *  operating point on the whole table. */
function knownCircuits(count: number): { sheet: LinedSheet; reaches: Reached }[] {
  const next = numbersFrom(12);
  const between = (a: number, b: number): number => a + (b - a) * next();
  const oneOf = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)];
  const out: { sheet: LinedSheet; reaches: Reached }[] = [];
  while (out.length < count) {
    const inner = ['a', 'b', 'c'].slice(0, 1 + Math.floor(3 * next()));
    const V: Record<string, number> = { vdd: SUPPLY, gnd: 0, in: between(0, SUPPLY) };
    for (const name of inner) {
      const near = between(0.01, 0.1);
      V[name] = oneOf([
        near,
        SUPPLY - near,
        between(0.1, SUPPLY - 0.1),
        between(0.1, SUPPLY - 0.1),
      ]);
    }
    const left = new Map(inner.map((name) => [name, 0]));
    const flows = (from: string, to: string, current: number): void => {
      if (left.has(from)) left.set(from, left.get(from)! - current);
      if (left.has(to)) left.set(to, left.get(to)! + current);
    };
    const reaches = { vds: 0, vsb: 0, vgs: 0, off: Infinity };
    const transistors = Array.from({ length: 1 + Math.floor(3 * next()) }, (_, i) => {
      const ends = oneOf([
        ...inner.flatMap((x) => [...inner, 'gnd'].map((y) => [x, y])),
        ...inner.map((y) => ['vdd', y]),
      ]);
      // A third of them are connected as a diode, which conducts one way only.
      const isDiode = next() < 0.35;
      const [d, s] = isDiode ? [...ends].sort((x, y) => V[y] - V[x]) : ends;
      const g = isDiode ? d : oneOf(['in', 'vdd', ...inner].filter((x) => x !== d && x !== s));
      const [low, high] = [Math.min(V[d], V[s]), Math.max(V[d], V[s])];
      const at = { vds: high - low, vsb: low, vgs: V[g] - low };
      const width = 1e-6 * 30 ** next();
      const { id } = lookup(small, { l: L, ...at }).values;
      flows(...(V[d] >= V[s] ? ([d, s] as const) : ([s, d] as const)), (id * width) / W0);
      for (const axis of ['vds', 'vsb', 'vgs'] as const)
        reaches[axis] = Math.max(reaches[axis], at[axis]);
      reaches.off = Math.min(reaches.off, at.vgs);
      return {
        ...wired(`M${i + 1}`, 'n', `${d} ${g} ${s} gnd`),
        ...{ L, W: width, region: 'none' },
        ...(V[d] < V[s] ? { bidirectional: true } : {}),
      };
    });
    if (transistors.some(({ d, s }) => d === s) || reaches.off < 0) continue;
    if ([...left.values()].some((current) => Math.abs(current) < 1e-9)) continue;
    const elements = [...left].map(([name, current]) => {
      const between = current > 0 ? [name, 'gnd'] : ['vdd', name];
      const isSource = next() < 0.6;
      const value = isSource
        ? Math.abs(current)
        : (V[between[0]] - V[between[1]]) / Math.abs(current);
      return { name: `E${name}`, kind: isSource ? 'I' : 'R', between, value };
    });
    const imposed = { vdd: SUPPLY, in: V.in };
    const file = {
      formatVersion: 3,
      title: 'Known',
      ports: ['in'],
      imposed,
      transistors,
      elements,
    };
    out.push({ sheet: linesOfFile(file as unknown as FileSheet), reaches });
  }
  return out;
}

describe('a table with a current at a V_DS of 0 V', () => {
  // The transistor has 28.1 µA at 0 V already, and 48.4 µA at 1.8 V, where its table ends.
  const device = generateDemoDevice({
    lengths: [L],
    vgs: { min: 0, max: 1.8, step: 0.02 },
    vds: { min: 0, max: 1.8, step: 0.1 },
    vsb: { min: 0, max: 0.9, step: 0.15 },
  });
  /** A current source from the supply into the drain of the transistor. */
  const pulledUp = (vdd: number, current: number, region?: 'none'): SheetResult =>
    run(
      linesOfFile({
        formatVersion: 3,
        title: 'A transistor under a current source',
        imposed: { vdd, in: 0.6 },
        transistors: [
          { ...wired('M1', 'n', 'out in gnd gnd'), L, W: 2e-6, ...(region && { region }) },
        ],
        elements: [{ name: 'I1', kind: 'I', between: ['vdd', 'out'], value: current }],
      }),
      device,
    );

  it.each([1e-6, 2e-5, 2.7e-5])(
    'proves something of %s A only outside its first step',
    (current) => {
      // A transistor carries less than 28.1 µA at a small V_DS, where it is out of saturation.
      for (const vdd of [1.8, 2.4]) {
        const res = pulledUp(vdd, current, 'none');
        expect(res.verdict?.verdict).toBe('undetermined');
        expect(linesOf(res)).toContain(
          'Transistor M1 is read below the first stored drain-source voltage of 0.1 V.',
        );
        const inSaturation = pulledUp(vdd, current);
        expect(inSaturation.verdict?.verdict).toBe('non-compliant');
        expect(linesOf(inSaturation)).toEqual([
          'M1 leaves saturation below V(out) = 225 mV, and no higher V(out) fits.',
        ]);
      }
    },
  );

  it('has an operating point where the current is between the two', () => {
    expect(pulledUp(2.4, 4e-5).values['V(out)']).toBeGreaterThan(0.1);
  });
});

describe('a table that ends before the operating point of a circuit', () => {
  const circuits = knownCircuits(20);

  it.each([
    ['V_DS', 'vds', (v: number) => v <= 0.4 + 1e-9, ({ vds }: Reached) => vds > 0.4],
    ['V_SB', 'vsb', (v: number) => v <= 0.3 + 1e-9, ({ vsb }: Reached) => vsb > 0.3],
    ['a large V_GS', 'vgs', (v: number) => v <= 0.6 + 1e-9, ({ vgs }: Reached) => vgs > 0.6],
    ['a small V_GS', 'vgs', (v: number) => v >= 0.4 - 1e-9, ({ off }: Reached) => off < 0.4],
  ] as const)('never shows that the circuit has none, without %s', (_, axis, keeps, isPast) => {
    const cut = cutTable(small, axis, keeps);
    const verdicts = circuits
      .filter(({ reaches }) => isPast(reaches))
      .map(({ sheet }) => run(sheet, cut).verdict?.verdict);
    expect(verdicts.length).toBeGreaterThan(3);
    for (const verdict of verdicts) expect(['compliant', 'undetermined']).toContain(verdict);
  });

  it('is not needed for these circuits, which the whole table solves', () => {
    const verdicts = circuits.map(({ sheet }) => run(sheet, small).verdict?.verdict);
    expect(verdicts.filter((verdict) => verdict === 'compliant').length).toBeGreaterThan(15);
    expect(verdicts).not.toContain('no-operating-point');
  });
});
