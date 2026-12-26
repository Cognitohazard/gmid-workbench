// A new sheet from a SPICE netlist. The sheet gets what the netlist states of the circuit: the
// transistors on their nodes with their lengths, the ties of its mirrors and pairs, the other
// components, and the test bench around it. What the designer decides stays open: the gm/ID of each
// transistor that no tie sizes, and each value that the netlist does not state.
//
// A test bench is the top level of a file that has sources and calls the circuit once. A source of it
// that holds a port of the circuit becomes the voltage of that port, and every other part becomes a
// component that belongs to the test bench. A source of the circuit becomes a voltage only where no
// other sheet can change it.
//
// Pure; zero DOM.

import {
  grouped,
  isSameRatio,
  isSupply,
  matchesOf,
  railsIn,
  type Part,
} from '@gmid/circuit-drawing';
import { CONSTANT_LABELS } from '../../constants';
import { fingerOfTables, fingerText, isSameFinger } from '../../finger';
import { amount, over, same, times } from '../../netlist/amount';
import { keyOf, spiceCircuit } from '../../netlist/circuit';
import {
  connectedParts,
  heldBySources,
  globalNodes,
  outerNodes,
  setsVoltage,
  type Note,
  type Terms,
} from '../../netlist/connected';
import { terminalName } from '../../netlist/otherpart';
import { definitionOf } from '../../netlist/parts';
import { probesJoined } from '../../netlist/probes';
import { readSpice } from '../../netlist/read';
import type {
  CircuitOther,
  CircuitQuestion,
  CircuitRemark,
  CircuitTransistor,
  PartLine,
  SpiceCircuit,
  SpiceCircuitSummary,
  SpiceFile,
  Statement,
} from '../../netlist/types';
import { unionFind } from '../nodes';
import { FINGER } from '../lines';
import { spiceModelFacts, type SpiceModelFacts } from '../spiceprocess';
import { GROUND, isConstantName, TERMINALS } from '../types';
import { biasSources } from './bias';
import { add } from './change';
import {
  FILE_VERSION,
  type Expression,
  type FileDesign,
  type FileElement,
  type FileParam,
  type FileSheet,
  type FileSized,
  type FileTransistor,
  type FileUnsupported,
} from './form';
import { heldAt } from './held';
import { legalName, nodeVoltage } from './names';
import { inputPairs } from './outside';
import { filled, inDesign, inSheet, type Pair } from './pair';
import { readSheet } from './read';
import { componentField, freeName } from './typed';

export interface FromNetlistOptions {
  /** The circuit to open, by its name in the file. Without it, the reader selects one. */
  circuit?: string;
  /** What is known of a model that the file does not define, as in `spiceCircuit`. The answer to a
   *  question comes back through it. */
  facts?: (model: string) => SpiceModelFacts | undefined;
  /** The table of a model, as the `device` of a transistor names it. Each transistor then has one. Without
   *  it, a transistor names its model, and only where its channel type has several. */
  device?: (model: string, type: 'n' | 'p') => string;
}

export interface FromNetlist {
  /** The sheet, and the design with the numbers of the netlist. Both are absent while a question is open, or
   *  where the text has no circuit. */
  pair?: Pair;
  /** The name of the circuit that the sheet is of, and every circuit that the text has. */
  circuit?: string;
  circuits: SpiceCircuitSummary[];
  questions: CircuitQuestion[];
  /** What the designer has to know about a line, and the lines that the reader cannot use. */
  notes: CircuitRemark[];
  unread: CircuitRemark[];
  /** What the netlist states for each transistor, by its name in the sheet, and the sheet does not
   *  take by itself: the model, and the width [m] and the number of the fingers of all its copies. */
  stated: Record<string, { model: string; W?: number; nf?: number }>;
  /** The models that the sheet sizes on tables of another finger width, as a warning. */
  otherFingers: OtherFingers[];
}

/** A new sheet asks for a small margin above V_DSAT. The designer can change it. */
const HEADROOM = { min: 0.05, kind: 'advisory' } as const;

/** The remarks in the order of their lines, each once. */
const inOrder = (remarks: readonly CircuitRemark[]): CircuitRemark[] =>
  [...new Map(remarks.map((r) => [`${r.line} ${r.reason}`, r])).values()].sort(
    (a, b) => a.line - b.line,
  );

/** A component on the nodes of the sheet, and whether it belongs to the test bench. It has a line where
 *  the netlist has one for it. */
interface Component extends Partial<Statement> {
  /** As the netlist names it. */
  name: string;
  kind: FileElement['kind'];
  between: [string, string];
  /** Of all its copies, in SI units. Absent where the netlist does not determine it. */
  value?: number;
  /** Present on a source of 0 V that is a wire. The sheet has a source there, because the wire joins
   *  two nodes that are apart in the circuit. */
  wire?: true;
  testbench: boolean;
}

/** A part that the sheet has no law for. */
interface Unknown extends Omit<CircuitOther, 'copies'> {
  testbench: boolean;
}

// ---------------------------------------------------------------------------------------------
// The circuit and its test bench
// ---------------------------------------------------------------------------------------------

/** A transistor with its two nodes of the channel in the order that the sheet reads. */
type Transistor = CircuitTransistor & { polarity: 'n' | 'p' };

/** The circuit with its test bench around it. The parts name each node by its key. */
interface Drawing {
  circuit: SpiceCircuit;
  transistors: Transistor[];
  /** The nodes that others can reach, without ground. */
  ports: string[];
  components: Component[];
  unknown: Unknown[];
  /** The name that the netlist gives each node, by its key: the circuit first, then the nodes that
   *  only the test bench has, whose keys are in `outside`. */
  names: Map<string, string>;
  outside: Set<string>;
}

/** The call of the circuit `name` in the test bench of the file, where the file has one. */
function benchCall(file: SpiceFile, name: string, note: Note): PartLine | undefined {
  const { root, circuits } = file;
  const circuit = root.inner.get(name.toLowerCase());
  if (!circuit || !root.parts.some((p) => /[VI]/.test(p.letter))) return undefined;
  const [call, ...more] = root.parts.filter(
    (p) => p.letter === 'X' && definitionOf(p.model!, root) === circuit,
  );
  if (!call) return undefined;
  const transistors = (of: string | undefined): number | undefined =>
    circuits.find((c) => (of === undefined ? c.top : c.name === of))?.transistors;
  if (more.length || transistors(undefined) !== transistors(circuit.name)) {
    note(call, `The test bench has more than one circuit, so the sheet has ${circuit.name} alone.`);
    return undefined;
  }
  // A call with a wrong number of nodes is among the unread lines.
  return call.nodes.length === circuit.ports.length ? call : undefined;
}

/** The parts of a circuit that are no transistors, as the sheet has them. */
function partsOf(
  { elements, others }: Pick<SpiceCircuit, 'elements' | 'others'>,
  testbench: boolean,
  note: Note,
): Pick<Drawing, 'components' | 'unknown'> {
  const components = elements.map((e): Component => {
    const { name, kind, between, line, text } = e;
    if (kind === 'L' || (kind === 'R' && e.value?.value === 0)) {
      note(e, `${name} is a wire at DC, so the sheet has a source of 0 V in its place.`);
      return { name, kind: 'V', between, value: 0, wire: true, testbench, line, text };
    }
    const [one, copies] = [e.value?.value, kind === 'V' ? 1 : e.copies.value];
    const value =
      one === undefined || copies === undefined
        ? {}
        : { value: rounded(kind === 'R' ? one / copies : one * copies) };
    return { name, kind, between, ...value, testbench, line, text };
  });
  return { components, unknown: others.map((o) => ({ ...o, testbench })) };
}

/** The circuit `name` of a file, with its test bench where the file has one. */
function drawingOf(
  file: SpiceFile,
  name: string,
  facts: (model: string) => SpiceModelFacts | undefined,
  note: Note,
): Drawing {
  const call = benchCall(file, name, note);
  const circuit = spiceCircuit(file, name, facts, call)!;
  const at = probesJoined(circuit).keyOf;
  const { transistors, ...inside } = connectedParts(circuit, at, note);
  const { components, unknown } = partsOf(inside, false, note);
  const drawing: Drawing = {
    circuit: {
      ...circuit,
      nodes: circuit.nodes.filter((n) => at(n.key) === n.key),
    },
    // No sheet is made while a question about a channel type is open.
    transistors: transistors as Transistor[],
    unknown,
    ports: outerNodes(circuit, file, at),
    components,
    names: new Map(circuit.nodes.map((n) => [n.key, n.name])),
    outside: new Set(),
  };
  if (!call) return drawing;

  const whole = spiceCircuit(file, file.root.name, facts)!;
  const isAround = (p: { name: string }): boolean => !p.name.startsWith(`${call.name}.`);
  const around: SpiceCircuit = {
    ...whole,
    transistors: [],
    elements: whole.elements.filter(isAround),
    others: whole.others.filter(isAround),
  };
  const benchAt = probesJoined(around).keyOf;
  const { names, outside } = drawing;
  /** The node of the circuit that a node of the test bench is. */
  const global = globalNodes(circuit, file);
  const onto = new Map([['0', '0'], ...global.map((k) => [benchAt(k), at(k)] as const)]);
  // Two ports on one node of the test bench stay two ports, with a wire between them. What the test
  // bench has there goes to the port with its name, or else to one that is not only an input. A
  // port that the circuit joins to ground puts the node of the test bench at ground.
  const joins = grouped(
    circuit.ports.map((port, i) => ({ key: at(port), outer: benchAt(keyOf(call.nodes[i])) })),
    ({ outer }) => outer,
  );
  const carries = (key: string): boolean =>
    drawing.transistors.some((t) => t.nodes.d === key || t.nodes.s === key) ||
    drawing.components.some((e) => e.between.includes(key));
  const nameAt = (key: string): string => (key === '0' ? GROUND : names.get(key)!);
  for (const [outer, joined] of joins) {
    const keys = [...new Set(joined.map((j) => j.key))];
    const main =
      onto.get(outer) ??
      ['0', outer].find((k) => keys.includes(k)) ??
      keys.find(carries) ??
      keys[0];
    onto.set(outer, main);
    for (const key of keys.filter((k) => k !== main))
      drawing.components.push({
        name: `V_${nameAt(key)}_${nameAt(main)}`,
        kind: 'V',
        between: [key, main],
        value: 0,
        wire: true,
        testbench: true,
      });
  }
  // The test bench can use a name that the circuit uses inside, and then they are two nodes.
  const to = (key: string): string => {
    const outer = benchAt(key);
    const known = onto.get(outer);
    if (known !== undefined) return known;
    const own = `${outer} outside`;
    outside.add(own);
    names.set(own, whole.nodes.find((n) => n.key === outer)!.name);
    return own;
  };
  const parts = partsOf(connectedParts(around, to, note), true, note);
  const own = new Set(file.root.parts.map((p) => p.line));
  return {
    ...drawing,
    components: [...drawing.components, ...parts.components],
    unknown: [...drawing.unknown, ...parts.unknown],
    circuit: {
      ...drawing.circuit,
      notes: [...circuit.notes, ...whole.notes.filter((n) => own.has(n.line))],
      unread: inOrder([...circuit.unread, ...whole.unread]),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The voltages that sources hold
// ---------------------------------------------------------------------------------------------

/** The terms that a voltage adds up. A source of 0 V adds nothing, so it is there only where it is the one
 *  that the designer can change. */
function adding(terms: Terms<Component>): Terms<Component> {
  const added = terms.filter(({ source }) => source.value !== 0);
  return added.length ? added : terms.filter(({ source }) => !source.wire).slice(-1);
}

/** The sum of some terms as an expression. */
const sumOf = (terms: Terms<Component>, nameOf: (source: Component) => string): string =>
  terms
    .map(({ sign, source }) => `${sign < 0 ? '- ' : '+ '}${nameOf(source)}`)
    .join(' ')
    .replace(/^\+ /, '')
    .replace(/^- /, '-');

// ---------------------------------------------------------------------------------------------
// The transistors
// ---------------------------------------------------------------------------------------------

/** What sizes a transistor: `of` is the one that it is tied to, and `times` its width over the width
 *  of that one. */
interface Tie {
  of: Transistor;
  times: number;
}

/** Whether a transistor never carries a current, because its gate or its drain is at its source. It
 *  has no gm/ID. */
const isOff = ({ nodes }: Transistor): boolean => nodes.g === nodes.s || nodes.d === nodes.s;

/** The transistors and then the components, as the rules for matched transistors read them. */
function wiringOf(transistors: readonly Transistor[], components: readonly Component[]): Part[] {
  const node = (key: string): string => (key === '0' ? GROUND : key);
  return [
    ...transistors.map(({ name, polarity, nodes: { d, g, s, b } }) => ({
      ...{ name, kind: polarity },
      ...{ d: node(d), g: node(g), s: node(s), b: node(b) },
    })),
    ...components.map(({ name, kind, between: [from, to] }) => ({
      ...{ name, kind },
      between: [node(from), node(to)] as const,
    })),
  ];
}

/**
 * The ties of the mirrors and the pairs. A mirror is tied to its diode, or else to its smallest
 * transistor, and the second side of a pair to the first. `lead` gives the transistor at the start of
 * the ties of each one, whose length they all have. The components tell which transistors make a pair.
 */
function tiesOf(
  transistors: readonly Transistor[],
  components: readonly Component[],
  isRail: (node: string) => boolean,
): { ties: Map<Transistor, Tie>; lead: (t: Transistor) => Transistor } {
  const widths = new Map(transistors.map((t) => [t, times(amount(t.W), amount(t.copies))]));
  const ratio = (x: Transistor, y: Transistor): number | undefined => {
    if (!same(amount(x.L), amount(y.L))) return undefined;
    if (x.model.toLowerCase() !== y.model.toLowerCase()) return undefined;
    const r = over(widths.get(y), widths.get(x));
    return r && !r.unit && r.n > 0 && Number.isFinite(r.n) ? r.n : undefined;
  };
  const ties = new Map<Transistor, Tie>();
  const lead = (t: Transistor): Transistor => {
    const tie = ties.get(t);
    return tie ? lead(tie.of) : t;
  };
  const tie = (t: Transistor, of: Transistor): void => {
    const r = ratio(of, t);
    if (r === undefined) return;
    const whole = Math.round(r);
    ties.set(t, { of, times: isSameRatio(r, whole) ? whole : Number(r.toPrecision(6)) });
  };

  const matches = matchesOf(wiringOf(transistors, components), isRail, (a, b) => {
    const [x, y] = [transistors[a], transistors[b]];
    if (x && y) return ratio(x, y);
    const [p, q] = [a, b].map((i) => components[i - transistors.length]);
    return p.value !== undefined && p.value === q.value ? 1 : undefined;
  });
  const smallest = (group: readonly Transistor[]): Transistor | undefined =>
    group.reduce<Transistor | undefined>((x, y) => {
      const r = x && ratio(x, y)!;
      return r !== undefined && (r > 1 || isSameRatio(r, 1)) ? x : y;
    }, undefined);
  // A transistor can stand in a mirror and on another one, and then the two are one group.
  const { find, union } = unionFind();
  const mirrors = matches.filter((m) => m.kind === 'mirror');
  for (const { a, b } of mirrors) union(String(a), String(b));
  const mirrored = new Set(mirrors.flatMap((m) => [m.a, m.b]));
  const groups = grouped(
    [...mirrored].sort((a, b) => a - b),
    (i) => find(String(i)),
  );
  for (const members of groups.values()) {
    const group = members.map((i) => transistors[i]);
    const first = smallest(group.filter((t) => t.nodes.g === t.nodes.d)) ?? smallest(group)!;
    for (const t of group) if (t !== first) tie(t, first);
  }
  for (const { kind, a, b } of matches) {
    const [x, y] = [transistors[a], transistors[b]];
    if (kind !== 'pair' || lead(x) === lead(y)) continue;
    if (!ties.has(y)) tie(y, x);
    else if (!ties.has(x)) tie(x, y);
    else tie(lead(y), lead(x));
  }
  return { ties, lead };
}

// ---------------------------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------------------------

/** The name of a part without the X that calls its model, so `X1.XM3` is `X1_M3`. */
function partName(name: string, letter: string): string {
  const path = name.split('.');
  const own = path.pop()!;
  const bare = own.toUpperCase().startsWith(`X${letter}`) ? own.slice(1) : own;
  return legalName([...path, bare].join('.'), letter);
}

/** A number without the last digits, which the arithmetic of the units leaves behind. */
const rounded = (x: number): number => Number(x.toPrecision(12));

/** The names of the parts and the nodes in the sheet, and the numbers of the netlist as they are asked for. */
interface Names {
  nameOf: (part: Transistor | Component | Unknown) => string;
  node: (key: string) => string;
  /** Gives the design a number at an address. Without a value the number is open. */
  give: (address: string, value: number | undefined) => void;
  /** Gives a source a value with its name, which the sheet then reads, and gives the name. */
  keep: (source: Component) => string;
  params: () => FileParam[];
  values: () => Readonly<Record<string, number>>;
}

/** The circuit chooses its names before the test bench, so it keeps those of the netlist. A name that is
 *  not free gets a number, and a note says so. */
function namesOf(
  { circuit, transistors, ports, components, unknown, outside, names }: Drawing,
  note: Note,
): Names {
  /** The name for something that the netlist calls `written`, first at the line `at`. */
  const nameFor = (
    what: 'node' | 'part',
    written: string,
    at: Partial<Statement> | undefined,
    wanted: string,
    testbench: boolean,
    taken: Set<string>,
  ): string => {
    const own = testbench && taken.has(wanted) ? `${wanted}_tb` : wanted;
    const name = freeName(own, taken);
    taken.add(name);
    const { line, text } = at ?? {};
    if (name !== own && line !== undefined && text !== undefined) {
      const it = what === 'node' ? `Node ${written}` : written;
      const constant = CONSTANT_LABELS[own]?.replace(/^(?=\w)/, 'the ');
      const why = isConstantName(own)
        ? `${own} means ${constant} in an equation`
        : `another ${what} has the name ${own}`;
      note({ line, text }, `${it} is ${name} in the sheet, because ${why}.`);
    }
    return name;
  };
  const taken = new Set<string>();
  const parts = new Map<object, string>();
  const addPart = (p: Transistor | Component | Unknown, letter: string, testbench: boolean): void =>
    void parts.set(p, nameFor('part', p.name, p, partName(p.name, letter), testbench, taken));
  for (const t of transistors) addPart(t, 'M', false);
  for (const testbench of [false, true])
    for (const p of [...components, ...unknown])
      if (p.testbench === testbench) addPart(p, p.kind, testbench);
  const takenNodes = new Set([GROUND]);
  const nodes = new Map([['0', GROUND]]);
  /** The first part on a node. */
  const partAt = (key: string): Partial<Statement> | undefined =>
    [...transistors, ...components, ...unknown].find((p) =>
      ('between' in p ? p.between : Object.values(p.nodes)).includes(key),
    );
  for (const key of new Set([...ports, ...circuit.nodes.map((n) => n.key), ...outside])) {
    if (key === '0') continue;
    const written = names.get(key)!;
    const wanted = legalName(written, 'n');
    nodes.set(key, nameFor('node', written, partAt(key), wanted, outside.has(key), takenNodes));
  }

  const params = new Map<string, FileParam>();
  const values: Record<string, number> = {};
  const give: Names['give'] = (address, value) => {
    if (value !== undefined) values[address] = value;
  };
  return {
    nameOf: (part) => parts.get(part)!,
    node: (key) => nodes.get(key)!,
    give,
    keep: (source) => {
      // Someone gives the sources of a top level, as those of a test bench.
      const field = componentField({ ...source, name: parts.get(source)! });
      params.set(field.name, { ...field, owner: 'spec' } as FileParam);
      give(field.name, source.value);
      return field.name;
    },
    params: () => [...params.values()],
    values: () => values,
  };
}

const markOf = (p: { testbench: boolean }): { testbench?: true } =>
  p.testbench ? { testbench: true } : {};

/**
 * The voltages and the components. A source of the test bench that holds a port is the voltage of that
 * port. One that holds a node of the test bench stays a component, because a voltage does not say
 * that it belongs there. `references` are the nodes at 0 V.
 */
function componentsOf(
  { circuit, ports, components, unknown, outside }: Drawing,
  { nameOf, node, give, keep }: Names,
  references: readonly string[],
): { imposed: Record<string, Expression | null>; elements: (FileElement | FileUnsupported)[] } {
  // A sheet that uses this one sets the voltages of its ports, and drops those that stand here. So a
  // source of the circuit is a voltage only at an inner node, and only where its other end is not at
  // a port. Elsewhere it stays a component.
  const inside = setsVoltage(circuit, ports);
  const { held, rest } = heldBySources(
    components,
    references,
    ({ testbench }, from, to) => testbench || inside(from, to),
  );
  const parts = components.filter((e) => e.kind !== 'V' || rest.has(e));
  const met = new Set([...parts.flatMap((e) => e.between), ...unknown.flatMap((o) => o.nodes)]);
  const sums = [...new Set([...ports, ...held.keys()])].flatMap((key) => {
    const terms = held.get(key);
    if (!terms || key === '0' || (outside.has(key) && !met.has(key))) return [];
    return [{ key, last: terms.at(-1)?.source, terms: adding(terms) }];
  });
  const uses = new Map<Component, number>();
  for (const { source } of sums.flatMap(({ terms }) => terms))
    uses.set(source, (uses.get(source) ?? 0) + 1);
  /** What the sheet says of a voltage. A number of one source stands in the design. Sources that add up, or
   *  that hold several nodes, have names in the sheet. */
  const voltage = (terms: Terms<Component>, address: string): string | undefined => {
    const [only] = terms;
    if (terms.length > 1 || (only && uses.get(only.source)! > 1)) return sumOf(terms, keep);
    // Without a source that adds a voltage, the node is at 0 V.
    const { sign, value } = only
      ? { sign: only.sign, value: only.source.value }
      : { sign: 1, value: 0 };
    give(address, value && sign * value);
    return undefined;
  };
  const imposed: Record<string, Expression | null> = {};
  const holders: FileElement[] = [];
  for (const { key, last, terms } of sums) {
    const at = node(key);
    if (!outside.has(key)) imposed[at] = voltage(terms, nodeVoltage(at)) ?? null;
    else {
      const name = nameOf(last!);
      const value = voltage(terms, `${name}.value`);
      const by = value === undefined ? {} : { value };
      const between: FileElement['between'] = [at, GROUND];
      holders.push({ name, kind: 'V', between, ...by, testbench: true });
    }
  }
  const elements = [
    ...parts.map((e): FileElement => {
      const name = nameOf(e);
      // Someone gives the sources of a top level, as those of a test bench.
      const isGiven = circuit.top && /[VI]/.test(e.kind) && !e.testbench && !e.wire;
      if (!isGiven) give(`${name}.value`, e.wire ? 0 : e.value);
      return {
        ...{ name, kind: e.kind },
        between: [node(e.between[0]), node(e.between[1])],
        ...(isGiven ? { value: keep(e) } : {}),
        ...markOf(e),
      };
    }),
    ...holders,
    ...unknown.map((o): FileUnsupported => ({
      name: nameOf(o),
      kind: 'unsupported',
      nodes: Object.fromEntries(
        o.nodes.map((k, i) => [o.ports?.[i] ?? terminalName(o.kind, i), node(k)]),
      ),
      ...(o.model ? { model: o.model } : {}),
      ...markOf(o),
    })),
  ];
  return { imposed, elements };
}

/** The width [m] of one finger of a transistor, where the netlist determines it. */
const fingerIn = ({ W, fingers }: Transistor): number | undefined =>
  W?.value !== undefined && fingers.value !== undefined && fingers.value > 0
    ? rounded(W.value / fingers.value)
    : undefined;

/** The finger width of each transistor for which the sheet can have it: the netlist states it. Where the
 *  finger widths of the tables of its model are known (`loaded`), it is that of the tables that describe it. */
function fingersIn(
  transistors: readonly Transistor[],
  loaded: (model: string) => readonly number[] | undefined,
): ReadonlyMap<Transistor, number> {
  const found = new Map<Transistor, number>();
  for (const t of transistors) {
    const [width, tables] = [fingerIn(t), loaded(t.model)];
    if (width === undefined) continue;
    const nf = t.fingers.value! * (t.copies.value ?? 1);
    const own = tables ? fingerOfTables(width * nf, nf, tables) : width;
    if (own !== undefined) found.set(t, own);
  }
  return found;
}

/** A model whose fingers in the netlist are of other widths [m] than those of its tables, the narrowest
 *  first. `tables` is empty where it has none. */
export interface OtherFingers {
  readonly model: string;
  readonly netlist: readonly number[];
  readonly tables: readonly number[];
}

/**
 * The models with a transistor that is sized on a table of another finger width than the netlist draws. The
 * sheet states no finger width for it. `loaded` gives the finger widths of the tables of a transistor, where
 * they are known.
 */
export function otherFingers(
  { Wf, transistors = [] }: FileSheet,
  stated: FromNetlist['stated'],
  loaded: (transistor: FileTransistor, model: string) => readonly number[] | undefined,
): OtherFingers[] {
  const found = new Map<string, OtherFingers>();
  for (const t of transistors) {
    const { model, W, nf } = stated[t.name] ?? {};
    if (!model || !W || !nf || Wf !== undefined || ('Wf' in t && t.Wf !== undefined)) continue;
    const width = rounded(W / nf);
    const tables = loaded(t, model);
    if (!tables || fingerOfTables(W, nf, tables) !== undefined) continue;
    const { netlist = [] } = found.get(model.toLowerCase()) ?? {};
    const all = [...new Set([...netlist, width])].sort((a, b) => a - b);
    found.set(model.toLowerCase(), { model, netlist: all, tables });
  }
  return [...found.values()];
}

/** What the finger widths are, and how the sheet and the netlist become one design. */
export function otherFingersText({ netlist, tables }: OtherFingers): string {
  const text = (widths: readonly number[], word = 'and'): string =>
    widths.length > 2
      ? `${fingerText(widths[0])} to ${fingerText(widths.at(-1)!)}`
      : widths.map(fingerText).join(` ${word} `);
  const load = `Load tables for fingers of ${text(netlist)}`;
  return tables.length
    ? `${text(netlist)} in the netlist, ${text(tables)} in its tables. ` +
        `${load}, or draw fingers of about ${text(tables, 'or')}.`
    : `${text(netlist)} in the netlist, and it has no table. ${load}.`;
}

/** The transistors with their ties, and what the netlist states beside these. The numbers go to the design. */
function transistorsIn(
  { transistors, ports, components }: Drawing,
  { nameOf, node, give }: Names,
  references: readonly string[],
  device: FromNetlistOptions['device'],
  fingers: ReadonlyMap<Transistor, number>,
): Pick<FileDesign, 'Wf' | 'tables'> & { sized: FileSized[]; stated: FromNetlist['stated'] } {
  const active = transistors.filter((t) => !isOff(t));
  const supplies = [...references, ...ports.filter((key) => isSupply(key, active))];
  const { held, rest } = heldBySources(components, supplies, () => true);
  // A source holds an input of a pair too. Direct current passes a rail, and none passes an input.
  const takesCurrent = (key: string): boolean =>
    active.some(({ nodes: { d, s, b } }) => [d, s, b].includes(key)) ||
    components.some(({ kind, between }) => !/^[VC]$/.test(kind) && between.includes(key));
  // A source that only sets a voltage is no part of the wiring, and its node is a port.
  const wired = components.filter((e) => e.kind !== 'V' || rest.has(e));
  const outer = [...ports, ...held.keys()];
  const isSupplied = railsIn({ parts: wiringOf(active, wired), ports: outer });
  const isRail = (key: string): boolean =>
    isSupplied(key) || (held.has(key) && (references.includes(key) || takesCurrent(key)));
  const { ties, lead } = tiesOf(active, components, isRail);
  /** What the sheet says of a size that a transistor has from another one, or from itself. A number of its
   *  own goes to the design. */
  const size = (
    quantity: 'L' | 'W' | typeof FINGER,
    t: Transistor,
    from: Transistor,
    value: number | undefined,
  ): Partial<FileSized> => {
    const address = `${nameOf(from)}.${quantity}`;
    if (t !== from) return { [quantity]: address };
    give(address, value === undefined ? undefined : rounded(value));
    return {};
  };
  // One finger width of all transistors is that of the sheet. Otherwise the transistors that a tie joins
  // share the one of the first, and one that differs has its own.
  const [first] = transistors;
  const isOfSheet = transistors.every(
    (t) => fingers.has(t) && isSameFinger(fingers.get(t)!, fingers.get(first)!),
  );
  const fingerOf = (t: Transistor): Partial<FileSized> => {
    const width = fingers.get(t);
    if (isOfSheet || width === undefined) return {};
    const start = lead(t);
    const shared = fingers.get(start);
    const isShared = shared !== undefined && isSameFinger(shared, width);
    return size(FINGER, t, isShared ? start : t, width);
  };
  const models = new Map(transistors.map((t) => [t.model.toLowerCase(), t.polarity]));
  const deviceOf = (t: Transistor): string | undefined => {
    if (device) return device(t.model, t.polarity);
    const isOnly = [...models.values()].filter((type) => type === t.polarity).length === 1;
    return isOnly ? undefined : t.model;
  };

  const stated: FromNetlist['stated'] = {};
  const tables: Record<string, string> = {};
  const sized = transistors.map((t): FileSized => {
    const name = nameOf(t);
    const [one, copies] = [t.W?.value, t.copies.value];
    const W = one === undefined || copies === undefined ? undefined : rounded(one * copies);
    const nf = t.fingers.value === undefined || !copies ? undefined : t.fingers.value * copies;
    stated[name] = {
      model: t.model,
      ...(W !== undefined ? { W } : {}),
      ...(nf !== undefined ? { nf } : {}),
    };
    const [tie, table] = [ties.get(t), deviceOf(t)];
    if (table !== undefined) tables[name] = table;
    const times = tie && tie.times !== 1 ? `${tie.times}*` : '';
    return {
      name,
      type: t.polarity,
      ...Object.fromEntries(TERMINALS.map((k) => [k, node(t.nodes[k])])),
      ...size('L', t, tie?.of ?? t, t.L?.value),
      ...fingerOf(t),
      ...(tie ? { W: `${times}${nameOf(tie.of)}.W` } : {}),
      // No gm/ID can size a transistor without a current, so it takes the width of the netlist.
      ...(isOff(t) ? { region: 'none', ...size('W', t, t, W) } : {}),
    };
  });
  const Wf = isOfSheet && first ? fingers.get(first) : undefined;
  return { sized, stated, tables, ...(Wf === undefined ? {} : { Wf }) };
}

/** The sheet with a current source of the test bench at each port that waits for a bias current. A
 *  designer has a current there, and its value is left to set. */
function withBiasSources(pair: Pair): Pair {
  const { lines } = readSheet(pair.sheet, pair.design);
  let next = pair;
  for (const source of lines ? biasSources(pair.sheet, lines) : []) {
    const change = add(next, 'elements', source);
    if ('pair' in change) next = change.pair;
  }
  return next;
}

/** The sheet in which one input of a differential pair takes the voltage of the other one where the netlist
 *  has two sources with the same number. A designer then moves both inputs together. */
function withInputsTied(pair: Pair): Pair {
  const { lines } = readSheet(pair.sheet, pair.design);
  let next = pair;
  for (const [first, second] of lines ? inputPairs(lines) : []) {
    const { value } = heldAt(next.design, nodeVoltage(first));
    if (value === undefined || value !== heldAt(next.design, nodeVoltage(second)).value) continue;
    next = inDesign(
      inSheet(next, ['imposed', second], nodeVoltage(first)),
      nodeVoltage(second),
      {},
    );
  }
  return next;
}

/** The new sheet of a circuit without open questions. */
function sheetOf(
  drawing: Drawing,
  note: Note,
  { facts = spiceModelFacts, device }: FromNetlistOptions,
): Required<Pick<FromNetlist, 'pair' | 'stated' | 'otherFingers'>> {
  const { circuit, transistors, ports, components, unknown } = drawing;
  const names = namesOf(drawing, note);

  // Where nothing is at ground, the reference is the node of the n-channel wells.
  const references = ['0'];
  const nodes = [
    ...circuit.nodes.map((n) => n.key),
    ...components.flatMap((e) => e.between),
    ...unknown.flatMap((o) => o.nodes),
  ];
  const nTypes = transistors.filter((t) => t.polarity === 'n');
  const [well, ...others] = new Set(nTypes.map((t) => t.nodes.b));
  if (!nodes.includes('0') && !others.length && ports.includes(well)) {
    references.push(well);
    note(nTypes[0], `No node is at ground, so the sheet takes ${names.node(well)} as 0 V.`);
  }
  const { imposed, elements } = componentsOf(drawing, names, references);
  const loaded = (model: string) => facts(model)?.fingers;
  const fingers = fingersIn(transistors, loaded);
  const {
    sized,
    stated,
    Wf,
    tables = {},
  } = transistorsIn(drawing, names, references, device, fingers);

  const params = names.params();
  const title = circuit.name || 'Circuit';
  const sheet: FileSheet = {
    ...{ formatVersion: FILE_VERSION, title },
    ...(params.length ? { params } : {}),
    ...(ports.length ? { ports: ports.map(names.node) } : {}),
    ...(Object.keys(imposed).length ? { imposed } : {}),
    ...(sized.length ? { transistors: sized } : {}),
    ...(elements.length ? { elements } : {}),
    checks: [],
  };
  const values = names.values();
  const design: FileDesign = {
    ...{ formatVersion: FILE_VERSION, title, sheet: title },
    ...(Object.keys(values).length ? { values } : {}),
    ...(Object.keys(tables).length ? { tables } : {}),
    ...(Wf === undefined ? {} : { Wf }),
    headroom: HEADROOM,
  };
  const pair = withInputsTied(withBiasSources({ sheet, design }));
  return {
    pair,
    stated,
    otherFingers: otherFingers(filled(pair), stated, (_, model) => loaded(model)),
  };
}

/** A new sheet from the text of a SPICE netlist, with everything that the designer has to know of it. */
export function sheetFromNetlist(text: string, options: FromNetlistOptions = {}): FromNetlist {
  const { facts = spiceModelFacts } = options;
  const read = readSpice(text);
  const { circuits, unread } = read;
  const name = options.circuit ?? read.proposed;
  const none = { stated: {}, otherFingers: [] };
  if (name === undefined || !circuits.some((c) => c.name.toLowerCase() === name.toLowerCase()))
    return { circuits, questions: [], notes: [], unread, ...none };

  const notes: CircuitRemark[] = [];
  const note: Note = ({ line, text }, reason) => void notes.push({ line, text, reason });
  const drawing = drawingOf(read, name, facts, note);
  const { circuit } = drawing;
  const opened = {
    circuit: circuit.name,
    circuits,
    questions: circuit.questions,
    unread: circuit.unread,
  };
  const made = circuit.questions.length ? none : sheetOf(drawing, note, options);
  return { ...opened, ...made, notes: inOrder([...circuit.notes, ...notes]) };
}
