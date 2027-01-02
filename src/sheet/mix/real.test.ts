// The small steps between real designs, and the values that are chosen for them.

import { describe, expect, it } from 'vitest';
import { sheet } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { SmallSteps } from './improve';
import { compareMisses } from '../quantity';
import { marginsAt, missOf } from './margins';
import { opened, SLOW, type OpenDesign } from './mix.fixtures';
import type { Aims } from './places';
import { RealDesigns } from './real';

const OTAS = ['otas/five-transistor-ota.json', 'mirrors-bias/cascode-current-mirror.json'];

const namesOf = ({ places }: OpenDesign): readonly string[] =>
  places.all.flatMap(({ conditions }, i) => conditions.names.map((name) => `${i} ${name}`));

/** Every target asks for some times as much, or only those of `isIn`. */
const times =
  (by: number, isIn: (left: string) => boolean = () => true) =>
  (aims: Aims): Aims => ({
    ...aims,
    targets: aims.targets.map((aim) =>
      isIn(aim.left.expr)
        ? {
            ...aim,
            right: {
              ...aim.right,
              expr: `(${aim.right.expr}) * ${aim.op === '>=' ? by : 1 / by}`,
            },
          }
        : aim,
    ),
  });

describe('the values that are chosen for a design', () => {
  it.each(OTAS)('give all others at each point: %s', (path) => {
    const design = opened(sheet(path), 3, [SLOW]);
    const { places, at } = design;
    const real = new RealDesigns(places);
    const chosen = real.chosenAt(at)!;
    // They are voltages and currents of the design point, and never a gm/ID or a width.
    for (const i of chosen) expect(namesOf(design)[i]).toMatch(/^0 (n:|p:I|d:.*\.(id|vgs|vds)$)/);
    const found = real.with(chosen, at);
    expect(found).toHaveLength(1);
    found[0].forEach((x, i) => expect(Math.abs(x - at[i])).toBeLessThan(1e-4));
  });

  it('are the choices of the sheet where no circuit has the voltages of a mix', () => {
    const design = opened(sheet(OTAS[0]), 3);
    const names = design.places.all[0].conditions.names;
    const real = new RealDesigns(design.places);
    // One input lies 0.3 V from the voltage that the matched pair gives it.
    const mixed = design.at.map((x, i) => (names[i] === 'n:vinn' ? x - 0.3 : x));
    expect(real.with(real.chosenAt(mixed)!, mixed)).toEqual([]);
    const [found] = real.near(mixed);
    names.forEach((name, i) => {
      if (name.startsWith('p:I') || name.includes('gm_id'))
        expect(found[i]).toBeCloseTo(mixed[i], 8);
      expect(Math.abs(found[i] - design.at[i])).toBeLessThan(1e-4);
    });
  });

  const doc = sheet(OTAS[0]);
  const chosenIn = (one: LinedSheet): readonly string[] => {
    const design = opened(one, 3);
    const names = namesOf(design);
    return new RealDesigns(design.places)
      .chosenAt(design.at)!
      .map((i) => names[i])
      .sort();
  };

  it('are the same whatever the order in the file is', () => {
    const turned = <T>(all: T): T => (Array.isArray(all) ? ([...all].reverse() as T) : all);
    const reversed = Object.fromEntries(
      Object.entries(doc).map(([key, all]) => [key, turned(all)]),
    ) as unknown as LinedSheet;
    expect(chosenIn(reversed)).toEqual(chosenIn(doc));
  });

  it('are the same whatever the names are', () => {
    // In the order of the alphabet, the new names come the other way round.
    const names = doc.transistors.map(({ name }) => name).sort();
    const renamed = new Map(names.map((name, i) => [name, `t${names.length - i}`]));
    const inText = (text: string, all: ReadonlyMap<string, string>): string =>
      text.replace(/[A-Za-z_]\w*/g, (word) => all.get(word) ?? word);
    const own = sheet(OTAS[0], (file) => file);
    const other = sheet(OTAS[0], (file) => JSON.parse(inText(JSON.stringify(file), renamed)));
    expect(other.transistors.map(({ name }) => name).sort()).toEqual([...renamed.values()].sort());
    expect(chosenIn(other)).toEqual(
      chosenIn(own)
        .map((id) => inText(id, renamed))
        .sort(),
    );
  });
});

describe('the margins of a design', () => {
  it.each(OTAS)('move with each value as their slopes say: %s', (path) => {
    const { places, ranges, at } = opened(sheet(path), 3, [SLOW]);
    const step = 1e-5;
    const margins = marginsAt(places, ranges, at)!;
    at.forEach((x, i) => {
      const beside = [-step, step].map((by) => {
        const moved = at.map((y, k) => (k === i ? x + by : y));
        return { by, of: marginsAt(places, ranges, moved)! };
      });
      margins.forEach(({ by: own, slopes }, k) => {
        // The largest of some errors has a kink, where the slope is that of one side.
        const off = beside.map(({ by, of }) => {
          const slope = (of[k].by - own) / by;
          return Math.abs(slopes[i] - slope) / Math.max(1, Math.abs(slope));
        });
        expect(Math.min(...off)).toBeLessThan(1e-2);
      });
    });
  });
});

describe('small steps', () => {
  it('go from a design that misses a target to one that meets everything', () => {
    // Each target asks for a tenth more than the design of the file had to reach.
    const plain = opened(sheet(OTAS[0]), 3, [SLOW]);
    const own = new SmallSteps(plain.places, plain.ranges).designAt(plain.at)!;
    const harder = opened(sheet(OTAS[0]), 3, [SLOW], times(1.1));
    const steps = new SmallSteps(harder.places, harder.ranges);
    const from = steps.designAt(harder.at)!;
    expect(from.miss).toBeGreaterThan(own.miss);
    const found = steps.improved(from, 40);
    expect(found.miss).toBe(0);
    expect(steps.count).toBeLessThan(20);
    // The equations of the sheet hold at both points.
    const lines = steps.real.linesAt(found.values)!;
    lines.misses.forEach((miss) => expect(Math.abs(miss)).toBeLessThan(1e-4));
    expect(missOf(found.margins)).toBeLessThan(1e-3);
  });

  it('go on towards less current and area, and keep every limit on the way', () => {
    const { places, ranges, at } = opened(sheet(OTAS[0]), 3, [SLOW]);
    const steps = new SmallSteps(places, ranges);
    const first = steps.improved(steps.designAt(at)!, 40);
    expect(first.miss).toBe(0);
    const last = steps.lowered(first, 40);
    expect(last.miss).toBe(0);
    expect(last.goal!.ln).toBeLessThan(first.goal!.ln - 0.1);
  });

  it('end where as few limits as possible are missed, when no design meets all', () => {
    const { places, ranges, at } = opened(
      sheet(OTAS[0]),
      3,
      [SLOW],
      times(1000, (x) => x === 'fu'),
    );
    const steps = new SmallSteps(places, ranges);
    const from = steps.designAt(at)!;
    const missed = ({ margins }: typeof from): number[] => margins.map(({ apart }) => apart);
    const [first, last] = [steps.improved(from, 40), steps.closest(from, 40)];
    expect(first.miss).toBeGreaterThan(1);
    // The largest miss stays, and everything beside the one target is met.
    expect(compareMisses(missed(last), missed(first))).toBeLessThanOrEqual(1e-3);
    const names = last.margins
      .filter(({ apart }) => apart > 1e-3)
      .map(({ of }) => ('aim' in of ? of.aim.left.expr : of.value));
    expect(new Set(names)).toEqual(new Set(['fu']));
  });

  it('stop before a width that is past the searched range', () => {
    const { places, ranges, at } = opened(
      sheet(OTAS[0]),
      3,
      [],
      times(30, (x) => x === 'fu'),
    );
    const steps = new SmallSteps(places, ranges);
    const last = steps.closest(steps.designAt(at)!, 60);
    last.values.forEach((x, i) => {
      const { low, high } = places.problem.values[i];
      expect(x).toBeGreaterThan(low);
      expect(x).toBeLessThan(high);
    });
  });
});
