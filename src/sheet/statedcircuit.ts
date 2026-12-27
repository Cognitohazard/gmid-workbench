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
import type { OpenLoop } from './states';
import { GROUND, joinProvide, nodesOn, withDots } from './types';
import { unitOfRelation } from './units';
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
   *  `among` need it. Undefined where that is not known. */
  readonly canHaveOne: (
    entries: readonly RequiredEntry[],
    among?: ReadonlySet<string>,
  ) => boolean | undefined;
  /** The nodes that currents set the voltage of, in each part of the circuit that has no operating point with these
   *  of the entries. */
  readonly nodesWithout: (entries: readonly RequiredEntry[]) => readonly CircuitNode[];
  /** The output of a feedback loop without the loop, with the input at the lowest and at the highest voltage of
   *  the sources. Undefined where the circuit does not have exactly one operating point at each, and where the
   *  voltage to hold lies between the two, because they then don't show why the input can't give it. */
  readonly atEnds: (entry: RequiredEntry) => readonly [OpenLoop, OpenLoop] | undefined;
}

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
  const sized: Omit<SizedCircuit, 'lines' | 'ordered'> = {
    ...{ flat, currentOf, sizedOn, ohmsOrVolts },
    held: new Set([...sources, ...flat.toFind.map(({ wire }) => wire)]),
    reach: (w) => {
      const v = w === GROUND ? 0 : sources.has(w) ? numberOf(nodeId(w)) : undefined;
      return v === undefined ? undefined : [v, v];
    },
  };
  const voltageOf = (w: string): number | undefined => sized.reach(w)?.[0];
  const ordered = flat.elements.flatMap((e) => {
    const nodes = e.element.kind === 'I' && sourceNodes(flat, e, currentOf(e), voltageOf);
    return nodes ? [nodes] : [];
  });
  const opened = (
    entries: readonly RequiredEntry[],
    limitsBy: 'table' | 'with-error',
    reach = sized.reach,
  ): OpenVoltages | undefined => {
    if (isSimplified(circuit)) return undefined;
    const lines = [...others, ...currents, ...entries.map(({ line }) => line)].flatMap((x) =>
      x?.size ? [x] : [],
    );
    return openVoltages({ ...sized, ordered, lines, reach }, limitsBy);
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
  const answers = new Map<string, boolean | undefined>();
  /** The output of a feedback loop at the two ends of its input (atEnds). */
  const outputsOf = ({ value = NaN, loop }: RequiredEntry, rest: readonly RequiredEntry[]) => {
    if (!loop) return undefined;
    const { input, output } = loop;
    const at = (v: number): OpenLoop[] => {
      const open = opened(rest, 'table', (w) => (w === input ? [v, v] : sized.reach(w)));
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
  const canHaveOne: StatedCircuit['canHaveOne'] = (entries, among = new Set(wires)) => {
    const key = [...entries.map(({ path, name }) => path + name), '', ...among].join();
    if (!answers.has(key)) {
      const open = opened(entries, 'with-error');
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
    nodesWithout: (entries) =>
      [...rules.keys()]
        .filter((w) => isSet(w) && canHaveOne(entries, new Set([w])) === false)
        .map((w) => all.nodes.get(w)!),
    atEnds: (entry) => {
      // Without the loop, nothing says what the output is.
      const rest = required.filter((x) => x !== entry);
      if (!ends.has(entry)) ends.set(entry, outputsOf(entry, rest));
      return ends.get(entry);
    },
  };
}
