// What the voltages and the currents of a sheet say of its required values. The question is always whether the circuit can
// have an operating point, with all of these values or without some of them. The conditions on the node voltages are the
// ones that a search has too (conditions.ts), with two differences. No number here comes from a table, because the table
// can be off there, and what a table gives takes in its error. What nothing gives can have any value. So where the
// search (cut.ts) leaves no range, this is a proof. Pure; zero DOM.

import { nodeOfName, nodeVoltageName } from '../expr';
import { nodeRules, type NodeCurrent } from './balances';
import { typedBounds } from './bounds';
import { asStated, isSimplified, type Circuit } from './circuit';
import { conditionsOf, CUT, LEFT, PROOF, type Conditions, type NoConditions } from './conditions';
import type { Known } from './unknowns';
import { componentId } from './currents';
import { flatCircuit, sizedAt, wireAt, type FlatDevice, type FlatElement } from './flat';
import { lackingAxis, type LimitsBy } from './currentspan';
import { isSomeLeft, solutionsOf } from './cut';
import { VOLTAGES } from './devicespan';
import { decomposeGraph } from './graph';
import { add, atomPoly, constantOf, constPoly, normalizeSrc, scale, type Poly } from './linear';
import type { LinedSheet } from './lines';
import { partsOf } from './meaning';
import {
  currentId,
  graphOf,
  isRequired,
  relationsIn,
  type CircuitNode,
  type Relation,
  type StatementPlace,
} from './relations';
import { helpsBalance, partOf } from './helps';
import { acrossSource } from './requirements';
import { sourceRange } from './sources';
import { inputLimits, type InputEnd } from './supplies';
import type { ClosestBalance } from './proof';
import type { OpenLoop } from './states';
import { GROUND, joinProvide, nodesOn, PATH_SEP, withDots } from './types';
import { unitOfRelation } from './units';
import type { Range } from './span';
import { shiftsAnywhere, type SizedLength } from './tableshift';
import { nodeId } from './voltages';

/** What a sheet requires of the circuit (isRequired). */
export interface RequiredEntry {
  /** The path of the sheet. */
  readonly path: string;
  /** Its left side, as the file writes it, such as `M1.id`. */
  readonly name: string;
  /** The number that its right side comes to, where it has one before anything is found. */
  readonly value: number | undefined;
  readonly unit: string | undefined;
  /** The name that its right side is, where that is one without a number. */
  readonly equals: string | undefined;
  /** What it says of the voltages and the currents of the circuit, as a sum of unknowns that is zero. Undefined where
   *  it says something else, for example of a gm. */
  readonly line: Poly | undefined;
  /** The nodes whose voltage it reads, and those of the transistors that it reads a current of. */
  readonly nodes: readonly string[];
  /** For the node of a feedback loop: the node, and the input that the loop moves, with its name there. */
  readonly loop?: { readonly output: string; readonly input: string; readonly by: string };
}

/** A circuit with what its sheet requires of it apart. */
export interface StatedCircuit {
  readonly required: readonly RequiredEntry[];
  /** The transistors with a direct current and without a size, or with one that follows from a table or from a
   *  required value. This current can be any. Each one has the nodes whose voltage it helps to set. */
  readonly unsized: ReadonlyMap<string, readonly string[]>;
  /** Whether each transistor with a direct current has a size that follows from none of them, and each component such
   *  a value. */
  readonly isSized: boolean;
  /** Whether the circuit is known without them: it is sized, and every other statement of the sheet is one of the
   *  voltages and the currents of the circuit. */
  readonly isKnown: boolean;
  /** Whether a size follows from one of these entries, so that no circuit is left without them. */
  readonly isSizedByRequired: (entries: readonly RequiredEntry[]) => boolean;
  /** The lowest and the highest voltage of the sources. */
  readonly range: readonly [number, number];
  /** Whether the voltages of these nodes need one that can lie outside this range, because the sheet leaves a source
   *  or a part of the circuit open. */
  readonly isOpenAt: (nodes: ReadonlySet<string>) => boolean;
  /** Whether the circuit can have an operating point with these of the entries, as far as the voltages of the nodes
   *  `among` need it. Undefined where that is not known. The error of the tables counts, unless the limits are those
   *  of the `table` as it is. */
  readonly canHaveOne: (
    entries: readonly RequiredEntry[],
    among?: ReadonlySet<string>,
    limitsBy?: ProofLimits,
  ) => boolean | undefined;
  /** The parts of the circuit that have no operating point with these of the entries. Without an entry, a node that has
   *  none by itself is a part of its own, and nothing that follows from it is told. */
  readonly partsWithout: (
    entries: readonly RequiredEntry[],
    limitsBy?: ProofLimits,
  ) => readonly PartWithout[];
  /** The output of a feedback loop without the loop, with the input at the lowest and at the highest voltage of
   *  the sources. Undefined where the circuit does not have exactly one operating point at each, and where the
   *  voltage to hold lies between the two, because they then don't show why the input can't give it. */
  readonly atEnds: (entry: RequiredEntry) => readonly [OpenLoop, OpenLoop] | undefined;
  /** The value nearest to a required voltage with which the circuit can have an operating point, with `others` of
   *  the entries, on the tables as they are and with each input inside its limit. It is found to a tenth of its
   *  distance. Undefined where the entry is not about voltages alone, where a value as near lies on the other side,
   *  and where that is not known. */
  readonly nearest: (
    entry: RequiredEntry,
    others: readonly RequiredEntry[],
  ) => NearestValue | undefined;
}

/** How near a circuit comes to a required voltage. */
export interface NearestValue {
  readonly value: number;
  /** How far inside of it the required voltage can lie at most, on tables that are off by their error. */
  readonly inside: number;
  /** The ends of the limits of inputs that keep a nearer voltage out. */
  readonly inputs: readonly InputEnd[];
}

/** Whether the limits of the currents take in the error of the tables. */
export type ProofLimits = Exclude<LimitsBy, 'in-table'>;

/** The first distance from a required voltage that is tried, the smallest one that still counts, and how exact a long
 *  one is, which shows in the third digit of the voltage [V]. */
const NEAREST = { first: 1e-3, least: 1e-6, exact: 5e-4 };

/** A table gives a current where its two limits differ by less than this part of it, which rounding leaves. */
const GIVEN_TO = 1e-9;

/** A part of a circuit that has no operating point. */
export interface PartWithout {
  /** Its nodes, as far as currents set the voltage of them. */
  readonly nodes: readonly CircuitNode[];
  /** The transistors at these nodes, by their paths. */
  readonly devices: ReadonlyMap<string, SizedLength>;
  /** The currents at the node, where it is one by itself. */
  readonly closest?: ClosestBalance;
}

/** The fewest of some statements without which a proof does not hold. One that is enough alone says more than all of
 *  them. */
export const fewest = <T>(
  all: readonly T[],
  isProof: (left: readonly T[]) => boolean,
): readonly T[] =>
  all.reduce((left, one) => {
    const others = left.filter((x) => x !== one);
    return isProof(others) ? others : left;
  }, all);

const STATED = new WeakMap<Circuit, StatedCircuit>();

export function statedCircuit(circuit: Circuit): StatedCircuit {
  let asked = STATED.get(circuit);
  if (!asked) STATED.set(circuit, (asked = statedIn(circuit)));
  return asked;
}

function statedIn(circuit: Circuit): StatedCircuit {
  const { tree, levels } = circuit;
  const all = relationsIn(asStated(circuit.top.at as LinedSheet));
  const { of, said, rowOf } = typedBounds(all, {
    ...{ rounding: 0, directions: new Map() },
    without: ['required'],
  });
  const numberOf = (id: string): number | undefined => {
    const [least, most] = of(id);
    return least === most ? least : undefined;
  };
  const flat = flatCircuit(tree.levels.values());
  const currentOf = (e: FlatElement): number | undefined => numberOf(componentId(e));
  const rules = nodeRules(flat, currentOf);
  const wires = [
    ...new Set([
      ...flat.devices.flatMap(({ on }) => nodesOn(on)),
      ...flat.elements.flatMap(({ from, to }) => [from, to]),
    ]),
  ];
  const deviceAt = new Map(flat.devices.map((device) => [device.at.path, device]));

  // The nodes at each current, and at each voltage of a node or of a transistor.
  const inCircuit = new Map(wires.map((w) => [nodeId(w), [w]]));
  for (const { currents } of rules.values())
    for (const c of currents)
      inCircuit.set(
        currentId(c),
        'device' in c ? [c.device.on.d, c.device.on.s] : [c.element.from, c.element.to],
      );
  const nodesAt = (id: string): readonly string[] | undefined => {
    const { kind, path, name } = partsOf(id);
    const on = kind === 'device' && VOLTAGES.has(name) ? deviceAt.get(path)?.on : undefined;
    return on ? [on.s, { vgs: on.g, vds: on.d, vsb: on.b }[name]!] : inCircuit.get(id);
  };
  /** What a relation says of the circuit. It is empty where the relation only gives a value its number. */
  const lineOf = (relation: Relation): Poly | undefined => {
    const row = rowOf(relation);
    return [...row.keys()].every((id) => id === '' || nodesAt(id))
      ? constantOf(row) === undefined
        ? row
        : new Map()
      : undefined;
  };
  const isAboutCircuit = all.statements.every((r) => isRequired(r) || lineOf(r));
  const relationOf = new Map<RequiredEntry, string>();
  const nameOf = ({ name, key }: StatementPlace): string =>
    key === undefined ? name : joinProvide(name, key);
  const required = all.statements.filter(isRequired).map((relation): RequiredEntry => {
    const { sheet: path, name } = relation.at!;
    const left = nameOf(relation.at!);
    const level = tree.levels.get(path)!;
    const doc = level.at as LinedSheet;
    const right = relation.said?.at(-1);
    const value = right && constantOf(said(right));
    const isName = right && value === undefined && Object.hasOwn(right.binds, right.expr.trim());
    const node = nodeOfName(name);
    const input = node === undefined ? undefined : doc.feedback?.[node];
    const entry: RequiredEntry = {
      ...{ path, name: withDots(left), line: lineOf(relation) },
      value,
      unit: right && unitOfRelation(doc, left, right.expr),
      equals: isName ? withDots(right.expr.trim()) : undefined,
      nodes: relation.reads.flatMap((id) => nodesAt(id) ?? []),
      ...(input === undefined
        ? {}
        : {
            loop: {
              output: wireAt(level, node!),
              input: wireAt(level, input),
              by: nodeVoltageName(input),
            },
          }),
    };
    relationOf.set(entry, relation.id);
    return entry;
  });

  const range = isSimplified(circuit) ? undefined : sourceRange(circuit, flat, numberOf);
  const { low, high, past } = range ?? { low: NaN, high: NaN, past: NaN };
  /** Whether an unknown is one of a transistor of unknown width besides its voltages and its current. This current can
   *  be any. What such a transistor has at a gm/ID could prove more, but the many widths make the search far longer. */
  const isUnsized = (id: string): boolean => {
    const { kind, path, name } = partsOf(id);
    const isOther = kind === 'device' && name !== 'id' && !VOLTAGES.has(name);
    return isOther && numberOf(`d:${path}W`) === undefined;
  };
  /** What holds with some of the required values. */
  const knownWith = (entries: readonly RequiredEntry[]): Known => ({
    numberOf: (id) => (isUnsized(id) ? undefined : numberOf(id)),
    isOut: isUnsized,
    rangeOf: () => undefined,
    currentIn: of,
    nodeRange: (isGate) => (isGate ? [low - past, high + past] : [low, high]),
    without: new Set(required.flatMap((e) => (entries.includes(e) ? [] : [relationOf.get(e)!]))),
  });
  const voltageOf = (w: string): number | undefined => (w === GROUND ? 0 : numberOf(nodeId(w)));
  const sources = new Set([GROUND, ...flat.levels.map(({ wire }) => wire)]);
  /** The voltages across the current sources that say something of some nodes. */
  const overSources = (asked: ReadonlySet<string>): readonly Poly[] =>
    flat.elements.flatMap((e) => {
      const across = acrossSource(flat, e, { currentOf, numberOf });
      if (!across) return [];
      const { nodes, left } = across;
      const isAbout = (w: string): boolean =>
        voltageOf(w) === undefined || (asked.has(w) && !sources.has(w));
      return nodes.some(isAbout)
        ? [normalizeSrc(left.expr, (name) => atomPoly(left.binds[name]))]
        : [];
    });
  const conditions = new Map<string, Conditions | NoConditions>();
  /** The conditions on the voltages of some nodes. */
  const conditionsAt = (
    entries: readonly RequiredEntry[],
    nodes: Iterable<string>,
    limitsBy: ProofLimits,
  ): Conditions | NoConditions => {
    const asked = [...nodes].filter((w) => w !== GROUND).map(nodeId);
    const key = [limitsBy, ...entries.map((e) => relationOf.get(e)), '', ...asked].join(' ');
    let known = conditions.get(key);
    if (!known) {
      const proof = { hasOutside: true, hasError: limitsBy === 'with-error' };
      known = conditionsOf(circuit, asked, { ...knownWith(entries), isPartial: true, proof });
      conditions.set(key, known);
    }
    return known;
  };
  /** Whether a table shows by how much the current of a transistor can be off. */
  const showsError = ({ path, table, L }: Conditions['devices'][number]): boolean => {
    const { on } = deviceAt.get(path)!;
    return !lackingAxis({ table, bodyOnSource: on.b === on.s }) && !!shiftsAnywhere(table, L);
  };
  /** Whether some voltages of the nodes are left with these of the entries, while none of the sums `notBelow` is below
   *  zero. Undefined where this is not known. */
  const isLeft = (
    entries: readonly RequiredEntry[],
    nodes: Iterable<string>,
    limitsBy: ProofLimits,
    notBelow: readonly Poly[] = [],
  ): boolean | undefined => {
    if (!range) return undefined;
    const by = conditionsAt(entries, nodes, limitsBy);
    if ('why' in by || (limitsBy === 'with-error' && !by.devices.every(showsError)))
      return undefined;
    const options = limitsBy === 'with-error' ? PROOF : LEFT;
    return isSomeLeft(by.withNotBelow([...overSources(new Set(nodes)), ...notBelow]), options);
  };
  const isOpenAt: StatedCircuit['isOpenAt'] = (nodes) => {
    if (!range?.open.size) return false;
    const by = conditionsAt([], nodes, 'table');
    const needed = 'why' in by ? new Set<string>() : by.behind([...nodes].map(nodeId)).unknowns;
    return [...range.open].some((w) => nodes.has(w) || needed.has(nodeId(w)));
  };
  const isSet = (w: string): boolean => rules.get(w)?.rule === 'balanced';
  // The size of a transistor without a direct current says nothing about the others.
  const conducting = flat.devices.filter(({ at }) => inCircuit.has(`d:${at.path}id`));
  const sizeOf = ({ at }: FlatDevice) => {
    const [L = NaN, W] = ['L', 'W'].map((q) => numberOf(`d:${sizedAt(at).path}${q}`));
    return { L, W };
  };
  const unsized = new Map(
    conducting.flatMap((device) => {
      const [{ L, W }, { name, on }] = [sizeOf(device), device];
      return L > 0 && W !== undefined ? [] : [[name, [on.d, on.s].filter(isSet)] as const];
    }),
  );
  /** The value of a component, where it is a number. */
  const valueOf = (e: FlatElement): number | undefined => {
    if (e.element.kind === 'I') return currentOf(e);
    const expr = String(e.element.value);
    const { binds } = tree.reads(expr, e.sheet.statedAt.path);
    return constantOf(said({ expr, binds }));
  };
  const isSized = !unsized.size && flat.elements.every((e) => valueOf(e) !== undefined);
  const isSizedByRequired: StatedCircuit['isSizedByRequired'] = (entries) => {
    if (isSized || !entries.length) return false;
    const isLeftOut = ({ id }: Relation): boolean => entries.some((e) => relationOf.get(e) === id);
    const rest = all.statements.filter((r) => !isLeftOut(r));
    const open = new Set(decomposeGraph(graphOf([...all.laws, ...all.algebra, ...rest])).under);
    const sizes = [
      ...conducting.flatMap(({ at }) => ['L', 'W'].map((q) => `d:${sizedAt(at).path}${q}`)),
      ...flat.elements.flatMap(
        ({ element, sheet }) => tree.reads(String(element.value), sheet.statedAt.path).ids,
      ),
    ];
    return sizes.some((id) => open.has(id));
  };
  // No current keeps an input inside its limit, so each end of the limit is a statement of its own.
  const limits = inputLimits(circuit, voltageOf).flatMap(({ input, limit: { min, max } }) => {
    const { sheet, name, wire } = input;
    const at = { path: sheet.split(PATH_SEP).slice(0, -1), name: nodeVoltageName(name) };
    const ends = [
      ...(min ? [{ value: min.volts, end: 'min' as const, sign: 1 }] : []),
      ...(max ? [{ value: max.volts, end: 'max' as const, sign: -1 }] : []),
    ];
    return ends.map(({ sign, ...end }) => {
      const input: InputEnd = { ...at, ...end };
      return { input, line: scale(add(voltOf(wire), constPoly(end.value), -1), sign) };
    });
  });
  const nearest: StatedCircuit['nearest'] = ({ value, line }, others) => {
    const isVoltage = (id: string): boolean =>
      partsOf(id).kind === 'node' || VOLTAGES.has(partsOf(id).name);
    if (value === undefined || !line || ![...line.keys()].every((id) => id === '' || isVoltage(id)))
      return undefined;
    /** Whether there is no operating point with a voltage in this range beside the required one. */
    const isEmpty = (
      from: number,
      to: number,
      kept: readonly { readonly line: Poly }[] = limits,
      limitsBy: ProofLimits = 'table',
    ): boolean => {
      const inRange = [
        ...(from > -Infinity ? [add(line, constPoly(from), -1)] : []),
        ...(to < Infinity ? [add(constPoly(to), line, -1)] : []),
      ];
      const notBelow = [...inRange, ...kept.map(({ line }) => line)];
      return isLeft(others, wires, limitsBy, notBelow) === false && !range?.open.size;
    };
    // The required value has none, so the range around it is widened until it can have one.
    let [none, some] = [0, NEAREST.first];
    for (; isEmpty(-some, some); some *= 2) {
      if (some > high - low) return undefined;
      none = some;
    }
    while (some > NEAREST.least && some - none > Math.min(some / 10, NEAREST.exact)) {
      const middle = (none + some) / 2;
      if (isEmpty(-middle, middle)) none = middle;
      else some = middle;
    }
    const ends = fewest(limits, (kept) => isEmpty(-none, none, kept));
    // One side alone can turn out empty just at its end, so the range is widened a little more then.
    let sides: number[] = [];
    for (let i = 0, by = some - none; i < 5 && !sides.length; i++, none = some, some += by, by *= 2)
      sides = [some, -some].filter((by) => !isEmpty(Math.min(by, -none), Math.max(by, none)));
    const [by] = sides;
    if (sides.length !== 1) return undefined;
    // The error of the tables moves the end past the required value, which then lies this far inside.
    let [inside, beyond] = [0, NEAREST.first];
    const isBeyond = (at: number): boolean =>
      by > 0
        ? isEmpty(-Infinity, -at, limits, 'with-error')
        : isEmpty(at, Infinity, limits, 'with-error');
    for (; !isBeyond(beyond); beyond *= 2) {
      if (beyond > high - low) return undefined;
      inside = beyond;
    }
    while (beyond > NEAREST.least && beyond - inside > beyond / 10) {
      const middle = (inside + beyond) / 2;
      if (isBeyond(middle)) beyond = middle;
      else inside = middle;
    }
    return { value: value + by, inside: beyond, inputs: ends.map(({ input }) => input) };
  };
  const conditionsOn = (wire: string) => conditionsAt([], [wire], 'table');
  /** The values that have to be found for the currents at a node, without the required values. */
  const valuesAt = (wire: string): readonly string[] => {
    const by = conditionsOn(wire);
    return 'why' in by ? [] : by.names;
  };
  /** The limits of a current at a node, with the one value to find of these conditions at `volts`. */
  const currentAt = (by: Conditions, volts: number, c: NodeCurrent): Range => {
    const at = Float64Array.of(volts);
    if ('device' in c) {
      const { path } = c.device.at;
      const [low, high] = by.devices.find((d) => d.path === path)?.densityAt(at) ?? [NaN, NaN];
      const { W = NaN } = sizeOf(c.device);
      return [W * low, W * high];
    }
    const { element, from, to } = c.element;
    const value = valueOf(c.element) ?? NaN;
    const [a, b] = [from, to].map((w) => (w === GROUND ? 0 : (by.valueAt(nodeId(w), at) ?? NaN)));
    const current = { I: value, R: (a - b) / value, V: NaN, C: 0 }[element.kind];
    return [current, current];
  };
  /** The currents into a node with its voltage at `volts`, and the limits of their sum. */
  const flowsInto = (wire: string, by: Conditions, volts: number) => {
    const flows = rules.get(wire)!.currents.map((c) => {
      const [a, b] = currentAt(by, volts, c).map((x) => c.into * x);
      return { part: partOf(c), into: a, least: Math.min(a, b), most: Math.max(a, b) };
    });
    const least = flows.reduce((sum, f) => sum + f.least, 0);
    const most = flows.reduce((sum, f) => sum + f.most, 0);
    return { volts, flows, sum: [least, most] as const };
  };
  /** The currents at a node of which the voltage is the only one of these values. Undefined where the tables do not
   *  give them at the end of its range that is the closest one. */
  const closestAt = (wire: string): ClosestBalance | undefined => {
    const by = conditionsOn(wire);
    if ('why' in by || by.names.length !== 1 || by.names[0] !== nodeId(wire)) return undefined;
    const { low, high } = by.problem.values[0];
    const [first, last] = [low, high].map((volts) => flowsInto(wire, by, volts));
    const missOf = ({ sum: [least, most] }: typeof first): Range => [
      Math.max(least, -most),
      Math.max(most, -least),
    ];
    const isCloser = missOf(first)[1] <= missOf(last)[0];
    if (!isCloser && !(missOf(last)[1] <= missOf(first)[0])) return undefined;
    const { volts, flows: all, sum } = isCloser ? first : last;
    if (all.some((f) => f.most - f.least > GIVEN_TO * Math.abs(f.most))) return undefined;
    const flows = all.map(({ part, into }) => ({ part, into }));
    const helps = helpsBalance(circuit, wire, flows, nodeId(wire));
    const shifted = conditionsAt([], [wire], 'with-error');
    const [least, most] = 'why' in shifted ? [NaN, NaN] : flowsInto(wire, shifted, volts).sum;
    const error = sum[0] > 0 ? sum[0] - least : most - sum[0];
    return {
      ...{ node: withDots(wire), volts, flows },
      ...(helps.length ? { helps } : {}),
      ...(Number.isFinite(error) ? { error } : {}),
    };
  };
  const answers = new Map<string, boolean | undefined>();
  /** The output of a feedback loop at the two ends of its input (atEnds). */
  const outputsOf = (entry: RequiredEntry) => {
    const { value = NaN, loop } = entry;
    if (!loop || !range) return undefined;
    const [input, output] = [loop.input, loop.output].map(nodeId);
    // Without the loop, nothing says what the output is.
    const known = knownWith(required.filter((x) => x !== entry));
    const at = (v: number): OpenLoop[] => {
      const by = conditionsOf(circuit, [output], {
        ...known,
        numberOf: (id) => (id === input ? v : known.numberOf(id)),
        proof: { hasOutside: true, hasError: false },
      });
      if ('why' in by) return [];
      const { found, isAll } = solutionsOf(by.problem, { ...CUT, most: LEFT.most });
      const [point, other] = isAll ? found : [];
      return point && !other ? [{ input: v, output: by.valueAt(output, point.values)! }] : [];
    };
    const [atLow] = at(low);
    const [atHigh] = atLow ? at(high) : [];
    if (!atLow || !atHigh || (value - atLow.output) * (value - atHigh.output) <= 0)
      return undefined;
    return [atLow, atHigh] as const;
  };
  const ends = new Map<RequiredEntry, ReturnType<typeof outputsOf>>();
  const canHaveOne: StatedCircuit['canHaveOne'] = (
    entries,
    among = new Set(wires),
    limitsBy = 'with-error',
  ) => {
    const key = [limitsBy, ...entries.map((e) => relationOf.get(e)), '', ...among].join(' ');
    if (!answers.has(key)) {
      const answer = isLeft(entries, among, limitsBy);
      // A node can lie outside the range that was tried.
      answers.set(key, answer === false && isOpenAt(among) ? undefined : answer);
    }
    return answers.get(key);
  };
  return {
    required,
    unsized,
    isSized,
    isKnown: isAboutCircuit && isSized,
    isSizedByRequired,
    range: [low, high],
    isOpenAt,
    canHaveOne,
    partsWithout: (entries, limitsBy) => {
      const partOf = (without: readonly string[]): PartWithout => {
        const devices = flat.devices.flatMap((device) => {
          const [{ name, at, on }, { L }] = [device, sizeOf(device)];
          const { table } = levels.get(at.path) ?? {};
          const isAmong = [on.d, on.g, on.s].some((w) => without.includes(w));
          return isAmong && table ? [[at.path, { device: name, table, L }] as const] : [];
        });
        return { nodes: without.map((w) => all.nodes.get(w)!), devices: new Map(devices) };
      };
      const without = [...rules.keys()].filter(
        (w) => isSet(w) && canHaveOne(entries, new Set([w]), limitsBy) === false,
      );
      const alone = (entries.length ? [] : without).flatMap((w) => {
        const closest = closestAt(w);
        return closest ? [{ w, closest }] : [];
      });
      const isTold = (x: string): boolean =>
        alone.some(({ w }) => w === x || valuesAt(x).includes(nodeId(w)));
      const others = without.filter((x) => !isTold(x));
      return [
        ...alone.map(({ w, closest }) => ({ ...partOf([w]), closest })),
        ...(others.length || !alone.length ? [partOf(others)] : []),
      ];
    },
    atEnds: (entry) => {
      if (!ends.has(entry)) ends.set(entry, outputsOf(entry));
      return ends.get(entry);
    },
    nearest,
  };
}

/** The voltage of a node as a sum of unknowns. */
const voltOf = (w: string): Poly => (w === GROUND ? new Map() : atomPoly(nodeId(w)));
