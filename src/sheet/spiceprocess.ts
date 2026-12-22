// How each open process is called in an ngspice netlist: the form of a transistor card, the units
// its width and length take, and the lines that load its models at a corner. The one place the
// core keeps this; tools/gmid_decks.py builds the characterization decks the tables come from in
// the same forms, and a test holds the two together. Pure; zero DOM.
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
}[] = [
  {
    // Lengths and widths in bare microns: the library sets `.option scale=1.0u`.
    name: 'sky130',
    variants: /^sky130[a-z]$/i,
    nominal: 'sky130A',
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
