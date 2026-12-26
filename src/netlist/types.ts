// What the netlist reader returns: the circuits of a SPICE file, and one of them as a flat list of
// parts on nodes. Types only.

/** A size, a value or a count of a part. */
export interface CircuitValue {
  /** Where `value` is present, what the file writes. Where it is absent, the same expression with
   *  every name that the file gives a value replaced by it, so `{w2}` reads `w2` when the file gives
   *  w2 no value. Two values with the same text and no `value` are then equal, though unknown. */
  text: string;
  /** In SI units; absent where the file does not determine it or a question about it is open. */
  value?: number;
}

/** A node of a circuit. SPICE compares names without letter case, so `VDD` and `vdd` are one node. */
export interface CircuitNode {
  /** What the parts name the node by: the name in lower case, `0` for ground. A node inside an opened
   *  subcircuit carries the path of the calls that lead to it, as in `x1.net3`. */
  key: string;
  /** The name as the file first writes it in this circuit, with the same path. */
  name: string;
}

/** What every part of a circuit has. */
interface CircuitPart {
  /** The name in the file. Inside an opened subcircuit it carries the path, as in `x1.XM3`. */
  name: string;
  /** How many of it stand in parallel: its own `m` times the `m` of every call that holds it. */
  copies: CircuitValue;
  /** The number of its first line in the file, from 1, and its text with continuation lines joined
   *  and comments removed. */
  line: number;
  text: string;
}

/** A transistor of a circuit. */
export interface CircuitTransistor extends CircuitPart {
  model: string;
  /** Absent while a question about its model is open. */
  polarity?: 'n' | 'p';
  /** The keys of its nodes. */
  nodes: { d: string; g: string; s: string; b: string };
  /** Length and width [m] of one copy; the width is the total of its fingers. Absent where the line
   *  states none. */
  L?: CircuitValue;
  W?: CircuitValue;
  /** The number of fingers of one copy, 1 where the line states none. */
  fingers: CircuitValue;
}

/** A resistor, capacitor, inductor or independent source of a circuit. */
export interface CircuitElement extends CircuitPart {
  kind: 'R' | 'C' | 'L' | 'V' | 'I';
  /** The keys of its two nodes, `[from, to]`: the current of an `I` flows from→to inside it, and a
   *  `V` holds V(from) − V(to) = value. */
  between: [string, string];
  /** The keys of its further nodes, such as the well under a resistor. */
  body?: string[];
  model?: string;
  /** Of one copy, in SI units: the DC value of a source. Absent where the line states none, as for a
   *  capacitor given by its model, W and L. */
  value?: CircuitValue;
  /** Present on a `V` or an `I` that an analysis moves: it has an AC value or a function of time, or a
   *  DC sweep names it. A `V` of 0 V without it is a wire, often one that measures a current. */
  varies?: true;
}

/** Any other part: it connects nodes, and the reader knows no law for it. */
export interface CircuitOther extends CircuitPart {
  /** The letter that SPICE names the type by: `D` a diode, `Q` a bipolar transistor, `E` a
   *  voltage-controlled source, `X` a call of a subcircuit that the file does not define. */
  kind: string;
  /** The keys of its nodes in the order of the line. A source controlled by an expression or by
   *  another source has its two output nodes only. */
  nodes: string[];
  model?: string;
  /** The type that the `.model` line of its model states, such as `npn`. */
  type?: string;
  /** Present on a call of a subcircuit that the file defines: the names that the subcircuit gives its ports. */
  ports?: string[];
  /** Present where that subcircuit has more than its ports. `spiceCircuit` left the call closed, and `model`
   *  is the name to open it by. */
  closed?: true;
}

/** A line with what the reader has to say about it. */
export interface CircuitRemark {
  line: number;
  text: string;
  reason: string;
  /** Present on the note about the names that the file gives no value for: all of them. */
  missing?: string[];
  /** Present on a note about the parts and the nodes. The other notes of a circuit are about sizes. */
  wiring?: true;
}

/** What the file does not say and the reader does not guess. The answer is a SpiceModelFacts. */
export interface CircuitQuestion {
  /** `channel`: n-channel or p-channel. `unit`: the unit of L and W, where they are too large for
   *  metres. `width`: whether W is the total of all fingers or the width of one. */
  ask: 'channel' | 'unit' | 'width';
  model: string;
  /** The names of the transistors it concerns, in file order. */
  parts: string[];
  /** For `unit`, L or W of the first of them as the file writes it. */
  example?: string;
}

/** One circuit of a file, with every subcircuit that the file defines opened. */
export interface SpiceCircuit {
  name: string;
  /** Present on the parts outside every subcircuit, as in SpiceCircuitSummary. */
  top?: true;
  /** The keys of its ports, in order. */
  ports: string[];
  nodes: CircuitNode[];
  transistors: CircuitTransistor[];
  elements: CircuitElement[];
  others: CircuitOther[];
  questions: CircuitQuestion[];
  /** Lines that may be parts of this circuit and that the reader cannot use. */
  unread: CircuitRemark[];
  /** Lines that the reader used, with something to correct or to know. */
  notes: CircuitRemark[];
  /** False where `unread` has a line. The circuit may then have a part that no list holds, so
   *  nothing may be concluded from its absence. */
  complete: boolean;
}

/** A circuit of a file, in brief. */
export interface SpiceCircuitSummary {
  /** The name to open it by. The parts outside every subcircuit form the top level; its name is the
   *  one that xschem writes in a comment (`**.subckt`), otherwise empty. */
  name: string;
  top?: true;
  ports: string[];
  /** Its transistors, those of every subcircuit it calls included. */
  transistors: number;
  /** The subcircuits of the file that it calls, each once. */
  calls: string[];
}

/** A statement: its first line and its text, continuation lines joined and comments removed. */
export interface Statement {
  line: number;
  text: string;
}

/** A part as its line states it: what the names mean is not looked up yet. */
export interface PartLine extends Statement {
  /** Its type letter in upper case, and its name as written. */
  letter: string;
  name: string;
  /** As written. */
  nodes: string[];
  /** The model, or the subcircuit that an `X` calls. */
  model?: string;
  /** The value that stands without a name: of an R, C, L, V or I. */
  value?: string;
  /** See CircuitElement. */
  varies?: true;
  /** Its named values, by name in lower case, as written. */
  given: Map<string, string>;
}

/** A subcircuit as the file defines it, or the top level. */
export interface Definition {
  name: string;
  /** As written. */
  ports: string[];
  /** Its parameters, by name in lower case, as written: those of its header, and those of its `.param`
   *  lines, which win over the header. A call can give each of them another value. */
  params: Map<string, string>;
  /** Its `.model` lines: the model by name in lower case, with its type and the channel type. */
  models: Map<string, { type: string; polarity?: 'n' | 'p' }>;
  parts: PartLine[];
  unread: CircuitRemark[];
  /** The subcircuits defined inside it, by name in lower case, and the one it is defined in. */
  inner: Map<string, Definition>;
  outer?: Definition;
}

/** A SPICE file as read. */
export interface SpiceFile {
  /** The top level first, where it has parts, then the subcircuits in file order. */
  circuits: SpiceCircuitSummary[];
  /** The name of the circuit to open first: of those that no other calls, the one with the most
   *  transistors. Where that one is a testbench around a single subcircuit, that subcircuit. Without any
   *  transistor, it is the first circuit that has parts. */
  proposed?: string;
  /** Every circuit that the file can be about, in file order: those with a transistor that no other
   *  calls. A testbench stands for the subcircuit in it. One around several stands beside them. */
  candidates: string[];
  /** The number of lines that describe no circuit: simulation commands, outputs, options and the
   *  names of other files. Comments and empty lines are not counted. */
  unused: number;
  /** The first line of each of them. */
  unusedLines: number[];
  /** The other files that this one reads. Their content is not read. `library` marks one that holds the
   *  models or the standard cells of a process, so it sets no parameter of the circuit. */
  files: (Statement & { path: string; library?: true })[];
  /** Every line of the file that may be a part and that the reader cannot use. */
  unread: CircuitRemark[];
  /** What `spiceCircuit` opens a circuit from: the top level, the `.global` nodes in lower case, and
   *  the `scale` option as written. */
  root: Definition;
  globals: Set<string>;
  scale?: string;
}
