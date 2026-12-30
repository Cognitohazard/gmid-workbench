// A transistor that goes past an end of its table while a node voltage is searched. Below the lowest V_GS, its
// current is at most twice the one at the end of the table. Above the largest V_SB, a stated gm/ID needs a
// larger V_GS than at the end. Each can show that no design exists.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { signedMirrorDemo, withColumns } from '../demo';
import { lookup } from '../lookup';
import type { DeviceTable } from '../types';
import { describe as wordsOf, findingLines, lineText, standardProblems } from './describe';
import { evaluateSheet } from './eval';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { wholeFile } from './library.fixtures';
import type { Item } from './states';
import { cutTable } from './stretches.fixtures';
import { columnOf } from '../read';
import type { SheetResult } from './types';

const table = ekvTable();
const [L, W, VDD] = [5e-7, 1e-5, 0.9];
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
    expect(lines[1]).toBe('No V(tail) balances the currents of in, inr, ld and ldr.');
    expect(rowsOf(res)).toContain('V_GS of inr past the end of its table below 0 V');
    expect(lines.flatMap(standardProblems)).toEqual([]);
  });
});
