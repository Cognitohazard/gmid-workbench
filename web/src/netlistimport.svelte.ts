// A netlist on its way to a new sheet: the file as it was read, the circuit that the sheet is of, the
// table and the channel type of each model, and the answers to what the file does not say. It is held in
// memory only. The browser keeps the table that was picked for a model, and nothing of the netlist.

import {
  channelInName,
  circuitFromNetlist,
  deviceUidFrom,
  processOfModel,
  readSpice,
  sheetFile,
  spiceCircuit,
  spiceModelFacts,
  type CharacterizedDevice,
  type CircuitTransistor,
  type Drawing,
  type PlainNetlist,
  type SpiceCircuitSummary,
  type SpiceFile,
  type SpiceModelFacts,
} from '@gmid/mostab-core';
import {
  bindingOfDevice,
  channelOf,
  deviceOfModel,
  devicePdk,
  modelFactsOf,
  type Bench,
} from './families';
import { sizeQuestions, type SizeQuestion } from './netlistquestions';
import { loadJSON, removeJSON, saveJSON, storedKey } from './storage';

type Channel = 'n' | 'p';

// ── The tables that were picked for models, by the model name in lower case. A later netlist with the
// same model takes the same table.
const TABLES_KEY = storedKey('gmid.netlisttables', 'the tables picked for the models of a netlist');
const kept = $state({
  tables: loadJSON<Record<string, string>>(
    TABLES_KEY,
    (raw) =>
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? Object.fromEntries(
            Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'),
          )
        : null,
    () => ({}),
  ),
});

/** The table that was picked for each model, by the model name in lower case. */
export const keptTables = (): Readonly<Record<string, string>> => kept.tables;

function keepTables(tables: Record<string, string>): void {
  kept.tables = tables;
  if (Object.keys(tables).length) saveJSON(TABLES_KEY, tables);
  else removeJSON(TABLES_KEY);
}
export function forgetTable(model: string): void {
  const { [model]: _gone, ...rest } = kept.tables;
  keepTables(rest);
}
export const forgetTables = (): void => keepTables({});

// ── The import

/** What a designer picks for a model: a channel type with or without a table, which is named as a
 *  transistor of the sheet names it, or that the model is no transistor. */
export type ModelPick = { readonly type: Channel; readonly binding?: string } | 'other';

/** A model of the circuit, with its transistors. */
export interface ModelRow {
  readonly key: string;
  /** As the file first writes it. */
  readonly model: string;
  /** Its transistors as the file names them, and the line of each. */
  readonly parts: readonly { readonly name: string; readonly line: number }[];
  /** The channel type that the file or its process states. The designer can't pick another one. */
  readonly stated?: Channel;
  /** Whether it can also be something else than a transistor, because each of its lines calls a
   *  subcircuit that the file does not define. */
  readonly canBeOther: boolean;
  readonly isOther: boolean;
  readonly type?: Channel;
  /** Present where only the name of the model gives the type. */
  readonly isGuess: boolean;
  /** Whether only the designer can tell its type. It stays so after the answer. */
  readonly isAsked: boolean;
  readonly device?: CharacterizedDevice;
}

/** A call of a circuit that the file defines, opened in the drawing: its name, and its circuit. */
export interface OpenedCall {
  readonly part: string;
  readonly circuit: string;
}

/** A new sheet, and what goes with it as long as it is open. */
export interface NewSheet {
  readonly file: sheetFile.FileSheet;
  /** The name of the netlist, its lines that were not read, and the notes on the other lines. */
  readonly netlist: string;
  readonly unread: sheetFile.FromNetlist['unread'];
  readonly notes: sheetFile.FromNetlist['notes'];
  /** The width of each transistor in the netlist [m], by its name in the sheet. */
  readonly widths: Readonly<Record<string, number>>;
}

/** What the app keeps of a netlist while the sheet from it is open, in memory only. */
export interface Imported extends NewSheet {
  /** Closes the sheet and shows the one from before. */
  readonly undo: () => void;
}

export class NetlistImport {
  source = $state.raw<{
    readonly name: string;
    readonly text: string;
    readonly spice: SpiceFile;
  }>();
  /** The name of the circuit that the sheet is of. */
  circuit = $state('');
  #picks = $state.raw<Readonly<Record<string, ModelPick>>>({});
  #sizes = $state.raw<Readonly<Partial<Record<SizeQuestion['key'], string>>>>({});
  #opened = $state.raw<{ readonly in: string; readonly calls: readonly OpenedCall[] }>();
  /** The last drawing of each circuit, by the name of the circuit, and what it was made from. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a store of finished work, never rendered
  readonly drawings = new Map<string, { readonly from: string; readonly drawing: Drawing }>();
  readonly #bench: () => Bench;

  constructor(bench: () => Bench) {
    this.#bench = bench;
  }

  open(name: string, text: string): void {
    const spice = readSpice(text);
    this.source = { name, text, spice };
    this.#picks = {};
    this.#sizes = {};
    this.#opened = undefined;
    this.drawings.clear();
    this.circuit = spice.proposed ?? spice.circuits[0]?.name ?? '';
  }
  close(): void {
    this.source = undefined;
  }

  readonly circuits: readonly SpiceCircuitSummary[] = $derived.by(
    () => this.source?.spice.circuits.filter((c) => c.transistors > 0) ?? [],
  );
  readonly summary: SpiceCircuitSummary | undefined = $derived.by(() =>
    this.source?.spice.circuits.find((c) => c.name === this.circuit),
  );
  /** Why the file is not read at all, as with Spectre syntax. */
  readonly refused: string | undefined = $derived.by(() => {
    if (!this.source || this.source.spice.circuits.length) return undefined;
    return (
      this.source.spice.unread[0]?.reason ??
      'This file has no component that can be read. Open a SPICE netlist.'
    );
  });

  /** The device that a model takes until the designer picks one: the one picked for it in an earlier
   *  netlist, or else the one with its name. */
  #deviceOf(model: string, stated?: Channel): CharacterizedDevice | undefined {
    const { devices, deviceOf, primary } = this.#bench();
    const before = kept.tables[model.toLowerCase()];
    const device =
      (before === undefined ? undefined : deviceOf(before)) ??
      deviceOfModel(devices, model, primary && devicePdk(primary));
    const type = device && channelOf(device);
    return stated && type && type !== stated ? undefined : device;
  }

  /** The models of the circuit. Those whose type only the designer can tell come first, and they keep
   *  their place after the answer. */
  readonly models: readonly ModelRow[] = $derived.by(() => {
    if (!this.source) return [];
    const { deviceOf } = this.#bench();
    const read = spiceCircuit(
      this.source.spice,
      this.circuit,
      (m) => spiceModelFacts(m) ?? (this.#deviceOf(m) ? { kind: 'mos' } : undefined),
    );
    const byModel: Record<string, CircuitTransistor[]> = {};
    for (const t of read?.transistors ?? []) (byModel[t.model.toLowerCase()] ??= []).push(t);
    const rows = Object.entries(byModel).map(([key, all]): ModelRow => {
      const [{ model, polarity: stated }] = all;
      const pick = this.#picks[key];
      const own = this.#deviceOf(model, stated);
      const told = stated ?? (own && channelOf(own));
      const guess = told ? undefined : channelInName(model);
      const row = {
        key,
        model,
        parts: all.map(({ name, line }) => ({ name, line })),
        ...(stated ? { stated } : {}),
        canBeOther: !stated && all.every((t) => /^x/i.test(t.text)),
        isOther: pick === 'other',
        isGuess: false,
        isAsked: !told && !guess,
      };
      if (pick === 'other') return row;
      if (pick) {
        const device = pick.binding === undefined ? undefined : deviceOf(pick.binding);
        return { ...row, type: pick.type, device };
      }
      return { ...row, type: told ?? guess, isGuess: guess !== undefined && !own, device: own };
    });
    return rows.sort((a, b) => Number(b.isAsked) - Number(a.isAsked));
  });

  /** What is known of a model, without the answers about its sizes. */
  #known(model: string): SpiceModelFacts | undefined {
    const row = this.models.find((r) => r.key === model.toLowerCase());
    if (!row) return spiceModelFacts(model);
    if (row.isOther) return { kind: 'other' };
    return {
      ...spiceModelFacts(model),
      ...(row.device ? modelFactsOf(row.device, model) : { kind: 'mos' }),
      polarity: row.type,
    };
  }
  /** What the file does not say about the sizes, answered or not. */
  readonly questions: readonly SizeQuestion[] = $derived.by(() => {
    const read =
      this.source && spiceCircuit(this.source.spice, this.circuit, (m) => this.#known(m));
    return sizeQuestions(read?.questions ?? []);
  });
  answerTo(question: SizeQuestion): string | undefined {
    return this.#sizes[question.key];
  }
  #facts(model: string): SpiceModelFacts | undefined {
    const known = this.#known(model);
    const said = this.questions
      .filter((q) => q.models.some((m) => m.toLowerCase() === model.toLowerCase()))
      .map((q) => q.options.find((o) => o.value === this.answerTo(q))?.facts);
    return known && Object.assign({}, known, ...said);
  }

  /** The table of a model as a transistor of the sheet names it. A model without a table names the
   *  device that it would be, so its transistors are not sized on another one. */
  #binding(model: string, type: Channel): string {
    const device = this.models.find((r) => r.key === model.toLowerCase())?.device;
    const missing = {
      pdk: processOfModel(model) ?? '',
      device: model.toLowerCase(),
      polarity: type,
    };
    return bindingOfDevice(device?.deviceUid ?? deviceUidFrom(missing));
  }

  readonly read: sheetFile.FromNetlist | undefined = $derived.by(
    () =>
      this.source &&
      sheetFile.sheetFromNetlist(this.source.text, {
        circuit: this.circuit,
        facts: (m) => this.#facts(m),
        device: (m, type) => this.#binding(m, type),
      }),
  );

  /** The calls that are opened in the drawing, each inside the one before it. */
  readonly opened: readonly OpenedCall[] = $derived.by(() =>
    this.#opened?.in === this.circuit ? this.#opened.calls : [],
  );
  enter(part: string, circuit: string): void {
    this.#opened = { in: this.circuit, calls: [...this.opened, { part, circuit }] };
  }
  /** Goes back to the drawing that `depth` opened calls lead to. */
  leave(depth: number): void {
    this.#opened = { in: this.circuit, calls: this.opened.slice(0, depth) };
  }
  /** The circuit in the drawing, as its parts and ports, with each channel type that is known so far. */
  readonly drawn: PlainNetlist = $derived.by(() =>
    circuitFromNetlist(this.source?.text ?? '', {
      circuit: this.opened.at(-1)?.circuit ?? this.circuit,
      facts: (m) => this.#facts(m),
    }),
  );

  /** Whether the netlist leaves something to the designer: which circuit, a table, a channel type, the
   *  meaning of its sizes, or a line that can hide a part. Otherwise the sheet opens at once. */
  readonly isOpen: boolean = $derived.by(
    () =>
      !this.read?.file ||
      !this.summary?.transistors ||
      this.source!.spice.candidates.length > 1 ||
      this.models.some((m) => !m.device) ||
      this.questions.length > 0 ||
      this.read.unread.length > 0,
  );

  /** Why the sheet can't be made yet. */
  readonly waitsFor: string | undefined = $derived.by(() => {
    if (this.refused) return 'no circuit is read';
    const untyped = this.models.filter((m) => !m.type && !m.isOther);
    if (untyped.length) return `${untyped.map((m) => m.model).join(', ')}: NMOS or PMOS?`;
    const open = this.questions.filter((q) => this.answerTo(q) === undefined).length;
    return open
      ? `${open === 1 ? '1 question has' : `${open} questions have`} no answer yet`
      : undefined;
  });

  pick(model: ModelRow, pick: ModelPick): void {
    this.#picks = { ...this.#picks, [model.key]: pick };
  }
  answer(question: SizeQuestion, value: string): void {
    this.#sizes = { ...this.#sizes, [question.key]: value };
  }

  /** The new sheet. The tables that the designer picked are kept for a later netlist. */
  make(): NewSheet | undefined {
    const { source, read } = this;
    if (!source || !read?.file) return undefined;
    const tables = { ...kept.tables };
    for (const { key } of this.models) {
      const pick = this.#picks[key];
      if (!pick || pick === 'other') continue;
      if (pick.binding === undefined) delete tables[key];
      else tables[key] = pick.binding;
    }
    keepTables(tables);
    const widths = Object.entries(read.stated).flatMap(([name, { W }]) =>
      W === undefined ? [] : [[name, W] as const],
    );
    return {
      file: read.file,
      netlist: source.name,
      unread: read.unread,
      notes: read.notes,
      widths: Object.fromEntries(widths),
    };
  }
}
