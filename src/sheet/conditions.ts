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

import { thermalScalars } from '../constants';
import { derivedForm, metaScalars, tableHolds } from '../derive';
import { parse, type ExprNode } from '../expr';
import { BASE_KEYS, PER_WIDTH_KEYS } from '../namespace';
import type { DeviceTable } from '../types';
import { asStated, type Circuit } from './circuit';
import { currentLimits, currentOver, readAs } from './currentspan';
import type { Limits, OpenValue, Problem, Sum, Term, Terms } from './cut';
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
import { flowsEitherWay, isSwitch, type LinedSheet } from './lines';
import { partsOf } from './meaning';
import { axisDirection } from './forms';
import { placedBy } from './transistor';
import { capacitanceOver } from './capacitance';
import { Relations, type Relation, type Said } from './relations';
import {
  NoSpan,
  hull,
  minus,
  pointSpan,
  product,
  spanOf,
  sum,
  times,
  type Range,
  type SpanReason,
  type Tilted,
} from './span';
import { lengthTable, sloping, type LengthTable, type Volts3 } from './tablelines';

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
  /** For a proof that there is no solution. The limits of every column then hold over whole ranges. */
  readonly proof?: {
    /** Outside its table, a transistor can have any current that follows from the table. If not, it has none there. */
    readonly hasOutside: boolean;
    /** Everything that a table gives takes in its estimated error. */
    readonly hasError: boolean;
  };
}

export interface Conditions {
  readonly problem: Problem;
  /** The unknowns that the search finds, in the order of its values. */
  readonly names: readonly string[];
  /** The transistors whose tables are read. */
  readonly devices: readonly ConditionDevice[];
  /** The value of an unknown at a solution. */
  readonly valueAt: (id: string, at: Float64Array) => number;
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

/** The range of a W [m] and of a drain current [A] that the sheet doesn't limit. */
export const WIDTHS: Range = [1e-9, 1];
const CURRENTS: Range = [1e-16, 10];

/** The largest gm/ID that a transistor can have at any voltages [1/V]: q/kT, because its current rises with V_GS at most
 *  as fast as the density of carriers over a barrier. Nothing is known of it where the table states no temperature. */
const mostGmId = ({ meta }: DeviceTable): number =>
  meta.temp === undefined || meta.filled?.includes('temp')
    ? Infinity
    : 1 / thermalScalars(meta.temp).UT;

/** A coefficient below this part of the largest one of its row is what rounding leaves of zero. */
const ROUNDING = 1e-9;

/** Two products that differ by less than this part are the same, and so are two voltages this close [V]. A value that is
 *  already found is this exact. */
const FOUND_TO = 1e-5;

const VOLTAGES: ReadonlySet<string> = new Set(['vgs', 'vds', 'vsb']);
/** The curve on which each quantity places the operating point of a transistor, and how often it counts. */
const SELECTORS: Readonly<Record<string, readonly [curve: string, times: number]>> = {
  gm_id: ['gm/id', 1],
  vstar: ['id/gm', 2],
  ft: ['gm/cgg', 1 / (2 * Math.PI)],
  gm_gds: ['gm/gds', 1],
  av0: ['gm/gds', 1],
};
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

/** A transistor of the group, with its voltages as straight lines of node voltages. */
interface Device {
  readonly path: string;
  /** The quantity whose curve places the operating point, where it is none of the voltages (SELECTORS). */
  readonly by: string | undefined;
  readonly at: LengthTable;
  readonly current: (v: Volts3, out: Limits) => void;
  readonly table: DeviceTable;
  readonly L: number;
  /** V_DS, V_SB and V_GS. */
  readonly volts: readonly Poly[];
  readonly W0: number;
  /** For a transistor whose current can flow both ways. */
  readonly either?: {
    /** The current for each metre of width, which is negative where it flows against the drawing. */
    readonly current: (v: Volts3, out: Limits) => void;
    /** The three voltages with the drain and the source exchanged. */
    readonly volts: readonly Poly[];
    /** The V_GS below which its current is not that of the table. */
    readonly lowest: number;
  };
}

/** One reading of the values: the ranges that they have, and what was calculated in them. */
interface Reading {
  readonly low: Float64Array;
  readonly high: Float64Array;
  readonly known: Map<string, Tilted>;
  /** Whether a slope is asked for. */
  readonly isSloped: boolean;
  /** Each voltage past an end of a table counts as that end (LengthTable.clamped). */
  readonly isClamped: boolean;
  /** A table was read over a range that is too wide for its slopes, or where nothing shows its error. */
  lacksSlope: boolean;
  /** The ranges that the error of the tables is taken over, where they are not its own. */
  readonly around?: Reading;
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

/** Thrown where a term has no value for any of the present values, as outside a table. */
class NoValue extends Error {}
class NotWritten extends Error {}
/** Thrown with the id of a relation that the others already hold in it. */
class SaysNothing extends Error {}
const stop = (why: string): never => {
  throw new NotWritten(why);
};

const RELATIONS = new WeakMap<LinedSheet, Relations>();
function relationsIn({ top }: Circuit): Relations {
  const sheet = asStated(top.at as LinedSheet);
  let all = RELATIONS.get(sheet);
  if (!all) RELATIONS.set(sheet, (all = new Relations(sheet)));
  return all;
}

/** The conditions on the unknowns `asked`, with everything that they depend on. Undefined where one of them does not
 *  follow from the sheet, or where a relation of them can't be written. */
export function conditionsOf(
  circuit: Circuit,
  asked: readonly string[],
  known: Known,
): Conditions | { readonly why: string } {
  // A relation can say nothing new where some values are already found. The others are then matched again without it.
  const without = new Set(known.without);
  for (;;)
    try {
      return new Writer(circuit, asked, known, without).conditions();
    } catch (e) {
      if (e instanceof SaysNothing) without.add(e.message);
      else if (e instanceof NotWritten) return { why: e.message };
      else throw e;
    }
}

class Writer {
  readonly #all: Relations;
  readonly known: Known;
  readonly #numbers = new Map<string, number | undefined>();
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

  constructor(
    readonly circuit: Circuit,
    readonly asked: readonly string[],
    known: Known,
    readonly without: ReadonlySet<string>,
  ) {
    this.known = known;
    this.#all = relationsIn(circuit);
    const { numberOf } = known;
    this.known = {
      ...known,
      numberOf: (id) => {
        if (!this.#numbers.has(id)) this.#numbers.set(id, numberOf(id));
        return this.#numbers.get(id);
      },
    };
    this.#fillNumbers();
  }

  /** Gives a number to each unknown that a statement of the sheet gives from numbers alone, such as the length of a
   *  second copy of a transistor. */
  #fillNumbers(): void {
    const { laws, algebra, statements } = this.#all;
    const open = new Set(
      [...laws, ...algebra, ...statements].filter(({ said, gives }) => said?.length === 1 && gives),
    );
    for (let before = -1; before !== open.size;) {
      before = open.size;
      for (const r of open) {
        const unknown = this.#unknownIn(r);
        if (unknown.length > 1 || (unknown.length && unknown[0] !== r.gives![0])) continue;
        open.delete(r);
        if (!unknown.length || r.across || this.known.isOut(unknown[0])) continue;
        const v = constantOf(this.#said(r.said![0]));
        if (v !== undefined) this.#numbers.set(unknown[0], v);
      }
    }
  }

  conditions(): Conditions {
    const left = this.#withoutProducts(this.#withoutVoltages(this.#needed()));
    const open = this.#withoutGiven(left);
    const ids = this.#write(open);
    const nothing = dependentIn(this.#sums.map((sum) => sum.terms));
    if (nothing >= 0) throw new SaysNothing(ids[nothing]);
    const { values, terms, sums } = { values: this.#values, terms: this.#terms, sums: this.#sums };
    // A term that can't be read at all says so here, and not in the middle of a search.
    const whole = [values.map((v) => v.low), values.map((v) => v.high)].map((of) =>
      Float64Array.from(of),
    );
    for (const { limits } of terms) limits(whole[0], whole[1], { low: 0, high: 0 });
    this.#isWritten = true;
    const reads = sums.map((s) => [...new Set(s.terms.flatMap(({ term }) => terms[term].reads))]);
    const { matching, components } = decomposeGraph({
      unknowns: values.map((_, i) => `${i}`),
      relations: reads.map((of, i) => ({ id: `${i}`, reads: of.map(String) })),
    });
    const group = new Map(components.flatMap((of, g) => of.map((x) => [Number(x), g])));
    return {
      problem: {
        values: values.map((v, i) => ({
          low: v.low,
          high: v.high,
          group: (v.isLog ? values.length : 0) + (group.get(i) ?? values.length),
        })),
        terms,
        sums,
        setBy: values.map((_, i) => Number(matching.get(`${i}`) ?? -1)),
      },
      names: [...this.#places.keys()],
      devices: [...this.#devices.values()].map((dev) => ({
        ...{ path: dev.path, table: dev.table, L: dev.L },
        voltsAt: (at) => {
          const v = this.#volts(dev, this.#reading(at, at));
          return [(v[0] + v[1]) / 2, (v[2] + v[3]) / 2, (v[4] + v[5]) / 2];
        },
      })),
      valueAt: (id, at) => {
        const [lo, hi] = this.#value(id, this.#reading(at, at)).value;
        return (lo + hi) / 2;
      },
    };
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
    for (const { write } of others) write();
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
    return [...new Set(all)].filter((x) => this.known.numberOf(x) === undefined);
  }

  /** The relations that the asked values follow from. */
  #needed(): Relation[] {
    const { laws, algebra, statements, known, absent, unread } = this.#all;
    const all = [...laws, ...algebra, ...statements, ...known].filter(
      ({ id }) => !absent.has(id) && !unread.has(id) && !this.without.has(id),
    );
    const open = all.flatMap((r) => {
      const reads = this.#unknownIn(r);
      return reads.length && !reads.some(this.known.isOut) ? [{ id: r.id, reads, r }] : [];
    });
    const unknowns = [...new Set([...this.asked, ...open.flatMap(({ reads }) => reads)])];
    const isUnder = ({ under }: Decomposition): boolean =>
      this.asked.some((id) => under.includes(id));
    let parts = decomposeGraph({ unknowns, relations: open });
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
    return [...needed].flatMap((id) =>
      this.#free.has(id) ? [] : [byId.get(matching.get(id)!)!.r],
    );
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
    const v = this.known.numberOf(id);
    return v === undefined ? atomPoly(id) : constPoly(v);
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
      const own = this.#value(gives![0], at);
      return [this.#poly(replaced(across, by), at), product(own, right)];
    }
    if (b) return [this.#expression(a, at), right];
    return [
      gives ? this.#value(gives[0], at) : this.#poly(replaced(nodesIn(form!), by), at),
      right,
    ];
  }

  // --- voltages and the currents of sources ---------------------------------------------------------

  /** Takes out each voltage that follows from others, and each current of a voltage source. What is left are the other
   *  relations, each with its form. */
  #withoutVoltages(relations: readonly Relation[]): readonly Row[] {
    let rows = relations.map((r): Row => ({ r, form: this.#formOf(r) }));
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
      this.asked.includes(id) || this.known.rangeOf(id) ? 3 : kinds(id).kind === 'node' ? 2 : 1;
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
    // The current of a voltage source is what one of its nodes needs.
    const isSource = (id: string): boolean => kinds(id).kind === 'component';
    for (;;) {
      const at = rows.find(
        ({ r, form }) => r.node !== undefined && [...(form?.keys() ?? [])].some(isSource),
      );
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
        const v = read === 'id' ? this.#lnCurrent(dev, at) : ln(this.#quantity(dev, read, at));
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
      if (table?.[3] === 'vstar' && this.#placing(table[2]) !== 'vstar') {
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
        const of = productIn(row);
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
    // Two conditions that read the same current limit each other through it where it is a value to find.
    const isShared = (id: string): boolean =>
      rows.filter(
        ({ r }) =>
          r.id !== `t:${id}` &&
          this.#unknownIn(r).some((x) => x === id || this.#logs.get(x)?.of.has(id)),
      ).length > 1;
    const waiting: Row[] = [];
    // The current of each transistor comes first.
    const inOrder = [...rows].sort(
      (a, b) => Number(b.r.id.endsWith('.id')) - Number(a.r.id.endsWith('.id')),
    );
    for (const row of inOrder) {
      const { r } = row;
      const [, of, name] = /^t:d:(.*?)(\w+)$/.exec(r.id) ?? [];
      if (of === undefined) {
        waiting.push(row);
        continue;
      }
      const id = r.id.slice(2);
      const W = `d:${of}W`;
      const dev = this.#device(of);
      const isProduct = name === 'gm' || name === 'id_w' || name === 'vstar';
      if (isProduct && !dev.either && this.#placing(of) !== name)
        return stop(`${r.id} is no product`);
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
            of: (r) => sum(this.#lnCurrent(dev, r), this.#ln(W, r)),
            line: (r) => product(this.#column(dev, 'id', r), pointSpan(size) as Tilted),
          });
          continue;
        }
        const write = (): void =>
          this.#addDensities({ logs: this.#densityOf(dev), of: [[dev, 1]] });
        conditions.push({ id: r.id, dev, write });
        continue;
      }
      const read = (r: Reading): Tilted => this.#quantity(dev, name, r);
      const reads = [
        ...this.#readsOf(dev.volts),
        ...(PER_WIDTH_KEYS.has(name) || !isIntrinsic(name) ? [W] : []),
        ...(isIntrinsic(name) || BASE_KEYS.has(name) || dev.either ? [] : [`d:${of}id`]),
      ];
      const isColumn =
        !dev.either && PER_WIDTH_KEYS.has(name) && dev.table.grid.quantities.has(name);
      const given = { reads, of: read, ...(isColumn ? { column: [dev, name] as const } : {}) };
      if (this.known.numberOf(id) === undefined && !isTaken(id)) {
        this.#given.set(id, given);
        continue;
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
    }
    // A value that an expression gives needs no search, except where the expression reads that value again.
    for (const { r, form } of waiting) {
      const [id] = r.gives ?? [];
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
          continue;
        }
      }
      if (r.parts) return stop(`the capacitance ${id} depends on itself`);
      conditions.push({ id: r.id, write: () => this.#condition(r, form) });
    }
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
    const term = this.#general(`ln ${name} ${dev.path}`, this.#readsOf(dev.volts), (r) =>
      ln(product(this.#column(dev, name, r), pointSpan(sign) as Tilted)),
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
      // The quotient of two positive values is closer to a straight line than their difference.
      return left.value[0] > 0 && right.value[0] > 0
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

  /** The quantity on whose own curve the sheet places the operating point of a transistor, or undefined where it reads
   *  the table at its voltages, or by its current or its gm for each metre of width. */
  #placing(path: string): string | undefined {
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
    const by = placedBy({ states: this.#states.get(path) ?? new Map() })?.quantity;
    return by !== undefined && Object.hasOwn(SELECTORS, by) ? by : undefined;
  }

  /** Whether the current of a transistor can flow both ways. A proof takes this of each one whose current is not shown
   *  to flow as its line draws it, or to be zero. */
  #isEither(path: string): boolean {
    if (!this.known.proof) return flowsEitherWay(this.circuit.levels.get(path)?.line ?? {});
    const [least] = this.known.currentIn?.(`d:${path}id`) ?? [-Infinity];
    return least < 0;
  }

  #device(path: string): Device {
    let dev = this.#devices.get(path);
    if (dev) return dev;
    const { table, line } = this.circuit.levels.get(path) ?? {};
    const L = this.known.numberOf(`d:${path}L`);
    if (!table || !line || L === undefined || line.capacitor) return stop(`no table for ${path}`);
    const placed = [...this.#all.placed].find(([lv]) => lv.path === path)?.[1];
    const isDiode = placed ? placed.d === placed.g : line.diode === true;
    if (line.diode && placed && !isDiode) return stop(`${path} is read as a diode`);
    const polarity = line.polarity ?? 'n';
    const asked = readAs(polarity, { table, L, isChecked: false });
    const { proof } = this.known;
    const limitsBy = proof ? (proof.hasError ? 'with-error' : 'table') : 'in-table';
    const current = currentOver({ polarity, table, L, isDiode }, limitsBy);
    if (!asked || !current || !table.meta.W) return stop(`no signs for ${path}`);
    const volts = (['vds', 'vsb', 'vgs'] as const).map((q) => {
      const id = `d:${path}${q}`;
      return this.#replaced(scale(this.#atom(id), this.#signOf(id)));
    });
    const bySize = this.#isEither(path) ? this.#eitherWay(path, volts) : undefined;
    dev = {
      ...(bySize ? { either: bySize } : {}),
      path,
      by: this.#placing(path),
      at: lengthTable(table, L, asked.signs, isDiode),
      current,
      ...{ table, L, volts, W0: table.meta.W },
    };
    this.#devices.set(path, dev);
    return dev;
  }

  /** What a transistor of the voltages `volts` has besides, where its current can flow both ways. */
  #eitherWay(path: string, volts: readonly Poly[]): Device['either'] {
    const { table, line } = this.circuit.levels.get(path)!;
    const L = this.known.numberOf(`d:${path}L`)!;
    const polarity = line!.polarity ?? 'n';
    const isTurned = polarity === 'p';
    const { proof } = this.known;
    const limits = currentLimits({
      ...{
        polarity,
        table: table!,
        W: 1,
        L,
        limitsBy: proof ? (proof.hasError ? 'with-error' : 'table') : 'in-table',
      },
      ...{ isDiode: false, gateOnSource: false, bodyOnSource: false, bodyOnDrain: false },
      ...(isSwitch(line!) && line!.switchIs !== 'on' ? { switch: line! } : {}),
    });
    if (!limits) return stop(`no current for ${path}`);
    const [vds, vsb, vgs] = volts;
    const sized = (lo: number, hi: number, by: 1 | -1): Limits =>
      by > 0 ? { low: lo, high: hi } : { low: -hi, high: -lo };
    const way = isTurned ? -1 : 1;
    const gates = table!.grid.axes.find((a) => a.name === 'vgs')?.values ?? [0];
    return {
      // The source is at 0 V here.
      current: (v, out) => {
        const [d, g] = [sized(v[0], v[1], way), sized(v[4], v[5], way)];
        const b = sized(v[2], v[3], way > 0 ? -1 : 1);
        limits(d, g, { low: 0, high: 0 }, b, out);
      },
      volts: [scale(vds, -1), add(vsb, vds), add(vgs, vds, -1)],
      lowest: Math.min(...[gates[0], gates[gates.length - 1]].map(Math.abs)),
    };
  }

  /** The ranges of the three voltages of a transistor. One that can't conduct both ways has a V_DS that is not below
   *  zero. */
  #volts({ volts }: Pick<Device, 'volts'>, r: Reading): Volts3 {
    const out = new Float64Array(6);
    for (let a = 0; a < 3; a++) {
      const straight = this.#straight(volts[a]);
      const [lo, hi] = straight ? overStraight(straight, r) : this.#poly(volts[a], r).value;
      out[2 * a] = lo;
      out[2 * a + 1] = hi;
    }
    return out;
  }

  /** A form in the values to find alone, if it is one. The tables are read many times, so it is made once. */
  #straight(form: Poly): Straight | undefined {
    const known = this.#straights.get(form);
    if (known !== undefined || !this.#isWritten) return known ?? undefined;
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

  /** What a table gives along the three voltages, as a quantity along the values to find. */
  #along(
    { volts }: Pick<Device, 'volts'>,
    value: Range,
    slopes: Float64Array | undefined,
    r: Reading,
  ): Tilted {
    if (!r.isSloped) return { value, slope: [] };
    if (!slopes) {
      r.lacksSlope = true;
      return { value, slope: [] };
    }
    return volts.reduce<Tilted>(
      (all, form, a) => {
        const { slope } = this.#poly(form, r);
        return sum(all, {
          value: [0, 0],
          slope: product({ value: [slopes[2 + 2 * a], slopes[3 + 2 * a]], slope: [] } as Tilted, {
            value: [1, 1],
            slope,
          }).slope,
        });
      },
      { value, slope: [] },
    );
  }

  /** The logarithm of the current of a transistor for each metre of width. */
  #lnCurrent(dev: Device, r: Reading): Tilted {
    const v = this.#volts(dev, r);
    const ln = (x: number): number => Math.log(x / dev.W0);
    if (this.known.proof) this.#heldIn(dev, v);
    if (!r.isClamped) {
      const wide: Limits = { low: 0, high: 0 };
      dev.current(v, wide);
      if (!(wide.low <= wide.high)) throw new NoValue();
      return { value: [ln(wide.low), ln(wide.high)], slope: [] };
    }
    const out = sloping();
    const isKnown = dev.at.clamped('id', v, out, true) && out[0] > 0;
    const error = this.#errorOf(dev, 'id', r);
    const value: Range = [ln(out[0]) - error, ln(out[1]) + error];
    return this.#along(dev, value, isKnown ? out : undefined, r);
  }

  /** Takes the part of the voltages of a transistor that counts in a proof. Its current is above zero, and so is its
   *  V_DS. */
  #heldIn(dev: Device, v: Volts3): void {
    if (v[1] < 0) throw new NoValue();
    if (v[0] < 0) v[0] = 0;
    if (this.known.proof!.hasOutside || dev.at.reach(v) === 'inside') return;
    if (dev.at.reach(v) === 'outside') throw new NoValue();
    v.set(dev.at.toInside(v));
  }

  /** By how much the logarithm of a column can be off in a proof. The slopes say nothing where that is not known. */
  #errorOf(dev: Device, name: string, r: Reading): number {
    if (!this.known.proof?.hasError) return 0;
    const v = this.#volts(dev, r.around ?? r);
    if (v[0] < 0) v[0] = 0;
    const error = dev.at.errorOver(name, v);
    if (error === undefined) r.lacksSlope = true;
    return error ?? 0;
  }

  /** The current for each metre of width of a transistor that can conduct both ways. */
  #signedCurrent(dev: Device, r: Reading): Tilted {
    const at: Limits = { low: 0, high: 0 };
    dev.either!.current(this.#volts(dev, r), at);
    if (!(at.low <= at.high)) throw new NoValue();
    if (!r.isClamped) return { value: [at.low, at.high], slope: [] };
    const all = this.#bothWays(dev, r, (of, isTurned) => {
      const one = this.#column(of, 'id', r);
      return isTurned ? minus(one) : one;
    });
    return product(all, pointSpan(1 / dev.W0) as Tilted);
  }

  /** What a transistor has over all of its voltages, where its current can flow both ways. The operating point is the
   *  one with the drain and the source exchanged where V_DS is below zero. */
  #bothWays(dev: Device, r: Reading, read: (of: Device, isTurned: boolean) => Tilted): Tilted {
    const { either, ...own } = dev;
    const v = this.#volts(dev, r);
    const all: Tilted[] = [];
    if (v[1] >= 0) all.push(read(own, false));
    if (v[0] < 0) all.push(read({ ...own, volts: either!.volts }, true));
    // Below the lowest V_GS of its table, the current of a switch that is off is not that of the table.
    if (r.isSloped && v[4] < either!.lowest) r.lacksSlope = true;
    const [a, b] = all;
    if (!b) return a;
    return {
      value: hull(a.value, b.value),
      slope: Array.from({ length: Math.max(a.slope.length, b.slope.length) }, (_, i) =>
        (i % 2 ? Math.max : Math.min)(a.slope[i] ?? 0, b.slope[i] ?? 0),
      ),
    };
  }

  /** A column of the table of a transistor, or gm/ID. */
  #column(dev: Device, name: string, r: Reading): Tilted {
    if (dev.either) return this.#bothWays(dev, r, (of) => this.#column(of, name, r));
    const v = this.#volts(dev, r);
    const out = sloping();
    if (this.known.proof && !r.isClamped) return this.#columnWithError(dev, name, v, out);
    if (!r.isClamped) dev.at.limits(name, v, out);
    const isSloped = r.isClamped && dev.at.clamped(name, v, out);
    if (!(out[0] <= out[1])) throw new NoValue();
    const error = this.#errorOf(dev, name, r);
    const by: Range = [Math.exp(-error), Math.exp(error)];
    const slopes = out.slice();
    if (error)
      for (let i = 0; i < 8; i += 2) [slopes[i], slopes[i + 1]] = times([out[i], out[i + 1]], by);
    return this.#along(dev, [slopes[0], slopes[1]], isSloped ? slopes : undefined, r);
  }

  /** The limits of a column for a proof. */
  #columnWithError(dev: Device, name: string, v: Volts3, out: Float64Array): Tilted {
    const { at } = dev;
    this.#heldIn(dev, v);
    const error = at.errorOver(name, v);
    if (error === undefined) {
      const most = name === 'gm:id' ? mostGmId(dev.table) : Infinity;
      return { value: [at.isPositive(name, v) ? 0 : -Infinity, most], slope: [] };
    }
    at.limits(name, v, out);
    const by = this.known.proof!.hasError ? error : 0;
    return { value: times([out[0], out[1]], [Math.exp(-by), Math.exp(by)]), slope: [] };
  }

  /** A quantity of a transistor at its size. */
  #quantity(dev: Device, name: string, r: Reading): Tilted {
    if (name === dev.by) {
      const [curve, by] = SELECTORS[name];
      return product(this.#column(dev, curve, r), pointSpan(by) as Tilted);
    }
    if (name === 'gm_id') return this.#column(dev, 'gm:id', r);
    const holds = tableHolds(dev.table.grid, metaScalars(dev.table.meta));
    const scalars = metaScalars(dev.table.meta);
    const known = new Map<string, Tilted>();
    const read = (q: string): Tilted => {
      let at = known.get(q);
      if (at) return at;
      if (VOLTAGES.has(q)) at = this.#value(`d:${dev.path}${q}`, r);
      else if (q === 'gm_id') at = this.#column(dev, dev.by === q ? 'gm/id' : 'gm:id', r);
      else if (q === 'id' && dev.either)
        at = product(this.#value(`d:${dev.path}W`, r), this.#signedCurrent(dev, r));
      else if (q === 'id_w' && dev.either) at = this.#signedCurrent(dev, r);
      else if (q === 'id') at = exp(sum(this.#lnCurrent(dev, r), this.#ln(`d:${dev.path}W`, r)));
      else {
        const hasColumn = dev.table.grid.quantities.has(q);
        const form = hasColumn && BASE_KEYS.has(q) ? undefined : derivedForm(q, holds);
        if (form) at = spanOf<Tilted>(parse(form.compiled.src), read, true);
        else if (hasColumn) {
          at = this.#column(dev, q, r);
          if (PER_WIDTH_KEYS.has(q))
            at = product(
              at,
              product(this.#value(`d:${dev.path}W`, r), pointSpan(1 / dev.W0) as Tilted),
            );
        } else if (Object.hasOwn(scalars, q)) at = pointSpan(scalars[q]);
        else return stop(`${dev.path}${q} has no column`);
      }
      known.set(q, at);
      return at;
    };
    return read(name);
  }

  /** The capacitance of a node, as the calculation adds it up (Summand). */
  #capacitance(id: string, r: Reading): Tilted {
    const { sum: parts } =
      this.circuit.graph.relations.find((x) => x.sum && x.determines === id) ?? {};
    if (!parts) return stop(`nothing adds up to ${id}`);
    const of = parts.map(({ said, charge }) =>
      charge
        ? capacitanceOver(charge, (name) => this.#value(said.binds[name], r))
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
    const { kind, name } = partsOf(id);
    const range = this.known.rangeOf(id);
    const isLog =
      kind === 'device'
        ? name === 'W' || name === 'id'
        : !!range && range[0] > 0 && !this.#isVoltage(id);
    const node = this.#all.nodes.get(kind === 'node' ? id.slice(2) : '');
    const own =
      range ??
      (kind === 'node'
        ? this.known.nodeRange(node?.kind === 'gates')
        : kind === 'device' && name === 'W'
          ? WIDTHS
          : kind === 'device' && name === 'id'
            ? this.#currents(id)
            : (this.#inTable(id) ?? stop(`${id} has no range`)));
    const [low, high] = isLog ? own.map((x) => PER_LOG * Math.log(x)) : own;
    const at = this.#values.push({ low, high, group: 0, isLog }) - 1;
    this.#places.set(id, at);
    return at;
  }

  /** The range of a drain current that nothing else limits. */
  #currents(id: string): Range {
    const [least, most] = this.known.currentIn?.(id) ?? CURRENTS;
    return [Math.max(CURRENTS[0], least), Math.min(CURRENTS[1], most)];
  }

  /** The voltages of a transistor that its table holds. */
  #inTable(id: string): Range | undefined {
    const { kind, path, name } = partsOf(id);
    const table = kind === 'device' ? this.circuit.levels.get(path)?.table : undefined;
    const values = table?.grid.axes.find((a) => a.name === name)?.values;
    return values?.length ? [Math.min(...values), Math.max(...values)] : undefined;
  }

  /** Whether a value to find is the voltage of a node, or a param in volts. */
  #isVoltage(id: string): boolean {
    const { kind, path, name } = partsOf(id);
    const params = this.circuit.levels.get(path)?.place.params;
    return kind === 'node' || params?.find((p) => p.name === name)?.unit === 'V';
  }

  /** The logarithm of a value that is looked for by it. */
  #isLog(id: string): boolean {
    return this.#values[this.#placeOf(id)].isLog;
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
      if (Object.hasOwn(binds, name)) return this.#value(binds[name], r);
      return Object.hasOwn(scalars, name) ? pointSpan(scalars[name]) : undefined;
    };
    return spanOf(parse(expr) as ExprNode, read, true);
  }

  #logOf(id: string): Logs {
    const v = this.known.numberOf(id);
    return v === undefined ? logsOf(id) : { k: Math.log(v), of: new Map() };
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
    const reads = [...new Set(this.#placesBehind(ids))].sort((a, b) => a - b);
    const over = (r: Reading) => {
      try {
        return { at: of(r), isSloped: !r.lacksSlope };
      } catch (e) {
        // Where a quotient can be anything, or an expression jumps, this says nothing.
        if (e instanceof NoSpan) {
          const reason = e.reason as SpanReason;
          if (reason.kind === 'no-rule' && !this.#isWritten) stop(`no rule for ${reason.expr}`);
          return undefined;
        }
        if (e instanceof NoValue) return 'none';
        throw e;
      }
    };
    return this.#termOf(key, () => ({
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
    }));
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
    return this.#general(`ln id ${dev.path}`, this.#readsOf(dev.volts), (r) =>
      this.#lnCurrent(dev, r),
    );
  }

  /** That the current for each metre of width is what the table gives. */
  #plain(dev: Device, logs: Logs): Pick<Sum, 'other'> {
    const ids = [...logs.of.keys()];
    const ratio = this.#general(`id_w ${dev.path}`, ids, (r) => this.#ofLogs(logs, r));
    const table = this.#general(`J ${dev.path}`, this.#readsOf(dev.volts), (r) =>
      this.#column(dev, 'id', r),
    );
    return {
      other: [
        { term: ratio, times: 1 },
        { term: table, times: -1 / dev.W0 },
      ],
    };
  }

  #lnTerms(logs: Logs): Sum['terms'] {
    const { k, of } = logs;
    return [
      ...(k ? [{ term: this.#one(), times: k }] : []),
      ...[...of].map(([id, times]) => {
        const isOwn = !this.#given.has(id) && this.#isLog(id);
        const term = isOwn
          ? this.#alone(id)
          : this.#general(`ln ${id}`, [id], (r) => this.#ln(id, r));
        return { term, times };
      }),
    ];
  }

  #polyTerms(form: Poly): Sum['terms'] {
    return [...form].map(([m, c]) => {
      if (m === '') return { term: this.#one(), times: c };
      const factors = factorsOf(m);
      if (factors.every((id) => this.#hasLog(id))) {
        const logs = factors.reduce((all, id) => addLogs(all, this.#powers(logsOf(id))), {
          k: 0,
          of: new Map(),
        } as Logs);
        const own = [...logs.of];
        const times = c * Math.exp(logs.k);
        if (!own.length) return { term: this.#one(), times };
        if (own.length === 1 && !this.#given.has(own[0][0]) && this.#isLog(own[0][0]))
          return { term: this.#power(...own[0]), times };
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

/** A relation with its form, without the values that are taken out. */
interface Row {
  readonly r: Relation;
  readonly form: Poly | undefined;
}

const isOpaque = (factor: string): boolean => /[(~]/.test(factor.replace(/V\(\w+\)$/, ''));
const hasOpaque = (form: Poly): boolean => [...form.keys()].flatMap(factorsOf).some(isOpaque);

/** What a voltage source says of its nodes: the voltage between them, without its value. */
const nodesIn = (form: Poly): Poly =>
  new Map([...form].filter(([x]) => partsOf(x).kind === 'node'));

/** The quantities of a transistor that hold for any W and current. */
const isIntrinsic = (name: string): boolean =>
  name === 'gm_id' || name === 'vdsat' || name === 'vth';

/** A product as a line of logarithms, or undefined where a factor is no unknown. */
function powersOf(m: string, c: number): Logs | undefined {
  const factors = factorsOf(m);
  if (factors.some(isOpaque)) return undefined;
  return factors.reduce((all, id) => addLogs(all, logsOf(id)), {
    k: Math.log(c),
    of: new Map(),
  } as Logs);
}

const exp = (a: Tilted): Tilted => {
  const value: Range = [Math.exp(a.value[0]), Math.exp(a.value[1])];
  return { value, slope: slopesBy(a.slope, value) };
};
const ln = (a: Tilted): Tilted => {
  const [lo, hi] = a.value;
  if (!(hi > 0)) throw new NoValue();
  if (!(lo > 0))
    return {
      value: [-Infinity, Math.log(hi)],
      slope: a.slope.map((_, i) => (i % 2 ? Infinity : -Infinity)),
    };
  return { value: [Math.log(lo), Math.log(hi)], slope: slopesBy(a.slope, [1 / hi, 1 / lo]) };
};
function slopesBy(slopes: readonly number[], by: Range): number[] {
  const out: number[] = [];
  for (let i = 0; i < slopes.length; i += 2) out.push(...times([slopes[i], slopes[i + 1]], by));
  return out;
}
