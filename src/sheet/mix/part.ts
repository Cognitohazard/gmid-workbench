// What can a design do while its voltages, currents and widths lie in some ranges? The sheet stands as straight lines
// there and each transistor as a mix of its table points, so one linear calculation says the most that a design can
// reach. The node voltages and the currents of the best mix come with it. They are no operating point. Pure; zero DOM.

import { widthPower } from '../../derive';
import { NotWritten, type Device } from '../devicespan';
import { type Ranges } from '../divide';
import { times, type Range } from '../span';
import { mostPastWeakEnd } from '../off';
import { pointsWithError, type Points } from '../pointerrors';
import { tablePoints } from '../tablepoints';
import type { Region } from '../types';
import type { SaidAt } from '../unknowns';
import { productOf, type Amount } from './amounts';
import { Limit, NONE, type Best } from './limit';
import {
  Empty,
  isNumber,
  Lines,
  type LeftOut,
  numberLine,
  plusLine,
  timesLine,
  within,
  type Line,
} from './lines';
import { regionsIn, type Places } from './places';
import { tie } from './tie';
import { Mix, Outside, type Asked, type MixRow, type PastEnd } from './transistor';
import { voltagesOf, type OfVolts, type Placed } from './voltages';
import { Writer, type Mixed } from './writer';

/** Where the ranges of a part are divided: a value to find by its number, or ln(I/W) of the transistor with a name
 *  (nameIn). */
export interface Cut {
  readonly of: number | string;
  readonly at: number;
}

/** What can be in a part. */
export interface Held {
  readonly ranges: Ranges;
  /** The ranges of ln(I/W) where they are known, by the name of each transistor (nameIn). For one that is past its table,
   *  they are those at the ends of it (nameAtEnd) and its own. */
  readonly densities: ReadonlyMap<string, Range>;
  /** The transistors that are past their tables, by their names, each with the ends that it is past. */
  readonly past: ReadonlyMap<string, readonly PastEnd[]>;
}

/** Everything in some ranges where no transistor is past its table. */
export const allOf = (ranges: Ranges): Held => ({ ranges, densities: new Map(), past: new Map() });

/** What a distance from a curve counts where it changes no target, beside one whose price is 1. The targets can depend on
 *  it once the mix moves. */
const WITHOUT_PRICE = 0.02;

/** A place this near to an end of a range is at the end. */
const AT_END = 0.2;

/** How often a mix is brought closer to one place of each table. */
const GATHERED = 6;
/** A mix that is near one place of each table already, and gets closer by less than this, stays. */
const CLOSER = 0.8;
/** What the goal of the sheet counts there, beside the distances. */
const GOAL_BESIDE = 0.1;

/** A part of a range that is narrower than this is not divided any more. */
const NARROW = 1e-3;

/** A mix this near to an end of a range reaches it, as a part of the range. */
const NEAR_END = 0.05;

/** The logarithm of a current density that is nearly zero. */
const NO_CURRENT = -700;

/** The logarithm of a conductance or a capacitance for each ampere is between minus and plus this. A capacitance of 1 fF at
 *  a millionth of an electron in a year is inside it, and so is a conductance at 1e-17 V. */
const ANY_SIZE = 40;

/** A voltage this little past an end of a table counts as at the end. */
const EDGE = 1e-8;

/** What the solver rounds at an end of a range, as a part of the range. */
const ROUNDING = 1e-6;

/** How far all targets together can be met or missed, in logarithms or as a part of the target. */
const MARGIN = 50;

/** By how much a side is above the other one. In logarithms where both are above zero, and as a part of the target
 *  otherwise. */
function aboveBy(left: Amount, right: Amount): Line {
  if (left.sign > 0 && right.sign > 0 && !(left.isStraight && right.isStraight))
    return plusLine(left.ln(), right.ln(), -1);
  const size = Math.max(...right.range.map(Math.abs)) || Math.max(...left.range.map(Math.abs)) || 1;
  return timesLine(plusLine(left.own(), right.own(), -1), 1 / size);
}

/** The sums of columns that the lines of a sheet read, by the path of each transistor. A table gives all of them together
 *  in one pass, and one after another it needs a pass for each. */
export type Reads = ReadonlyMap<string, readonly ReadonlyMap<string, number>[]>;

/** The name of a transistor at one of the places. */
const nameIn = (place: number, path: string): string => `${place} ${path}`;
/** The name of the mix at the ends of its table that a transistor is past. */
const nameAtEnd = (name: string): string => `${name} at the end`;

/** The values of one place. */
const boxAt = ({ starts }: Places, place: number, { low, high }: Ranges): Ranges => {
  const [from, to] = [starts[place], starts[place + 1]];
  return { low: low.subarray(from, to), high: high.subarray(from, to) };
};

/** Everything that the lines of one place say, one by one. The numbers that the design point gives are read there. */
const expressionsAt = ({ all, small }: Places, place: number): SaidAt[] => [
  ...[...all[place].targets, ...all[place].limits].flatMap(({ left, right }) => [left, right]),
  ...(place ? [] : [...small, ...all.flatMap(({ given }) => [...given.values()])]),
];

/** What the equations and the aims of some places read. The numbers don't matter here, so each quantity is any number. */
export function readsOf(places: Places, box: Ranges): Reads {
  const reads = new Map<string, readonly ReadonlyMap<string, number>[]>();
  places.all.forEach(({ conditions: { written } }, place) => {
    const { unknowns, equations } = written;
    const lines = new Lines();
    const any = (): Line => lines.value([0.1, 1]);
    const at = new Map<string, Map<string, ReadonlyMap<string, number>>>();
    const writer = new Writer(lines, unknowns, boxAt(places, place, box), ({ path }) => {
      const own = new Map<string, ReadonlyMap<string, number>>();
      at.set(path, own);
      const of = (names: ReadonlyMap<string, number>): Line => {
        own.set([...names].join(), names);
        return any();
      };
      return { density: any(), of };
    });
    for (const read of [
      ...equations.map((equation) => () => writer.equations([equation])),
      ...expressionsAt(places, place).map((one) => () => writer.expression(one).own()),
    ])
      try {
        read();
      } catch (e) {
        if (!(e instanceof NotWritten) && !(e instanceof Empty)) throw e;
      }
    for (const [path, own] of at) reads.set(nameIn(place, path), [...own.values()]);
  });
  return reads;
}

/** The ranges of a design at some places as one linear calculation. */
export class Part {
  /** Each transistor by its name (nameIn). */
  readonly mixes = new Map<string, Mix>();
  /** ln(I/W) of each transistor. */
  readonly #densities = new Map<string, Line>();
  /** The ends of its table that each transistor can go past. The lines hold where it is past none of them. */
  readonly ends = new Map<string, readonly PastEnd[]>();
  readonly #lines: Lines;
  readonly #writers: Writer[] = [];
  /** By how much each target is met at least. */
  readonly #margin: Line;
  /** The logarithm of what the goal of the sheet makes small. Undefined where the lines don't say it. */
  #small: Line | undefined;
  /** Undefined where the ranges alone show that no design is in them. */
  readonly #limit: Limit | undefined;

  constructor(
    readonly places: Places,
    readonly held: Held,
    reads: Reads = new Map(),
  ) {
    this.#lines = new Lines(true);
    this.#margin = this.#lines.value([-MARGIN, MARGIN]);
    try {
      this.#write(reads);
      this.#writeRest();
      this.#limit = new Limit(this.#lines, [...this.mixes.values()]);
    } catch (e) {
      if (!(e instanceof Empty)) throw e;
    }
  }

  /** Whether the lines say nothing of some designs because an expression can have no number there. */
  get hasAside(): boolean {
    return this.#lines.aside.length > 0;
  }

  /** What the lines don't say. */
  get leftOut(): readonly LeftOut[] {
    return this.#lines.leftOut;
  }

  /** Writes the expressions that can have no number at some places, for example where two large numbers nearly cancel. The
   *  other lines show first which places a design that meets its targets can reach. */
  #writeRest(): void {
    const lines = this.#lines;
    if (!lines.waitsFor.size) return;
    const limit = new Limit(lines, [...this.mixes.values()]);
    limit.hold(this.#margin, [0, MARGIN]);
    const ranges = [...lines.waitsFor].map(([key, line]) => {
      const range = this.#leftOf(limit, line, 0);
      if (!range) throw new Empty();
      return [key, range] as const;
    });
    for (const writer of this.#writers) writer.forget();
    lines.writeRest(new Map(ranges));
  }

  #write(reads: Reads): void {
    const { places } = this;
    const lines = this.#lines;
    for (const place of places.all.keys()) this.#writePlace(place, reads);
    const [first] = this.#writers;
    places.all.forEach(({ given }, place) => {
      for (const [id, said] of given)
        lines.write(`${id} at another place`, () =>
          lines.equal(aboveBy(first.expression(said), this.#writers[place].unknown(id))),
        );
    });
    lines.write('the goal', () => {
      this.#small = places.small
        .map((one) => first.expression(one))
        .reduce((a, b) => productOf(lines, a, b))
        .ln();
    });
    // A value that no equation reads gets its line here, because the calculation takes the lines that are there now.
    for (const i of this.held.ranges.low.keys()) this.#lineOf(i);
  }

  /** Writes the equations and the aims of one place. */
  #writePlace(place: number, reads: Reads): void {
    const lines = this.#lines;
    const { isProof } = this.places;
    const aims = this.places.all[place];
    const { conditions, targets, limits } = aims;
    const regions = regionsIn(aims);
    const { unknowns, equations } = conditions.written;
    const mixes: Mix[] = [];
    const box = boxAt(this.places, place, this.held.ranges);
    const voltsOf = ({ volts }: Device): OfVolts<Line> => {
      const [vds, vsb, vgs] = volts.map((form) => writer.form(form).own());
      return [vds, vsb, vgs];
    };
    let all: ReadonlyMap<string, OfVolts<Range>> | undefined;
    const writer: Writer = new Writer(
      lines,
      unknowns,
      box,
      (dev, density) => {
        const name = nameIn(place, dev.path);
        const points = (isProof ? pointsWithError : tablePoints)(dev.at, dev.W0);
        const volts = voltsOf(dev);
        all ??= this.#voltagesOf([...unknowns.devices.values()], regions, voltsOf);
        const over = all.get(dev.path);
        const past = this.held.past.get(name);
        if (past) return this.#past(name, points, dev, { volts, over, past });
        const mix = this.#mixOf(name, points, {
          ...{ volts, over },
          density: within(density, this.held.densities.get(name) ?? density),
          region: regions.get(dev.path),
          curve: dev.by?.curve,
          reads: reads.get(name),
        });
        mixes.push(mix);
        return mix;
      },
      isProof,
    );
    this.#writers.push(writer);
    writer.equations(equations);
    for (const [path, region] of regions) {
      const dev = unknowns.devices.get(path);
      if (!dev?.table.grid.quantities.has('vdsat')) continue;
      lines.write(`the region of ${path}`, () => {
        const vdsat = writer.quantity(dev, 'vdsat').own();
        const over = plusLine(vdsat, writer.form(dev.volts[0]).own(), -1);
        lines.atMost(region === 'triode' ? timesLine(over, -1) : over);
      });
    }
    for (const [all, by] of [
      [targets, this.#margin],
      [limits, numberLine(0)],
    ] as const)
      for (const { left, op, right, share } of all)
        lines.write(`${left.expr} ${op} ${right.expr}`, () => {
          const above = aboveBy(writer.expression(left), writer.expression(right));
          lines.atMost(plusLine(timesLine(by, share), above, op === '>=' ? -1 : 1));
        });
    mixes.forEach((a, i) => {
      for (const b of mixes.slice(i + 1)) if (a.points === b.points) tie(lines, a, b);
    });
  }

  /** A transistor past some ends of its table. Its current rises with V_GS and V_DS, and it falls with V_SB. So where each
   *  of these voltages is past an end on the side where the current is smaller, it has at least as much current with them
   *  at the ends. Undefined where nothing limits the current. Its other voltages can then be anywhere. */
  #past(
    name: string,
    points: Points,
    dev: Device,
    { volts, over, past }: PastTable,
  ): Mixed | undefined {
    const lines = this.#lines;
    for (const { of, at, side } of past)
      lines.atMost(timesLine(plusLine(numberLine(at), volts[of], -1), side));
    const most = past.reduce((by, end) => by * mostPast(end, points, dev), 1);
    if (most === Infinity) return undefined;
    const endOf = (i: number): number | undefined => past.find(({ of }) => of === i)?.at;
    const atEnds = <T>(all: OfVolts<T>, as: (end: number) => T): OfVolts<T> => {
      const [vds, vsb, vgs] = all.map((x, i) => {
        const end = endOf(i);
        return end === undefined ? x : as(end);
      });
      return [vds, vsb, vgs];
    };
    const { densities } = points;
    const atEnd = nameAtEnd(name);
    const whole: Range = [densities[0], densities[densities.length - 1]];
    const mix = this.#mixOf(name, points, {
      volts: atEnds(volts, numberLine),
      over: over && atEnds(over, (end) => [end, end]),
      density: this.held.densities.get(atEnd) ?? whole,
    });
    this.mixes.set(atEnd, mix);
    this.#densities.set(atEnd, mix.density);
    this.mixes.delete(name);
    // Where nothing limits the current past an end, the other voltages can be anywhere, so those ranges are parts already.
    this.ends.set(
      name,
      mix.ends.filter((end) => mostPast(end, points, dev) < Infinity),
    );
    const factor = Math.log(most);
    const any: Range = [NO_CURRENT, lines.rangeOf(mix.density)[1] + factor];
    const density = lines.value(within(any, this.held.densities.get(name) ?? any));
    this.#densities.set(name, density);
    lines.atMost(plusLine(plusLine(density, mix.density, -1), numberLine(-factor)));
    const voltsPast = voltsAt(dev, past, over ?? volts.map((line) => lines.rangeOf(line)));
    const isBelowFirst = past.every(({ of }) => of === 0);
    const known = new Map<string, Line>();
    return {
      density,
      of: (names) => {
        // V_DSAT below the first V_DS is the one at this V_DS, up to the error of this step.
        if (names.has('vdsat')) return isBelowFirst ? mix.of(names) : undefined;
        // What the table has above zero everywhere is above zero there too.
        const isAbove =
          [...names.keys()].every(widthPower) &&
          points.over([{ of: names }], 0, points.vsb.length - 1)[0];
        if (!isAbove) return undefined;
        const key = [...names].join();
        let line = known.get(key);
        if (!line) known.set(key, (line = this.#linePast(dev, names, density, voltsPast)));
        return line;
      },
    };
  }

  /** The logarithm of a sum of columns for each ampere of a transistor past some ends of its table. Its table still limits
   *  some of them at its voltages, as in the common search for node voltages. */
  #linePast(
    dev: Device,
    names: ReadonlyMap<string, number>,
    density: Line,
    volts: Float64Array,
  ): Line {
    const lines = this.#lines;
    const { spans } = this.places.all[0].conditions.written.unknowns;
    const limitsOf = (name: string): Range => spans.limitsInProof(dev, name, volts.slice());
    const isGm = names.size === 1 && names.get('gm') === 1;
    const all = [...names].map(([name, by]) => times(limitsOf(name), [by / dev.W0, by / dev.W0]));
    const [low, high] = lnOf(all.reduce(([a, b], [c, d]) => [a + c, b + d]));
    const [least, most] = lines.rangeOf(density);
    const known = within([-ANY_SIZE, ANY_SIZE], [low - most, high - least]);
    const line = lines.value(isGm ? within(known, lnOf(limitsOf('gm:id'))) : known);
    const perWidth = plusLine(line, density);
    if (Number.isFinite(low)) lines.atMost(plusLine(numberLine(low), perWidth, -1));
    if (Number.isFinite(high)) lines.atMost(plusLine(perWidth, numberLine(-high)));
    return line;
  }

  #mixOf(name: string, points: Points, asked: Asked): Mix {
    try {
      const mix = new Mix(this.#lines, points, asked);
      this.mixes.set(name, mix);
      this.#densities.set(name, mix.density);
      this.ends.set(name, mix.ends);
      return mix;
    } catch (e) {
      if (e instanceof Outside) this.ends.set(name, e.ends);
      throw e;
    }
  }

  /** What the voltages of the transistors of one place can be. One that is in saturation conducts as it is drawn, and so
   *  does one whose gate is at its drain. */
  #voltagesOf(
    devices: readonly Device[],
    regions: ReadonlyMap<string, Region>,
    voltsOf: (dev: Device) => OfVolts<Line>,
  ): ReadonlyMap<string, OfVolts<Range>> {
    const all = devices.flatMap((dev): Placed[] => {
      try {
        const volts = voltsOf(dev);
        const apart = plusLine(volts[2], volts[0], -1);
        const isDiode = isNumber(apart) && Math.abs(apart.k) < 1e-12;
        const isForward = !dev.either && (isDiode || regions.get(dev.path) === 'saturation');
        return [{ path: dev.path, volts, isForward }];
      } catch (e) {
        if (!(e instanceof NotWritten)) throw e;
        return [];
      }
    });
    return voltagesOf(this.#lines, all);
  }

  /** The mix that meets all targets by the largest margin. The limit is how far each design misses one of them. */
  closest(): Best {
    const limit = this.#limit;
    limit?.hold(this.#margin, [-MARGIN, MARGIN]);
    return limit?.least(timesLine(this.#margin, -1)) ?? NONE;
  }

  /** The mix that the goal of the sheet prefers, where each target is met by a margin. */
  preferred(margin: number): Best | undefined {
    const limit = this.#limit;
    limit?.hold(this.#margin, [margin, MARGIN]);
    return this.#small && (limit ? limit.least(this.#small) : NONE);
  }

  /** The places of mixes in which each transistor comes closer to one place of its table, one after another. The first
   *  one is that of the mix itself. */
  *placesFrom(best: Best): Generator<Float64Array, void> {
    let at = best;
    let last = Infinity;
    for (let i = 0; i <= GATHERED && at.goal !== undefined; i++) {
      yield this.placeOf(at);
      const spread = this.#spreadOf(at);
      if (spread < 1 && spread > CLOSER * last) return;
      last = spread;
      at = this.#limit!.gathered(this.#small ?? numberLine(0), GOAL_BESIDE, at);
    }
  }

  /** How far the points of each mix are from its middle, all together. */
  #spreadOf(best: Best): number {
    let sum = 0;
    for (const mix of this.mixes.values()) {
      const weights = best.weightsOf(mix);
      const far = mix.distancesFrom(mix.placeOf(weights));
      for (const [i, weight] of weights) sum += weight * far[i];
    }
    return sum;
  }

  /** The line of a value to find, in the unit of its place, where it has one. */
  #lineOf(i: number): { readonly line: Line; readonly range: Range } {
    const { starts, all } = this.places;
    const place = starts.filter((from) => from <= i).length - 1;
    const { names, written } = all[place].conditions;
    const id = names[i - starts[place]];
    const by = written.unknowns.standsFor(id);
    const own = this.#writers[place].unknown(id);
    const line = 'isLog' in by && by.isLog ? own.ln() : own.own();
    return { line, range: this.#lines.rangeOf(line) };
  }

  /** The place of a mix among the values to find. */
  placeOf({ at }: Best): Float64Array {
    const { low, high } = this.held.ranges;
    return low.map((from, i) => {
      const { line, range } = this.#lineOf(i);
      const part = (at(line) - range[0]) / (range[1] - range[0]);
      return isNumber(line) ? from : from + Math.min(Math.max(part, 0), 1) * (high[i] - from);
    });
  }

  /** The same ranges with a transistor past one more end of its table, for each end. Where the lines already show that
   *  nothing is here, the ends are those of the transistors that they were written for. One of these is then past an
   *  end. */
  get beyond(): readonly Held[] {
    const { held } = this;
    return [...this.ends].flatMap(([name, ends]) =>
      ends.map((end) => ({
        ...held,
        past: new Map([...held.past, [name, [...(held.past.get(name) ?? []), end]]]),
      })),
    );
  }

  /** The part of the ranges that the targets leave. Undefined where they leave none. `enough` is how exactly an end is
   *  asked for, as a part of its range. Only the values of the design point are asked for, because those of the other
   *  places follow from them, and each question takes one more calculation. */
  left(enough: number): Held | undefined {
    const { held } = this;
    const limit = this.#limit;
    if (!limit) return undefined;
    limit.hold(this.#margin, [0, MARGIN]);
    const [low, high] = [held.ranges.low.slice(), held.ranges.high.slice()];
    const densities = new Map(held.densities);
    const own = [...low.keys()].slice(0, this.places.starts[1]);
    const ofOwn = [...this.#densities].filter(([name]) => name.startsWith(nameIn(0, '')));
    const all: Asking[] = [
      ...own.map((i): Asking => {
        const { line, range } = this.#lineOf(i);
        const by = (high[i] - low[i]) / (range[1] - range[0]);
        return {
          ...{ line, range },
          take: ([from, to]) => {
            if (range[1] > range[0])
              [low[i], high[i]] = [low[i] + (from - range[0]) * by, high[i] - (range[1] - to) * by];
          },
        };
      }),
      ...ofOwn.map(([name, line]): Asking => ({
        ...{ line, range: this.#lines.rangeOf(line) },
        take: (own) => densities.set(name, own),
      })),
    ];
    // An end that one mix reaches stays, so nothing has to be asked for it.
    const isReached = all.map(() => [false, false]);
    const reach = ({ goal, at }: Best): void => {
      if (goal === undefined) return;
      all.forEach(({ line, range: [from, to] }, k) => {
        const part = (at(line) - from) / (to - from);
        if (part <= NEAR_END) isReached[k][0] = true;
        if (part >= 1 - NEAR_END) isReached[k][1] = true;
      });
    };
    for (const [k, { line, range, take }] of all.entries()) {
      const own = this.#leftOf(limit, line, enough, isReached[k], reach);
      if (!own) return undefined;
      take(own);
      if (!isNumber(line) && range[1] > range[0]) limit.hold(line, own);
    }
    return { ...held, ranges: { low, high }, densities };
  }

  /** What a calculation leaves of a line. Undefined where it leaves nothing. An end that is known to stay is not
   *  asked for, and `reach` gets each mix. */
  #leftOf(
    limit: Limit,
    line: Line,
    enough: number,
    stays: readonly boolean[] = [],
    reach?: (best: Best) => void,
  ): Range | undefined {
    const range = this.#lines.rangeOf(line);
    const width = range[1] - range[0];
    if (isNumber(line) || !(width > 0)) return range;
    const ends: [number, number] = [...range];
    for (const [end, side] of [
      [0, 1],
      [1, -1],
    ]) {
      if (stays[end]) continue;
      const best = limit.least(timesLine(line, side), enough * width);
      if (best.limit === Infinity) return undefined;
      reach?.(best);
      ends[end] = side * (best.limit - ROUNDING * width);
    }
    // Where one place is left, its two ends can cross by what the solver rounds.
    const [low, high] = ends;
    return low > high ? [Math.max(high, range[0]), Math.min(low, range[1])] : within(ends, range);
  }

  /** Where the ranges are divided next. Undefined where no range is left that is worth it. */
  cutFor(best: Best): Cut | undefined {
    const byMix = best.goal === undefined ? undefined : this.#cutAtMix(best);
    return byMix ?? this.#widest();
  }

  /** The middle of the widest range, beside what each value can be at all. */
  #widest(): Cut | undefined {
    const { values } = this.places.problem;
    const { low, high } = this.held.ranges;
    const widths = values.map((v, i) => (high[i] - low[i]) / (v.high - v.low || 1));
    const of = widths.indexOf(Math.max(...widths));
    return widths[of] > NARROW ? { of, at: (low[of] + high[of]) / 2 } : undefined;
  }

  /** The place at which a mix is farthest from the sheet, at the value that leaves it the most room there. */
  #cutAtMix(best: Best): Cut | undefined {
    const lines = this.#lines;
    const numberOf = (value: number): number => best.at({ k: 0, of: new Map([[value, 1]]) });
    let most = 1e-6;
    let rooms: Rooms | undefined;
    const found = (off: number, price: number, of: () => Rooms): void => {
      const size = off * (Math.abs(price) + WITHOUT_PRICE);
      if (!(size > most)) return;
      const these = of();
      if (!these.size) return;
      [most, rooms] = [size, these];
    };
    for (const { of, x, value } of lines.bent)
      found(Math.abs(of(best.at(x)) - numberOf(value)), best.priceOf(value), () =>
        this.#roomsIn([x], best),
      );
    for (const { of, value } of lines.joints) {
      const from = lines.behind.get(value)!;
      const real = of(...from.map((line) => best.at(line)));
      found(Math.abs(real - numberOf(value)), best.priceOf(value), () => this.#roomsIn(from, best));
    }
    for (const [path, mix] of this.mixes) {
      const place = mix.placeOf(best.weightsOf(mix));
      for (const row of mix.rows) {
        const off = Math.abs(mix.at(row, place) - best.at(row.is)) - row.most;
        found(off, best.priceOf(row), () => this.#roomsOfBend(path, mix, row, place, best));
      }
    }
    if (!rooms) return undefined;
    const [of] = [...rooms].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (typeof of === 'number') return { of, at: this.placeOf(best)[of] };
    const mix = this.mixes.get(of)!;
    return { of, at: mix.placeOf(best.weightsOf(mix))[0] };
  }

  /** The room that a quantity of a transistor leaves along the axis on which its table is least straight. */
  #roomsOfBend(
    path: string,
    mix: Mix,
    row: MixRow,
    place: readonly [number, number, number],
    best: Best,
  ): Rooms {
    const bends = place.map((x, axis) => {
      const [low, high] = mix.rangeOf(axis);
      if (!(high - low > 1e-9)) return 0;
      const at = (y: number): number =>
        mix.at(row, place.map((z, i) => (i === axis ? y : z)) as [number, number, number]);
      const part = (x - low) / (high - low);
      const middle = (low + high) / 2;
      // At an end of the range, the middle shows how the table bends.
      const isInside = part > AT_END && part < 1 - AT_END;
      const [y, p] = isInside ? [x, part] : [middle, 0.5];
      return Math.abs(at(y) - (1 - p) * at(low) - p * at(high));
    });
    const axis = bends.indexOf(Math.max(...bends));
    return axis === 0 ? new Map([[path, 1]]) : this.#roomsIn([mix.asked.volts[axis - 1]], best);
  }

  /** How much room each value to find, and ln(I/W) of each transistor, leaves some lines. */
  #roomsIn(from: readonly Line[], best: Best): Rooms {
    const lines = this.#lines;
    const rooms = new Map<number | string, number>();
    const add = (of: number | string, by: number): void => {
      if (by > 1e-9) rooms.set(of, (rooms.get(of) ?? 0) + by);
    };
    const origins = this.#origins();
    const go = (line: Line, size: number, depth: number): void => {
      for (const [value, times] of line.of) {
        const by = size * Math.abs(times) * (lines.high[value] - lines.low[value]);
        if (!(by > 1e-9) || depth > 30) continue;
        const origin = origins.get(value);
        const behind = lines.behind.get(value);
        if (typeof origin === 'number' || typeof origin === 'string') add(origin, by);
        else if (origin) {
          const { path, mix, row } = origin;
          const place = mix.placeOf(best.weightsOf(mix));
          const along = place.map((_, axis) => {
            const [low, high] = mix
              .rangeOf(axis)
              .map((y) =>
                mix.at(row, place.map((z, i) => (i === axis ? y : z)) as [number, number, number]),
              );
            return Math.abs(high - low);
          });
          const all = along.reduce((a, b) => a + b, 0) || 1;
          add(path, (by * along[0]) / all);
          for (const axis of [1, 2]) {
            const volts = mix.asked.volts[axis - 1];
            const [low, high] = lines.rangeOf(volts);
            if (high > low) go(volts, (by * along[axis]) / all / (high - low), depth + 1);
          }
        } else if (behind) {
          const widths = behind.map((x) => lines.rangeOf(x)).map(([low, high]) => high - low);
          const all = widths.reduce((a, b) => a + b, 0);
          behind.forEach((x) => {
            if (all > 0) go(x, by / all, depth + 1);
          });
        }
      }
    };
    for (const line of from) go(line, 1, 0);
    return rooms;
  }

  /** What each value of the lines stands for, where it isn't a curve of others. */
  #origins(): ReadonlyMap<number, number | string | OfMix> {
    const out = new Map<number, number | string | OfMix>();
    for (const [path, mix] of this.mixes)
      for (const row of mix.rows)
        if (row.is.of.size === 1) out.set([...row.is.of.keys()][0], { path, mix, row });
    for (const [path, { density }] of this.mixes) out.set([...density.of.keys()][0], path);
    for (const i of this.held.ranges.low.keys()) {
      const { line } = this.#lineOf(i);
      if (line.of.size === 1) out.set([...line.of.keys()][0], i);
    }
    return out;
  }
}

/** A line of which a part asks what is left, and what becomes of the answer. */
interface Asking {
  readonly line: Line;
  readonly range: Range;
  readonly take: (own: Range) => void;
}

/** A transistor past an end of its table, with what its voltages can be. */
interface PastTable {
  readonly volts: OfVolts<Line>;
  readonly over: OfVolts<Range> | undefined;
  readonly past: readonly PastEnd[];
}

/** What the voltages of a transistor can be past some ends of its table. */
function voltsAt(
  { at }: Device,
  past: readonly PastEnd[],
  over: readonly (readonly [number, number])[],
): Float64Array {
  const volts = over.map(([low, high], i): Range => {
    const end = past.find(({ of }) => of === i);
    // A voltage that is past another end by rounding is at it.
    const { ends } = at.axes[i];
    const [from, to] = [low, high].map((x) => {
      const near = [ends.low, ends.high].find((y) => Math.abs(x - y) < EDGE);
      return near ?? x;
    });
    return end
      ? within([from, to], end.side > 0 ? [end.at, Infinity] : [-Infinity, end.at])
      : [from, to];
  });
  // The gate of a diode is at its drain.
  if (at !== at.whole) volts[2] = within(volts[2], volts[0]);
  return Float64Array.from(volts.flat());
}

/** The logarithms of a range, of which only what is above zero counts. */
const lnOf = ([low, high]: Range): Range => [
  Math.log(Math.max(low, 0)),
  Math.log(Math.max(high, 0)),
];

/** How many times the current at an end of its table a transistor can have past this end. Infinite where the table says
 *  nothing of it. */
function mostPast({ of, side }: PastEnd, points: Points, { table, at }: Device): number {
  const isLess = of === 1 ? side > 0 : side < 0;
  if (!isLess || (of === 0 && !points.isFromZero)) return Infinity;
  if (of !== 2) return 1;
  return points.leastVgs > at.axes[2].ends.low + EDGE ? Infinity : mostPastWeakEnd(table);
}

/** How much room each value leaves, by its number or by the path of the transistor whose ln(I/W) it is. */
type Rooms = ReadonlyMap<number | string, number>;
interface OfMix {
  readonly path: string;
  readonly mix: Mix;
  readonly row: MixRow;
}
