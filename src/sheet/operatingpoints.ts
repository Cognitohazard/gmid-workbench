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
  partsLeft,
  isSomeLeft,
  solutionsOf,
  type CutOptions,
  type Limits,
  type Problem,
  type Solution,
  type Sum,
  type Term,
} from './cut';
import { VOLTAGE_ROUNDING } from './checks';
import { polarityOf, voltagesJoined, type FlatDevice, type FlatElement } from './flat';
import { add, atomPoly, constantOf, constPoly, rankOf, replaced, scale, type Poly } from './linear';
import { isSwitch } from './lines';
import { unionFind } from './nodes';
import type { SizedCircuit } from './onepoint';
import { decomposeGraph, reach } from './graph';
import { canPullUp } from './sources';
import type { DeviceTable } from '../types';
import { nodesOn, GROUND, type DeviceNodes } from './types';

/** The voltage of a node at an operating point, with the narrow range that holds it. */
export interface PointVoltage extends Range {
  readonly at: number;
}

export interface OperatingPoints {
  /** The voltage of each node that the circuit gives, by its name, at each operating point. */
  readonly points: readonly ReadonlyMap<string, PointVoltage>[];
  /** Every range was tried. If not, there can be more points. */
  readonly isAll: boolean;
  /** At some place the currents of a table jump over their balance. One of them is not zero at V_DS = 0. */
  readonly isJump?: boolean;
}

/** The widths at which the ranges of the voltages count as narrow [V], and how often the limits of a current or a
 *  voltage are read at most. An amplifier of the library takes up to 11,000 reads. A comparator takes up to 150,000
 *  where its operating points lie close to one another. */
const CUT: CutOptions = { narrow: 20e-6, finest: 1e-8, most: 400_000 };

/** The same where it is only asked whether some point is left. */
const LEFT = { narrow: CUT.narrow, most: 100_000 };
/** The most places that are read (OpenVoltages.someLeft). The first ones can be on the end of a table. */
const SOME = 8;

/** The most connected parts of a circuit whose currents are added up. Fewer parts cut less, and they never cut
 *  too much. */
const MOST_PARTS = 200;

/** A form in the values to find: `plus` and `times` of each value. */
interface Place {
  readonly plus: number;
  readonly at: readonly number[];
  readonly times: readonly number[];
}

/** The currents of a part of the circuit, or those of a statement. */
interface PartCurrents {
  /** How often the current of each transistor and of each resistor counts, by its key. */
  readonly devices: Poly;
  readonly resistors: Poly;
  /** The rest, as a straight line in the voltages. */
  readonly rest: Poly;
}

/** The currents of a part with `k` times those of another one. A current that is in both and cancels goes. The
 *  resistors are counted and not their conductances, because a small resistor inside a part would leave a rest of
 *  rounding that is large beside the conductances around the part. */
const plus = (a: PartCurrents, b: PartCurrents, k = 1): PartCurrents => ({
  devices: add(a.devices, b.devices, k),
  resistors: add(a.resistors, b.resistors, k),
  rest: add(a.rest, b.rest, k),
});
const NO_CURRENT: PartCurrents = { devices: new Map(), resistors: new Map(), rest: new Map() };

/** The same with a straight line in the voltages for all but the transistors. */
interface CurrentSum {
  readonly devices: Poly;
  readonly line: Poly;
}

/** A part of a circuit whose voltages depend on one another, with all that they depend on. */
export interface CircuitPart {
  /** The values to find in it. */
  readonly values: ReadonlySet<string>;
  /** Its transistors, each with what its limits are read from (SizedTransistor). */
  readonly devices: readonly (Omit<SizedTransistor, 'isDiode' | 'gateOnSource' | 'bodyOnDrain'> & {
    readonly device: string;
    readonly on: DeviceNodes;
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
  /** Whether the voltages of the nodes `asked` need a node that can lie outside this range (sourceRange). */
  readonly isOpenAt: (asked: readonly string[]) => boolean;
  /** The part of the circuit that sets the voltage of a given node. */
  readonly partOf: (node: string) => CircuitPart;
  /** Every operating point, as far as the voltages of the nodes `asked` need it. Each has to be given. */
  readonly pointsFor: (asked: readonly string[]) => OperatingPoints;
  /** The same without each voltage that the asked ones don't depend on. Such a voltage can have no solution. The
   *  currents of several nodes together can read fewer voltages than those of each node, and then less is needed. */
  readonly pointsAlone: (asked: readonly string[]) => OperatingPoints;
  /** Whether an operating point can be left with these limits of the currents. Undefined where the limits of a
   *  current are not known, or where not every range could be tried. */
  readonly canHaveOne: (asked: readonly string[]) => boolean | undefined;
  /** The voltage of each node at some of the places that can't be removed. */
  readonly someLeft: (asked: readonly string[]) => readonly ReadonlyMap<string, number>[];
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

  const toLine = linesIn(circuit, volts);
  const ofNodes = sumsOf(circuit, volts, toLine);
  // The sums of the single nodes come first.
  const sums = partsOf(ofNodes).map(({ of, sum: part }) => {
    const sum = toLine(part);
    return { of, sum, reads: [...readsOf(sum, volts)] };
  });
  const sumsWith = (needed: ReadonlySet<string>) =>
    sums.filter(({ reads }) => reads.every((x) => needed.has(x)));
  /** Which of some sums sets each value, and what a voltage then waits for. */
  const setBy = (of: readonly number[]) => {
    const relations = of.map((i) => ({ id: `${i}`, reads: sums[i].reads }));
    const unknowns = [...new Set(relations.flatMap(({ reads }) => reads))];
    const { matching, under } = decomposeGraph({ unknowns, relations });
    const sumOf = (x: string) => sums[Number(matching.get(x))];
    const neededFor = (asked: readonly string[]): Set<string> => {
      const needed = new Set(asked.flatMap(valuesIn));
      for (const x of needed)
        if (matching.has(x)) for (const other of sumOf(x).reads) needed.add(other);
      return needed;
    };
    return { matching, under, sumOf, neededFor };
  };
  /** The relation of each sum, as a row of a matrix. */
  const relations = sums.map(({ sum }) => add(sum.line, sum.devices));
  const byNodes = setBy(ofNodes.map((_, i) => i));
  const isGiven = (x: string): boolean => byNodes.matching.has(x) && !byNodes.under.includes(x);
  /** What has to be zero for the asked voltages, or undefined where the limits of a current are not known. */
  const problemFor = (asked: readonly string[], { matching, sumOf, neededFor } = byNodes) => {
    const needed = neededFor(asked);
    // The two halves of a matched circuit give the same sums, so some of them can be left over.
    const { components } = decomposeGraph({
      unknowns: [...needed],
      relations: [...needed]
        .filter((x) => matching.has(x))
        .map((id) => ({ id, reads: sumOf(id).reads })),
    });
    // What no sum sets can have any voltage.
    const free = [...needed].filter((x) => !components.some((of) => of.includes(x)));
    const groups = [...components, free];
    const names = groups.flat();
    const values = groups.flatMap((of, group) => of.map((x) => ({ ...reach(x), group })));

    const terms = new TermList(circuit, volts, names, limitsBy);
    const known = sumsWith(needed);
    const own = names.map((x) => known.indexOf(sumOf(x)));
    const apart = (circuit.ordered ?? [])
      .map(([high, low]) => add(formOf(high), formOf(low), -1))
      .filter((form) => [...form.keys()].every((x) => x === '' || needed.has(x)));
    const problem: Problem = {
      values,
      sums: [
        ...known.map(({ sum }) => terms.sumOf(sum)),
        ...apart.map((form) => terms.notBelowZero(form)),
      ],
      terms: terms.all,
      // As many other sums say the same. Those with the smallest conductances are exact, because the current of a
      // small resistor is a small difference of two large numbers.
      setBy: own.includes(-1)
        ? own
        : independentOf(
            known.map(({ of }) => of),
            (i) => largestOf(known[i].sum.line),
            followingFrom(own, known),
          ),
    };
    return terms.isKnown ? { problem, needed, names } : undefined;
  };
  /** The nodes whose voltages follow from these values. */
  const nodesAt = (needed: ReadonlySet<string>): string[] =>
    [...volts.nodes].filter((w) => valuesIn(w).every((x) => needed.has(x)));
  const pointsOf = (asked: readonly string[], by: typeof byNodes): OperatingPoints => {
    const of = problemFor(asked, by);
    if (!of) return { points: [], isAll: false };
    const { problem, needed, names } = of;
    const { found, isAll, isJump } = solutionsOf(problem, CUT);
    const nodes = nodesAt(needed);
    const placeOf = placeIn(names);
    const voltageAt = (w: string, { values: at, around }: Solution): PointVoltage => {
      const [place, range] = [placeOf(formOf(w)), { low: 0, high: 0 }];
      rangeOf(place, around.low, around.high, range);
      return { at: valueAt(place, at), ...range };
    };
    return {
      points: found.map((point) => new Map(nodes.map((w) => [w, voltageAt(w, point)]))),
      ...{ isAll, isJump },
    };
  };
  /** The points by the values that they need, because a part of a circuit can be the whole of it. */
  const known = new Map<string, OperatingPoints>();
  const pointsFor = (asked: readonly string[], by = byNodes): OperatingPoints => {
    const key = [...by.neededFor(asked)].sort().join(' ');
    if (!known.has(key)) known.set(key, pointsOf(asked, by));
    return known.get(key)!;
  };
  return {
    given: new Set([...volts.nodes].filter((w) => valuesIn(w).every(isGiven))),
    range: volts.range,
    isOpenAt: (asked) => {
      const needed = byNodes.neededFor(asked);
      return [...volts.open].some((w) => valuesIn(w).some((x) => needed.has(x)));
    },
    partOf: (node) => {
      const values = byNodes.neededFor([node]);
      const of = [...values].map((x) => byNodes.sumOf(x).sum);
      const nameOf = currentNames(circuit, volts);
      const isIn = (device: FlatDevice): boolean =>
        of.some(({ devices }) => devices.has(nameOf(device)));
      const devices = circuit.flat.devices.filter(isIn).map((device) => {
        const { table, W, L } = circuit.sizedOn(device);
        const { name, on } = device;
        const size = { polarity: polarityOf(device), table: table!, W: W!, L };
        return { device: name, on, ...size, bodyOnSource: on.b === on.s, ...switchOf(device) };
      });
      return { values, devices, nodes: new Set(of.flatMap(nodesOf)) };
    },
    pointsFor: (asked) => pointsFor(asked),
    pointsAlone: (asked) => {
      const by = (i: number): number => sums[i].reads.length;
      // Rounding could take a sum that follows from others for one that does not, so the parts are compared first.
      const parts = independentOf(
        sums.map(({ of }) => of),
        by,
      );
      return pointsFor(asked, setBy(independentOf(relations, by, parts)));
    },
    canHaveOne: (asked) => {
      const of = problemFor(asked);
      return of && isSomeLeft(of.problem, LEFT);
    },
    someLeft: (asked) => {
      const of = problemFor(asked);
      if (!of) return [];
      const places = placeIn(of.names);
      return partsLeft(of.problem, LEFT, SOME).parts.map(({ low, high }) => {
        const middle = low.map((x, i) => (x + high[i]) / 2);
        return new Map(nodesAt(of.needed).map((w) => [w, valueAt(places(formOf(w)), middle)]));
      });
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
  /** The nodes that can lie outside this range (sourceRange). */
  readonly open: ReadonlySet<string>;
  /** The full range of a value to find. */
  readonly reach: (value: string) => { readonly low: number; readonly high: number };
}

/** The voltage of each node. A voltage source and a statement about voltages alone each give one node by the
 *  others, so that they move together. `isBeyond` lets each node lie beyond the sources by the largest voltage of
 *  a table, because an ideal current source can take it there. */
function voltagesOf(circuit: SizedCircuit, isBeyond: boolean): Voltages | undefined {
  const { flat, lines, reach, ohmsOrVolts, currentOf, sizedOn } = circuit;
  const nodes = new Set([
    GROUND,
    ...flat.devices.flatMap(({ on }) => nodesOn(on)),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  const forms = new Map<string, Poly>();
  for (const w of nodes) {
    const [lo, hi] = w === GROUND ? [0, 0] : (reach(w) ?? [NaN, NaN]);
    forms.set(w, lo === hi ? constPoly(lo) : atomPoly(w));
  }
  const stated = lines.filter((line) => [...line.keys()].every((x) => x === '' || nodes.has(x)));
  const apart = (a: string, b: string, volts: number): Join => ({
    line: add(add(atomPoly(a), atomPoly(b), -1), constPoly(volts), -1),
    ...{ at: a, volts },
  });
  const joins = voltagesJoined(flat).map(({ between: [a, b] }) => apart(a, b, 0));
  for (const e of flat.elements) {
    if (e.element.kind !== 'V') continue;
    const volts = ohmsOrVolts(e);
    if (volts === undefined) return undefined;
    joins.push(apart(e.from, e.to, volts));
  }
  const rules = nodeRules(flat, currentOf);
  const most = Math.max(0, ...flat.devices.map((dev) => largestIn(sizedOn(dev).table)));
  const { isAbove, open, ...range } = sourceRange(circuit, forms, joins, rules);
  let [lowest, highest] = [range.low, range.high];
  // The nodes below a supply with no value start with as much more as a table holds.
  if (isAbove) highest += most;
  if (isBeyond) [lowest, highest] = [lowest - most, highest + most];
  put([...stated, ...joins.map(({ line }) => line)], forms);
  return {
    nodes,
    formOf: (w) => forms.get(w)!,
    range: { low: lowest, high: highest },
    open,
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

/** Two nodes that a voltage source or a part without a current keeps `volts` apart, with one of them, and the line
 *  that says so. */
interface Join {
  readonly line: Poly;
  readonly at: string;
  readonly volts: number;
}

/** Puts what some lines say into the voltages of the nodes. Each line gives one value by the others in it. */
function put(lines: readonly Poly[], forms: Map<string, Poly>): void {
  for (const line of lines) {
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
}

/**
 * The lowest and the highest voltage that the sources of a sheet give. The current of each part flows from a higher
 * node to a lower one, so every other node lies between the two. That no voltage in this range fits proves something
 * only where no node can lie outside it. So each source of the sheet counts, also one that no part is on.
 *
 * `open` has the nodes that can lie outside it all the same. A source without a value can take a node there, and so
 * can a part whose currents are not known, because it can be a source too. A current source of the test bench can do
 * so where the sheet has no supply. The other nodes that currents join to such a node can follow it. `isAbove` says
 * that one of them can be above the range because the sheet does not give the voltage of a supply.
 */
function sourceRange(
  { flat, held, reach: rangeAt, currentOf }: SizedCircuit,
  forms: ReadonlyMap<string, Poly>,
  joins: readonly Join[],
  rules: ReturnType<typeof nodeRules>,
): Range & { readonly isAbove: boolean; readonly open: ReadonlySet<string> } {
  const { devices, elements, unsupported } = flat;
  const bySources = new Map(forms);
  put(
    joins.map(({ line }) => line),
    bySources,
  );
  const voltsAt = (w: string): number | undefined => {
    const form = bySources.get(w);
    return form ? constantOf(form) : rangeAt(w)?.[0];
  };
  const known = [...bySources.keys(), ...held].flatMap((w) => voltsAt(w) ?? []);
  // A voltage source between two nodes that no other source gives takes one of them beyond the other sources.
  const beyond = joins.reduce(
    (sum, { at, volts }) => sum + (voltsAt(at) === undefined ? Math.abs(volts) : 0),
    0,
  );
  const above = [
    ...[...rules].flatMap(([w, { rule }]) =>
      (rule === 'fed' || held.has(w)) && !rangeAt(w) ? [w] : [],
    ),
    ...elements.flatMap((e) =>
      e.element.kind === 'I' && canPullUp(flat, e, currentOf(e), (w) => rangeAt(w)?.[0])
        ? [e.from, e.to]
        : [],
    ),
  ];
  // No current moves a node that a source holds, so none of the others follows another one across it.
  const joined = [
    ...devices.map(({ on }) => [on.d, on.s]),
    ...elements.map(({ from, to }) => [from, to]),
    ...unsupported.map(({ currentAt }) => currentAt),
  ].map((of) => of.filter((w) => voltsAt(w) === undefined));
  const open = reach([...above, ...unsupported.flatMap(({ currentAt }) => currentAt)], (w) =>
    joined.flatMap((of) => (of.includes(w) ? of : [])),
  );
  return {
    low: Math.min(...known) - beyond,
    high: Math.max(...known) + beyond,
    isAbove: above.length > 0,
    open: new Set([...open].filter((w) => forms.has(w))),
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

/** The line of a switch that can be off (SizedTransistor.switch). */
const switchOf = ({ line }: FlatDevice): Pick<SizedTransistor, 'switch'> =>
  isSwitch(line) && line.switchIs !== 'on' ? { switch: line } : {};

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
): (device: FlatDevice) => string {
  const sizes = flat.devices.map((dev) => ({ ...sizedOn(dev), polarity: dev.line.polarity }));
  const isLike = (a: (typeof sizes)[number], b: (typeof sizes)[number]): boolean =>
    a.table === b.table &&
    a.polarity === b.polarity &&
    a.L === b.L &&
    Math.abs(a.W! - b.W!) <= SAME_WIDTH * a.W!;
  const names = new Map<string, string>();
  return (device) => {
    const index = flat.devices.indexOf(device);
    const nodes = nodesOn(device.on);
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
function sumsOf(
  circuit: SizedCircuit,
  volts: Voltages,
  toLine: (part: PartCurrents) => CurrentSum,
): readonly PartCurrents[] {
  const { flat, loose, lines, currentOf, ohmsOrVolts, sizedOn } = circuit;
  const rules = nodeRules(flat, currentOf);
  const nameOf = currentNames(circuit, volts);
  /** The current of a part, or undefined where it does not follow from the voltages. */
  const currentIn = (c: NodeCurrent): PartCurrents | undefined => {
    if ('device' in c) {
      const { table, W, L } = sizedOn(c.device);
      if (!table || !(W! > 0) || !L || loose?.has(currentTermOf(c))) return undefined;
      if (c.device.on.d === c.device.on.s) return NO_CURRENT;
      return { ...NO_CURRENT, devices: atomPoly(nameOf(c.device)) };
    }
    const { element } = c.element;
    if (element.kind === 'I') {
      const value = currentOf(c.element);
      return value === undefined ? undefined : { ...NO_CURRENT, rest: constPoly(value) };
    }
    if (element.kind !== 'R' || !(ohmsOrVolts(c.element)! > 0)) return undefined;
    return { ...NO_CURRENT, resistors: atomPoly(`${flat.elements.indexOf(c.element)}`) };
  };

  const joined = unionFind();
  const isSource = (c: NodeCurrent): c is NodeCurrent & { readonly element: FlatElement } =>
    'element' in c && c.element.element.kind === 'V';
  for (const { currents } of rules.values())
    for (const c of currents) if (isSource(c)) joined.union(c.element.from, c.element.to);
  const out = new Map<string, PartCurrents | undefined>();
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

  const all = new Map<string, PartCurrents | undefined>(
    [...rules.values()].flatMap(({ currents }) =>
      currents.map((c) => [currentTermOf(c), currentIn(c)]),
    ),
  );
  const stated = lines.flatMap((form): (PartCurrents | undefined)[] => {
    if (![...form.keys()].some((x) => all.has(x))) return [];
    let sum: PartCurrents | undefined = NO_CURRENT;
    for (const [x, k] of form) {
      const line = x === '' ? constPoly(1) : volts.nodes.has(x) ? volts.formOf(x) : undefined;
      const own = line ? { ...NO_CURRENT, rest: line } : all.get(x);
      sum = sum && own && plus(sum, own, k);
    }
    return [sum];
  });
  // Each sum once, whatever its sign.
  const kept = new Map<string, PartCurrents>();
  for (const sum of [...out.values(), ...stated]) {
    if (!sum) continue;
    const { devices, line } = toLine(sum);
    const terms = [...devices, ...line].sort(([x], [y]) => (x < y ? -1 : 1));
    if (!terms.length) continue;
    const by = terms[0][1];
    const what = JSON.stringify(terms.map(([x, k]) => [x, Number((k / by).toPrecision(9))]));
    if (!kept.has(what)) kept.set(what, sum);
  }
  return [...kept.values()];
}

/** Gives the line of the resistors in a part. */
function linesIn(
  { flat, ohmsOrVolts }: SizedCircuit,
  { formOf }: Voltages,
): (part: PartCurrents) => CurrentSum {
  const currentOf = (key: string): Poly => {
    const e = flat.elements[Number(key)];
    return scale(add(formOf(e.from), formOf(e.to), -1), 1 / ohmsOrVolts(e)!);
  };
  return ({ devices, resistors, rest }) => ({
    devices,
    line: [...resistors].reduce((sum, [key, k]) => add(sum, currentOf(key), k), rest),
  });
}

/** A part of a circuit, with the sums that it adds up. They are counted and not their conductances, so that
 *  rounding cannot hide which parts follow from others. */
interface SumOfParts {
  readonly of: Poly;
  readonly sum: PartCurrents;
}

/** The sums, and the sum over each connected part of the circuit, the smallest ones first. Two sums are
 *  connected where a current leaves one of them and enters the other one. It cancels in the sum of the two, so
 *  that its limits are closer than theirs. */
function partsOf(sums: readonly PartCurrents[]): SumOfParts[] {
  const isBetween = (a: Poly, b: Poly): boolean =>
    [...a].some(([key, k]) => k * (b.get(key) ?? 0) < 0);
  const beside = sums.map((a) =>
    sums.flatMap((b, j) =>
      a !== b && (isBetween(a.devices, b.devices) || isBetween(a.resistors, b.resistors))
        ? [j]
        : [],
    ),
  );
  const seen = new Set<string>();
  let last = sums.map((sum, i) => ({ of: [i], sum }));
  const out = [...last];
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
    out.push(...next);
    last = next;
  }
  return out
    .slice(0, MOST_PARTS)
    .map(({ of, sum }) => ({ of: new Map(of.map((i) => [`${i}`, 1])), sum }));
}

/** The largest conductance of a line of resistors. */
const largestOf = (line: Poly): number =>
  Math.max(0, ...[...line].map(([x, k]) => (x === '' ? 0 : Math.abs(k))));

/** The rows that all others of `among` follow from, by index. Of two that would both do, it is the one that `by`
 *  puts first. */
function independentOf(
  rows: readonly Poly[],
  by: (row: number) => number,
  among: readonly number[] = [...rows.keys()],
): number[] {
  const order = [...among].sort((a, b) => by(a) - by(b));
  return rankOf(order.map((i) => rows[i])).independent.map((k) => order[k]);
}

/** The sums that follow from those of `own` alone, by index. A statement that both halves of a circuit carry equal
 *  currents does not, although it holds at the same voltages. */
function followingFrom(own: readonly number[], sums: readonly { readonly of: Poly }[]): number[] {
  const rows = [...own.map((i) => sums[i]), ...sums].map(({ of }) => of);
  return rankOf(rows).sums.flatMap(({ row, of }) =>
    of.every((i) => i < own.length) ? [row - own.length] : [],
  );
}

/** The terms of the sums. */
class TermList {
  readonly all: Term[] = [];
  readonly #circuit: SizedCircuit;
  readonly #volts: Voltages;
  readonly #place: (form: Poly) => Place;
  readonly #limitsBy: LimitsBy;
  #isKnown = true;
  /** The place of each current of a transistor and of each value in the list, by its key. */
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
    // Each value of a line is a term of its own, so that what rounding leaves of their sum counts for no solution
    // and against none. The voltages at both ends of a resistor without a current are an example.
    return {
      terms: [
        ...[...devices].map(([key, times]) => ({ term: this.#device(key), times })),
        ...[...line].map(([x, times]) => ({ term: this.#value(x), times })),
      ],
    };
  }

  /** What is zero where a line is at least 0 V: the line without all that it can be above that. */
  notBelowZero(line: Poly): Sum {
    const above = this.#termOf('above 0', () => ({
      reads: [],
      limits: (_low, _high, out) => {
        out.low = -Infinity;
        out.high = VOLTAGE_ROUNDING;
      },
    }));
    const { terms } = this.sumOf({ devices: new Map(), line });
    return { terms: [...terms, { term: above, times: 1 }] };
  }

  /** The term of a value alone, or 1 for the constant part of a line. */
  #value(x: string): number {
    const place = this.#place(x === '' ? constPoly(1) : atomPoly(x));
    return this.#termOf(`= ${x}`, () => ({
      reads: place.at,
      limits: (low, high, out) => rangeOf(place, low, high, out),
    }));
  }

  #termOf(key: string, made: () => Term): number {
    const found = this.#at.get(key);
    if (found !== undefined) return found;
    this.#at.set(key, this.all.push(made()) - 1);
    return this.all.length - 1;
  }

  #device(key: string): number {
    return this.#termOf(key, () => this.#currentOf(key));
  }

  #currentOf(key: string): Term {
    const [index, ...nodes] = key.split(' ');
    const limits = this.#limitsOf(Number(index), nodes);
    const places = nodes.map((w) => this.#place(this.#volts.formOf(w)));
    const [d, g, s, b] = places.map((): Range => ({ low: 0, high: 0 }));
    return {
      reads: [...new Set(places.flatMap(({ at }) => at))],
      limits: (low, high, out) => {
        [d, g, s, b].forEach((range, i) => rangeOf(places[i], low, high, range));
        limits?.(d, g, s, b, out);
      },
    };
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
      ...switchOf(device),
      limitsBy: this.#limitsBy,
    });
    this.#isKnown &&= limits !== undefined;
    return limits;
  }
}
