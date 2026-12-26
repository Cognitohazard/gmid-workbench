// One calculation of a circuit: its order, what it calculates again, and what is left without a number.
// The order of the entries of a file changes nothing, a loop that the check finds is a loop that the
// calculation meets, and a transistor's operating point needs no width.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../demo';
import { Calculation, orderOf } from './calculate';
import { openCircuit, withSearches } from './circuit';
import { evaluateSheet } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import type { FileParam, FileSheet } from './file';
import { linesOfFile, m1Of, oneTransistor, sought } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { olderForm } from './lines.fixtures';
import { linesWithLibrary, loadLibrary, sheet, table, wholeFile } from './library.fixtures';
import { operatingPoint, sizeTransistor, tableNames } from './transistor';
import { withParams, type SheetResult } from './types';

const LOADED = loadLibrary();

/** A sheet file with the entries of each of its lists in the reverse order, and those of its blocks. */
const reversed = (file: FileSheet): FileSheet => ({
  ...Object.fromEntries(
    Object.entries(file).map(([key, entries]) => [
      key,
      Array.isArray(entries)
        ? [...entries].reverse()
        : key === 'imposed' || key === 'required'
          ? Object.fromEntries(Object.entries(entries as object).reverse())
          : entries,
    ]),
  ),
  ...(file.sheets
    ? { sheets: file.sheets.map((copy) => ({ ...copy, sheet: reversed(copy.sheet) })) }
    : {}),
  formatVersion: file.formatVersion,
  title: file.title,
});

/** How far two values are apart, as a share of the larger one. Two values without a number agree. */
const shift = (a: number, b: number): number =>
  a === b || (Number.isNaN(a) && Number.isNaN(b))
    ? 0
    : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));

const itemOf = (res: SheetResult, name: string, path: readonly string[] = []) =>
  res.items?.find((i) => i.name === name && i.path.join('.') === path.join('.'));

describe('the order of the calculation', () => {
  // Values that depend on each other are searched in an order that follows the file, so each of these
  // four lands elsewhere within the tolerance of its searches. An offset is a small difference of two
  // large numbers, so it moves the most.
  const together: Record<string, number> = {
    'mirrors-bias/beta-multiplier-bias.json': 1e-5,
    'otas/folded-cascode-ota.json': 1e-4,
    'otas/gain-boosted-cascode-ota.json': 1e-3,
    'otas/telescopic-cascode-ota.json': 1e-3,
  };

  for (const { file } of LOADED)
    it(`does not follow the order of the entries: ${file}`, () => {
      const whole = wholeFile(file.replace('.json', ''));
      const written = runSheet(linesOfFile(whole), table);
      const other = runSheet(linesOfFile(reversed(whole)), table);
      expect(other.verdict?.verdict).toBe(written.verdict?.verdict);
      expect(Object.keys(other.values).sort()).toEqual(Object.keys(written.values).sort());
      const moved = Object.entries(written.values).filter(
        ([name, v]) => !(shift(v, other.values[name]) <= (together[file] ?? 1e-12)),
      );
      expect(moved).toEqual([]);
    });

  /** A driver whose drain follows from its own current, which the sheet states. */
  const loaded = (states: object): LinedSheet =>
    linesOfFile(
      oneTransistor(
        { L: 5e-7, vds: 'V_out', ...states },
        {
          params: [
            { name: 'VDD', owner: 'spec', value: 1.2, unit: 'V' },
            { name: 'R', owner: 'spec', value: 30e3 },
            { name: 'I', owner: 'spec', value: 20e-6, unit: 'A' },
          ],
          equations: [{ name: 'V_out', expr: 'VDD - R*M1.id' }],
        },
      ),
    );

  it('takes a drain voltage from the current that the line of the transistor states', () => {
    const res = runSheet(loaded({ id: 'I', gm_id: 12 }), table);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.values.V_out).toBeCloseTo(0.6, 12);
    expect(m1Of(res).sizing?.bias?.vds).toBeCloseTo(0.6, 12);
  });

  it('finds a loop where the current follows from the drain voltage', () => {
    // A stated width and gm/ID leave the current to the table, which reads the drain voltage.
    const res = runSheet(loaded({ W: 1e-5, gm_id: 12 }), table);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(itemOf(res, 'givens', ['M1'])).toMatchObject({
      status: 'failed',
      cause: { kind: 'not-determined', data: { why: 'loop' } },
    });
    expect(itemOf(res, 'V_out')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'device', path: ['M1'], name: 'givens' }],
    });
  });

  it('gives a diode load its voltage before the driver that the file lists first', () => {
    const doc = sheet('stages/cs-amp-diode-load.json');
    const res = runSheet(doc, table);
    expect(res.values['V(out)']).toBe(res.values.VDD - res.values.load__vgs);
    // The gate of the load is on the node, so no search ran, and there is no range of one.
    expect(res.items?.filter((i) => i.kind === 'search')).toEqual([]);
    expect(res.ranges ?? []).toEqual([]);
  });

  it('reads a param by the name of a constant wherever the sheet names it', () => {
    const res = evaluateSheet(
      linesOfFile({
        formatVersion: 3,
        title: 'k',
        params: [{ name: 'k', owner: 'spec', value: 3 }],
        equations: [
          { name: 'twice', expr: '2*k' },
          { name: 'angle', expr: '2*pi' },
        ],
      }),
      table,
    );
    expect(res.values.twice).toBe(6);
    expect(res.values.angle).toBeCloseTo(2 * Math.PI, 12);
  });
});

describe('a pair of values in a sheet and its block', () => {
  /** P of the sheet and Q of its block, each found from 0 to 1. `p` and `q` are the two relations. */
  const pair = (p: [string, number], q: [string, number]): LinedSheet => {
    const find = (name: string): FileParam => sought(name, 0, 1);
    return linesOfFile({
      formatVersion: 3,
      title: 'P reads Q of the block, and Q reads P',
      params: [find('P')],
      equations: [{ name: 'p', expr: p[0] }],
      required: { p: p[1] },
      sheets: [
        {
          name: 'child',
          sheet: {
            formatVersion: 3,
            title: 'child',
            params: [{ name: 'P_in', owner: 'spec', value: 0 }, find('Q')],
            equations: [{ name: 'q', expr: q[0] }],
            required: { q: q[1] },
            provides: ['Q'],
          },
        },
      ],
      blocks: [{ name: 'b', ref: 'child', params: { P_in: 'P' } }],
    });
  };

  it('is calculated where both relations are linear', () => {
    // P = 0.34 + 0.1 (P - 0.3) gives P = 0.31/0.9.
    const res = evaluateSheet(pair(['P - 0.01*b.Q', 0.34], ['Q/10 - P_in', -0.3]), table);
    expect(res.values.P).toBeCloseTo(0.31 / 0.9, 12);
    expect(res.values.b__Q).toBeCloseTo(10 * (0.31 / 0.9 - 0.3), 12);
    expect(res.verdict?.verdict).toBe('feasible');
  });

  it('is found also where the value of the block has a root over a part of the range only', () => {
    // Q + Q^3 = 20 (P - 0.3) gives a Q from 0 to 1 only for P from 0.3 to 0.4, which the ends and the
    // middle of the range of P miss.
    const res = evaluateSheet(
      pair(['P^3 - 0.01*b.Q', 0.34 ** 3], ['(Q + Q^3)/20 - P_in', -0.3]),
      table,
    );
    const { P, b__Q: Q } = res.values;
    expect(P ** 3 - 0.01 * Q).toBeCloseTo(0.34 ** 3, 5);
    expect(Q + Q ** 3).toBeCloseTo(20 * (P - 0.3), 5);
    expect(P).toBeCloseTo(0.3608, 4);
    expect(res.verdict?.verdict).toBe('feasible');
    // One of the two is the outer value, and both are named by their path from the sheet.
    const found = itemOf(res, 'P');
    expect(found?.status === 'ok' && found.attributes).toMatchObject({
      nested: {
        outer: expect.stringMatching(/^(P|b\.Q)$/),
        inner: expect.stringMatching(/^(P|b\.Q)$/),
      },
    });
  });
});

describe('what a new trial calculates again', () => {
  const opened = (doc: LinedSheet) => {
    const circuit = openCircuit({
      doc: withSearches({ doc, table, resolveDevice: undefined }),
      table,
      resolveDevice: undefined,
    });
    const calc = new Calculation(circuit);
    const found = runSheet({ ...doc, operatingAxes: [] }, table).values;
    // The values that the calculation is given, each at what the search found for it.
    const at = Object.fromEntries(
      [...calc.order.sides]
        .filter(([name, side]) => !side.calculated && name in found)
        .map(([name]) => [name, found[name]]),
    );
    return { circuit, calc, at };
  };

  it('gives the numbers of a calculation from the start, for each value that a sheet searches', () => {
    let trials = 0;
    for (const { doc } of LOADED) {
      const { calc, at } = opened(doc);
      const first = calc.run(at);
      for (const name of Object.keys(at)) {
        const trial = { ...at, [name]: at[name] * 1.01 };
        const again = calc.run(trial, first);
        const whole = calc.run(trial);
        expect(again.values).toEqual(whole.values);
        expect([...again.points.keys()].sort()).toEqual([...whole.points.keys()].sort());
        trials++;
      }
    }
    expect(trials).toBeGreaterThan(25);
  });

  it('keeps nothing of a transistor whose value is left out after a trial beyond its table', () => {
    const reports = ({ sized }: ReturnType<Calculation['run']>) =>
      [...sized].map(([level, { report }]) => [level, report.error]);
    let beyond = 0;
    for (const { doc } of LOADED) {
      const { calc, at: all } = opened(doc);
      for (const name of Object.keys(all)) {
        const { [name]: _, ...at } = all;
        const outside = calc.run({ ...at, [name]: 9 });
        beyond += [...outside.sized.values()].filter((s) => s.report.outside?.length).length;
        expect(reports(calc.run(at, outside))).toEqual(reports(calc.run(at)));
      }
    }
    expect(beyond).toBeGreaterThan(25);
  });

  it('calculates nothing again that does not read the value', () => {
    const { calc, at } = opened(sheet('otas/five-transistor-ota.json'));
    expect(Object.keys(at)).toEqual(['V(tail)']);
    const first = calc.run({ 'V(tail)': 0.45 });
    const again = calc.run({ 'V(tail)': 0.46 }, first);
    // The bias diode reads no tail voltage, and the tail transistor does.
    expect(again.sized.get('bias.ref.')).toBeDefined();
    expect(again.sized.get('bias.ref.')).toBe(first.sized.get('bias.ref.'));
    expect(again.sized.get('tail.')).not.toBe(first.sized.get('tail.'));
  });

  it('has each quantity after all that it reads', () => {
    for (const { doc } of LOADED) {
      const { steps, givenBy } = orderOf(opened(doc).circuit);
      const given = new Set<number>();
      for (const s of steps) {
        const reads =
          s.kind === 'param'
            ? []
            : s.kind !== 'transistor'
              ? [...s.reading.cells.values()]
              : s.part === 'point'
                ? []
                : [...s.states.values()];
        // A quantity that no step gives, such as the current of a capacitor, has no value to wait for.
        expect(reads.filter((c) => givenBy.has(c) && !given.has(c))).toEqual([]);
        if (s.kind === 'transistor') for (const c of s.gives.values()) given.add(c);
        else given.add(s.cell);
        if (s.kind === 'statement' && s.also !== undefined) given.add(s.also);
      }
    }
  });
});

describe('the operating point of a transistor', () => {
  const line = (states: Record<string, number>) =>
    linesOfFile(oneTransistor({ L: 5e-7, vds: 0.6, ...states })).transistors[0];
  const inputOf = ({ states }: ReturnType<typeof line>) => ({
    table,
    states: new Set(Object.keys(states)),
    stated: (k: string) => states[k] && Number(states[k].written),
    bySimplification: false,
  });

  it('follows from the current density alone, with no width and no current', () => {
    const by = line({ id: 20e-6, gm_id: 12 });
    const sized = sizeTransistor(by, inputOf(by));
    const { id_w, vgs, gm_id } = sized.quantities as Record<string, number>;
    const point = operatingPoint(by, { id_w }, inputOf(by));
    expect(point.report.ok).toBe(true);
    expect(shift(point.quantities!.vgs, vgs)).toBeLessThan(1e-3);
    // The density is inverted on its own curve, so the point agrees as closely as the table resolves.
    expect(shift(point.quantities!.gm_id, gm_id)).toBeLessThan(1e-3);
    // Nothing in it scales with a width that nobody stated.
    for (const k of ['id', 'W', 'gm', 'cgg', 'gds']) expect(point.quantities).not.toHaveProperty(k);
  });

  it('gives the names that the table is said to give', () => {
    const lines: Record<string, number>[] = [
      { id: 20e-6, gm_id: 12 },
      { W: 10e-6, vgs: 0.6 },
      { id: 20e-6, W: 10e-6 },
      { gm: 200e-6, ft: 1e9 },
    ];
    for (const states of lines) {
      const by = line(states);
      const sized = sizeTransistor(by, inputOf(by));
      expect(sized.report.error).toBeUndefined();
      expect(Object.keys(sized.quantities ?? {}).sort()).toEqual(
        [...tableNames(by, table, new Set()).gives].sort(),
      );
    }
  });
});

describe('a name that a transistor with no size gives', () => {
  /** A transistor longer than its table holds, with an equation and a check that read `name`. */
  const tooLong = (name: string, gm: string): SheetResult =>
    evaluateSheet(
      olderForm({
        title: 'too long',
        polarity: 'n',
        params: [{ name: 'gm', value: 0.2e-3 }],
        givens: { L: '5e-6', vds: '0.6', gm_id: '12', gm },
        equations: [{ name: 'A', expr: `2*${name}` }],
        checks: [{ id: 'enough', lhs: name, op: '>=', rhs: '0.1e-3', kind: 'spec' }],
      }),
      table,
    );
  const on = [{ kind: 'device', path: [], name: 'givens', cause: 'outside-table' }];

  it('has no number, although a param has the same name', () => {
    const res = tooLong('gm', '1.1*gm');
    expect(res.values).not.toHaveProperty('gm');
    expect(itemOf(res, 'gm')).toMatchObject({ kind: 'value', status: 'ok' });
    expect(itemOf(res, 'A')).toMatchObject({ status: 'withheld', on });
    expect(itemOf(res, 'enough')).toMatchObject({ status: 'withheld', on });
  });

  it('has no number, although a constant has the same name', () => {
    const res = tooLong('gamma', 'gm');
    expect(itemOf(res, 'A')).toMatchObject({ status: 'withheld', on });
    expect(itemOf(res, 'enough')).toMatchObject({ status: 'withheld', on });
  });

  it('is the param that the transistor is stated by', () => {
    const res = tooLong('gm', 'gm');
    expect(res.values).toMatchObject({ gm: 0.2e-3, A: 0.4e-3 });
    expect(itemOf(res, 'enough')).toMatchObject({ status: 'ok' });
  });
});

describe('a value that a statement of the sheet gives', () => {
  it('leaves what reads it waiting on what the statement reads, where that has no number', () => {
    const file = wholeFile('mirrors-bias/widlar-current-source');
    const equations = file.equations!.map((e) =>
      e.name === 'delta_vgs' ? { ...e, expr: `${e.expr} +* 2` } : e,
    );
    const res = runSheet(linesOfFile({ ...file, equations }), table);
    const errors = res.warnings.filter((w) => w.severity === 'error');
    expect(errors.map((w) => w.location)).toEqual(['equation "delta_vgs"']);
    const on = [{ kind: 'value', path: [], name: 'delta_vgs', cause: 'cannot-evaluate' }];
    expect(itemOf(res, 'I_out')).toMatchObject({ kind: 'value', status: 'withheld', on });
    expect(itemOf(res, 'widlar-steps-down')).toMatchObject({ status: 'withheld', on });
  });
});

describe('a node voltage whose search needs a transistor with no table', () => {
  it('waits on the transistor and is not searched', () => {
    // Only the p-channel table is loaded, and the voltage of node src follows from an n-channel pair.
    const p = signedMirrorDemo(table);
    const res = runSheet(
      sheet('mirrors-bias/beta-multiplier-bias.json'),
      undefined,
      Object.assign((name: string) => (name === 'pch' ? p : undefined), {
        nameOf: (b: string) => b,
        byPolarity: (polarity: 'n' | 'p') => (polarity === 'p' ? ['pch'] : []),
      }),
    );
    // The bias current follows from that pair, so it has no value.
    expect(res.values.I_bias).toBeUndefined();
    expect(res.warnings.filter((w) => w.rule === 'sheet-solve')).toEqual([]);
  });
});

describe('a calculated node voltage that the circuit does not allow', () => {
  // At a supply of 0.5 V the diode load needs more than the supply, so the output would lie below
  // ground.
  const child = 'stages/cs-amp-diode-load.json';
  const beyond = {
    status: 'failed',
    cause: { kind: 'outside-range', data: { end: 'min', limit: 0, node: { least: 0, most: 0.5 } } },
  };
  const top = runSheet(withParams(sheet(child), { VDD: 0.5 }), table);

  it('proves that no design exists, and names the range that the nodes around it permit', () => {
    expect(top.verdict?.verdict).toBe('infeasible');
    expect(itemOf(top, 'V(out)')).toMatchObject(beyond);
    // The load does not read the output, so its voltage is known.
    expect(top.values.load__vgs).toBeGreaterThan(0.5);
  });

  it('is held to that range inside a block as at the top', () => {
    const inside = runSheet(
      linesWithLibrary({
        formatVersion: 3,
        title: 'the sheet as a block',
        params: [{ name: 'VDD', owner: 'spec', value: 0.5, unit: 'V' }],
        blocks: [
          {
            name: 'amp',
            ref: child.replace('.json', ''),
            params: { VDD: 'VDD' },
            ports: { in: null },
          },
        ],
      }),
      table,
    );
    expect(itemOf(inside, 'V(amp.out)')).toMatchObject(beyond);
    expect(inside.verdict?.verdict).toBe('infeasible');
  });
});
