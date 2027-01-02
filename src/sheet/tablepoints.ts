// The table of a transistor at one length as points at fixed steps of its current density, with what the app can read
// between them. The calculation of a limit puts a transistor together from these points.
//
// At a level of the logarithm of the current density, each quantity of a transistor changes little with V_DS in
// saturation, and the current and the width only add to it. So few points give the whole table. A quantity that grows
// with the width stands as the logarithm of its ratio to the current. One that the width doesn't change, such as a
// voltage, stands as it is.
//
// The app reads a curve between these points, and not a straight line. So each point also has the largest distance
// between the two in the cells around it, for each quantity. Each read of the table then lies between the points of
// its cell, with this distance. This holds up to the ends of the table too, because each curve goes on straight to the
// next levels past its ends.
//
// The app reads some quantities in two ways. For example, gm is a column of the table, and also the product of the curve
// of gm/ID and the current. The two differ a little between two points of the finer table, so the distance holds both.
//
// Each voltage is a size, so a p-channel transistor has the same signs as an n-channel one. Pure; zero DOM.

import { widthPower } from '../derive';
import { Held } from '../grid';
import type { LengthTable } from './tablelines';

/** The step between two levels of ln(I/W), with I/W in A/m. */
const STEP = 0.17;

/** Below this level, a transistor is far in weak inversion, where everything runs nearly straight. The steps are WIDE
 *  times as wide there. */
const WEAK = Math.log(1e-4);
const WIDE = 4;

/** Along V_SB, the finer table has many points close together. This many of them make one step. */
const BODY_STEP = 4;

/** Where the current rises by more than this factor between two points of the finer table along V_GS, the distance is
 *  measured in their middle too. The app reads the current itself as straight there, and not its logarithm. */
const MOST_RISE = Math.exp(STEP / 2);

/** At the lowest V_DS, one step of it changes the current by more than this factor. The distance is measured in the middle
 *  of each step of V_DS, and at two more places in these. */
const WIDE_DRAIN_STEP = 1.1;

/** What is added to the largest measured distance, because it is measured at some reads only: a part of it, and a rest
 *  for each quantity. The rest is in volts for a voltage, and else a change of the logarithm. */
const MORE = 1.1;
const REST_OF_INVARIANT = 3e-4;
const REST_OF: Readonly<Record<string, number>> = { gds: 5e-3, sth: 3e-2, sfl: 3e-2 };
const REST = 5e-4;

/** A quantity at one V_SB: its values over V_DS at the lowest level, then those at the next one, and so on. */
type Plane = Float32Array;

/** What the points have of one quantity while V_SB moves from one of its places to another. */
export interface PointValues {
  /** The values at each place of V_SB. */
  readonly values: readonly Plane[];
  /** By how much a read in the cells around a point can be off from the straight line between the points. `at` is the
   *  place of the point in its plane. */
  readonly marginAt: (body: number, at: number) => number;
}

/** What is asked of the table: some of its columns, each with a factor, as one sum. `vgs` stands for V_GS itself. */
export interface Asked {
  readonly of: ReadonlyMap<string, number>;
  /** A ratio of two columns such as `gm/gds`, where the app finds the transistor on the curve of it. */
  readonly curve?: string;
}

/** A sum of columns as it is read and kept. */
interface Quantity {
  readonly key: string;
  readonly of: readonly (readonly [string, number])[];
  /** The ratios of two columns that the app also draws a curve of. Each gives its first column in a second way. */
  readonly curves: readonly (readonly [over: string, under: string])[];
  readonly isInvariant: boolean;
  readonly power: number;
  readonly rest: number;
}

/** Columns of the table along V_GS, by their names. */
type Rows = ReadonlyMap<string, Float64Array>;

/** Some quantities at the points of one curve along V_GS. */
interface Curve {
  readonly size: number;
  /** ln(I/W) at each point. It rises from point to point. */
  readonly density: Float64Array;
  /** One after another for each quantity. */
  readonly of: readonly AlongGate[];
}

/** A quantity at the points of a curve. */
interface AlongGate {
  readonly values: Float64Array;
  /** What the distance has at each point besides the distance from the straight line. */
  readonly more?: Float64Array;
}

/** What is kept of a quantity at one place of V_SB. The distances are the largest ones in the cells around each
 *  point. */
interface AtBody {
  readonly values: Plane;
  readonly distances: Plane;
}

/** A point of V_DS and V_SB at which a straight line ends, and its part in the line. */
interface End {
  readonly drain: number;
  readonly weight: number;
  readonly of: readonly (AtBody | undefined)[];
}

/** The logarithm of the current density at a level. */
const densityAt = (level: number): number => WEAK + STEP * level * (level < 0 ? WIDE : 1);
/** The level at the logarithm of a current density. Between two levels, it has a part of the way. */
const levelAt = (density: number): number =>
  (density - WEAK) / (density < WEAK ? WIDE * STEP : STEP);

/** The points of one table at one length. */
export class TablePoints {
  readonly #table: LengthTable;
  /** The width of the table. */
  readonly #W: number;
  /** ln(I/W) at each level, from the lowest up. */
  readonly densities: Float64Array;
  /** The V_DS and the V_SB of the points. A transistor has no current at a V_DS of 0 V, so the first V_DS is above
   *  it. */
  readonly vds: Float64Array;
  readonly vsb: Float64Array;
  /** The V_DS from which on the points have all reads of the table. */
  readonly leastVds: number;
  /** Whether the table has a V_DS of 0 V. Below the first V_DS of the points, the current then falls to zero. */
  readonly isFromZero: boolean;
  /** The place of each V_DS and V_SB in the finer table. */
  readonly #drains: readonly number[];
  readonly #bodies: readonly number[];
  readonly #lowest: number;
  /** The V_GS from which on the points have all reads of the table. It is above the lowest one where a current falls
   *  first, for example the one that the drain draws from the body. */
  readonly leastVgs: number;
  readonly mostVgs: number;
  /** By quantity and place of V_SB. Undefined where the table doesn't give a quantity. */
  readonly #kept = new Map<string, AtBody | undefined>();
  /** The distances in the middle between a place of V_SB and the next one, by quantity and the first of them. */
  readonly #between = new Map<string, Plane | undefined>();
  readonly #held = new Held(() => {
    this.#kept.clear();
    this.#between.clear();
  });

  constructor(table: LengthTable, W: number) {
    this.#table = table.whole;
    this.#W = W;
    const [D, B] = this.#table.axes;
    this.#drains = [...D.values.keys()].filter((i) => D.values.length === 1 || D.values[i] > 0);
    this.isFromZero = D.values[0] === 0;
    const isStored = new Set(B.stored);
    let last = 0;
    this.#bodies = [...B.values.keys()].filter((j) => {
      const isPlace = isStored.has(j) || j - last === BODY_STEP;
      if (isPlace) last = j;
      return isPlace;
    });
    this.vds = Float64Array.from(this.#drains, (i) => D.values[i]);
    this.leastVds = this.vds[0];
    this.vsb = Float64Array.from(this.#bodies, (j) => B.values[j]);
    // Between two stored points of V_DS or V_SB, a curve stays between the two.
    const ends = [this.#drains[0], ...D.stored.filter((i) => i > this.#drains[0])]
      .flatMap((i) => Array.from(B.stored, (j) => this.#curve([VGS], this.#rows([VGS], i, j))))
      .filter((c) => c.size > 0);
    const gates = this.#table.axes[2].values;
    this.mostVgs = gates[gates.length - 1];
    this.leastVgs = Math.max(...ends.map((c) => c.of[0].values[0]));
    this.#lowest = Math.floor(levelAt(Math.min(...ends.map((c) => c.density[0]))));
    const highest = Math.ceil(levelAt(Math.max(...ends.map((c) => c.density[c.size - 1]))));
    this.densities = Float64Array.from({ length: highest - this.#lowest + 1 }, (_, k) =>
      densityAt(this.#lowest + k),
    );
  }

  /** Some quantities while V_SB moves from the place `from` to the place `to`. One is undefined where the table doesn't
   *  have it, or where it isn't above zero everywhere, because it has no logarithm then. */
  over(asked: readonly Asked[], from: number, to: number): (PointValues | undefined)[] {
    this.#held.use();
    const all = asked.map(quantityOf);
    const places = Array.from({ length: to - from + 1 }, (_, k) => from + k);
    const at = places.map((k) => this.#at(all, k));
    const between = at.slice(1).map((next, k) => this.#betweenTwo(all, from + k, at[k], next));
    return all.map(({ rest }, q) => {
      const kept = at.map((of) => of[q]);
      if (!kept.every((of) => of !== undefined)) return undefined;
      const distances = kept.map((of, k) =>
        [of.distances, between[k - 1]?.[q], between[k]?.[q]].filter((d) => d !== undefined),
      );
      return {
        values: kept.map((of) => of.values),
        marginAt: (body, place) => {
          let most = 0;
          for (const plane of distances[body]) if (plane[place] > most) most = plane[place];
          return MORE * most + rest;
        },
      };
    });
  }

  /** The current and the columns of some quantities along V_GS, at a place of V_DS and V_SB in the finer table. */
  #rows(all: readonly Quantity[], i: number, j: number): Rows {
    const names = all.flatMap(({ of, curves }) => [
      ...of.map(([name]) => name),
      ...curves.map(([, under]) => under),
    ]);
    const read = (name: string): Float64Array =>
      name === 'vgs' ? this.#table.axes[2].values : this.#table.alongGate(name, i, j);
    return new Map([...new Set(['id', ...names])].map((name) => [name, read(name)]));
  }

  /** The points of a curve, from the V_GS on from which the current only rises. */
  #curve(all: readonly Quantity[], rows: Rows): Curve {
    const id = rows.get('id')!;
    const last = id.length - 1;
    let start = last;
    while (start > 0 && id[start - 1] > 0 && id[start - 1] < id[start]) start--;
    if (!(id[start] > 0)) return { size: 0, density: id, of: [] };
    // Each point, and the middles between two of them that are far apart.
    const firsts = new Int32Array(2 * (last - start + 1));
    const seconds = new Int32Array(firsts.length);
    let size = 0;
    for (let k = start; k <= last; k++) {
      firsts[size] = seconds[size++] = k;
      if (k === last || id[k + 1] < id[k] * MOST_RISE) continue;
      firsts[size] = k;
      seconds[size++] = k + 1;
    }
    const read = (row: Float64Array): Float64Array => {
      const out = new Float64Array(size);
      for (let p = 0; p < size; p++) out[p] = (row[firsts[p]] + row[seconds[p]]) / 2;
      return out;
    };
    const at = new Map([...rows].map(([name, row]) => [name, read(row)]));
    const density = at.get('id')!;
    for (let p = 0; p < size; p++) density[p] = Math.log(density[p] / this.#W);
    const of = all.map((quantity): AlongGate => {
      const { isInvariant, power, of: columns, curves } = quantity;
      const sum = new Float64Array(size);
      for (const [name, times] of columns) {
        const column = at.get(name)!;
        for (let p = 0; p < size; p++) sum[p] += times * column[p];
      }
      const more =
        curves.length || columns.some(([, times]) => times < 0)
          ? besides(quantity, rows, firsts.subarray(0, size), sum)
          : undefined;
      if (isInvariant) return { values: sum, more };
      const by = this.#W ** power;
      for (let p = 0; p < size; p++) sum[p] = Math.log(sum[p] / by) - power * density[p];
      return { values: sum, more };
    });
    return { size, density, of };
  }

  /** Some quantities at one place of V_SB. */
  #at(all: readonly Quantity[], body: number): (AtBody | undefined)[] {
    const missing = all.filter(({ key }) => !this.#kept.has(`${key} ${body}`));
    const found = new Map(all.map(({ key }) => [key, this.#kept.get(`${key} ${body}`)]));
    if (missing.length)
      this.#calculate(missing, this.#bodies[body]).forEach((of, q) => {
        const { key } = missing[q];
        found.set(key, of);
        this.#kept.set(`${key} ${body}`, of);
        this.#held.grow(of ? 2 * of.values.byteLength : 0);
      });
    return all.map(({ key }) => found.get(key));
  }

  #calculate(asked: readonly Quantity[], j: number): (AtBody | undefined)[] {
    const all = asked.filter(({ of }) => of.every(([name]) => this.#table.hasColumn(name)));
    const size = this.densities.length * this.vds.length;
    const rows = this.#drains.map((i) => this.#rows(all, i, j));
    const curves = rows.map((of) => this.#curve(all, of));
    const of = all.map((_, q): AtBody | undefined => {
      const values = new Float32Array(size);
      curves.forEach((curve, drain) => this.#store(curve, q, drain, values));
      return values.every(Number.isFinite)
        ? { values, distances: new Float32Array(size) }
        : undefined;
    });
    const distances = of.map((at) => at?.distances);
    curves.forEach((curve, drain) => {
      this.#measure(curve, [{ drain, weight: 1, of }], distances);
      if (drain + 1 === curves.length) return;
      const isWide = this.vds[drain + 1] > WIDE_DRAIN_STEP * this.vds[drain];
      for (const part of isWide ? [0.25, 0.5, 0.75] : [0.5]) {
        const ends = [
          { drain, weight: 1 - part, of },
          { drain: drain + 1, weight: part, of },
        ];
        const between = this.#curve(all, mixed(rows[drain], rows[drain + 1], part));
        this.#measure(between, ends, distances);
      }
    });
    return asked.map((one) => of[all.indexOf(one)]);
  }

  /** The distances of some quantities in the middle between a place of V_SB and the next one. */
  #betweenTwo(
    all: readonly Quantity[],
    body: number,
    low: readonly (AtBody | undefined)[],
    high: readonly (AtBody | undefined)[],
  ): (Plane | undefined)[] {
    const isMissing = ({ key }: Quantity): boolean => !this.#between.has(`${key} ${body}`);
    const found = all.map(({ key }) => this.#between.get(`${key} ${body}`));
    const missing = [...all.keys()].filter((q) => isMissing(all[q]) && low[q] && high[q]);
    if (!missing.length) return found;
    const asked = missing.map((q) => all[q]);
    const planes = missing.map((q) => (found[q] = new Float32Array(low[q]!.values.length)));
    const { values } = this.#table.axes[1];
    const [a, b] = [this.#bodies[body], this.#bodies[body + 1]];
    const middle = (a + b) >> 1;
    const part = middle === a ? 0.5 : (values[middle] - values[a]) / (values[b] - values[a]);
    const rows = this.#drains.map((i) =>
      middle === a
        ? mixed(this.#rows(asked, i, a), this.#rows(asked, i, b), part)
        : this.#rows(asked, i, middle),
    );
    const planesBelow = missing.map((q) => low[q]);
    const planesAbove = missing.map((q) => high[q]);
    const endsAt = (drain: number, weight: number): End[] => [
      { drain, weight: weight * (1 - part), of: planesBelow },
      { drain, weight: weight * part, of: planesAbove },
    ];
    rows.forEach((row, drain) => {
      this.#measure(this.#curve(asked, row), endsAt(drain, 1), planes);
      if (drain + 1 === rows.length) return;
      // The bends along V_DS and along V_SB add in the middle of a cell.
      const between = this.#curve(asked, mixed(row, rows[drain + 1], 0.5));
      this.#measure(between, [...endsAt(drain, 0.5), ...endsAt(drain + 1, 0.5)], planes);
    });
    asked.forEach(({ key }, k) => {
      this.#between.set(`${key} ${body}`, planes[k]);
      this.#held.grow(planes[k].byteLength);
    });
    return found;
  }

  /** Puts a quantity of a curve at each level. Past its ends, the curve goes on straight, as it runs over the last
   *  step. */
  #store({ size, density, of }: Curve, q: number, drain: number, to: Plane): void {
    const from = of[q].values;
    const last = size - 1;
    let [second, before] = [0, last];
    while (second < last && density[second] - density[0] < STEP) second++;
    while (before > 0 && density[last] - density[before] < STEP) before--;
    let k = 0;
    this.densities.forEach((at, level) => {
      while (k + 2 < size && density[k + 1] < at) k++;
      const [a, b] =
        at < density[0] ? [0, second] : at > density[last] ? [before, last] : [k, k + 1];
      const slope = (from[b] - from[a]) / (density[b] - density[a]);
      to[level * this.vds.length + drain] = from[a] + slope * (at - density[a]);
    });
  }

  /** Measures how far the points of a curve are from the straight lines between two levels and between some ends. The
   *  points around each of them then have at least this distance. */
  #measure(
    { size, density, of }: Curve,
    ends: readonly End[],
    distances: readonly (Plane | undefined)[],
  ): void {
    const count = this.vds.length;
    const top = this.densities.length - 2;
    const levels = new Int32Array(size);
    const parts = new Float64Array(size);
    for (let p = 0; p < size; p++) {
      const place = levelAt(density[p]) - this.#lowest;
      levels[p] = Math.min(Math.max(Math.floor(place), 0), top);
      parts[p] = place - levels[p];
    }
    const between = new Float64Array(top + 2);
    for (const [q, to] of distances.entries()) {
      if (!to) continue;
      // The value between the ends at each level.
      between.fill(0);
      for (const { drain, weight, of: at } of ends) {
        const { values } = at[q]!;
        for (let k = 0; k < between.length; k++) between[k] += weight * values[k * count + drain];
      }
      const most = mostInCells(of[q], levels, parts, between);
      for (const { drain } of ends)
        for (let k = 0; k <= top; k++) {
          const at = k * count + drain;
          if (most[k] > to[at]) to[at] = most[k];
          if (most[k] > to[at + count]) to[at + count] = most[k];
        }
    }
  }
}

/** The largest distance of a curve from the straight lines between the levels, in the cell above each level. Each point
 *  of the curve is a part of the way from its level to the next one. */
function mostInCells(
  { values, more }: AlongGate,
  levels: Int32Array,
  parts: Float64Array,
  between: Float64Array,
): Float64Array {
  const most = new Float64Array(between.length);
  for (let p = 0; p < values.length; p++) {
    const k = levels[p];
    const straight = between[k] * (1 - parts[p]) + between[k + 1] * parts[p];
    const distance = Math.abs(values[p] - straight) + (more ? more[p] : 0);
    if (distance > most[k]) most[k] = distance;
  }
  return most;
}

/** What is asked, as it is read and kept. */
function quantityOf({ of, curve }: Asked): Quantity {
  const columns = [...of].filter(([, times]) => times).sort(([a], [b]) => (a < b ? -1 : 1));
  const curves = [...new Set(['gm/id', ...(curve ? [curve] : [])])]
    .map((name) => name.split('/') as [string, string])
    .filter(([over]) => columns.some(([name]) => name === over));
  const key = [
    ...columns.map(([name, times]) => `${times}*${name}`),
    ...curves.map((names) => names.join('/')),
  ].join();
  const names = columns.map(([name]) => name);
  const power = widthPower(names[0]) ?? 0;
  const isInvariant = power === 0;
  const rests = names.map((name) => REST_OF[name] ?? REST);
  return {
    ...{ key, of: columns, curves, isInvariant },
    power,
    rest: isInvariant ? REST_OF_INVARIANT : Math.max(...rests),
  };
}

/** What the distance of a quantity has besides, between each point `at` of the finer table along V_GS and the next one.
 *  The `sums` are the quantity there. */
function besides(
  { of, curves, rest }: Quantity,
  rows: Rows,
  at: Int32Array,
  sums: Float64Array,
): Float64Array {
  const last = rows.get('id')!.length - 1;
  const out = new Float64Array(at.length);
  // In a difference of two columns that are nearly equal, a small part of each is a large part of it.
  for (const [name, times] of of) {
    const row = rows.get(name)!;
    for (let p = 0; p < at.length; p++) out[p] += Math.abs(times * row[at[p]]);
  }
  for (let p = 0; p < at.length; p++) out[p] = rest * Math.max(out[p] / Math.abs(sums[p]) - 1, 0);
  // A column runs straight between two points, and so does the curve of a ratio. The ratio times its lower column is off
  // from the upper one by up to a quarter of the product of their steps.
  for (const [over, under] of curves) {
    const [above, below] = [rows.get(over)!, rows.get(under)!];
    const times = of.find(([name]) => name === over)![1];
    for (let p = 0; p < at.length; p++) {
      const k = at[p];
      const next = Math.min(k + 1, last);
      const step = above[next] / below[next] - above[k] / below[k];
      const off = (step * (below[next] - below[k])) / 4;
      out[p] += Math.abs(times * off) / Math.abs(sums[p]);
    }
  }
  return out;
}

const VGS = quantityOf({ of: new Map([['vgs', 1]]) });

/** The read part of the way from one curve to another. The app reads a column straight between two points of the finer
 *  table. */
const mixed = (from: Rows, to: Rows, part: number): Rows =>
  new Map(
    [...from].map(([name, row]) => {
      const other = to.get(name)!;
      const out = new Float64Array(row.length);
      for (let k = 0; k < out.length; k++) out[k] = row[k] * (1 - part) + other[k] * part;
      return [name, out];
    }),
  );

const KEPT = new WeakMap<LengthTable, TablePoints>();

/** The points of a table at one length. They stay for the next transistor of the same length. */
export function tablePoints(table: LengthTable, W: number): TablePoints {
  let of = KEPT.get(table.whole);
  if (!of) KEPT.set(table.whole, (of = new TablePoints(table, W)));
  return of;
}
