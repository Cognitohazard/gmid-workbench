// What some values of a sheet that depend on one another have to meet, written for the search that finds them all
// together (cut.ts). The laws of the circuit, the tables and the statements of the sheet are the relations of the
// count (relations.ts). None of them is read in the direction that the sheet calculates it.
//
// Most of these relations only say how two or three values hang together. They are used up first, and each of them
// takes one value out of the search:
//  - A voltage follows from other voltages, by a source or by a statement.
//  - A product or a quotient makes a straight line of the logarithms. Two matched transistors have one W in this way.
//  - A table gives a quantity at three voltages.
//
// What is left to find is mostly a few node voltages, and the W and the current of a few transistors. The other
// relations are the conditions on them. Each one is a sum that is zero at a solution. Pure; zero DOM.

import { widthInvariant, widthPower } from '../derive';
import { nodeOfName, parse, type ExprNode } from '../expr';
import { FINGERS, PER_WIDTH_KEYS } from '../namespace';
import type { DeviceTable } from '../types';
import { asStated, type Circuit } from './circuit';
import type { Box, CutOptions, OpenValue, Problem, Sum, Term, Terms } from './cut';
import {
  DeviceSpans,
  deviceOf,
  exp,
  ln,
  NotWritten,
  NoValue,
  placingCurve,
  stop,
  VOLTAGES,
  type Device,
  type PlacingCurve,
  type ProofReading,
  type Reading,
} from './devicespan';
import { wireAt } from './flat';
import { decomposeGraph, type Decomposition } from './graph';
import {
  add,
  atomPoly,
  constantOf,
  constPoly,
  factorsOf,
  mul,
  normalize,
  parseExpr,
  replaced,
  scale,
  type Poly,
} from './linear';
import { waysOf } from './currentspan';
import { insteadOf, type Same } from './halves';
import { flowsEitherWay, type LinedSheet } from './lines';
import { COORDINATES, partsOf } from './meaning';
import { sloping } from './tablelines';
import { axisDirection } from './forms';
import { placedBy } from './transistor';
import { VOLTAGE_ROUNDING } from './checks';
import { nodeId } from './voltages';
import { capacitanceOver } from './capacitance';
import { relationsIn, type Relation, type Relations, type Said } from './relations';
import {
  NoSpan,
  minus,
  pointSpan,
  product,
  spanOf,
  sum,
  type Range,
  type SpanReason,
  type Tilted,
} from './span';

/** What is known of a sheet before the search. */
export interface Known {
  /** The number of an unknown that the search doesn't move. */
  readonly numberOf: (id: string) => number | undefined;
  /** Whether an unknown waits for another value that is still to be found. */
  readonly isOut: (id: string) => boolean;
  /** The range that a value to find can have, where the sheet or the circuit gives one. */
  readonly rangeOf: (id: string) => Range | undefined;
  /** The range of a node voltage that nothing else limits. `isGate` says that only gates connect to the node. */
  readonly nodeRange: (isGate: boolean) => Range;
  /** Between which numbers a current must be, by the typed values alone. */
  readonly currentIn?: (id: string) => Range;
  /** The relations that don't have to hold (relations.ts). */
  readonly without?: ReadonlySet<string>;
  /** The transistors that have to carry their current where another relation gives it. Without voltages for it, the
   *  circuit has no operating point. `all` counts each one that the asked values read the current of, with its voltages.
   *  `own` leaves out those that need the voltage of one more node that only gates connect to. Without it, none count. */
  readonly carries?: 'all' | 'own' | 'none';
  /** Every relation that says something of the asked values counts, as far as it can be written. What nothing gives can
   *  have any value in its range. So where nothing is left, the circuit has no solution, and what is left shows less. */
  readonly isPartial?: true;
  /** For a proof that there is no solution. */
  readonly proof?: ProofReading;
}

export interface Conditions {
  readonly problem: Problem;
  /** The unknowns that the search finds, in the order of its values. */
  readonly names: readonly string[];
  /** The transistors whose tables are read. */
  readonly devices: readonly ConditionDevice[];
  /** The value of an unknown at a solution, or undefined where the conditions don't give it. */
  readonly valueAt: (id: string, at: Float64Array) => number | undefined;
  /** The range of an unknown that the asked ones depend on, while each value lies in its range. */
  readonly rangeIn: (id: string, box: Pick<Box, 'low' | 'high'>) => Range;
  /** What some of the asked unknowns depend on. */
  readonly behind: (asked: Iterable<string>) => Behind;
  /** The problem with sums of unknowns that can't be below zero. One counts where the conditions read its unknowns. */
  readonly withNotBelow: (forms: readonly Poly[]) => Problem;
}

/** What some unknowns depend on. */
export interface Behind {
  /** The unknowns, with the asked ones. */
  readonly unknowns: ReadonlySet<string>;
  /** The values to find among them. */
  readonly values: readonly string[];
  /** The transistors whose tables are read for them, by their paths. */
  readonly devices: ReadonlySet<string>;
  /** Everything else that gives them is a sum of unknowns, each times a number. */
  readonly isStraight: boolean;
}

/** A transistor in the conditions. */
export interface ConditionDevice {
  readonly path: string;
  readonly table: DeviceTable;
  readonly L: number;
  /** The voltages V_DS, V_SB and V_GS at a solution, as sizes. */
  readonly voltsAt: (at: Float64Array) => readonly [vds: number, vsb: number, vgs: number];
}

/** How far a value to find moves for one unit of its logarithm. With it, a W that is known to 0.04 % is as narrow
 *  as a voltage that is known to 20 µV. */
const PER_LOG = 0.05;

/** The range of a W [m] that the sheet doesn't limit. */
export const WIDTHS: Range = [1e-9, 1];
/** The range of a drain current [A] that the sheet doesn't limit. It holds the current of each W in WIDTHS, because a
 *  proof removes only what lies in it. A table holds currents down to about 1e-26 A, and a transistor that is off carries
 *  less at a small V_DS. */
const CURRENTS: Range = [1e-40, 1e6];

/** A node voltage is narrow at 20 µV, and a W or a current at the same part of its logarithm. A search stops at a number
 *  of readings and never after a time, so every computer gives the same answer. */
export const CUT: CutOptions = { narrow: 20e-6, finest: 1e-8, most: 400_000 };
/** The same where it is only asked whether some place is left. */
export const LEFT = { narrow: CUT.narrow, most: 100_000 };
/** The same for a proof that takes in the error of the tables. This error moves a voltage by about 1 mV. */
export const PROOF = { narrow: 1e-3, most: 400_000 };
/** The most places that are read where it is only asked whether some place is left. The first ones can be on the end of
 *  a table. */
export const SOME = 8;

/** A coefficient below this part of the largest one of its row is what rounding leaves of zero. */
const ROUNDING = 1e-9;

/** Two products that differ by less than this part are the same, and so are two voltages this close [V]. A value that is
 *  already found is this exact. */
const FOUND_TO = 1e-5;

/** The quantities of a transistor that are positive while it conducts. */
const POSITIVE: ReadonlySet<string> = new Set(['id', 'W', 'gm', 'gds', 'gm_id', 'id_w']);

/** A product of powers, as a line of logarithms: `k` and `of` times each logarithm. */
interface Logs {
  readonly k: number;
  readonly of: ReadonlyMap<string, number>;
}

const logsOf = (id: string, power = 1): Logs => ({ k: 0, of: new Map([[id, power]]) });
const numberLogs = (x: number): Logs => ({ k: Math.log(Math.abs(x)), of: new Map() });
function addLogs(a: Logs, b: Logs, by = 1): Logs {
  const of = new Map(a.of);
  for (const [id, n] of b.of) {
    const all = (of.get(id) ?? 0) + by * n;
    if (Math.abs(all) > ROUNDING) of.set(id, all);
    else of.delete(id);
  }
  return { k: a.k + by * b.k, of };
}

/** A sum of a number and of values to find, each times a number. */
interface Straight {
  readonly k: number;
  readonly of: readonly { readonly place: number; readonly by: number }[];
}
function overStraight({ k, of }: Straight, { low, high }: Reading): Range {
  let [lo, hi] = [k, k];
  for (const { place, by } of of) {
    lo += by * (by > 0 ? low : high)[place];
    hi += by * (by > 0 ? high : low)[place];
  }
  return [lo, hi];
}
/** The ranges of the three voltages of a transistor. */
function voltsOver(
  of: readonly Straight[],
  low: Float64Array,
  high: Float64Array,
  out: Float64Array,
): void {
  for (let a = 0; a < 3; a++) {
    const { k, of: values } = of[a];
    let [lo, hi] = [k, k];
    for (const { place, by } of values) {
      lo += by * (by > 0 ? low : high)[place];
      hi += by * (by > 0 ? high : low)[place];
    }
    out[2 * a] = lo;
    out[2 * a + 1] = hi;
  }
}

/** What the table of each transistor gives, as a column or a definition of it says it: each quantity at the voltages, and
 *  at the width where it grows with this. The count has ratios to the current in their place (Relations.table). */
const tablesOf = ({ quantities, idle }: Relations): Relation[] =>
  [...quantities].flatMap(([lv, all]) => {
    const of = (q: string): string => `d:${lv.path}${q}`;
    const isIdle = idle.has(lv);
    return [...all].flatMap((q): Relation[] => {
      if (q !== 'id' && COORDINATES.includes(q)) return [];
      const grows = widthInvariant(q) ? [] : ['W'];
      const gives = q === 'gm' && !isIdle ? ['gm', 'gm_id', 'id'] : [q, ...grows];
      const isProduct = q === FINGERS || (!isIdle && q === 'gm') || (isIdle && q === 'id');
      const point = q === 'gm_id' ? ['L', 'vgs'] : ['L', ...VOLTAGES];
      const reads = [...(isIdle && q === 'id' ? ['id'] : gives), ...(isProduct ? [] : point)];
      return [{ id: `t:${of(q)}`, reads: reads.map(of), gives: gives.map(of) }];
    });
  });

/** The same, worked out once for each sheet. */
function tablesIn(all: Relations): readonly Relation[] {
  let tables = TABLES.get(all);
  if (!tables) TABLES.set(all, (tables = tablesOf(all)));
  return tables;
}
const TABLES = new WeakMap<Relations, readonly Relation[]>();

/** Thrown with the id of a relation that the others already hold in it, or that is left out (Known.isPartial). */
class SaysNothing extends Error {}

/** Why values can't be found together, with the expression that can't be read over a range where it is one. */
export interface NoConditions {
  readonly why: string;
  readonly expr?: string;
}

/** The unknown of the count that a value to find stands for: a node, for its voltage. */
export function countedAs({ tree }: Circuit, param: string): string {
  const { path, name } = partsOf(`p:${param}`);
  const level = tree.levels.get(path);
  const node = nodeOfName(name);
  return node !== undefined && level ? nodeId(wireAt(level, node)) : `p:${param}`;
}

/** Whether a param is a voltage, by its path: that of a node, or one in volts. */
export function isVoltageIn({ levels }: Circuit, param: string): boolean {
  const { path, name } = partsOf(`p:${param}`);
  const own = levels.get(path)?.place.params.find((p) => p.name === name);
  return nodeOfName(name) !== undefined || own?.unit === 'V';
}

/** The conditions on the unknowns `asked`, with everything that they depend on. Undefined where one of them does not
 *  follow from the sheet, or where a relation of them can't be written. */
export function conditionsOf(
  circuit: Circuit,
  asked: readonly string[],
  known: Known,
): Conditions | NoConditions {
  // A relation can say nothing new where some values are already found, and one that can't be written can be left out.
  // The others are then matched again without it.
  const without = new Set(known.without);
  for (;;)
    try {
      return new Writer(circuit, asked, known, without).conditions();
    } catch (e) {
      if (e instanceof SaysNothing) without.add(e.message);
      else if (e instanceof NotWritten)
        return { why: e.message, ...(e.expr !== undefined ? { expr: e.expr } : {}) };
      else throw e;
    }
}

class Writer {
  readonly #all: Relations;
  readonly #same: ReadonlyMap<string, Same>;
  readonly known: Known;
  readonly asked: readonly string[];
  readonly #numbers = new Map<string, number | undefined>();
  /** The relation that each unknown behind the asked ones follows from. */
  readonly #by = new Map<string, Relation>();
  /** For each unknown, the voltages of the transistors that have to carry the currents in the relation that gives it
   *  (Known.carries). */
  readonly #carried = new Map<string, readonly string[]>();
  /** Each unknown that a relation gives as a sum of others. */
  readonly #lines = new Map<string, Poly>();
  /** Each unknown that a relation gives as a product of others. */
  readonly #logs = new Map<string, Logs>();
  /** Each unknown that a table or an expression gives, with the unknowns that it reads. `isLog` says that it gives
   *  the logarithm. */
  readonly #given = new Map<
    string,
    {
      readonly reads: readonly string[];
      readonly isLog?: true;
      readonly line?: (r: Reading) => Tilted;
      readonly of: (r: Reading) => Tilted;
      /** The column of a table that gives it for each metre of width. */
      readonly column?: readonly [dev: Device, name: string];
    }
  >();
  readonly #devices = new Map<string, Device>();
  readonly #spans: DeviceSpans;
  /** What nothing gives. The asked values have to be the same whatever it is. */
  #free: ReadonlySet<string> = new Set();
  /** The quantities that the sheet gives each transistor when it calculates it. */
  readonly #states = new Map<string, Map<string, number>>();
  /** The place of each value to find. */
  readonly #places = new Map<string, number>();
  readonly #values: (OpenValue & { readonly isLog: boolean })[] = [];
  readonly #terms: Term[] = [];
  readonly #termAt = new Map<string, number>();
  readonly #sums: Sum[] = [];
  readonly #straights = new Map<Poly, Straight | null>();
  /** Whether each term was read once, so that none of them still stops the writing. */
  #isWritten = false;
  /** Whether every value that is found has its place, so that a form can be a list of numbers. */
  #isComplete = false;

  constructor(
    readonly circuit: Circuit,
    asked: readonly string[],
    known: Known,
    readonly without: ReadonlySet<string>,
  ) {
    this.known = known;
    this.#all = relationsIn(asStated(circuit.top.at as LinedSheet));
    // Two equal halves can still have an operating point at which they differ.
    this.#same = known.isPartial ? new Map() : circuit.tree.same;
    const { numberOf } = known;
    this.asked = asked
      .filter((id) => !known.isPartial || numberOf(id) === undefined)
      .map((id) => this.#ofHalf(id).id);
    this.known = {
      ...known,
      numberOf: (id) => {
        if (!this.#numbers.has(id)) this.#numbers.set(id, numberOf(id));
        return this.#numbers.get(id);
      },
    };
    this.#spans = new DeviceSpans(
      {
        rangeOf: (form, r) => this.#rangeOf(form, r),
        poly: (form, r) => this.#poly(form, r),
        value: (id, r) => this.#value(id, r),
        ln: (id, r) => this.#ln(id, r),
      },
      known.proof,
    );
    this.#fillNumbers();
  }

  /** Gives a number to each unknown that a statement of the sheet gives from numbers alone, such as the length of a
   *  second copy of a transistor. */
  #fillNumbers(): void {
    const { laws, algebra, statements } = this.#all;
    const open = new Set(
      [...laws, ...algebra, ...statements].filter(
        ({ id, said, gives }) => said?.length === 1 && gives && !this.without.has(id),
      ),
    );
    for (let before = -1; before !== open.size;) {
      before = open.size;
      for (const r of open) {
        const unknown = this.#unknownIn(r);
        if (unknown.length > 1 || (unknown.length && unknown[0] !== this.#ofHalf(r.gives![0]).id))
          continue;
        open.delete(r);
        if (!unknown.length || r.across || this.known.isOut(unknown[0])) continue;
        const node = parseExpr(r.said![0].expr);
        const v = node && constantOf(this.#said(r.said![0]));
        if (v !== undefined) this.#numbers.set(unknown[0], v);
      }
    }
  }

  conditions(): Conditions {
    const left = this.#withoutProducts(this.#withoutVoltages(this.#needed()));
    const open = this.#withoutGiven(left);
    const ids = this.#write(open);
    this.#isComplete = true;
    const nothing = dependentIn(this.#sums.map((sum) => sum.terms));
    if (nothing >= 0) throw new SaysNothing(ids[nothing]);
    const { values, terms, sums } = { values: this.#values, terms: this.#terms, sums: this.#sums };
    // A term that can't be read at all says so here, and not in the middle of a search.
    const whole = [values.map((v) => v.low), values.map((v) => v.high)].map((of) =>
      Float64Array.from(of),
    );
    for (const [i, sum] of sums.entries())
      this.#orLeftOut(ids[i], () => {
        for (const { term } of [...sum.terms, ...(sum.other ?? [])])
          terms[term].limits(whole[0], whole[1], { low: 0, high: 0 });
      });
    this.#isWritten = true;
    const reads = sums.map((s) => [...new Set(s.terms.flatMap(({ term }) => terms[term].reads))]);
    const { matching, components } = decomposeGraph({
      unknowns: values.map((_, i) => `${i}`),
      relations: reads.map((of, i) => ({ id: `${i}`, reads: of.map(String) })),
    });
    const groups = aroundGroups(sums.map((sum) => sum.terms));
    const problem = (): Problem => ({
      values: values.map((v) => ({ low: v.low, high: v.high, group: v.isLog ? 1 : 0 })),
      terms,
      sums: [...sums, ...groups],
      setBy: values.map((_, i) => Number(matching.get(`${i}`) ?? -1)),
      stages: components.map((of) => of.map(Number)),
    });
    return {
      problem: problem(),
      names: [...this.#places.keys()],
      devices: [...this.#devices.values()].map((dev) => ({
        ...{ path: dev.path, table: dev.table, L: dev.L },
        voltsAt: (at) => {
          const v = this.#spans.volts(dev, this.#reading(at, at));
          return [(v[0] + v[1]) / 2, (v[2] + v[3]) / 2, (v[4] + v[5]) / 2];
        },
      })),
      valueAt: (id, at) => {
        if (!this.#isGiven(this.#ofHalf(id).id)) return undefined;
        const [lo, hi] = this.#read(id, this.#reading(at, at)).value;
        return (lo + hi) / 2;
      },
      rangeIn: (id, { low, high }) => this.#read(id, this.#reading(low, high)).value,
      behind: (asked) => this.#behindAll(asked),
      withNotBelow: (forms) => {
        const more = forms.flatMap((form) => this.#notBelow(form));
        const all = problem();
        return { ...all, sums: [...all.sums, ...more] };
      },
    };
  }

  /** What `of` gives for a relation. One that can't be written is left out where that is allowed (Known.isPartial). */
  #orLeftOut<T>(id: string, of: () => T): T {
    try {
      return of();
    } catch (e) {
      if (this.known.isPartial && e instanceof NotWritten) throw new SaysNothing(id);
      throw e;
    }
  }

  /** What is zero where a sum of unknowns is not below zero: the sum without all that it can be above that. */
  #notBelow(form: Poly): Sum[] {
    const line = this.#replaced(replaced(form, (id) => this.#atom(id)));
    const isRead = (id: string): boolean => this.#places.has(id) || this.asked.includes(id);
    if (![...line.keys()].every((id) => id === '' || isRead(id))) return [];
    const above = this.#termOf('above 0', () => ({
      reads: [],
      limits: (_low, _high, out) => {
        out.low = -Infinity;
        out.high = VOLTAGE_ROUNDING;
      },
      line: () => false,
    }));
    return [{ terms: [...this.#polyTerms(line), { term: above, times: 1 }] }];
  }

  /** Whether the conditions give an unknown its value. */
  #isGiven(id: string): boolean {
    return (
      this.known.numberOf(id) !== undefined ||
      this.#places.has(id) ||
      this.#lines.has(id) ||
      this.#logs.has(id) ||
      this.#given.has(id)
    );
  }

  #behindAll(asked: Iterable<string>): Behind {
    const unknowns = new Set([...asked].map((id) => this.#ofHalf(id).id));
    const devices = new Set<string>();
    let isStraight = true;
    for (const id of unknowns) {
      const by = this.#by.get(id);
      const [, path] = /^t:d:(.*?)\w+$/.exec(by?.id ?? '') ?? [];
      if (path !== undefined) devices.add(path);
      else if (by) isStraight &&= isSumOfUnknowns(this.#formOf(by));
      for (const x of by ? this.#unknownIn(by) : []) unknowns.add(x);
      for (const x of this.#carried.get(id) ?? []) unknowns.add(x);
    }
    const values = [...unknowns].filter((id) => this.#places.has(id));
    return { unknowns, values, devices, isStraight };
  }

  /**
   * Writes the relations as conditions, and gives the relation of each one. A current that nothing gives, and a width
   * that follows from it, are part of the logarithms of the currents of the tables alone. They cancel between two of
   * these conditions, or the asked values are not known without them.
   */
  #write(open: readonly Written[]): readonly string[] {
    const tables = open.flatMap(({ id, dev }): Densities[] =>
      dev && this.#free.size ? [{ id, logs: this.#densityOf(dev), of: [[dev, 1]] }] : [],
    );
    const others = open.filter(({ dev }) => !dev || !this.#free.size);
    for (const { id, write } of others) this.#orLeftOut(id, write);
    let rows = tables;
    const cancelled = new Set(this.#free);
    for (const id of cancelled) {
      if (this.#places.has(id) || this.#given.has(id)) continue;
      const [by] = rows
        .filter(({ logs }) => logs.of.has(id))
        .sort((a, b) => a.logs.of.size - b.logs.of.size);
      if (!by) continue;
      for (const x of by.logs.of.keys())
        if (/^d:.*\b(id|W)$/.test(x) && !this.asked.includes(x)) cancelled.add(x);
      rows = rows.flatMap((row): Densities[] => {
        const times = -(row.logs.of.get(id) ?? 0) / by.logs.of.get(id)!;
        if (row === by || !times) return row === by ? [] : [row];
        const more = by.of.map(([dev, n]) => [dev, n * times] as const);
        return [{ ...row, logs: addLogs(row.logs, by.logs, times), of: [...row.of, ...more] }];
      });
    }
    for (const row of rows) this.#addDensities(row);
    for (const id of this.#free)
      if (this.#places.has(id)) return stop(`nothing gives ${this.asked[0]}`);
    return [...others, ...rows].map(({ id }) => id);
  }

  /** The drain current of a transistor for each metre of its width, as the other relations give it. */
  #densityOf({ path }: Device): Logs {
    const [id, W] = ['id', 'W'].map((name) => this.#powers(this.#logOf(`d:${path}${name}`)));
    return addLogs(id, W, -1);
  }

  /** That these currents are what the tables give. */
  #addDensities({ logs, of }: Omit<Densities, 'id'>): void {
    const [[dev], ...more] = of;
    this.#add({
      terms: [
        ...this.#lnTerms(logs),
        ...of.map(([x, times]) => ({ term: this.#table(x), times: -times })),
      ],
      // Close to a V_DS of zero, the current is a straight line and its logarithm is none.
      ...(more.length ? {} : this.#plain(dev, logs)),
    });
  }

  // --- the relations that the asked values depend on ------------------------------------------------

  #unknownIn({ id, reads }: Relation): string[] {
    const more = /^t:(d:.*)gm_id$/.exec(id)?.[1];
    const all = more ? [...reads, `${more}vds`, `${more}vsb`] : reads;
    const own = new Set(all.map((x) => this.#ofHalf(x).id));
    return [...own].filter((x) => this.known.numberOf(x) === undefined);
  }

  /** What an unknown is in a circuit with two equal halves, of which one is calculated. */
  #ofHalf(id: string): Same {
    return (this.#same.size && insteadOf(this.#same, id)) || { id, sign: 1 };
  }

  /** Whether a law is about a part or a node of the other half. The same law of the half that is calculated says what
   *  it says. */
  #isOfOther({ id, node }: Relation): boolean {
    if (!this.#same.size) return false;
    const [, of] = /^[wt]:(d:.*)$/.exec(id) ?? [];
    return !!insteadOf(this.#same, node === undefined ? (of ?? id) : `n:${node}`);
  }

  /** The relations that the asked values follow from. */
  #needed(): Relation[] {
    const { laws, algebra, statements, known, absent, unread } = this.#all;
    const ofCircuit = laws.filter(({ id }) => !id.startsWith('t:'));
    const all = [...ofCircuit, ...tablesIn(this.#all), ...algebra, ...statements, ...known].filter(
      (r) =>
        !absent.has(r.id) && !unread.has(r.id) && !this.without.has(r.id) && !this.#isOfOther(r),
    );
    const open = all.flatMap((r) => {
      const reads = this.#unknownIn(r);
      if (!reads.length || reads.some(this.known.isOut)) return [];
      // That two equal halves have one W says nothing of the half that is calculated.
      return this.#same.size && this.#formOf(r)?.size === 0 ? [] : [{ id: r.id, reads, r }];
    });
    const unknowns = [...new Set([...this.asked, ...open.flatMap(({ reads }) => reads)])];
    const isUnder = ({ under }: Decomposition): boolean =>
      this.asked.some((id) => under.includes(id));
    let parts = decomposeGraph({ unknowns, relations: open });
    if (this.known.isPartial) return this.#around(open, parts);
    if (isUnder(parts)) {
      // A current that nothing gives cancels in products only, so a sum of such currents says nothing here.
      const loose = new Set(parts.under);
      const relations: { id: string; reads: string[] }[] = open.filter(
        ({ r, reads }) => !r.node || r.form!.size < 3 || !reads.some((x) => loose.has(x)),
      );
      parts = decomposeGraph({ unknowns, relations });
      const free = new Set<string>();
      while (isUnder(parts)) {
        const id = parts.under.find((x) => /^d:.*\bid$/.test(x));
        if (id === undefined) break;
        free.add(id);
        relations.push({ id: `free ${id}`, reads: [id] });
        parts = decomposeGraph({ unknowns, relations });
      }
      this.#free = free;
    }
    const { matching, under } = parts;
    const byId = new Map(open.map((o) => [o.id, o]));
    const needed = new Set(this.asked);
    /** The voltages at which a transistor of known width carries a current that another relation gives. */
    const carriedAt = (id: string): readonly string[] => {
      const { carries = 'none' } = this.known;
      const table = byId.get(`t:${id}`);
      const isSized = this.known.numberOf(id.replace(/id$/, 'W')) !== undefined;
      if (carries === 'none' || !table || matching.get(id) === table.id || !isSized) return [];
      const reads = table.reads.flatMap((x) => [x, ...(byId.get(`w:${x}`)?.reads ?? [])]);
      const isAdded = (x: string): boolean =>
        x.startsWith('n:') &&
        !needed.has(x) &&
        this.#all.nodes.get(x.slice('n:'.length))?.kind === 'gates';
      const isLeft = reads.some((x) => under.includes(x) || (carries === 'own' && isAdded(x)));
      return isLeft ? [] : reads;
    };
    for (let before = -1; before < needed.size;) {
      before = needed.size;
      for (const id of needed) {
        if (this.#free.has(id)) continue;
        const by = byId.get(matching.get(id) ?? '');
        if (!by || under.includes(id)) return stop(`nothing gives ${id}`);
        for (const x of by.reads) needed.add(x);
        // What a table says of a transistor whose current can flow both ways goes by its W, so its W counts too.
        const [, of] = /^t:d:(.*?)\w+$/.exec(by.id) ?? [];
        const W = `d:${of}W`;
        if (of !== undefined && this.known.numberOf(W) === undefined && this.#isEither(of))
          needed.add(W);
      }
      for (const id of [...needed]) {
        const { r } = byId.get(matching.get(id) ?? '') ?? {};
        // The typed currents at a node count too.
        const currents = [id, ...(r?.node === undefined ? [] : r.reads)].map(
          (x) => this.#ofHalf(x).id,
        );
        const reads = currents.filter((x) => /^d:.*\bid$/.test(x)).flatMap(carriedAt);
        this.#carried.set(id, reads);
        for (const x of reads) needed.add(x);
      }
    }
    for (const id of needed)
      if (!this.#free.has(id)) this.#by.set(id, byId.get(matching.get(id)!)!.r);
    return [...this.#by.values()];
  }

  /** The relations that say something of the asked values and of those that they depend on (Known.isPartial). One that
   *  alone reads a value only says what this value is, so it is left out, except where it is the voltage of a node. */
  #around(open: readonly Open[], { matching }: Decomposition): Relation[] {
    const byId = new Map(open.map((o) => [o.id, o]));
    const known = new Set(this.asked);
    const isNode = (id: string): boolean => partsOf(id).kind === 'node';
    /** What says the most of a value besides the relation that gives it: the balance at a node, the table that a current
     *  comes from, and the nodes of a voltage. */
    const besideOf = (id: string): Open | undefined => {
      const isSized = this.known.numberOf(id.replace(/id$/, 'W')) !== undefined;
      return byId.get(isNode(id) ? `k:${id.slice('n:'.length)}` : `${isSized ? 't' : 'w'}:${id}`);
    };
    for (const id of known) {
      const by = byId.get(matching.get(id) ?? '');
      if (by) this.#by.set(id, by.r);
      for (const x of [...(by?.reads ?? []), ...(besideOf(id)?.reads ?? [])]) known.add(x);
    }
    for (let before = -1; before < known.size;) {
      before = known.size;
      for (const { reads } of open) {
        const [x, ...more] = reads.filter((id) => !known.has(id));
        if (x !== undefined && !more.length && !isNode(x)) known.add(x);
      }
    }
    let rows = open.filter(({ reads }) => reads.every((x) => known.has(x)));
    for (let before = Infinity; rows.length < before;) {
      before = rows.length;
      const times = new Map<string, number>();
      for (const { reads } of rows) for (const x of reads) times.set(x, (times.get(x) ?? 0) + 1);
      rows = rows.filter(({ reads }) => reads.every((x) => isNode(x) || times.get(x)! > 1));
    }
    return rows.map(({ r }) => r);
  }

  // --- forms ----------------------------------------------------------------------------------------

  /** What an expression says of the unknowns, with a number for each other one. */
  #said({ expr, at, binds }: Said): Poly {
    const node = parseExpr(expr);
    if (!node) return stop(`no expression ${expr}`);
    const { levels } = this.circuit;
    const resolve = (name: string): Poly | undefined => {
      if (Object.hasOwn(binds, name)) return this.#atom(binds[name]);
      const v = levels.get(at)?.scalars[name];
      return v === undefined ? undefined : constPoly(v);
    };
    return normalize(node, resolve, (name) => {
      const { kind, path, name: key } = partsOf(binds[name] ?? '');
      const table = levels.get(path)?.table;
      return kind === 'device' && table ? axisDirection(table, key) : undefined;
    });
  }

  #atom(id: string): Poly {
    const { id: own, sign } = this.#ofHalf(id);
    const v = this.known.numberOf(own);
    return scale(v === undefined ? atomPoly(own) : constPoly(v), sign);
  }

  /** The sign of a voltage of a transistor in its table. The laws of the wiring have its size. */
  #signOf(id: string): 1 | -1 {
    const { kind, path, name } = partsOf(id);
    const table = kind === 'device' ? this.circuit.levels.get(path)?.table : undefined;
    return (table && VOLTAGES.has(name) && axisDirection(table, name)) || 1;
  }

  /** A relation as a sum that is zero, or undefined for the table of a transistor and a sum of capacitances. */
  #formOf({ id, form, said = [], across, gives, parts }: Relation): Poly | undefined {
    if (parts || id.startsWith('t:')) return undefined;
    const by = (x: string): Poly => scale(this.#atom(x), this.#signOf(x));
    if (across) {
      const drop = mul(this.#atom(gives![0]), this.#said(said[0]));
      return drop && add(replaced(across, by), drop, -1);
    }
    if (said.length === 2) return add(this.#said(said[0]), this.#said(said[1]), -1);
    if (said.length === 1) {
      const left = gives ? this.#atom(gives[0]) : replaced(nodesIn(form!), by);
      return add(left, this.#said(said[0]), -1);
    }
    return form && replaced(form, by);
  }

  /** The two sides of a relation that an expression states. */
  #sidesOf({ said = [], across, gives, form }: Relation, at: Reading): [Tilted, Tilted] {
    const [a, b] = said;
    const by = (x: string): Poly => scale(this.#atom(x), this.#signOf(x));
    const right = this.#expression(b ?? a, at);
    // The voltage across a resistor is its current times its resistance.
    if (across) {
      const own = this.#read(gives![0], at);
      return [this.#poly(replaced(across, by), at), product(own, right)];
    }
    if (b) return [this.#expression(a, at), right];
    return [gives ? this.#read(gives[0], at) : this.#poly(replaced(nodesIn(form!), by), at), right];
  }

  // --- voltages and the currents of sources ---------------------------------------------------------

  /** Takes out each voltage that follows from others, and each current of a voltage source. What is left are the other
   *  relations, each with its form. */
  #withoutVoltages(relations: readonly Relation[]): readonly Row[] {
    let rows = relations.map((r): Row =>
      this.#orLeftOut(r.id, () => ({ r, form: this.#formOf(r) })),
    );
    const isVolts = new Set<string>();
    const kinds = (id: string) => partsOf(id);
    const isValue = (id: string): boolean => ['param', 'equation'].includes(kinds(id).kind);
    for (const { r } of rows)
      for (const id of this.#unknownIn(r)) {
        const { kind, name } = kinds(id);
        if (kind === 'node' || (kind === 'device' && VOLTAGES.has(name))) isVolts.add(id);
      }
    const straight = (form: Poly | undefined): string[] | undefined => {
      const all = form && [...form.keys()].filter((m) => m !== '');
      return all?.length && all.every((m) => factorsOf(m).length === 1 && !isOpaque(m))
        ? all
        : undefined;
    };
    for (let before = -1; before < isVolts.size;) {
      before = isVolts.size;
      for (const { r, form } of rows) {
        const all = straight(form);
        const hasOhms = r.across && all?.includes(r.gives![0]);
        if (!all?.some((id) => isVolts.has(id))) continue;
        if (all.every((id) => isVolts.has(id) || isValue(id) || (hasOhms && id === r.gives![0])))
          for (const id of all) isVolts.add(id);
      }
    }
    const rankOf = (id: string): number =>
      this.known.rangeOf(id) || (this.asked.includes(id) && kinds(id).kind !== 'param')
        ? 3
        : kinds(id).kind === 'node'
          ? 2
          : 1;
    const isLeft = (row: Row): boolean => {
      const all = straight(row.form);
      if (!all?.every((id) => isVolts.has(id))) return true;
      const form = this.#replaced(row.form!);
      const [out] = [...form.keys()]
        .filter((m) => m !== '')
        .sort((a, b) => rankOf(a) - rankOf(b) || Math.abs(form.get(b)!) - Math.abs(form.get(a)!));
      if (out === undefined) {
        if (Math.abs(form.get('') ?? 0) < FOUND_TO) throw new SaysNothing(row.r.id);
        return true;
      }
      this.#define(out, form);
      return false;
    };
    rows = rows.filter(isLeft);
    // The current of a voltage source is what one of its nodes needs. So is the current of a transistor with a voltage
    // that no other one reads, because this voltage follows from the current.
    const last = this.#lastFound(rows);
    const tables = new Set(rows.map(({ r }) => r.id));
    const isFree = (id: string): boolean => /^d:.*\bid$/.test(id) && !tables.has(`t:${id}`);
    const isSource = (id: string): boolean =>
      kinds(id).kind === 'component' || last.has(id) || (!!this.known.isPartial && isFree(id));
    for (;;) {
      const [at] = rows
        .filter(({ r, form }) => r.node !== undefined && [...(form?.keys() ?? [])].some(isSource))
        .sort((a, b) => a.form!.size - b.form!.size);
      if (!at) break;
      const form = this.#replaced(at.form!);
      const out = [...form.keys()].find(isSource);
      rows = rows.filter((row) => row !== at);
      if (out === undefined) rows.push({ ...at, form });
      else this.#define(out, form);
      rows = rows.map((row) => (row.form ? { ...row, form: this.#replaced(row.form) } : row));
    }
    return rows.map((row) => (row.form ? { ...row, form: this.#replaced(row.form) } : row));
  }

  /** The currents of the transistors of known width that have a voltage of their own: only the current of this one
   *  transistor reads it. */
  #lastFound(rows: readonly Row[]): ReadonlySet<string> {
    const readBy = new Map<string, Set<string>>();
    const inSums = new Set<string>();
    const elsewhere = new Set<string>();
    for (const { r, form } of rows) {
      const of = r.id.startsWith('t:') ? this.#unknownIn(r) : [...(form?.keys() ?? [])];
      for (const id of of) {
        const isAlone = !id || factorsOf(id).length === 1;
        const isCurrent = r.node !== undefined && isAlone;
        (isCurrent ? inSums : r.id === `t:${id}` ? new Set() : elsewhere).add(id);
        for (const x of isAlone && id
          ? (this.#lines.get(id) ?? atomPoly(id)).keys()
          : factorsOf(id))
          readBy.set(x, (readBy.get(x) ?? new Set()).add(r.id));
      }
    }
    const isOwn = ({ r }: Row): boolean => {
      const [, path] = /^t:d:(.*?)id$/.exec(r.id) ?? [];
      return (
        path !== undefined &&
        this.known.numberOf(`d:${path}W`) !== undefined &&
        this.#unknownIn(r).some((id) =>
          [...(this.#lines.get(id)?.keys() ?? [])].some(
            (x) => x !== '' && readBy.get(x)?.size === 1,
          ),
        )
      );
    };
    const ids = rows.filter(isOwn).map(({ r }) => r.id.slice('t:'.length));
    return new Set(ids.filter((id) => inSums.has(id) && !elsewhere.has(id)));
  }

  /** Notes that a sum that is zero gives `out` by the other values in it. */
  #define(out: string, form: Poly): void {
    const by = scale(form, -1 / form.get(out)!);
    by.delete(out);
    for (const [id, line] of this.#lines)
      if (line.has(out))
        this.#lines.set(
          id,
          replaced(line, (x) => (x === out ? by : undefined)),
        );
    this.#lines.set(out, by);
  }

  #replaced(form: Poly): Poly {
    return replaced(form, (x) => this.#lines.get(x));
  }

  // --- products -------------------------------------------------------------------------------------

  /** Takes out each value that follows from others by a product. */
  #withoutProducts(rows: readonly Row[]): readonly Row[] {
    const positive = new Set<string>();
    const isPositive = (id: string): boolean => {
      const { kind, path, name } = partsOf(id);
      if (positive.has(id)) return true;
      if (kind !== 'device') return (this.known.rangeOf(id)?.[0] ?? 0) > 0;
      const { line } = this.circuit.levels.get(path) ?? {};
      return POSITIVE.has(name) && !!line && (name === 'W' || !this.#isEither(path));
    };
    const products = new Map<Row, Logs>();
    const productIn = ({ r, form }: Row): Logs | undefined => {
      const table = /^t:(d:(.*?))(gm|id_w|vstar)$/.exec(r.id);
      const id = (q: string) => `${table![1]}${q}`;
      const of = (...powers: [string, number][]): Logs => this.#ratioOf(powers);
      const [, level, read] = /^t:d:(.*?)(id|gm_id)$/.exec(r.id) ?? [];
      const path = table?.[2] ?? level;
      if (path !== undefined && this.#isEither(path)) return undefined;
      if (level !== undefined) {
        if (this.known.proof) return undefined;
        // At known voltages, the table gives a number.
        const dev = this.#device(level);
        if (dev.volts.some((v) => constantOf(v) === undefined)) return undefined;
        const none = new Float64Array();
        const at = this.#reading(none, none);
        const v =
          read === 'id' ? this.#spans.lnCurrent(dev, at) : ln(this.#spans.quantity(dev, read, at));
        const all =
          read === 'id'
            ? this.#ratioOf([
                [`d:${level}id`, 1],
                [`d:${level}W`, -1],
              ])
            : this.#ratioOf([[r.id.slice(2), 1]]);
        return { ...all, k: all.k - (v.value[0] + v.value[1]) / 2 };
      }
      if (table?.[3] === 'gm') return of([id('gm'), 1], [id('gm_id'), -1], [id('id'), -1]);
      if (table?.[3] === 'id_w') return of([id('id_w'), 1], [id('W'), 1], [id('id'), -1]);
      if (table?.[3] === 'vstar' && this.#placing(table[2])?.quantity !== 'vstar') {
        const all = of([id('vstar'), 1], [id('gm_id'), 1]);
        return { ...all, k: all.k - Math.LN2 };
      }
      const [a, b, more] = form ?? [];
      if (!a || !b || more || a[1] * b[1] > 0) return undefined;
      const [p, q] = [a, b].map(([m, c]) => powersOf(m, Math.abs(c)));
      return p && q && addLogs(p, q, -1);
    };
    for (let before = -1; before < products.size;) {
      before = products.size;
      for (const row of rows) {
        if (products.has(row)) continue;
        const of = this.#orLeftOut(row.r.id, () => productIn(row));
        if (!of?.of.size) continue;
        const unsure = [...of.of.keys()].filter((id) => !isPositive(id));
        const [first] = unsure;
        const isGiven =
          unsure.length === 1 && !this.#lines.has(first) && partsOf(first).kind !== 'node';
        if (unsure.length && !(isGiven && partsOf(first).kind !== 'device')) continue;
        if (first !== undefined) positive.add(first);
        products.set(row, of);
      }
    }
    const rankOf = (id: string): number => {
      const { kind, name } = partsOf(id);
      if (this.asked.includes(id) || this.known.rangeOf(id)) return 5;
      if (kind !== 'device') return 0;
      const order = ['gm_id', 'W', 'id'].indexOf(name);
      return order < 0 ? 1 : 2 + order;
    };
    const left = rows.filter((row) => !products.has(row));
    for (const [row, of] of products) {
      const now = this.#powers(of);
      const [out] = [...now.of.keys()].sort((a, b) => rankOf(a) - rankOf(b));
      if (out === undefined) {
        if (Math.abs(now.k) < FOUND_TO) throw new SaysNothing(row.r.id);
        left.push(row);
        continue;
      }
      const n = now.of.get(out)!;
      const rest: Logs = { k: now.k, of: new Map([...now.of].filter(([x]) => x !== out)) };
      const by = addLogs({ k: 0, of: new Map() }, rest, -1 / n);
      for (const [id, logs] of this.#logs)
        if (logs.of.has(out)) {
          const own = logs.of.get(out)!;
          const others: Logs = { k: logs.k, of: new Map([...logs.of].filter(([x]) => x !== out)) };
          this.#logs.set(id, addLogs(others, by, own));
        }
      this.#logs.set(out, by);
    }
    return left;
  }

  /** A product of powers of some unknowns, with the numbers that are known in it. */
  #ratioOf(powers: readonly (readonly [string, number])[]): Logs {
    return powers.reduce((all, [x, n]) => addLogs(all, this.#logOf(x), n), {
      k: 0,
      of: new Map(),
    } as Logs);
  }

  /** A product without the values that follow from others by a product. */
  #powers(of: Logs): Logs {
    return [...of.of].reduce((all, [id, n]) => addLogs(all, this.#logs.get(id) ?? logsOf(id), n), {
      k: of.k,
      of: new Map(),
    } as Logs);
  }

  // --- what a table or an expression gives -----------------------------------------------------------

  /** Takes out each value that a table or an expression gives, and returns what writes each other relation as a
   *  condition. */
  #withoutGiven(rows: readonly Row[]): readonly Written[] {
    const conditions: Written[] = [];
    const isTaken = (id: string): boolean =>
      this.#lines.has(id) || this.#logs.has(id) || this.#given.has(id) || !!this.known.rangeOf(id);
    // Two conditions that read the same current limit each other through it where it is a value to find. It is found by
    // its logarithm, so it can't be zero. That holds for the current of a transistor whose W is open.
    const isSame = (x: string, id: string): boolean => x === id || !!this.#logs.get(x)?.of.has(id);
    const isShared = (id: string): boolean => {
      const by = rows.flatMap(({ r }) => {
        const of = r.id === `t:${id}` ? undefined : this.#unknownIn(r).find((x) => isSame(x, id));
        return of === undefined ? [] : [of];
      });
      const isOpen = (x: string): boolean => {
        const { kind, path } = partsOf(x);
        return kind === 'device' && this.known.numberOf(`d:${path}W`) === undefined;
      };
      return by.length > 1 && [id, ...by].some(isOpen);
    };
    const waiting: Row[] = [];
    // The current of each transistor comes first.
    const inOrder = [...rows].sort(
      (a, b) => Number(b.r.id.endsWith('.id')) - Number(a.r.id.endsWith('.id')),
    );
    const byTable = (row: Row): void => {
      const { r } = row;
      const [, of, name] = /^t:d:(.*?)(\w+)$/.exec(r.id) ?? [];
      if (of === undefined) {
        waiting.push(row);
        return;
      }
      const id = r.id.slice(2);
      const W = `d:${of}W`;
      const dev = this.#device(of);
      const line = name === 'id' ? this.#lines.get(id) : undefined;
      const width = this.known.numberOf(W);
      if (line && width !== undefined && (dev.either || line.size > 1)) {
        const write = (): void =>
          this.#add({
            terms: [
              { term: this.#density(dev), times: width },
              ...this.#polyTerms(scale(line, -1)),
            ],
          });
        conditions.push({ id: r.id, dev, write });
        return;
      }
      const isProduct = name === 'gm' || name === 'id_w' || name === 'vstar';
      if (isProduct && !dev.either && this.#placing(of)?.quantity !== name)
        stop(`${r.id} is no product`);
      if (name === 'id' && !dev.either) {
        const size = this.known.numberOf(W)! / dev.W0;
        if (
          !Number.isNaN(size) &&
          this.known.numberOf(id) === undefined &&
          !isTaken(id) &&
          !isShared(id)
        ) {
          this.#given.set(id, {
            reads: [...this.#readsOf(dev.volts), W],
            isLog: true,
            of: (r) => sum(this.#spans.lnCurrent(dev, r), this.#ln(W, r)),
            line: (r) => product(this.#spans.column(dev, 'id', r), pointSpan(size) as Tilted),
          });
          return;
        }
        const write = (): void =>
          this.#addDensities({ logs: this.#densityOf(dev), of: [[dev, 1]] });
        conditions.push({ id: r.id, dev, write });
        return;
      }
      const read = (r: Reading): Tilted => this.#spans.quantity(dev, name, r);
      const beside = dev.by?.quantity === name ? dev.by.beside : undefined;
      const reads = [
        ...this.#readsOf(dev.volts),
        ...(beside === undefined ? [] : [`d:${of}${beside}`]),
        ...(widthPower(name) ? [W] : []),
      ];
      const isColumn =
        !dev.either &&
        beside === undefined &&
        PER_WIDTH_KEYS.has(name) &&
        dev.table.grid.quantities.has(name);
      const given = { reads, of: read, ...(isColumn ? { column: [dev, name] as const } : {}) };
      if (this.known.numberOf(id) === undefined && !isTaken(id)) {
        this.#given.set(id, given);
        return;
      }
      const write = (): void => {
        const terms = [
          { term: this.#general(`table ${id}`, reads, read), times: 1 },
          ...this.#polyTerms(scale(this.#atom(id), -1)),
        ];
        const v = this.known.numberOf(id);
        const logs = this.#logs.get(id) ?? (v ? numberLogs(v) : undefined);
        this.#add(this.#asProduct(given, logs, Math.sign(v ?? 1), terms) ?? { terms });
      };
      conditions.push({ id: r.id, write });
    };
    for (const row of inOrder) this.#orLeftOut(row.r.id, () => byTable(row));
    // A value that an expression gives needs no search, except where the expression reads that value again.
    const byStatement = ({ r, form }: Row): void => {
      const [id] = (r.gives ?? []).map((x) => this.#ofHalf(x).id);
      const unknown = this.#unknownIn(r);
      const isValue = r.said?.length === 1 && id !== undefined && partsOf(id).kind !== 'component';
      if ((isValue || r.parts) && this.known.numberOf(id) === undefined && !isTaken(id)) {
        const others = unknown.filter((x) => x !== id);
        if (!this.#rootsOf(others).has(id)) {
          if (r.parts)
            this.#given.set(id, { reads: others, of: (at) => this.#capacitance(id, at) });
          else {
            const by = form && !hasOpaque(form) ? add(atomPoly(id), form, -1) : undefined;
            this.#given.set(id, {
              reads: others,
              of: (at) => (by ? this.#poly(by, at) : this.#expression(r.said![0], at)),
            });
          }
          return;
        }
      }
      if (r.parts) stop(`the capacitance ${id} depends on itself`);
      conditions.push({ id: r.id, write: () => this.#condition(r, form) });
    };
    for (const row of waiting) this.#orLeftOut(row.r.id, () => byStatement(row));
    return conditions;
  }

  /** That a column of a table has the size `size` and this sign. The column holds it for each metre of width, so it is a
   *  product with the width, and a product is a line of logarithms. `other` says the same as a sum. */
  #asProduct(
    { column }: { readonly column?: readonly [dev: Device, name: string] } = {},
    size: Logs | undefined,
    sign: number,
    other: Terms,
  ): Sum | undefined {
    if (!column || !size) return undefined;
    const [dev, name] = column;
    const width = this.#powers(this.#logOf(`d:${dev.path}W`));
    const logs = addLogs({ ...size, k: size.k + Math.log(dev.W0) }, width, -1);
    const term = this.#general(`ln ${name} ${this.#asRead(dev)}`, this.#readsOf(dev.volts), (r) =>
      ln(product(this.#spans.column(dev, name, r), pointSpan(sign) as Tilted)),
    );
    return { terms: [...this.#lnTerms(logs), { term, times: -1 }], other };
  }

  /** A relation as a sum that is zero. */
  #condition(r: Relation, form: Poly | undefined): void {
    if (form && !hasOpaque(form)) {
      const terms = this.#polyTerms(form);
      const [id] = [...form.keys()].filter((m) => m !== '');
      const known = form.size === 2 && -(form.get('') ?? 0) / form.get(id)!;
      const logs = known ? numberLogs(known) : undefined;
      const given = this.#given.get(id);
      this.#add(this.#asProduct(given, logs, Math.sign(known || 1), terms) ?? { terms });
      return;
    }
    const reads = this.#unknownIn(r);
    const of = (at: Reading): Tilted => {
      const [left, right] = this.#sidesOf(r, at);
      // The quotient of two positive values is closer to a straight line than their difference. The middle of a range
      // takes the form that the whole range has, because the slopes over the range are those of that form.
      const sides = at.around ? this.#sidesOf(r, at.around) : [left, right];
      return sides.every(({ value }) => value[0] > 0)
        ? sum(ln(left), minus(ln(right)))
        : sum(left, minus(right));
    };
    this.#add({ terms: [{ term: this.#general(r.id, reads, of), times: 1 }] });
  }

  /** The unknowns behind some others that nothing gives. */
  #rootsOf(ids: Iterable<string>): Set<string> {
    const all = new Set(ids);
    for (const id of all) for (const x of this.#behind(id)) all.add(x);
    return all;
  }

  #behind(id: string): Iterable<string> {
    if (this.known.numberOf(id) !== undefined) return [];
    const line = this.#lines.get(id);
    if (line) return [...line.keys()].flatMap(factorsOf);
    const logs = this.#logs.get(id);
    if (logs) return logs.of.keys();
    return this.#given.get(id)?.reads ?? [];
  }

  #readsOf(forms: readonly Poly[]): string[] {
    return [...new Set(forms.flatMap((f) => [...f.keys()].flatMap(factorsOf)))];
  }

  // --- transistors ----------------------------------------------------------------------------------

  /** The curve on which the sheet places the operating point of a transistor, or undefined where it reads the table at
   *  its voltages, or a column of it such as its current for each metre of width. */
  #placing(path: string): PlacingCurve | undefined {
    if (!this.#states.size)
      for (const { kind, level, about } of this.circuit.graph.relations)
        if (kind === 'given')
          this.#states.set(
            level,
            (this.#states.get(level) ?? new Map<string, number>()).set(
              about.slice(level.length),
              0,
            ),
          );
    const by = placedBy({ states: this.#states.get(path) ?? new Map() });
    const table = this.circuit.levels.get(path)?.table;
    if (!by || !table || by.ratio?.includes('W')) return undefined;
    return placingCurve(table, by.pair ?? [by.quantity]);
  }

  /** Whether the current of a transistor can flow both ways, or it can be off below its table, which its width shows. A
   *  proof takes this of each one whose current is not shown to flow as its line draws it, or to be zero. */
  #isEither(path: string): boolean {
    if (!this.known.proof) {
      const { line } = this.circuit.levels.get(path) ?? {};
      const W = this.known.numberOf(`d:${path}W`) ?? 0;
      return !!line && (flowsEitherWay(line) || (W > 0 && !!waysOf(line).switch));
    }
    const [least] = this.known.currentIn?.(`d:${path}id`) ?? [-Infinity];
    return least < 0;
  }

  #device(path: string): Device {
    let dev = this.#devices.get(path);
    if (dev) return dev;
    const { table, line } = this.circuit.levels.get(path) ?? {};
    const [L, W] = [`d:${path}L`, `d:${path}W`].map((id) => this.known.numberOf(id));
    if (!table || !line || L === undefined || line.capacitor) return stop(`no table for ${path}`);
    if (W !== undefined && !(W > 0)) return stop(`${path} has no possible width`);
    const placed = [...this.#all.placed].find(([lv]) => lv.path === path)?.[1];
    const isDiode = placed ? placed.d === placed.g : line.diode === true;
    if (line.diode && placed && !isDiode) return stop(`${path} is read as a diode`);
    const volts = (['vds', 'vsb', 'vgs'] as const).map((q) => {
      const id = `d:${path}${q}`;
      return this.#replaced(scale(this.#atom(id), this.#signOf(id)));
    });
    dev = deviceOf({
      ...{ path, by: this.#placing(path), table, line, L, W, volts, isDiode },
      isEither: this.#isEither(path),
      proof: this.known.proof,
    });
    this.#devices.set(path, dev);
    return dev;
  }

  /** The range of a form. */
  #rangeOf(form: Poly, r: Reading): Range {
    const straight = this.#straight(form);
    return straight ? overStraight(straight, r) : this.#poly(form, r).value;
  }

  /** A form in the values to find alone, if it is one. The tables are read many times, so it is made once. */
  #straight(form: Poly): Straight | undefined {
    const known = this.#straights.get(form);
    if (known !== undefined || !this.#isComplete) return known ?? undefined;
    const isOwn = (id: string): boolean =>
      this.#places.has(id) &&
      !this.#isLog(id) &&
      this.known.numberOf(id) === undefined &&
      ![this.#lines, this.#logs, this.#given].some((of) => of.has(id));
    const own = [...form].filter(([m]) => m !== '');
    const at = own.every(
      ([m]) => !isOpaque(m) && factorsOf(m).length === 1 && isOwn(factorsOf(m)[0]),
    )
      ? {
          k: form.get('') ?? 0,
          of: own.map(([m, by]) => ({ place: this.#placeOf(factorsOf(m)[0]), by })),
        }
      : null;
    this.#straights.set(form, at);
    return at ?? undefined;
  }

  /** The capacitance of a node, as the calculation adds it up (Summand). */
  #capacitance(id: string, r: Reading): Tilted {
    const { sum: parts } =
      this.circuit.graph.relations.find((x) => x.sum && x.determines === id) ?? {};
    if (!parts) return stop(`nothing adds up to ${id}`);
    const of = parts.map(({ said, charge }) =>
      charge
        ? capacitanceOver(charge, (name) => this.#read(said.binds[name], r))
        : this.#expression(said, r),
    );
    return of.reduce(sum, pointSpan(0) as Tilted);
  }

  // --- values over ranges ----------------------------------------------------------------------------

  #reading(
    low: Float64Array,
    high: Float64Array,
    isSloped = false,
    isClamped = isSloped,
    around?: Reading,
  ): Reading {
    const of = { low, high, isSloped, isClamped, known: new Map(), lacksSlope: false };
    return around ? { ...of, around } : of;
  }

  /** The place of a value to find. */
  #placeOf(id: string): number {
    const known = this.#places.get(id);
    if (known !== undefined) return known;
    const { kind, path, name } = partsOf(id);
    const range = this.known.rangeOf(id);
    const isSigned = kind === 'device' && name === 'id' && this.#isEither(path);
    if (this.known.isPartial && isSigned) return stop(`nothing says which way ${id} flows`);
    const isLog =
      kind === 'device'
        ? name === 'W' || (name === 'id' && !isSigned)
        : !!range &&
          range[0] > 0 &&
          kind !== 'node' &&
          !isVoltageIn(this.circuit, id.slice('p:'.length));
    const node = this.#all.nodes.get(kind === 'node' ? id.slice(2) : '');
    const own =
      range ??
      (kind === 'node'
        ? this.known.nodeRange(node?.kind === 'gates')
        : kind === 'device' && name === 'W'
          ? WIDTHS
          : kind === 'device' && name === 'id'
            ? this.#currents(id, isSigned)
            : (this.#inTable(id) ?? stop(`${id} has no range`)));
    const [low, high] = isLog
      ? own.map((x) => PER_LOG * Math.log(x))
      : kind === 'node'
        ? this.#withFollowers(id, own)
        : own;
    const at = this.#values.push({ low, high, group: 0, isLog }) - 1;
    this.#places.set(id, at);
    return at;
  }

  /** The range of a node voltage in which each node that follows from it alone has a voltage that it can have. */
  #withFollowers(id: string, own: Range): Range {
    let [low, high] = own;
    for (const [w, form] of this.#lines) {
      const by = form.get(id);
      if (!by || !w.startsWith('n:') || form.size > (form.has('') ? 2 : 1)) continue;
      const isGate = this.#all.nodes.get(w.slice('n:'.length))?.kind === 'gates';
      const ends = this.known.nodeRange(isGate).map((v) => (v - (form.get('') ?? 0)) / by);
      low = Math.max(low, Math.min(...ends));
      high = Math.min(high, Math.max(...ends));
    }
    return [low, high];
  }

  /** The range of a drain current that nothing else limits. */
  #currents(id: string, isSigned: boolean): Range {
    const [lowest, highest] = CURRENTS;
    const [least, most] = this.known.currentIn?.(id) ?? [-Infinity, Infinity];
    return [Math.max(isSigned ? -highest : lowest, least), Math.min(highest, most)];
  }

  /** The voltages of a transistor that its table holds. */
  #inTable(id: string): Range | undefined {
    const { kind, path, name } = partsOf(id);
    const table = kind === 'device' ? this.circuit.levels.get(path)?.table : undefined;
    const values = table?.grid.axes.find((a) => a.name === name)?.values;
    return values?.length ? [Math.min(...values), Math.max(...values)] : undefined;
  }

  /** The logarithm of a value that is looked for by it. */
  #isLog(id: string): boolean {
    return !this.#lines.has(id) && this.#values[this.#placeOf(id)].isLog;
  }

  /** The value of an unknown as a relation names it. */
  #read(id: string, r: Reading): Tilted {
    const { id: own, sign } = this.#ofHalf(id);
    const at = this.#value(own, r);
    return sign < 0 ? minus(at) : at;
  }

  /** The value of an unknown, or its logarithm, by what gives it. */
  #value(id: string, r: Reading): Tilted {
    let at = r.known.get(id);
    if (!at) r.known.set(id, (at = this.#make(id, r)));
    return at;
  }
  #make(id: string, r: Reading): Tilted {
    const v = this.known.numberOf(id);
    if (v !== undefined) return pointSpan(v);
    const line = this.#lines.get(id);
    if (line) return this.#poly(line, r);
    const given = this.#given.get(id);
    if (given && !given.isLog) return given.of(r);
    if (given?.line && r.isClamped) return given.line(r);
    if (given || this.#logs.has(id) || this.#isLog(id)) return exp(this.#ln(id, r));
    return this.#own(id, r);
  }

  /** A value to find in its present range. */
  #own(id: string, r: Reading): Tilted {
    const at = this.#placeOf(id);
    const isLog = this.#isLog(id);
    const by = isLog ? 1 / PER_LOG : 1;
    const slope = r.isSloped ? new Array<number>(2 * at + 2).fill(0) : [];
    if (r.isSloped) [slope[2 * at], slope[2 * at + 1]] = [by, by];
    return { value: [r.low[at] * by, r.high[at] * by], slope };
  }

  /** The logarithm of an unknown. */
  #ln(id: string, r: Reading): Tilted {
    const key = `ln ${id}`;
    let at = r.known.get(key);
    if (at) return at;
    const v = this.known.numberOf(id);
    const logs = this.#logs.get(id);
    const given = this.#given.get(id);
    if (v !== undefined) at = pointSpan(Math.log(v));
    else if (logs) at = this.#lnOf(logs, r);
    else if (given?.isLog) at = given.of(r);
    else if (given || this.#lines.has(id)) at = ln(this.#value(id, r));
    else if (this.#isLog(id)) at = this.#own(id, r);
    else at = ln(this.#own(id, r));
    r.known.set(key, at);
    return at;
  }

  #lnOf({ k, of }: Logs, r: Reading): Tilted {
    return [...of].reduce<Tilted>(
      (all, [id, n]) => sum(all, product(this.#ln(id, r), pointSpan(n) as Tilted)),
      pointSpan(k),
    );
  }

  /** A product of powers. A current from a table stays a straight line in it, because close to a V_DS of zero its
   *  logarithm is none. */
  #ofLogs(logs: Logs, r: Reading): Tilted {
    const [id] = [...logs.of].find(([x, n]) => n === 1 && this.#given.get(x)?.line) ?? [];
    if (id === undefined || !r.isClamped) return exp(this.#lnOf(logs, r));
    return product(this.#value(id, r), exp(this.#lnOf(addLogs(logs, logsOf(id), -1), r)));
  }

  /** Whether an unknown is found by its logarithm. */
  #hasLog(id: string): boolean {
    return (
      this.#logs.has(id) ||
      !!this.#given.get(id)?.isLog ||
      (!this.#lines.has(id) &&
        !this.#given.has(id) &&
        this.known.numberOf(id) === undefined &&
        this.#isLog(id))
    );
  }

  #poly(form: Poly, r: Reading): Tilted {
    let all: Tilted = pointSpan(form.get('') ?? 0);
    for (const [m, c] of form) if (m !== '') all = sum(all, this.#monomial(m, c, r));
    return all;
  }
  #monomial(m: string, c: number, r: Reading): Tilted {
    const factors = factorsOf(m);
    const isCurrent = factors.length === 1 && !!this.#given.get(m)?.line;
    if (!isCurrent && factors.every((id) => this.#hasLog(id))) {
      const logs = factors.reduce((all, id) => addLogs(all, this.#powers(logsOf(id))), {
        k: Math.log(Math.abs(c)),
        of: new Map(),
      } as Logs);
      const at = exp(this.#lnOf(logs, r));
      return c < 0 ? minus(at) : at;
    }
    return factors.reduce<Tilted>((all, id) => product(all, this.#value(id, r)), pointSpan(c));
  }

  #expression({ expr, at, binds }: Pick<Said, 'expr' | 'at' | 'binds'>, r: Reading): Tilted {
    const scalars = this.circuit.levels.get(at)?.scalars ?? {};
    const read = (name: string): Tilted | undefined => {
      if (Object.hasOwn(binds, name)) return this.#read(binds[name], r);
      return Object.hasOwn(scalars, name) ? pointSpan(scalars[name]) : undefined;
    };
    return spanOf(parse(expr) as ExprNode, read, true);
  }

  #logOf(id: string): Logs {
    const v = this.known.numberOf(id);
    if (v !== undefined) return { k: Math.log(v), of: new Map() };
    // A current that is a number times another one is a product too.
    const [by, ...more] = this.#lines.get(id) ?? [];
    return (by && !more.length && by[1] > 0 && powersOf(...by)) || logsOf(id);
  }

  // --- the terms of the conditions -------------------------------------------------------------------

  #termOf(key: string, made: () => Term): number {
    const known = this.#termAt.get(key);
    if (known !== undefined) return known;
    const at = this.#terms.push(made()) - 1;
    this.#termAt.set(key, at);
    return at;
  }

  /** The places of the values to find behind some unknowns. */
  #placesBehind(ids: Iterable<string>): number[] {
    const isOpen = (id: string): boolean =>
      this.known.numberOf(id) === undefined &&
      !this.#lines.has(id) &&
      !this.#logs.has(id) &&
      !this.#given.has(id);
    return [...this.#rootsOf(ids)].filter(isOpen).map((id) => this.#placeOf(id));
  }

  /** A term that is read as a whole. */
  #general(key: string, ids: Iterable<string>, of: (r: Reading) => Tilted): number {
    return this.#termOf(key, () => this.#termFrom(ids, of));
  }
  #termFrom(ids: Iterable<string>, of: (r: Reading) => Tilted): Term {
    const reads = [...new Set(this.#placesBehind(ids))].sort((a, b) => a - b);
    const over = (r: Reading) => {
      try {
        return { at: of(r), isSloped: !r.lacksSlope };
      } catch (e) {
        // Where a quotient can be anything, or an expression jumps, this says nothing.
        if (e instanceof NoSpan) {
          const reason = e.reason as SpanReason;
          if (reason.kind === 'no-rule' && !this.#isWritten)
            stop(`no rule for ${reason.expr}`, reason.expr);
          return undefined;
        }
        if (e instanceof NoValue) return 'none';
        throw e;
      }
    };
    return {
      reads,
      limits: (low, high, out) => {
        const all = over(this.#reading(low, high));
        const [a, b] = all === 'none' ? [Infinity, -Infinity] : (all?.at.value ?? [NaN, NaN]);
        [out.low, out.high] = Number.isNaN(a) || Number.isNaN(b) ? [-Infinity, Infinity] : [a, b];
      },
      line: (low, high, out) => {
        const box = this.#reading(low, high, true);
        const all = over(box);
        if (all === 'none' || !all?.isSloped) return false;
        const middle = low.map((x, i) => (x + high[i]) / 2);
        const there = over(this.#reading(middle, middle, false, true, box));
        if (there === 'none' || !there) return false;
        [out[0], out[1]] = there.at.value;
        reads.forEach((x, i) => {
          out[2 * i + 2] = all.at.slope[2 * x] ?? 0;
          out[2 * i + 3] = all.at.slope[2 * x + 1] ?? 0;
        });
        return out[0] <= out[1] && out.every(Number.isFinite);
      },
    };
  }

  /** Adds a condition. Two unknowns can have the same term, and it is in the sum once then. */
  #add(sum: Sum): void {
    const once = (of: Terms): Terms => {
      const all = new Map<number, number>();
      for (const { term, times } of of) all.set(term, (all.get(term) ?? 0) + times);
      return [...all].flatMap(([term, times]) => (times ? [{ term, times }] : []));
    };
    this.#sums.push({
      terms: once(sum.terms),
      ...(sum.other ? { other: once(sum.other) } : {}),
    });
  }

  /** The number 1. */
  #one(): number {
    return this.#termOf('1', () => ({
      reads: [],
      limits: (_low, _high, out) => ([out.low, out.high] = [1, 1]) && undefined,
      line: (_low, _high, out) => {
        [out[0], out[1]] = [1, 1];
        return true;
      },
    }));
  }

  /** A value to find by itself, or its logarithm where that is what is found. */
  #alone(id: string): number {
    const x = this.#placeOf(id);
    const by = this.#isLog(id) ? 1 / PER_LOG : 1;
    return this.#termOf(`= ${id}`, () => ({
      reads: [x],
      limits: (low, high, out) => {
        out.low = by * low[x];
        out.high = by * high[x];
      },
      line: (low, high, out) => {
        out[0] = out[1] = (by * (low[x] + high[x])) / 2;
        out[2] = out[3] = by;
        return true;
      },
      inverse: (low, high, out) => {
        out.low = low / by;
        out.high = high / by;
      },
    }));
  }

  /** A power of a value whose logarithm is found. */
  #power(id: string, n: number): number {
    const x = this.#placeOf(id);
    const by = n / PER_LOG;
    return this.#termOf(`${id}^${n}`, () => ({
      reads: [x],
      limits: (low, high, out) => {
        const [a, b] = [Math.exp(by * low[x]), Math.exp(by * high[x])];
        out.low = Math.min(a, b);
        out.high = Math.max(a, b);
      },
      line: (low, high, out) => {
        const [a, b] = [by * Math.exp(by * low[x]), by * Math.exp(by * high[x])];
        out[0] = out[1] = Math.exp((by * (low[x] + high[x])) / 2);
        out[2] = Math.min(a, b);
        out[3] = Math.max(a, b);
        return true;
      },
      inverse: (low, high, out) => {
        const [a, b] = [low, high].map((y) => (y > 0 ? Math.log(y) : -Infinity) / by);
        out.low = by > 0 ? a : b;
        out.high = by > 0 ? b : a;
      },
    }));
  }

  #table(dev: Device): number {
    return this.#current(dev, true);
  }

  /** How a table is read for a transistor. Two that are read alike have the same current for each metre of width. */
  #asRead({ path, table, L, volts, by, either }: Device): string {
    let at = this.#tables.indexOf(table);
    if (at < 0) at = this.#tables.push(table) - 1;
    const { polarity, diode, bothWays, ...line } = this.circuit.levels.get(path)!.line!;
    const isSwitched = waysOf(line as never).switch;
    const forms = volts.map((form) => [...form].sort(([a], [b]) => (a < b ? -1 : 1)));
    return JSON.stringify([
      at,
      L,
      polarity,
      diode,
      bothWays,
      by,
      !!either,
      isSwitched ? path : '',
      forms,
    ]);
  }
  readonly #tables: DeviceTable[] = [];

  /** The current of a transistor for each metre of its width, as its table gives it. */
  #density(dev: Device): number {
    return this.#current(dev, false);
  }

  /** The current of a transistor for each metre of its width, or its logarithm. Most of the work of a search is here. So
   *  it is read from the ranges of the voltages, without the steps between, where these are straight lines of the values
   *  to find. */
  #current(dev: Device, isLog: boolean): number {
    const key = `${isLog ? 'ln id' : 'J'} ${this.#asRead(dev)}`;
    const general = (): Term =>
      this.#termFrom(this.#readsOf(dev.volts), (r) =>
        isLog ? this.#spans.lnCurrent(dev, r) : this.#spans.density(dev, r),
      );
    const straightOf = (forms: readonly Poly[]): readonly Straight[] | undefined => {
      const all = forms.map((form) => this.#straight(form));
      return all.every((x) => x !== undefined) ? all : undefined;
    };
    const [v, turned, middle] = [0, 1, 2].map(() => new Float64Array(6));
    const [ranges, there] = [sloping(), sloping()];
    let lines: readonly Straight[] | undefined;
    let exchanged: readonly Straight[] | undefined;
    const isStraight = (): boolean => {
      if (!this.#isComplete) return false;
      lines ??= straightOf(dev.volts);
      if (dev.either) exchanged ??= straightOf(dev.either.volts);
      return !!lines && (!dev.either || !!exchanged);
    };
    return this.#termOf(key, () => {
      const term = general();
      const { reads } = term;
      return {
        reads,
        limits: (low, high, out) => {
          if (!isStraight()) return term.limits(low, high, out);
          voltsOver(lines!, low, high, v);
          if (exchanged) voltsOver(exchanged, low, high, turned);
          this.#spans.current(dev, v, exchanged && turned, out);
          if (!(out.low <= out.high)) [out.low, out.high] = [Infinity, -Infinity];
          else if (isLog) [out.low, out.high] = [Math.log(out.low), Math.log(out.high)];
        },
        line: (low, high, out) => {
          if (!isStraight()) return term.line(low, high, out);
          voltsOver(lines!, low, high, v);
          // Where the drain can be below the source, both ways count.
          if (dev.either && !(v[0] > 0)) return term.line(low, high, out);
          for (let i = 0; i < 6; i += 2) middle[i] = middle[i + 1] = (v[i] + v[i + 1]) / 2;
          if (!this.#spans.line(dev, v, v, { isLog, hasSlopes: true }, ranges)) return false;
          if (!this.#spans.line(dev, middle, v, { isLog, hasSlopes: false }, there)) return false;
          out.fill(0);
          [out[0], out[1]] = there;
          for (let a = 0; a < 3; a++)
            for (const { place, by } of lines![a].of) {
              const i = 2 * reads.indexOf(place) + 2;
              const [p, q] = [by * ranges[2 + 2 * a], by * ranges[3 + 2 * a]];
              out[i] += Math.min(p, q);
              out[i + 1] += Math.max(p, q);
            }
          return out[0] <= out[1] && out.every(Number.isFinite);
        },
      };
    });
  }

  /** That the current for each metre of width is what the table gives. */
  #plain(dev: Device, logs: Logs): Pick<Sum, 'other'> {
    const ids = [...logs.of.keys()];
    const ratio = this.#general(`id_w ${dev.path}`, ids, (r) => this.#ofLogs(logs, r));
    return {
      other: [
        { term: ratio, times: 1 },
        { term: this.#density(dev), times: -1 },
      ],
    };
  }

  #lnTerms(logs: Logs): Sum['terms'] {
    // The current of a transistor of known width is what its table gives.
    const sized = [...logs.of].map(([id, times]) => ({ times, ...this.#sizedAt(id) }));
    const k = sized.reduce((all, { times, W }) => all + (W ? times * Math.log(W) : 0), logs.k);
    return [
      ...(k ? [{ term: this.#one(), times: k }] : []),
      ...[...logs.of].map(([id, times], i) => {
        const { dev } = sized[i];
        if (dev && !dev.either) return { term: this.#table(dev), times };
        const isOwn = !this.#given.has(id) && this.#isLog(id);
        const term = isOwn
          ? this.#alone(id)
          : this.#general(`ln ${id}`, [id], (r) => this.#ln(id, r));
        return { term, times };
      }),
    ];
  }

  /** The transistor whose current an unknown is, where its width is known and a table gives the current. */
  #sizedAt(id: string): { readonly dev: Device; readonly W: number } | undefined {
    const [, path] = /^d:(.*?)id$/.exec(id) ?? [];
    const dev = path !== undefined && this.#given.has(id) ? this.#devices.get(path) : undefined;
    const W = this.known.numberOf(`d:${path}W`);
    return dev && W !== undefined ? { dev, W } : undefined;
  }

  #polyTerms(form: Poly): Sum['terms'] {
    return [...form].map(([m, c]) => {
      if (m === '') return { term: this.#one(), times: c };
      const factors = factorsOf(m);
      const [one] = factors;
      const own = factors.length === 1 ? this.#sizedAt(one) : undefined;
      if (own) return { term: this.#density(own.dev), times: c * own.W };
      if (factors.every((id) => this.#hasLog(id))) {
        const logs = factors.reduce((all, id) => addLogs(all, this.#powers(logsOf(id))), {
          k: 0,
          of: new Map(),
        } as Logs);
        const of = [...logs.of];
        const times = c * Math.exp(logs.k);
        if (!of.length) return { term: this.#one(), times };
        const [[id, power]] = of;
        if (of.length === 1) {
          // The same current in two sums has to be one term, so that it cancels between them.
          const same = power === 1 ? this.#sizedAt(id) : undefined;
          if (same) return { term: this.#density(same.dev), times: times * same.W };
          if (!this.#given.has(id) && this.#isLog(id))
            return { term: this.#power(id, power), times };
        }
      } else if (factors.length === 1) {
        const [id] = factors;
        if (!this.#lines.has(id) && !this.#given.has(id))
          return { term: this.#alone(id), times: c };
      }
      return { term: this.#general(m, factors, (r) => this.#monomial(m, 1, r)), times: c };
    });
  }
}

/** What writes a relation as a sum. */
interface Written {
  readonly id: string;
  /** The transistor whose current it is that the table gives. */
  readonly dev?: Device;
  readonly write: () => void;
}

/** That a product of currents for each metre of width, each to a power, is what the tables give. */
interface Densities {
  readonly id: string;
  readonly logs: Logs;
  readonly of: readonly (readonly [dev: Device, power: number])[];
}

/** The most groups of nodes whose currents are added up. Fewer of them remove less, and never too much. */
const MOST_GROUPS = 200;

/** The sums over each group of two or more of some sums, the smallest groups first. Two sums are in one group where both
 *  read one current. It cancels between them, so the limits of the group are closer than theirs. Such a sum removes
 *  ranges that are too wide for the slopes of the tables. */
function aroundGroups(sums: readonly Terms[]): Sum[] {
  const by = sums.map((sum) => new Map(sum.map(({ term, times }) => [term, times])));
  /** How often the sum `b` counts so that a term of `a` cancels in the two together. */
  const cancels = (a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>): number => {
    for (const [term, times] of a)
      if (Math.abs(times) === Math.abs(b.get(term) ?? 0)) return -times / b.get(term)!;
    return 0;
  };
  const beside = by.map((a) => by.flatMap((b, j) => (a !== b && cancels(a, b) ? [j] : [])));
  const seen = new Set<string>();
  const out: Sum[] = [];
  let last = by.map((sum, i) => ({ of: [i], sum }));
  while (last.length && out.length < MOST_GROUPS) {
    const next: typeof last = [];
    for (const { of, sum } of last)
      for (const j of new Set(of.flatMap((i) => beside[i]))) {
        const more = [...of, j].sort((a, b) => a - b);
        const k = cancels(sum, by[j]);
        if (!k || of.includes(j) || seen.has(more.join())) continue;
        seen.add(more.join());
        const all = new Map(sum);
        for (const [term, times] of by[j]) {
          const now = (all.get(term) ?? 0) + k * times;
          if (now) all.set(term, now);
          else all.delete(term);
        }
        next.push({ of: more, sum: all });
      }
    out.push(
      ...next.map(({ sum }) => ({ terms: [...sum].map(([term, times]) => ({ term, times })) })),
    );
    last = next;
  }
  return out.slice(0, MOST_GROUPS);
}

/** The place of a sum that follows from the ones before it, or -1. It is zero wherever they are. */
function dependentIn(sums: readonly Terms[]): number {
  const kept: { readonly lead: number; readonly row: ReadonlyMap<number, number> }[] = [];
  return sums.findIndex((sum) => {
    const row = new Map(sum.map(({ term, times }) => [term, times]));
    const sizes = new Map(sum.map(({ term, times }) => [term, Math.abs(times)]));
    for (const { lead, row: by } of kept) {
      const times = (row.get(lead) ?? 0) / by.get(lead)!;
      if (!times) continue;
      for (const [term, x] of by) {
        const [now, off] = [row.get(term) ?? 0, times * x];
        sizes.set(term, Math.max(sizes.get(term) ?? 0, Math.abs(off)));
        row.set(term, now - off);
      }
      row.delete(lead);
    }
    for (const [term, x] of row) if (Math.abs(x) <= FOUND_TO * sizes.get(term)!) row.delete(term);
    const [lead] = [...row.keys()].sort((a, b) => Math.abs(row.get(b)!) - Math.abs(row.get(a)!));
    if (lead === undefined) return true;
    kept.push({ lead, row });
    return false;
  });
}

/** A relation with the unknowns in it that have no number. */
interface Open {
  readonly id: string;
  readonly reads: readonly string[];
  readonly r: Relation;
}

/** A relation with its form, without the values that are taken out. */
interface Row {
  readonly r: Relation;
  readonly form: Poly | undefined;
}

const isOpaque = (factor: string): boolean => /[(~]/.test(factor.replace(/V\(\w+\)$/, ''));
const hasOpaque = (form: Poly): boolean => [...form.keys()].flatMap(factorsOf).some(isOpaque);
const isSumOfUnknowns = (form: Poly | undefined): boolean =>
  !!form &&
  !hasOpaque(form) &&
  [...form.keys()].every((m) => m === '' || factorsOf(m).length === 1);

/** What a voltage source says of its nodes: the voltage between them, without its value. */
const nodesIn = (form: Poly): Poly =>
  new Map([...form].filter(([x]) => partsOf(x).kind === 'node'));

/** A product as a line of logarithms, or undefined where a factor is no unknown. */
function powersOf(m: string, c: number): Logs | undefined {
  const factors = factorsOf(m);
  if (factors.some(isOpaque)) return undefined;
  return factors.reduce((all, id) => addLogs(all, logsOf(id)), {
    k: Math.log(c),
    of: new Map(),
  } as Logs);
}
