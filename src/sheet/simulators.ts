// How each simulator writes the statements of a netlist: ngspice and HSPICE in SPICE, and Spectre in its
// own language. spice.ts says what a netlist holds, and one of these forms puts it into text. Pure;
// zero DOM.
//
// Spectre reads letter case: `M` is mega and `m` is milli, `g` and `t` mean nothing, and the parameters of
// a model have the case that its file gives them. SPICE reads no letter case, and its mega is `meg`.

import { formatEng } from '../units';

/** The simulators that a netlist can be written for. */
export type Simulator = 'ngspice' | 'hspice' | 'spectre';

/** A component, a source or a part of a feedback loop, on the node names of the netlist. */
export interface NetlistPart {
  /** `E` is a voltage-controlled voltage source, and its value is the gain. */
  readonly kind: 'R' | 'C' | 'L' | 'I' | 'V' | 'E';
  readonly name: string;
  /** The current of `I` flows from the first node through the source to the second one. */
  readonly nodes: readonly [string, string];
  readonly value: number;
  /** The two nodes that control an `E`. */
  readonly control?: readonly [string, string];
  /** Present for the source that has an amplitude of 1 V in the AC analysis. */
  ac?: true;
}

/** The voltages that the operating point starts from, each at its node. */
type StartVoltages = readonly (readonly [node: string, voltage: number])[];

export interface SimulatorForm {
  /** The name of the simulator as a reader knows it. */
  readonly title: string;
  /** The extension of a netlist file. */
  readonly extension: 'sp' | 'scs';
  /** What opens a line that is a comment. */
  readonly comment: string;
  /** The names that a node cannot have, because they are words of the language. */
  readonly reserved: ReadonlySet<string>;
  /** The lines that stand before every other statement. */
  readonly opening: readonly string[];
  /** The first or a later line of a transistor, and the line that loads models, as examples. */
  readonly transistorExample: (count: number, model: string) => string;
  readonly loadExample: (corner: string) => string;
  readonly temperature: (celsius: number) => string;
  /** The parameters of a transistor that no line of a process gives a form: the width and the length of a
   *  copy, and the number of copies. */
  readonly sizes: (W: string, L: string, copies: number) => string[];
  /** The fields of a transistor, from its name, its four nodes, its model and its parameters. */
  readonly transistor: (fields: readonly string[]) => string[];
  readonly part: (part: NetlistPart) => string[];
  /** What gives a source an amplitude of 1 V in the AC analysis. */
  readonly amplitude: string;
  readonly startsFrom: (voltages: StartVoltages) => string[];
  /** The operating point and the AC sweep, and the end of the file. `out` is the node whose gain is
   *  printed, where there is one. */
  readonly analyses: (out: string | undefined) => string[];
}

/** A number in engineering notation with six significant digits. */
export const spiceNumber = (x: number): string => formatEng(x, 6);
const SPECTRE_SUFFIX: Readonly<Record<string, string>> = { meg: 'M', g: 'G', t: 'T' };
const spectreNumber = (x: number): string =>
  spiceNumber(x).replace(/(meg|g|t)$/, (suffix) => SPECTRE_SUFFIX[suffix]);

/** The AC sweep: twenty points for each decade from 1 Hz to 10 GHz. */
const SWEEP = { points: 20, from: '1', to: '10G' };
const SPICE_ANALYSES = ['.op', `.ac dec ${SWEEP.points} ${SWEEP.from} ${SWEEP.to}`];
/** The gain at 1 Hz and the unity-gain frequency at a node. */
const measures = (out: string): string[] => [
  `meas ac av_db find vdb(${out}) at=1`,
  `meas ac f_unity when vdb(${out})=0`,
];

const SPICE = {
  extension: 'sp',
  comment: '*',
  reserved: new Set<string>(),
  opening: [],
  transistorExample: (count, model) => `X${count} d g s b ${model} l=1u w=1u`,
  loadExample: (corner) => `.lib '/path/to/models.l' ${corner}`,
  temperature: (celsius) => `.temp ${spiceNumber(celsius)}`,
  sizes: (W, L, copies) => [`W=${W}`, `L=${L}`, `m=${copies}`],
  transistor: (fields) => [...fields],
  part: ({ name, nodes, control = [], value, ac }) => [
    name,
    ...nodes,
    ...control,
    spiceNumber(value),
    ...(ac ? ['AC', '1'] : []),
  ],
  amplitude: 'AC 1',
  startsFrom: (voltages) => voltages.map(([node, v]) => `.nodeset v(${node})=${spiceNumber(v)}`),
} satisfies Partial<SimulatorForm>;

/** The master of each part in Spectre, and the parameter that has its value. */
const SPECTRE_PARTS: Readonly<Record<NetlistPart['kind'], readonly [string, string]>> = {
  R: ['resistor', 'r'],
  C: ['capacitor', 'c'],
  L: ['inductor', 'l'],
  I: ['isource', 'dc'],
  V: ['vsource', 'dc'],
  E: ['vcvs', 'gain'],
};

/** The keywords, the functions, the constants and the reserved parameters of Spectre. `in` and `out` are
 *  keywords too, but a node can have these names. */
const SPECTRE_WORDS = [
  'altergroup correlate else end ends export for function global ic if inline input invisible library',
  'local march model nodeset output parameters paramset plot print protect pwr real return save sens',
  'statistics subckt to truncate unprotect vary visible',
  'abs acos acosh asin asinh atan atan2 atanh ceil cos cosh exp floor hypot int log log10 max min pow',
  'sin sinh sqrt tan tanh',
  'M_1_PI M_2_PI M_2_SQRTPI M_DEGPERRAD M_E M_LN10 M_LN2 M_LOG10E M_LOG2E M_PI M_PI_2 M_PI_4 M_SQRT1_2',
  'M_SQRT2 M_TWO_PI P_C P_CELSIUS0 P_EPS0 P_H P_K P_Q P_U0',
  'freq scale scalem temp temper time tnom',
].flatMap((line) => line.split(' '));

export const SIMULATORS: Readonly<Record<Simulator, SimulatorForm>> = {
  ngspice: {
    title: 'ngspice',
    ...SPICE,
    // The control block runs each analysis once, prints what to compare with the sheet, and quits.
    analyses: (out) => [
      ...SPICE_ANALYSES,
      '.control',
      'run',
      'setplot op1',
      'print all',
      ...(out ? ['setplot ac1', ...measures(out)] : []),
      'quit',
      '.endc',
      '.end',
    ],
  },
  hspice: {
    title: 'HSPICE',
    ...SPICE,
    analyses: (out) => [
      ...SPICE_ANALYSES,
      ...(out ? measures(out).map((line) => `.${line}`) : []),
      '.end',
    ],
  },
  spectre: {
    title: 'Spectre',
    extension: 'scs',
    comment: '//',
    reserved: new Set(SPECTRE_WORDS),
    opening: ['simulator lang=spectre', 'global 0'],
    transistorExample: (count, model) => `M${count} (d g s b) ${model} l=1u w=1u`,
    loadExample: (corner) => `include "/path/to/models.scs" section=${corner}`,
    temperature: (celsius) => `set1 options temp=${spectreNumber(celsius)}`,
    sizes: (W, L, copies) => [`l=${L}`, `w=${W}`, `m=${copies}`],
    transistor: ([name, ...fields]) => [
      name,
      `(${fields.slice(0, 4).join(' ')})`,
      ...fields.slice(4),
    ],
    part: ({ kind, name, nodes, control = [], value, ac }) => {
      const [master, parameter] = SPECTRE_PARTS[kind];
      return [
        name,
        `(${[...nodes, ...control].join(' ')})`,
        master,
        `${parameter}=${spectreNumber(value)}`,
        ...(ac ? ['mag=1'] : []),
      ];
    },
    amplitude: 'mag=1',
    startsFrom: (voltages) => voltages.map(([node, v]) => `nodeset ${node}=${spectreNumber(v)}`),
    analyses: () => [
      'op1 dc oppoint=screen',
      `ac1 ac start=${SWEEP.from} stop=${SWEEP.to} dec=${SWEEP.points}`,
    ],
  },
};
