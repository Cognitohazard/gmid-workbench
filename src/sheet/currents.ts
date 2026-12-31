// The direct currents of a circuit as quantities of its graph. Each transistor has a drain current,
// and each resistor, current source and voltage source has a current of its own. Kirchhoff's current
// law is one straight line in these currents at each node that no source holds. It reads the wiring and
// no values. Pure; zero DOM.

import { nodeRules, type NodeCurrent } from './balances';
import type { FlatCircuit, FlatElement } from './flat';
import type { LineLaw } from './laws';
import { add, constantOf, factorsOf, rankOf, type Poly } from './linear';
import { ONE, Sums, negative, productOf, times, type Product, type Sloped } from './products';
import type { Level } from './meaning';
import type { EqualStatement } from './plan';
import { childPath } from './types';

/** The unknown that stands for the current of a component. A positive one flows from its first node to
 *  its second. */
export const componentId = ({ sheet, element }: FlatElement): string =>
  `i:${childPath(sheet.inst, element.name)}`;

/** The unknown that stands for the current of a node's branch. */
export const idOf = (c: NodeCurrent): string =>
  'device' in c ? `d:${c.device.at.path}id` : componentId(c.element);

/** A drain current that the line of a transistor states. */
export interface CurrentStatement {
  /** The unknown that it is about. */
  readonly id: string;
  /** The transistor, as a message names it. */
  readonly label: string;
  readonly expr: { readonly src: string; readonly at: Level };
  /** What a gm and a gm/ID that give the current say without a division, so that it can give the gm/ID. */
  readonly product?: EqualStatement;
}

/** Kirchhoff's current law, one row for each node whose currents balance: the sum of its currents, with
 *  the ones that arrive positive, is zero. The current of a voltage source is what its two nodes need, so
 *  the rows of the two are added and it drops out. */
export function currentLaws(flat: FlatCircuit): Poly[] {
  // Which way a source carries its current is read as the sheet draws it, from its first node to its
  // second, because the wiring is read before any value.
  let rows = [...nodeRules(flat, () => 1).values()].flatMap(({ currents, rule }) =>
    rule === 'balanced'
      ? [currents.reduce<Poly>((row, c) => add(row, new Map([[idOf(c), 1]]), c.into), new Map())]
      : [],
  );
  for (const e of flat.elements) {
    if (e.element.kind !== 'V') continue;
    const id = componentId(e);
    const by = rows.find((row) => row.has(id));
    if (!by) continue;
    rows = rows.filter((row) => row !== by).map((row) => without(row, id, by));
  }
  return rows.filter((row) => row.size);
}

/** `row` with the current `id` replaced by what `by` says that it is. */
const without = (row: Poly, id: string, by: Poly): Poly => {
  const c = row.get(id);
  return c === undefined ? row : add(row, by, -c / (by.get(id) as number));
};

/** A transistor whose current, width and current density belong together, by their unknowns. */
export interface SizedLine {
  readonly id: string;
  readonly W: string;
  readonly density: string;
  /** Its width as its line states it, as a form, and what that line says. */
  readonly width?: Poly;
  readonly typed?: LineLaw;
  /** What places it: its current over its width where its line states nothing else (`size`), or another
   *  quantity (`point`). A line that leaves this to the circuit is `open`: its nodes place it where they
   *  give its V_GS, and else its size does. */
  readonly placed: 'size' | 'point' | 'open';
  /** Whether the circuit gives its current, because its line leaves that out. */
  readonly isAsked?: boolean;
  /** Whether its current can have either sign (flowsEitherWay). */
  readonly isEitherWay?: boolean;
  /** Whether its line states its width, or another quantity that scales with it, and no current. */
  readonly isScaled?: boolean;
}

/** A sum: the coefficient of each current and of each width, and under `''` what has none. */
export type Row = ReadonlyMap<string, Product>;

/** The unknowns that have a value so far. */
interface Known {
  has(id: string): boolean;
}

/** What a search has to meet: a sum of currents that is zero, a ratio of current densities that is one,
 *  where a common current drops out of what is said, or a width that a line types. */
export type Balance =
  | { readonly currents: Poly }
  | { readonly ratio: Product }
  | { readonly width: { readonly W: string; readonly form: Poly; readonly typed?: LineLaw } };

/** A number between 1 and 2 for each whole number. No sum of them, each with a rational factor, is zero,
 *  because the sines of the whole numbers are linearly independent. Two currents that are not equal
 *  therefore never cancel. */
const unrelated = (n: number): number => (3 + Math.sin(n)) / 2;

/** The row that says that a current or a width is a sum of other ones. */
const givenAs = (id: string, sum: Row): Row => new Map([...sum, [id, negative(ONE)]]);

/** The row that says that the current of a transistor is its current density times its width. */
const sizeOf = ({ id, W, density }: SizedLine): Row =>
  givenAs(id, new Map([[W, productOf([density])]]));

/** A sum of currents whose coefficients are numbers, as a form. */
const plainRow = (row: Row): Poly => new Map([...row].map(([id, { k }]) => [id, k]));

/** What a circuit gives from the values that are known so far. */
export interface Flows {
  /** Each current that is not known, as a sum of known ones. */
  readonly currents: ReadonlyMap<string, Row>;
  /** The current density of each transistor that its current over its width places, where that follows
   *  from other current densities and from no current. It is a sum too, with one part. */
  readonly densities: ReadonlyMap<string, Row>;
}

/**
 * The currents and the widths of a circuit as the unknowns of one linear system. Its rows are Kirchhoff's
 * current law, each width that the sheet ties to another one, and for each transistor its current as its
 * current density times its width. The system is solved with names in the place of numbers, so a scale
 * that all currents share drops out. The current of one half of a matched pair with a mirror is then the
 * tail current times a ratio of current densities, and nothing searches for it.
 */
export class FlowSystem {
  readonly sums = new Sums();
  /** The currents and the widths. */
  readonly columns: ReadonlySet<string>;
  /** The current densities that a current over a width gives. Each comes with what it is by other ones,
   *  or null where only the current and the width give it. */
  private readonly bySize: Map<string, Product | null>;
  private readonly laws: readonly Row[];
  private readonly widths: ReadonlySet<string>;
  /** The last result of sumsFrom, by the currents that it is from. */
  private last?: { readonly from: string; readonly sums: ReadonlyMap<string, Poly> };

  constructor(
    laws: readonly Poly[],
    private readonly lines: readonly SizedLine[],
    private readonly ids: ReadonlyMap<string, string>,
    /** What two currents or widths are compared by, where either could be given. */
    private readonly rankOf: (id: string) => string = (id) => id,
  ) {
    this.laws = laws.map((row) => new Map([...row].map(([id, c]) => [id, productOf([], c)])));
    this.widths = new Set(lines.map((l) => l.W));
    this.bySize = new Map(lines.flatMap((l) => (l.placed === 'size' ? [[l.density, null]] : [])));
    const currents = [...laws.flatMap((row) => [...row.keys()]), ...lines.map((l) => l.id)];
    this.columns = new Set([...currents, ...this.widths]);
  }

  /** Notes that the size of a transistor places it, and what its current density is by other ones. */
  placeBySize(density: string, by: Product | null): void {
    this.bySize.set(density, by);
  }

  /** The currents that Kirchhoff's current law alone gives from the `known` ones, each as their sum.
   *  Most follow from one node. Two resistors from the two halves of a pair to its tail need the balances
   *  of three nodes together. */
  sumsFrom(known: Known): ReadonlyMap<string, Poly> {
    const flowing = [...this.columns].filter((x) => !this.widths.has(x) && known.has(x));
    const from = flowing.join();
    if (this.last?.from !== from) {
      const sums = new Map<string, Poly>();
      for (const [id, row] of this.solve(this.laws, (x) => (known.has(x) ? undefined : x)))
        if ([...row.keys()].every((x) => known.has(x))) sums.set(id, plainRow(row));
      this.last = { from, sums };
    }
    return this.last.sums;
  }

  /** What the whole system gives from the `known` values. `amounts` and `said` have each current that
   *  something gives already: as a form, and as a sum of other currents where it is one. */
  given(known: Known, amounts: ReadonlyMap<string, Poly>, said: Flows['currents']): Flows {
    const rows = [...this.laws, ...this.rows(known, amounts, said)];
    const isOpen = (row: Row): boolean => [...row.keys()].some((x) => x !== '' && !known.has(x));
    const rank = (x: string): string => this.rank(x, known);
    const found = this.solve(rows.filter(isOpen), rank);
    const currents = new Map(
      [...found].filter(([id, row]) => !known.has(id) && !this.widths.has(id) && !isOpen(row)),
    );
    // What the known currents and widths have in common drops out of a ratio of the two.
    const all = this.solve(
      rows.filter((row) => !isOpen(row)),
      rank,
      found,
    );
    const densities = new Map<string, Row>();
    for (const { id, W, density, placed } of this.lines) {
      if (placed === 'point' || known.has(density)) continue;
      const [current, width] = [id, W].map((x) => all.get(x) ?? new Map([[x, ONE]]));
      const ratio = this.ratioOf(current, width);
      if (!ratio) continue;
      const reads = [...this.sums.termsOf(ratio)];
      const isShare = this.lines.some((l) => reads.includes(l.density));
      if (isShare && !reads.some((x) => this.columns.has(x)))
        densities.set(density, new Map([['', ratio]]));
    }
    return { currents, densities };
  }

  /** One sum over another where every part of the two has one ratio, or undefined. */
  private ratioOf(over: Row, under: Row): Product | undefined {
    const [first, ...rest] = [...over].map(([x, c]) => times(c, under.get(x) ?? ONE, -1));
    const isOne =
      over.size === under.size &&
      [...over.keys()].every((x) => under.has(x)) &&
      rest.every((c) => !this.sums.of([c, negative(first)]).k);
    return isOne ? first : undefined;
  }

  /** Whether each balance holds at any value of what its currents depend on, by what gives them
   *  (`amounts` and `said`). One that holds only at the solution of a search does not. */
  isBalanced(amounts: ReadonlyMap<string, Poly>, said: Flows['currents']): boolean {
    const all: Known = { has: () => true };
    const found = this.solve(this.rows(all, amounts, said), (x) => this.rank(x, all));
    return this.laws.every((row) => this.valueOf(this.put(row, found)).k === 0);
  }

  /**
   * What the sheet and Kirchhoff's current law say that the choice of the givers does not meet by itself:
   * the balances of nodes, the typed widths of transistors that their table sizes, and the size of a
   * transistor whose current, width and current density all follow from others. Each says something that
   * the ones before it don't, so a search has to meet it. `known` says what gives each width, and `tabled`
   * has what the circuit says of each current that the table gives.
   */
  unmet(
    known: { by(id: string): string | undefined },
    amounts: ReadonlyMap<string, Poly>,
    said: Flows['currents'],
    tabled: Flows['currents'],
  ): Balance[] {
    const all: Known = { has: () => true };
    const isTied = (l: SizedLine): boolean => known.by(l.W)?.startsWith('g:') === true;
    const isMet = (l: SizedLine): boolean =>
      !isTied(l) || !amounts.has(l.id) || this.bySize.get(l.density) === null;
    const isPlain = (row: Row): boolean => [...row.values()].every((c) => !c.of.size);
    // A current that is a difference of others can be zero. A balance of two currents reads those others in
    // its place, because it is a ratio.
    const flowing = this.flowing(all, amounts, said);
    const isGiven = new Set(flowing.map(([id]) => id));
    const sums = this.solve(
      flowing.map(([id, sum]) => givenAs(id, sum)),
      (x) => (isGiven.has(x) ? x : undefined),
    );
    const differences = new Map(
      [...sums].filter(([, sum]) => [...sum.values()].some((c) => c.k < 0)),
    );
    const balance = (row: Row): Balance => {
      const whole = row.size === 2 ? this.put(row, differences) : row;
      return { currents: plainRow(isPlain(whole) ? whole : row) };
    };
    const says: { readonly row?: Row; readonly own: Balance }[] = [
      ...[...tabled].map(([id, sum]) => {
        const row = givenAs(id, sum);
        const ratio = times(this.valueOf(sum), productOf([id]), -1);
        return { row, own: isPlain(row) ? balance(row) : { ratio } };
      }),
      ...this.laws.map((row) => ({ row, own: balance(row) })),
      ...this.lines.flatMap((l) =>
        l.width && !isTied(l)
          ? [
              {
                row: this.equal(l.W, l.width, all)[0],
                own: { width: { W: l.W, form: l.width, typed: l.typed } },
              },
            ]
          : [],
      ),
      ...this.lines.flatMap((l) => {
        const ratio = times(productOf([l.density, l.W]), productOf([l.id]), -1);
        return isMet(l) ? [] : [{ row: sizeOf(l), own: { ratio } }];
      }),
    ];
    const given = [
      ...this.rows(all, amounts, said, isTied, isMet),
      ...[...this.bySize].flatMap(([density, by]) =>
        by ? [new Map([['', this.sums.of([by, negative(productOf([density]))])]])] : [],
      ),
    ];
    const rows = says.flatMap(({ row }) => row ?? []);
    const isNew = this.newAfter(given, rows, amounts, said);
    const rank = (x: string): string => this.rank(x, all);
    let found = this.solve(given, rank);
    const densities = new Set(this.lines.map((l) => l.density));
    return says.flatMap(({ row, own }) => {
      if (!row) return [own];
      if (!isNew.has(row)) return [];
      const left = this.put(row, found);
      found = this.solve([left], rank, found);
      const [ratio] = this.sums.differences([...left.values()]).flatMap(([plus, minus]) => {
        const isOne = plus.length === 1 && minus.length === 1;
        const whole = isOne ? times(plus[0], negative(minus[0]), -1) : ONE;
        return isOne && [...whole.of.keys()].every((x) => densities.has(x)) ? [whole] : [];
      });
      return [ratio ? { ratio } : own];
    });
  }

  /**
   * The `rows` that each say something that the `given` ones and the ones before it don't. A row can follow
   * from others through a product of two values, as the width of the second half of a pair does from its
   * current. So the rows are compared by their slopes at a point where the laws, the widths and the typed
   * currents all hold. The numbers there are any that have no relation to one another.
   */
  private newAfter(
    given: readonly Row[],
    rows: readonly Row[],
    amounts: ReadonlyMap<string, Poly>,
    said: Flows['currents'],
  ): Set<Row> {
    const all: Known = { has: () => true };
    const typed = [...amounts].flatMap(([id, form]) =>
      said.has(id) ? [] : this.equal(id, form, all),
    );
    const widths = this.lines.flatMap((l) => this.equal(l.W, l.width, all));
    const held = this.solve([...this.laws, ...widths, ...typed], (x) => this.rank(x, all));
    const point = new Map<string, number>();
    const valueOf = (x: string): number => {
      if (!point.has(x)) point.set(x, unrelated(point.size + 1));
      return point.get(x)!;
    };
    for (const [x, row] of held) point.set(x, this.slopesOf(row, valueOf).value);
    for (const { id, W, density } of this.lines) point.set(density, valueOf(id) / valueOf(W));
    const slopes = (row: Row): Poly => this.slopesOf(row, valueOf).slopes;
    const { independent } = rankOf([...given, ...rows].map(slopes));
    return new Set(independent.flatMap((i) => rows[i - given.length] ?? []));
  }

  /** The order in which a row gives one of its values: one that is not known, then a width, so that what
   *  stays is a known current. */
  private rank(x: string, known: Known): string {
    return `${known.has(x) ? 1 : 0}${this.widths.has(x) ? 0 : 1}${this.rankOf(x)}`;
  }

  /** The rows of the transistors, and those of the currents that something gives already. */
  private rows(
    known: Known,
    amounts: ReadonlyMap<string, Poly>,
    said: Flows['currents'],
    isTied = (_: SizedLine): boolean => true,
    // The current density of a transistor that its current and its width place says nothing more.
    isSized = (l: SizedLine): boolean => !this.bySize.has(l.density),
  ): Row[] {
    return [
      ...this.lines.filter(isTied).flatMap(({ W, width }) => this.equal(W, width, known)),
      ...this.lines.filter((l) => known.has(l.density) && isSized(l)).map(sizeOf),
      ...this.flowing(known, amounts, said).map(([id, sum]) => givenAs(id, sum)),
    ];
  }

  /** Each current that something gives already, with the sum that gives it. */
  private flowing(
    known: Known,
    amounts: ReadonlyMap<string, Poly>,
    said: Flows['currents'],
  ): (readonly [string, Row])[] {
    const others = [...amounts].flatMap(([id, amount]) => {
      const sum = said.has(id) ? undefined : this.sumOf(id, amount, known);
      return sum ? [[id, sum] as const] : [];
    });
    return [...others, ...said];
  }

  /** What says that a current or a width is a form. */
  private equal(x: string, form: Poly | undefined, known: Known): Row[] {
    const sum = this.sumOf(x, form, known);
    return sum ? [givenAs(x, sum)] : [];
  }

  /** The sum that gives a current or a width by a form. The graph reads no typed number, so one that is a
   *  number is a known value like any other. */
  private sumOf(x: string, form: Poly | undefined, known: Known): Row | undefined {
    const sum = form && constantOf(form) === undefined ? this.rowOf(form, known) : undefined;
    return sum?.has(x) ? undefined : sum;
  }

  /** A form as a row, or undefined where it reads something that is not known, or a product of two
   *  currents or widths. */
  private rowOf(form: Poly, known: Known): Row | undefined {
    const row = new Map<string, Product[]>();
    for (const [key, k] of form) {
      const terms = factorsOf(key).map((f) => this.ids.get(f));
      const columns = terms.filter((x) => x !== undefined && this.columns.has(x));
      const others = terms.filter((x) => x !== undefined && !this.columns.has(x)) as string[];
      if (columns.length + others.length < terms.length || columns.length > 1) return undefined;
      if (!others.every((x) => known.has(x))) return undefined;
      const x = columns[0] ?? '';
      row.set(x, [...(row.get(x) ?? []), productOf(others, k)]);
    }
    return new Map([...row].map(([x, of]) => [x, this.sums.of(of)]));
  }

  /** Solves some rows one after the other, after the ones that gave `before`. Each gives one of its
   *  values, the first by `rank`, from the ones that no row gives. One without a rank is never given. */
  private solve(
    rows: readonly Row[],
    rank: (x: string) => string | undefined,
    before?: ReadonlyMap<string, Row>,
  ): Map<string, Row> {
    const found = new Map(before);
    for (const given of rows) {
      const row = this.put(given, found);
      // Where one value alone is left, a sum of current densities times it is zero. The sum is then
      // zero, not the value, and the row says something about the current densities. The same holds for
      // a difference of current densities that all values of the row are multiplied by.
      if (row.size === 1 && [...row.values()][0].of.size) continue;
      if (this.sums.differences([...row.values()]).length) continue;
      let own: string | undefined;
      let first: string | undefined;
      for (const [x, c] of row) {
        const at = x === '' ? undefined : rank(x);
        if (at === undefined || (first !== undefined && first < at)) continue;
        // A difference of current densities is zero where two sides are equal, so nothing is divided by it.
        if (!this.sums.differences([c]).length) [own, first] = [x, at];
      }
      if (own === undefined) continue;
      const by = row.get(own)!;
      const how = new Map<string, Product>();
      for (const [x, c] of row) if (x !== own) how.set(x, negative(times(c, by, -1)));
      const now = new Map([[own, how]]);
      for (const [x, was] of found) if (was.has(own)) found.set(x, this.put(was, now));
      found.set(own, how);
    }
    return found;
  }

  /** A row with each value that `found` gives replaced by what gives it. */
  private put(row: Row, found: ReadonlyMap<string, Row>): Row {
    if (![...row.keys()].some((x) => found.has(x))) return row;
    const parts = new Map<string, Product[]>();
    const add = (x: string, c: Product): void => {
      const of = parts.get(x);
      if (of) of.push(c);
      else parts.set(x, [c]);
    };
    for (const [x, c] of row) {
      const by = found.get(x);
      if (by) for (const [y, d] of by) add(y, times(c, d));
      else add(x, c);
    }
    const out = new Map<string, Product>();
    for (const [x, of] of parts) {
      const c = this.sums.of(of);
      if (c.k) out.set(x, c);
    }
    return out;
  }

  /** The value of a sum of currents and widths where each term has a number, and its slope along each term. */
  private slopesOf(row: Row, valueOf: (term: string) => number): Sloped {
    let value = 0;
    let slopes: Poly = new Map();
    for (const [x, c] of row) {
      const by = this.sums.slopesOf(c, valueOf);
      const at = x === '' ? 1 : valueOf(x);
      value += by.value * at;
      slopes = add(slopes, by.slopes, at);
      if (x !== '') slopes = add(slopes, new Map([[x, by.value]]));
    }
    return { value, slopes };
  }

  /** A sum of currents and widths as one product. */
  valueOf(row: Row): Product {
    return this.sums.of([...row].map(([x, c]) => (x === '' ? c : times(c, productOf([x])))));
  }
}
