// The input range of a sized design: the lowest and the highest input common-mode voltage at which
// every transistor stays in saturation, and what sets each end. Where the sheet makes a least headroom
// critical, a transistor must also keep that headroom.
//
// The sheet solves a node for a typed input voltage. At an end of the range one transistor has
// |V_DS| = V_DSAT, or its least headroom more. So the sheet is asked the other way round: that relation
// takes the place of the one that solves the node, the same search finds the node, and the input
// voltage is then a result. The checks of each such run show whether another transistor limits first.
// Where another search of the sheet has no answer that way, the end is searched between two input
// voltages at which the design is known.
//
// The range is a result. It never changes a number, a check or a verdict.
//
// Pure; zero DOM.

import type { ConditionKey, OutsideTable } from '../types';
import {
  OWN_DEVICE,
  headroomOf,
  type SheetDoc,
  type SheetRefIndex,
  type SheetResult,
  type SheetVar,
} from '../sheet';
import {
  coveredBy,
  inSaturation,
  leastHeadroomFor,
  leastHeadroomsOf,
  replaceTyped,
  solvedRelation,
  type LinedSheet,
  type TransistorLine,
} from '../sheet/lines';
import { flatCircuit } from '../sheet/flat';
import { openedSheet } from '../sheet/resolve';
import { wiringOf } from '../sheet/ranges';
import { partsOf, reach, relationsOf, treeOf } from '../sheet/structure';
import type { Item, ItemKind, SampleStop, SearchEnd } from '../sheet/states';
import {
  GROUND,
  PATH_SEP,
  REGION_CHECK_ID,
  blockPath,
  engineSolved,
  holds,
  isHardCheck,
  joinProvide,
  rangePoints,
  treeCheckResults,
  type DeviceNodes,
} from '../sheet/types';
import {
  answered,
  circuitOf,
  evaluateHeld,
  heldAt,
  type HeldDesign,
  type HeldOptions,
} from './held';
import type { CharacterizedDevice, DeviceLookup } from './index';

/** What a transistor needs above V_DSAT: its critical least headroom [V]. Absent where the sheet asks
 *  for no more than saturation. */
interface Needs {
  readonly least?: number;
}

/** What sets an end of the input range. */
export type InputLimit =
  /** The transistor, by its block path, that leaves saturation beyond the end, or that has less than
   *  its least headroom there. */
  | ({ readonly kind: 'transistor'; readonly device: string } & Needs)
  /** No transistor does: the end is the supply, or ground. */
  | { readonly kind: 'rail' }
  /** No transistor does up to here, and beyond it a device is read past the end of its table. The
   *  end of the circuit lies further out. */
  | { readonly kind: 'table'; readonly outside: OutsideTable };

/** Why an end of the input range has no number. */
export type InputGap =
  /** The transistor is out of saturation at the typed input voltage, or has less than its least
   *  headroom, and no input voltage was found at which it has enough. So there is no range. */
  | ({ readonly kind: 'out'; readonly device: string } & Needs)
  /** The same at the input voltage `at`, so the end lies further in. The voltage where the transistor
   *  has just enough was not found. */
  | ({ readonly kind: 'inside'; readonly device: string; readonly at: number } & Needs)
  /** The design gives no answer where the end was looked for: the items that failed there. */
  | { readonly kind: 'no-answer'; readonly stop: SampleStop };

export type InputEnd =
  | { readonly value: number; readonly by: InputLimit }
  | { readonly value?: undefined; readonly why: InputGap };

/** The input range of a sized design at one condition. */
export interface InputRange {
  /** The param that holds the typed input voltage. */
  readonly input: string;
  /** The typed input voltage. */
  readonly typed: number;
  /** What the operating range sets beside the input voltage, for example the supply. */
  readonly set: Readonly<Record<string, number>>;
  /** Ground and the supply. Absent where the design gives no answer at the typed input voltage. */
  readonly rails?: readonly [number, number];
  /** The ends. Where `low` is above `high`, no input voltage was found that keeps every transistor
   *  in saturation. */
  readonly low: InputEnd;
  readonly high: InputEnd;
  /** The range of the input voltage that the sheet asks for. Absent where it asks for none. */
  readonly asked?: readonly [number, number];
  /** Whether the asked range lies inside the ends. Absent where nothing is asked, or where the ends
   *  that have a number do not decide it. */
  readonly status?: 'pass' | 'fail';
  /** The smaller distance from an end of the asked range to the end of the input range, negative
   *  where it lies outside. Absent where `status` is, and where it fails at a voltage between the
   *  ends (InputGap). */
  readonly margin?: number;
  /** The margin is at least this: the end it is taken from is the end of a table. */
  readonly atLeast?: true;
}

/** The input common-mode voltage of a sheet, as the sheet states it. */
export interface InputVoltage {
  /** The param that holds the typed input voltage. */
  readonly name: string;
  /** The checks that compare it with an end of the range that the sheet asks for. The input range
   *  shows the same comparison. */
  readonly checks: readonly string[];
}

// --- the input of a sheet -------------------------------------------------------------------------

/** The text of one side of a relation or a check, where the file writes one. */
const textOf = (side: unknown): string => (typeof side === 'string' ? side.trim() : '');

/** The input voltage of a sheet: a typed voltage, and the node the sheet solves for it. */
interface Input {
  readonly name: string;
  /** The param the relation solves. */
  readonly node: SheetVar;
  /** The other side of the relation: the input voltage as the circuit gives it. */
  readonly given: string;
  readonly side: 'lhs' | 'rhs';
}

/**
 * The input voltage of a sheet: the typed voltage that a solved node must give at the gates of a
 * differential pair. The relation of the node has that voltage alone on one side, and its other side
 * reads the gate-source voltage of the pair, or of one of its two transistors. The two have different
 * gates, or share a source node. Each gate that the relation reads sits on an input, which is a wire
 * with a port, or a wire held at that voltage. Undefined where the sheet has no such voltage.
 *
 * Undefined too where an ideal current source is the tail of the pair. That source works at any
 * voltage, so the range would be wider than that of any real tail.
 */
function inputOf(sheet: LinedSheet): Input | undefined {
  const { ports, levels } = sheet;
  const tree = treeOf(sheet);
  const { devices, elements } = flatCircuit(tree.levels.values());
  const ideal = new Set(
    elements.flatMap(({ element, from, to }) => (element.kind === 'I' ? [from, to] : [])),
  );
  for (const node of sheet.params) {
    const relation = solvedRelation(node);
    if (!relation) continue;
    for (const side of ['lhs', 'rhs'] as const) {
      const name = textOf(relation[side]);
      const typed = sheet.params.find((p) => p.name === name);
      if (!typed || typed.unit !== 'V' || engineSolved(typed) || holds(typed)) continue;
      const given = textOf(relation[side === 'lhs' ? 'rhs' : 'lhs']);
      // The gate-source voltages it reads, through the sheet's equations.
      const reads = reach(tree.reads(given, '').ids, (id) =>
        partsOf(id).kind === 'equation' ? relationsOf(tree.graph).get(id)?.reads : undefined,
      );
      const read = new Set(
        [...tree.levels.keys()].filter((path) => reads.has(`d:${path}vgs`)).map(blockPath),
      );
      const placed = devices.flatMap((d) => (read.has(d.name) ? d.wires : []));
      const sources = new Set(placed.map((w) => w.s).filter((w) => w !== GROUND));
      const partners = devices.flatMap((d) => d.wires.filter((w) => sources.has(w.s)));
      const isInput = ({ g }: DeviceNodes): boolean =>
        ports?.includes(g) === true || textOf(levels?.[g]) === name;
      const inputs = new Set([...placed, ...partners].filter(isInput).map((w) => w.g));
      if (inputs.size > 1 && placed.every(isInput) && !placed.some((w) => ideal.has(w.s)))
        return { name, node, given, side };
    }
  }
  return undefined;
}

// --- the transistors that must be in saturation ---------------------------------------------------

/** A critical least headroom, of the sheet or of a block. */
interface Least {
  /** The blocks down to the sheet that states it, and its limit in the names of that sheet. */
  readonly path: readonly string[];
  readonly min: string;
  /** Its key in the tree of check results. */
  readonly key: string;
  /** The transistors that it covers, by block path. */
  readonly devices: readonly string[];
}

function leastIn(sheet: LinedSheet, path: readonly string[] = []): Least[] {
  const prefix = path.map((name) => name + PATH_SEP).join('');
  return [
    ...leastHeadroomsOf(sheet)
      .filter(({ kind }) => isHardCheck(kind))
      .map((h) => ({
        path,
        min: h.min,
        key: prefix + h.id,
        devices: coveredBy(sheet, h, prefix).map(({ device }) => device),
      })),
    ...sheet.blocks.flatMap((b) => (b.doc ? leastIn(b.doc, [...path, b.name]) : [])),
  ];
}

/** A name that nothing in the sheet has. */
function freeName(sheet: LinedSheet, name: string): string {
  const taken = [...sheet.params, ...sheet.equations].some((x) => x.name === name);
  return taken ? freeName(sheet, `${name}_`) : name;
}

/** The sheet with one equation more: V_DS - V_DSAT of the transistor at `path`, and its name. Each
 *  block on the way down hands the value up. */
function withHeadroom(
  sheet: LinedSheet,
  path: readonly string[],
  line: TransistorLine,
): { sheet: LinedSheet; name: string } {
  const name = freeName(sheet, 'headroom');
  const [first, ...rest] = path;
  const put = (s: LinedSheet, expr: string): { sheet: LinedSheet; name: string } => ({
    sheet: { ...s, equations: [...s.equations, { name, expr, unit: 'V' }] },
    name,
  });
  const vds = `abs(${line.states.vds!.expr})`;
  if (first === undefined) return put(sheet, `${vds} - vdsat`);
  const block = sheet.blocks.find((b) => b.name === first);
  if (block?.doc) {
    const below = withHeadroom(block.doc, rest, line);
    const doc = { ...below.sheet, provides: [...(below.sheet.provides ?? []), below.name] };
    const blocks = sheet.blocks.map((b) => (b === block ? { ...b, doc } : b));
    return put({ ...sheet, blocks }, joinProvide(first, below.name));
  }
  const expr = `${vds} - ${joinProvide(first, 'vdsat')}`;
  const { block: small } = line;
  if (!small) return put(sheet, expr);
  // The line of a small sheet gives only what that sheet provides.
  const { doc } = small;
  const own = { ...small, doc: { ...doc, provides: [...(doc.provides ?? []), 'vdsat'] } };
  const transistors = sheet.transistors.map((t) => (t === line ? { ...t, block: own } : t));
  return put({ ...sheet, transistors }, expr);
}

/** The sheet with one equation more, `expr` in the names of the block at `path`, and its name. Each block
 *  on the way down hands the value up. */
function withVoltage(
  sheet: LinedSheet,
  [first, ...rest]: readonly string[],
  expr: string,
): { sheet: LinedSheet; name: string } {
  const name = freeName(sheet, 'least');
  const put = (s: LinedSheet, value: string): { sheet: LinedSheet; name: string } => ({
    sheet: { ...s, equations: [...s.equations, { name, expr: value, unit: 'V' }] },
    name,
  });
  const block = sheet.blocks.find((b) => b.name === first);
  if (!block?.doc) return put(sheet, expr);
  const below = withVoltage(block.doc, rest, expr);
  const doc = { ...below.sheet, provides: [...(below.sheet.provides ?? []), below.name] };
  const blocks = sheet.blocks.map((b) => (b === block ? { ...b, doc } : b));
  return put({ ...sheet, blocks }, joinProvide(block.name, below.name));
}

// --- one evaluation -------------------------------------------------------------------------------

/** One evaluation of the design: the input voltage, and for each transistor that must be in
 *  saturation, by block path, the headroom that it must keep (`least`, zero for saturation alone) and
 *  how far V_DS - V_DSAT is above that (`headroom`). Where it has no answer: its items, which say
 *  why. */
type Read =
  | {
      readonly at: number;
      readonly headroom: ReadonlyMap<string, number>;
      readonly least: ReadonlyMap<string, number>;
    }
  | { readonly at?: undefined; readonly items: readonly Item[] };

function readOf(res: SheetResult | undefined, input: Input, limits: readonly Least[]): Read {
  const run = { checks: res?.checks ?? [], blocks: res?.blocks, items: res?.items };
  const checks = treeCheckResults(run);
  const least = new Map<string, number>();
  const headroom = new Map(
    headroomOf(run).map(({ device, here }) => {
      const asked = limits.flatMap(({ key, devices }) =>
        devices.includes(device) ? [checks.get(key)?.rhsValue ?? NaN] : [],
      );
      const needs = Math.max(0, ...asked);
      least.set(device || OWN_DEVICE, needs);
      return [device || OWN_DEVICE, (here?.headroom ?? NaN) - needs] as const;
    }),
  );
  const at = answered(res)?.values[input.name];
  return at !== undefined && [at, ...headroom.values()].every(Number.isFinite)
    ? { at, headroom, least }
    : { items: res?.items ?? [] };
}

/** A transistor with what it needs above V_DSAT in one evaluation. */
const needing = (device: string, read: Read): { device: string } & Needs => {
  const least = (read.at !== undefined && read.least.get(device)) || 0;
  return { device, ...(least > 0 ? { least } : {}) };
};

/** How far a saturation margin may read below zero at an end that was found, in volts: more than
 *  the tolerance of the search, and less than any margin a designer reads. */
const END_TOL = 1e-5;

/** How closely V_DS and V_DSAT agree at a limit that `Limits.between` finds, in volts, and how many
 *  input voltages it tries. */
const LIMIT_TOL = 1e-6;
const TRIES = 12;

/** The step to a second input voltage, in volts, where the typed one is itself a limit. */
const STEP = 1e-3;

/** The transistors with less headroom than they need in one evaluation, the furthest out first. */
const outIn = (read: Read): string[] =>
  read.at === undefined
    ? []
    : [...read.headroom]
        .filter(([, v]) => v < -END_TOL)
        .sort(([, a], [, b]) => a - b)
        .map(([device]) => device);

const NEEDED: ReadonlySet<ItemKind> = new Set(['sheet', 'device', 'search']);

/** Why an evaluation has no answer: each failed item that a design needs, or each check of the headroom
 *  of a transistor without a number. */
const noAnswer = (items: readonly Item[]): InputGap => ({
  kind: 'no-answer',
  stop: {
    failed: items.flatMap((i) =>
      i.status === 'failed' &&
      (NEEDED.has(i.kind) ||
        ((i.name === REGION_CHECK_ID || leastHeadroomFor(i.name) !== undefined) &&
          i.cause.kind === 'cannot-evaluate'))
        ? [{ kind: i.kind, path: i.path, name: i.name, cause: i.cause }]
        : [],
    ),
  },
});

// --- the design at any input voltage ----------------------------------------------------------------

type Side = 'low' | 'high';

/** The held design with its node free to move from where the design has it. */
class Design {
  /** The design at the typed input voltage. */
  readonly start: Read;
  /** Ground and the supply. */
  readonly rails: readonly [number, number];
  readonly lines: ReadonlyMap<string, TransistorLine>;
  readonly #least: readonly Least[];
  readonly #values: SheetResult['values'];

  constructor(
    readonly held: HeldDesign,
    readonly input: Input,
    /** What the operating range sets beside the input voltage. */
    readonly set: Readonly<Record<string, number>>,
  ) {
    const res = evaluateHeld(held, set);
    this.#least = leastIn(held.sheet);
    this.start = readOf(res, input, this.#least);
    this.lines = new Map(
      inSaturation(held.sheet).flatMap(({ device, line }) =>
        line ? [[device || OWN_DEVICE, line]] : [],
      ),
    );
    this.#values = res?.values ?? {};
    const { levels: stated } = held.sheet;
    const levels = Object.entries(res?.nodes?.levels ?? {}).flatMap(([wire, { level, seed }]) =>
      seed && textOf(stated?.[wire]) !== input.name ? [level] : [],
    );
    this.rails = [Math.min(0, ...levels), Math.max(0, ...levels)];
  }

  /** The sheet with the node `open` searched between ground and the supply. The author's search range
   *  suits the typed input voltage only. The range is as wide on both sides of where the design has the
   *  node, because a search whose ends give no answer goes on from the middle of its range. */
  #searched(sheet: LinedSheet, open: string): LinedSheet {
    const [ground, supply] = this.rails;
    const at = this.#values[open] ?? NaN;
    const reach = Math.max(at - ground, supply - at);
    const range = { min: at - reach, max: at + reach };
    return {
      ...sheet,
      params: sheet.params.map((p) => (p.name === open ? { ...p, ...range } : p)),
    };
  }

  #read(sheet: LinedSheet, set: Readonly<Record<string, number>>): Read {
    return readOf(evaluateHeld({ ...this.held, sheet }, set), this.input, this.#least);
  }

  /** The design at an input voltage. */
  at(value: number): Read {
    const { name, node } = this.input;
    return this.#read(this.#searched(this.held.sheet, node.name), { ...this.set, [name]: value });
  }

  /** The design where one transistor has V_DS = V_DSAT, or the least headroom more that it needs. The
   *  input voltage is then what the circuit gives, in place of the typed value. */
  atLimitOf(device: string): Read {
    const { sheet } = this.held;
    const path = device === OWN_DEVICE ? [] : device.split(PATH_SEP);
    const wide = withHeadroom(sheet, path, this.lines.get(device)!);
    let limited = wide.sheet;
    const least = this.#least.flatMap(({ devices, path: at, min }) => {
      if (!devices.includes(device)) return [];
      const { sheet, name } = withVoltage(limited, at, min);
      limited = sheet;
      return [name];
    });
    const limit = { lhs: wide.name, rhs: least.length ? `max(0, ${least.join(', ')})` : '0' };
    const { doc, open } = replaceTyped(limited, this.input.name, limit);
    return this.#read(this.#searched(doc, open), this.set);
  }

  /** The transistors whose channel joins the node to another one: their V_DS follows the node. */
  onNode(): string[] {
    const node = this.input.node.name;
    const wiring = wiringOf(circuitOf(this.held), [node])?.wires.get(node);
    return [...(wiring?.below ?? []), ...(wiring?.above ?? [])]
      .map((d) => d.device)
      .filter((d) => this.lines.has(d));
  }
}

// --- the two ends ---------------------------------------------------------------------------------

/** Where one transistor has just the headroom that it needs: `at` is the input voltage there, and `side`
 *  the end of the range it limits. */
interface Limit {
  readonly device: string;
  readonly side: Side;
  readonly read: Read & { readonly at: number };
}

/** The limits found so far for a design. */
class Limits {
  readonly found: Limit[] = [];
  readonly tried = new Set<string>();
  constructor(
    readonly design: Design,
    readonly typed: number,
  ) {}

  has(device: string): boolean {
    return this.found.some((l) => l.device === device);
  }

  /** Searches the limit of a transistor, once. The sheet's own searches run at each trial of that
   *  search, and on some sheets one of them has no answer there. `between` is for those. */
  find(device: string): void {
    if (this.tried.has(device)) return;
    this.tried.add(device);
    const read = this.design.atLimitOf(device);
    if (read.at === undefined) return;
    // The transistor is in saturation on one side of its limit. The typed input voltage shows which,
    // or one next to it where that is itself the limit.
    const near = Math.abs(read.at - this.typed) < END_TOL;
    const other = near ? this.design.at(this.typed + STEP) : this.design.start;
    const saturated = other.at !== undefined && other.headroom.get(device)! >= 0;
    const above = near || this.typed > read.at;
    this.found.push({ device, side: above === saturated ? 'low' : 'high', read });
  }

  /**
   * Searches the limit of a transistor that `find` did not find, and says whether it has one now. It
   * lies between two input voltages where the design is known: `read` and the ones read before. The
   * transistor is in saturation at one and out of it at the other, and the nearest such two are used.
   *
   * Each trial is the whole design at one input voltage. The next one is where a straight line through
   * the two margins crosses zero. A margin that stays for a second trial counts half, so both sides
   * close in.
   */
  between(device: string, read: Read): boolean {
    if (this.has(device)) return false;
    const known = [this.design.start, read, ...this.found.map((l) => l.read)].flatMap((r) =>
      r.at === undefined ? [] : [{ at: r.at, by: r.headroom.get(device)! }],
    );
    const [pair] = known
      .filter((k) => k.by >= 0)
      .flatMap((on) => known.filter((k) => k.by < 0).map((off) => ({ on, off })))
      .sort((a, b) => Math.abs(a.on.at - a.off.at) - Math.abs(b.on.at - b.off.at));
    if (!pair) return false;
    let { on, off } = pair;
    const side = off.at > on.at ? 'high' : 'low';
    let last: 'on' | 'off' | undefined;
    for (let i = 0; i < TRIES; i++) {
      const trial = this.design.at(on.at + ((off.at - on.at) * on.by) / (on.by - off.by));
      if (trial.at === undefined) return false;
      const by = trial.headroom.get(device)!;
      if (Math.abs(by) < LIMIT_TOL) {
        this.found.push({ device, side, read: trial });
        return true;
      }
      const now = by > 0 ? 'on' : 'off';
      const halved = last === now ? 0.5 : 1;
      if (now === 'on')
        [on, off] = [
          { at: trial.at, by },
          { ...off, by: off.by * halved },
        ];
      else
        [on, off] = [
          { ...on, by: on.by * halved },
          { at: trial.at, by },
        ];
      last = now;
    }
    return false;
  }

  /** The innermost limit of one end, between ground and the supply. */
  innermost(side: Side): Limit | undefined {
    const [ground, supply] = this.design.rails;
    return this.found
      .filter((l) => l.side === side && l.read.at > ground && l.read.at < supply)
      .sort((a, b) => (side === 'low' ? b.read.at - a.read.at : a.read.at - b.read.at))[0];
  }

  /** Whether a transistor is out of saturation at `at` because of its limit of the other end. */
  passed(device: string, at: number, side: Side): boolean {
    const limit = this.found.find((l) => l.device === device);
    if (!limit || limit.side === side) return false;
    return side === 'low' ? limit.read.at < at : limit.read.at > at;
  }
}

/** The end where no transistor is known to limit, and the design there: the rail, or the last input
 *  voltage before a device is read beyond its table. */
function outermost(design: Design, side: Side): { end: InputEnd; read: Read } {
  const rail = design.rails[side === 'low' ? 0 : 1];
  let read = design.at(rail);
  if (read.at !== undefined) return { end: { value: rail, by: { kind: 'rail' } }, read };
  const why = noAnswer(read.items);
  // The search of the node runs at each trial of another search that it depends on, and what it gives
  // is from one of those trials. So the voltage found first can lie a little past the end. The
  // evaluation there has no answer, and it gives a voltage nearer to the end.
  for (let i = 0; i < TRIES && read.at === undefined; i++) {
    const last = lastBefore(design, read.items, rail);
    if (!last) break;
    read = design.at(last.at + (side === 'low' ? END_TOL : -END_TOL));
    if (read.at !== undefined && last.outside)
      return { end: { value: read.at, by: { kind: 'table', outside: last.outside } }, read };
  }
  return { end: { why }, read };
}

/** The input voltage nearest the rail at which the failed search of the node still had an answer, and
 *  what was read outside its table beyond it. */
function lastBefore(
  { input }: Design,
  items: readonly Item[],
  rail: number,
): { at: number; outside?: OutsideTable } | undefined {
  const search = items.find(
    (i) => i.kind === 'search' && i.path.length === 0 && i.name === input.node.name,
  );
  const data = search?.status === 'failed' ? search.cause.data : undefined;
  const given = (e: SearchEnd): number => (input.side === 'lhs' ? e.rhs : e.lhs);
  const [end] = (data && 'ends' in data ? (data.ends ?? []) : [])
    .filter((e) => e.stepped !== undefined)
    .sort((x, y) => Math.abs(given(x) - rail) - Math.abs(given(y) - rail));
  return end && { at: given(end), outside: end.steppedOutside };
}

/**
 * One end of the range: the innermost limit, where the evaluation at it shows every other transistor
 * in saturation. One that is out of saturation there limits first, so its own limit is found next.
 * One that is past its limit of the other end is out there too: the two ends then cross.
 */
function endOn(limits: Limits, side: Side): InputEnd {
  const { design } = limits;
  for (;;) {
    const inner = limits.innermost(side);
    const { end, read }: { end: InputEnd; read: Read } = inner
      ? {
          end: {
            value: inner.read.at,
            by: { kind: 'transistor', ...needing(inner.device, inner.read) },
          },
          read: inner.read,
        }
      : outermost(design, side);
    const at = read.at ?? NaN;
    const out = outIn(read).find((d) => d !== inner?.device && !limits.passed(d, at, side));
    if (out === undefined) return end;
    if (!limits.tried.has(out)) limits.find(out);
    else if (!limits.between(out, read))
      return { why: { kind: 'inside', ...needing(out, read), at } };
  }
}

/**
 * The ends, each kept only where the design is also in saturation between them: at a voltage inside
 * the range, which is the typed one where that is inside, and halfway from there to each end.
 */
function confirmed(
  design: Design,
  typed: number,
  { low, high }: { readonly low: InputEnd; readonly high: InputEnd },
): { low: InputEnd; high: InputEnd } {
  const gapAt = (value: number): InputGap | undefined => {
    const read = design.at(value);
    if (read.at === undefined) return noAnswer(read.items);
    const [device] = outIn(read);
    return device === undefined
      ? undefined
      : { kind: 'inside', ...needing(device, read), at: value };
  };
  const [lo, hi] = [low.value ?? -Infinity, high.value ?? Infinity];
  const inside = lo <= typed && typed <= hi;
  const middle = inside ? typed : (lo + hi) / 2;
  if (lo > hi || !Number.isFinite(middle)) return { low, high };
  const at = inside ? undefined : gapAt(middle);
  if (at) return { low: { why: at }, high: { why: at } };
  const kept = (end: InputEnd): InputEnd => {
    const why = end.value === undefined ? undefined : gapAt((middle + end.value) / 2);
    return why ? { why } : end;
  };
  return { low: kept(low), high: kept(high) };
}

/** The ends of the input range of a held design, with the params in `set` at those values. */
function endsOf(
  held: HeldDesign,
  input: Input,
  set: Readonly<Record<string, number>>,
  typed: number,
): Pick<InputRange, 'rails' | 'low' | 'high'> {
  const design = new Design(held, input, set);
  const { start, rails } = design;
  const none = (why: InputGap) => ({ low: { why }, high: { why } });
  if (start.at === undefined) return none(noAnswer(start.items));
  const limits = new Limits(design, typed);
  const out = outIn(start);
  // The transistors on the node come next. Any other shows in the evaluation at an end.
  for (const device of [...out, ...design.onNode()]) limits.find(device);
  // One that is out at the typed input voltage can be in saturation at a limit found so far.
  for (const device of out)
    if (!limits.has(device) && !limits.between(device, start))
      return { rails, ...none({ kind: 'out', ...needing(device, start) }) };
  const ends = { low: endOn(limits, 'low'), high: endOn(limits, 'high') };
  return { rails, ...confirmed(design, typed, ends) };
}

// --- the input range ------------------------------------------------------------------------------

/** The distance from an end of the asked range to the end found on that side: negative where the
 *  asked range goes past it, and `atLeast` where that end is the end of a table. Undefined where the
 *  end has no number, or where the asked range goes past the end of a table. */
function roomAt(
  end: InputEnd,
  asked: number,
  side: Side,
): { by: number; atLeast: boolean } | undefined {
  if (end.value === undefined) return undefined;
  const by = side === 'low' ? asked - end.value : end.value - asked;
  const atLeast = end.by.kind === 'table';
  return atLeast && by < 0 ? undefined : { by, atLeast };
}

/** Whether the asked range lies inside the ends, and by how much. */
function comparison(
  { low, high }: { readonly low: InputEnd; readonly high: InputEnd },
  [from, to]: readonly [number, number],
  typed: number,
): Pick<InputRange, 'status' | 'margin' | 'atLeast'> {
  const isOut = ({ value, why }: { value?: number; why?: InputGap }): boolean => {
    const at = why?.kind === 'out' ? typed : why?.kind === 'inside' ? why.at : NaN;
    return value === undefined && from <= at && at <= to;
  };
  if (isOut(low) || isOut(high)) return { status: 'fail' };
  const rooms = [roomAt(low, from, 'low'), roomAt(high, to, 'high')];
  const known = rooms.flatMap((r) => (r ? [r] : [])).sort((a, b) => a.by - b.by);
  // An end without a number can't make a range pass, and it can't save one that fails.
  if (!known.length || (known.length < rooms.length && known[0].by >= 0)) return {};
  const [{ by, atLeast }] = known;
  return { status: by < 0 ? 'fail' : 'pass', margin: by, ...(atLeast ? { atLeast } : {}) };
}

/** The input common-mode voltage of a sheet. Undefined where it has none. This reads the sheet only,
 *  so it costs no evaluation. */
export function inputVoltage(
  from: SheetDoc | LinedSheet,
  refs?: SheetRefIndex,
): InputVoltage | undefined {
  const { doc } = openedSheet(from, refs);
  const input = inputOf(doc);
  if (!input) return undefined;
  const inputs = new Set([input.name, input.given]);
  const ends = new Set(rangePoints(doc).map((p) => textOf(p.set[input.name])));
  const checks = doc.checks.filter(({ lhs, rhs }) => {
    const [l, r] = [textOf(lhs), textOf(rhs)];
    return (inputs.has(l) && ends.has(r)) || (inputs.has(r) && ends.has(l));
  });
  return { name: input.name, checks: checks.map((c) => c.id) };
}

/**
 * The input range of a sheet at one condition: the design sized at `base` (at `key` itself, where no
 * base is given), as runConditions sizes it, and held at `key`. Empty where the sheet has no input
 * common-mode voltage.
 *
 * There is one entry, or, where the operating range also moves another value, such as the supply,
 * one for each of its values there. The input range that holds at all of them is their overlap.
 *
 * An entry costs four to twelve evaluations of the sized design. Pure.
 */
export function inputRanges(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base: ConditionKey = key,
  options: HeldOptions = {},
): InputRange[] {
  const whole = openedSheet(doc, refs).doc;
  const input = inputOf(whole);
  if (!input) return [];
  const { run, sized, design } = heldAt(doc, primaryDevice, key, deviceOf, refs, base, options);
  const typed = whole.params.find((p) => p.name === input.name)!.value;
  const common = { input: input.name, typed };
  if (!design?.complete || !run.result) {
    const asked = design ? run : sized;
    const items = asked.state === 'not-evaluated' ? asked.items : undefined;
    const why = noAnswer(items ?? asked.result?.items ?? []);
    return [{ ...common, set: {}, low: { why }, high: { why } }];
  }
  // The values the operating range sets for the input, by what it sets beside them.
  const asks = new Map<string, { set: Readonly<Record<string, number>>; at: number[] }>();
  for (const {
    set: { [input.name]: at, ...set },
  } of run.result.rangeEnds ?? []) {
    if (at === undefined) continue;
    const name = JSON.stringify(Object.entries(set).sort(([a], [b]) => (a < b ? -1 : 1)));
    asks.set(name, { set, at: [...(asks.get(name)?.at ?? []), at] });
  }
  if (!asks.size) return [{ ...common, set: {}, ...endsOf(design, input, {}, typed) }];
  return [...asks.values()].map(({ set, at }): InputRange => {
    const asked = [Math.min(...at), Math.max(...at)] as const;
    const ends = endsOf(design, input, set, typed);
    return { ...common, set, ...ends, asked, ...comparison(ends, asked, typed) };
  });
}
