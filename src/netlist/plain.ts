// The circuit of a SPICE netlist as the plain list of parts and ports that a drawing is made from. A line
// that is not understood never stops it: the rest of the circuit is there, and the result names what is
// missing. It needs no size and no process. Pure; zero DOM.

import {
  GROUND,
  sidesOf,
  type Circuit,
  type Part,
  type Side,
  type Terminal,
} from '@gmid/circuit-drawing';
import { channelInName, spiceModelFacts, type SpiceModelFacts } from '../sheet/spiceprocess';
import { formatSI, plainNumber } from '../units';
import { spiceCircuit } from './circuit';
import { connectedParts, heldBySources, outerNodes, setsVoltage, type Note } from './connected';
import { boxOf, otherPart, terminalName } from './otherpart';
import { probesJoined } from './probes';
import { readSpice } from './read';
import type {
  CircuitOther,
  CircuitRemark,
  CircuitTransistor,
  CircuitValue,
  SpiceCircuit,
  SpiceCircuitSummary,
  SpiceFile,
} from './types';

/** The most transistors that a drawing shows with every call opened. A drawing of more is too wide to read
 *  on a screen, so each call is then a box. */
const MOST_OPENED = 30;

export interface PlainNetlistOptions {
  /** The circuit to draw, by its name in the file. Without it, the reader selects one. The text of a box
   *  that stands for a circuit of the file is that name. */
  circuit?: string;
  /** What is known of a model that the file does not define, as in `spiceCircuit`. The answer to an
   *  open channel type comes back through it. */
  facts?: (model: string) => SpiceModelFacts | undefined;
  /** Whether each part has the size that the text gives it: W/L of a transistor in µm, or the value of a
   *  component in SI units. */
  sizes?: boolean;
}

export interface PlainNetlist extends Circuit {
  /** The name of the circuit, and every circuit that the text has. */
  circuit?: string;
  circuits: SpiceCircuitSummary[];
  /** The MOS models whose channel type neither the file nor `facts` states, each with the names of its
   *  transistors. The name of one inside a box starts with the name of the box and a dot. `guess` is the type that the name of the model states. Without it, the transistors
   *  have no type in the list. */
  untyped: { model: string; guess?: 'n' | 'p'; parts: string[] }[];
  /** What the designer has to know about a line, and the lines that the reader cannot use. */
  notes: CircuitRemark[];
  unread: CircuitRemark[];
}

/** The terminals of a part that is no MOS transistor and no element. Those of a call have the names of its
 *  ports, and `sides` gives the edge that a port stands at. */
const terminalsOf = (
  { kind, nodes, ports }: CircuitOther,
  sides?: ReadonlyMap<string, Side>,
): Terminal[] =>
  nodes.map((node, i) => {
    const name = ports?.[i] ?? terminalName(kind, i);
    const side = sides?.get(name);
    return { name, node, ...(side ? { side } : {}) };
  });

type Options = PlainNetlistOptions & Required<Pick<PlainNetlistOptions, 'facts'>>;

/** The size of a part as a reader writes it, such as `5/0.5 ×4` for four copies in parallel. Where the
 *  netlist does not determine a number, its expression stands there. */
function sizeOf(copies: CircuitValue, size: string | undefined): { value?: string } {
  const many = copies.value === 1 ? [] : [`×${copies.value ?? copies.text}`];
  const text = [...(size === undefined ? [] : [size]), ...many].join(' ');
  return text ? { value: text } : {};
}
const written = (v: CircuitValue, as: (value: number) => string): string =>
  v.value === undefined ? v.text : as(v.value);
const inMicrons = (v: CircuitValue): string => written(v, (metres) => plainNumber(metres * 1e6));
function overLength({ W, L }: CircuitTransistor): string | undefined {
  if (W && L) return `${inMicrons(W)}/${inMicrons(L)}`;
  return W ? `W=${inMicrons(W)}` : L && `L=${inMicrons(L)}`;
}

/** The parts and the ports of a circuit that the reader opened, with a note for each line that the drawing
 *  shows in another way or not at all. */
function drawnOf(
  file: SpiceFile,
  circuit: SpiceCircuit,
  options: Options,
): Circuit & Pick<PlainNetlist, 'notes'> {
  const { facts, sizes } = options;
  const notes = circuit.notes.filter((n) => sizes || n.wiring);
  const note: Note = ({ line, text }, reason) => void notes.push({ line, text, reason });
  const at = probesJoined(circuit).keyOf;
  const { transistors, elements, others } = connectedParts(circuit, at, note);
  const names = new Map([...circuit.nodes.map((n) => [n.key, n.name] as const), ['0', GROUND]]);
  const node = (key: string): string => names.get(key)!;

  // A source that only sets the voltage of a node is not drawn, and its node is a port.
  const outer = outerNodes(circuit, file, at);
  const { held, rest } = heldBySources(elements, ['0'], (_, from, to) =>
    setsVoltage(circuit, outer)(from, to),
  );
  for (const [key, terms] of held)
    if (terms.length) {
      const { source } = terms.at(-1)!;
      note(source, `${source.name} sets the voltage of ${node(key)}, so ${node(key)} is a port.`);
    }
  if (sizes)
    for (const { ask, model, parts } of circuit.questions) {
      if (ask === 'channel') continue;
      const reason =
        ask === 'unit'
          ? `The unit of W and L of ${model} is not known, so the size has the numbers of the netlist.`
          : `W of ${model} can be the width of one finger or of all fingers, so the size has the W of the netlist.`;
      note(
        circuit.transistors.find((t) => t.name === parts[0])!,
        reason,
      );
    }
  for (const e of elements)
    if (e.body) note(e, `${e.name} has more than two nodes, and only the first two are drawn.`);
  if (others.some((o) => o.kind === 'X' && !o.ports))
    for (const f of file.files)
      if (!f.library)
        note(f, `${f.path} is not read, so a call of a subcircuit in it is drawn as a box.`);

  // The box of a call has each port on the side that it has in the drawing of the circuit inside.
  const inside = new Map<string, ReadonlyMap<string, Side>>();
  for (const { ports, model } of others)
    if (ports && !inside.has(model!))
      inside.set(model!, sidesOf(drawnOf(file, spiceCircuit(file, model!, facts)!, options)));

  const parts: Part[] = [
    ...transistors.map((t): Part => {
      const { d, g, s, b } = t.nodes;
      return {
        ...{ name: t.name, kind: t.polarity ?? channelInName(t.model) ?? 'mos' },
        ...{ d: node(d), g: node(g), s: node(s), b: node(b) },
        ...(sizes && sizeOf(t.copies, overLength(t))),
      };
    }),
    ...elements
      .filter((e) => e.kind !== 'V' || rest.has(e))
      .map(({ name, kind, between: [a, b], value, copies }): Part => ({
        name,
        kind,
        between: [node(a), node(b)],
        ...(sizes && sizeOf(copies, value && written(value, formatSI))),
      })),
    ...others.map((o) => {
      const terminals = terminalsOf(
        { ...o, nodes: o.nodes.map(node) },
        o.ports && inside.get(o.model!),
      );
      if (o.ports) return boxOf(o.name, terminals, o.model);
      const part = otherPart(o.name, terminals, o.model, o.type);
      return sizes && part.kind !== 'box' ? { ...part, ...sizeOf(o.copies, undefined) } : part;
    }),
  ];
  // The order of the lines says nothing about the circuit, and the drawing can depend on the order of the
  // parts. So the parts have the order of their names.
  parts.sort((p, q) => (p.name < q.name ? -1 : p.name > q.name ? 1 : 0));
  const ports = [...new Set([...outer, ...held.keys()])].filter((k) => k !== '0').map(node);
  return { parts, ports, notes: notes.sort((a, b) => a.line - b.line) };
}

/** The plain list of the circuit of a SPICE netlist, with what the designer has to know of it. */
export function circuitFromNetlist(text: string, options: PlainNetlistOptions = {}): PlainNetlist {
  const { facts = spiceModelFacts, sizes } = options;
  const file = readSpice(text);
  const { circuits, unread } = file;
  const wanted = options.circuit ?? file.proposed ?? circuits[0]?.name;
  const whole = wanted === undefined ? undefined : spiceCircuit(file, wanted, facts);
  if (!whole) return { parts: [], ports: [], circuits, untyped: [], notes: [], unread };
  const shown =
    whole.transistors.length > MOST_OPENED
      ? spiceCircuit(file, whole.name, facts, undefined, true)!
      : whole;
  const untyped = whole.questions
    .filter((q) => q.ask === 'channel')
    .map(({ model, parts }) => {
      const guess = channelInName(model);
      return { model, ...(guess ? { guess } : {}), parts };
    });
  return {
    ...drawnOf(file, shown, { facts, sizes }),
    circuit: whole.name,
    circuits,
    untyped,
    unread: whole.unread,
  };
}
