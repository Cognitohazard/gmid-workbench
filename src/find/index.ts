// The search over the values of one choice of a sheet: a length that the requirements set, and the
// feasible range of any choice.
//
// The search asks a value one requirement at a time. From a value where a requirement fails, it goes
// to where that requirement just holds, and there it checks the complete design: every hard
// requirement at every checked point. What fails there is the next requirement to follow. A length
// is found in this way from the end of its range that the designer prefers (SheetVar.prefer). The
// feasible range of a choice is found from its present value, to both sides.
//
// It also tries fixed values on the way, because a requirement does not always move one way with a
// choice: on a measured table, the gain can pass, fail and pass again over length. For a length,
// they are the lengths that the tables store. Between two values that were tried, a stretch that
// passes or fails can be missed. The result therefore says that a value passes where it was
// evaluated, and never that it is the smallest possible.
//
// The engine never sees the search. Each trial is one complete design with the choice typed.
//
// Pure; zero DOM.

import { PATH_SEP } from '../sheet/types';
import type { ConditionKey, DeviceTable } from '../types';
import { conditionKeyId } from '../condition';
import { ContentHash, tableContentHash } from '../content';
import {
  pointProbe,
  type CharacterizedDevice,
  type DeviceLookup,
  type PointAt,
  type PointProbe,
} from '../corners';
import { pointReason } from '../corners/describe';
import {
  MARGIN_SNAP_REL,
  choiceKnobs,
  finds,
  holds,
  isHardCheck,
  isObject,
  resolvedSheet,
  settingsFrom,
  DEFAULT_SETTINGS,
  type CheckMargin,
  type CornerKey,
  type Line,
  type NodesReport,
  type RunOptions,
  type SheetBlockReport,
  type SheetDoc,
  type SheetRefIndex,
  type SheetVar,
} from '../sheet';
import { linesOf } from '../sheet/lines';
import { chainOf, setBy } from '../sheet/depends';

/** The step a length can be drawn in where no table gives one [m]. */
export const DEFAULT_DRAWING_GRID = 5e-9;

/** How the search and the engine work, as a number in the fingerprint of what it found (foundFor). A
 *  change to either that can move a found length raises it, so that every stored length is found
 *  again. A change that rewrites the pinned library numbers (library.pin.test.ts) is such a change. */
const METHOD = 6;

// --- the result ----------------------------------------------------------------------------------

/** What stops a choice: a requirement at one checked point, or, with no `id`, that the design has no
 *  answer there. */
export interface Limit {
  /** The check, by its tree key: its id, after the path of the block that holds it. */
  readonly id?: string;
  readonly at: PointAt;
  /** At a corner of the operating axes, the value of each axis there. */
  readonly corner?: CornerKey;
  /** Why there is no answer, where the limit is that. */
  readonly reason?: readonly Line[];
}

/** The values that one requirement allows around the found one, for a reader who asks why. */
export interface AllowedBy extends Limit {
  /** The smallest value of the stretch it allows. Absent where it sets none. */
  readonly from?: number;
  /** The largest value of that stretch. Absent where it sets none. */
  readonly to?: number;
  /** The last value it was seen to allow away from the preferred end, where it fails further on and
   *  the search did not look for the limit. */
  readonly seenTo?: number;
  /** Its margin at the lower and at the upper end of the range. */
  readonly ends: readonly [CheckMargin | undefined, CheckMargin | undefined];
  /** Its smallest and its largest relative margin over the values it was evaluated at. */
  readonly span: MarginSpan;
}

/** Two margins of one requirement, the smaller relative margin first. */
export type MarginSpan = readonly [CheckMargin, CheckMargin];

/** Where the search looked. */
export interface FindRange {
  /** The shortest and the longest length it can return: inside the range the sheet accepts and the
   *  lengths the tables hold, on the drawing grid. */
  readonly lo: number;
  readonly hi: number;
  /** The lengths it steps through, shortest first: `lo`, the lengths the tables store, and `hi`. */
  readonly stored: readonly number[];
  /** The shortest and the longest length that every table it reads holds. */
  readonly table: readonly [number, number];
  readonly grid: number;
  /** No table gives the drawing grid, so it is DEFAULT_DRAWING_GRID. */
  readonly gridAssumed?: true;
}

/** Why a search found no value. */
export type NoValue =
  /** Two limits leave no value between them: `near` allows only values away from the preferred end,
   *  and `far` only values closer to it. `short` is the margin of `near` at the last value that `far`
   *  allows. A feasible range is searched from its lower end. */
  | {
      readonly why: 'conflict';
      readonly near: AllowedBy;
      readonly far: AllowedBy;
      readonly short?: CheckMargin;
    }
  /** One requirement fails at every value tried: its best margin, and the value it has it at. */
  | {
      readonly why: 'never';
      readonly by: Limit;
      readonly best: CheckMargin & { readonly at: number };
      readonly span: MarginSpan;
    }
  /** The design has no answer at any value tried. */
  | { readonly why: 'no-answer'; readonly by: Limit }
  /** The range holds no length that the tables hold and that can be drawn. */
  | { readonly why: 'no-length'; readonly table?: readonly [number, number] }
  /** The length before it in the order was not found, so it was not searched. */
  | { readonly why: 'waits'; readonly on: string };

/** What was found for one length, and why. */
export interface LengthFound {
  /** The param. */
  readonly name: string;
  readonly prefer: 'min' | 'max';
  readonly range?: FindRange;
  /** The length. Absent where none was found; `none` then says why. */
  readonly value?: number;
  readonly none?: NoValue;
  /** What fails one step of the grid closer to the preferred end. Absent where the found length is
   *  at that end of the range: no requirement limits it. */
  readonly by?: Limit;
  /** The stored lengths tried, from the preferred end, and whether each passed. */
  readonly tried: readonly { readonly at: number; readonly passes: boolean }[];
  /** How many lengths were evaluated, the ones between the stored lengths included. */
  readonly count: number;
  /** The other lengths of the order while this one was searched: found before it, or at the value
   *  typed. */
  readonly beside: Readonly<Record<string, number>>;
  /** The requirements that fail whatever the length is, which the search leaves to the verdict. */
  readonly unmoved: readonly Limit[];
  /** The rest of the reasons, where they were asked for. */
  readonly reasons?: LengthReasons;
}

/** What lies on the other side of a found length. */
export interface LengthReasons {
  /** The last length that passes on the way to the other end, with what fails one step beyond it.
   *  Absent where every stored length up to that end passes. */
  readonly far?: {
    readonly at: number;
    readonly by: Limit;
    /** The first stored length beyond it that was tried and fails. */
    readonly fails?: number;
    /** A stored length further on where `by` passes again. The others were not checked there. */
    readonly again?: number;
  };
  /** What each requirement that limits the length allows. */
  readonly allowed: readonly AllowedBy[];
}

/** What a search found for every length a sheet gives it, in the order they were found. */
export interface FindResult {
  readonly lengths: readonly LengthFound[];
  /** The inputs all of them were found for (foundFor). */
  readonly for: string;
}

/** The lengths a sheet gives to the search, in the order they are found. */
export function findOrderOf(doc: SheetDoc): string[] {
  const names = doc.params.filter(finds).map((p) => p.name);
  const order = Array.isArray(doc.findOrder) ? doc.findOrder.filter((n) => names.includes(n)) : [];
  return [...new Set([...order, ...names])];
}

/** `doc` with what a search found written on it: each length, or none where none was found. */
export function withFindResult(doc: SheetDoc, result: FindResult): SheetDoc {
  const by = new Map(result.lengths.map((l) => [l.name, l.value]));
  return {
    ...doc,
    params: doc.params.map((p) => {
      if (!by.has(p.name)) return p;
      const { found: _found, ...rest } = p;
      const value = by.get(p.name);
      return value === undefined ? rest : { ...rest, found: { value, for: result.for } };
    }),
  };
}

/** The params of a sheet that can be given to the search, each with the devices whose length it is:
 *  each choice that is a device's length and that the engine does not set. A device is named by its
 *  path of blocks, and the sheet's own device by no name. `doc` has its blocks resolved. */
export function findableLengths(doc: SheetDoc): Map<string, readonly string[]> {
  const names = choiceKnobs(doc).flatMap((p) => (holds(p) ? [] : p.name));
  return new Map(
    [...setBy(linesOf(doc), 'L')]
      .filter(([name]) => names.includes(name))
      .map(([name, devices]) => [name, devices.map((lv) => lv.path.slice(0, -PATH_SEP.length))]),
  );
}

/** `doc` with its order of searches as `order`, which it states only where there are two or more. */
function inOrder(doc: SheetDoc, order: string[]): SheetDoc {
  const { findOrder: _order, ...rest } = doc;
  return order.length > 1 ? { ...rest, findOrder: order } : rest;
}

/**
 * `doc` with the length `name` given to the search from the end `prefer`, or typed again. One newly
 * given is found last. One typed again keeps the length that was found for it, so the number does not
 * jump, and what the sheet accepts for it.
 */
export function withPreferred(doc: SheetDoc, name: string, prefer?: 'min' | 'max'): SheetDoc {
  const out: SheetDoc = {
    ...doc,
    params: doc.params.map((p) => {
      if (p.name !== name) return p;
      if (prefer) return { ...p, prefer };
      const { prefer: _prefer, found, ...rest } = p;
      return Number.isFinite(found?.value) ? { ...rest, value: found!.value } : rest;
    }),
  };
  const order = findOrderOf(doc);
  return inOrder(
    out,
    prefer ? (order.includes(name) ? order : [...order, name]) : order.filter((n) => n !== name),
  );
}

/** `doc` with the length `name` found at place `at` of the order, counted from 0. */
export function withFindPlace(doc: SheetDoc, name: string, at: number): SheetDoc {
  const order = findOrderOf(doc).filter((n) => n !== name);
  return inOrder(doc, [...order.slice(0, at), name, ...order.slice(at)]);
}

// --- what a found length was found for -----------------------------------------------------------

/** The keys of a sheet, and of each entry of its lists, that hold words and move no number. */
const WORDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'note',
  'label',
  'displayUnit',
  'justification',
]);

/** `o` without its words. A block's parameter or a node can have the name of such a key, so only the
 *  objects that hold words are read this way. */
const withoutWords = (o: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !WORDS.has(k)));

/** `v` as text that is the same for the same content, with the keys of every object in one order. */
function contentText(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(contentText).join(',')}]`;
  if (!isObject(v)) return JSON.stringify(v) ?? 'null';
  return `{${Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${contentText(v[k])}`)
    .join(',')}}`;
}

/**
 * The inputs that the found lengths of a sheet depend on, as one string: the sheet with its blocks,
 * the content of every table it reads at each checked condition, and the settings. What was found is
 * left out, and so is what moves no number: a label, a note, and the ends of a slider. A stored
 * length with another string was found for other inputs (foundIsCurrent).
 */
export function foundFor(
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts: Pick<RunOptions, 'settings'> = {},
): string {
  const whole = resolvedSheet(doc, refs).doc;
  const [first] = findOrderOf(whole);
  const inputs = (d: SheetDoc, top: boolean): unknown => ({
    ...withoutWords(d),
    params: d.params.map((p) => {
      const { min, max, found: _found, prefer, range, value, ...rest } = p;
      // On a value nobody searches in the engine, `min` and `max` are the ends of a slider.
      const searched = p.solveFor !== undefined || p.designConstraint !== undefined || p.hold;
      return {
        ...withoutWords(rest),
        ...(searched ? { min, max } : {}),
        ...(top && finds(p)
          ? // The first of the order is never read at its typed value.
            { prefer, range, ...(p.name === first ? {} : { value: typedValueIn(doc, p) }) }
          : { value }),
      };
    }),
    equations: d.equations?.map(withoutWords),
    checks: d.checks?.map(withoutWords),
    operatingAxes: d.operatingAxes?.map(withoutWords),
    operatingRange: d.operatingRange?.map(withoutWords),
    blocks: d.blocks?.map((b) => ({
      ...withoutWords(b),
      ...(b.doc ? { doc: inputs(b.doc, false) } : {}),
    })),
  });
  const at = base ?? keys[0];
  const probe = pointProbe(doc, primaryDevice, keys, deviceOf, refs, base, opts);
  const tables = new Set<DeviceTable>();
  const walk = (d: SheetDoc, chain: Parameters<PointProbe['tables']>[0]): void => {
    for (const t of probe.tables(chain)) tables.add(t);
    for (const b of d.blocks ?? []) if (b.doc) walk(b.doc, [...chain, b]);
  };
  walk(probe.doc, []);
  const hash = new ContentHash()
    .text(contentText(inputs(whole, true)))
    .text([...tables].map(tableContentHash).sort().join())
    .text(keys.map(conditionKeyId).sort().join())
    .text(at ? conditionKeyId(at) : '')
    .text(contentText(settingsFrom(opts.settings ?? DEFAULT_SETTINGS)));
  return `${METHOD}-${hash.toString()}`;
}

/** The value a param of `doc` is typed at: a resolved sheet holds the found one in its place. */
const typedValueIn = (doc: SheetDoc, p: SheetVar): number | undefined =>
  doc.params.find((q) => q.name === p.name)?.value;

/** Whether every length `doc` gives to the search has a value that was found for `inputs`
 *  (foundFor). A sheet that gives none has nothing out of date. */
export const foundIsCurrent = (doc: SheetDoc, inputs: string): boolean =>
  doc.params.filter(finds).every((p) => p.found?.for === inputs);

// --- one choice ----------------------------------------------------------------------------------

/** What a point gives at one value: whether it has an answer, and the margin of every hard
 *  requirement with one limit there, below zero exactly where the requirement fails. */
interface Reading {
  readonly answered: boolean;
  readonly margins: ReadonlyMap<string, CheckMargin>;
  /** The voltage of every node, where the wiring of the sheet gives all of them. */
  readonly nodes?: readonly number[];
  readonly corner?: CornerKey;
  readonly reason?: readonly Line[];
}

/** What fails at a value: a requirement at the point of that index, or that the point has no answer
 *  (no `id`). */
interface Blocker {
  readonly id?: string;
  readonly point: number;
}

const same = (a: Blocker, b: Blocker): boolean => a.id === b.id && a.point === b.point;

/** The values that a search can give one choice, each with a whole number as its place, so that two
 *  values are the same exactly when their places are. A value between two of them, such as one that
 *  the designer typed, has a place between two whole numbers. */
interface Scale {
  readonly at: (value: number) => number;
  readonly value: (n: number) => number;
  /** Every value is above zero, so the margins are read along equal ratios of it. */
  readonly ratios: boolean;
}

/** The scale of one choice, and the places on it that a search tries. */
interface Steps extends Scale {
  /** The two ends of the range and the places between them that are tried, lowest first. A
   *  requirement can pass, fail and pass again over the range, so its two ends don't say what
   *  happens between them. */
  readonly stops: readonly number[];
  /** The choice is a current. */
  readonly current?: true;
}

/** A number without the rounding noise of the calculation it comes from. */
const clean = (x: number): number => Number(x.toPrecision(12));

/** Every whole number of `step`. */
const evenScale = (step: number, ratios: boolean): Scale => ({
  ratios,
  at: (x) => clean(x / step),
  value: (n) => clean(n * step),
});

/** The digits of a value that is not a length. */
const DIGITS = 4;
const FIRST = 10 ** (DIGITS - 1);
const PER_DECADE = 9 * FIRST;
/** The numbers above zero with that many digits. */
const digitScale: Scale = {
  ratios: true,
  at: (x) => {
    const [digits, decade] = x.toExponential(11).split('e').map(Number);
    return clean(decade * PER_DECADE + (digits - 1) * FIRST);
  },
  value: (n) => {
    const decade = Math.floor(n / PER_DECADE);
    return clean((n - decade * PER_DECADE + FIRST) * 10 ** (decade - DIGITS + 1));
  },
};

/** Two node voltages closer than this are the same [V]. */
const SAME_NODE = 1e-4;

/** The voltage of every node at one point, or undefined where the wiring does not give them all. */
function nodesOf(report: {
  readonly nodes?: NodesReport;
  readonly blocks?: readonly SheetBlockReport[];
}): number[] | undefined {
  const own = [report.nodes, ...(report.blocks ?? []).map((b) => b.nodes)].flatMap((n) => n ?? []);
  if (!own.length || own.some((n) => [n.tainted, n.floating, n.unwired].some((l) => l.length)))
    return undefined;
  return own.flatMap((n) => Object.values(n.levels).map((l) => l.level));
}

/** The side of a value that a search goes to: the higher values, or the lower ones. */
type Way = 1 | -1;
/** The side that the preferred end is on. */
const sideOf = (prefer: 'min' | 'max'): Way => (prefer === 'min' ? -1 : 1);

/** A value at which every requirement passes, and what fails one step before it on the way there. */
interface Passes {
  readonly at: number;
  readonly by?: Blocker;
}

/** How far a choice can move to one side: the last value that passes, and what fails one step beyond
 *  it, or nothing where that is the end of the range. */
interface End extends Passes {
  /** The first value beyond it that was tried and fails. */
  readonly fails?: number;
  /** A value further on where `by` passes again. */
  readonly again?: number;
}

/** The search over the values of one choice, at the places of `steps` and between them, with the
 *  choices of `beside` at the values given. */
class ChoiceSearch {
  /** The places that are always tried, from the preferred end. */
  readonly #stops: readonly number[];
  readonly #seen = new Map<number, (Reading | undefined)[]>();
  readonly #unmoved: Blocker[] = [];
  readonly #tried = new Map<number, boolean>();

  constructor(
    private readonly name: string,
    private readonly prefer: 'min' | 'max',
    private readonly probe: PointProbe,
    private readonly steps: Steps,
    private readonly beside: Readonly<Record<string, number>>,
    private readonly onTried: (count: number) => void = () => {},
  ) {
    this.#stops = prefer === 'min' ? steps.stops : [...steps.stops].reverse();
  }

  // -- the readings --

  #read(n: number, point: number): Reading {
    let at = this.#seen.get(n);
    if (!at) this.#seen.set(n, (at = []));
    const known = at[point];
    if (known) return known;
    const place = this.probe.points[point];
    const got = this.probe.at({ ...this.beside, [this.name]: this.steps.value(n) }, place);
    const margins = new Map<string, CheckMargin>();
    let answered = got.answered;
    for (const [id, c] of got.checks) {
      if (!isHardCheck(c.kind) || c.op === '==') continue;
      if (c.status === 'na') answered = false;
      // The margin the verdict reads: one on its own limit is zero, and passes.
      else {
        const { marginPct, margin, region } = c;
        margins.set(id, { marginPct, ...(region ? { margin, region } : {}) });
      }
    }
    const index = place.rangeEnd === undefined ? 0 : 1;
    const corner = got.run.points[index]?.corner;
    const nodes = got.report && nodesOf(got.report);
    const reading: Reading = {
      answered,
      margins,
      ...(nodes ? { nodes } : {}),
      ...(corner ? { corner } : {}),
      ...(answered ? {} : { reason: pointReason({ run: got.run, index }).lines }),
    };
    at[point] = reading;
    if (at.filter(Boolean).length === 1) this.onTried(this.#seen.size);
    return reading;
  }

  /** The margin of `b` at a value; none where its point has no answer or the check none. A point
   *  that `b` says has no answer has a margin of one side or the other. */
  #margin(n: number, b: Blocker): number | undefined {
    const r = this.#read(n, b.point);
    if (b.id === undefined) return r.answered ? 1 : -1;
    return this.#marginAt(n, b)?.marginPct;
  }

  /** The margin of the requirement of `b` for a reader. */
  #marginAt(n: number, b: Blocker): CheckMargin | undefined {
    const r = this.#read(n, b.point);
    return r.answered && b.id !== undefined ? r.margins.get(b.id) : undefined;
  }

  #passes = (n: number, b: Blocker): boolean => (this.#margin(n, b) ?? -1) >= 0;

  /** What fails at one point, the lowest margin first; that it has no answer, where it has none. */
  #blockersAt(n: number, point: number): Blocker[] {
    const r = this.#read(n, point);
    if (!r.answered) return [{ point }];
    return [...r.margins]
      .filter(([id, m]) => m.marginPct < 0 && !this.#unmoved.some((u) => same(u, { id, point })))
      .sort(([, a], [, b]) => a.marginPct - b.marginPct)
      .map(([id]) => ({ id, point }));
  }

  /** What fails at a value, with everything checked at every point, or undefined where it passes. */
  #blocker(n: number): Blocker | undefined {
    for (let p = 0; p < this.probe.points.length; p++) {
      const [worst] = this.#blockersAt(n, p);
      if (worst) return worst;
    }
    return undefined;
  }

  /** The complete check of one of the values that are always tried. */
  #try(n: number): Blocker | undefined {
    const b = this.#blocker(n);
    this.#tried.set(n, !b);
    return b;
  }

  // -- the search --

  /** The stops beyond `n` on one side, the nearest first. */
  #beyond = (n: number, way: Way): number[] =>
    this.#stops.filter((s) => way * (s - n) > 0).sort((a, b) => way * (a - b));

  /** Whether the choice moves `b` at all: its margin over the stops. That a point has no answer
   *  always counts as moved, because the choice may be the cause. */
  #moves(b: Blocker): boolean {
    if (b.id === undefined || this.#stops.length < 2) return true;
    const [a, ...rest] = this.#stops.map((n) => this.#margin(n, b));
    return a === undefined || rest.some((m) => m === undefined || !sameMargin(m, a));
  }

  /** The value next to one where `b` fails and where `b` itself passes, between a value where it
   *  fails and one where it passes. */
  #edge(bad: number, good: number, b: Blocker): number {
    let [lo, hi] = [bad, good];
    // How often in a row one end stayed: a line through the margins can creep up on the limit from
    // one side.
    let [failed, passed] = [0, 0];
    for (;;) {
      const n = this.#between(lo, hi, b, Math.max(failed, passed) > 1);
      if (n === undefined) return hi;
      if (this.#passes(n, b)) [hi, failed, passed] = [n, 0, passed + 1];
      else [lo, failed, passed] = [n, failed + 1, 0];
    }
  }

  /** The next value to try between one where `b` fails and one where it passes: where a straight
   *  line through the two margins crosses zero, or the middle where a margin is missing or `halve`
   *  asks for it. Undefined where no step lies between the two. */
  #between(bad: number, good: number, b: Blocker, halve: boolean): number | undefined {
    const first = Math.floor(Math.min(bad, good)) + 1;
    const last = Math.ceil(Math.max(bad, good)) - 1;
    if (first > last) return undefined;
    const [f, g] = [this.#margin(bad, b), this.#margin(good, b)];
    const line = !halve && b.id !== undefined && f !== undefined && g !== undefined && g > f;
    const part = line ? -f / (g - f) : 0.5;
    const { value, at, ratios } = this.steps;
    const place = ratios
      ? at(Math.exp(Math.log(value(bad)) * (1 - part) + Math.log(value(good)) * part))
      : bad + (good - bad) * part;
    return Math.min(Math.max(Math.round(place), first), last);
  }

  /** The first value from `bad` on to one side at which everything passes. `bad` fails by `b`. It
   *  goes to where `b` just holds and checks the design there. What fails there is next. The stops on
   *  the way are asked only for the requirement that fails, because it can pass, fail and pass
   *  again. Undefined where a requirement fails up to the end of the range. */
  #next(bad: number, b: Blocker, way: Way): Passes | undefined {
    for (const stop of this.#beyond(bad, way)) {
      while (this.#passes(stop, b)) {
        const at = this.#edge(bad, stop, b);
        const other = this.#blocker(at);
        if (!other) return { at, by: b };
        [bad, b] = [at, other];
        if (at === stop) break;
      }
      this.#tried.set(stop, false);
      bad = stop;
    }
    return undefined;
  }

  /** The last value that passes on the way from `good` to `bad`, and what fails one step beyond it:
   *  `b`, which fails at `bad`, or a requirement that fails closer to `good` than `b` does. */
  #close(bad: number, good: number, b: Blocker): { at: number; by: Blocker } {
    let by = b;
    let from = bad;
    for (;;) {
      const at = this.#edge(from, good, by);
      const other = at === good ? undefined : this.#blocker(at);
      if (!other) return { at, by };
      [from, by] = [at, other];
    }
  }

  /** Whether every node has the same voltage at two values, at every point. */
  #still(a: number, b: number): boolean {
    return this.probe.points.every((_, p) => {
      const [x, y] = [a, b].map((n) => this.#read(n, p).nodes);
      return x && y?.length === x.length && x.every((v, i) => Math.abs(v - y[i]) < SAME_NODE);
    });
  }

  /** How far the choice can move to one side from `good`, where everything passes. The stops are
   *  checked, the nearest first, and the first one that fails gives the end. A current that moves no
   *  node voltage changes only the scale of the design, so for it only the end of the range is
   *  checked. */
  #reach(good: number, way: Way): End {
    const stops = this.#beyond(good, way);
    if (!stops.length) return { at: good };
    const last = stops[stops.length - 1];
    const walk = (over: readonly number[]): Passes => {
      let passed = good;
      for (const n of over) {
        const b = this.#try(n);
        if (b) return this.#close(n, passed, b);
        passed = n;
      }
      return { at: passed };
    };
    let end = walk(this.steps.current ? [last] : stops);
    if (this.steps.current && !this.#still(good, end.at)) end = walk(stops);
    const { by } = end;
    if (!by) return end;
    // Beyond the end, only what sets it is asked: whether it passes again.
    let fails: number | undefined;
    for (const n of stops.filter((s) => way * (s - end.at) > 0)) {
      if (this.#tried.get(n) !== false && this.#passes(n, by)) return { ...end, fails, again: n };
      this.#tried.set(n, false);
      fails ??= n;
    }
    return { ...end, fails };
  }

  /** The value nearest the preferred end at which everything passes, or why there is none. A
   *  requirement that the choice does not move is left to the verdict (unmoved), and the search goes
   *  on with the others. */
  first(): Passes | NoValue {
    const [start] = this.#stops;
    for (;;) {
      const b = this.#try(start);
      const got = (b ? this.#next(start, b, this.#away) : { at: start }) ?? this.#why();
      if (!('point' in got)) return got;
      if (this.#moves(got)) return this.#never(got);
      this.#unmoved.push(got);
    }
  }

  /** The stretch around the value `at` in which everything passes, by its lower and its upper end.
   *  Where `at` itself fails, the stretch nearest to it, or why there is none. */
  around(at: number): readonly [End, End] | NoValue {
    const b = this.#blocker(at);
    if (!b) return [this.#reach(at, -1), this.#reach(at, 1)];
    const down = this.#next(at, b, -1);
    const up = this.#next(at, b, 1);
    const near =
      down && up ? (this.#apart(down.at, at) <= this.#apart(up.at, at) ? down : up) : (down ?? up);
    if (near) {
      // The side of `at` has its end: what fails one step before it. The design passes again in the
      // stretch on the other side of `at`.
      const again = (near === down ? up : down)?.at;
      const end: End = { ...near, fails: at, ...(again === undefined ? {} : { again }) };
      return near === down ? [this.#reach(near.at, -1), end] : [end, this.#reach(near.at, 1)];
    }
    const why = this.#why();
    if ('point' in why) return this.#never(why);
    if ('why' in why) return why;
    const far = this.#reach(why.at, this.#away);
    return this.prefer === 'min' ? [why, far] : [far, why];
  }

  /** How far apart two values are on the scale that the search uses. */
  #apart(a: number, b: number): number {
    const { value, ratios } = this.steps;
    return Math.abs(ratios ? Math.log(value(a) / value(b)) : value(a) - value(b));
  }

  /** The side away from the preferred end. */
  get #away(): Way {
    return this.prefer === 'min' ? 1 : -1;
  }

  /** Why no value passes: two limits that leave no value between them, or the one requirement that
   *  fails at every value tried. Go from the preferred end to where what fails there first passes,
   *  and ask what fails at that value. What also fails all the way back to the preferred end is a
   *  stricter limit on this side, so go on to where that passes. What passes closer to the preferred
   *  end is the other side of a conflict. */
  #why(): Passes | NoValue | Blocker {
    let near = this.#blocker(this.#stops[0])!;
    let needs = this.#stops[0];
    let from = 1;
    // `needs` moves away from the preferred end in every round, so the rounds end.
    for (;;) {
      const i = this.#stops.findIndex((n, k) => k >= from && this.#passes(n, near));
      if (i < 0) return near;
      needs = this.#edge(i === from ? needs : this.#stops[i - 1], this.#stops[i], near);
      const others = this.probe.points.flatMap((_, p) => this.#blockersAt(needs, p));
      // A stretch between two stops passes after all.
      if (!others.length) return { at: needs, by: near };
      const closer = this.#stops.slice(0, i).reverse();
      const stricter = others.find((b) => !closer.some((n) => this.#passes(n, b)));
      if (!stricter) return this.#conflict(near, needs, others, closer);
      [near, from] = [stricter, i];
    }
  }

  /** `near` allows values from `needs` on, and each of `others` fails there and passes at one of the
   *  values `closer` to the preferred end: name the one of them that allows the fewest. */
  #conflict(near: Blocker, needs: number, others: Blocker[], closer: number[]): NoValue {
    let far = needs;
    let by = others[0];
    for (const b of others) {
      if (this.#passes(far, b)) continue;
      const allows = closer.find((n) => this.#before(n, far) && this.#passes(n, b));
      if (allows !== undefined) [far, by] = [this.#edge(far, allows, b), b];
    }
    const short = this.#marginAt(far, near);
    return {
      why: 'conflict',
      near: this.#allowed(near, { near: needs }),
      far: this.#allowed(by, { far }),
      ...(short === undefined ? {} : { short }),
    };
  }

  #never(b: Blocker): NoValue {
    if (b.id === undefined) return { why: 'no-answer', by: this.limit(b) };
    const seen = this.#marginsOf(b);
    if (!seen.length) return { why: 'no-answer', by: this.limit({ point: b.point }) };
    const best = seen.reduce((a, c) => (c.marginPct > a.marginPct ? c : a));
    return { why: 'never', by: this.limit(b), best, span: spanOf(seen) };
  }

  // -- the reasons --

  /** What lies on the other side of the value `found`, and what each requirement allows. */
  reasons(found: Passes): LengthReasons {
    const { at, by, fails, again } = this.#reach(found.at, this.#away);
    const { value } = this.steps;
    const far = by && {
      at: value(at),
      by: this.limit(by, at),
      ...(fails === undefined ? {} : { fails: value(fails) }),
      ...(again === undefined ? {} : { again: value(again) }),
    };
    // Where what limits the choice passes again further on, the search looked no further.
    const seen = again === undefined ? undefined : (fails ?? at);
    return { ...(far ? { far } : {}), allowed: this.#allowedAround(found.at, seen) };
  }

  /** What each requirement that fails somewhere allows around the value at `value`, the strictest
   *  over the checked points. Away from the preferred end, the search looked as far as `seen`, or to
   *  the end of the range. */
  #allowedAround(value: number, seen: number | undefined): AllowedBy[] {
    const last = this.#stops[this.#stops.length - 1];
    // Both ends are asked at every point, so each requirement that fails at one of them is known.
    for (const n of [this.#stops[0], last]) this.probe.points.forEach((_, p) => this.#read(n, p));
    const before = this.#stops.filter((n) => this.#before(n, value)).reverse();
    const beyond = this.#stops.filter(
      (n) => this.#before(value, n) && !(seen !== undefined && this.#before(seen, n)),
    );
    const ids = new Set(
      [...this.#seen.values()].flatMap((at) =>
        at.flatMap((r) =>
          [...(r?.margins ?? [])].flatMap(([id, m]) => (m.marginPct < 0 ? [id] : [])),
        ),
      ),
    );
    const rows = [...ids].flatMap((id) => {
      const near = this.#strictest(id, value, before);
      const past = this.#strictest(id, value, beyond, last);
      const b = near ?? past;
      if (!b) return [];
      const row = this.#allowed(b, {
        near: near?.at,
        far: past?.at,
        seenTo: past && past.at === undefined ? beyond[beyond.length - 1] : undefined,
      });
      const apart = Math.min(
        ...[near?.at, past?.at].map((n) => (n === undefined ? Infinity : this.#apart(n, value))),
      );
      return [{ row, rank: near ? 0 : 1, apart }];
    });
    // The limits on the side of the preferred end first, and on each side the closest one first.
    return rows.sort((a, b) => a.rank - b.rank || a.apart - b.apart).map((r) => r.row);
  }

  /** Whether `a` is closer to the preferred end than `b`. */
  #before = (a: number, b: number): boolean => (this.prefer === 'min' ? a < b : a > b);

  /** The limit that `id` sets on the way from `value` over `stops`, at the point where it is the
   *  strictest: the last length it allows there. Without `at`, it passes at every one of `stops` and
   *  fails at `last`. Undefined where it fails at none. */
  #strictest(
    id: string,
    value: number,
    stops: readonly number[],
    last = stops[stops.length - 1],
  ): (Blocker & { at?: number }) | undefined {
    if (last === undefined) return undefined;
    const side = this.#before(last, value);
    const failing = this.probe.points
      .map((_, point): Blocker => ({ id, point }))
      .filter(
        (b) =>
          !this.#unmoved.some((u) => same(u, b)) &&
          [...this.#seen].some(
            ([n, at]) =>
              n !== value && this.#before(n, value) === side && at[b.point] && !this.#passes(n, b),
          ),
      );
    let out: (Blocker & { at?: number }) | undefined;
    for (const b of failing) {
      // A point that passes where another one sets its limit sets no stricter one.
      if (out?.at !== undefined && this.#passes(out.at, b)) continue;
      const path = [value, ...stops, ...(out?.at === undefined ? [] : [out.at])].sort(
        (x, y) => Math.abs(x - value) - Math.abs(y - value),
      );
      const i = path.findIndex((n) => !this.#passes(n, b));
      if (i > 0) out = { ...b, at: this.#edge(path[i], path[i - 1], b) };
      else out ??= b;
    }
    return out;
  }

  // -- what is reported --

  #marginsOf(b: Blocker): (CheckMargin & { at: number })[] {
    return [...this.#seen].flatMap(([n, at]) => {
      const m = b.id === undefined ? undefined : at[b.point]?.margins.get(b.id);
      return m === undefined ? [] : [{ ...m, at: this.steps.value(n) }];
    });
  }

  /** `b` for a reader. That a point has no answer comes with the reason at the first value that has
   *  none, from the value at `from` on to one side. A design can have no answer for one reason below
   *  a range and for another above it. */
  limit(b: Blocker, from = this.#stops[0], way: Way = this.#away): Limit {
    const known = [...this.#seen]
      .flatMap(([n, at]) => (at[b.point] ? [{ n, ...at[b.point]! }] : []))
      .sort((x, y) => way * (x.n - y.n));
    const corner = known.find((r) => r.corner)?.corner;
    const reason =
      b.id === undefined && known.find((r) => way * (r.n - from) >= 0 && r.reason)?.reason;
    return {
      ...(b.id === undefined ? {} : { id: b.id }),
      at: this.probe.points[b.point],
      ...(corner ? { corner } : {}),
      ...(reason ? { reason } : {}),
    };
  }

  /** What `b` allows: `near` is its limit on the side of the preferred end, and `far` on the other. */
  #allowed(b: Blocker, limits: { near?: number; far?: number; seenTo?: number }): AllowedBy {
    const [from, to] =
      this.prefer === 'min' ? [limits.near, limits.far] : [limits.far, limits.near];
    const { seenTo } = limits;
    const { stops, value } = this.steps;
    const ends = [this.#marginAt(stops[0], b), this.#marginAt(stops[stops.length - 1], b)] as const;
    const seen = this.#marginsOf(b);
    const { near, far } = limits;
    return {
      ...(near === undefined ? this.limit(b, far) : this.limit(b, near, sideOf(this.prefer))),
      ...(from === undefined ? {} : { from: value(from) }),
      ...(to === undefined ? {} : { to: value(to) }),
      ...(seenTo === undefined ? {} : { seenTo: value(seenTo) }),
      ends,
      span: seen.length ? spanOf(seen) : [{ marginPct: 0 }, { marginPct: 0 }],
    };
  }

  /** What the search has asked so far. */
  asked(): Pick<LengthFound, 'tried' | 'count' | 'unmoved'> {
    const { value } = this.steps;
    return {
      tried: this.#stops.flatMap((n) => {
        const passes = this.#tried.get(n);
        return passes === undefined ? [] : [{ at: value(n), passes }];
      }),
      count: this.#seen.size,
      unmoved: this.#unmoved.map((b) => this.limit(b)),
    };
  }
}

function spanOf(seen: readonly CheckMargin[]): MarginSpan {
  const sorted = [...seen].sort((a, b) => a.marginPct - b.marginPct);
  return [sorted[0], sorted[sorted.length - 1]];
}

/** Two margins that differ by no more than the noise of the calculation. */
const sameMargin = (a: number, b: number): boolean =>
  Math.abs(a - b) <= MARGIN_SNAP_REL * Math.max(1, Math.abs(a), Math.abs(b));

// --- where a choice is searched ------------------------------------------------------------------

/** What gives an end of the range that a choice is searched in: the range that the designer accepts,
 *  what the tables hold, or the range that a sweep of the choice walks (`min` and `max`). */
export type EndSource = 'range' | 'table' | 'sweep';

/** Where a choice is searched: the two ends, and what gives each. */
export interface SearchedRange {
  readonly lo: number;
  readonly hi: number;
  readonly ends: readonly [EndSource, EndSource];
  /** How a designer reads the values between the ends: a length, a current and any range of a decade
   *  or more in equal ratios, and gm/ID in equal steps. */
  readonly scale: 'log' | 'linear';
}

/** The same with the values that are tried. */
interface Place {
  readonly steps: Steps;
  readonly ends: SearchedRange['ends'];
  readonly scale: SearchedRange['scale'];
  /** What a result says of the range, where the choice is a length. */
  readonly length?: FindRange;
}

/** The most that gm/ID moves between two values that are tried [1/V]. */
const GM_ID_STEP = 1.5;
/** How many steps any other range is tried in. */
const STEPS = 8;

/** `count` steps of the range from `lo` to `hi`, on a scale that also holds the value `here`: equal
 *  ratios where a designer reads the range on a logarithmic scale, and equal differences otherwise. */
function evenSteps(
  lo: number,
  hi: number,
  count: number,
  here: number,
  read: SearchedRange['scale'],
): Steps {
  const scale =
    Math.min(lo, here) > 0
      ? digitScale
      : evenScale(10 ** (Math.floor(Math.log10(hi - lo)) - DIGITS + 1), false);
  const inner = Array.from({ length: count - 1 }, (_, i) => {
    const part = (i + 1) / count;
    return Math.round(scale.at(read === 'log' ? lo * (hi / lo) ** part : lo + (hi - lo) * part));
  });
  const [first, last] = [scale.at(lo), scale.at(hi)];
  const stops = [first, ...new Set(inner.filter((n) => n > first && n < last)), last];
  return { ...scale, stops };
}

/**
 * Where the choice `p` is searched, or why it can't be. The range that the designer accepts comes
 * first. Without one, a choice that sets the length or the gm/ID of a transistor is searched over
 * what the tables hold, and any other choice over the range that a sweep of it walks. Undefined
 * where nothing gives a range.
 */
function placeFor(probe: PointProbe, p: SheetVar): Place | NoValue | undefined {
  const { min, max } = p.range ?? {};
  const inside = (
    [lo, hi]: readonly [number, number],
    source: EndSource,
  ): Pick<Place, 'ends'> & { lo: number; hi: number } => ({
    lo: Math.max(lo, min ?? -Infinity),
    hi: Math.min(hi, max ?? Infinity),
    ends: [
      min !== undefined && min >= lo ? 'range' : source,
      max !== undefined && max <= hi ? 'range' : source,
    ],
  });
  const devices = (quantity: 'L' | 'gm_id') =>
    (setBy(linesOf(probe.doc), quantity).get(p.name) ?? []).map(chainOf);

  const lengths = devices('L');
  if (lengths.length) {
    const length = lengthsOf([...new Set(lengths.flatMap((c) => probe.tables(c)))], p.range);
    if ('why' in length) return length;
    const scale = evenScale(length.grid, true);
    return {
      steps: { ...scale, stops: length.stored.map((l) => Math.round(scale.at(l))) },
      ends: inside(length.table, 'table').ends,
      scale: 'log',
      length,
    };
  }

  const placed = devices('gm_id').flatMap((c) => {
    const range = gmIdsOf(probe, c);
    return range ? [range] : [];
  });
  if (placed.length) {
    const table = [
      Math.max(...placed.map(([lo]) => lo)),
      Math.min(...placed.map(([, hi]) => hi)),
    ] as const;
    // Rounded inwards, so that the table holds both ends.
    const { at, value } = digitScale;
    const held = [value(Math.ceil(at(table[0]))), value(Math.floor(at(table[1])))] as const;
    const { lo, hi, ends } = inside(held, 'table');
    if (!(lo < hi)) return undefined;
    const steps = evenSteps(lo, hi, Math.ceil((hi - lo) / GM_ID_STEP), p.value, 'linear');
    return { steps, ends, scale: 'linear' };
  }

  const lo = min ?? p.min;
  const hi = max ?? p.max;
  if (lo === undefined || hi === undefined || !(lo < hi)) return undefined;
  const current = p.unit === 'A';
  const scale = lo > 0 && (current || hi / lo >= 10) ? 'log' : 'linear';
  return {
    steps: {
      ...evenSteps(lo, hi, STEPS, p.value, scale),
      ...(current ? { current: true as const } : {}),
    },
    scale,
    ends: [min === undefined ? 'sweep' : 'range', max === undefined ? 'sweep' : 'range'],
  };
}

/** The lowest and the highest gm/ID that the table gives the transistor at `chain`, at its length and
 *  its voltages in the design as it is. Undefined where it is not sized. */
function gmIdsOf(
  probe: PointProbe,
  chain: readonly { readonly name: string }[],
): readonly [number, number] | undefined {
  let at: Pick<SheetBlockReport, 'sizing' | 'blocks'> | undefined = probe.at({}, probe.points[0])
    .run.result;
  for (const { name } of chain) at = at?.blocks?.find((b) => b.name === name);
  return at?.sizing?.gmIds;
}

/** The lengths that the search steps through: those every table stores between the ends of what the
 *  sheet accepts, on the drawing grid. */
function lengthsOf(
  tables: readonly DeviceTable[],
  accepts: SheetVar['range'],
): FindRange | NoValue {
  const axes = tables.map((t) => [...(t.grid.axes.find((a) => a.name === 'l')?.values ?? [])]);
  if (!axes.length || axes.some((a) => !a.length)) return { why: 'no-length' };
  const table = [
    Math.max(...axes.map((a) => a[0])),
    Math.min(...axes.map((a) => a[a.length - 1])),
  ] as const;
  // Where the tables give different grids, the coarsest one is drawn in all of them.
  const given = tables.flatMap((t) => t.meta.drawingGrid ?? []);
  const grid = given.length ? Math.max(...given) : DEFAULT_DRAWING_GRID;
  // A stored length is the product of a decimal number and a power of ten, so a step is reached to
  // within the rounding noise.
  const steps = (l: number): number => Number((l / grid).toPrecision(12));
  const lo = Math.ceil(steps(Math.max(table[0], accepts?.min ?? 0)));
  const hi = Math.floor(steps(Math.min(table[1], accepts?.max ?? Infinity)));
  if (!(lo <= hi)) return { why: 'no-length', table };
  const inside = axes.flat().map((l) => Math.round(steps(l)));
  const stored = [...new Set([lo, ...inside.filter((n) => n > lo && n < hi), hi])]
    .sort((a, b) => a - b)
    .map((n) => Number((n * grid).toPrecision(12)));
  return {
    lo: stored[0],
    hi: stored[stored.length - 1],
    stored,
    table,
    grid,
    ...(given.length ? {} : { gridAssumed: true as const }),
  };
}

/** How far a search is: the length it is on, and how many values of it were evaluated. */
export interface FindProgress {
  readonly name: string;
  readonly count: number;
}

export interface FindOptions extends Pick<RunOptions, 'settings'> {
  /** Called each time a further length was evaluated. */
  readonly onProgress?: (p: FindProgress) => void;
}

/** A search that found its lengths and can still be asked for the rest of its reasons (searchLengths). */
export interface LengthsSearch {
  readonly result: FindResult;
  /** `result` with the reasons of every length: its other limit, and what each requirement allows.
   *  It evaluates more lengths, and changes nothing that was found. */
  reasons(): FindResult;
}

/**
 * Find every length `doc` gives to the search, one after the other in its order. A length is
 * searched with the ones before it at the value found for them, and the ones after it at the value
 * typed. Each is asked about at the points runConditions checks: the design is sized at `base`, and
 * held at the ends of its operating range and at the other conditions of `keys`. The result is not
 * written on the sheet (withFindResult). Pure; never throws.
 */
export function searchLengths(
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts: FindOptions = {},
): LengthsSearch {
  const probe = pointProbe(doc, primaryDevice, keys, deviceOf, refs, base, opts);
  const order = findOrderOf(doc);
  const values: Record<string, number> = Object.fromEntries(
    doc.params.filter(finds).map((p) => [p.name, p.value]),
  );
  const inputs = foundFor(doc, primaryDevice, keys, deviceOf, refs, base, opts);
  const searches: ((reasons: boolean) => LengthFound)[] = [];
  const lengths: LengthFound[] = [];
  let missing: string | undefined;
  for (const name of order) {
    const p = doc.params.find((q) => q.name === name)!;
    const prefer = p.prefer!;
    const { [name]: _own, ...beside } = values;
    const none = (why: NoValue): LengthFound => ({
      name,
      prefer,
      none: why,
      tried: [],
      count: 0,
      beside,
      unmoved: [],
    });
    if (missing !== undefined) {
      lengths.push(none({ why: 'waits', on: missing }));
      continue;
    }
    const place = placeFor(probe, p) ?? { why: 'no-length' };
    if ('why' in place) {
      lengths.push(none(place));
      missing = name;
      continue;
    }
    const search = new ChoiceSearch(name, prefer, probe, place.steps, beside, (count) =>
      opts.onProgress?.({ name, count }),
    );
    const got = search.first();
    const found = 'why' in got ? undefined : got;
    const result = (reasons: boolean): LengthFound => {
      const more = found && reasons ? { reasons: search.reasons(found) } : {};
      return {
        name,
        prefer,
        range: place.length,
        ...(found ? { value: place.steps.value(found.at) } : { none: got as NoValue }),
        ...(found?.by ? { by: search.limit(found.by, found.at, sideOf(prefer)) } : {}),
        ...search.asked(),
        beside,
        ...more,
      };
    };
    searches.push(result);
    lengths.push(result(false));
    if (found) values[name] = place.steps.value(found.at);
    else missing = name;
  }
  return {
    result: { lengths, for: inputs },
    reasons: () => ({
      lengths: lengths.map((l, i) => searches[i]?.(true) ?? l),
      for: inputs,
    }),
  };
}

/** Every length `doc` gives to the search, with all of its reasons (searchLengths). */
export const findLengths = (...asked: Parameters<typeof searchLengths>): FindResult =>
  searchLengths(...asked).reasons();

// --- the feasible range of one choice ------------------------------------------------------------

/** A sheet and the points it is checked at, as runConditions takes them. */
type SheetAsked = [
  doc: SheetDoc,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts?: Pick<RunOptions, 'settings'>,
];

/** One end of a feasible range. */
export interface RangeEnd {
  /** The last value that passes. */
  readonly at: number;
  /** What fails one step beyond it. Absent where the range that was searched ends there. */
  readonly by?: Limit;
  /** The first value beyond it that was tried and fails. */
  readonly fails?: number;
  /** A value further on where `by` passes again. */
  readonly again?: number;
}

/** The values of one choice at which every hard requirement passes at every checked point, while the
 *  other choices stay as they are. */
export interface FeasibleRange {
  readonly name: string;
  /** Where the search looked. Absent where nothing gives a range. */
  readonly searched?: SearchedRange;
  /** The lower and the upper end. Absent where no value that was tried passes; `none` then says
   *  why, unless nothing gives a range. */
  readonly ends?: readonly [RangeEnd, RangeEnd];
  readonly none?: NoValue;
}

const searchedIn = ({ steps: { stops, value }, ends, scale }: Place): SearchedRange => ({
  lo: value(stops[0]),
  hi: value(stops[stops.length - 1]),
  ends,
  scale,
});

/** Where feasibleRange searches each choice of `doc`, by name: undefined where its range holds no
 *  length that can be drawn. A choice that nothing gives a range is left out. It evaluates one design
 *  at most. */
export function searchedRanges(...asked: SheetAsked): Map<string, SearchedRange | undefined> {
  const probe = pointProbe(...asked);
  return new Map(
    choiceKnobs(probe.doc).flatMap((p) => {
      const place = placeFor(probe, p);
      if (!place) return [];
      return [[p.name, 'why' in place ? undefined : searchedIn(place)] as const];
    }),
  );
}

/**
 * The feasible range of the choice `name` of `doc`: the values around its present one at which every
 * hard requirement passes, at the points runConditions checks. Where the present value fails, it is
 * the range nearest to it. Each end is where one requirement just holds, with the complete design
 * checked there. Between the ends some values are tried, so the range passes at every value tried.
 * Pure; never throws.
 */
export function feasibleRange(name: string, ...asked: SheetAsked): FeasibleRange {
  const probe = pointProbe(...asked);
  const p = choiceKnobs(probe.doc).find((q) => q.name === name);
  const place = p && placeFor(probe, p);
  if (!p || !place) return { name };
  if ('why' in place) return { name, none: place };
  const { steps } = place;
  const { value } = steps;
  const searched = searchedIn(place);
  const search = new ChoiceSearch(name, 'min', probe, steps, {});
  const got = search.around(steps.at(p.value));
  if ('why' in got) return { name, searched, none: got };
  const end = ({ at, by, fails, again }: End, way: Way): RangeEnd => ({
    at: value(at),
    ...(by ? { by: search.limit(by, at, way) } : {}),
    ...(fails === undefined ? {} : { fails: value(fails) }),
    ...(again === undefined ? {} : { again: value(again) }),
  });
  return { name, searched, ends: [end(got[0], -1), end(got[1], 1)] };
}
