// How a process is called in an ngspice netlist: the form of a transistor card, the units its width and
// length take, the lines that load its models at a corner, and what its model names stand for in a
// netlist that is read. The open processes are data (processes.json), which the deck builder of the
// characterization sweeps reads too (tools/gmid_decks.py). A table of any other process brings its own
// lines (netlist/tablelines.ts). Pure; zero DOM.
//
// Each entry of processes.json has plain values:
// - `name` is the process as the `# pdk:` header of a table names it. A letter after it names a variant,
//   and `nominal` is the variant of a name without a letter.
// - `dir` is the directory of the models of a `{variant}` under PDK_ROOT, the directory the open PDKs are
//   installed in (volare's layout). ngspice reads no environment variable in an include, so the netlist
//   names the files relative to that directory and ngspice finds them through its `sourcepath` variable,
//   which the user sets once to their PDK_ROOT.
// - `unit` is the metres in one unit of L and W. The library of sky130 sets `.option scale=1.0u`, so its
//   sizes are bare microns.
// - `models` loads the models from `{dir}` at a `{corner}`, one of `corners`. For gf180mcu,
//   design.ngspice sets the switches that the corner sections assume are defined, so it comes first.
// - `spiceinit` has the lines that .spiceinit needs besides `sourcepath`. A sectioned .lib reads its
//   section name only in ngspice's hsa compatibility mode; in another, such as lt, the name is taken for a
//   file.
// - `transistors`, `capacitor` and `resistor` match model names without letter case. The first group of a
//   transistor is the letter of its channel type. A model that takes its nodes in another order, or its
//   sizes in another unit, is left out: some RF transistors and the 20 V ones of sky130. The names of the
//   transistors follow one or more schemes, and within one scheme two names are two devices.

import processes from './processes.json' with { type: 'json' };

/** How a transistor is written in a netlist. */
export interface SpiceCard {
  /** `X` for a call of a subcircuit, `M` for a transistor of the simulator itself. */
  readonly letter: 'X' | 'M';
  /** The names of its parameters. A card without a name for the fingers does not state them. */
  readonly names: {
    readonly L: string;
    readonly W: string;
    readonly fingers?: string;
    readonly copies: string;
  };
  /** The metres in one unit of L and W. Sizes in metres are written in microns with the suffix `u`. */
  readonly unit: number;
}

/** One process as an ngspice netlist calls it. */
export interface SpiceProcess {
  /** The process, as a table's `# pdk:` header names it. */
  readonly name: string;
  /** The directory under PDK_ROOT that holds the variant the models are loaded from. */
  readonly variant: string;
  /** The corners its model library loads by name. */
  readonly corners: readonly string[];
  /** The lines that load its models, with `{corner}` in the place of the corner (spiceModelLines). */
  readonly models: readonly string[];
  /** The lines .spiceinit needs besides `sourcepath` for the library to load. */
  readonly spiceinit: readonly string[];
  readonly card: SpiceCard;
}

/** What a model name of a netlist stands for: what a process says of it, or a designer. */
export interface SpiceModelFacts {
  /** A transistor on drain, gate, source and body; a resistor or a capacitor between its first two
   *  nodes; or something else. */
  readonly kind?: 'mos' | 'R' | 'C' | 'other';
  readonly polarity?: 'n' | 'p';
  /** The metres in one unit of L and W as a netlist writes them. */
  readonly unit?: number;
  /** The parameter that counts copies in parallel beside `m`, in lower case. */
  readonly copies?: string;
  /** Whether W is the total of all fingers of a transistor or the width of one. */
  readonly width?: 'all-fingers' | 'one-finger';
  /** The shortest and the longest length of its table [m]. Where `unit` is absent, they tell a length in
   *  metres from one in microns. */
  readonly lengths?: readonly [number, number];
  /** The finger widths of its tables [m], none where it has no table. A new sheet takes only these from
   *  a netlist. Absent where nothing is known of its tables, and the sheet then takes each finger width
   *  that the netlist states. */
  readonly fingers?: readonly number[];
}

const ignoringCase = (pattern: string): RegExp => new RegExp(pattern, 'i');
const PROCESSES = processes.map((p) => ({
  ...p,
  variants: ignoringCase(`^${p.name}([a-z]?)$`),
  transistors: p.transistors.map(ignoringCase),
  capacitor: ignoringCase(p.capacitor),
  resistor: ignoringCase(p.resistor),
}));

/**
 * The process a table's `# pdk:` header names, or undefined for one this export does not know. The
 * header may name the process (`sky130`, as the generator writes it) or a variant of it
 * (`sky130B`); a process alone loads its usual variant (`sky130A`, `gf180mcuD`).
 */
export function spiceProcessOf(pdk: string | undefined): SpiceProcess | undefined {
  for (const p of PROCESSES) {
    const letter = p.variants.exec(pdk?.trim() ?? '')?.[1].toUpperCase();
    if (letter === undefined) continue;
    const { name, corners, spiceinit, unit } = p;
    const variant = letter ? name + letter : p.nominal;
    const dir = p.dir.replace('{variant}', variant);
    const models = p.models.map((line) => line.replace('{dir}', dir));
    const names = { L: 'L', W: 'W', fingers: 'nf', copies: 'm' };
    return { name, variant, corners, models, spiceinit, card: { letter: 'X', names, unit } };
  }
  return undefined;
}

/** The lines that load the models of a process at `corner`, before the cards. */
export const spiceModelLines = (proc: SpiceProcess, corner: string): string[] =>
  proc.models.map((line) => line.replace('{corner}', corner));

/** The channel type that the name of a model states, as in `nmos`, `pch_lvt` and `sg13_lv_nmos`. The word
 *  stands at the start, after a character that is no letter, or after a voltage or a threshold such as
 *  `hv` and `lvt`. It is a guess, so a program that uses it lets the designer correct it. A name with both
 *  types, or with a letter alone as in `n18`, states none. */
export function channelInName(model: string): 'n' | 'p' | undefined {
  const words = model.matchAll(/(?:^|[^a-z]|[lhm]v|[a-z]vt|rf)([np])(?:mos|ch|fet)/gi);
  const [type, ...others] = new Set([...words].map((m) => m[1].toLowerCase() as 'n' | 'p'));
  return others.length ? undefined : type;
}

/**
 * What the known processes say of a model name in a netlist, or undefined for a name of none of them.
 * In both, W is the total of all fingers, as their model files pass it to the transistor model.
 */
export function spiceModelFacts(model: string): SpiceModelFacts | undefined {
  for (const p of PROCESSES) {
    const channel = p.transistors.flatMap((t) => t.exec(model)?.[1].toLowerCase() ?? [])[0];
    if (channel)
      return {
        kind: 'mos',
        polarity: channel === 'p' ? 'p' : 'n',
        unit: p.unit,
        width: 'all-fingers',
      };
    if (p.capacitor.test(model)) return { kind: 'C' };
    if (p.resistor.test(model)) return { kind: 'R' };
  }
  return undefined;
}

/** The known process that a model name of a transistor belongs to, by its name in a `# pdk:` header. */
export const processOfModel = (model: string): string | undefined =>
  PROCESSES.find((p) => p.transistors.some((t) => t.test(model)))?.name;

/**
 * Whether two model names stand for one transistor: true for equal names, false for two transistors
 * that the known processes tell apart, and undefined where nothing says it. A foundry can give one
 * device several names, such as one for each kind of model.
 */
export function sameSpiceTransistor(a: string, b: string): boolean | undefined {
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const scheme = (model: string): RegExp | undefined =>
    PROCESSES.flatMap((p) => p.transistors).find((t) => t.test(model));
  const [x, y] = [processOfModel(a), processOfModel(b)];
  return x && y && (x !== y || scheme(a) === scheme(b)) ? false : undefined;
}

/** A width or length [m] in the unit of a card, with six significant figures as gmid_decks writes a
 *  number (`%.6g`). */
const sizeIn = (x: number, unit: number): string =>
  `${Number((x * 1e6).toPrecision(6))}${unit === 1 ? 'u' : ''}`;

/** The fields of a transistor on its four nodes: the model, `L`, `W` and one finger in the order that
 *  gmid_decks writes them in, and the number of copies of that device in parallel. */
export function spiceProcessCard(
  { letter, names, unit }: SpiceCard,
  instance: string,
  nodes: readonly [string, string, string, string],
  model: string,
  W: number,
  L: number,
  copies: number,
): string[] {
  return [
    `${letter === 'X' ? 'X' : ''}${instance}`,
    ...nodes,
    model,
    `${names.L}=${sizeIn(L, unit)}`,
    `${names.W}=${sizeIn(W, unit)}`,
    ...(names.fingers ? [`${names.fingers}=1`] : []),
    `${names.copies}=${copies}`,
  ];
}
