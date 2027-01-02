// A transistor as a mix of the points of its table. Each point has a weight, and the weights add up to 1. The current
// density, the voltages and the quantities of the mix are the sums of weight times number. Each real state of the
// transistor inside the ranges is one of these mixes, because it lies between the points of its cell. So what no mix can
// do, no transistor can. Pure; zero DOM.

import { Block, piecesOf, type Pieces } from '../block';
import type { Range } from '../span';
import type { Points } from '../pointerrors';
import type { Region } from '../types';
import type { OfVolts } from './voltages';
import { Empty, isNumber, plusLine, within, type Line, type Lines } from './lines';

/** What a mix is made for. */
export interface Asked {
  /** V_DS, V_SB and V_GS. */
  readonly volts: OfVolts<Line>;
  /** What each of them can be, where more is known than the range of its line. */
  readonly over?: OfVolts<Range> | undefined;
  /** The range of ln(I/W). */
  readonly density: Range;
  /** The region that the sheet states. */
  readonly region?: Region | undefined;
  /** The ratio of two columns that the app draws a curve of, where the transistor is found on it (TablePoints). */
  readonly curve?: string | undefined;
  /** The sums of columns that will be asked for. */
  readonly reads?: readonly ReadonlyMap<string, number>[] | undefined;
}

/** A quantity at each point, and by how much a real transistor can be off from a mix of it. */
interface Numbers {
  readonly values: Float64Array;
  readonly margins?: Float64Array;
}

/** One sum of weight times number of a mix, which is a line. */
export interface MixRow extends Numbers {
  readonly is: Line;
  /** The largest margin of a point that counts. */
  readonly most: number;
  /** Whether the line is a quantity that only the table gives. */
  readonly isRead: boolean;
}

const ALONE = (name: string): ReadonlyMap<string, number> => new Map([[name, 1]]);

/** An end of the table that a voltage of a transistor is past. */
export interface PastEnd {
  /** Whether it is V_DS, V_SB or V_GS, as an index of its voltages. */
  readonly of: 0 | 1 | 2;
  readonly at: number;
  /** 1 where the voltage is above the end, and -1 where it is below. */
  readonly side: 1 | -1;
}

/** Thrown where a transistor has no point of its table in its ranges. It can still be past some ends of it. */
export class Outside extends Empty {
  constructor(readonly ends: readonly PastEnd[]) {
    super();
  }
}

/** What counts as one step away in a table: in ln(I/W), V_DS and V_SB. */
const NEAR = [1, 0.3, 0.3];

/** Along an axis, this much past its end counts as none of it. */
const NONE = 1e-8;

/** A transistor over ranges of its density and its voltages. */
export class Mix {
  /** The logarithm of its current for each metre of width. */
  readonly density: Line;
  /** What the weights add up to, besides 1. */
  readonly rows: MixRow[] = [];
  /** How many points there are along each axis: the density, V_DS and V_SB. Those of V_SB go fastest. */
  readonly shape: readonly [number, number, number];
  readonly size: number;
  /** The ends of the table that its voltages can go past. The mix says nothing of the transistor past them. */
  readonly ends: readonly PastEnd[];
  /** Whether a point belongs to a cell in which the transistor can be. */
  readonly isIn: Uint8Array;
  /** What V_GS can be. */
  readonly gates: Range;
  /** How far its gate is above its drain, where this is a fixed voltage. It is 0 V for a diode. */
  readonly apart: number | undefined;
  /** The density, V_DS and V_SB of each point. */
  readonly #along: readonly Float64Array[];
  readonly #pieces: readonly Pieces[];
  readonly #known = new Map<string, Line | undefined>();

  constructor(
    readonly lines: Lines,
    readonly points: Points,
    readonly asked: Asked,
  ) {
    const { volts, density, region } = asked;
    const [vds, vsb, vgs] = volts;
    const axes = [points.densities, points.vds, points.vsb];
    const over = asked.over ?? volts.map((line) => lines.rangeOf(line));
    const gates = over[2];
    // A table with one V_SB holds for each V_SB.
    const held = [points.vds, points.vsb].map((axis) => axis.length === 1);
    const stored: readonly Range[] = [
      [points.leastVds, points.vds[points.vds.length - 1]],
      [points.vsb[0], points.vsb[points.vsb.length - 1]],
      [points.leastVgs, points.mostVgs],
    ];
    const volted = held.map((is, i): Range => (is ? [axes[i + 1][0], axes[i + 1][0]] : over[i]));
    const isApart = ([first, last]: Range, [low, high]: Range): boolean =>
      high < first - NONE || low > last + NONE;
    const ends = stored.flatMap(([first, last], i): PastEnd[] => {
      const of = i as PastEnd['of'];
      const [low, high] = held[i] ? [first, first] : over[i];
      return [
        ...(low < first - NONE ? [{ of, at: first, side: -1 } as const] : []),
        ...(high > last + NONE ? [{ of, at: last, side: 1 } as const] : []),
      ];
    });
    const levels: Range = [points.densities[0], points.densities[points.densities.length - 1]];
    if (isApart(levels, density) || volted.some((range, i) => isApart(stored[i], range)))
      throw new Outside(ends);
    const ranges = [density, ...volted.map((range, i) => within(range, stored[i]))];
    this.#pieces = axes.map((values, i) => pieceOf(values, ranges[i]));
    const [a, b, c] = this.#pieces.map(({ count }) => count + 1);
    this.shape = [a, b, c];
    this.size = a * b * c;
    const along = axes.map((axis, i) => this.#alongAxis(axis, i));
    this.#along = along;
    const { from, count } = this.#pieces[2];
    const all = [ALONE('vgs'), ...(region ? [ALONE('vdsat')] : []), ...(asked.reads ?? [])];
    points.over(
      all.map((of) => ({ of, curve: asked.curve })),
      from,
      from + count,
    );
    const gate = this.#numbers(ALONE('vgs'))!;
    const isSated = region === 'saturation' || region === 'triode';
    const vdsat = isSated ? this.#numbers(ALONE('vdsat')) : undefined;
    const limits: [Numbers, Numbers | undefined, Range][] = [[gate, undefined, gates]];
    // The gate of a diode is at its drain, and that of a follower is at a known distance from it.
    const apart = plusLine(vgs, vds, -1);
    this.apart = isNumber(apart) ? apart.k : undefined;
    if (isNumber(apart)) limits.push([gate, { values: along[1] }, [apart.k, apart.k]]);
    if (vdsat)
      limits.push([
        vdsat,
        { values: along[1] },
        region === 'triode' ? [0, Infinity] : [-Infinity, 0],
      ]);
    this.isIn = this.#cellsIn(limits);
    if (!this.isIn.includes(1)) throw new Outside(ends);
    // Below its first V_DS, which is nearly 0 V, a transistor is in its ranges only where it is so at this V_DS.
    this.ends = ends.filter(({ of, side }) => of || side > 0 || this.#isAtFirstDrain());
    this.gates = within(this.#rangeIn(gate), gates);
    this.density = this.#value({ values: along[0] }, false);
    if (!held[0] && !isNumber(vds)) this.#add(vds, { values: along[1] });
    if (!held[1] && !isNumber(vsb)) this.#add(vsb, { values: along[2] });
    this.#add(vgs, gate);
  }

  /** Whether a point that counts has the lowest V_DS of the ranges. */
  #isAtFirstDrain(): boolean {
    const [, along] = this.#along;
    for (let i = 0; i < this.size; i++) if (this.isIn[i] && along[i] === along[0]) return true;
    return false;
  }

  /** The logarithm of a sum of its conductances or capacitances, divided by its current. Or a quantity that its width
   *  doesn't change, by itself. Undefined where its table gives none. */
  of(names: ReadonlyMap<string, number>): Line | undefined {
    const key = [...names].map(([name, times]) => `${times}*${name}`).join();
    if (!this.#known.has(key)) {
      const numbers = this.#numbers(names);
      this.#known.set(key, numbers && this.#value(numbers));
    }
    return this.#known.get(key);
  }

  #value(numbers: Numbers, isRead = true): Line {
    const line = this.lines.value(this.#rangeIn(numbers));
    this.#add(line, numbers, isRead);
    return line;
  }

  /** The least and the greatest of a quantity at the points that count. */
  #rangeIn({ values, margins }: Numbers): Range {
    let [low, high] = [Infinity, -Infinity];
    for (let i = 0; i < this.size; i++) {
      if (!this.isIn[i]) continue;
      const margin = margins ? margins[i] : 0;
      if (values[i] - margin < low) low = values[i] - margin;
      if (values[i] + margin > high) high = values[i] + margin;
    }
    return [low, high];
  }

  #add(is: Line, numbers: Numbers, isRead = false): void {
    let most = 0;
    const { margins } = numbers;
    if (margins)
      for (let i = 0; i < this.size; i++) if (this.isIn[i] && margins[i] > most) most = margins[i];
    this.rows.push({ is, ...numbers, most, isRead });
  }

  /** The numbers of one axis at each point. */
  #alongAxis(stored: Float64Array, axis: number): Float64Array {
    return this.#clipped((place) => stored[place[axis]]);
  }

  /** A quantity at each point. Between two points of the table, it runs straight. */
  #numbers(of: ReadonlyMap<string, number>): Numbers | undefined {
    const { from, count } = this.#pieces[2];
    const [found] = this.points.over([{ of, curve: this.asked.curve }], from, from + count);
    if (!found) return undefined;
    const along = this.points.vds.length;
    const { values, marginAt } = found;
    return {
      values: this.#clipped(([j, d, b]) => values[b - from][j * along + d]),
      margins: this.#clipped(([j, d, b]) => marginAt(b - from, j * along + d)),
    };
  }

  /** Something at the points of the table around the ranges, cut at the ends of the ranges. */
  #clipped(read: (place: readonly [number, number, number]) => number): Float64Array {
    const [a, b, c] = this.shape;
    const block = new Block().shape(a, b, c);
    const [J, D, B] = this.#pieces;
    const place: [number, number, number] = [0, 0, 0];
    let i = 0;
    for (place[0] = J.from; place[0] < J.from + a; place[0]++)
      for (place[1] = D.from; place[1] < D.from + b; place[1]++)
        for (place[2] = B.from; place[2] < B.from + c; place[2]++) block.data[i++] = read(place);
    this.#pieces.forEach((pieces, axis) => block.clip(axis, pieces));
    return block.data;
  }

  /** The density, V_DS and V_SB of a mix. */
  placeOf(weights: ReadonlyMap<number, number>): [number, number, number] {
    const [J, D, B] = this.#along.map((along) =>
      [...weights].reduce((sum, [i, weight]) => sum + weight * along[i], 0),
    );
    return [J, D, B];
  }

  /** How far each point is from a place, squared. */
  distancesFrom(place: readonly [number, number, number]): Float64Array {
    const out = new Float64Array(this.size);
    this.#along.forEach((along, axis) => {
      for (let i = 0; i < out.length; i++) out[i] += ((along[i] - place[axis]) / NEAR[axis]) ** 2;
    });
    return out;
  }

  /** The range of an axis, from 0 to 2: the density, V_DS and V_SB. */
  rangeOf(axis: number): Range {
    return [this.#along[axis][0], this.#along[axis][this.size - 1]];
  }

  /** The numbers of a row at a place. Between its points, they run straight. */
  at({ values }: Numbers, place: readonly [number, number, number]): number {
    const [a, b, c] = this.shape;
    const steps = [b * c, c, 1];
    const ends = place.map((x, axis): readonly (readonly [at: number, weight: number])[] => {
      const count = this.shape[axis];
      const along = this.#along[axis];
      if (count === 1) return [[0, 1]];
      let k = 0;
      while (k + 2 < count && along[(k + 1) * steps[axis]] <= x) k++;
      const [low, high] = [along[k * steps[axis]], along[(k + 1) * steps[axis]]];
      const part = high > low ? Math.min(Math.max((x - low) / (high - low), 0), 1) : 0;
      return [
        [k * steps[axis], 1 - part],
        [(k + 1) * steps[axis], part],
      ];
    });
    let sum = 0;
    if (a)
      for (const [i, p] of ends[0])
        for (const [j, q] of ends[1])
          for (const [k, r] of ends[2]) sum += p * q * r * values[i + j + k];
    return sum;
  }

  /** The points of the cells that can hold each difference of two quantities inside its range. A cell has the points at
   *  its corners. */
  #cellsIn(
    limits: readonly (readonly [of: Numbers, less: Numbers | undefined, range: Range])[],
  ): Uint8Array {
    const isIn = new Uint8Array(this.size);
    const [a, b, c] = this.shape;
    const steps = [b * c, c, 1];
    const corners = [0];
    [a, b, c].forEach((n, axis) => {
      if (n > 1) corners.push(...corners.map((at) => at + steps[axis]));
    });
    const last = (n: number): number => Math.max(n - 1, 1);
    for (let j = 0; j < last(a); j++)
      for (let d = 0; d < last(b); d++)
        for (let s = 0; s < last(c); s++) {
          const first = (j * b + d) * c + s;
          const holds = limits.every(([of, less, [least, most]]) => {
            let [low, high] = [Infinity, -Infinity];
            let margin = 0;
            for (const corner of corners) {
              const i = first + corner;
              const x = of.values[i] - (less ? less.values[i] : 0);
              if (x < low) low = x;
              if (x > high) high = x;
              if (of.margins && of.margins[i] > margin) margin = of.margins[i];
            }
            return high + margin >= least && low - margin <= most;
          });
          if (holds) for (const corner of corners) isIn[first + corner] = 1;
        }
    return isIn;
  }
}

/** The places of an axis around a range. One place is enough where the range is at a stored one. */
function pieceOf(values: Float64Array, [low, high]: Range): Pieces {
  const all = piecesOf({ values }, low, high);
  const isOne = all.count === 1 && all.end - all.start <= NONE;
  const isStored = all.start <= NONE || all.end >= 1 - NONE;
  return isOne && isStored
    ? { from: all.from + Math.round(all.start), count: 0, start: 0, end: 0 }
    : all;
}
