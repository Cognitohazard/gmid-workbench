// The sized netlist: one evaluated sheet read back as a circuit a simulator can be given — every
// sized device as instances on named wires with its width, length and channel type, every element
// with its value, every imposed level, the top sheet's ports with the level the sheet assigns them, and
// the figures the sheet reports, by their sheet names, to compare with what the simulator prints.
//
// It reads a document and its finished result and nothing else: no table, no evaluation, no
// solve. Wires are named the way the flat circuit names them (flat.ts, docs/sheet-format.md,
// "Naming the nodes"): a child that wires itself joins the top sheet's namespace through its port
// map, every other wire of it is spelt `block__wire`, and `gnd` is the same wire everywhere. Pure;
// zero DOM.
//
// `spiceText` writes that record as a netlist for one simulator (simulators.ts): a header comment with the
// verdict and the condition, the process's models at the condition's corner, one instance per placement of
// each sized device in the form its table, its process (spiceprocess.ts) or a pasted line states, the
// elements as drawn, a voltage source for every imposed level and port the circuit on the sheet does not
// drive itself, the feedback loop the sheet says holds a wire, and an operating point and an AC sweep. It
// adds no arithmetic: every number in the text is one the record holds.

import { grouped } from '@gmid/circuit-drawing';
import { widthCopies } from '../device';
import type { TableLines } from '../netlist/tablelines';
import { scalarScope } from '../expr';
import { fingerText, isSameFinger } from '../finger';
import { andList, formatQuantity } from '../units';
import { flatCircuit, prefixAt, whyUnknown, type FlatCircuit, type FlatSheet } from './flat';
import { devicesOf } from './devices';
import { valueIn } from './forms';
import { asLines, formatOf, type LinedSheet } from './lines';
import { unionFind } from './nodes';
import { SIMULATORS, spiceNumber, type NetlistPart, type Simulator } from './simulators';
import { LOOP_GAIN, loopsOf } from './spiceloops';
import { treeOf } from './structure';
import type { DesignVerdict, SizedVerdict } from './states';
import {
  spiceModelLines,
  spiceProcessCard,
  spiceProcessOf,
  type SpiceCard,
  type SpiceProcess,
} from './spiceprocess';
import {
  GROUND,
  OWN_DEVICE,
  childPath,
  isObject,
  type DeviceNodes,
  type SheetBlockReport,
  type SheetDoc,
  type SheetElement,
  type SheetResult,
  type WiringValues,
  engineSolved,
  withDots,
} from './types';

/** One sized device of the tree, with every placement of it on the top sheet's wires. */
export interface NetlistDevice {
  /** The block path, dots between blocks; `''` for the top sheet's own device. */
  path: string;
  /** The channel type its document states; n where it states none (`polarityAssumed`). */
  polarity: 'n' | 'p';
  polarityAssumed?: true;
  /** The device id its table is bound through (a block's `device`, inherited down the tree);
   *  absent where it is sized on the table the run was given. */
  device?: string;
  /** Whether the sizing stood: a device that did not size has no width to give a simulator. */
  sized: boolean;
  /** Width and length [m]: one placement's, so a list of placements is that many copies. */
  W?: number;
  L?: number;
  /** The finger width [m] of the table it was sized on. */
  Wf?: number;
  /** The smallest width [m] that its table lets it be drawn at, where the table gives one. */
  minWidth?: number;
  /** Its four wires per placement, in the top sheet's namespace. */
  placements: DeviceNodes[];
  /** The operating point the sizing states for one placement: drain current (a magnitude) and
   *  the gate, drain and body biases in the table's axis convention, as sized. */
  point: { id?: number; vgs?: number; vds?: number; vsb?: number };
  /** The scalars the sheet exposes for this device: a child's `provides`, the top device's own
   *  device quantities. */
  quantities: Record<string, number>;
  /** Why it did not size. */
  error?: string;
}

/** An element of the tree on the top sheet's wires. */
export interface NetlistElement {
  /** Unique across the tree: the element's name behind its block prefix (`bias__iref`). */
  name: string;
  kind: SheetElement['kind'];
  /** `[from, to]`: current from→to inside the element; a `V` holds V(from) − V(to) = value. */
  between: [string, string];
  /** Its value in SI units, where it evaluated. */
  value?: number;
  /** As written. */
  expr: number | string;
  /** The instance path of the sheet that draws it (`''` for the top). */
  sheet: string;
}

/** A wire that some sheet of the tree holds at a voltage from outside, with that voltage. */
export interface NetlistLevel {
  wire: string;
  value?: number;
  /** The imposed voltage as written; absent where the tool finds the voltage. */
  expr?: string;
  sheet: string;
}

/** One of the figures a sheet reports: an equation or a param, by its sheet name. */
export interface NetlistFigure {
  name: string;
  value?: number;
  /** The equation's expression; absent for a param. */
  expr?: string;
  unit?: string;
  /** A param whose value the engine finds (engineSolved), so its value is an answer. */
  solved?: true;
}

/** What the check of the wiring reported, in brief, beside the netlist it checked. */
export interface NetlistWiring {
  state: string;
  closureError: number;
  floating: string[][];
  tainted: string[];
  /** The current each imposed wire's source supplies, and each unbalanced wire's residual [A]. */
  balance: { wire: string; residual: number; imposed: boolean }[];
  findings: number;
}

export interface SizedNetlist {
  title: string;
  /** False for a sheet that is not a circuit (`nodes: "none"`) or names no wiring; such a
   *  netlist carries figures and nothing else. */
  circuit: boolean;
  /** Why there is no circuit, as sentences; present exactly where `circuit` is false. */
  noCircuit?: string;
  /** The verdict of the run the netlist is written from (SheetResult.verdict). */
  verdict: DesignVerdict | SizedVerdict;
  /** In the order the sheet draws them: its own device, then each block's in block order. */
  devices: NetlistDevice[];
  elements: NetlistElement[];
  /** The parts that are not supported, each by its name with the nodes that it joins. */
  unsupported: FlatCircuit['unsupported'];
  levels: NetlistLevel[];
  /** The top sheet's ports: wires something outside the sheet drives, with the level the sheet's
   *  wiring derives for each (absent where the check gives it none). */
  ports: { wire: string; level?: number }[];
  /** The ports of blocks that the sheet leaves open (`null` in the block's port map), by the wire
   *  name each has here. */
  open: string[];
  /** Every wire a device, element, level or port names, with the level the check reports. */
  wires: Record<string, { level?: number; imposed: boolean }>;
  /** The wires the top sheet says a feedback loop outside it holds, each with the port that loop drives
   *  (SheetDoc.feedback); only entries naming a port, and a wire that is imposed or that a required
   *  voltage reads. */
  feedback: { wire: string; input: string }[];
  /** Every param of the top sheet at its value in this run. */
  params: Record<string, number>;
  /** The top sheet's equations and solved params, in document order. */
  figures: NetlistFigure[];
  wiring?: NetlistWiring;
  /** The run's error-severity warnings, verbatim. */
  errors: string[];
}

/** The device quantities read for the top sheet's own device, where its scope has them. */
const OWN_QUANTITIES = ['id', 'gm', 'gds', 'gmb', 'vgs', 'vdsat', 'cgg', 'vnth_m', 'W', 'L'];

/** The finite members of a record. */
const finite = (r: Record<string, number> | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(r ?? {}).filter(([, v]) => Number.isFinite(v)));

/** Why a sheet gives no netlist, and what would: it says that it is not a circuit, its format states
 *  no wiring, or its wiring gave the run nothing to write. */
function whyNoCircuit(doc: LinedSheet): string {
  if (doc.fromFile && doc.nodes === 'none')
    return 'No part of the sheet has nodes, so there is no circuit to write. Give each transistor and each component its nodes.';
  if (formatOf(doc) !== 2)
    return 'The sheet is not in format version 2, so it states no wiring. Add its wiring in that format.';
  return doc.nodes === 'none'
    ? 'The sheet is declared as not a circuit (nodes: none). Give its nodes to write a netlist.'
    : 'The run gives no wiring for this sheet. Correct the errors of the run, or give the nodes of the sheet.';
}

/**
 * The sized netlist of `from` — the sheet the run evaluated, with every `ref` resolved (pass
 * what `resolveSheetRefs` returns, bound the way the run was) — read from its result `res`.
 */
export function sizedNetlist(from: SheetDoc | LinedSheet, res: SheetResult): SizedNetlist {
  const doc = asLines(from);
  const errors = res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);
  const params = finite(Object.fromEntries(doc.params.map((p) => [p.name, res.values[p.name]])));
  /** An expression as the sheet writes it. A sheet file writes `M1.gm` for `M1__gm`. */
  const written = (expr: string): string => (doc.fromFile ? withDots(expr) : expr);
  const figures: NetlistFigure[] = [
    ...doc.params.filter(engineSolved).map((p) => ({
      name: p.name,
      ...(Number.isFinite(res.values[p.name]) ? { value: res.values[p.name] } : {}),
      ...(p.unit ? { unit: p.unit } : {}),
      solved: true as const,
    })),
    ...doc.equations.map((e) => ({
      name: e.name,
      ...(Number.isFinite(res.values[e.name]) ? { value: res.values[e.name] } : {}),
      expr: written(e.expr),
      ...(e.unit ? { unit: e.unit } : {}),
    })),
  ];
  const verdict = res.verdict?.verdict ?? 'undetermined';
  const base = { title: doc.title, verdict, params, figures, errors };
  if (formatOf(doc) !== 2 || doc.nodes === 'none' || !res.nodes)
    return {
      ...base,
      circuit: false,
      noCircuit: whyNoCircuit(doc),
      devices: [],
      elements: [],
      unsupported: [],
      levels: [],
      ports: [],
      open: [],
      wires: {},
      feedback: [],
    };

  // What the run reported of each level of the tree, by its path.
  type Report = Pick<SheetBlockReport, 'blocks' | 'sizing' | 'wiringValues' | 'provides'>;
  const reports = new Map<string, Report>();
  const enroll = (report: Report, path: string): void => {
    reports.set(path, report);
    for (const b of report.blocks ?? []) {
      const at = childPath(path, b.name);
      if (!reports.has(at)) enroll(b, at);
    }
  };
  enroll({ ...res, provides: {} }, '');
  const tree = treeOf(doc);
  const flat = flatCircuit(tree.levels.values());
  const on = devicesOf(doc);

  const devices = flat.devices.flatMap(({ name, at, line, wires }): NetlistDevice[] => {
    const path = name === OWN_DEVICE ? '' : name;
    const report = reports.get(path);
    if (!report) return [];
    const { sizing } = report;
    const device = on.get(name)?.device;
    const { polarity } = line;
    const ok = sizing?.ok === true;
    return [
      {
        path,
        polarity: polarity ?? 'n',
        ...(polarity === undefined ? { polarityAssumed: true as const } : {}),
        ...(device !== undefined ? { device } : {}),
        sized: ok,
        ...(ok ? { W: sizing.W, L: sizing.L } : {}),
        ...(ok && sizing.Wf !== undefined ? { Wf: sizing.Wf } : {}),
        ...(ok && sizing.minWidth?.smallest !== undefined
          ? { minWidth: sizing.minWidth.smallest }
          : {}),
        placements: [...wires],
        point: ok
          ? {
              id: sizing.id,
              vgs: sizing.vgs,
              ...(sizing.bias?.vds !== undefined ? { vds: sizing.bias.vds } : {}),
              ...(sizing.bias?.vsb !== undefined ? { vsb: sizing.bias.vsb } : {}),
            }
          : {},
        quantities: finite(
          at.parent
            ? report.provides
            : Object.fromEntries(OWN_QUANTITIES.map((k) => [k, res.values[k]])),
        ),
        ...(sizing?.error ? { error: sizing.error } : {}),
      },
    ];
  });
  const scope = scalarScope(res.values);
  /** What an expression of a sheet of the circuit came to: the sheet at the top gives its values, and a
   *  block reports what its own expressions gave. */
  const valueOf = (
    { inst }: FlatSheet,
    src: number | string,
    reported: (w: WiringValues) => number | undefined,
  ): { value?: number } => {
    const wiring = reports.get(inst)?.wiringValues;
    const value = inst ? wiring && reported(wiring) : valueIn(src, scope);
    return value !== undefined ? { value } : {};
  };
  const walked = res.nodes.levels;
  const levels = [
    ...flat.levels.flatMap(({ sheet, written: node, wire, expr }): NetlistLevel[] => {
      if (typeof expr !== 'string') return [];
      const value = valueOf(sheet, expr, (w) => w.levels[node]);
      return [{ wire, ...value, expr: written(expr), sheet: sheet.inst }];
    }),
    ...flat.toFind.map(({ sheet, wire }): NetlistLevel => {
      const value = walked[wire]?.level;
      return { wire, ...(value !== undefined ? { value } : {}), sheet: sheet.inst };
    }),
  ];
  const elements = flat.elements.map(({ sheet, element, from, to }): NetlistElement => {
    const { name, kind, value: expr } = element;
    return {
      name: `${prefixAt(sheet.at)}${name}`,
      kind,
      between: [from, to],
      ...valueOf(sheet, expr, (w) => w.elements[name]),
      expr: typeof expr === 'string' ? written(expr) : expr,
      sheet: sheet.inst,
    };
  });

  const held = new Set(levels.map((l) => l.wire));
  const wires: SizedNetlist['wires'] = {};
  const name = (w: string): void => {
    if (wires[w]) return;
    const lvl = walked[w]?.level;
    wires[w] = {
      ...(lvl !== undefined ? { level: lvl } : {}),
      imposed: held.has(w) || w === GROUND,
    };
  };
  for (const dev of devices) for (const p of dev.placements) [p.d, p.g, p.s, p.b].forEach(name);
  for (const el of elements) el.between.forEach(name);
  for (const l of levels) name(l.wire);
  const ports = (Array.isArray(doc.ports) ? doc.ports : []).map((w) => {
    name(w);
    const lvl = walked[w]?.level;
    return { wire: w, ...(lvl !== undefined ? { level: lvl } : {}) };
  });

  const fb: unknown = doc.feedback;
  const portSet = new Set(ports.map((p) => p.wire));
  const reached = new Set([
    ...held,
    ...Object.keys(doc.required ?? {}).flatMap((left) => tree.nodesRead(left)),
  ]);
  const feedback = Object.entries(isObject(fb) ? fb : {}).flatMap(([wire, input]) =>
    reached.has(wire) && typeof input === 'string' && portSet.has(input) ? [{ wire, input }] : [],
  );

  return {
    ...base,
    circuit: true,
    devices,
    elements,
    unsupported: flat.unsupported,
    levels,
    ports,
    open: flat.sheets.flatMap((s) => s.open),
    feedback,
    wires: Object.fromEntries(Object.entries(wires).sort(([x], [y]) => (x < y ? -1 : 1))),
    wiring: {
      state: res.nodes.state,
      closureError: res.nodes.closureError,
      floating: res.nodes.floating,
      tainted: res.nodes.tainted,
      balance: res.nodes.balance.map((b) => ({
        wire: b.wire,
        residual: b.residual,
        imposed: b.imposed,
      })),
      findings: res.nodes.findings,
    },
  };
}

/** How a netlist is written from a sized netlist (`spiceText`). */
export interface SpiceTextOptions {
  /** The simulator that the netlist is for, by default ngspice. */
  readonly simulator?: Simulator;
  /** The model name a device's instances are written with, where a table gives it one. By default the
   *  device id the device is bound through, else `nmos` or `pmos` by its channel type. */
  readonly model?: (d: NetlistDevice) => string | undefined;
  /** The process the table a device is sized on declares, as its `# pdk:` header reads; undefined
   *  for a table that declares none. For ngspice, the devices of one process that this export knows are
   *  written in the form of that process, and its models are loaded. */
  readonly pdk?: (d: NetlistDevice) => string | undefined;
  /** How the process writes a device and loads its models: what the table at the condition says
   *  (`tableLines`), or lines of a netlist that runs (`processLines`). They have to be written for
   *  `simulator`. They win over `model` and `pdk`. */
  readonly lines?: (d: NetlistDevice) => TableLines | undefined;
  /** The table a device is sized on, as the header names it: the device it is bound through,
   *  else the one the run was given. By default the device id it is bound through, or none. */
  readonly table?: (d: NetlistDevice) => string | undefined;
  /** The condition the design was sized at, for the header. */
  readonly condition?: string;
  /** That condition's corner: the process library is loaded at it. */
  readonly corner?: string;
  /** That condition's temperature [°C]. */
  readonly temp?: number;
  /** The verdict the header states, where the reader was shown another word for the same run (a
   *  design held at another condition); by default the record's. */
  readonly verdict?: string;
  /** Write each device's operating point as a comment under its cards. */
  readonly operatingPoint?: boolean;
}

/** The loop that stands for feedback outside the sheet: an inductor [H] and a capacitor [F] this large
 *  put its corner far below any frequency an AC sweep reaches, and the gain holds the wire to a
 *  thousandth of what the input moves. */
const LOOP_LC = 1e12;

/** A width or length in micrometres, `0.85383u`: one scale for every geometry on the cards. */
export const spiceMicrons = (x: number): string => `${Number((x * 1e6).toPrecision(6))}u`;

/** A wire as a SPICE node: ground is node 0. */
export const spiceNode = (w: string): string => (w === GROUND ? '0' : w);

/** A name as a SPICE model name: letters, digits and underscores, every other run of characters
 *  one underscore, never opening with a digit. For a device written under a name the caller gives
 *  it rather than a loaded device's own, such as one that is not loaded ("pmos_demo · demo_c"
 *  reads `pmos_demo_demo_c`). A name with nothing to keep reads `model`. */
export function spiceModelName(name: string): string {
  const kept = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!kept) return 'model';
  return /^[0-9]/.test(kept) ? `m_${kept}` : kept;
}

/** A device's instance name for one placement: `M` and its block path (`self` for the top
 *  sheet's own device), with the placement's index where it has several. */
export function spiceInstance(d: NetlistDevice, i: number): string {
  const base = `M${d.path.replace(/\./g, '_') || 'self'}`;
  return d.placements.length > 1 ? `${base}_${i}` : base;
}

/** An element's card name: its kind letter and its own name, without the block prefix that makes
 *  it unique in the record (`Iiref` for `bias__iref`). */
export function spiceElement(el: NetlistElement): string {
  const cut = el.name.lastIndexOf('__');
  return `${el.kind}${cut < 0 ? el.name : el.name.slice(cut + 2)}`;
}

/** The wires of a netlist, each once. */
const wiresOf = (net: SizedNetlist): Set<string> =>
  new Set([
    ...Object.keys(net.wires),
    ...net.elements.flatMap((e) => e.between),
    ...net.levels.map((l) => l.wire),
    ...net.ports.map((p) => p.wire),
  ]);

/**
 * The wires of a netlist whose names differ only in letter case, in groups. SPICE compares node
 * names without case, so each group would be one node in a simulator: a netlist is not written
 * while there is one.
 */
export function spiceNameClashes(net: SizedNetlist): string[][] {
  const by = new Map<string, Set<string>>();
  for (const w of wiresOf(net)) {
    const k = w.toLowerCase();
    by.set(k, (by.get(k) ?? new Set()).add(w));
  }
  return [...by.values()].filter((g) => g.size > 1).map((g) => [...g].sort());
}

/** Plain ASCII for a netlist file: typographic characters spelt as a simulator's reader expects. */
const ASCII: Record<string, string> = {
  '−': '-',
  '–': '-',
  '—': '--',
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
  '…': '...',
  µ: 'u',
  μ: 'u',
  Ω: 'ohm',
  '°': ' deg',
  '≥': '>=',
  '≤': '<=',
  '≈': '~',
  '·': '*',
  '×': 'x',
  '√': 'sqrt',
  γ: 'gamma',
  '\u00a0': ' ',
  '\u202f': ' ',
};
const ascii = (s: string): string => s.replace(/[^\x20-\x7e]/g, (c) => ASCII[c] ?? '?');

/** The width a comment line is wrapped at. */
const WRAP = 80;

/** The lines of a text as a comment. */
type Say = (text: string) => string[];

/** A comment, in ASCII and wrapped at WRAP columns: `mark` and a space before the first line, and two
 *  more spaces before each line that continues it. Line breaks in the text start new comments, so no
 *  text can be read as a card. */
const commentWith =
  (mark: string): Say =>
  (text) => {
    const out: string[] = [];
    for (const para of text.split(/\r?\n/).map(ascii)) {
      let line = mark;
      let first = true;
      for (const word of para.split(/\s+/).filter(Boolean)) {
        if (line.length + 1 + word.length > WRAP && line.length > mark.length + 3) {
          out.push(line);
          line = `${mark}  `;
          first = false;
        }
        line += ` ${word}`;
      }
      if (line !== mark || first) out.push(line);
    }
    return out;
  };

/**
 * The directions DC current flows into each wire through what the netlist draws on it: +1 in, −1
 * out. An n-channel drain draws current out of its wire and its source returns it, a p-channel
 * device the other way; a current source pushes into the wire it points to; a resistor or a
 * voltage source carries either way. A capacitor carries none, and a gate or a body none.
 */
function currentDirections(net: SizedNetlist): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  const add = (w: string, ...dirs: number[]): void => {
    const s = out.get(w) ?? new Set<number>();
    for (const d of dirs) s.add(d);
    out.set(w, s);
  };
  for (const d of net.devices)
    for (const p of d.placements) {
      const n = d.polarity === 'n';
      add(p.d, n ? -1 : 1);
      add(p.s, n ? 1 : -1);
    }
  for (const el of net.elements) {
    const [from, to] = el.between;
    if (el.kind === 'I') {
      add(from, -1);
      add(to, 1);
    } else if (el.kind !== 'C') {
      add(from, 1, -1);
      add(to, 1, -1);
    }
  }
  return out;
}

/** The header's line naming every table the netlist's devices are sized on, each with the blocks
 *  it sizes, in the sheet's block order; a device whose table is not named is listed as such. The
 *  finger width stands with a name that the tables of several finger widths have. */
function tablesRead(net: SizedNetlist, opts: SpiceTextOptions): string {
  const tableOf = (d: NetlistDevice): string =>
    (opts.table ? opts.table(d) : d.device)?.trim() || 'a table not named';
  const fingersOn = (d: NetlistDevice): string =>
    d.Wf === undefined ? '' : ` with ${fingerText(d.Wf)} fingers`;
  const all = grouped(net.devices, tableOf);
  const by = new Map<string, string[]>();
  for (const d of net.devices) {
    const own = tableOf(d);
    const isOne =
      new Set(
        all
          .get(own)!
          .filter((x) => x.Wf !== undefined)
          .map(fingersOn),
      ).size < 2;
    const t = isOne ? own : `${own}${fingersOn(d)}`;
    by.set(t, [...(by.get(t) ?? []), d.path || 'the sheet']);
  }
  if (!by.size) return 'tables: none, as no device is sized';
  return `tables: ${[...by].map(([t, ps]) => `${t} (${ps.join(', ')})`).join('; ')}`;
}

/** Transistors that are drawn as copies of one width, as nearly as their widths allow. */
interface MatchedDevices {
  devices: NetlistDevice[];
  /** The number of copies of each one, in the same order. */
  copies: number[];
}

/** How far two widths or lengths may be from each other and still be the same one. */
const SAME_SIZE = 1e-6;
const sameSize = (x: number, y: number): boolean => Math.abs(x / y - 1) <= SAME_SIZE;

/**
 * The sized transistors in groups that match, each with its copies (widthCopies). Two transistors of
 * one model, one finger width and one L match when they share a gate node or have the same W, and
 * groups that overlap are one group. A transistor that matches no other one is a group of its own.
 *
 * This is wider than the ties that a sheet gets from a netlist (tiesOf in file/fromnetlist.ts).
 * Those say which transistors have one gm/ID, so they need one source node too. A mirror with a
 * resistor at a source, such as a beta multiplier, has no such tie, but its current still follows
 * from the ratio of its widths.
 */
function matchedDevices(net: SizedNetlist, model: (d: NetlistDevice) => string): MatchedDevices[] {
  const drawn = net.devices.flatMap((d) =>
    d.sized && d.W !== undefined && d.L !== undefined && d.Wf !== undefined
      ? [{ d, W: d.W, L: d.L, Wf: d.Wf, model: `${d.polarity} ${model(d)}` }]
      : [],
  );
  const { find, union } = unionFind();
  drawn.forEach((a, i) => {
    for (const [j, b] of drawn.slice(0, i).entries()) {
      if (a.model !== b.model || !isSameFinger(a.Wf, b.Wf) || !sameSize(a.L, b.L)) continue;
      const gates = new Set(a.d.placements.map((p) => p.g));
      if (sameSize(a.W, b.W) || b.d.placements.some((p) => gates.has(p.g)))
        union(String(j), String(i));
    }
  });
  return [...grouped(drawn.keys(), (i) => find(String(i))).values()].map((group) => {
    const { Wf, d } = drawn[group[0]];
    return {
      devices: group.map((i) => drawn[i].d),
      copies: widthCopies(
        group.map((i) => drawn[i].W),
        Wf,
        d.minWidth,
      ),
    };
  });
}

/** The number of copies that the netlist draws of each sized transistor whose finger width is known.
 *  `model` names what a transistor is. */
export const copiesOf = (
  net: SizedNetlist,
  model: (d: NetlistDevice) => string,
): ReadonlyMap<NetlistDevice, number> =>
  new Map(
    matchedDevices(net, model).flatMap(({ devices, copies }) =>
      devices.map((d, i) => [d, copies[i]] as const),
    ),
  );

/** How far the copies of matched transistors may differ in width before the header names them. On
 *  sky130 at L = 0.5 µm, copies that differ by 1 % put a ratio of two currents about 0.5 % off. */
const UNEQUAL_COPIES = 0.01;

/** The header's lines saying how each transistor's width is written: as copies in parallel, each one
 *  finger near the finger width of its table, and which transistors share one width of copy. Matched
 *  transistors whose copies still differ are named, and so is a device whose finger width is not
 *  known, which is one device of its width. */
function widthNote(
  net: SizedNetlist,
  matched: readonly MatchedDevices[],
  cardOf: Forms['cardOf'],
  say: Say,
): string[] {
  const sized = net.devices.filter((d) => d.sized && d.W !== undefined);
  if (!sized.length) return [];
  const count = [...new Set(sized.map((d) => `${cardOf(d)?.names.copies ?? 'm'}=`))].join(', ');
  const nameOf = (d: NetlistDevice): string => d.path || 'the sheet';
  const unknown = sized.filter((d) => d.Wf === undefined).map(nameOf);
  const unequal = matched.flatMap(({ devices, copies }) => {
    const each = devices.map((d, i) => d.W! / copies[i]);
    const [lo, hi] = [Math.min(...each), Math.max(...each)];
    return hi / lo - 1 > UNEQUAL_COPIES ? [{ names: devices.map(nameOf), lo, hi }] : [];
  });
  return [
    ...say(
      `widths: each transistor is m copies in parallel (${count}), and each copy is one finger. ` +
        'A table scales by width as such copies do, so each copy is near the finger width of its ' +
        'table (# finger_width:, or # W: without it). It is the sized width over m.' +
        (sized.some((d) => d.minWidth !== undefined)
          ? ' m is never so large that a copy is below the smallest width of its table (# min_width:).'
          : ''),
    ),
    ...(matched.some(({ devices }) => devices.length > 1)
      ? say(
          'matched transistors: those of one model and one L that share a gate node or have the ' +
            'same width. Their copies are as equal in width as the sized widths allow, so that ' +
            'their currents keep the ratio of their widths.',
        )
      : []),
    ...unequal.flatMap(({ names, lo, hi }) =>
      say(
        `the copies of ${names.join(', ')} are ${spiceMicrons(lo)} to ${spiceMicrons(hi)} wide, ` +
          'because no m near the finger width makes them equal, so their currents can differ from ' +
          'the ratio of their widths',
      ),
    ),
    ...(unknown.length
      ? say(
          `the finger width of ${unknown.join(', ')} is not known, so each is one device of its ` +
            'full width, which can carry more current than its table predicts',
        )
      : []),
  ];
}

/** The lines that load the library of a process at the condition's corner, or a comment on why none
 *  is loaded. */
function libraryLines(proc: SpiceProcess, corner: string | undefined, say: Say): string[] {
  const known = proc.corners.find((c) => c.toLowerCase() === corner?.toLowerCase());
  if (known === undefined)
    return say(
      corner === undefined
        ? `no models are loaded: the condition names no corner. Include the ${proc.name} ` +
            'library at the corner the design is meant for'
        : `no models are loaded: the ${proc.name} library has no corner ${corner} (it loads ` +
            `${proc.corners.join(', ')}). Include it at the corner the design is meant for`,
    );
  return [
    ...say(
      `${proc.name} models at the ${known} corner. The paths are under PDK_ROOT, the ` +
        'directory the open PDKs are installed in; ngspice finds them once its sourcepath ' +
        (proc.spiceinit.length
          ? 'names that directory, and reads the library as it needs, as these lines in .spiceinit do:'
          : 'names that directory, as this line in .spiceinit does:'),
    ),
    '*   set sourcepath = ( /path/to/PDK_ROOT )',
    ...proc.spiceinit.map((l) => `*   ${l}`),
    ...spiceModelLines(proc, known),
  ];
}

/** How the devices are written and which models are loaded. */
interface Forms {
  /** Undefined for a transistor of the simulator itself, under the name of its table. */
  cardOf: (d: NetlistDevice) => SpiceCard | undefined;
  modelOf: (d: NetlistDevice) => string;
  /** The comments of the header on the transistors. */
  notes: string[];
  /** The lines that load the models, with their comments. */
  models: string[];
}

/** The forms as the given line of each device says, and for ngspice otherwise as the known process of its
 *  table says. */
function formsOf(net: SizedNetlist, opts: SpiceTextOptions, say: Say): Forms {
  const isNgspice = (opts.simulator ?? 'ngspice') === 'ngspice';
  const given = new Map(net.devices.map((d) => [d, opts.lines?.(d)]));
  const sized = net.devices.filter((d) => d.sized);
  const names = (ds: readonly NetlistDevice[]): string =>
    ds.map((d) => d.path || 'the sheet').join(', ');
  const noLine = sized.filter((d) => !given.get(d)?.transistor);

  // The data of the known processes is for ngspice. The libraries of two processes are not loaded together.
  const pdkOf = (d: NetlistDevice): string | undefined => opts.pdk?.(d)?.trim() || undefined;
  const processOf = (d: NetlistDevice): SpiceProcess | undefined =>
    isNgspice ? spiceProcessOf(pdkOf(d)) : undefined;
  const processes = grouped(
    noLine.flatMap((d) => processOf(d) ?? []),
    (p) => p.variant,
  );
  const [proc] = processes.size === 1 ? [...processes.values()][0] : [];
  const isByProcess = (d: NetlistDevice): boolean =>
    !given.get(d)?.transistor && proc !== undefined && processOf(d) !== undefined;
  const byProcess = noLine.filter(isByProcess);
  const byName = noLine.filter((d) => !isByProcess(d));

  const nameOf = (d: NetlistDevice): string | undefined => opts.model?.(d) ?? d.device;
  const own = sized.flatMap((d) => given.get(d) ?? []);
  const leftOut = [...new Set(own.flatMap((l) => l.transistor?.leftOut ?? []))];
  const loads = [...new Set(own.flatMap((l) => l.models?.split('\n') ?? []))];
  const noModels = sized.filter((d) => !given.get(d)?.models);
  const byLibrary = noModels.filter(isByProcess);
  const about = [...new Set(own.flatMap((l) => l.aboutModels ?? []))];
  const unloaded = noModels.filter((d) => !isByProcess(d) && !given.get(d)?.aboutModels);
  /** No line and no library loads a model, and the sentence on the names says so too. */
  const isBare = byName.length > 0 && unloaded.length === sized.length;

  const notes: string[] = [];
  if (byName.length) {
    const declared = [...new Set(byName.flatMap((d) => pdkOf(d) ?? []))];
    const those = byName.length === sized.length ? 'these transistors' : names(byName);
    const unnamed = byName.filter((d) => nameOf(d) === undefined);
    const why =
      processes.size > 1
        ? `the tables declare more than one (${[...processes.keys()].join(', ')}), and no line names ${those}`
        : declared.length
          ? `no line of ${declared.join(' or ')} names ${those}`
          : `the tables declare none (no # pdk: header), and no line names ${those}`;
    const name = !unnamed.length
      ? 'the name of its table'
      : unnamed.length === byName.length
        ? 'the generic name nmos or pmos'
        : `the name of its table, and ${names(unnamed)} the generic name nmos or pmos`;
    notes.push(`process: ${why}, so each has ${name}${isBare ? ', and no models are loaded' : ''}`);
  }
  if (byProcess.length && byProcess.length < sized.length)
    notes.push(
      `${names(byProcess)}: no line names them, so each is written as ${proc!.name} writes it`,
    );
  if (leftOut.length)
    notes.push(
      'the transistors leave out these parameters of the lines that name them, because the layout ' +
        `sets them and not the sheet: ${leftOut.join(', ')}`,
    );
  return {
    cardOf: (d) => given.get(d)?.transistor?.card ?? (isByProcess(d) ? proc?.card : undefined),
    modelOf: (d) =>
      given.get(d)?.transistor?.model ?? nameOf(d) ?? (d.polarity === 'p' ? 'pmos' : 'nmos'),
    notes: notes.flatMap(say),
    models: [
      ...(isNgspice && loads.some((l) => /^\.lib\s/i.test(l))
        ? [
            ...say('ngspice reads a library for HSPICE with this line in .spiceinit:'),
            '*   set ngbehavior=hsa',
          ]
        : []),
      ...about.flatMap(say),
      ...loads,
      ...(proc && byLibrary.length ? libraryLines(proc, opts.corner, say) : []),
      ...(unloaded.length && !isBare
        ? say(
            `no models are loaded for ${names(unloaded)}, because no line that loads them is given. ` +
              'Include the models that these transistors name',
          )
        : []),
    ],
  };
}

/**
 * The sized netlist written for one simulator, which confirms the design in one run. The names below
 * are those of SPICE. Spectre has the same statements in its own language (simulators.ts). ASCII
 * only, except in a line that loads models.
 *
 * - The header: the title, the condition (where given), the verdict, and every table the devices
 *   are sized on with the blocks each sizes. Where no line and no process gives the name of a device,
 *   a line says so.
 * - The form and the models of a device come from the lines that are given for it
 *   (`SpiceTextOptions.lines`), and for ngspice otherwise from its process. A comment names the parameters
 *   of a given line that the netlist leaves out.
 * - The models: for ngspice, where the tables declare one process this export knows (spiceprocess.ts),
 *   its library at the condition's corner, by paths under PDK_ROOT that ngspice finds through its
 *   `sourcepath`; a corner the library does not load is a comment instead. Then the condition's
 *   temperature.
 * - Each sized device, in the order the sheet draws it, is one card per placement: drain, gate,
 *   source and body nodes and its model; in the form of its line or its process (such as an `X`
 *   subcircuit instance with `L`, `W` and `nf=1` in the process's units), otherwise an `M` card with `W`
 *   and `L` in micrometres.
 *   Each card ends in `m`, the number of copies in parallel that make its width (widthCopies), so
 *   each copy is close to the width its table was characterized at. Matched transistors have copies
 *   of one width, as nearly as their widths allow (matchedDevices). Header lines state both rules
 *   and name the matched transistors whose copies differ. A device that did not size is a comment
 *   saying why.
 * - Each element is a card of its kind (`I`, `V`, `R`, `C`) named by its own name; an `I` or `V`
 *   is written between its wires in the record's order, which is SPICE's (current from the first
 *   node through the source to the second; V(first) − V(second) = value).
 * - Each imposed level and each top-sheet port is held by a voltage source to ground at its level,
 *   unless the circuit drawn balances that wire's current itself: current reaches the wire, and the
 *   wiring report's balance leaves nothing for a source to supply there (or, for a wire it does not
 *   balance, current reaches it from both directions, as at an output between an n and a p drain).
 *   A source there would fight the circuit, so the level is a comment instead. A port with no level
 *   is a comment.
 * - A node the sheet says feedback outside it holds (`feedback`) is held by a loop that stands for
 *   that feedback: the port it names sits at its own level plus or minus a large gain times the
 *   wire's departure from its level, read through an inductor and a capacitor large enough that
 *   the loop is closed at DC and open at any frequency the sweep reaches. The sized circuit gives the
 *   sign (spiceloops.ts), and a comment says which way the port moves and that the loop is the
 *   sheet's assumption. Several wires that name one port have one loop on their mean. Where the port
 *   hardly moves the wire, a comment stands for the loop. An imposed wire the circuit balances that
 *   the sheet names no loop for has a comment saying the run needs one.
 * - With a loop, a `.nodeset` line for each wire with a level, because a loop with a high gain has other
 *   solutions with a gate far outside the supplies.
 * - The one port whose source is the input carries `AC 1`; where the ports leave more than one
 *   candidate, or none, a comment says no AC source is written.
 * - The operating point and the AC sweep, and in SPICE, with a loop, the gain at 1 Hz and the unity-gain
 *   frequency at the wire it holds. For ngspice, a control block runs and prints them and quits, so a
 *   batch run (`ngspice -b`) runs each analysis once.
 * - The cards' fields are padded into columns. Every card is named uniquely, compared without case
 *   as SPICE compares names; a name already taken gets a numbered suffix. So does a node whose name
 *   is a word of the simulator's language, and a header line gives both names. Comments wrap at 80
 *   columns.
 *
 * A sheet that is not a circuit has no cards: its text is the header and a line saying so.
 */
export function spiceText(net: SizedNetlist, opts: SpiceTextOptions = {}): string {
  const simulator = SIMULATORS[opts.simulator ?? 'ngspice'];
  const comment = commentWith(simulator.comment);
  const { cardOf, modelOf, notes, models } = formsOf(net, opts, comment);
  const matched = net.circuit ? matchedDevices(net, modelOf) : [];
  const copiesOf = new Map(
    matched.flatMap(({ devices, copies }) => devices.map((d, i) => [d, copies[i]] as const)),
  );
  const head: string[] = [
    ...comment(`${net.title}, sized on characterization tables`),
    ...(opts.condition ? comment(`condition ${opts.condition}`) : []),
    ...comment(`verdict: ${opts.verdict ?? net.verdict}`),
    ...(net.circuit ? comment(tablesRead(net, opts)) : []),
    ...(net.circuit ? [...notes, ...widthNote(net, matched, cardOf, comment)] : []),
  ];
  if (!net.circuit)
    return (
      [
        ...head,
        ...comment(`${net.noCircuit ?? 'The sheet is not a circuit.'} No cards follow.`),
      ].join('\n') + '\n'
    );

  /** The body in order: a transistor as its fields, a part, or a comment line. */
  const body: (string[] | NetlistPart | string)[] = [];
  const note = (text: string): void => void body.push(...comment(text));
  /** Card names already written, without case. */
  const taken = new Set<string>();
  const unique = (name: string): string => {
    let n = name;
    for (let k = 2; taken.has(n.toLowerCase()); k++) n = `${name}_${k}`;
    taken.add(n.toLowerCase());
    return n;
  };
  /** Node names in use, without case, so a node the loop adds is a wire of its own. */
  const nodes = new Set([...wiresOf(net)].map((w) => w.toLowerCase()));
  const freshNode = (name: string): string => {
    let n = name;
    for (let k = 2; nodes.has(n.toLowerCase()); k++) n = `${name}_${k}`;
    nodes.add(n.toLowerCase());
    return n;
  };

  // A wire with the name of a word of the simulator's language has a node name of its own.
  const renamed = new Map(
    [...wiresOf(net)].filter((w) => simulator.reserved.has(w)).map((w) => [w, freshNode(w)]),
  );
  const nodeOf = (w: string): string => renamed.get(w) ?? spiceNode(w);
  if (renamed.size)
    head.push(
      ...comment(
        `nodes: ${[...renamed].map(([w, n]) => `${w} is ${n}`).join(', ')} in this netlist, because ` +
          `${simulator.title} reserves ${renamed.size > 1 ? 'these words' : 'this word'}`,
      ),
    );

  // The models at the condition's corner, and its temperature.
  const lines = [...simulator.opening, ...models];
  if (opts.temp !== undefined && Number.isFinite(opts.temp))
    lines.push(simulator.temperature(opts.temp));

  for (const d of net.devices) {
    const form = cardOf(d);
    const inst = (i: number): string => `${form?.letter === 'X' ? 'X' : ''}${spiceInstance(d, i)}`;
    if (!d.sized || d.W === undefined || d.L === undefined) {
      note(`${inst(0)} is not sized${d.error ? `: ${d.error}` : ''}`);
      continue;
    }
    // Copies of the table's width in parallel, as the table scales; one device of the full width
    // where the table's width is not known, which the note under the header says.
    const m = copiesOf.get(d) ?? 1;
    d.placements.forEach((p, i) => {
      const at = [p.d, p.g, p.s, p.b].map(nodeOf) as [string, string, string, string];
      const card = form
        ? spiceProcessCard(form, spiceInstance(d, i), at, modelOf(d), d.W! / m, d.L!, m)
        : [
            spiceInstance(d, i),
            ...at,
            modelOf(d),
            ...simulator.sizes(spiceMicrons(d.W! / m), spiceMicrons(d.L!), m),
          ];
      card[0] = unique(card[0]);
      body.push(simulator.transistor(card));
    });
    if (opts.operatingPoint) {
      const pt = (['id', 'vgs', 'vds', 'vsb'] as const)
        .filter((k) => d.point[k] !== undefined)
        .map((k) => `${k}=${spiceNumber(d.point[k]!)}`);
      if (pt.length) note(`${inst(0)} operating point: ${pt.join(' ')}`);
    }
  }

  for (const el of net.elements) {
    const name = unique(spiceElement(el));
    const [from, to] = el.between;
    const ends = [nodeOf(from), nodeOf(to)] as const;
    if (el.value === undefined)
      note(`${name} ${ends.join(' ')}: ${String(el.expr)} did not evaluate, so it has no value`);
    else body.push({ kind: el.kind, name, nodes: ends, value: el.value });
  }
  // A part that is left out for a mistake does not always name its nodes.
  for (const part of net.unsupported)
    note(
      `${whyUnknown(part)}, so this netlist leaves it out.` +
        (part.leftOut ? '' : ` Its nodes are ${part.nodes.map(nodeOf).join(', ')}`),
    );

  // Whether the circuit drawn balances a wire's current itself, so a source there would fight it.
  // Where the wiring report balances the wire, by what it leaves for a source to supply, against a
  // millionth of the largest current drawn; elsewhere, by whether current reaches the wire from
  // both directions (an output between an n and a p drain).
  const dirs = currentDirections(net);
  const residual = new Map((net.wiring?.balance ?? []).map((b) => [b.wire, b.residual]));
  const scale = Math.max(
    0,
    ...net.devices.map((d) => Math.abs(d.point.id ?? 0)),
    ...net.elements.filter((e) => e.kind === 'I').map((e) => Math.abs(e.value ?? 0)),
  );
  const driven = (w: string): boolean => {
    if (!dirs.has(w)) return false;
    const r = residual.get(w);
    return r !== undefined ? Math.abs(r) <= 1e-6 * scale : dirs.get(w)!.size > 1;
  };

  // The loops the sheet declares, where every node of one has a level to hold and its gate moves them.
  const levelOf = (w: string): number | undefined =>
    net.levels.find((l) => l.wire === w)?.value ?? net.wires[w]?.level;
  const fed = new Set(net.feedback.map((f) => f.wire));
  const still = [...net.levels, ...net.ports]
    .map(({ wire }) => wire)
    .filter((w) => levelOf(w) !== undefined && !driven(w) && !fed.has(w));
  const loops = loopsOf(net, still).filter(({ wires, input, move }) => {
    const open = [...wires, input].find((w) => levelOf(w) === undefined);
    const isWeak = typeof move === 'number' && Math.abs(move) * LOOP_GAIN < 1;
    if (open !== undefined || isWeak)
      note(
        `the sheet says feedback through ${input} holds ${andList(wires)}, but ` +
          (open !== undefined ? `${open} has no voltage` : `${input} hardly moves it`) +
          ', so no loop is written',
      );
    return open === undefined && !isWeak;
  });
  const looped = new Set(loops.flatMap(({ wires, input }) => [...wires, input]));

  /** A source that holds a node at a voltage to ground. */
  const voltage = (name: string, node: string, value: number): NetlistPart => ({
    kind: 'V',
    name: unique(name),
    nodes: [node, '0'],
    value,
  });
  const sourced = new Set<string>();
  const ports = new Set(net.ports.map((p) => p.wire));
  /** The plain sources written for ports, by wire: the AC input is one of them. The sheet may hold
   *  a port itself, as it holds an input at the common mode. */
  const portSources = new Map<string, NetlistPart>();
  /** `w is <what>`: a voltage source at its level, or a comment where none can be written. */
  const source = (w: string, level: number | undefined, what: string, port: boolean): void => {
    if (w === GROUND || sourced.has(w) || looped.has(w)) return;
    sourced.add(w);
    if (level === undefined) note(`${w} is ${what}, with no voltage to hold it at`);
    else if (driven(w))
      note(
        `${w} is ${what} at ${formatQuantity(level, 'V', 6)}; the circuit balances its current, so no source is written` +
          (port || net.feedback.some((f) => f.wire === w)
            ? ''
            : '. Where feedback outside the sheet holds it, the run needs that loop, and the sheet does not say which input closes it (feedback)'),
      );
    else {
      const held = voltage(`V${w}`, nodeOf(w), level);
      body.push(held);
      if (ports.has(w)) portSources.set(w, held);
    }
  };
  for (const { wire, value, expr } of net.levels) {
    const what =
      expr === undefined ? 'a node whose voltage the tool finds' : `imposed by the sheet (${expr})`;
    source(wire, value, what, false);
  }
  for (const p of net.ports) source(p.wire, p.level, 'a port', true);

  for (const { wires: held, input: x, move } of loops) {
    const [w] = held;
    const what = held.length > 1 ? `the mean of ${andList(held)}` : w;
    const level = held.reduce((sum, node) => sum + levelOf(node)!, 0) / held.length;
    // The nodes of a mean, as a chain of sources that adds up a share of each.
    const chain =
      held.length > 1 ? held.map((node, i) => freshNode(`${node}_${i ? 'part' : 'mean'}`)) : [w];
    const lp = freshNode(`${w}_loop`);
    const ref = freshNode(`${w}_ref`);
    const base = freshNode(`${x}_dc`);
    const raises = typeof move === 'number' && move > 0;
    note(
      `${what} is held at ${formatQuantity(level, 'V', 6)} by feedback outside the sheet, through ` +
        `${x}: the sheet's assumption. This loop stands for it: it holds ${what} there at DC and ` +
        `opens at AC, where ${x} is at ground. ` +
        (typeof move === 'number'
          ? `In the sized circuit, a rise of ${x} ${raises ? 'raises' : 'lowers'} ${what}, so the ` +
            `loop ${raises ? 'lowers' : 'raises'} ${x} when ${what} is too high.`
          : `A rise at ${what} raises ${x}. This direction is assumed, because ${move.unknown}: if the ` +
            `run leaves ${what} away from its voltage, check the input the sheet names.`),
    );
    if (held.length > 1)
      held.forEach((node, i) =>
        body.push({
          kind: 'E',
          name: unique(`Emean_${node}`),
          nodes: [chain[i], chain[i + 1] ?? '0'],
          control: [nodeOf(node), '0'],
          value: 1 / held.length,
        }),
      );
    body.push(
      voltage(`Vloop_${w}`, ref, level),
      { kind: 'L', name: unique(`Lloop_${w}`), nodes: [nodeOf(chain[0]), lp], value: LOOP_LC },
      { kind: 'C', name: unique(`Cloop_${w}`), nodes: [lp, '0'], value: LOOP_LC },
      voltage(`V${x}`, base, levelOf(x)!),
      {
        kind: 'E',
        name: unique(`Eloop_${w}`),
        nodes: [nodeOf(x), base],
        control: raises ? [ref, lp] : [lp, ref],
        value: LOOP_GAIN,
      },
    );
  }
  if (loops.length > 1)
    note(
      'every loop is open at AC, so a gain there is that of the circuit without the help of the ' +
        'other loops',
    );

  // The AC input: the one port a plain source holds.
  const inputs = [...portSources.keys()];
  if (inputs.length === 1) portSources.get(inputs[0])!.ac = true;
  else
    note(
      inputs.length
        ? `no AC source is written: the sheet does not say which of its ports (${inputs.join(', ')}) is the input; add ${simulator.amplitude} to the source that drives it`
        : 'no AC source is written: no port of the sheet has an imposed voltage here',
    );

  // Pad every field but a card's last into columns, so the cards read as a table.
  const cards = body.map((c) =>
    typeof c === 'string' || Array.isArray(c) ? c : simulator.part(c),
  );
  const width: number[] = [];
  for (const c of cards)
    if (Array.isArray(c))
      c.slice(0, -1).forEach((f, k) => (width[k] = Math.max(width[k] ?? 0, f.length)));
  const cardLines = cards.map((c) =>
    Array.isArray(c)
      ? ascii(c.map((f, k) => (k < c.length - 1 ? f.padEnd(width[k]) : f)).join(' '))
      : c,
  );

  // A loop with a high gain has other solutions far away, with a gate hundreds of volts high. So the
  // operating point starts from the voltages of the sheet.
  const start = loops.length
    ? simulator.startsFrom(
        Object.entries(net.wires).flatMap(([w, { level }]) =>
          w === GROUND || level === undefined ? [] : [[nodeOf(w), level] as const],
        ),
      )
    : [];
  if (start.length) start.unshift(...comment('the run starts from the voltages of the sheet'));

  // The analyses, with what to compare with the sheet.
  const out = inputs.length === 1 && loops.length ? nodeOf(loops[0].wires[0]) : undefined;
  return [...head, ...lines, ...cardLines, ...start, ...simulator.analyses(out)].join('\n') + '\n';
}
