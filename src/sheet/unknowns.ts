// The unknowns in the conditions that some values of a sheet have to meet (conditions.ts). It holds what gives each of
// them: a number, a sum or a product of others, a table, an expression, or the search itself. From this it reads each
// unknown while the values to find lie in ranges, and it writes the terms of the sums that the search adds up (cut.ts).
// Pure; zero DOM.

import { widthPower } from '../derive';
import { nodeOfName, parse, type ExprNode } from '../expr';
import type { DeviceTable } from '../types';
import type { Circuit } from './circuit';
import type { Box, OpenValue, Sum, Term } from './cut';
import {
  DeviceSpans,
  deviceOf,
  exp,
  ln,
  NoValue,
  placingCurve,
  stop,
  VOLTAGES,
  type Device,
  type PlacingCurve,
  type ProofReading,
  type Reading,
} from './devicespan';
import { flatCircuit } from './flat';
import type { Summand } from './graph';
import { atomPoly, constPoly, factorsOf, replaced, scale, type Poly } from './linear';
import { waysOf } from './currentspan';
import { insteadOf, type Same } from './halves';
import { flowsEitherWay } from './lines';
import { partsOf } from './meaning';
import { sloping } from './tablelines';
import { axisDirection } from './forms';
import { placedBy } from './transistor';
import { capacitanceOver } from './capacitance';
import type { Relations, Said } from './relations';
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
  /** The typed values that are open, by their ids. The caller gives them numbers, and the conditions hold for any of
   *  them in its range. */
  readonly opened?: ReadonlySet<string>;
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

/** How far a value to find moves for one unit of its logarithm. With it, a W that is known to 0.04 % is as narrow
 *  as a voltage that is known to 20 µV. */
const PER_LOG = 0.05;

/** The range of a W [m] that the sheet doesn't limit. */
export const WIDTHS: Range = [1e-9, 1];
/** The range of a drain current [A] that the sheet doesn't limit. It holds the current of each W in WIDTHS, because a
 *  proof removes only what lies in it. A table holds currents down to about 1e-26 A, and a transistor that is off carries
 *  less at a small V_DS. */
const CURRENTS: Range = [1e-40, 1e6];

/** An expression at a level of the sheet, with the unknowns that its names stand for. */
export type SaidAt = Pick<Said, 'expr' | 'at' | 'binds'>;

/** A coefficient below this part of the largest one of its row is what rounding leaves of zero. */
const ROUNDING = 1e-9;

/** A product of powers, as a line of logarithms: `k` and `of` times each logarithm. */
export interface Logs {
  readonly k: number;
  readonly of: ReadonlyMap<string, number>;
}

/** What gives an unknown, as the sheet and the tables say it. */
export type GivenBy =
  /** A quantity that a transistor has at its voltages, with its width. */
  | { readonly dev: Device; readonly quantity: string }
  /** The width at which a quantity of a transistor has its known value. */
  | { readonly dev: Device; readonly widthBy: string }
  | { readonly said: SaidAt }
  | { readonly form: Poly }
  /** The capacitance of a node. */
  | { readonly capacitance: string };

/** What stands for an unknown: its number, a value to find, a sum or a product of others, or what gives it. */
export type StandsFor =
  | { readonly number: number }
  | { readonly place: number; readonly isLog: boolean }
  | { readonly sum: Poly }
  | { readonly product: Logs }
  | GivenBy;

const logsOf = (id: string, power = 1): Logs => ({ k: 0, of: new Map([[id, power]]) });
export const numberLogs = (x: number): Logs => ({ k: Math.log(Math.abs(x)), of: new Map() });
export function addLogs(a: Logs, b: Logs, by = 1): Logs {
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

export const isOpaque = (factor: string): boolean => /[(~]/.test(factor.replace(/V\(\w+\)$/, ''));
export const hasOpaque = (form: Poly): boolean =>
  [...form.keys()].flatMap(factorsOf).some(isOpaque);

/** A product as a line of logarithms, or undefined where a factor is no unknown. */
export function powersOf(m: string, c: number): Logs | undefined {
  const factors = factorsOf(m);
  if (factors.some(isOpaque)) return undefined;
  return factors.reduce((all, id) => addLogs(all, logsOf(id)), {
    k: Math.log(c),
    of: new Map(),
  } as Logs);
}

/** Whether a param is a voltage, by its path: that of a node, or one in volts. */
export function isVoltageIn({ levels }: Circuit, param: string): boolean {
  const { path, name } = partsOf(`p:${param}`);
  const own = levels.get(path)?.place.params.find((p) => p.name === name);
  return nodeOfName(name) !== undefined || own?.unit === 'V';
}

/** The expression that a value, an equation or the current of a source is, by its id. */
export const expressionsIn = ({ laws, algebra }: Relations): ReadonlyMap<string, Said> =>
  new Map(
    [...laws, ...algebra].flatMap(({ gives, said, across }): [string, Said][] =>
      gives?.length === 1 && said?.length === 1 && !across ? [[gives[0], said[0]]] : [],
    ),
  );

/** What gives each unknown, and the terms that read them. */
export class Unknowns {
  /** What is known, with the number of each unknown worked out once. */
  readonly known: Known;
  /** The numbers that are worked out. More of them can be added before anything is read. */
  readonly numbers = new Map<string, number | undefined>();
  /** What each unknown of the other half is, where the circuit has two equal halves (halves.ts). */
  readonly same: ReadonlyMap<string, Same>;
  /** Each unknown that a relation gives as a sum of others. */
  readonly lines = new Map<string, Poly>();
  /** Each unknown that a relation gives as a product of others. */
  readonly logs = new Map<string, Logs>();
  /** Each unknown that a table or an expression gives, with the unknowns that it reads. `isLog` says that it gives
   *  the logarithm. */
  readonly given = new Map<
    string,
    {
      readonly reads: readonly string[];
      readonly isLog?: true;
      readonly line?: (r: Reading) => Tilted;
      readonly of: (r: Reading) => Tilted;
      /** The column of a table that gives it for each metre of width. */
      readonly column?: readonly [dev: Device, name: string];
      readonly by: GivenBy;
    }
  >();
  /** The transistors whose tables are read, by their paths. */
  readonly devices = new Map<string, Device>();
  /** What reads these tables over ranges. */
  readonly spans: DeviceSpans;
  /** The values to find, with the place of each one. */
  readonly values: (OpenValue & { readonly isLog: boolean })[] = [];
  readonly places = new Map<string, number>();
  /** The terms of the sums. */
  readonly terms: Term[] = [];
  /** Whether each term was read once, so that none of them still stops the writing. */
  isWritten = false;
  /** Whether every value that is found has its place, so that a form can be a list of numbers. */
  isComplete = false;

  readonly #all: Relations;
  #expressions?: ReadonlyMap<string, Said>;
  readonly #termAt = new Map<string, number>();
  readonly #straights = new Map<Poly, Straight | null>();
  readonly #tables: DeviceTable[] = [];
  /** The quantities that the sheet gives each transistor when it calculates it. */
  readonly #states = new Map<string, Map<string, number>>();

  constructor(
    readonly circuit: Circuit,
    all: Relations,
    known: Known,
  ) {
    this.#all = all;
    // Two equal halves can still have an operating point at which they differ.
    this.same = known.isPartial ? new Map() : circuit.tree.same;
    this.known = {
      ...known,
      numberOf: (id) => {
        if (!this.numbers.has(id)) this.numbers.set(id, known.numberOf(id));
        return this.numbers.get(id);
      },
    };
    this.spans = new DeviceSpans(
      {
        rangeOf: (form, r) => this.#rangeOf(form, r),
        poly: (form, r) => this.poly(form, r),
        value: (id, r) => this.#value(id, r),
        ln: (id, r) => this.ln(id, r),
      },
      known.proof,
    );
  }

  /** Whether the conditions give an unknown its value. */
  isGiven(id: string): boolean {
    return (
      this.known.numberOf(id) !== undefined ||
      this.places.has(id) ||
      this.lines.has(id) ||
      this.logs.has(id) ||
      this.given.has(id)
    );
  }

  /** What an unknown is in a circuit with two equal halves, of which one is calculated. */
  ofHalf(id: string): Same {
    return (this.same.size && insteadOf(this.same, id)) || { id, sign: 1 };
  }

  /** An unknown as a form: its number where it has one. */
  atom(id: string): Poly {
    const { id: own, sign } = this.ofHalf(id);
    const v = this.known.numberOf(own);
    return scale(v === undefined ? atomPoly(own) : constPoly(v), sign);
  }

  /** The sign of a voltage of a transistor in its table. The laws of the wiring have its size. */
  signOf(id: string): 1 | -1 {
    const { kind, path, name } = partsOf(id);
    const table = kind === 'device' ? this.circuit.levels.get(path)?.table : undefined;
    return (table && VOLTAGES.has(name) && axisDirection(table, name)) || 1;
  }

  /** Notes that a sum that is zero gives `out` by the other values in it. */
  define(out: string, form: Poly): void {
    const by = scale(form, -1 / form.get(out)!);
    by.delete(out);
    for (const [id, line] of this.lines)
      if (line.has(out))
        this.lines.set(
          id,
          replaced(line, (x) => (x === out ? by : undefined)),
        );
    this.lines.set(out, by);
  }

  /** A form without the unknowns that are sums of others. */
  replaced(form: Poly): Poly {
    return replaced(form, (x) => this.lines.get(x));
  }

  /** A product without the values that follow from others by a product. */
  powers(of: Logs): Logs {
    return [...of.of].reduce((all, [id, n]) => addLogs(all, this.logs.get(id) ?? logsOf(id), n), {
      k: of.k,
      of: new Map(),
    } as Logs);
  }

  /** The unknowns behind some others that nothing gives. */
  rootsOf(ids: Iterable<string>): Set<string> {
    const all = new Set(ids);
    for (const id of all) for (const x of this.#behind(id)) all.add(x);
    return all;
  }

  #behind(id: string): Iterable<string> {
    if (this.known.numberOf(id) !== undefined) return [];
    const line = this.lines.get(id);
    if (line) return [...line.keys()].flatMap(factorsOf);
    const logs = this.logs.get(id);
    if (logs) return logs.of.keys();
    return this.given.get(id)?.reads ?? [];
  }

  /** Some unknowns, with what gives each one that only an expression reads (#beside) in its place. */
  behindRead(ids: Iterable<string>): string[] {
    const all = new Set([...ids].map((id) => this.ofHalf(id).id));
    const isBeside = (id: string): boolean => !this.isGiven(id);
    for (const id of all) {
      if (!isBeside(id)) continue;
      const { kind, path, name } = partsOf(id);
      const said = kind === 'device' ? undefined : this.#saidOf(id);
      const parts = said ? [said] : kind === 'device' ? [] : this.capacitanceParts(id);
      const reads =
        kind === 'device'
          ? [...this.readsOf(this.device(path).volts), ...(widthPower(name) ? [`d:${path}W`] : [])]
          : parts.flatMap((part) => Object.values(('said' in part ? part.said : part).binds));
      for (const x of reads) all.add(this.ofHalf(x).id);
    }
    return [...all].filter((id) => !isBeside(id));
  }

  /** The unknowns in some forms. */
  readsOf(forms: readonly Poly[]): string[] {
    return [...new Set(forms.flatMap((f) => [...f.keys()].flatMap(factorsOf)))];
  }

  /** The curve on which the sheet places the operating point of a transistor, or undefined where it reads the table at
   *  its voltages, or a column of it such as its current for each metre of width. */
  placing(path: string): PlacingCurve | undefined {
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
  isEither(path: string): boolean {
    if (!this.known.proof) {
      const { line } = this.circuit.levels.get(path) ?? {};
      const W = this.known.numberOf(`d:${path}W`) ?? 0;
      return !!line && (flowsEitherWay(line) || (W > 0 && !!waysOf(line).switch));
    }
    const [least] = this.known.currentIn?.(`d:${path}id`) ?? [-Infinity];
    return least < 0;
  }

  /** A transistor as its table is read. */
  device(path: string): Device {
    let dev = this.devices.get(path);
    if (dev) return dev;
    const { table, line } = this.circuit.levels.get(path) ?? {};
    const [L, W] = [`d:${path}L`, `d:${path}W`].map((id) => this.known.numberOf(id));
    if (!table || !line || L === undefined || line.capacitor) return stop(`no table for ${path}`);
    if (W !== undefined && !(W > 0)) return stop(`${path} has no possible width`);
    const placed = [...this.#all.placed].find(([lv]) => lv.path === path)?.[1];
    const isDiode = line.diode === true || placed?.d === placed?.g;
    const volts = (['vds', 'vsb', 'vgs'] as const).map((q) => {
      const id = `d:${path}${q}`;
      return this.replaced(scale(this.atom(id), this.signOf(id)));
    });
    dev = deviceOf({
      ...{ path, by: this.placing(path), table, line, L, W, volts, isDiode },
      isEither: this.isEither(path),
      proof: this.known.proof,
    });
    this.devices.set(path, dev);
    return dev;
  }

  /** The range of a form. */
  #rangeOf(form: Poly, r: Reading): Range {
    const straight = this.#straight(form);
    return straight ? overStraight(straight, r) : this.poly(form, r).value;
  }

  /** A form in the values to find alone, if it is one. The tables are read many times, so it is made once. */
  #straight(form: Poly): Straight | undefined {
    const known = this.#straights.get(form);
    if (known !== undefined || !this.isComplete) return known ?? undefined;
    const isOwn = (id: string): boolean =>
      this.places.has(id) &&
      !this.#isLog(id) &&
      this.known.numberOf(id) === undefined &&
      ![this.lines, this.logs, this.given].some((of) => of.has(id));
    const own = [...form].filter(([m]) => m !== '');
    const at = own.every(
      ([m]) => !isOpaque(m) && factorsOf(m).length === 1 && isOwn(factorsOf(m)[0]),
    )
      ? {
          k: form.get('') ?? 0,
          of: own.map(([m, by]) => ({ place: this.placeFor(factorsOf(m)[0]), by })),
        }
      : null;
    this.#straights.set(form, at);
    return at ?? undefined;
  }

  /** What the calculation adds up to the capacitance of a node. */
  capacitanceParts(id: string): readonly Summand[] {
    const { sum: parts } =
      this.circuit.graph.relations.find((x) => x.sum && x.determines === id) ?? {};
    return parts ?? stop(`nothing adds up to ${id}`);
  }

  /** The capacitance of a node, as the calculation adds it up (Summand). */
  capacitance(id: string, r: Reading): Tilted {
    const of = this.capacitanceParts(id).map(({ said, charge }) =>
      charge
        ? capacitanceOver(charge, (name) => this.read(said.binds[name], r))
        : this.expression(said, r),
    );
    return of.reduce(sum, pointSpan(0) as Tilted);
  }

  /** Ranges of the values to find, before anything is read over them. */
  reading(
    low: Float64Array,
    high: Float64Array,
    isSloped = false,
    isClamped = isSloped,
    around?: Reading,
  ): Reading {
    const of = { low, high, isSloped, isClamped, known: new Map(), lacksSlope: false };
    return { ...of, isBeside: false, ...(around ? { around } : {}) };
  }

  /** One place, where expressions are read beside the conditions. */
  readingBeside(place: Float64Array): Reading {
    return { ...this.reading(place, place, true), isBeside: true };
  }

  /** The place of a value to find. */
  placeFor(id: string): number {
    const known = this.places.get(id);
    if (known !== undefined) return known;
    const { kind, path, name } = partsOf(id);
    const range = this.known.rangeOf(id);
    const isSigned = kind === 'device' && name === 'id' && this.isEither(path);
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
            : // Nothing searches the current of a component over its range (opensheet.ts).
              kind === 'component' && this.known.opened
              ? this.#currents(id, true)
              : (this.#inTable(id) ?? stop(`${id} has no range`)));
    const [low, high] = isLog
      ? own.map((x) => PER_LOG * Math.log(x))
      : kind === 'node'
        ? this.#withFollowers(id, own)
        : own;
    const [least, most] = (!range && this.known.opened && this.#inTable(id, true)) || own;
    const beyond = least < own[0] || most > own[1] ? { beyond: [least, most] as const } : {};
    const at = this.values.push({ low, high, group: 0, isLog, ...beyond }) - 1;
    this.places.set(id, at);
    return at;
  }

  /** The range of a node voltage in which each node that follows from it alone has a voltage that it can have. */
  #withFollowers(id: string, own: Range): Range {
    let [low, high] = own;
    for (const [w, form] of this.lines) {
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

  /** The voltages of a transistor that its table holds. Where a transistor can be outside its table, they go on to what
   *  the sources of the circuit can give. */
  #inTable(id: string, hasOutside = !!this.known.proof?.hasOutside): Range | undefined {
    const { kind, path, name } = partsOf(id);
    const table = kind === 'device' ? this.circuit.levels.get(path)?.table : undefined;
    const values = table?.grid.axes.find((a) => a.name === name)?.values;
    if (!values?.length) return undefined;
    const [low, high] = [Math.min(...values), Math.max(...values)];
    if (!hasOutside) return [low, high];
    const [least, most] = this.known.nodeRange(name === 'vgs' && this.#isOnGates(path));
    const [lowest, highest] = this.known.nodeRange(false);
    return [Math.min(low, least - highest), Math.max(high, most - lowest)];
  }

  /** Whether only gates connect to the gate of a transistor. It can then lie past the sources. */
  #isOnGates(path: string): boolean {
    const { devices } = flatCircuit(this.circuit.tree.levels.values());
    const gate = devices.find(({ at }) => at.path === path)?.on.g;
    return gate !== undefined && this.#all.nodes.get(gate)?.kind === 'gates';
  }

  /** The logarithm of a value that is looked for by it. */
  #isLog(id: string): boolean {
    return !this.lines.has(id) && this.values[this.placeFor(id)].isLog;
  }

  /** What stands for an unknown. An unknown that no condition reads follows from a table or from the sheet. */
  standsFor(id: string): StandsFor {
    const number = this.known.numberOf(id);
    if (number !== undefined) return { number };
    const sum = this.lines.get(id);
    if (sum) return { sum };
    const product = this.logs.get(id);
    if (product) return { product };
    const given = this.given.get(id);
    if (given) return given.by;
    const place = this.places.get(id);
    if (place !== undefined) return { place, isLog: this.values[place].isLog };
    const { kind, path, name } = partsOf(id);
    if (kind === 'device') return { dev: this.device(path), quantity: name };
    const said = this.#saidOf(id);
    return said ? { said } : { capacitance: id };
  }

  /** The expression that gives an unknown. */
  #saidOf(id: string): Said | undefined {
    return (this.#expressions ??= expressionsIn(this.#all)).get(id);
  }

  /** The value of an unknown as a relation names it. */
  read(id: string, r: Reading): Tilted {
    const { id: own, sign } = this.ofHalf(id);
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
    const line = this.lines.get(id);
    if (line) return this.poly(line, r);
    const given = this.given.get(id);
    if (given && !given.isLog) return given.of(r);
    if (given?.line && r.isClamped) return given.line(r);
    if (this.#isBeside(id, r)) return this.#beside(id, r);
    if (given || this.logs.has(id) || this.#isLog(id)) return exp(this.ln(id, r));
    return this.#own(id, r);
  }

  /** Whether only an expression reads an unknown, and no condition does. */
  #isBeside(id: string, r: Reading): boolean {
    return r.isBeside && !this.isGiven(id);
  }

  /** What an expression of the sheet or a table says of such an unknown. */
  #beside(id: string, r: Reading): Tilted {
    const { kind, path, name } = partsOf(id);
    if (kind === 'device') return this.spans.quantity(this.device(path), name, r);
    const by = this.#saidOf(id);
    return by ? this.expression(by, r) : this.capacitance(id, r);
  }

  /** The values to find where they have these numbers. */
  placeOf(numberOf: (id: string) => number | undefined): Float64Array | undefined {
    const at = [...this.places.keys()].map((id) => {
      const x = numberOf(id) ?? NaN;
      return this.#isLog(id) ? PER_LOG * Math.log(x) : x;
    });
    return at.every(Number.isFinite) ? Float64Array.from(at) : undefined;
  }

  /** A value to find in its present range. */
  #own(id: string, r: Reading): Tilted {
    const at = this.placeFor(id);
    const isLog = this.#isLog(id);
    const by = isLog ? 1 / PER_LOG : 1;
    const slope = r.isSloped ? new Array<number>(2 * at + 2).fill(0) : [];
    if (r.isSloped) [slope[2 * at], slope[2 * at + 1]] = [by, by];
    return { value: [r.low[at] * by, r.high[at] * by], slope };
  }

  /** The logarithm of an unknown. */
  ln(id: string, r: Reading): Tilted {
    const key = `ln ${id}`;
    let at = r.known.get(key);
    if (at) return at;
    const v = this.known.numberOf(id);
    const logs = this.logs.get(id);
    const given = this.given.get(id);
    if (v !== undefined) at = pointSpan(Math.log(v));
    else if (logs) at = this.#lnOf(logs, r);
    else if (given?.isLog) at = given.of(r);
    else if (given || this.lines.has(id) || this.#isBeside(id, r)) at = ln(this.#value(id, r));
    else if (this.#isLog(id)) at = this.#own(id, r);
    else at = ln(this.#own(id, r));
    r.known.set(key, at);
    if (at.value[1] === Infinity && this.known.proof) {
      const [low] = at.value;
      const high = Math.log(this.#mostByNodes(id, r));
      if (high < Infinity)
        r.known.set(key, (at = { value: [Math.min(low, high), high], slope: [] }));
    }
    return at;
  }

  /** The largest current that the balances at its nodes allow a transistor. Past the highest V_GS, its table gives none. */
  #mostByNodes(id: string, r: Reading): number {
    let most = Infinity;
    for (const { node, form } of this.#all.laws) {
      const by = node === undefined ? undefined : form?.get(id);
      if (!by) continue;
      const others = scale(form!, -1 / by);
      others.delete(id);
      if ([...others.keys()].every((x) => x === '' || this.isGiven(x)))
        most = Math.min(most, Math.max(0, this.poly(others, r).value[1]));
    }
    return most;
  }

  #lnOf({ k, of }: Logs, r: Reading): Tilted {
    return [...of].reduce<Tilted>(
      (all, [id, n]) => sum(all, product(this.ln(id, r), pointSpan(n) as Tilted)),
      pointSpan(k),
    );
  }

  /** A product of powers. A current from a table stays a straight line in it, because close to a V_DS of zero its
   *  logarithm is none. */
  #ofLogs(logs: Logs, r: Reading): Tilted {
    const [id] = [...logs.of].find(([x, n]) => n === 1 && this.given.get(x)?.line) ?? [];
    if (id === undefined || !r.isClamped) return exp(this.#lnOf(logs, r));
    return product(this.#value(id, r), exp(this.#lnOf(addLogs(logs, logsOf(id), -1), r)));
  }

  /** Whether an unknown is found by its logarithm. */
  #hasLog(id: string): boolean {
    return (
      this.logs.has(id) ||
      !!this.given.get(id)?.isLog ||
      (!this.lines.has(id) &&
        !this.given.has(id) &&
        this.known.numberOf(id) === undefined &&
        this.#isLog(id))
    );
  }

  /** A form over ranges. */
  poly(form: Poly, r: Reading): Tilted {
    let all: Tilted = pointSpan(form.get('') ?? 0);
    for (const [m, c] of form) if (m !== '') all = sum(all, this.#monomial(m, c, r));
    return all;
  }

  #monomial(m: string, c: number, r: Reading): Tilted {
    const factors = factorsOf(m);
    const isCurrent = factors.length === 1 && !!this.given.get(m)?.line;
    if (!isCurrent && factors.every((id) => this.#hasLog(id))) {
      const logs = factors.reduce((all, id) => addLogs(all, this.powers(logsOf(id))), {
        k: Math.log(Math.abs(c)),
        of: new Map(),
      } as Logs);
      const at = exp(this.#lnOf(logs, r));
      return c < 0 ? minus(at) : at;
    }
    return factors.reduce<Tilted>((all, id) => product(all, this.#value(id, r)), pointSpan(c));
  }

  /** An expression of the sheet over ranges. */
  expression({ expr, at, binds }: SaidAt, r: Reading): Tilted {
    const scalars = this.circuit.levels.get(at)?.scalars ?? {};
    const read = (name: string): Tilted | undefined => {
      if (Object.hasOwn(binds, name)) return this.read(binds[name], r);
      return Object.hasOwn(scalars, name) ? pointSpan(scalars[name]) : undefined;
    };
    return spanOf(parse(expr) as ExprNode, read, true);
  }

  /** An unknown as a product. */
  logOf(id: string): Logs {
    const v = this.known.numberOf(id);
    if (v !== undefined) return { k: Math.log(v), of: new Map() };
    // A current that is a number times another one is a product too.
    const [by, ...more] = this.lines.get(id) ?? [];
    return (by && !more.length && by[1] > 0 && powersOf(...by)) || logsOf(id);
  }

  /** The place of a term. It is made once for each `key`. */
  termOf(key: string, made: () => Term): number {
    const known = this.#termAt.get(key);
    if (known !== undefined) return known;
    const at = this.terms.push(made()) - 1;
    this.#termAt.set(key, at);
    return at;
  }

  /** The places of the values to find behind some unknowns. */
  #placesBehind(ids: Iterable<string>): number[] {
    const isOpen = (id: string): boolean =>
      this.known.numberOf(id) === undefined &&
      !this.lines.has(id) &&
      !this.logs.has(id) &&
      !this.given.has(id);
    return [...this.rootsOf(ids)].filter(isOpen).map((id) => this.placeFor(id));
  }

  /** A term that is read as a whole. */
  general(key: string, ids: Iterable<string>, of: (r: Reading) => Tilted): number {
    return this.termOf(key, () => this.#termFrom(ids, of));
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
          if (reason.kind === 'no-rule' && !this.isWritten)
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
        const all = over(this.reading(low, high));
        const [a, b] = all === 'none' ? [Infinity, -Infinity] : (all?.at.value ?? [NaN, NaN]);
        [out.low, out.high] = Number.isNaN(a) || Number.isNaN(b) ? [-Infinity, Infinity] : [a, b];
      },
      line: (low, high, out) => {
        const box = this.reading(low, high, true);
        const all = over(box);
        if (all === 'none' || !all?.isSloped) return false;
        const middle = low.map((x, i) => (x + high[i]) / 2);
        const there = over(this.reading(middle, middle, false, true, box));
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

  /** The number 1. */
  #one(): number {
    return this.termOf('1', () => ({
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
    const x = this.placeFor(id);
    const by = this.#isLog(id) ? 1 / PER_LOG : 1;
    return this.termOf(`= ${id}`, () => ({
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
    const x = this.placeFor(id);
    const by = n / PER_LOG;
    return this.termOf(`${id}^${n}`, () => ({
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

  /** The logarithm of the current of a transistor for each metre of its width, as its table gives it. */
  table(dev: Device): number {
    return this.#current(dev, true);
  }

  /** How a table is read for a transistor. Two that are read alike have the same current for each metre of width. */
  asRead({ path, table, L, volts, by, either }: Device): string {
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

  /** The current of a transistor for each metre of its width, as its table gives it. */
  density(dev: Device): number {
    return this.#current(dev, false);
  }

  /** Its limits with each value to find at one place. */
  densityAt(dev: Device, at: Float64Array): Range {
    return this.limitsIn(this.density(dev), { low: at, high: at });
  }

  /** The limits of a term with the values to find in some ranges. */
  limitsIn(term: number, { low, high }: Box): Range {
    const out = { low: 0, high: 0 };
    this.terms[term].limits(low, high, out);
    return [out.low, out.high];
  }

  /** The current of a transistor for each metre of its width, or its logarithm. Most of the work of a search is here. So
   *  it is read from the ranges of the voltages, without the steps between, where these are straight lines of the values
   *  to find. */
  #current(dev: Device, isLog: boolean): number {
    const key = `${isLog ? 'ln id' : 'J'} ${this.asRead(dev)}`;
    const general = (): Term =>
      this.#termFrom(this.readsOf(dev.volts), (r) =>
        isLog ? this.spans.lnCurrent(dev, r) : this.spans.density(dev, r),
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
      if (!this.isComplete) return false;
      lines ??= straightOf(dev.volts);
      if (dev.either) exchanged ??= straightOf(dev.either.volts);
      return !!lines && (!dev.either || !!exchanged);
    };
    return this.termOf(key, () => {
      const term = general();
      const { reads } = term;
      return {
        reads,
        limits: (low, high, out) => {
          if (!isStraight()) return term.limits(low, high, out);
          voltsOver(lines!, low, high, v);
          if (exchanged) voltsOver(exchanged, low, high, turned);
          this.spans.current(dev, v, exchanged && turned, out);
          if (!(out.low <= out.high)) [out.low, out.high] = [Infinity, -Infinity];
          else if (isLog) [out.low, out.high] = [Math.log(out.low), Math.log(out.high)];
        },
        line: (low, high, out) => {
          if (!isStraight()) return term.line(low, high, out);
          voltsOver(lines!, low, high, v);
          // Where the drain can be below the source, both ways count.
          if (dev.either && !(v[0] > 0)) return term.line(low, high, out);
          for (let i = 0; i < 6; i += 2) middle[i] = middle[i + 1] = (v[i] + v[i + 1]) / 2;
          if (!this.spans.line(dev, v, v, { isLog, hasSlopes: true }, ranges)) return false;
          if (!this.spans.line(dev, middle, v, { isLog, hasSlopes: false }, there)) return false;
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
  plain(dev: Device, logs: Logs): Pick<Sum, 'other'> {
    const ids = [...logs.of.keys()];
    const ratio = this.general(`id_w ${dev.path}`, ids, (r) => this.#ofLogs(logs, r));
    return {
      other: [
        { term: ratio, times: 1 },
        { term: this.density(dev), times: -1 },
      ],
    };
  }

  /** The logarithm of a product as terms. */
  lnTerms(logs: Logs): Sum['terms'] {
    // The current of a transistor of known width is what its table gives.
    const sized = [...logs.of].map(([id, times]) => ({ times, ...this.#sizedAt(id) }));
    const k = sized.reduce((all, { times, W }) => all + (W ? times * Math.log(W) : 0), logs.k);
    return [
      ...(k ? [{ term: this.#one(), times: k }] : []),
      ...[...logs.of].map(([id, times], i) => {
        const { dev } = sized[i];
        if (dev && !dev.either) return { term: this.table(dev), times };
        const isOwn = !this.given.has(id) && this.#isLog(id);
        const term = isOwn
          ? this.#alone(id)
          : this.general(`ln ${id}`, [id], (r) => this.ln(id, r));
        return { term, times };
      }),
    ];
  }

  /** The transistor whose current an unknown is, where its width is known and a table gives the current. */
  #sizedAt(id: string): { readonly dev: Device; readonly W: number } | undefined {
    const [, path] = /^d:(.*?)id$/.exec(id) ?? [];
    const dev = path !== undefined && this.given.has(id) ? this.devices.get(path) : undefined;
    const W = this.known.numberOf(`d:${path}W`);
    return dev && W !== undefined ? { dev, W } : undefined;
  }

  /** A form as terms. */
  polyTerms(form: Poly): Sum['terms'] {
    return [...form].map(([m, c]) => {
      if (m === '') return { term: this.#one(), times: c };
      const factors = factorsOf(m);
      const [one] = factors;
      const own = factors.length === 1 ? this.#sizedAt(one) : undefined;
      if (own) return { term: this.density(own.dev), times: c * own.W };
      if (factors.every((id) => this.#hasLog(id))) {
        const logs = factors.reduce((all, id) => addLogs(all, this.powers(logsOf(id))), {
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
          if (same) return { term: this.density(same.dev), times: times * same.W };
          if (!this.given.has(id) && this.#isLog(id))
            return { term: this.#power(id, power), times };
        }
      } else if (factors.length === 1) {
        const [id] = factors;
        if (!this.lines.has(id) && !this.given.has(id)) return { term: this.#alone(id), times: c };
      }
      return { term: this.general(m, factors, (r) => this.#monomial(m, 1, r)), times: c };
    });
  }
}
