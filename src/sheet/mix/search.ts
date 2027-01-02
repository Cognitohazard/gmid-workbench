// The search for a design that meets its targets at some places, without a design to start from. The best mix of the whole
// ranges gives node voltages and currents, and small steps go from these to a design. Where they reach none, the ranges
// are divided, and the half in which the mixes can do most comes first. Where no half is left, no design exists in the
// ranges.
//
// A search reads the tables as they are, and a transistor is inside its table in it. A proof that no design exists takes in
// the error of the tables, and the transistors past an end of them (Places.isProof). It tries no design. Pure; zero DOM.

import { roomsOf } from '../cut';
import { divide, halvesAt, type Ranges } from '../divide';
import type { Range } from '../span';
import { compareMissed, SAME_MISS, type Missed } from '../quantity';
import { SmallSteps, type Design } from './improve';
import type { Best } from './limit';
import { isRequirement } from './margins';
import { allOf, Part, readsOf, type Cut, type Held } from './part';
import type { Places } from './places';

/** The mix that gives the first voltages meets each target by this margin, where one does. A real design can then lose
 *  a little of it. */
const ROOM = 0.02;

/** How many small steps follow the voltages of one mix at most. */
const STEPS = 30;

/** A better design has at least this part less of what the goal of the sheet makes small. */
export const BETTER = 0.01;

/** Voltages are taken from a mix again when the number of parts has grown by this. */
const GROWN = 1.5;

/** How exactly the targets cut the ranges before each calculation. */
const CUT_TO = 1e-2;

/** Each side of a cut keeps at least this part of the range. */
const LEAST_SIDE = 0.2;

/** A limit above this rules a part out. Less than that is rounding. */
const RULED_OUT = 1e-6;

/** How exactly the targets cut each range before a part is divided, as a part of the range. */
const LEFT_TO = 0.01;

/** Where the targets leave less than this of a range, the ranges that are left are calculated before they are divided. */
const MUCH_LESS = 0.7;

/** Some ranges that can hold a design. */
interface OpenPart {
  readonly part: Part;
  readonly best: Best;
  /** Whether the best mix meets every target. The goal of the sheet then gives the limit, and else the largest miss. */
  readonly isMet: boolean;
}

export class MixSearch {
  readonly steps: SmallSteps;
  /** The design that misses least until now. Where it meets everything, it is the best one for the goal of the sheet. */
  closest: Design | undefined;
  /** How many parts were calculated. */
  count = 0;
  readonly #narrow: (ranges: Ranges) => Ranges | undefined;
  readonly #reads: ReturnType<typeof readsOf>;
  readonly #open: OpenPart[] = [];
  /** In a proof, the ranges with a transistor past an end of its table. They come last. */
  readonly #beyond: Held[] = [];
  /** Which transistors are past which ends in them. */
  readonly #isKnown = new Set<string>();
  /** How many parts can't be divided and are not ruled out. */
  #aside = 0;
  #lastTried = 0;

  constructor(
    readonly places: Places,
    /** What the values can be. */
    readonly ranges: Ranges,
    known?: Design,
  ) {
    this.closest = known;
    this.steps = new SmallSteps(places, ranges);
    // This cuts with the tables as they are.
    this.#narrow = places.isProof ? (ranges) => ranges : roomsOf(places.withAims, CUT_TO);
    this.#reads = readsOf(places, ranges);
  }

  /** Whether the closest design meets everything. */
  get isFound(): boolean {
    return this.closest?.miss === 0;
  }

  /** Whether every part is ruled out. Then the ranges hold no design, or none that is better than the closest one by more
   *  than `BETTER`. */
  get isDone(): boolean {
    return this.count > 0 && !(this.#open.length + this.#beyond.length + this.#aside);
  }

  /** Goes on with at most `most` parts more. It ends before that where it finds a design, or a better one than the last
   *  time, and where no part is left. */
  goOn(most: number): void {
    const end = this.count + most;
    const from = this.closest;
    const isEnough = (): boolean => (this.isFound && this.closest !== from) || this.count >= end;
    if (!this.count) this.#open.push(...this.#partAt(allOf(this.ranges), true));
    while (!isEnough()) {
      divide(this.#open, {
        take: (open) =>
          open.splice(
            open.reduce((at, one, i) => (isBefore(one, open[at]) ? i : at), 0),
            1,
          )[0],
        partsOf: (one) => this.#partsOf(one),
        isEnough,
      });
      const next = isEnough() ? undefined : this.#beyond.shift();
      if (!next) break;
      this.#open.push(...this.#partAt(next, true));
    }
    if (this.isDone && !this.closest && !this.places.isProof) this.#tryClosest();
  }

  /** Goes to a design from the mix that misses least in the whole ranges. They can be ruled out before any part of them
   *  gives a design, and the designer still sees how close one comes. */
  #tryClosest(): void {
    const ranges = roomsOf(this.places.problem, CUT_TO)(this.ranges);
    if (!ranges) return;
    const part = new Part(this.places, allOf(ranges), this.#reads);
    this.#lastTried = 0;
    this.#try({ part, best: part.closest(), isMet: false });
  }

  #partsOf(one: OpenPart): readonly OpenPart[] {
    const before = this.closest;
    this.#try(one);
    if (this.isFound && this.closest !== before) return [one];
    const { part, best } = one;
    if (!this.#canBeBetter(best)) return [];
    // Where the lines say nothing of some designs, they narrow nothing.
    const left = part.hasAside ? part.held : part.left(LEFT_TO);
    if (!left) return [];
    if (isMuchLess(part, left)) return this.#partAt(left);
    const cut = part.cutFor(best);
    if (!cut) {
      this.#aside++;
      return [];
    }
    return halvesOf(part, left, cut).flatMap((half) => this.#partAt(half));
  }

  /** Goes from the voltages and currents of a mix to a design. */
  #try({ part, best }: OpenPart): void {
    if (this.places.isProof || this.count < GROWN * this.#lastTried) return;
    this.#lastTried = this.count;
    const { steps } = this;
    for (const at of part.placesFrom(best)) {
      const [values] = steps.real.near(at);
      const first = values && steps.designAt(values);
      if (!first) continue;
      const design = steps.improved(first, STEPS);
      // The first design ends the search at once. A later one has to be better than it.
      const last = design.miss || !this.isFound ? design : steps.lowered(design, STEPS);
      if (!this.closest || this.#isCloser(last, this.closest)) this.closest = last;
      if (!last.miss) return;
    }
  }

  /** Whether a design is better than another one. */
  #isCloser(design: Design, known: Design): boolean {
    const [{ miss, goal }, { goal: other }] = [design, known];
    if (!miss && !known.miss) return !!goal && !!other && goal.ln < other.ln - BETTER;
    const [own, others] = [design, known].map(({ margins }): Missed => {
      const missed = margins.filter(({ apart }) => apart > SAME_MISS);
      const apartIn = (isOf: boolean): number[] =>
        missed.flatMap((one) => (isRequirement(one, this.places) === isOf ? [one.apart] : []));
      return { limits: apartIn(false), requirements: apartIn(true) };
    });
    return (compareMissed(own, others) || miss - known.miss) < 0;
  }

  /** Whether a part can hold a better design than the one that is known. */
  #canBeBetter({ limit }: Best): boolean {
    const { goal } = this.closest ?? {};
    return !this.isFound || !goal || limit < goal.ln - BETTER;
  }

  /** The ranges with their best mix. None where no design is in them. Where nothing was asked of them before, the designs
   *  past a table are kept apart. */
  #partAt(held: Held, isFirst = false): readonly OpenPart[] {
    this.count++;
    const ranges = this.#narrow(held.ranges);
    if (!ranges) return [];
    const part = new Part(this.places, { ...held, ranges }, this.#reads);
    if (isFirst && this.places.isProof)
      for (const next of part.beyond) {
        const key = [...next.past]
          .flatMap(([name, ends]) => ends.map(({ of, side }) => `${name} ${of} ${side}`))
          .sort()
          .join();
        if (!this.#isKnown.has(key)) this.#beyond.push(next);
        this.#isKnown.add(key);
      }
    let best = part.preferred(ROOM);
    if (best?.goal === undefined) {
      const closest = part.closest();
      if (closest.limit > RULED_OUT && !part.hasAside) return [];
      // Where the targets leave less room than this, the goal still decides with half of what they leave.
      best = closest.limit < 0 ? part.preferred(-closest.limit / 2) : undefined;
      if (best?.goal === undefined) return [{ part, best: closest, isMet: false }];
    }
    // A design without this margin can be better than each one with it.
    if (!this.#canBeBetter(best)) best = part.preferred(0) ?? best;
    return this.#canBeBetter(best) || part.hasAside ? [{ part, best, isMet: true }] : [];
  }
}

/** Whether what is left of some range of a part is much less than the range. */
function isMuchLess({ held: { ranges }, mixes }: Part, left: Held): boolean {
  const { low, high } = left.ranges;
  const isLess = (now: number, before: number): boolean => now < MUCH_LESS * before;
  return (
    low.some((from, i) => isLess(high[i] - from, ranges.high[i] - ranges.low[i])) ||
    [...left.densities].some(([name, [from, to]]) => {
      const before = mixes.get(name)?.rangeOf(0);
      return !!before && isLess(to - from, before[1] - before[0]);
    })
  );
}

/** What is left of a part, below and above a cut. */
function halvesOf(part: Part, left: Held, { of, at }: Cut): readonly Held[] {
  const { ranges, densities } = left;
  const inside = ([low, high]: Range): number => {
    const side = LEAST_SIDE * (high - low);
    return Math.min(Math.max(at, low + side), high - side);
  };
  if (typeof of === 'number') {
    const place = inside([ranges.low[of], ranges.high[of]]);
    return halvesAt(ranges, of, place).map((half) => ({ ...left, ranges: half }));
  }
  const all = densities.get(of) ?? part.mixes.get(of)!.rangeOf(0);
  const place = inside(all);
  return [[all[0], place] as const, [place, all[1]] as const].map((half) => ({
    ...left,
    densities: new Map([...densities, [of, half]]),
  }));
}

/** Whether a part can hold a better design than another one. */
const isBefore = (a: OpenPart, b: OpenPart): boolean =>
  a.isMet === b.isMet ? a.best.limit < b.best.limit : a.isMet;
