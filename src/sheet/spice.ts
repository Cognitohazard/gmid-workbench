// The sized netlist: one evaluated sheet read back as a circuit a simulator can be given — every
// sized device as instances on named wires with its width, length and channel type, every element
// with its value, every held level, the top sheet's ports with the level the sheet assigns them, and
// the figures the sheet reports, by their sheet names, to compare with what the simulator prints.
//
// It reads a document and its finished result and nothing else: no table, no evaluation, no
// solve. Wires are named the way the DC wiring walk names them (see docs/sheet-format.md,
// "Naming the wires"): a child that wires itself joins the top sheet's namespace through its port
// map, every other wire of it is spelt `block__wire`, and `gnd` is the same wire everywhere. Pure;
// zero DOM.
//
// `spiceText` writes that record as SPICE netlist text: a header comment with the verdict, one
// instance per placement of each sized device, the elements as drawn, and a voltage source for
// every held level and port the circuit on the sheet does not drive itself. It adds no arithmetic:
// every number in the text is one the record holds.

import { compileExpr } from '../derive';
import { scalarScope } from '../expr';
import { formatEng, formatQuantity } from '../units';
import { blockWires, flattened, formatOf, placementsOf } from './nodes';
import type { DesignVerdict } from './states';
import {
  GROUND,
  MAX_BLOCK_DEPTH,
  childPath,
  isObject,
  providePrefix,
  type DeviceNodes,
  type SheetBlock,
  type SheetBlockReport,
  type SheetDoc,
  type SheetElement,
  type SheetResult,
  type SizingReport,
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

/** A wire some sheet of the tree holds (`levels`), with the level it is held at. */
export interface NetlistLevel {
  wire: string;
  value?: number;
  expr: string;
  sheet: string;
}

/** One of the figures a sheet reports: an equation or a param, by its sheet name. */
export interface NetlistFigure {
  name: string;
  value?: number;
  /** The equation's expression; absent for a param. */
  expr?: string;
  unit?: string;
  /** A param the engine solves (solveFor, designConstraint), so its value is an answer. */
  solved?: true;
}

/** What the DC wiring walk reported, in brief, beside the netlist it walked. */
export interface NetlistWiring {
  state: string;
  closureError: number;
  floating: string[][];
  tainted: string[];
  /** The current each held wire's source supplies, and each unbalanced wire's residual [A]. */
  balance: { wire: string; residual: number; held: boolean }[];
  findings: number;
}

export interface SizedNetlist {
  title: string;
  /** False for a sheet that is not a circuit (`nodes: "none"`) or names no wiring; such a
   *  netlist carries figures and nothing else. */
  circuit: boolean;
  /** The verdict of the run the netlist is written from (SheetResult.verdict). */
  verdict: DesignVerdict;
  /** The run's feasibility flag (SheetResult.feasible), still written beside the verdict. */
  feasible: boolean;
  devices: NetlistDevice[];
  elements: NetlistElement[];
  levels: NetlistLevel[];
  /** The top sheet's ports: wires something outside the sheet drives, with the level the sheet's
   *  wiring derives for each (absent where the walk gives it none). */
  ports: { wire: string; level?: number }[];
  /** Every wire a device, element, level or port names, with the level the walk reports. */
  wires: Record<string, { level?: number; held: boolean }>;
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

/** An expression in a finished scope; undefined where it does not evaluate to a finite number. */
function evalIn(src: number | string, values: Record<string, number>): number | undefined {
  if (typeof src === 'number') return Number.isFinite(src) ? src : undefined;
  try {
    const v = compileExpr(src).eval(scalarScope(values));
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The finite members of a record. */
const finite = (r: Record<string, number> | undefined): Record<string, number> =>
  Object.fromEntries(Object.entries(r ?? {}).filter(([, v]) => Number.isFinite(v)));

/** One sheet of the tree whose wires the netlist names: the top, or a child that wires itself. */
interface Level {
  doc: SheetDoc;
  chain: SheetBlock[];
  inst: string;
  report: Pick<SheetBlockReport, 'blocks' | 'sizing' | 'wiringValues' | 'provides'> & {
    values?: Record<string, number>;
  };
  rename: (w: string) => string;
  device?: string;
}

/**
 * The sized netlist of `doc` — the document the run evaluated, with every `ref` resolved (pass
 * what `resolveSheetRefs` returns, bound the way the run was) — read from its result `res`.
 */
export function sizedNetlist(doc: SheetDoc, res: SheetResult): SizedNetlist {
  const errors = res.warnings.filter((w) => w.severity === 'error').map((w) => w.message);
  const params = finite(Object.fromEntries(doc.params.map((p) => [p.name, res.values[p.name]])));
  const figures: NetlistFigure[] = [
    ...doc.params
      .filter((p) => p.solveFor !== undefined || p.designConstraint !== undefined)
      .map((p) => ({
        name: p.name,
        ...(Number.isFinite(res.values[p.name]) ? { value: res.values[p.name] } : {}),
        ...(p.unit ? { unit: p.unit } : {}),
        solved: true as const,
      })),
    ...doc.equations.map((e) => ({
      name: e.name,
      ...(Number.isFinite(res.values[e.name]) ? { value: res.values[e.name] } : {}),
      expr: e.expr,
      ...(e.unit ? { unit: e.unit } : {}),
    })),
  ];
  const verdict = res.verdict?.verdict ?? 'undetermined';
  const base = { title: doc.title, verdict, feasible: res.feasible, params, figures, errors };
  if (formatOf(doc) !== 2 || doc.nodes === 'none' || !res.nodes)
    return {
      ...base,
      circuit: false,
      devices: [],
      elements: [],
      levels: [],
      ports: [],
      wires: {},
    };

  const devices: NetlistDevice[] = [];
  const elements: NetlistElement[] = [];
  const levels: NetlistLevel[] = [];

  const deviceOf = (
    d: SheetDoc,
    path: string,
    device: string | undefined,
    placements: DeviceNodes[],
    sizing: SizingReport | undefined,
    quantities: Record<string, number>,
  ): void => {
    const ok = sizing?.ok === true;
    devices.push({
      path,
      polarity: d.polarity === 'p' ? 'p' : 'n',
      ...(d.polarity === 'p' || d.polarity === 'n' ? {} : { polarityAssumed: true as const }),
      ...(device !== undefined ? { device } : {}),
      sized: ok,
      ...(ok ? { W: sizing.W, L: sizing.L } : {}),
      placements,
      point: ok
        ? {
            id: sizing.id,
            vgs: sizing.vgs,
            ...(sizing.bias?.vds !== undefined ? { vds: sizing.bias.vds } : {}),
            ...(sizing.bias?.vsb !== undefined ? { vsb: sizing.bias.vsb } : {}),
          }
        : {},
      quantities,
      ...(sizing?.error ? { error: sizing.error } : {}),
    });
  };
  const renamed = (ps: DeviceNodes[], rename: (w: string) => string): DeviceNodes[] =>
    ps.map((n) => ({
      d: rename(n.d),
      g: rename(n.g),
      s: rename(n.s),
      b: rename(n.b),
      ...(n.intent ? { intent: n.intent } : {}),
    }));

  // The walk's levels, top down: each sheet that names wires, with how it names them.
  const visit = (lv: Level, depth: number): void => {
    const { doc: d, report } = lv;
    const values = lv.report.values;
    // The sheet's own device, where it wires it itself (only format version 2 reads `nodes`).
    const own = formatOf(d) === 2 ? placementsOf(d.nodes) : undefined;
    if (d.givens && own)
      deviceOf(
        d,
        lv.inst,
        lv.device,
        renamed(own, lv.rename),
        report.sizing,
        lv.inst === ''
          ? finite(Object.fromEntries(OWN_QUANTITIES.map((k) => [k, values?.[k] as number])))
          : finite(report.provides),
      );
    const wiring = lv.inst === '' ? undefined : report.wiringValues;
    const levelsIn: unknown = d.levels;
    for (const [w, e] of Object.entries(isObject(levelsIn) ? levelsIn : {})) {
      if (typeof e !== 'string') continue;
      const v = values ? evalIn(e, values) : wiring?.levels[w];
      levels.push({
        wire: lv.rename(w),
        ...(v !== undefined ? { value: v } : {}),
        expr: e,
        sheet: lv.inst,
      });
    }
    for (const el of Array.isArray(d.elements) ? d.elements : []) {
      const v = values ? evalIn(el.value, values) : wiring?.elements[el.name];
      elements.push({
        name: `${providePrefix(lv.chain)}${el.name}`,
        kind: el.kind,
        between: [lv.rename(el.between[0]), lv.rename(el.between[1])],
        ...(v !== undefined ? { value: v } : {}),
        expr: el.value,
        sheet: lv.inst,
      });
    }
    if (depth >= MAX_BLOCK_DEPTH) return;
    (Array.isArray(d.blocks) ? d.blocks : []).forEach((b, i) => {
      const kid = b?.doc;
      const kidReport = report.blocks?.[i];
      if (!kid || !kidReport) return;
      const device = b.device ?? lv.device;
      const chain = [...lv.chain, b];
      const inst = childPath(lv.inst, b.name);
      // A child the block wires: its device on the parent's wires.
      const byBlock = placementsOf(blockWires(d, b));
      if (byBlock && kid.givens)
        deviceOf(
          kid,
          inst,
          device,
          renamed(byBlock, lv.rename),
          kidReport.sizing,
          finite(kidReport.provides),
        );
      if (!flattened(kid)) return;
      // A child that wires itself joins the walk through its port map.
      const prefix = providePrefix(chain);
      const declared = new Set(Array.isArray(kid.ports) ? kid.ports : []);
      const map = isObject(b.ports) ? b.ports : {};
      const rename = (w: string): string => {
        if (w === GROUND) return GROUND;
        const to = declared.has(w) ? map[w] : undefined;
        return typeof to === 'string' ? lv.rename(to) : `${prefix}${w}`;
      };
      visit({ doc: kid, chain, inst, report: kidReport, rename, device }, depth + 1);
    });
  };
  visit(
    {
      doc,
      chain: [],
      inst: '',
      report: { ...res, provides: {} },
      rename: (w) => w,
    },
    0,
  );

  const walked = res.nodes.levels;
  const held = new Set(levels.map((l) => l.wire));
  const wires: SizedNetlist['wires'] = {};
  const name = (w: string): void => {
    if (wires[w]) return;
    const lvl = walked[w]?.level;
    wires[w] = { ...(lvl !== undefined ? { level: lvl } : {}), held: held.has(w) || w === GROUND };
  };
  for (const dev of devices) for (const p of dev.placements) [p.d, p.g, p.s, p.b].forEach(name);
  for (const el of elements) el.between.forEach(name);
  for (const l of levels) name(l.wire);
  const ports = (Array.isArray(doc.ports) ? doc.ports : []).map((w) => {
    name(w);
    const lvl = walked[w]?.level;
    return { wire: w, ...(lvl !== undefined ? { level: lvl } : {}) };
  });
  devices.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));

  return {
    ...base,
    circuit: true,
    devices,
    elements,
    levels,
    ports,
    wires: Object.fromEntries(Object.entries(wires).sort(([x], [y]) => (x < y ? -1 : 1))),
    wiring: {
      state: res.nodes.state,
      closureError: res.nodes.closureError,
      floating: res.nodes.floating,
      tainted: res.nodes.tainted,
      balance: res.nodes.balance.map((b) => ({
        wire: b.wire,
        residual: b.residual,
        held: b.held,
      })),
      findings: res.nodes.findings,
    },
  };
}

/** How a SPICE netlist is written from a sized netlist (`spiceText`). */
export interface SpiceTextOptions {
  /** The model name a device's instances are written with. By default the device id the device is
   *  bound through, else `nmos` or `pmos` by its channel type. */
  readonly model?: (d: NetlistDevice) => string;
  /** The condition the design was sized at, for the header. */
  readonly condition?: string;
  /** Lines the header carries after the verdict: why the verdict is what it is. */
  readonly notes?: readonly string[];
  /** The verdict the header states, where the reader was shown another word for the same run (a
   *  design held at another condition); by default the record's. */
  readonly verdict?: string;
  /** Write each device's operating point as a comment under its instances. */
  readonly operatingPoint?: boolean;
}

/** A number as a SPICE value: engineering notation with the SPICE suffixes, six significant
 *  figures, so it reads back (parseEng) to the record’s value within five parts in a million. */
export const spiceNumber = (x: number): string => formatEng(x, 6);

/** A wire as a SPICE node: ground is node 0. */
export const spiceNode = (w: string): string => (w === GROUND ? '0' : w);

/** A device's instance name for one placement: `M` and its block path (`self` for the top
 *  sheet's own device), with the placement's index where it has several. */
export function spiceInstance(d: NetlistDevice, i: number): string {
  const base = `M${d.path.replace(/\./g, '_') || 'self'}`;
  return d.placements.length > 1 ? `${base}_${i}` : base;
}

/** A comment line: SPICE reads nothing after `*` at the start of a line. Line breaks in the text
 *  become new comment lines, so no text can end up read as a card. */
const comment = (text: string): string[] => text.split(/\r?\n/).map((l) => `* ${l}`.trimEnd());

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

/**
 * The sized netlist written as SPICE netlist text, for a simulator to confirm.
 *
 * - The header comment gives the title, the condition (where given), the verdict and the notes.
 * - Each sized device is one `M` card per placement: drain, gate, source and body nodes, its
 *   model, `W` and `L`. A device that did not size is a comment saying why.
 * - Each element is a card of its kind (`I`, `V`, `R`, `C`) named by its unique name; an `I` or
 *   `V` is written between its wires in the record's order, which is SPICE's (current from the
 *   first node through the source to the second; V(first) − V(second) = value).
 * - Each held level and each top-sheet port is held by a voltage source to ground at its level,
 *   unless the circuit drawn balances that wire's current itself: current reaches the wire, and the
 *   wiring report's balance leaves nothing for a source to supply there (or, for a wire it does not
 *   balance, current reaches it from both directions, as at an output between an n and a p drain).
 *   A source there would fight the circuit, so the level is a comment instead. A port with no level
 *   is a comment.
 * - Every card is named uniquely, compared without case as SPICE compares names; a name already
 *   taken gets a numbered suffix.
 * - The run's error-severity warnings follow the notes in the header.
 *
 * A sheet that is not a circuit has no cards: its text is the header and a line saying so.
 */
export function spiceText(net: SizedNetlist, opts: SpiceTextOptions = {}): string {
  const model =
    opts.model ?? ((d: NetlistDevice) => d.device ?? (d.polarity === 'p' ? 'pmos' : 'nmos'));
  const lines: string[] = [
    ...comment(`${net.title}, sized on characterization tables`),
    ...(opts.condition ? comment(`condition ${opts.condition}`) : []),
    ...comment(`verdict: ${opts.verdict ?? net.verdict}`),
    ...(opts.notes ?? []).flatMap(comment),
    ...net.errors.flatMap((e) => comment(`error: ${e}`)),
    ...(opts.operatingPoint
      ? comment("operating points as sized: id in A, biases in V in each table's axis convention")
      : []),
  ];
  if (!net.circuit) {
    lines.push(...comment('this sheet is not a circuit: it names no wiring, so no cards follow'));
    return lines.join('\n') + '\n';
  }

  /** Card names already written, without case. */
  const taken = new Set<string>();
  const unique = (name: string): string => {
    let n = name;
    for (let k = 2; taken.has(n.toLowerCase()); k++) n = `${name}_${k}`;
    taken.add(n.toLowerCase());
    return n;
  };

  for (const d of net.devices) {
    if (!d.sized || d.W === undefined || d.L === undefined) {
      const name = spiceInstance(d, 0);
      lines.push(...comment(`${name} is not sized${d.error ? `: ${d.error}` : ''}`));
      continue;
    }
    d.placements.forEach((p, i) => {
      const nodes = [p.d, p.g, p.s, p.b].map(spiceNode).join(' ');
      lines.push(
        `${unique(spiceInstance(d, i))} ${nodes} ${model(d)} W=${spiceNumber(d.W!)} L=${spiceNumber(d.L!)}`,
      );
    });
    if (opts.operatingPoint) {
      const pt = (['id', 'vgs', 'vds', 'vsb'] as const)
        .filter((k) => d.point[k] !== undefined)
        .map((k) => `${k}=${spiceNumber(d.point[k]!)}`);
      if (pt.length)
        lines.push(...comment(`${spiceInstance(d, 0)} operating point: ${pt.join(' ')}`));
    }
  }

  for (const el of net.elements) {
    const card = `${unique(`${el.kind}${el.name}`)} ${el.between.map(spiceNode).join(' ')}`;
    if (el.value === undefined)
      lines.push(...comment(`${card}: ${String(el.expr)} did not evaluate, so it has no value`));
    else lines.push(`${card} ${spiceNumber(el.value)}`);
  }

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
  const sourced = new Set<string>();
  /** `w is <what>`: a voltage source at its level, or a comment where none can be written. */
  const source = (w: string, level: number | undefined, what: string): void => {
    if (w === GROUND || sourced.has(w)) return;
    sourced.add(w);
    if (level === undefined) lines.push(...comment(`${w} is ${what}, with no level to hold it at`));
    else if (driven(w))
      lines.push(
        ...comment(
          `${w} is ${what} at ${formatQuantity(level, 'V', 6)}; the circuit balances its current, so no source is written`,
        ),
      );
    else lines.push(`${unique(`V${w}`)} ${spiceNode(w)} 0 ${spiceNumber(level)}`);
  };
  for (const l of net.levels) source(l.wire, l.value, `held by the sheet (${l.expr})`);
  for (const p of net.ports) source(p.wire, p.level, 'a port');
  return lines.join('\n') + '\n';
}
