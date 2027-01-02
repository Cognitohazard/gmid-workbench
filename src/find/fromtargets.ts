// A design from its targets. The designer says between which values each choice can be, and the engine finds a design that
// meets every critical requirement at every checked point. It looks at the design point alone first, and adds the point
// where the design misses most, until none is left. Then it goes on towards less of what the goal of the sheet makes
// small. The numbers that the sheet has for the open choices are never read. The normal calculation of the sheet judges
// each design. Pure; zero DOM.

import {
  boundForRun,
  pointCheck,
  projectedAt,
  runConditions,
  type CharacterizedDevice,
  type ConditionRun,
  type DeviceLookup,
} from '../corners';
import { besideOf } from '../sheet/beside';
import type { NoConditions } from '../sheet/conditions';
import type { Ranges } from '../sheet/divide';
import { solveSheet } from '../sheet/eval';
import type { RunOptions } from '../sheet';
import { byName, inNameOrder, type LinedSheet } from '../sheet/lines';
import { DesignPlaces, rangesOf, type Opened, type Point } from '../sheet/mix/design';
import { CLOSEST, SmallSteps, type Design } from '../sheet/mix/improve';
import { asProof, placesOf, type Place, type PlacesOver } from '../sheet/mix/places';
import { BETTER, MixSearch } from '../sheet/mix/search';
import type { Range } from '../sheet/span';
import { rangePoints, withoutRange, withParams } from '../sheet/types';
import type { ConditionKey } from '../types';

/** What is asked. */
export interface TargetsAsked {
  readonly doc: LinedSheet;
  /** The choices that can change, by their names in the sheet, each with its range. */
  readonly open: ReadonlyMap<string, Range>;
  readonly device: CharacterizedDevice;
  /** The checked conditions. The design is sized at the first one. */
  readonly keys: readonly ConditionKey[];
  readonly deviceOf: DeviceLookup;
  readonly settings?: RunOptions['settings'] | undefined;
}

/** The numbers of the open choices, by their names. */
export type Chosen = Readonly<Record<string, number>>;

/** What a search from the targets has until now. */
export interface FromTargets {
  /** The best design that meets everything. While none is found, the closest one. */
  readonly chosen?: Chosen;
  /** The normal calculation of this design at every checked point. Absent while the search for a first design goes on. */
  readonly runs?: readonly ConditionRun[] | undefined;
  /** Whether this design meets everything in this calculation. */
  readonly isFound: boolean;
  /** The logarithm of what the goal of the sheet makes small, for this design. */
  readonly goal?: number | undefined;
  /** Why the search can't start or ended without a design. */
  readonly why?: string;
  /** Every part of the ranges is ruled out with the tables as they are. Where a design was found, none inside the tables
   *  is better by more than `BETTER`, and else none is there. */
  readonly isDone?: boolean | undefined;
  /** No design exists in the ranges. This counts the error of the tables and the transistors past an end of them. */
  readonly isNone?: boolean | undefined;
  /** How many parts of the ranges and how many designs were calculated. */
  readonly parts: number;
  readonly designs: number;
}

/** How many parts of the ranges one set of points gets at most. */
const PARTS = 12;
/** The same after the first design, for a better one. */
const PARTS_MORE = 4;
/** The same for the proof that no design exists. */
const PARTS_OF_PROOF = 60;
/** How many small steps go from one set of points to the next one at most. */
const STEPS = 40;
/** How often a point is added, or a design judged, at most. */
const ROUNDS = 12;

/** The sheet with its points as places. They are made one time from a real design, and its numbers limit nothing. */
interface Frame {
  readonly design: DesignPlaces;
  readonly first: Place;
  readonly ranges: Ranges;
}

/** The design point with some other points. */
interface Joined extends PlacesOver {
  readonly steps: SmallSteps;
}

/** A design by its values at the design point, with the normal calculation of it where this finds it compliant. */
interface Found {
  readonly values: Float64Array;
  readonly chosen: Chosen;
  /** The logarithm of what the goal of the sheet makes small. */
  readonly goal?: number | undefined;
  readonly runs?: readonly ConditionRun[];
  readonly isFound?: boolean;
  readonly why?: string;
  readonly isDone?: boolean | undefined;
}

/** The search step by step. Each one gives what is known until then, and the last one what the search ended with. The
 *  lists of the sheet and the open choices are in the order of their names, because a linear calculation can end at another
 *  mix where its rows come in another order. So the order of the entries in a file changes nothing. */
export function* designsFromTargets(
  asked: TargetsAsked,
  /** How many parts of the ranges are calculated at most for a better design, after the first one. */
  more = PARTS_MORE,
): Generator<FromTargets, FromTargets> {
  const open = new Map(byName([...asked.open], ([name]) => name));
  return yield* new Search({ ...asked, doc: inNameOrder(asked.doc), open }, more).run();
}

/** The same in one go. */
export function designFromTargets(...asked: Parameters<typeof designsFromTargets>): FromTargets {
  const steps = designsFromTargets(...asked);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

class Search {
  readonly #doc: LinedSheet;
  /** The design point comes first. */
  readonly #points: readonly Point[];
  /** The place of each point by its number, once it was asked for. */
  readonly #places = new Map<number, Place | NoConditions>();
  /** The design with one more point, by the number of the point. */
  readonly #beside = new Map<number, Joined>();
  /** The points that limited a design until now. */
  readonly #added: number[] = [];
  /** The design point with these points. */
  #all: Joined | undefined;
  /** The points at which the search ruled out every part. */
  #ruledOut: Joined | undefined;
  readonly #opened: Opened;
  /** One design at the points that were asked for. */
  #now: { readonly values: Float64Array; readonly at: Map<number, Design | undefined> } = {
    values: new Float64Array(),
    at: new Map(),
  };
  #parts = 0;
  #designs = 0;

  constructor(
    readonly asked: TargetsAsked,
    readonly more: number,
  ) {
    const { doc, device, deviceOf, open, keys } = asked;
    // The middle of each range gives the structure of the sheet, whatever its numbers are.
    const middle = [...open].map(([name, [low, high]]) => [
      name,
      low > 0 ? Math.sqrt(low * high) : (low + high) / 2,
    ]);
    this.#doc = withParams(boundForRun(doc, device, deviceOf).doc, Object.fromEntries(middle));
    this.#opened = new Map([...open].map(([name, range]) => [`p:${name}`, range]));
    const ends = [undefined, ...rangePoints(this.#doc)];
    this.#points = keys.flatMap((key) => {
      const [table, resolve] = projectedAt(this.#doc, device, key, deviceOf);
      return ends.map((end) => ({ table, resolve, end }));
    });
  }

  *run(): Generator<FromTargets, FromTargets> {
    const found = yield* this.#search();
    if (found.isFound || !found.isDone || !this.#ruledOut) return found;
    const { places, ranges } = asProof(this.#ruledOut);
    const proof = new MixSearch(places, ranges);
    while (!proof.isDone && proof.count < PARTS_OF_PROOF) {
      yield found;
      proof.goOn(1);
    }
    return { ...found, parts: this.#parts + proof.count, isNone: proof.isDone };
  }

  *#search(): Generator<FromTargets, FromTargets> {
    const sheet = this.#frameOf({});
    if ('why' in sheet) return this.#ended(sheet);
    const { closest: one, isDone } = this.#searched(this.#joined(sheet, []), PARTS);
    if (!one) return this.#ended({ why: 'no mix gives a design', isDone });
    const chosen = this.#chosenOf(sheet.first, one.values);
    const frame = this.#frameOf(chosen);
    if ('why' in frame) return this.#ended({ ...frame, chosen, isDone });
    const { conditions } = frame.first;
    const values = conditions.placeOf(frame.design.pass.of.numbersIn(frame.design.pass));
    if (!values) return this.#ended({ why: 'the design has no number for each value', isDone });
    const at: Found = { values, chosen, goal: one.goal?.ln, isDone };
    const first = one.miss > 0 ? at : yield* this.#everywhere(frame, at);
    if (first.isFound) return yield* this.#better(frame, first);
    yield this.#ended(first);
    return this.#ended(this.#closest(frame, first));
  }

  /** Goes from a design of the design point to one that meets everything at every point. */
  *#everywhere(frame: Frame, from: Found): Generator<FromTargets, Found> {
    let at = from;
    for (let round = 0; round < ROUNDS; round++) {
      let missed = this.#worstOf(frame, at.values);
      if (missed === undefined) {
        const runs = this.#runsOf(at.chosen);
        const points = pointsMissed(runs);
        if (!points.length) return { ...at, runs, isFound: true };
        missed = points.find((point) => point && !this.#added.includes(point));
        if (!missed) return { ...at, why: 'the normal calculation misses' };
      }
      yield this.#ended(at);
      this.#added.push(missed);
      const next = this.#movedTo(frame, at.values);
      if ('why' in next) return { ...at, ...next };
      if (!next.design) return { ...at, isDone: next.isDone };
      at = this.#foundAt(frame, next.design);
      if (next.design.miss > 0) return { ...at, isDone: next.isDone };
    }
    return { ...at, why: 'too many rounds' };
  }

  /** Goes from a design to the closest one where the search found none that meets everything. Its largest miss is over
   *  every checked point, so a point at which it misses more is added. */
  #closest(frame: Frame, from: Found): Found {
    let at = from;
    for (let round = 0; round < ROUNDS; round++) {
      const all = this.#allOf(frame);
      const here = 'why' in all ? undefined : this.#atAll(frame, all, at.values);
      if ('why' in all || !here) break;
      const design = all.steps.closest(here, STEPS);
      at = { ...at, ...this.#foundAt(frame, design) };
      const more = this.#worstOf(frame, at.values, design.miss, CLOSEST);
      if (more === undefined) break;
      this.#added.push(more);
    }
    // The steps ask for a small margin, and a design without it can still meet everything.
    const runs = this.#runsOf(at.chosen);
    const isFound = !pointsMissed(runs).length;
    return { ...at, runs, isFound, isDone: isFound ? undefined : at.isDone };
  }

  /** Goes on from a design towards less of what the goal of the sheet makes small. Small steps come first, and then the
   *  parts of the ranges that can hold a better design. */
  *#better(frame: Frame, first: Found): Generator<FromTargets, FromTargets> {
    let best = first;
    /** Whether a design that the steps or a part gave is better at every point too. */
    const isBetter = function* (this: Search, design: Design): Generator<FromTargets, boolean> {
      const steps = this.#everywhere(frame, this.#foundAt(frame, design));
      let at = steps.next();
      // The best design stands until this one is known at every point.
      for (; !at.done; at = steps.next()) yield this.#ended(best);
      const next = at.value;
      if (!next.isFound || !((next.goal ?? NaN) < (best.goal ?? NaN) - BETTER)) return false;
      best = next;
      yield this.#ended(best);
      return true;
    }.bind(this);
    yield this.#ended(best);
    let parts = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const points = this.#added.length;
      const all = this.#allOf(frame);
      if ('why' in all) break;
      const from = this.#atAll(frame, all, best.values);
      if (!from) break;
      const lower = all.steps.lowered(from, STEPS);
      if (lower !== from && ((yield* isBetter(lower)) || this.#added.length > points)) continue;
      const search = new MixSearch(all.places, all.ranges, from);
      while (!search.isDone && search.closest === from && parts < this.more) {
        search.goOn(1);
        parts++;
        this.#parts++;
        yield this.#ended(best);
      }
      this.#designs += search.steps.count;
      const { closest, isDone } = search;
      if (isDone) return this.#ended({ ...best, isDone });
      if (!closest || closest === from) break;
      if (!(yield* isBetter(closest)) && this.#added.length === points) break;
    }
    return this.#ended(best);
  }

  #foundAt(frame: Frame, { values, goal }: Design): Found {
    const own = values.slice(0, frame.ranges.low.length);
    return { values: own, chosen: this.#chosenOf(frame.first, own), goal: goal?.ln };
  }

  /** The normal calculation of the sheet with some choices. */
  #runsOf(chosen: Chosen): readonly ConditionRun[] {
    const { doc, device, keys, deviceOf, settings } = this.asked;
    return runConditions(withParams(doc, chosen), device, keys, deviceOf, keys[0], { settings });
  }

  #ended({ chosen, runs, isFound = false, goal, why, isDone }: Partial<Found>): FromTargets {
    const own = (this.#all?.steps.count ?? 0) + this.#designs;
    return { chosen, runs, isFound, goal, why, isDone, parts: this.#parts, designs: own };
  }

  /** The sheet with some numbers for the open choices. They don't have to give a design. */
  #frameOf(chosen: Chosen): Frame | NoConditions {
    const [{ table, resolve }] = this.#points;
    const doc = withParams(this.#doc, chosen);
    const { solution } = solveSheet(withoutRange(doc), table, resolve, {});
    const pass = solution && (besideOf(solution)?.({}) ?? solution.report.pass);
    if (!pass) return { why: 'the sheet has no result' };
    const design = new DesignPlaces(doc, pass, this.#opened);
    const first = design.first();
    if ('why' in first) return first;
    return { design, first, ranges: rangesOf(first, this.#opened) };
  }

  /** The numbers of the choices, each one in its range also after rounding. */
  #chosenOf({ conditions }: Place, values: Float64Array): Chosen {
    return Object.fromEntries(
      [...this.#opened].map(([id, [low, high]]) => {
        const value = conditions.valueAt(id, values) ?? NaN;
        return [id.slice(2), Math.min(Math.max(value, low), high)];
      }),
    );
  }

  /** The design point with some other places. */
  #joined({ design, first, ranges }: Frame, others: readonly Place[]): Joined {
    const places = placesOf([first, ...others], design.small);
    const { values } = places.problem;
    const [low, high] = [values.map((v) => v.low), values.map((v) => v.high)].map((of) =>
      Float64Array.from(of),
    );
    low.set(ranges.low);
    high.set(ranges.high);
    const all = { low, high };
    return { places, ranges: all, steps: new SmallSteps(places, all) };
  }

  /** The design point with every point that limited a design until now. */
  #allOf(frame: Frame): Joined | NoConditions {
    if (this.#all?.places.all.length !== this.#added.length + 1) {
      const others = this.#added.map((point) => this.#placeOf(frame, point));
      const without = others.find((place) => 'why' in place);
      if (without) return without as NoConditions;
      this.#designs += this.#all?.steps.count ?? 0;
      this.#all = this.#joined(frame, others as Place[]);
    }
    return this.#all;
  }

  #searched(at: Joined, parts: number, known?: Design): MixSearch {
    const search = new MixSearch(at.places, at.ranges, known);
    search.goOn(parts);
    if (search.isDone && !search.isFound) this.#ruledOut = at;
    this.#parts += search.count;
    this.#designs += search.steps.count;
    return search;
  }

  #placeOf({ design, first }: Frame, point: number): Place | NoConditions {
    let place = this.#places.get(point);
    if (!place) this.#places.set(point, (place = design.at(this.#points[point], first)));
    return place;
  }

  /** A design with its operating point at another point. Undefined where it has none there. */
  #atPoint(frame: Frame, values: Float64Array, point: number): Design | undefined {
    if (this.#now.values !== values) this.#now = { values, at: new Map() };
    const { at } = this.#now;
    if (!at.has(point)) at.set(point, this.#solvedAt(frame, values, point));
    return at.get(point);
  }

  #solvedAt(frame: Frame, values: Float64Array, point: number): Design | undefined {
    let beside = this.#beside.get(point);
    if (!beside) {
      const place = this.#placeOf(frame, point);
      if ('why' in place) return undefined;
      this.#beside.set(point, (beside = this.#joined(frame, [place])));
    }
    const { steps, places } = beside;
    const names = places.all.map(({ conditions }) => conditions.names);
    // A voltage is near the one of the design point.
    const near = names[1].map((name, i) => {
      const own = names[0].indexOf(name);
      const { low, high } = places.problem.values[values.length + i];
      return own < 0 ? (low + high) / 2 : values[own];
    });
    const at = Float64Array.from([...values, ...near]);
    const chosen = steps.real.chosenAt(at);
    const [found] = chosen ? steps.real.with(chosen, at) : [];
    return found && steps.designAt(found);
  }

  /** The point at which a design misses most. Undefined where it misses by at most `from` at each one. Nothing is worse
   *  than a point without an operating point, so the first of these ends the search. `held` says how a miss counts. */
  #worstOf(
    frame: Frame,
    values: Float64Array,
    from = 0,
    held?: typeof CLOSEST,
  ): number | undefined {
    let worst: number | undefined;
    let most = from;
    for (const point of this.#points.keys()) {
      if (!point || this.#added.includes(point)) continue;
      const design = this.#atPoint(frame, values, point);
      if (!design) return point;
      const { miss } =
        (held && this.#beside.get(point)?.steps.designAt(design.values, held)) ?? design;
      if (miss > most) [worst, most] = [point, miss];
    }
    return worst;
  }

  /** A design with its operating point at every point that limited one. Undefined where it has none at one of them. */
  #atAll(frame: Frame, { steps }: Joined, values: Float64Array): Design | undefined {
    const at = [...values];
    for (const point of this.#added) {
      const own = this.#atPoint(frame, values, point)?.values;
      if (!own) return undefined;
      at.push(...own.subarray(values.length));
    }
    return steps.designAt(Float64Array.from(at));
  }

  /** Goes from a design of the design point to one that meets everything at the points that limited one. */
  #movedTo(
    frame: Frame,
    values: Float64Array,
  ): { readonly design?: Design | undefined; readonly isDone: boolean } | NoConditions {
    const all = this.#allOf(frame);
    if ('why' in all) return all;
    const from = this.#atAll(frame, all, values);
    const design = from && all.steps.improved(from, STEPS);
    if (design?.miss === 0) return { design, isDone: false };
    const { closest, isDone } = this.#searched(all, PARTS, design);
    return { design: closest, isDone };
  }
}

/** The points at which a design isn't compliant, by their numbers, the one that misses most first. */
function pointsMissed(runs: readonly ConditionRun[]): number[] {
  const all = runs.flatMap((run) =>
    run.points.map(({ verdict }, i) => {
      if (verdict?.verdict === 'compliant') return 0;
      const isCalculated = verdict && verdict.verdict !== 'no-operating-point';
      return (isCalculated && pointCheck(run, i)?.marginPct) || -Infinity;
    }),
  );
  return [...all.keys()].filter((i) => all[i] < 0).sort((a, b) => all[a] - all[b]);
}
