// The search for a design that meets its targets, without a design to start from.

import { describe, expect, it } from 'vitest';
import { sheet } from '../library.fixtures';
import type { LinedSheet } from '../lines';
import { opened, SLOW, type OpenDesign } from './mix.fixtures';
import type { Aims } from './places';
import { BETTER, MixSearch } from './search';

const OTA = 'otas/five-transistor-ota.json';

/** What a search ended with after at most some parts. */
function searched({ places, ranges }: Pick<OpenDesign, 'places' | 'ranges'>, parts = 12) {
  const search = new MixSearch(places, ranges);
  search.goOn(parts);
  return search;
}

/** Every target asks for some times as much. */
const times =
  (by: number) =>
  (aims: Aims): Aims => ({
    ...aims,
    targets: aims.targets.map((aim) => ({
      ...aim,
      right: { ...aim.right, expr: `(${aim.right.expr}) * ${aim.op === '>=' ? by : 1 / by}` },
    })),
  });

describe('a search from targets', () => {
  it.each([OTA, 'mirrors-bias/wide-swing-cascode-mirror.json', 'stages/common-gate.json'])(
    'finds a design: %s',
    (path) => {
      const search = searched(opened(sheet(path), 3));
      expect(search.isFound).toBe(true);
      expect(search.isDone).toBe(false);
    },
  );

  it('finds one where the sheet types the current', () => {
    // The range of this current has no width, so nothing can be inside it.
    const search = searched(opened(sheet('examples/nmos-cascode.json'), 3, [SLOW]));
    expect(search.isFound).toBe(true);
  });

  it('finds one that works at a slow corner too', () => {
    const search = searched(opened(sheet(OTA), 3, [SLOW]));
    expect(search.isFound).toBe(true);
    const places = new Set(
      search.closest!.margins.map(({ of }) => ('place' in of ? of.place : undefined)),
    );
    expect(places).toContain(1);
  });

  it('proves that no design is there where the targets are far too hard', () => {
    const search = searched(opened(sheet(OTA), 3, [], times(50)));
    expect(search.isDone).toBe(true);
    // The closest design still shows how much is missing.
    expect(search.closest!.miss).toBeGreaterThan(0.1);
  });

  it.each(['mirrors-bias/wide-swing-cascode-mirror.json', 'stages/common-gate.json'])(
    'never rules out the part with a better design: %s',
    (path) => {
      const { places, ranges } = opened(sheet(path), 3);
      const first = searched({ places, ranges }).closest!;
      const search = new MixSearch(places, ranges, first);
      const best = search.steps.lowered(first, 60);
      expect(best.goal!.ln).toBeLessThan(first.goal!.ln - 2 * BETTER);
      search.goOn(12);
      expect(search.isDone && search.closest === first).toBe(false);
    },
  );

  it('gives the same answer in one go and in several', () => {
    const design = opened(sheet(OTA), 3, [], times(1.5));
    const whole = searched(design, 5);
    expect(whole.isFound).toBe(false);
    const inParts = new MixSearch(design.places, design.ranges);
    for (let i = 0; i < 5 && inParts.count < 5; i++) inParts.goOn(1);
    expect(inParts.count).toBe(whole.count);
    expect(inParts.closest?.values).toEqual(whole.closest?.values);
  });

  it('comes to nearly the same design whatever the order in the file is', () => {
    const doc = sheet(OTA);
    const turned = Object.fromEntries(
      Object.entries(doc).map(([key, all]) => [key, Array.isArray(all) ? [...all].reverse() : all]),
    ) as unknown as LinedSheet;
    const goalOf = (one: LinedSheet): number => {
      const { closest } = searched(opened(one, 3));
      expect(closest!.miss).toBe(0);
      return closest!.goal!.ln;
    };
    // The calculation of a mix ends near the best one, and the order decides where.
    expect(Math.abs(goalOf(turned) - goalOf(doc))).toBeLessThan(0.05);
  });
});
