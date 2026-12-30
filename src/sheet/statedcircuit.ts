// A sheet as a circuit from its wiring, its sizes and its statements. No number here comes from a table, because the
// table can be off there. What the sheet requires of the circuit stands apart, so a question to the circuit can leave
// it out. Kirchhoff's current law then cuts the ranges of the node voltages (operatingpoints.ts). The limits of each
// current take in the error of its table, so an empty range is a proof.
//
// Every node voltage is open here unless a source holds it at a known value, also one that the sheet calculates
// from a required value. The voltages of a circuit that has numbers are found on another circuit (driven.ts), which
// also takes the widths that a table gives. Pure; zero DOM.

import { nodeOfName, nodeVoltageName } from '../expr';
import { currentTermOf, nodeRules } from './balances';
import { typedBounds } from './bounds';
import { asStated, isSimplified, type Circuit } from './circuit';
import { componentId } from './currents';
import { flatCircuit, sizedAt, wireAt, type FlatElement } from './flat';
import type { LimitsBy } from './currentspan';
import { axesOf, signsOf } from './forms';
import { decomposeGraph } from './graph';
import { add, atomPoly, constantOf, constPoly, replaced, scale, type Poly } from './linear';
import type { LinedSheet } from './lines';
import type { SizedCircuit } from './onepoint';
import { openVoltages, type OpenVoltages } from './operatingpoints';
import {
  currentId,
  ENDS,
  graphOf,
  isRequired,
  Relations,
  type CircuitNode,
  type Relation,
  type StatementPlace,
} from './relations';
import { sourceNodes } from './sources';
import { inputLimits } from './supplies';
import type { InputEnd, OpenLoop } from './states';
import { GROUND, joinProvide, nodesOn, PATH_SEP, withDots } from './types';
import { unitOfRelation } from './units';
import type { SizedLength } from './tableshift';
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
  /** What it says of the voltages and the currents of the circuit, as a form that is zero. Undefined where it
   *  says something else, for example of a gm. */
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
  /** Each part of the circuit that has no operating point with these of the entries. */
  readonly partsWithout: (
    entries: readonly RequiredEntry[],
    limitsBy?: ProofLimits,
  ) => PartsWithout;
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

/** The parts of a circuit that have no operating point. */
export interface PartsWithout {
  /** Their nodes, as far as currents set the voltage of them. */
  readonly nodes: readonly CircuitNode[];
  /** The transistors at these nodes, by their paths. */
  readonly devices: ReadonlyMap<string, SizedLength>;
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
  const all = new Relations(asStated(circuit.top.at as LinedSheet));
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
  const ohmsOrVolts = ({ element, sheet: { statedAt } }: FlatElement): number | undefined => {
    const expr = String(element.value);
    return constantOf(said({ expr, binds: tree.reads(expr, statedAt.path).binds }));
  };
  const sizedOn: SizedCircuit['sizedOn'] = ({ at }) => {
    const [L = NaN, W] = ['L', 'W'].map((q) => numberOf(`d:${sizedAt(at).path}${q}`));
    return { table: levels.get(at.path)?.table, L, W };
  };

  // Each unknown of the sheet that the circuit has, in voltages of nodes and in currents, and the nodes at it.
  const inCircuit = new Map<string, { readonly form: Poly; readonly nodes: readonly string[] }>();
  const volt = (w: string): Poly => (w === GROUND ? new Map() : atomPoly(w));
  const rules = nodeRules(flat, currentOf);
  const wires = [
    ...flat.devices.flatMap(({ on }) => nodesOn(on)),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ];
  for (const w of wires) inCircuit.set(nodeId(w), { form: volt(w), nodes: [w] });
  for (const { currents } of rules.values())
    for (const c of currents) {
      const nodes = 'device' in c ? [c.device.on.d, c.device.on.s] : [c.element.from, c.element.to];
      inCircuit.set(currentId(c), { form: atomPoly(currentTermOf(c)), nodes });
    }
  for (const { at, line, on } of flat.devices) {
    const signs = signsOf(line.polarity, axesOf(levels.get(at.path)?.table));
    if (typeof signs === 'string') continue;
    for (const [q, [a, b]] of Object.entries(ENDS)) {
      const across = add(volt(on[a]), volt(on[b]), -1);
      const form = scale(across, q === 'vsb' ? signs.k : signs.m);
      inCircuit.set(`d:${at.path}${q}`, { form, nodes: [on[a], on[b]] });
    }
  }
  /** What a relation says of the circuit. It is empty where the relation only gives a value its number. */
  const lineOf = (relation: Relation): Poly | undefined => {
    const row = rowOf(relation);
    if (![...row.keys()].every((id) => id === '' || inCircuit.has(id))) return undefined;
    const line = replaced(row, (id) => inCircuit.get(id)?.form);
    return constantOf(line) === undefined ? line : new Map();
  };
  const joined = ({ name, key }: StatementPlace): string =>
    key === undefined ? name : joinProvide(name, key);
  const nameOf = (at: StatementPlace): string => withDots(joined(at));
  const others = all.statements.filter((r) => !isRequired(r)).map(lineOf);
  // A current that has a number stands in each statement as this number, so the transistor gets a line for it.
  const currents = flat.devices.flatMap(({ at }) => {
    const id = `d:${at.path}id`;
    const [number, { form } = {}] = [numberOf(id), inCircuit.get(id)];
    return form && number !== undefined ? [add(form, constPoly(number), -1)] : [];
  });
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
    return {
      ...{ path, name: left, line: lineOf(relation) },
      value,
      unit: right && unitOfRelation(doc, joined(relation.at!), right.expr),
      equals: isName ? withDots(right.expr.trim()) : undefined,
      nodes: relation.reads.flatMap((id) => inCircuit.get(id)?.nodes ?? []),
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
  });

  const sources = new Set(flat.levels.map(({ wire }) => wire));
  const sized: Omit<SizedCircuit, 'lines' | 'notBelow'> = {
    ...{ flat, currentOf, sizedOn, ohmsOrVolts },
    held: new Set([...sources, ...flat.toFind.map(({ wire }) => wire)]),
    reach: (w) => {
      const v = w === GROUND ? 0 : sources.has(w) ? numberOf(nodeId(w)) : undefined;
      return v === undefined ? undefined : [v, v];
    },
  };
  const voltageOf = (w: string): number | undefined => sized.reach(w)?.[0];
  const overSources = flat.elements.flatMap((e) => {
    const nodes = e.element.kind === 'I' && sourceNodes(flat, e, currentOf(e), voltageOf);
    return nodes ? [add(volt(nodes[0]), volt(nodes[1]), -1)] : [];
  });
  const opened = (
    entries: readonly RequiredEntry[],
    limitsBy: ProofLimits,
    { reach = sized.reach, notBelow = [] }: Partial<Pick<SizedCircuit, 'reach' | 'notBelow'>> = {},
  ): OpenVoltages | undefined => {
    if (isSimplified(circuit)) return undefined;
    const lines = [...others, ...currents, ...entries.map(({ line }) => line)].flatMap((x) =>
      x?.size ? [x] : [],
    );
    return openVoltages(
      { ...sized, lines, reach, notBelow: [...overSources, ...notBelow] },
      limitsBy,
    );
  };
  const alone = opened([], 'table');
  const { low, high } = alone?.range ?? { low: NaN, high: NaN };
  const isSet = (w: string): boolean => rules.get(w)?.rule === 'balanced';
  // The size of a transistor without a direct current says nothing about the others.
  const conducting = flat.devices.filter(({ at }) => inCircuit.has(`d:${at.path}id`));
  const unsized = new Map(
    conducting.flatMap((device) => {
      const [{ L, W }, { name, on }] = [sizedOn(device), device];
      return L > 0 && W !== undefined ? [] : [[name, [on.d, on.s].filter(isSet)] as const];
    }),
  );
  const isValued = (e: FlatElement): boolean =>
    (e.element.kind === 'I' ? currentOf(e) : ohmsOrVolts(e)) !== undefined;
  const isSized = !unsized.size && flat.elements.every(isValued);
  const isSizedByRequired: StatedCircuit['isSizedByRequired'] = (entries) => {
    if (isSized || !entries.length) return false;
    const isLeftOut = (r: Relation): boolean =>
      isRequired(r) &&
      entries.some(({ path, name }) => path === r.at!.sheet && name === nameOf(r.at!));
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
      return { input, line: scale(add(volt(wire), constPoly(end.value), -1), sign) };
    });
  });
  const nearest: StatedCircuit['nearest'] = ({ value, line }, others) => {
    const isVoltage = line && [...line.keys()].every((x) => x === '' || wires.includes(x));
    if (value === undefined || !isVoltage) return undefined;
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
      const open = opened(others, limitsBy, {
        notBelow: [...inRange, ...kept.map(({ line }) => line)],
      });
      return open?.canHaveOne(wires) === false && !open.isOpenAt(wires);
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
  const answers = new Map<string, boolean | undefined>();
  /** The output of a feedback loop at the two ends of its input (atEnds). */
  const outputsOf = ({ value = NaN, loop }: RequiredEntry, rest: readonly RequiredEntry[]) => {
    if (!loop) return undefined;
    const { input, output } = loop;
    const at = (v: number): OpenLoop[] => {
      const reach: SizedCircuit['reach'] = (w) => (w === input ? [v, v] : sized.reach(w));
      const open = opened(rest, 'table', { reach });
      const found = open?.given.has(output) ? open.pointsAlone([output]) : undefined;
      const [point, other] = found?.isAll ? found.points : [];
      return point && !other ? [{ input: v, output: point.get(output)!.at }] : [];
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
    const key = [limitsBy, ...entries.map(({ path, name }) => path + name), '', ...among].join();
    if (!answers.has(key)) {
      const open = opened(entries, limitsBy);
      const answer = open?.canHaveOne([...among]);
      // A node can lie outside the range that was tried.
      const isProof = answer !== false || !open?.isOpenAt([...among]);
      answers.set(key, isProof ? answer : undefined);
    }
    return answers.get(key);
  };
  return {
    required,
    unsized,
    isSized,
    isKnown: !others.includes(undefined) && isSized,
    isSizedByRequired,
    range: [low, high],
    isOpenAt: (nodes) => !!alone?.isOpenAt([...nodes]),
    canHaveOne,
    partsWithout: (entries, limitsBy) => {
      const without = [...rules.keys()].filter(
        (w) => isSet(w) && canHaveOne(entries, new Set([w]), limitsBy) === false,
      );
      const devices = flat.devices.flatMap((device) => {
        const [{ name, at, on }, { table, L }] = [device, sizedOn(device)];
        const isAmong = [on.d, on.g, on.s].some((w) => without.includes(w));
        return isAmong && table ? [[at.path, { device: name, table, L }] as const] : [];
      });
      return { nodes: without.map((w) => all.nodes.get(w)!), devices: new Map(devices) };
    },
    atEnds: (entry) => {
      // Without the loop, nothing says what the output is.
      const rest = required.filter((x) => x !== entry);
      if (!ends.has(entry)) ends.set(entry, outputsOf(entry, rest));
      return ends.get(entry);
    },
    nearest,
  };
}
