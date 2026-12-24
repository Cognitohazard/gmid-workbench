// The comparison of the sheet of one panel with one netlist: the file as it was read, the circuit of
// it, what the designer said of its models, and the parts and ports that the designer paired. It is
// held in memory only, and it lives as long as the connections of the sheet stay what they were.

import {
  compareNetlist,
  comparisonOutcome,
  readSpice,
  spiceCircuit,
  spiceModelFacts,
  type CircuitQuestion,
  type Comparison,
  type NetlistDevice,
  type LinedSheet,
  type SheetDoc,
  type SpiceCircuit,
  type SizedNetlist,
  type SpiceFile,
  type SpiceModelFacts,
} from '@gmid/mostab-core';

/** The sheet as the comparison reads it. */
export interface SheetSide {
  readonly title: string;
  readonly doc: SheetDoc | LinedSheet;
  readonly net: SizedNetlist;
  /** The table that a device is sized on, by the name of its device. */
  readonly table: (d: NetlistDevice) => string | undefined;
}

/** What a netlist that was pasted is called. */
export const PASTED = 'the pasted netlist';

/** The channel type that the name of a model states, as in `nmos`, `pch` and `sg13_lv_nmos`. The
 *  reader never uses it: the screen offers it as an answer, and the designer confirms it. */
export function channelInName(model: string): 'n' | 'p' | undefined {
  const m = /(?:^|[^a-z]|[lh]v|mv|rf)([np])(?:mos|ch|fet)/i.exec(model);
  return m ? (m[1].toLowerCase() as 'n' | 'p') : undefined;
}

type Pair = readonly [string, string];
/** The pairs with one more, or without it where `to` is empty. A part or a port has one pair. */
const paired = (pairs: readonly Pair[], from: string, to: string, once: boolean): Pair[] => [
  ...pairs.filter(([a, b]) => a !== from && !(once && b === to)),
  ...(to ? [[from, to] as const] : []),
];

/** Everything about a sheet that its connections depend on. */
const connectionsOf = ({ title, net }: SheetSide): string =>
  JSON.stringify([
    title,
    net.devices.map((d) => [d.path, d.polarity, d.placements.map((p) => [p.d, p.g, p.s, p.b])]),
    net.elements.map((e) => [e.name, e.kind, e.between]),
    net.levels.map((l) => l.wire),
    net.ports.map((p) => p.wire),
    net.open,
  ]);

export class NetlistCompare {
  file = $state.raw<{ name: string; spice: SpiceFile }>();
  /** The name of the circuit of the file that is compared. */
  circuit = $state('');
  #answers = $state.raw<Readonly<Record<string, SpiceModelFacts>>>({});
  #parts = $state.raw<readonly Pair[]>([]);
  #ports = $state.raw<readonly Pair[]>([]);
  /** What the designer says of two device names. It holds for every file, and the dialog shows it. */
  #devices = $state.raw<readonly (readonly [string, string, boolean])[]>([]);
  /** The connections of the sheet when the file was opened. */
  #connections = '';
  readonly #sheet: () => SheetSide | undefined;
  readonly #loaded: (model: string) => SpiceModelFacts | undefined;

  /** `sheet` gives the sheet as it is now, and `loaded` what the loaded tables say of a model. */
  constructor(
    sheet: () => SheetSide | undefined,
    loaded: (model: string) => SpiceModelFacts | undefined,
  ) {
    this.#sheet = sheet;
    this.#loaded = loaded;
  }

  readonly sheet = $derived.by(() => this.#sheet());
  /** The circuit as it was read, with what is known of its models. */
  readonly read = $derived.by(() => this.#read((m) => this.answerFor(m)));
  /** What the file does not say of its models, answered or not. */
  readonly questions: readonly CircuitQuestion[] = $derived.by(
    () => this.#read(() => undefined)?.questions ?? [],
  );
  readonly result: Comparison | undefined = $derived.by(() =>
    this.sheet && this.read?.transistors.length && !this.read.questions.length
      ? compareNetlist(this.sheet.doc, this.sheet.net, this.read, {
          parts: this.#parts,
          ports: this.#ports,
          devices: this.#devices,
          table: this.sheet.table,
        })
      : undefined,
  );
  /** The result in a few words, for the line under the checks. */
  readonly outcome = $derived(
    this.file && this.result && comparisonOutcome(this.result, this.file.name),
  );
  /** Whether the sheet has other connections than when the file was opened. */
  readonly stale = $derived.by(
    () => !!this.file && !!this.sheet && connectionsOf(this.sheet) !== this.#connections,
  );

  #read(said: (model: string) => SpiceModelFacts | undefined): SpiceCircuit | undefined {
    return (
      this.file &&
      spiceCircuit(this.file.spice, this.circuit, (m) => ({
        ...(spiceModelFacts(m) ?? this.#loaded(m)),
        ...said(m),
      }))
    );
  }
  /** What the designer said of a model. */
  answerFor(model: string): SpiceModelFacts | undefined {
    return this.#answers[model.toLowerCase()];
  }

  open(name: string, text: string): void {
    const spice = readSpice(text);
    this.#connections = this.sheet ? connectionsOf(this.sheet) : '';
    this.#answers = {};
    this.file = { name, spice };
    this.choose(spice.proposed ?? spice.circuits[0]?.name ?? '');
  }
  close(): void {
    this.file = undefined;
  }
  /** Compare another circuit of the file. */
  choose(circuit: string): void {
    this.circuit = circuit;
    this.#parts = [];
    this.#ports = [];
  }
  /** What the designer says of the models that the reader asked about, by model name. */
  answer(of: Readonly<Record<string, SpiceModelFacts>>): void {
    const next = { ...this.#answers };
    for (const [model, facts] of Object.entries(of)) {
      const key = model.toLowerCase();
      next[key] = { ...next[key], ...facts };
    }
    this.#answers = next;
  }
  /** Pair a transistor of the sheet with one of the netlist; an empty `to` takes the pair back. */
  pairPart(from: string, to: string): void {
    this.#parts = paired(this.#parts, from, to, true);
  }
  /** Say which node of the netlist a port of the sheet is; an empty `to` takes it back. */
  pairPort(port: string, to: string): void {
    this.#ports = paired(this.#ports, port, to, false);
  }
  /** Say whether a device of the sheet and one of the netlist are one device. */
  sameDevice(sheet: string, netlist: string, same: boolean): void {
    this.#devices = [
      ...this.#devices.filter(([a, b]) => a !== sheet || b !== netlist),
      [sheet, netlist, same],
    ];
  }
}
