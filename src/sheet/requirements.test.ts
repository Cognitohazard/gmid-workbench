// The one list of what a design has to meet, read through the unknowns of the circuit, against the results, the limits
// and the costs that a run of the sheet reports.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import type { DeviceTable } from '../types';
import { valuesAt, type Pass } from './calculate';
import { openCircuit } from './circuit';
import { EDGE, farthestOutside } from './currentspan';
import { componentId } from './currents';
import { solveSheet } from './eval';
import type { FileSheet } from './file';
import { amplifier, linesOfFile, numbersFrom } from './file/file.fixtures';
import type { FlatElement } from './flat';
import { axesOf, signsOf } from './forms';
import { costOf, measuresOf } from './goal';
import { loadLibrary, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { partsOf } from './meaning';
import { inputsAt, openChoices, readingsOf } from './readings';
import { requirementsOf, type KnownAt, type Requirement, type Side } from './requirements';
import { evalBound } from './scalar';
import { DEFAULT_SETTINGS } from './settings';
import type { TerminalSigns } from './voltages';

/** The number of an unknown in a calculation. */
const numbersOf = (pass: Pass) => {
  const numberOf = pass.of.numbersIn(pass);
  return (id: string): number | undefined => {
    const { kind, path, name } = partsOf(id);
    return (
      numberOf(id) ?? (kind === 'device' ? pass.sized.get(path)?.quantities?.[name] : undefined)
    );
  };
};

/** Reads a side with what the circuit says that its names stand for. */
function readerOf(pass: Pass): (side: Side) => number | undefined {
  const { tree, levels } = pass.of.circuit;
  const numberOf = numbersOf(pass);
  return ({ expr, at, binds = tree.reads(expr, at).binds }) => {
    const scalars = Object.keys(levels.get(at)?.scalars ?? {});
    const own = scalars.filter((name) => !Object.hasOwn(binds, name));
    const all = { ...Object.fromEntries(own.map((name) => [name, `scalar ${name}`])), ...binds };
    const scalarOf = (id: string) => levels.get(at)!.scalars[id.slice('scalar '.length)];
    return evalBound({ expr, binds: all }, (id) =>
      id.startsWith('s') ? scalarOf(id) : numberOf(id),
    );
  };
}

const knownIn = (pass: Pass): KnownAt => {
  const numberOf = numbersOf(pass);
  return {
    numberOf,
    currentOf: (source) => numberOf(componentId(source)),
    isOff: (path) => !!pass.sized.get(path)?.report.off,
  };
};

const requirementsIn = (pass: Pass): Requirement[] =>
  requirementsOf(pass.of.circuit, knownIn(pass), (level) => openChoices(pass, level));

const keyOf = ({ path, check }: Requirement): string => path + check.id;

/** Two numbers that are equal but for their rounding, or neither of them known. */
const expectSame = (a: number | undefined, b: number | undefined, where: string): void => {
  const [x, y] = [a ?? NaN, b ?? NaN];
  const isSame = Object.is(x, y) || Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
  expect(isSame || Math.abs(x - y) <= 1e-12 ? y : x, where).toBe(y);
};

describe('the requirements of a library sheet', () => {
  const seen = new Set<string>();
  const limited = { ...table, meta: { ...table.meta, minWidth: 1e-6 } };

  it.each(loadLibrary())('have the numbers of its results: $file', ({ doc: own }) => {
    const doc: LinedSheet = { ...own, headroom: { min: '0.05', kind: 'spec' } };
    const { res, solution } = solveSheet(doc, limited, undefined, {});
    const { pass } = solution!.report;
    const [all, read] = [requirementsIn(pass), readerOf(pass)];
    for (const { of } of all) seen.add(of);

    const { checks } = readingsOf(pass, DEFAULT_SETTINGS);
    const checked = all.filter((r) => !['input', 'choice', 'table'].includes(r.of));
    expect(new Set(checked.map(keyOf))).toEqual(new Set(checks.keys()));
    for (const [key, { lhsValue, rhsValue }] of checks) {
      const of = checked.filter((r) => keyOf(r) === key);
      expectSame(Math.min(...of.map(({ left }) => read(left) ?? NaN)), lhsValue, key);
      for (const { right } of of) expectSame(read(right), rhsValue, key);
    }

    // The limits of the inputs are the voltages that the result shows.
    const limits = all.filter(({ of }) => of === 'input');
    const ends = inputsAt(pass).flatMap(({ volts, limit: { min, max } }) =>
      [min, max].flatMap((end) => (end ? [[volts, end.volts]] : [])),
    );
    expect(limits.map(({ left, right }) => [read(left), read(right)])).toEqual(ends);

    // A choice that the sheet leaves open has the ends of its typed range.
    const accepted = all.filter(({ of }) => of === 'choice');
    const ranges = [...pass.of.circuit.levels.values()].flatMap((level) =>
      openChoices(pass, level).flatMap(({ name, range }) =>
        [range!.min, range!.max].flatMap((end) =>
          end === undefined ? [] : [[valuesAt(pass, level.path)[name], end]],
        ),
      ),
    );
    expect(accepted.map(({ left, right }) => [read(left), read(right)])).toEqual(ranges);

    const outside = all.filter(({ of, left, right, check: { op } }) => {
      const over = (read(left) ?? NaN) - (read(right) ?? NaN);
      return of === 'table' && !((op === '>=' ? over : -over) >= -EDGE);
    });
    expect(outside).toEqual([]);

    const { area, supply, ground } = measuresOf(doc);
    const [ofArea, ofSupply, ofGround] = [area, supply, ground].map(
      (m) => m && evalBound(m, numbersOf(pass)),
    );
    const cost = costOf(doc, res);
    expectSame(ofArea, cost.area, 'gate area');
    const current = ofSupply ?? ofGround ?? 0;
    // A sum of large currents that cancel is known no better than its terms.
    expect(Math.abs(current - (cost.current ?? 0))).toBeLessThan(1e-6 * current + 1e-15);
  });

  it('are of every kind', () => {
    const kinds = ['choice', 'headroom', 'input', 'region', 'sheet', 'source', 'table', 'width'];
    expect([...seen].sort()).toEqual(kinds);
  });
});

/** The requirements of one kind of a sheet file, at a point where its unknowns have these numbers. */
const requirementsAtPoint = (
  file: FileSheet,
  of: Requirement['of'],
  {
    numbers,
    on = table,
    isOff = false,
  }: {
    readonly numbers: Readonly<Record<string, number>>;
    readonly on?: DeviceTable;
    readonly isOff?: boolean;
  },
): Requirement[] => {
  const circuit = openCircuit({ doc: linesOfFile(file), table: on, resolveDevice: undefined });
  const numberOf = (id: string): number | undefined => numbers[id];
  const known = {
    numberOf,
    currentOf: (s: FlatElement) => numbers[componentId(s)],
    isOff: () => isOff,
  };
  return requirementsOf(circuit, known, () => []).filter((r) => r.of === of);
};

describe('the requirement of a current source', () => {
  const file = amplifier({
    elements: [{ name: 'I2', kind: 'I', between: ['vdd', 'out'], value: 5e-6 }],
  });
  const at = (current?: number): (number | undefined)[] =>
    requirementsAtPoint(file, 'source', {
      numbers: {
        'n:vdd': 1.8,
        'n:out': 0.9,
        ...(current === undefined ? {} : { 'i:I2': current }),
      },
    }).map(({ left }) =>
      evalBound({ ...left, binds: left.binds! }, (id) => ({ 'n:vdd': 1.8, 'n:out': 0.7 })[id]),
    );

  it('follows the direction of its current, and there is none where the current is zero or not known', () => {
    expect(at(5e-6)).toEqual([expect.closeTo(1.1, 12)]);
    expect(at(-5e-6)).toEqual([expect.closeTo(-1.1, 12)]);
    expect(at(0)).toEqual([]);
    expect(at()).toEqual([]);
  });
});

describe('the requirements that keep a transistor inside its table', () => {
  const magnitudes = generateDemoDevice({
    vgs: { min: 0, max: 1.5, step: 0.1 },
    vds: { min: 0, max: 1.5, step: 0.1 },
    vsb: { min: 0, max: 0.6, step: 0.1 },
  });
  const signed = signedMirrorDemo(magnitudes);

  it.each([
    ['an n-channel one', 'n', magnitudes, {}, false],
    ['a p-channel one on a signed table', 'p', signed, {}, false],
    ['a p-channel one on a table of magnitudes', 'p', magnitudes, {}, false],
    [
      'one that conducts both ways',
      'n',
      magnitudes,
      { bidirectional: true, region: 'none' },
      false,
    ],
    [
      'a p-channel one that conducts both ways',
      'p',
      signed,
      { bidirectional: true, region: 'none' },
      false,
    ],
    ['a switch that is off', 'n', magnitudes, { region: 'triode' }, true],
    ['a p-channel switch that is off', 'p', signed, { region: 'triode' }, true],
  ] as const)(
    'agree with the voltage that is farthest outside: %s',
    (_, type, own, more, isOff) => {
      const line = { name: 'M1', type, d: 'd', g: 'g', s: 's', b: 'b', L: 5e-7, W: 1e-5, ...more };
      const imposed = { d: 0, g: 0, s: 0, b: 0 };
      const file = amplifier({
        params: [],
        ports: [],
        imposed,
        transistors: [line],
        equations: [],
        checks: [],
      });
      const { m, k } = signsOf(type, axesOf(own)) as TerminalSigns;
      const next = numbersFrom(3);
      const counts = { inside: 0, outside: 0 };
      for (let i = 0; i < 300; i++) {
        const volts = (): number => 2.4 * next() - 0.3;
        const [d, g, s, b] = [volts(), volts(), volts(), volts()];
        const bothWays = 'bidirectional' in more;
        if (!bothWays && !isOff && (type === 'p' ? d > s : d < s)) continue;
        const numbers = {
          'd:M1.vgs': m * (g - s),
          'd:M1.vds': m * (d - s),
          'd:M1.vsb': k * (b - s),
        };
        const missed = requirementsAtPoint(file, 'table', { numbers, on: own, isOff }).flatMap(
          (r) => {
            const [x, end] = [r.left, r.right].map((side) =>
              evalBound(
                { ...side, binds: side.binds! },
                (id) => numbers[id as keyof typeof numbers],
              )!,
            );
            const by = r.check.op === '>=' ? end - x : x - end;
            return by > EDGE ? [{ quantity: r.check.id, by }] : [];
          },
        );
        const of = { polarity: type, table: own, W: 1e-5, L: 5e-7, bothWays } as const;
        const far = farthestOutside(
          // A switch that is off can have a voltage of either sign across it.
          { ...of, ...(isOff ? { bothWays: true, switch: { region: 'triode' } as const } : {}) },
          { d, g, s, b },
        );
        if (isOff && (type === 'p' ? g < Math.max(d, s) : g > Math.min(d, s))) continue;
        counts[far ? 'outside' : 'inside']++;
        expect(missed.length > 0).toBe(!!far);
        if (far) expect(missed.map(({ quantity }) => quantity)).toContain(far.quantity);
      }
      expect(Math.min(counts.inside, counts.outside)).toBeGreaterThan(5);
    },
  );
});
