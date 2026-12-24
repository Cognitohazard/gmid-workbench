// How each open process is called in an ngspice netlist: the form of a transistor card, the units
// its width and length take, the lines that load its models at a corner, and what its model names
// stand for in a netlist that is read. The one place the core keeps this; tools/gmid_decks.py builds
// the characterization decks the tables come from in the same forms, and a test holds the two
// together. Pure; zero DOM.
//
// Model paths are written relative to PDK_ROOT, the directory the open PDKs are installed in
// (volare's layout: <PDK_ROOT>/<variant>/libs.tech/ngspice). ngspice reads no environment
// variable in an include, so the netlist names the files relative to that directory and ngspice
// finds them through its `sourcepath` variable, which the user sets once to their PDK_ROOT.

/** One process as an ngspice netlist calls it. */
export interface SpiceProcess {
  /** The process, as a table's `# pdk:` header names it. */
  readonly name: string;
  /** The directory under PDK_ROOT that holds the variant the models are loaded from. */
  readonly variant: string;
  /** The corners its model library loads by name. */
  readonly corners: readonly string[];
  /** A width or length [m] as the process's device takes it. */
  readonly size: (x: number) => string;
  /** The lines that load the models at `corner`, before the cards. */
  readonly library: (corner: string) => string[];
  /** The lines .spiceinit needs besides `sourcepath` for the library to load. */
  readonly spiceinit: readonly string[];
}

/** What a model name of a netlist stands for: what a process says of it, or a designer. */
export interface SpiceModelFacts {
  /** A transistor on drain, gate, source and body; a resistor or a capacitor between its first two
   *  nodes; or something else. */
  readonly kind?: 'mos' | 'R' | 'C' | 'other';
  readonly polarity?: 'n' | 'p';
  /** The metres in one unit of L and W as a netlist writes them. */
  readonly unit?: number;
  /** Whether W is the total of all fingers of a transistor or the width of one. */
  readonly width?: 'all-fingers' | 'one-finger';
  /** The shortest and the longest length of its table [m]. Where `unit` is absent, they tell a length in
   *  metres from one in microns. */
  readonly lengths?: readonly [number, number];
}

/** Six significant figures, as gmid_decks writes a number (`%.6g`). */
const g6 = (x: number): string => String(Number(x.toPrecision(6)));

/** The model directory of a variant, under PDK_ROOT. */
const ngspiceDir = (variant: string): string => `${variant}/libs.tech/ngspice`;

/** The processes, by the name a table's `# pdk:` header gives, with the variant each loads when
 *  the header names none. */
const PROCESSES: readonly {
  readonly name: string;
  readonly variants: RegExp;
  readonly nominal: string;
  readonly make: (variant: string) => SpiceProcess;
  /** Its transistors, with the letter of the channel type as the first group, its capacitors and its
   *  resistors, by model name. A model that takes its nodes in another order, or its sizes in another
   *  unit, is left out: some RF transistors and the 20 V ones of sky130. The names of the transistors
   *  follow one or more schemes, and within one scheme two names are two devices. */
  readonly transistors: readonly RegExp[];
  readonly capacitor: RegExp;
  readonly resistor: RegExp;
  /** The metres in one unit of L and W. */
  readonly unit: number;
}[] = [
  {
    // Lengths and widths in bare microns: the library sets `.option scale=1.0u`.
    name: 'sky130',
    variants: /^sky130[a-z]$/i,
    nominal: 'sky130A',
    transistors: [/^sky130_fd_pr__(?:esd_|special_)?([np])fet_(?!20v0)/i],
    capacitor: /^sky130_fd_pr__cap_/i,
    resistor: /^sky130_fd_pr__res_/i,
    unit: 1e-6,
    make: (variant) => ({
      name: 'sky130',
      variant,
      corners: ['tt', 'ss', 'ff', 'sf', 'fs'],
      size: (x) => g6(x * 1e6),
      library: (corner) => [
        '.param mc_mm_switch=0',
        '.param mc_pr_switch=0',
        `.include ${ngspiceDir(variant)}/corners/${corner}.spice`,
      ],
      spiceinit: [],
    }),
  },
  {
    // Lengths and widths in metres, written in microns with the `u` suffix. design.ngspice sets the
    // switches the corner sections assume are defined, so it is included before the section. A
    // sectioned .lib reads its section name only in ngspice's hsa compatibility mode; in another,
    // such as lt, the name is taken for a file.
    name: 'gf180mcu',
    variants: /^gf180mcu[a-z]$/i,
    nominal: 'gf180mcuD',
    transistors: [/^([np])fet_0[356]v[03](?:_|$)/i, /^([np])mos_[36]p[03](?:_|$)/i],
    capacitor: /^(?:cap_[np]mos|cap_mim|[np]moscap|mim)_/i,
    resistor: /^(?:[np](?:plus|polyf)_[su]|nwell|rm\d|tm\d+k)(?:_|$)/i,
    unit: 1,
    make: (variant) => ({
      name: 'gf180mcu',
      variant,
      corners: ['typical', 'ss', 'ff', 'sf', 'fs'],
      size: (x) => `${g6(x * 1e6)}u`,
      library: (corner) => [
        `.include ${ngspiceDir(variant)}/design.ngspice`,
        `.lib '${ngspiceDir(variant)}/sm141064.ngspice' ${corner}`,
      ],
      spiceinit: ['set ngbehavior=hsa'],
    }),
  },
];

/**
 * The process a table's `# pdk:` header names, or undefined for one this export does not know. The
 * header may name the process (`sky130`, as the generator writes it) or a variant of it
 * (`sky130B`); a process alone loads its usual variant (`sky130A`, `gf180mcuD`).
 */
export function spiceProcessOf(pdk: string | undefined): SpiceProcess | undefined {
  const name = pdk?.trim();
  if (!name) return undefined;
  for (const p of PROCESSES) {
    if (name.toLowerCase() === p.name) return p.make(p.nominal);
    if (p.variants.test(name)) return p.make(`${p.name}${name.slice(-1).toUpperCase()}`);
  }
  return undefined;
}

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

/** A transistor card's fields as its process takes them: the subcircuit instance on its four
 *  nodes, the device, then `L`, `W` and `nf=1` in the order gmid_decks writes them in, and `m`, the
 *  number of copies of that device in parallel. */
export function spiceProcessCard(
  proc: SpiceProcess,
  instance: string,
  nodes: readonly [string, string, string, string],
  model: string,
  W: number,
  L: number,
  m: number,
): string[] {
  return [
    `X${instance}`,
    ...nodes,
    model,
    `L=${proc.size(L)}`,
    `W=${proc.size(W)}`,
    'nf=1',
    `m=${m}`,
  ];
}
