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

import { needsCurrent, widthInvariant, widthPower } from '../derive';
import { nodeOfName } from '../expr';
import { FINGERS, PER_WIDTH_KEYS } from '../namespace';
import type { DeviceTable } from '../types';
import { asStated, drainsApart, type Circuit } from './circuit';
import type { Box, CutOptions, Problem, Sum, Terms } from './cut';
import { ln, NoValue, NotWritten, stop, VOLTAGES, type Device, type Reading } from './devicespan';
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
import { insteadOf } from './halves';
import type { LinedSheet } from './lines';
import { COORDINATES, partsOf } from './meaning';
import { axisDirection } from './forms';
import { VOLTAGE_ROUNDING } from './checks';
import { firstVdsOf } from './currentspan';
import { PATH_SEP, splitProvide, type CheckOp, type Region } from './types';
import { nodeId } from './voltages';
import { relationsIn, type Relation, type Relations, type Said } from './relations';
import {
  minus,
  NoSpan,
  pointSpan,
  product,
  sum,
  type Range,
  type SpanReason,
  type Tilted,
} from './span';
import {
  addLogs,
  hasOpaque,
  isOpaque,
  numberLogs,
  powersOf,
  Unknowns,
  type Known,
  type Logs,
  type SaidAt,
  WIDTHS,
} from './unknowns';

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
  /** The values to find where they have these numbers. Undefined where one of them has none. */
  readonly placeOf: (numberOf: (id: string) => number | undefined) => Float64Array | undefined;
  /** Reads expressions of the asked unknowns, and of what follows from these, at one place. Each has its slopes along
   *  the values to find. */
  readonly expressionsAt: (place: Float64Array) => (said: SaidAt) => Tilted | NoConditions;
  /** What some of the asked unknowns depend on. */
  readonly behind: (asked: Iterable<string>) => Behind;
  /** What the unknowns follow from, and each condition on them, for a reader that writes them in another form. */
  readonly written: {
    readonly unknowns: Unknowns;
    readonly equations: readonly Equation[];
  };
  /** The problem with some more conditions. */
  readonly and: (more: readonly Sum[]) => Problem;
  /** That sums of unknowns are not below zero. One counts where the conditions read its unknowns. */
  readonly notBelow: (forms: readonly Poly[]) => readonly Sum[];
  /** That some transistors are in their regions, by their paths. */
  readonly inRegions: (regions: ReadonlyMap<string, Region>) => readonly Sum[];
  /** That each V_DS is at the first stored one of its table or above it. */
  readonly pastFirstStep: () => readonly Sum[];
  /** That expressions of the asked unknowns meet some requirements. One that can't be read over ranges is left out. */
  readonly meeting: (requirements: readonly Compared[]) => readonly Sum[];
  /** An expression of the asked unknowns as a term of the problem, or its logarithm. It is read again with `and`. */
  readonly termOf: (said: SaidAt, isLog: boolean) => Terms;
}

/** Two expressions, of which one is at least, at most or equal to the other one. */
export interface Compared {
  readonly left: SaidAt;
  readonly op: CheckOp;
  readonly right: SaidAt;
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
  /** The limits of its current for each metre of width there. The table gives one number where it holds the voltages. */
  readonly densityAt: (at: Float64Array) => Range;
  /** The limits of its V_DSAT with the values in some ranges. */
  readonly vdsatIn: (box: Box) => Range;
}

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

/** Two products that differ by less than this part are the same, and so are two voltages this close [V]. A value that is
 *  already found is this exact. */
const FOUND_TO = 1e-5;

/** What a requirement can be missed by because of rounding, in volts or as a part of its number. */
const MET_TO = 1e-9;

/** The quantities of a transistor that are positive while it conducts. */
const POSITIVE: ReadonlySet<string> = new Set(['id', 'W', 'gm', 'gds', 'gm_id', 'id_w']);

/** The quantities that follow from two others by a product, each with all three. */
const PRODUCTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['gm', ['gm', 'gm_id', 'id']],
  ['id_w', ['id_w', 'W', 'id']],
]);

/** What the table of each transistor gives, as a column or a definition of it says it: each quantity at the voltages, and
 *  at the width where it grows with this. The count has ratios to the current in their place (Relations.table). */
const tablesOf = ({ quantities, idle }: Relations): Relation[] =>
  [...quantities].flatMap(([lv, all]) => {
    const of = (q: string): string => `d:${lv.path}${q}`;
    const isIdle = idle.has(lv);
    return [...all].flatMap((q): Relation[] => {
      if (q !== 'id' && COORDINATES.includes(q)) return [];
      const grows = widthInvariant(q) ? [] : ['W'];
      const product = isIdle ? undefined : PRODUCTS.get(q);
      const gives = product ?? [q, ...grows];
      const isProduct = q === FINGERS || !!product || (isIdle && q === 'id');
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

/** Why values can't be found together or an expression can't be read, with the expression where it is the reason. */
export interface NoConditions {
  readonly why: string;
  readonly expr?: string;
}
const whyNot = ({ message: why, expr }: NotWritten): NoConditions => ({
  why,
  ...(expr === undefined ? {} : { expr }),
});

/** The unknown of the count that a value to find stands for: a node, for its voltage. */
export function countedAs({ tree }: Circuit, param: string): string {
  const { path, name } = partsOf(`p:${param}`);
  const level = tree.levels.get(path);
  const node = nodeOfName(name);
  return node !== undefined && level ? nodeId(wireAt(level, node)) : `p:${param}`;
}

/** The statements that a length is found from (SheetTree.targets), by their ids in the sheet as it is stated. That one has
 *  a quantity that the circuit meets on the line of its transistor. */
const targetsIn = ({ tree, levels }: Circuit): string[] =>
  [...tree.targets.values()].flatMap((target) => {
    if (!target) return [];
    const { sheet, name } = target.at;
    const { required = {} } = asStated(levels.get(sheet)!.at as LinedSheet);
    if (Object.hasOwn(required, name)) return `r:${sheet}${name}`;
    const [device, q] = splitProvide(name)!;
    return `g:${sheet}${device}${PATH_SEP}${q}`;
  });

/** The conditions on the unknowns `asked`, with everything that they depend on. Undefined where one of them does not
 *  follow from the sheet, or where a relation of them can't be written. */
export function conditionsOf(
  circuit: Circuit,
  asked: readonly string[],
  known: Known,
): Conditions | NoConditions {
  // A relation can say nothing new where some values are already found, and one that can't be written can be left out.
  // The others are then matched again without it.
  const without = new Set([...(known.without ?? []), ...targetsIn(circuit)]);
  for (;;)
    try {
      return new Writer(circuit, asked, known, without).conditions();
    } catch (e) {
      if (e instanceof SaysNothing) without.add(e.message);
      else if (e instanceof NotWritten) return whyNot(e);
      else throw e;
    }
}

class Writer {
  readonly #all: Relations;
  readonly #laws: readonly Relation[];
  readonly #unknowns: Unknowns;
  readonly known: Known;
  readonly asked: readonly string[];
  /** The relation that each unknown behind the asked ones follows from. */
  readonly #by = new Map<string, Relation>();
  /** For each unknown, the voltages of the transistors that have to carry the currents in the relation that gives it
   *  (Known.carries). */
  readonly #carried = new Map<string, readonly string[]>();
  /** What nothing gives. The asked values have to be the same whatever it is. */
  #free: ReadonlySet<string> = new Set();
  readonly #sums: Sum[] = [];
  readonly #equations: Equation[] = [];

  constructor(
    readonly circuit: Circuit,
    asked: readonly string[],
    known: Known,
    readonly without: ReadonlySet<string>,
  ) {
    this.#all = relationsIn(asStated(circuit.top.at as LinedSheet));
    this.#laws = this.#all.lawsAt(drainsApart(circuit));
    this.#unknowns = new Unknowns(circuit, this.#all, known);
    this.known = this.#unknowns.known;
    this.asked = asked
      .filter((id) => !known.isPartial || known.numberOf(id) === undefined)
      .map((id) => this.#unknowns.ofHalf(id).id);
    this.#fillNumbers();
  }

  /** Gives a number to each unknown that a statement of the sheet gives from numbers alone, such as the length of a
   *  second copy of a transistor. */
  #fillNumbers(): void {
    const { algebra, statements } = this.#all;
    const open = new Set(
      [...this.#laws, ...algebra, ...statements].filter(
        ({ id, said, gives }) => said?.length === 1 && gives && !this.without.has(id),
      ),
    );
    for (let before = -1; before !== open.size;) {
      before = open.size;
      for (const r of open) {
        const unknown = this.#unknownIn(r);
        if (
          unknown.length > 1 ||
          (unknown.length && unknown[0] !== this.#unknowns.ofHalf(r.gives![0]).id)
        )
          continue;
        open.delete(r);
        if (!unknown.length || r.across || this.known.isOut(unknown[0])) continue;
        const node = parseExpr(r.said![0].expr);
        const v = node && constantOf(this.#said(r.said![0]));
        if (v !== undefined) this.#unknowns.numbers.set(unknown[0], v);
      }
    }
  }

  conditions(): Conditions {
    // An open value has its place also where no condition reads it.
    for (const id of this.known.opened ?? []) this.#unknowns.placeFor(id);
    const left = this.#withoutProducts(this.#withoutVoltages(this.#needed()));
    const open = this.#withoutGiven(left);
    const ids = this.#write(open);
    this.#unknowns.isComplete = true;
    const nothing = dependentIn(this.#sums.map((sum) => sum.terms));
    if (nothing >= 0) throw new SaysNothing(ids[nothing]);
    const { values, terms, sums } = {
      values: this.#unknowns.values,
      terms: this.#unknowns.terms,
      sums: this.#sums,
    };
    // A term that can't be read at all says so here, and not in the middle of a search.
    const whole = [values.map((v) => v.low), values.map((v) => v.high)].map((of) =>
      Float64Array.from(of),
    );
    for (const [i, sum] of sums.entries())
      this.#orLeftOut(ids[i], () => {
        for (const { term } of [...sum.terms, ...(sum.other ?? [])])
          terms[term].limits(whole[0], whole[1], { low: 0, high: 0 });
      });
    this.#unknowns.isWritten = true;
    // No sum sets an open value. The open ones have the first places.
    const isSet = (i: number): boolean => i >= (this.known.opened?.size ?? 0);
    const reads = sums.map((s) =>
      [...new Set(s.terms.flatMap(({ term }) => terms[term].reads))].filter(isSet),
    );
    const { matching, components, under } = decomposeGraph({
      unknowns: values.map((_, i) => `${i}`).filter((_, i) => isSet(i)),
      relations: reads.map((of, i) => ({ id: `${i}`, reads: of.map(String) })),
    });
    const groups = aroundGroups(sums.map((sum) => sum.terms));
    // The values that have more sums than there are of them come first, because these sums read no other value.
    const later = new Set([...components.flat(), ...under]);
    const over = values.map((_, i) => `${i}`).filter((i) => !later.has(i));
    const stages = [over, ...components].map((of) => of.map(Number));
    // In a proof, no V_DS is below zero. Its rounding is less than the one that takes a voltage out of a table. A
    // simplified circuit can read a table at another V_DS than that of the nodes, and this is about the nodes.
    const drawn = [...this.#unknowns.devices.values()].filter(({ either }) => !either);
    const forward = this.known.proof
      ? [...drawn.map(({ path }) => path), ...this.#othersWithCurrent()].flatMap((path) =>
          this.#notBelow(this.#acrossNodes(path), VOLTAGE_ROUNDING / 2),
        )
      : [];
    const problem = (): Problem => ({
      values: values.map(({ low, high, isLog, beyond }) => ({
        ...{ low, high, group: isLog ? 1 : 0 },
        ...(beyond && { beyond }),
      })),
      terms,
      sums: [...sums, ...groups, ...forward],
      setBy: values.map((_, i) => Number(matching.get(`${i}`) ?? -1)),
      stages,
    });
    return {
      problem: problem(),
      names: [...this.#unknowns.places.keys()],
      devices: [...this.#unknowns.devices.values()].map((dev) => ({
        ...{ path: dev.path, table: dev.table, L: dev.L },
        voltsAt: (at) => {
          const v = this.#unknowns.spans.volts(dev, this.#unknowns.reading(at, at));
          return [(v[0] + v[1]) / 2, (v[2] + v[3]) / 2, (v[4] + v[5]) / 2];
        },
        densityAt: (at) => this.#unknowns.densityAt(dev, at),
        vdsatIn: (box) => this.#unknowns.limitsIn(this.#vdsat(dev), box),
      })),
      valueAt: (id, at) => {
        if (!this.#unknowns.isGiven(this.#unknowns.ofHalf(id).id)) return undefined;
        const [lo, hi] = this.#unknowns.read(id, this.#unknowns.reading(at, at)).value;
        return (lo + hi) / 2;
      },
      rangeIn: (id, { low, high }) =>
        this.#unknowns.read(id, this.#unknowns.reading(low, high)).value,
      placeOf: (numberOf) => this.#unknowns.placeOf(numberOf),
      expressionsAt: (place) => this.#expressionsAt(place),
      behind: (asked) => this.#behindAll(asked),
      written: { unknowns: this.#unknowns, equations: this.#equations },
      and: (more) => {
        const all = problem();
        return { ...all, sums: [...all.sums, ...more] };
      },
      notBelow: (forms) => forms.flatMap((form) => this.#notBelow(form)),
      inRegions: (regions) =>
        [...regions].flatMap(([path, region]) => {
          const dev = this.#unknowns.devices.get(path);
          return dev?.table.grid.quantities.has('vdsat') ? [this.#inRegion(dev, region)] : [];
        }),
      pastFirstStep: () =>
        drawn.flatMap(({ volts: [vds], table }) =>
          this.#notBelow(
            new Map(vds).set('', (vds.get('') ?? 0) - firstVdsOf(table)),
            // The error of the table is not known where a range reaches below the point by rounding.
            -VOLTAGE_ROUNDING,
          ),
        ),
      meeting: (requirements) => requirements.flatMap((one) => this.#meeting(one, whole)),
      termOf: (said, isLog) => this.#termOf(said, isLog),
    };
  }

  /** Two expressions that read one unknown read it once. */
  #expressionsAt(place: Float64Array): (said: SaidAt) => Tilted | NoConditions {
    let at = this.#unknowns.readingBeside(place);
    return (said) => {
      const not = (why: string): NoConditions => ({ why: `${said.expr} ${why}`, expr: said.expr });
      try {
        const all = this.#unknowns.expression(said, at);
        if (at.lacksSlope) {
          // The next expression can read other tables.
          at = this.#unknowns.readingBeside(place);
          return not('reads a table where it has no slope');
        }
        const isKnown = [...all.value, ...all.slope].every(Number.isFinite);
        return isKnown ? all : not('can jump there');
      } catch (e) {
        if (e instanceof NotWritten) return whyNot(e);
        if (e instanceof NoSpan && (e.reason as SpanReason).kind === 'no-rule')
          return not('has no slope');
        if (e instanceof NoValue || e instanceof NoSpan) return not('has no value there');
        throw e;
      }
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

  /** The size of the V_DS of a transistor as its nodes give it. */
  #acrossNodes(path: string): Poly {
    const id = `d:${path}vds`;
    const { form } = this.#all.laws.find((law) => law.id === `w:${id}`) ?? {};
    return form
      ? add(atomPoly(id), form, -1)
      : (this.#unknowns.devices.get(path)?.volts[0] ?? new Map());
  }

  /** The transistors whose tables are not read here, for example because a gate voltage is still to be found, and which
   *  have to carry a current as they are drawn. */
  #othersWithCurrent(): string[] {
    return [...this.circuit.levels].flatMap(([path, { line }]) => {
      const [least] = this.known.currentIn?.(`d:${path}id`) ?? [0];
      return line && !this.#unknowns.devices.has(path) && least > 0 ? [path] : [];
    });
  }

  /** What is zero where a sum of unknowns is not below zero: the sum without all that it can be above that. It can be
   *  below zero by `rounding`. */
  #notBelow(form: Poly, rounding = VOLTAGE_ROUNDING): Sum[] {
    const line = this.#unknowns.replaced(replaced(form, (id) => this.#unknowns.atom(id)));
    const isRead = (id: string): boolean =>
      this.#unknowns.places.has(id) || this.asked.includes(id);
    if (![...line.keys()].every((id) => id === '' || isRead(id))) return [];
    return [{ terms: [...this.#unknowns.polyTerms(line), this.#above(rounding)] }];
  }

  /** All that a sum which is not below zero can be above it. It can be below zero by `rounding`. */
  #above(rounding: number): Sum['terms'][number] {
    const term = this.#unknowns.termOf(`above ${-rounding}`, () => ({
      reads: [],
      limits: (_low, _high, out) => {
        out.low = -Infinity;
        out.high = rounding;
      },
      line: () => false,
    }));
    return { term, times: 1 };
  }

  #read(said: SaidAt, r: Reading): Tilted {
    const beside = { ...r, isBeside: true };
    const at = this.#unknowns.expression(said, beside);
    if (beside.lacksSlope) r.lacksSlope = true;
    return at;
  }

  #termOf(said: SaidAt, isLog: boolean): Terms {
    const reads = Object.values(said.binds);
    const ids = this.#unknowns.behindRead(reads);
    const key = `${isLog ? 'ln' : 'own'} ${said.at} ${said.expr} of ${reads.join()}`;
    const of = (r: Reading): Tilted => (isLog ? ln(this.#read(said, r)) : this.#read(said, r));
    return [{ term: this.#unknowns.general(key, ids, of), times: 1 }];
  }

  /** That a requirement is met. What has to be at least a number above zero counts by its logarithm, because most of it
   *  is products. */
  #meeting({ left, op, right }: Compared, whole: readonly Float64Array[]): Sum[] {
    const [large, small] = op === '<=' ? [right, left] : [left, right];
    const numberIn = (said: SaidAt): number | undefined => {
      try {
        const { value } = this.#read(said, this.#unknowns.reading(whole[0], whole[1]));
        return value[0] === value[1] && value[0] > 0 ? value[0] : undefined;
      } catch (e) {
        // Over narrower ranges, it can have a number.
        if (e instanceof NoSpan || e instanceof NoValue) return undefined;
        throw e;
      }
    };
    const by = (x: number): Tilted => pointSpan(x);
    try {
      const [least, most] = [numberIn(small), numberIn(large)];
      const over = (r: Reading): Tilted => {
        if (least !== undefined) return sum(ln(this.#read(large, r)), by(-Math.log(least)));
        const other = this.#read(small, r);
        if (most === undefined) return sum(this.#read(large, r), minus(other));
        // What is not above zero is below the number in any case, and it has no logarithm. The middle of a range takes the
        // form that the whole range has.
        const whole = r.around ? this.#read(small, r.around) : other;
        return whole.value[0] > 0
          ? sum(by(Math.log(most)), minus(ln(other)))
          : product(sum(by(most), minus(other)), by(1 / most));
      };
      const ids = this.#unknowns.behindRead(
        [large, small].flatMap(({ binds }) => Object.values(binds)),
      );
      const key = `met ${[large, small].map(({ at, expr }) => `${at} ${expr}`).join(' over ')}`;
      const term = this.#unknowns.general(key, ids, over);
      return [{ terms: [{ term, times: 1 }, ...(op === '==' ? [] : [this.#above(MET_TO)])] }];
    } catch (e) {
      if (e instanceof NotWritten) return [];
      throw e;
    }
  }

  /** That a transistor is in its region: its V_DS is not below its V_DSAT in saturation, and not above it in triode. */
  #inRegion(dev: Device, region: Region): Sum {
    const way = region === 'triode' ? -1 : 1;
    const vds = this.#unknowns.polyTerms(dev.volts[0]).map((t) => ({ ...t, times: way * t.times }));
    const terms = [...vds, { term: this.#vdsat(dev), times: -way }, this.#above(VOLTAGE_ROUNDING)];
    return { terms };
  }

  #vdsat(dev: Device): number {
    const key = `vdsat ${this.#unknowns.asRead(dev)}`;
    return this.#unknowns.general(key, this.#unknowns.readsOf(dev.volts), (r) =>
      this.#unknowns.spans.column(dev, 'vdsat', r),
    );
  }

  #behindAll(asked: Iterable<string>): Behind {
    const unknowns = new Set([...asked].map((id) => this.#unknowns.ofHalf(id).id));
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
    const values = [...unknowns].filter((id) => this.#unknowns.places.has(id));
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
      if (this.#unknowns.places.has(id) || this.#unknowns.given.has(id)) continue;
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
    // The count takes a current as free where nothing gives it. That is wrong where it follows from the voltages, and
    // then no condition can be left for an asked value.
    if (
      [...this.#free].some((id) => this.#unknowns.places.has(id)) ||
      (this.#free.size && this.asked.some((id) => !this.#unknowns.isGiven(id)))
    )
      return stop(`nothing gives ${this.asked[0]}`);
    return [...others, ...rows].map(({ id }) => id);
  }

  /** The drain current of a transistor for each metre of its width, as the other relations give it. */
  #densityOf({ path }: Device): Logs {
    const [id, W] = ['id', 'W'].map((name) =>
      this.#unknowns.powers(this.#unknowns.logOf(`d:${path}${name}`)),
    );
    return addLogs(id, W, -1);
  }

  /** That these currents are what the tables give. */
  #addDensities({ logs, of }: Omit<Densities, 'id'>): void {
    const [[dev], ...more] = of;
    const sum = {
      terms: [
        ...this.#unknowns.lnTerms(logs),
        ...of.map(([x, times]) => ({ term: this.#unknowns.table(x), times: -times })),
      ],
      // Close to a V_DS of zero, the current is a straight line and its logarithm is none.
      ...(more.length ? {} : this.#unknowns.plain(dev, logs)),
    };
    this.#add(sum, { densities: of, are: logs });
  }

  #unknownIn({ id, reads }: Relation): string[] {
    const more = /^t:(d:.*)gm_id$/.exec(id)?.[1];
    const all = more ? [...reads, `${more}vds`, `${more}vsb`] : reads;
    const own = new Set(all.map((x) => this.#unknowns.ofHalf(x).id));
    return [...own].filter((x) => this.known.numberOf(x) === undefined);
  }

  /** Whether a law is about a part or a node of the other half. The same law of the half that is calculated says what
   *  it says. */
  #isOfOther({ id, node }: Relation): boolean {
    if (!this.#unknowns.same.size) return false;
    const [, of] = /^[wt]:(d:.*)$/.exec(id) ?? [];
    return !!insteadOf(this.#unknowns.same, node === undefined ? (of ?? id) : `n:${node}`);
  }

  /** The relations that the asked values follow from. */
  #needed(): Relation[] {
    const { algebra, statements, known, absent, unread } = this.#all;
    const ofCircuit = this.#laws.filter(({ id }) => !id.startsWith('t:'));
    // A transistor in a block that can't be read has no table.
    const hasTable = ({ id }: Relation): boolean => {
      const [, of] = /^t:d:(.*?)\w+$/.exec(id) ?? [];
      return of === undefined || !!this.circuit.levels.get(of)?.table;
    };
    const all = [...ofCircuit, ...tablesIn(this.#all), ...algebra, ...statements, ...known].filter(
      (r) =>
        ![absent, unread, this.without].some((of) => of.has(r.id)) &&
        !this.#isOfOther(r) &&
        hasTable(r),
    );
    const open = all.flatMap((r) => {
      const reads = this.#unknownIn(r);
      if (!reads.length || reads.some(this.known.isOut)) return [];
      // That two equal halves have one W says nothing of the half that is calculated.
      return this.#unknowns.same.size && this.#formOf(r)?.size === 0
        ? []
        : [{ id: r.id, reads, r }];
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
        // The current of a transistor of known width follows from its voltages, so it cancels nowhere.
        const id = parts.under.find(
          (x) => /^d:.*\bid$/.test(x) && this.known.numberOf(x.replace(/id$/, 'W')) === undefined,
        );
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
        // A quantity that a table holds for each metre of width goes by the W of a transistor whose current can flow both
        // ways.
        const [, of, name] = /^t:d:(.*?)(\w+)$/.exec(by.id) ?? [];
        const W = `d:${of}W`;
        const isPerWidth = of !== undefined && !!widthPower(name) && this.#unknowns.isEither(of);
        if (isPerWidth && this.known.numberOf(W) === undefined) needed.add(W);
      }
      for (const id of [...needed]) {
        const { r } = byId.get(matching.get(id) ?? '') ?? {};
        // The typed currents at a node count too.
        const currents = [id, ...(r?.node === undefined ? [] : r.reads)].map(
          (x) => this.#unknowns.ofHalf(x).id,
        );
        const reads = currents.filter((x) => /^d:.*\bid$/.test(x)).flatMap(carriedAt);
        this.#carried.set(id, reads);
        for (const x of reads) needed.add(x);
      }
    }
    for (const id of needed)
      if (!this.#free.has(id)) this.#by.set(id, byId.get(matching.get(id)!)!.r);
    // The caller sets an open value, so its own statement is no condition.
    return [...this.#by.values()].filter(({ id }) => !this.known.opened?.has(id));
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

  /** What an expression says of the unknowns, with a number for each other one. */
  #said({ expr, at, binds }: Said): Poly {
    const node = parseExpr(expr);
    if (!node) return stop(`no expression ${expr}`);
    const { levels } = this.circuit;
    const resolve = (name: string): Poly | undefined => {
      if (Object.hasOwn(binds, name)) return this.#unknowns.atom(binds[name]);
      const v = levels.get(at)?.scalars[name];
      return v === undefined ? undefined : constPoly(v);
    };
    return normalize(node, resolve, (name) => {
      const { kind, path, name: key } = partsOf(binds[name] ?? '');
      const table = levels.get(path)?.table;
      return kind === 'device' && table ? axisDirection(table, key) : undefined;
    });
  }

  /** A relation as a sum that is zero, or undefined for the table of a transistor and a sum of capacitances. */
  #formOf({ id, form, said = [], across, gives, parts }: Relation): Poly | undefined {
    if (parts || id.startsWith('t:')) return undefined;
    const by = (x: string): Poly => scale(this.#unknowns.atom(x), this.#unknowns.signOf(x));
    if (across) {
      const drop = mul(this.#unknowns.atom(gives![0]), this.#said(said[0]));
      return drop && add(replaced(across, by), drop, -1);
    }
    if (said.length === 2) return add(this.#said(said[0]), this.#said(said[1]), -1);
    if (said.length === 1) {
      const left = gives ? this.#unknowns.atom(gives[0]) : replaced(nodesIn(form!), by);
      return add(left, this.#said(said[0]), -1);
    }
    return form && replaced(form, by);
  }

  /** The two sides of a relation that an expression states. */
  #sidesIn({ said = [], across, gives, form }: Relation): Sides {
    const [a, b] = said;
    const by = (x: string): Poly => scale(this.#unknowns.atom(x), this.#unknowns.signOf(x));
    // The voltage across a resistor is its current times its resistance.
    if (across) return [{ form: replaced(across, by) }, { said: a, times: gives![0] }];
    if (b) return [{ said: a }, { said: b }];
    return [gives ? { id: gives[0] } : { form: replaced(nodesIn(form!), by) }, { said: a }];
  }

  #sidesAt(sides: Sides, at: Reading): [Tilted, Tilted] {
    return sides.map((side) => {
      if ('id' in side) return this.#unknowns.read(side.id, at);
      if ('form' in side) return this.#unknowns.poly(side.form, at);
      const value = this.#unknowns.expression(side.said, at);
      return side.times === undefined ? value : product(this.#unknowns.read(side.times, at), value);
    }) as [Tilted, Tilted];
  }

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
      const form = this.#unknowns.replaced(row.form!);
      const [out] = [...form.keys()]
        .filter((m) => m !== '')
        .sort((a, b) => rankOf(a) - rankOf(b) || Math.abs(form.get(b)!) - Math.abs(form.get(a)!));
      if (out === undefined) {
        if (Math.abs(form.get('') ?? 0) < FOUND_TO) throw new SaysNothing(row.r.id);
        return true;
      }
      this.#unknowns.define(out, form);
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
      const form = this.#unknowns.replaced(at.form!);
      const out = [...form.keys()].find(isSource);
      rows = rows.filter((row) => row !== at);
      if (out === undefined) rows.push({ ...at, form });
      else this.#unknowns.define(out, form);
      rows = rows.map((row) =>
        row.form ? { ...row, form: this.#unknowns.replaced(row.form) } : row,
      );
    }
    return rows.map((row) =>
      row.form ? { ...row, form: this.#unknowns.replaced(row.form) } : row,
    );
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
          ? (this.#unknowns.lines.get(id) ?? atomPoly(id)).keys()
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
          [...(this.#unknowns.lines.get(id)?.keys() ?? [])].some(
            (x) => x !== '' && readBy.get(x)?.size === 1,
          ),
        )
      );
    };
    const ids = rows.filter(isOwn).map(({ r }) => r.id.slice('t:'.length));
    return new Set(ids.filter((id) => inSums.has(id) && !elsewhere.has(id)));
  }

  /** Takes out each value that follows from others by a product. */
  #withoutProducts(rows: readonly Row[]): readonly Row[] {
    const positive = new Set<string>();
    const isPositive = (id: string): boolean => {
      const { kind, path, name } = partsOf(id);
      if (positive.has(id)) return true;
      if (kind !== 'device') return (this.known.rangeOf(id)?.[0] ?? 0) > 0;
      const { line } = this.circuit.levels.get(path) ?? {};
      return POSITIVE.has(name) && !!line && (name === 'W' || !this.#unknowns.isEither(path));
    };
    const products = new Map<Row, Logs>();
    const productIn = ({ r, form }: Row): Logs | undefined => {
      const table = /^t:(d:(.*?))(gm|id_w|vstar)$/.exec(r.id);
      const id = (q: string) => `${table![1]}${q}`;
      const of = (...powers: [string, number][]): Logs => this.#ratioOf(powers);
      const [, level, read] = /^t:d:(.*?)(id|gm_id)$/.exec(r.id) ?? [];
      const path = table?.[2] ?? level;
      if (path !== undefined && this.#unknowns.isEither(path)) return undefined;
      if (level !== undefined) {
        if (this.known.proof) return undefined;
        // At known voltages, the table gives a number.
        const dev = this.#unknowns.device(level);
        if (dev.volts.some((v) => constantOf(v) === undefined)) return undefined;
        const none = new Float64Array();
        const at = this.#unknowns.reading(none, none);
        const v =
          read === 'id'
            ? this.#unknowns.spans.lnCurrent(dev, at)
            : ln(this.#unknowns.spans.quantity(dev, read, at));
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
      if (table?.[3] === 'vstar' && this.#unknowns.placing(table[2])?.quantity !== 'vstar') {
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
        // An even power says nothing of the sign.
        const isGiven =
          unsure.length === 1 &&
          !this.#unknowns.lines.has(first) &&
          partsOf(first).kind !== 'node' &&
          Math.abs(of.of.get(first)! % 2) === 1;
        if (unsure.length && !(isGiven && partsOf(first).kind !== 'device')) continue;
        if (first !== undefined) positive.add(first);
        products.set(row, of);
      }
    }
    const following = new Set(rows.flatMap((row) => this.#widthBy(row) ?? []));
    const rankOf = (id: string): number => {
      const { kind, name } = partsOf(id);
      if (this.asked.includes(id) || this.known.rangeOf(id)) return 6;
      if (kind !== 'device') return 0;
      // The conditions are added up so that a current that nothing gives cancels, so the others follow from it.
      if (this.#free.has(id)) return 5;
      if (following.has(id)) return 5.5;
      const order = ['gm_id', 'W', 'id'].indexOf(name);
      return order < 0 ? 1 : 2 + order;
    };
    const left = rows.filter((row) => !products.has(row));
    for (const [row, of] of products) {
      const now = this.#unknowns.powers(of);
      const [out] = [...now.of.keys()].sort((a, b) => rankOf(a) - rankOf(b));
      if (out === undefined) {
        if (Math.abs(now.k) < FOUND_TO) throw new SaysNothing(row.r.id);
        left.push(row);
        continue;
      }
      const n = now.of.get(out)!;
      const rest: Logs = { k: now.k, of: new Map([...now.of].filter(([x]) => x !== out)) };
      const by = addLogs({ k: 0, of: new Map() }, rest, -1 / n);
      for (const [id, logs] of this.#unknowns.logs)
        if (logs.of.has(out)) {
          const own = logs.of.get(out)!;
          const others: Logs = { k: logs.k, of: new Map([...logs.of].filter(([x]) => x !== out)) };
          this.#unknowns.logs.set(id, addLogs(others, by, own));
        }
      this.#unknowns.logs.set(out, by);
    }
    return left;
  }

  /** A product of powers of some unknowns, with the numbers that are known in it. */
  #ratioOf(powers: readonly (readonly [string, number])[]): Logs {
    return powers.reduce((all, [x, n]) => addLogs(all, this.#unknowns.logOf(x), n), {
      k: 0,
      of: new Map(),
    } as Logs);
  }

  /** The W that a relation gives at known voltages, because it says that a quantity which grows with the width has a
   *  known value. One that is zero without a current gives none, because the voltages can be those of a channel at
   *  rest. A known current already gives the W, with less to read. */
  #widthBy({ r }: Row): string | undefined {
    const [, of, name] = /^t:d:(.*?)(\w+)$/.exec(r.id) ?? [];
    if (of === undefined || !widthPower(name) || needsCurrent(name)) return undefined;
    if (this.known.proof || this.#unknowns.isEither(of)) return undefined;
    const [v, id, W] = [name, 'id', 'W'].map((q) => this.known.numberOf(`d:${of}${q}`));
    return v && id === undefined && W === undefined ? `d:${of}W` : undefined;
  }

  /** Takes out each value that a table or an expression gives, and returns what writes each other relation as a
   *  condition. */
  #withoutGiven(rows: readonly Row[]): readonly Written[] {
    const conditions: Written[] = [];
    const isTaken = (id: string): boolean =>
      this.#unknowns.lines.has(id) ||
      this.#unknowns.logs.has(id) ||
      this.#unknowns.given.has(id) ||
      !!this.known.rangeOf(id);
    // Two conditions that read the same current limit each other through it where it is a value to find. It is found by
    // its logarithm, so it can't be zero. That holds for the current of a transistor whose W is open.
    const isSame = (x: string, id: string): boolean =>
      x === id || !!this.#unknowns.logs.get(x)?.of.has(id);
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
    /** Whether a W follows from the voltages. */
    const isFollowing = (W: string): boolean =>
      [...(this.#unknowns.logs.get(W)?.of.keys() ?? [W])].every((x) => this.#unknowns.given.has(x));
    const waiting: Row[] = [];
    // Each W that follows from the voltages comes first, and then the current of each transistor.
    const rankOf = (row: Row): number =>
      this.#widthBy(row) ? 0 : row.r.id.endsWith('.id') ? 1 : 2;
    const inOrder = [...rows].sort((a, b) => rankOf(a) - rankOf(b));
    const byTable = (row: Row): void => {
      const { r } = row;
      const [, of, name] = /^t:d:(.*?)(\w+)$/.exec(r.id) ?? [];
      if (of === undefined) {
        waiting.push(row);
        return;
      }
      const id = r.id.slice(2);
      const W = `d:${of}W`;
      const dev = this.#unknowns.device(of);
      if (this.#widthBy(row) && !isTaken(W)) {
        this.#unknowns.given.set(W, {
          reads: this.#unknowns.readsOf(dev.volts),
          isLog: true,
          of: (at) => this.#lnWidth(dev, name, at),
          by: { dev, widthBy: name },
        });
        return;
      }
      const line = name === 'id' ? this.#unknowns.lines.get(id) : undefined;
      const width = this.known.numberOf(W);
      if (line && width !== undefined && (dev.either || line.size > 1)) {
        const write = (): void =>
          this.#add(
            {
              terms: [
                { term: this.#unknowns.density(dev), times: width },
                ...this.#unknowns.polyTerms(scale(line, -1)),
              ],
            },
            { dev, quantity: name, is: line },
          );
        conditions.push({ id: r.id, dev, write });
        return;
      }
      const isProduct = name === 'gm' || name === 'id_w' || name === 'vstar';
      if (isProduct && !dev.either && this.#unknowns.placing(of)?.quantity !== name)
        stop(`${r.id} is no product`);
      if (name === 'id' && !dev.either) {
        if (
          (width !== undefined || isFollowing(W)) &&
          this.known.numberOf(id) === undefined &&
          !isTaken(id) &&
          !isShared(id)
        ) {
          this.#unknowns.given.set(id, {
            reads: [...this.#unknowns.readsOf(dev.volts), W],
            isLog: true,
            by: { dev, quantity: name },
            of: (r) => sum(this.#unknowns.spans.lnCurrent(dev, r), this.#unknowns.ln(W, r)),
            line: (r) =>
              product(
                this.#unknowns.spans.column(dev, 'id', r),
                product(this.#unknowns.read(W, r), pointSpan(1 / dev.W0) as Tilted),
              ),
          });
          return;
        }
        const write = (): void =>
          this.#addDensities({ logs: this.#densityOf(dev), of: [[dev, 1]] });
        conditions.push({ id: r.id, dev, write });
        return;
      }
      const read = (r: Reading): Tilted => this.#unknowns.spans.quantity(dev, name, r);
      const beside = dev.by?.quantity === name ? dev.by.beside : undefined;
      const reads = [
        ...this.#unknowns.readsOf(dev.volts),
        ...(beside === undefined ? [] : [`d:${of}${beside}`]),
        ...(widthPower(name) ? [W] : []),
      ];
      const isColumn =
        !dev.either &&
        beside === undefined &&
        PER_WIDTH_KEYS.has(name) &&
        dev.table.grid.quantities.has(name);
      const given = {
        ...{ reads, of: read, by: { dev, quantity: name } },
        ...(isColumn ? { column: [dev, name] as const } : {}),
      };
      if (this.known.numberOf(id) === undefined && !isTaken(id)) {
        this.#unknowns.given.set(id, given);
        return;
      }
      const write = (): void => {
        const terms = [
          { term: this.#unknowns.general(`table ${id}`, reads, read), times: 1 },
          ...this.#unknowns.polyTerms(scale(this.#unknowns.atom(id), -1)),
        ];
        const v = this.known.numberOf(id);
        const logs = this.#unknowns.logs.get(id) ?? (v ? numberLogs(v) : undefined);
        this.#add(this.#asProduct(given, logs, Math.sign(v ?? 1), terms) ?? { terms }, {
          ...{ dev, quantity: name, is: this.#unknowns.atom(id) },
        });
      };
      conditions.push({ id: r.id, write });
    };
    for (const row of inOrder) this.#orLeftOut(row.r.id, () => byTable(row));
    // A value that an expression gives needs no search, except where the expression reads that value again.
    const byStatement = ({ r, form }: Row): void => {
      const [id] = (r.gives ?? []).map((x) => this.#unknowns.ofHalf(x).id);
      const unknown = this.#unknownIn(r);
      const isValue = r.said?.length === 1 && id !== undefined && !r.across;
      if ((isValue || r.parts) && this.known.numberOf(id) === undefined && !isTaken(id)) {
        const others = unknown.filter((x) => x !== id);
        if (!this.#unknowns.rootsOf(others).has(id)) {
          if (r.parts)
            this.#unknowns.given.set(id, {
              reads: others,
              of: (at) => this.#unknowns.capacitance(id, at),
              by: { capacitance: id },
            });
          else {
            const by = form && !hasOpaque(form) ? add(atomPoly(id), form, -1) : undefined;
            const [said] = r.said!;
            this.#unknowns.given.set(id, {
              reads: others,
              of: (at) => (by ? this.#unknowns.poly(by, at) : this.#unknowns.expression(said, at)),
              by: by ? { form: by } : { said },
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

  /** The logarithm of the W at which a transistor has the known value of a quantity. A W outside WIDTHS is no solution. */
  #lnWidth(dev: Device, name: string, r: Reading): Tilted {
    const [v, power] = [this.known.numberOf(`d:${dev.path}${name}`)!, widthPower(name)!];
    const by = (x: number, a: Tilted): Tilted => product(a, pointSpan(x) as Tilted);
    const lnTimes = minus(ln(by(1 / v, this.#unknowns.spans.atTableWidth(dev, name, r))));
    const lnW = sum(by(1 / power, lnTimes), pointSpan(Math.log(dev.W0)) as Tilted);
    const [least, most] = WIDTHS.map(Math.log);
    if (lnW.value[1] < least || lnW.value[0] > most) throw new NoValue();
    return lnW;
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
    const width = this.#unknowns.powers(this.#unknowns.logOf(`d:${dev.path}W`));
    const logs = addLogs({ ...size, k: size.k + Math.log(dev.W0) }, width, -1);
    const term = this.#unknowns.general(
      `ln ${name} ${this.#unknowns.asRead(dev)}`,
      this.#unknowns.readsOf(dev.volts),
      (r) => ln(product(this.#unknowns.spans.column(dev, name, r), pointSpan(sign) as Tilted)),
    );
    return { terms: [...this.#unknowns.lnTerms(logs), { term, times: -1 }], other };
  }

  /** A relation as a sum that is zero. */
  #condition(r: Relation, form: Poly | undefined): void {
    if (form && !hasOpaque(form)) {
      const terms = this.#unknowns.polyTerms(form);
      const [id] = [...form.keys()].filter((m) => m !== '');
      const known = form.size === 2 && -(form.get('') ?? 0) / form.get(id)!;
      const logs = known ? numberLogs(known) : undefined;
      const given = this.#unknowns.given.get(id);
      this.#add(this.#asProduct(given, logs, Math.sign(known || 1), terms) ?? { terms }, {
        sum: form,
      });
      return;
    }
    const reads = this.#unknownIn(r);
    const both = this.#sidesIn(r);
    const of = (at: Reading): Tilted => {
      const [left, right] = this.#sidesAt(both, at);
      // The quotient of two positive values is closer to a straight line than their difference. The middle of a range
      // takes the form that the whole range has, because the slopes over the range are those of that form.
      const sides = at.around ? this.#sidesAt(both, at.around) : [left, right];
      return sides.every(({ value }) => value[0] > 0)
        ? sum(ln(left), minus(ln(right)))
        : sum(left, minus(right));
    };
    const term = this.#unknowns.general(r.id, reads, of);
    this.#add({ terms: [{ term, times: 1 }] }, { sides: both });
  }

  /** Adds a condition. Two unknowns can have the same term, and it is in the sum once then. */
  #add(sum: Sum, equation: Equation): void {
    this.#equations.push(equation);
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
}

/** One side of a relation: an unknown, a sum of unknowns, or an expression, which can count some times. */
export type Side =
  | { readonly id: string }
  | { readonly form: Poly }
  | { readonly said: SaidAt; readonly times?: string };
type Sides = readonly [Side, Side];

/** A condition as the circuit and the sheet say it. */
export type Equation =
  /** The currents of some transistors for each metre of width, each to a power, have this product. */
  | { readonly densities: readonly (readonly [dev: Device, power: number])[]; readonly are: Logs }
  /** What a table gives for a transistor is also this sum. */
  | { readonly dev: Device; readonly quantity: string; readonly is: Poly }
  /** This sum is zero. */
  | { readonly sum: Poly }
  /** The two sides are equal. */
  | { readonly sides: Sides };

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

const isSumOfUnknowns = (form: Poly | undefined): boolean =>
  !!form &&
  !hasOpaque(form) &&
  [...form.keys()].every((m) => m === '' || factorsOf(m).length === 1);

/** What a voltage source says of its nodes: the voltage between them, without its value. */
const nodesIn = (form: Poly): Poly =>
  new Map([...form].filter(([x]) => partsOf(x).kind === 'node'));
