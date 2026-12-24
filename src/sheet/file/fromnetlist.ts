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

import { grouped, isSupply, matchesOf } from '@gmid/circuit-drawing';
import { CONSTANT_LABELS } from '../../constants';
import { amount, over, same, times } from '../../netlist/amount';
import { isGlobalNode, keyOf, spiceCircuit } from '../../netlist/circuit';
import { definitionOf } from '../../netlist/parts';
import { isProbe, probesJoined } from '../../netlist/probes';
import { readSpice } from '../../netlist/read';
import type {
  CircuitElement,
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
import { spiceModelFacts, type SpiceModelFacts } from '../spiceprocess';
import { GROUND, isConstantName, TERMINALS } from '../types';
import { biasSources } from './bias';
import { add } from './change';
import {
  FILE_VERSION,
  type Expression,
  type FileElement,
  type FileParam,
  type FileSheet,
  type FileSized,
  type FileUnsupported,
} from './form';
import { readSheet } from './read';
import { componentField, freeName, namedValue, quantityField, type Field } from './typed';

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
  /** Absent while a question is open, or where the text has no circuit. */
  file?: FileSheet;
  /** The name of the circuit that the sheet is of, and every circuit that the text has. */
  circuit?: string;
  circuits: SpiceCircuitSummary[];
  questions: CircuitQuestion[];
  /** What the designer has to know about a line, and the lines that the reader cannot use. */
  notes: CircuitRemark[];
  unread: CircuitRemark[];
  /** What the netlist states for each transistor, by its name in the sheet, and the sheet does not
   *  take by itself: the model, and the width of all its copies [m]. */
  stated: Record<string, { model: string; W?: number }>;
}

/** A new sheet asks for a small margin above V_DSAT. The designer can change it. */
const HEADROOM = { min: 0.05, kind: 'advisory' } as const;

/** The terminals of the parts that the sheet has no law for, in the order of a SPICE line. */
const TERMINALS_OF: Readonly<Record<string, readonly string[]>> = {
  D: ['anode', 'cathode'],
  Q: ['c', 'b', 'e', 's'],
  J: ['d', 'g', 's'],
  Z: ['d', 'g', 's'],
};

type Note = (part: Statement, reason: string) => void;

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

/** Whether a part has zero copies, and a note that says so. */
function isAbsent(part: CircuitTransistor | CircuitElement | CircuitOther, note: Note): boolean {
  if (part.copies.value !== 0) return false;
  note(part, `${part.name} has zero copies, so the sheet leaves it out.`);
  return true;
}

/** The parts of a circuit that are no transistors, on the nodes that `to` gives. A current probe is
 *  left out, because its two nodes are one. */
function partsOf(
  circuit: SpiceCircuit,
  testbench: boolean,
  to: (key: string) => string,
  note: Note,
): Pick<Drawing, 'components' | 'unknown'> {
  const components = circuit.elements.flatMap((e): Component[] => {
    const { name, kind, line, text } = e;
    const between: Component['between'] = [to(e.between[0]), to(e.between[1])];
    if (isProbe(e) || isAbsent(e, note)) return [];
    if (between[0] === between[1]) {
      note(e, `${name} has both ends on one node, so the sheet leaves it out.`);
      return [];
    }
    if (kind === 'L' || (kind === 'R' && e.value?.value === 0)) {
      note(e, `${name} is a wire at DC, so the sheet has a source of 0 V in its place.`);
      return [{ name, kind: 'V', between, value: 0, wire: true, testbench, line, text }];
    }
    const [one, copies] = [e.value?.value, kind === 'V' ? 1 : e.copies.value];
    const value =
      one === undefined || copies === undefined
        ? {}
        : { value: rounded(kind === 'R' ? one / copies : one * copies) };
    return [{ name, kind, between, ...value, testbench, line, text }];
  });
  const unknown = circuit.others
    .filter((o) => !isAbsent(o, note))
    .map((o) => ({ ...o, nodes: o.nodes.map(to), testbench }));
  return { components, unknown };
}

/** The transistors of a circuit on the nodes that `at` gives. */
function transistorsOf(
  circuit: SpiceCircuit,
  at: (key: string) => string,
  note: Note,
): Transistor[] {
  return circuit.transistors.flatMap((t): Transistor[] => {
    const [d, g, s, b] = TERMINALS.map((k) => at(t.nodes[k]));
    const { name } = t;
    const polarity = t.polarity!;
    if (isAbsent(t, note)) return [];
    if (d === s && g === s) {
      note(t, `${name} has its drain, gate and source on one node, so the sheet leaves it out.`);
      return [];
    }
    if (d === s) note(t, `${name} has its drain and its source on one node, so it is a capacitor.`);
    else if (d === b) {
      note(
        t,
        `${name} has its drain at its body, so the sheet exchanges its drain and its source.`,
      );
      return [{ ...t, polarity, nodes: { d: s, g, s: d, b } }];
    }
    return [{ ...t, polarity, nodes: { d, g, s, b } }];
  });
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
  // A global node is a port too, because another sheet reaches a node of this one only at a port.
  const global = circuit.nodes.map((n) => n.key).filter((k) => isGlobalNode(k, file));
  const inside = partsOf(circuit, false, at, note);
  const drawing: Drawing = {
    circuit: {
      ...circuit,
      nodes: circuit.nodes.filter((n) => at(n.key) === n.key),
    },
    transistors: transistorsOf(circuit, at, note),
    unknown: inside.unknown,
    ports: [...new Set([...circuit.ports, ...global].map(at))].filter((k) => k !== '0'),
    components: inside.components,
    names: new Map(circuit.nodes.map((n) => [n.key, n.name])),
    outside: new Set(),
  };
  if (!call) return drawing;

  const whole = spiceCircuit(file, file.root.name, facts)!;
  const isAround = (p: { name: string }): boolean => !p.name.startsWith(`${call.name}.`);
  const around: SpiceCircuit = {
    ...whole,
    elements: whole.elements.filter(isAround),
    others: whole.others.filter(isAround),
  };
  const benchAt = probesJoined(around).keyOf;
  const { names, outside } = drawing;
  /** The node of the circuit that a node of the test bench is. */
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
  const parts = partsOf(around, true, to, note);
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

/** A voltage as a sum of sources, each with its sign. */
type Terms = readonly { sign: 1 | -1; source: Component }[];

/** The voltage of every node that a chain of voltage sources joins to one of the `references`, and the
 *  sources that no such chain uses. `follows` tells whether a chain goes through a source, from one of
 *  its nodes to the other. */
function heldBySources(
  components: readonly Component[],
  references: readonly string[],
  follows: (source: Component, from: string, to: string) => boolean,
): {
  held: Map<string, Terms>;
  rest: Set<Component>;
} {
  const sources = components.filter((e) => e.kind === 'V');
  const rest = new Set(sources);
  const held = new Map<string, Terms>(references.map((key) => [key, []]));
  // The map grows while the loop runs, so a chain is followed to its end.
  for (const [node, terms] of held)
    for (const source of sources) {
      const [from, to] = source.between;
      const [next, sign] = from === node ? ([to, -1] as const) : ([from, 1] as const);
      if ((from !== node && to !== node) || held.has(next)) continue;
      if (!follows(source, node, next)) continue;
      held.set(next, [...terms, { sign, source }]);
      rest.delete(source);
    }
  return { held, rest };
}

/** The voltage that the terms add up to. A source of 0 V adds nothing, so its name is there only where
 *  it is the one that the designer can change. */
function sumOf(terms: Terms, nameOf: (source: Component) => string): Expression {
  const adding = terms.filter(({ source }) => source.value !== 0);
  const text = (adding.length ? adding : terms.filter(({ source }) => !source.wire).slice(-1))
    .map(({ sign, source }) => `${sign < 0 ? '- ' : '+ '}${nameOf(source)}`)
    .join(' ');
  return text ? text.replace(/^\+ /, '').replace(/^- /, '-') : 0;
}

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

/**
 * The ties of the mirrors and the pairs. A mirror is tied to its diode, or else to its smallest
 * transistor, and the second side of a pair to the first. `lead` gives the transistor at the start of
 * the ties of each one, whose length they all have.
 */
function tiesOf(
  transistors: readonly Transistor[],
  isHeld: (node: string) => boolean,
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
    if (r !== undefined) ties.set(t, { of, times: Number(r.toPrecision(6)) });
  };

  const matches = matchesOf(transistors, isHeld, (a, b) => ratio(transistors[a], transistors[b]));
  const smallest = (group: readonly Transistor[]): Transistor | undefined =>
    group.reduce<Transistor | undefined>(
      (x, y) => (x !== undefined && ratio(x, y)! > 1 - 1e-6 ? x : y),
      undefined,
    );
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

/** A name of a netlist in the letters that a name of the sheet can have. `lead` goes before a name
 *  that starts with a digit. */
function legal(name: string, lead: string): string {
  const plain = name
    .replace(/\+$/, '_p')
    .replace(/-$/, '_n')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return /^[A-Za-z]/.test(plain) ? plain : lead + plain;
}

/** The name of a part without the X that calls its model, so `X1.XM3` is `X1_M3`. */
function partName(name: string, letter: string): string {
  const path = name.split('.');
  const own = path.pop()!;
  const bare = own.toUpperCase().startsWith(`X${letter}`) ? own.slice(1) : own;
  return legal([...path, bare].join('.'), letter);
}

/** A number without the last digits, which the arithmetic of the units leaves behind. */
const rounded = (x: number): number => Number(x.toPrecision(12));

/** The names of the parts and the nodes in the sheet, and its values as they are asked for. */
interface Names {
  nameOf: (part: Transistor | Component | Unknown) => string;
  node: (key: string) => string;
  /** Keeps a number under the name of its field, or under a free one, and gives the name. Without a
   *  value the number is open. */
  keep: (field: Field, value: number | undefined, taken?: ReadonlySet<string>) => string;
  params: () => FileParam[];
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
    const wanted = legal(written, 'n');
    nodes.set(key, nameFor('node', written, partAt(key), wanted, outside.has(key), takenNodes));
  }

  const params = new Map<string, FileParam>();
  return {
    nameOf: (part) => parts.get(part)!,
    node: (key) => nodes.get(key)!,
    keep: (field, value, among = taken) => {
      const named = namedValue(field, value, among);
      taken.add(named.name);
      params.set(named.name, named);
      return named.name;
    },
    params: () => [...params.values()],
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
  { nameOf, node, keep }: Names,
  references: readonly string[],
): { imposed: Record<string, Expression>; elements: (FileElement | FileUnsupported)[] } {
  // The value of a component has the name of the component, so that name is free for it. The sources
  // of a top level are given, as those of a test bench are.
  const valueOf = (e: Component): string => {
    const field = componentField({ ...e, name: nameOf(e) });
    const given = circuit.top && /[VI]/.test(e.kind);
    return keep(given ? { ...field, owner: 'spec' } : field, e.value, new Set());
  };
  // A sheet that uses this one sets the voltages of its ports, and drops those that stand here. So a
  // source of the circuit is a voltage only at an inner node, and only where its other end is not at
  // a port. Elsewhere it stays a component.
  const { held, rest } = heldBySources(
    components,
    references,
    ({ testbench }, from, to) =>
      testbench || circuit.top === true || !(ports.includes(from) || ports.includes(to)),
  );
  const parts = components.filter((e) => e.kind !== 'V' || rest.has(e));
  const met = new Set([...parts.flatMap((e) => e.between), ...unknown.flatMap((o) => o.nodes)]);
  const imposed: Record<string, Expression> = {};
  const holders: FileElement[] = [];
  for (const key of new Set([...ports, ...held.keys()])) {
    const terms = held.get(key);
    if (!terms || key === '0') continue;
    if (!outside.has(key)) imposed[node(key)] = sumOf(terms, valueOf);
    else if (met.has(key))
      holders.push({
        name: nameOf(terms.at(-1)!.source),
        kind: 'V',
        between: [node(key), GROUND],
        value: sumOf(terms, valueOf),
        testbench: true,
      });
  }
  const elements = [
    ...parts.map((e): FileElement => ({
      name: nameOf(e),
      kind: e.kind,
      between: [node(e.between[0]), node(e.between[1])],
      value: e.wire ? 0 : valueOf(e),
      ...markOf(e),
    })),
    ...holders,
    ...unknown.map((o): FileUnsupported => {
      const terminals = TERMINALS_OF[o.kind] ?? [];
      return {
        name: nameOf(o),
        kind: 'unsupported',
        nodes: Object.fromEntries(o.nodes.map((k, i) => [terminals[i] ?? String(i + 1), node(k)])),
        ...(o.model ? { model: o.model } : {}),
        ...markOf(o),
      };
    }),
  ];
  return { imposed, elements };
}

/** The transistors with their lengths and their ties, and what the netlist states beside these. */
function transistorsIn(
  { transistors, ports, components }: Drawing,
  { nameOf, node, keep }: Names,
  references: readonly string[],
  device: FromNetlistOptions['device'],
): { sized: FileSized[]; stated: FromNetlist['stated'] } {
  const active = transistors.filter((t) => !isOff(t));
  const supplies = [...references, ...ports.filter((key) => isSupply(key, active))];
  const { held } = heldBySources(components, supplies, () => true);
  const { ties, lead } = tiesOf(active, (key) => held.has(key));
  const size = (quantity: 'L' | 'W', of: Transistor, value: number | undefined): string =>
    keep(quantityField(nameOf(of), quantity), value === undefined ? undefined : rounded(value));
  /** The length of each transistor that starts the ties of others, which they share. */
  const lengths = new Map<Transistor, string>();
  const lengthOf = (first: Transistor): string => {
    const L = lengths.get(first) ?? size('L', first, first.L?.value);
    lengths.set(first, L);
    return L;
  };
  const models = new Map(transistors.map((t) => [t.model.toLowerCase(), t.polarity]));
  const deviceOf = (t: Transistor): string | undefined => {
    if (device) return device(t.model, t.polarity);
    const isOnly = [...models.values()].filter((type) => type === t.polarity).length === 1;
    return isOnly ? undefined : t.model;
  };

  const stated: FromNetlist['stated'] = {};
  const sized = transistors.map((t): FileSized => {
    const name = nameOf(t);
    const [one, copies, L] = [t.W?.value, t.copies.value, lengthOf(lead(t))];
    const W = one === undefined || copies === undefined ? undefined : rounded(one * copies);
    stated[name] = { model: t.model, ...(W !== undefined ? { W } : {}) };
    const [tie, table] = [ties.get(t), deviceOf(t)];
    const times = tie && tie.times !== 1 ? `${tie.times}*` : '';
    return {
      name,
      type: t.polarity,
      ...Object.fromEntries(TERMINALS.map((k) => [k, node(t.nodes[k])])),
      ...(table === undefined ? {} : { device: table }),
      L,
      ...(tie ? { W: `${times}${nameOf(tie.of)}.W` } : {}),
      // No gm/ID can size a transistor without a current, so it takes the width of the netlist.
      ...(isOff(t) ? { region: 'none', W: size('W', t, W) } : {}),
    };
  });
  return { sized, stated };
}

/** The sheet with a current source of the test bench at each port that waits for a bias current. A
 *  designer has a current there, and its value is left to set. */
function withBiasSources(file: FileSheet): FileSheet {
  const { lines } = readSheet(file);
  let next = file;
  for (const source of lines ? biasSources(file, lines) : []) {
    const change = add(next, 'elements', source);
    if ('file' in change) next = change.file;
  }
  return next;
}

/** The new sheet of a circuit without open questions. */
function sheetOf(
  drawing: Drawing,
  note: Note,
  device: FromNetlistOptions['device'],
): Required<Pick<FromNetlist, 'file' | 'stated'>> {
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
  const { sized, stated } = transistorsIn(drawing, names, references, device);

  const params = names.params();
  const file: FileSheet = {
    formatVersion: FILE_VERSION,
    title: circuit.name || 'Circuit',
    ...(params.length ? { params } : {}),
    ...(ports.length ? { ports: ports.map(names.node) } : {}),
    ...(Object.keys(imposed).length ? { imposed } : {}),
    ...(sized.length ? { transistors: sized } : {}),
    ...(elements.length ? { elements } : {}),
    headroom: HEADROOM,
    checks: [],
  };
  return { file: withBiasSources(file), stated };
}

/** A new sheet from the text of a SPICE netlist, with everything that the designer has to know of it. */
export function sheetFromNetlist(text: string, options: FromNetlistOptions = {}): FromNetlist {
  const { facts = spiceModelFacts } = options;
  const read = readSpice(text);
  const { circuits, unread } = read;
  const name = options.circuit ?? read.proposed ?? circuits[0]?.name;
  const none = { circuits, questions: [], notes: [], unread, stated: {} };
  if (name === undefined || !circuits.some((c) => c.name.toLowerCase() === name.toLowerCase()))
    return none;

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
  const made = circuit.questions.length ? { stated: {} } : sheetOf(drawing, note, options.device);
  return { ...opened, ...made, notes: inOrder([...circuit.notes, ...notes]) };
}
