// Every operating point of a circuit whose transistors have a known width and length. The voltages of the
// nodes are the values to find. What must be zero is the sum of the currents into each part of the circuit
// that channels and resistors connect, and what the sheet states about the currents besides. The ranges
// are cut in cut.ts, and currentspan.ts gives the smallest and the largest current of a transistor.
//
// Pure; zero DOM.

import { currentTermOf, nodeRules, type NodeCurrent } from './balances';
import {
  currentLimits,
  type CurrentLimits,
  type LimitsBy,
  type Range,
  type SizedTransistor,
} from './currentspan';
import {
  firstLeft,
  isSomeLeft,
  solutionsOf,
  type CutOptions,
  type Limits,
  type Problem,
  type Solution,
  type Sum,
  type Term,
} from './cut';
import type { FlatDevice, FlatElement } from './flat';
import { add, atomPoly, constPoly, replaced, scale, type Poly } from './linear';
import { unionFind } from './nodes';
import type { SizedCircuit } from './onepoint';
import { decomposeGraph } from './structure';
import type { DeviceTable } from '../types';
import { GROUND, type DeviceNodes } from './types';

/** The voltage of a node at an operating point, with the narrow range that holds it. */
export interface PointVoltage extends Range {
  readonly at: number;
}

export interface OperatingPoints {
  /** The voltage of each node that the circuit gives, by its name, at each operating point. */
  readonly points: readonly ReadonlyMap<string, PointVoltage>[];
  /** Every range was tried. If not, there can be more points. */
  readonly isAll: boolean;
}

/** The widths at which the ranges of the voltages count as narrow [V], and the most ranges that are tried. The
 *  finest one is far below what a voltage needs, because a node between two current sources moves by the
 *  gain of a stage more than the others. */
const CUT: CutOptions = { narrow: 20e-6, finest: 1e-8, most: 2000 };

/** The same where it is only asked whether some point is left. An answer came within 700 ranges in every circuit
 *  that was tried. */
const LEFT = { narrow: CUT.narrow, most: 1000 };

/** The most connected parts of a circuit whose currents are added up. Fewer parts cut less, and they never cut
 *  too much. */
const MOST_PARTS = 200;

/** A form in the values to find: `plus` and `times` of each value. */
interface Place {
  readonly plus: number;
  readonly at: readonly number[];
  readonly times: readonly number[];
}

/** The currents of a part of the circuit, or those of a statement: `times` of each transistor, and a straight
 *  line in the voltages for all the rest. */
interface CurrentSum {
  readonly devices: Map<string, number>;
  readonly line: Poly;
}

/** A sum with `k` times another one. A current that is in both and cancels goes. */
const plus = (a: CurrentSum, b: CurrentSum, k = 1): CurrentSum => ({
  devices: add(a.devices, b.devices, k),
  line: add(a.line, b.line, k),
});
const NO_CURRENT: CurrentSum = { devices: new Map(), line: new Map() };

/** A part of a circuit whose voltages depend on one another, with all that they depend on. */
export interface CircuitPart {
  /** The values to find in it. */
  readonly values: ReadonlySet<string>;
  /** Its transistors, each with what its limits are read from (SizedTransistor). */
  readonly devices: readonly (Pick<SizedTransistor, 'polarity' | 'table' | 'L' | 'bodyOnSource'> & {
    readonly device: string;
    readonly wires: FlatDevice['wires'];
  })[];
  /** The nodes at them. */
  readonly nodes: ReadonlySet<string>;
}

/** A circuit of known sizes, before its voltages are found. */
export interface OpenVoltages {
  /** The nodes whose voltages follow from the sizes and from the statements about the circuit. */
  readonly given: ReadonlySet<string>;
  /** The lowest and the highest voltage of the sources. */
  readonly range: Range;
  /** The sheet leaves the voltage of a supply open. It can lie above this range too. */
  readonly isOpen: boolean;
  /** The part of the circuit that sets the voltage of a given node. */
  readonly partOf: (node: string) => CircuitPart;
  /** Every operating point, as far as the voltages of the nodes `asked` need it. Each has to be given. */
  readonly pointsFor: (asked: readonly string[]) => OperatingPoints;
  /** Whether an operating point can be left with these limits of the currents. Undefined where the limits of a
   *  current are not known, or where not every range could be tried. */
  readonly canHaveOne: (asked: readonly string[]) => boolean | undefined;
  /** The voltage of each node at one place that can't be removed, or undefined where none was found. */
  readonly oneLeft: (asked: readonly string[]) => ReadonlyMap<string, number> | undefined;
}

/** The voltages of a circuit, or undefined where a value of a voltage source or a voltage that the circuit is
 *  told to have is not known. With the limits `in-table`, a node can also lie beyond the sources, and only the
 *  operating points count at which each transistor is inside its table. That there is no such point proves
 *  nothing. */
export function openVoltages(
  circuit: SizedCircuit,
  limitsBy: LimitsBy = 'table',
): OpenVoltages | undefined {
  const volts = voltagesOf(circuit, limitsBy === 'in-table');
  if (!volts) return undefined;
  const { formOf, reach } = volts;
  const valuesIn = (w: string): string[] => [...formOf(w).keys()].filter((x) => x !== '');

  const sums = sumsOf(circuit, volts);
  const relations = sums.map((sum, i) => ({ id: `${i}`, reads: [...readsOf(sum, volts)] }));
  const unknowns = [...new Set(relations.flatMap(({ reads }) => reads))];
  const { matching, under } = decomposeGraph({ unknowns, relations });
  const isGiven = (x: string): boolean => matching.has(x) && !under.includes(x);

  const sumOf = (x: string): number => Number(matching.get(x));
  const by = (x: string) => relations[sumOf(x)];
  /** What the asked voltages wait for, through the sum that sets each one. */
  const neededFor = (asked: readonly string[]): Set<string> => {
    const needed = new Set(asked.flatMap(valuesIn));
    for (const x of needed) if (matching.has(x)) for (const other of by(x).reads) needed.add(other);
    return needed;
  };
  /** What has to be zero for the asked voltages, or undefined where the limits of a current are not known. */
  const problemFor = (asked: readonly string[]) => {
    const needed = neededFor(asked);
    // The two halves of a matched circuit give the same sums, so some of them can be left over.
    const { components } = decomposeGraph({
      unknowns: [...needed],
      relations: [...needed].filter((x) => matching.has(x)).map(by),
    });
    // What no sum sets can have any voltage.
    const free = [...needed].filter((x) => !components.some((of) => of.includes(x)));
    const groups = [...components, free];
    const names = groups.flat();
    const values = groups.flatMap((of, group) => of.map((x) => ({ ...reach(x), group })));

    const terms = new TermList(circuit, volts, names, limitsBy);
    const known = sums.filter((_, i) => relations[i].reads.every((x) => needed.has(x)));
    const problem: Problem = {
      values,
      sums: partsOf(known)
        .map((sum) => terms.sumOf(sum))
        .filter(({ terms: of }) => of.length),
      terms: terms.all,
    };
    return terms.isKnown ? { problem, needed, names } : undefined;
  };
  /** The nodes whose voltages follow from these values. */
  const nodesAt = (needed: ReadonlySet<string>): string[] =>
    [...volts.nodes].filter((w) => valuesIn(w).every((x) => needed.has(x)));
  const pointsFor = (asked: readonly string[]): OperatingPoints => {
    const of = problemFor(asked);
    if (!of) return { points: [], isAll: false };
    const { problem, needed, names } = of;
    const { found, isAll } = solutionsOf(problem, CUT);
    const nodes = nodesAt(needed);
    const placeOf = placeIn(names);
    const voltageAt = (w: string, { values: at, around }: Solution): PointVoltage => {
      const [place, range] = [placeOf(formOf(w)), { low: 0, high: 0 }];
      rangeOf(place, around.low, around.high, range);
      return { at: valueAt(place, at), ...range };
    };
    return {
      points: found.map((point) => new Map(nodes.map((w) => [w, voltageAt(w, point)]))),
      isAll,
    };
  };
  return {
    given: new Set([...volts.nodes].filter((w) => valuesIn(w).every(isGiven))),
    range: volts.range,
    isOpen: volts.isOpen,
    partOf: (node) => {
      const values = neededFor([node]);
      const of = [...values].map((x) => sums[sumOf(x)]);
      const nameOf = currentNames(circuit, volts);
      const isIn = (device: FlatDevice): boolean =>
        device.wires.some((on) => of.some(({ devices }) => devices.has(nameOf(device, on))));
      const devices = circuit.flat.devices.filter(isIn).map((device) => {
        const { table, L } = circuit.sizedOn(device);
        const { name, wires } = device;
        const bodyOnSource = wires.every(({ b, s }) => b === s);
        const polarity = polarityOf(device);
        return { device: name, wires, polarity, table: table!, L, bodyOnSource };
      });
      return { values, devices, nodes: new Set(of.flatMap(nodesOf)) };
    },
    pointsFor,
    canHaveOne: (asked) => {
      const of = problemFor(asked);
      return of && isSomeLeft(of.problem, LEFT);
    },
    oneLeft: (asked) => {
      const of = problemFor(asked);
      const { part } = of ? firstLeft(of.problem, LEFT) : {};
      if (!of || !part) return undefined;
      const [places, middle] = [placeIn(of.names), part.low.map((x, i) => (x + part.high[i]) / 2)];
      return new Map(nodesAt(of.needed).map((w) => [w, valueAt(places(formOf(w)), middle)]));
    },
  };
}

// --- the voltages ------------------------------------------------------------------------------------

/** The nodes of a circuit, each with its voltage as a form in the values to find. */
interface Voltages {
  readonly nodes: ReadonlySet<string>;
  readonly formOf: (node: string) => Poly;
  /** The lowest and the highest voltage that a node can have. */
  readonly range: Range;
  /** The sheet leaves the voltage of a supply open. It can lie above this range too. */
  readonly isOpen: boolean;
  /** The full range of a value to find. */
  readonly reach: (value: string) => { readonly low: number; readonly high: number };
}

/** The voltage of each node. A voltage source and a statement about voltages alone each give one node by the
 *  others, so that they move together. `isBeyond` lets each node lie beyond the sources by the largest voltage of
 *  a table, because an ideal current source can take it there. */
function voltagesOf(circuit: SizedCircuit, isBeyond: boolean): Voltages | undefined {
  const { flat, held, lines, reach, ohmsOrVolts, currentOf, sizedOn } = circuit;
  const nodes = new Set([
    GROUND,
    ...flat.devices.flatMap(({ wires }) => wires.flatMap(({ d, g, s, b }) => [d, g, s, b])),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  const forms = new Map<string, Poly>();
  for (const w of nodes) {
    const [lo, hi] = w === GROUND ? [0, 0] : (reach(w) ?? [NaN, NaN]);
    forms.set(w, lo === hi ? constPoly(lo) : atomPoly(w));
  }
  const known = [...forms.values()].flatMap((f) => (f.size && !f.has('') ? [] : [f.get('') ?? 0]));
  let [lowest, highest] = [Math.min(...known), Math.max(...known)];
  // A supply whose voltage the sheet leaves out can be above all the others. The voltages below it then start
  // with as much more as a table holds.
  const most = Math.max(0, ...flat.devices.map((dev) => largestIn(sizedOn(dev).table)));
  const rules = nodeRules(flat, currentOf);
  const isOpen = [...held].some((w) => rules.get(w)?.rule === 'fed' && !reach(w));
  if (isOpen) highest += most;
  if (isBeyond) [lowest, highest] = [lowest - most, highest + most];

  const stated = lines.filter((line) => [...line.keys()].every((x) => x === '' || nodes.has(x)));
  for (const e of flat.elements) {
    // A resistor in series with a capacitor carries no current, so its two ends are at one voltage.
    if (e.element.kind !== 'V' && !(e.element.kind === 'R' && e.idle)) continue;
    const value = e.element.kind === 'V' ? ohmsOrVolts(e) : 0;
    if (value === undefined) return undefined;
    stated.push(add(add(atomPoly(e.from), atomPoly(e.to), -1), constPoly(value), -1));
    // Such a source can hold a node beyond the other sources.
    if ([e.from, e.to].every((w) => forms.get(w)!.has(w))) {
      lowest -= Math.abs(value);
      highest += Math.abs(value);
    }
  }
  for (const line of stated) {
    const row = replaced(line, (x) => forms.get(x));
    const [pivot] = [...row.keys()]
      .filter((x) => x !== '')
      .sort((a, b) => Math.abs(row.get(b)!) - Math.abs(row.get(a)!));
    if (pivot === undefined) continue;
    const k = row.get(pivot)!;
    const by = new Map([[pivot, scale(add(row, atomPoly(pivot), -k), -1 / k)]]);
    for (const [w, form] of forms)
      if (form.has(pivot))
        forms.set(
          w,
          replaced(form, (x) => by.get(x)),
        );
  }
  if ([...forms.values()].some((f) => Number.isNaN(f.get('') ?? 0))) return undefined;
  return {
    nodes,
    formOf: (w) => forms.get(w)!,
    range: { low: lowest, high: highest },
    isOpen,
    // Each node that follows from this value alone has to stay between the sources too. No current keeps a node
    // there that only gates connect to, so it can lie as far past them as a table goes.
    reach: (x) => {
      let [low, high] = [-Infinity, Infinity];
      for (const [w, form] of forms) {
        const k = form.get(x);
        if (!k || form.size - (form.has('') ? 1 : 0) !== 1) continue;
        const past = rules.has(w) ? 0 : most;
        const ends = [lowest - past, highest + past].map((v) => (v - (form.get('') ?? 0)) / k);
        low = Math.max(low, Math.min(...ends));
        high = Math.min(high, Math.max(...ends));
      }
      return { low, high };
    },
  };
}

/** The largest voltage of a table, 0 without one. */
const largestIn = (table: DeviceTable | undefined): number =>
  Math.max(
    0,
    ...(table?.grid.axes ?? []).flatMap(({ name, values }) =>
      name === 'l' ? [] : Array.from(values, Math.abs),
    ),
  );

/** Gives a form as the places of its values in a list of them. */
const placeIn =
  (names: readonly string[]) =>
  (form: Poly): Place => {
    const values = [...form].filter(([x]) => x !== '');
    return {
      plus: form.get('') ?? 0,
      at: values.map(([x]) => names.indexOf(x)),
      times: values.map(([, c]) => c),
    };
  };

const valueAt = ({ plus: p, at, times }: Place, values: Float64Array): number =>
  at.reduce((sum, x, i) => sum + times[i] * values[x], p);

/** The range of a form while each value lies in its own range. */
function rangeOf(
  { plus: p, at, times }: Place,
  low: Float64Array,
  high: Float64Array,
  out: Limits,
): void {
  let [lo, hi] = [p, p];
  for (let i = 0; i < at.length; i++) {
    const [k, x] = [times[i], at[i]];
    lo += k * (k > 0 ? low[x] : high[x]);
    hi += k * (k > 0 ? high[x] : low[x]);
  }
  out.low = lo;
  out.high = hi;
}

// --- the currents -----------------------------------------------------------------------------------

const polarityOf = ({ line }: FlatDevice): 'n' | 'p' => (line.polarity === 'p' ? 'p' : 'n');

/** The nodes of the transistors in a sum. */
const nodesOf = ({ devices }: CurrentSum): string[] =>
  [...devices.keys()].flatMap((key) => key.split(' ').slice(1));

/** The values that a sum reads. */
function readsOf(sum: CurrentSum, { formOf }: Voltages): Set<string> {
  const all = new Set([...nodesOf(sum).flatMap((w) => [...formOf(w).keys()]), ...sum.line.keys()]);
  all.delete('');
  return all;
}

/** Two widths closer than this, relative to one of them, are equal: the tolerance of a search. */
const SAME_WIDTH = 1e-6;

/**
 * Names the current of a transistor by its place in the circuit and its nodes. Transistors of one size at the
 * same voltages have one name. So the two halves of a matched circuit give one sum and not two, and a sum
 * that is there twice sets no second voltage.
 */
function currentNames(
  { flat, sizedOn }: SizedCircuit,
  { formOf }: Voltages,
): (device: FlatDevice, on: DeviceNodes) => string {
  const sizes = flat.devices.map((dev) => ({ ...sizedOn(dev), polarity: dev.line.polarity }));
  const isLike = (a: (typeof sizes)[number], b: (typeof sizes)[number]): boolean =>
    a.table === b.table &&
    a.polarity === b.polarity &&
    a.L === b.L &&
    Math.abs(a.W! - b.W!) <= SAME_WIDTH * a.W!;
  const names = new Map<string, string>();
  return (device, { d, g, s, b }) => {
    const index = flat.devices.indexOf(device);
    const nodes = [d, g, s, b];
    const like = sizes.findIndex((size) => isLike(size, sizes[index]));
    // Which of its nodes are one decides how the table is read.
    const what = JSON.stringify([
      like,
      nodes.map((w) => nodes.indexOf(w)),
      nodes.map((w) => [...formOf(w)].sort(([x], [y]) => (x < y ? -1 : 1))),
    ]);
    if (!names.has(what)) names.set(what, [index, ...nodes].join(' '));
    return names.get(what)!;
  };
}

/**
 * What is zero at an operating point: the currents into each node where they balance, and each statement that
 * holds a current. The nodes that a voltage source joins count as one, because its current is not known.
 */
function sumsOf(circuit: SizedCircuit, volts: Voltages): readonly CurrentSum[] {
  const { flat, loose, lines, currentOf, ohmsOrVolts, sizedOn } = circuit;
  const rules = nodeRules(flat, currentOf);
  const nameOf = currentNames(circuit, volts);
  /** The current of a part, or undefined where it does not follow from the voltages. */
  const currentIn = (c: NodeCurrent): CurrentSum | undefined => {
    if ('device' in c) {
      const { table, W, L } = sizedOn(c.device);
      if (!table || !W || !L || loose?.has(currentTermOf(c))) return undefined;
      if (c.on.d === c.on.s) return NO_CURRENT;
      return {
        devices: new Map([[nameOf(c.device, c.on), 1]]),
        line: new Map(),
      };
    }
    const { element, from, to } = c.element;
    if (element.kind === 'I') {
      const value = currentOf(c.element);
      return value === undefined ? undefined : { devices: new Map(), line: constPoly(value) };
    }
    const ohms = element.kind === 'R' ? ohmsOrVolts(c.element) : undefined;
    if (!ohms) return undefined;
    const across = add(volts.formOf(from), volts.formOf(to), -1);
    return { devices: new Map(), line: scale(across, 1 / ohms) };
  };

  const joined = unionFind();
  const isSource = (c: NodeCurrent): c is NodeCurrent & { readonly element: FlatElement } =>
    'element' in c && c.element.element.kind === 'V';
  for (const { currents } of rules.values())
    for (const c of currents) if (isSource(c)) joined.union(c.element.from, c.element.to);
  const out = new Map<string, CurrentSum | undefined>();
  for (const [w, { currents, rule }] of rules) {
    const root = joined.find(w);
    const isIn = rule === 'balanced' && !loose?.has(w);
    let sum = out.has(root) ? out.get(root) : NO_CURRENT;
    for (const c of currents) {
      if (isSource(c)) continue;
      const own = isIn ? currentIn(c) : undefined;
      sum = sum && own && plus(sum, own, c.into);
    }
    out.set(root, isIn ? sum : undefined);
  }

  const all = new Map<string, CurrentSum | undefined>(
    [...rules.values()].flatMap(({ currents }) =>
      currents.map((c) => [currentTermOf(c), currentIn(c)]),
    ),
  );
  const stated = lines.flatMap((form): (CurrentSum | undefined)[] => {
    if (![...form.keys()].some((x) => all.has(x))) return [];
    let sum: CurrentSum | undefined = NO_CURRENT;
    for (const [x, k] of form) {
      const line = x === '' ? constPoly(1) : volts.nodes.has(x) ? volts.formOf(x) : undefined;
      const own = line ? { devices: new Map(), line } : all.get(x);
      sum = sum && own && plus(sum, own, k);
    }
    return [sum];
  });
  // Each sum once, whatever its sign.
  const kept = new Map<string, CurrentSum>();
  for (const sum of [...out.values(), ...stated]) {
    if (!sum) continue;
    const terms = [...sum.devices, ...sum.line].sort(([x], [y]) => (x < y ? -1 : 1));
    if (!terms.length) continue;
    const by = terms[0][1];
    const what = JSON.stringify(terms.map(([x, k]) => [x, Number((k / by).toPrecision(9))]));
    if (!kept.has(what)) kept.set(what, sum);
  }
  return [...kept.values()];
}

/** The sums, and the sum over each connected part of the circuit, the smallest ones first. Two sums are
 *  connected where a transistor is in both, or a value. The current between them cancels in their sum, so
 *  that its limits are closer than those of the two. */
function partsOf(sums: readonly CurrentSum[]): CurrentSum[] {
  const beside = sums.map((a) =>
    sums.flatMap((b, j) =>
      a !== b && [...a.devices].some(([key, k]) => k * (b.devices.get(key) ?? 0) < 0) ? [j] : [],
    ),
  );
  const seen = new Set<string>();
  let last = sums.map((sum, i) => ({ of: [i], sum }));
  const out = [...sums];
  while (last.length && out.length < MOST_PARTS) {
    const next: typeof last = [];
    for (const { of, sum } of last)
      for (const j of new Set(of.flatMap((i) => beside[i]))) {
        if (of.includes(j)) continue;
        const more = [...of, j].sort((a, b) => a - b);
        const key = more.join();
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ of: more, sum: plus(sum, sums[j]) });
      }
    out.push(...next.map(({ sum }) => sum));
    last = next;
  }
  return out.slice(0, MOST_PARTS);
}

/** The terms of the sums. */
class TermList {
  readonly all: Term[] = [];
  readonly #circuit: SizedCircuit;
  readonly #volts: Voltages;
  readonly #place: (form: Poly) => Place;
  readonly #limitsBy: LimitsBy;
  #isKnown = true;
  /** The place of each transistor in the list, by its key. */
  readonly #at = new Map<string, number>();

  constructor(
    circuit: SizedCircuit,
    volts: Voltages,
    names: readonly string[],
    limitsBy: LimitsBy,
  ) {
    this.#limitsBy = limitsBy;
    this.#circuit = circuit;
    this.#volts = volts;
    this.#place = placeIn(names);
  }

  /** Whether the limits of each current are known. */
  get isKnown(): boolean {
    return this.#isKnown;
  }

  sumOf({ devices, line }: CurrentSum): Sum {
    const terms = [...devices].map(([key, times]) => ({ term: this.#device(key), times }));
    if (line.size) {
      const place = this.#place(line);
      this.all.push({
        reads: place.at,
        limits: (low, high, out) => rangeOf(place, low, high, out),
      });
      terms.push({ term: this.all.length - 1, times: 1 });
    }
    return { terms };
  }

  #device(key: string): number {
    const found = this.#at.get(key);
    if (found !== undefined) return found;
    const [index, ...nodes] = key.split(' ');
    const limits = this.#limitsOf(Number(index), nodes);
    const places = nodes.map((w) => this.#place(this.#volts.formOf(w)));
    const [d, g, s, b] = places.map((): Range => ({ low: 0, high: 0 }));
    this.all.push({
      reads: [...new Set(places.flatMap(({ at }) => at))],
      limits: (low, high, out) => {
        [d, g, s, b].forEach((range, i) => rangeOf(places[i], low, high, range));
        limits?.(d, g, s, b, out);
      },
    });
    this.#at.set(key, this.all.length - 1);
    return this.all.length - 1;
  }

  #limitsOf(index: number, [d, g, s, b]: readonly string[]): CurrentLimits | undefined {
    const device = this.#circuit.flat.devices[index];
    const { table, W, L } = this.#circuit.sizedOn(device);
    const limits = currentLimits({
      polarity: polarityOf(device),
      table: table!,
      W: W!,
      L,
      isDiode: g === d,
      gateOnSource: g === s,
      bodyOnSource: b === s,
      bodyOnDrain: b === d,
      limitsBy: this.#limitsBy,
    });
    this.#isKnown &&= limits !== undefined;
    return limits;
  }
}
