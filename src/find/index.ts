// The search that finds a device's length from the requirements of a sheet.
//
// A designer gives a length to the search by the end of its range that they prefer (SheetVar.prefer).
// The search tries the lengths that the tables store, one after the other from that end, and sizes
// the whole design again at each. It stops at the first length where every hard requirement passes at
// every checked point. Then it closes in between that length and the last one that failed, until the
// two are one step of the drawing grid apart.
//
// It steps through the stored lengths because a requirement does not always move one way with
// length: on a measured table, the gain can pass, fail and pass again. A search from the two ends of
// the table would jump over the first stretch that passes. Between two stored lengths the tables are
// read along a smooth curve, so a stretch that lies completely between two of them can be missed. The
// result therefore says that a length passes where it was evaluated, and never that it is the
// shortest possible.
//
// The engine never sees the search. Each trial is one complete design with the length typed.
//
// Pure; zero DOM.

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
  type CornerKey,
  type Line,
  type RunOptions,
  type SheetDoc,
  type SheetRefIndex,
  type SheetVar,
} from '../sheet';
import { linesOf } from '../sheet/lines';
import { lengthsSetBy } from '../sheet/nodes';

/** The step a length can be drawn in where no table gives one [m]. */
export const DEFAULT_DRAWING_GRID = 5e-9;

/** How the search and the engine work, as a number in the fingerprint of what it found (foundFor). A
 *  change to either that can move a found length raises it, so that every stored length is found
 *  again. A change that rewrites the pinned library numbers (library.pin.test.ts) is such a change. */
const METHOD = 1;

// --- the result ----------------------------------------------------------------------------------

/** What stops a length: a requirement at one checked point, or, with no `id`, that the design has
 *  no answer there. */
export interface Limit {
  /** The check, by its tree key: its id, after the path of the block that holds it. */
  readonly id?: string;
  readonly at: PointAt;
  /** At a corner of the operating axes, the value of each axis there. */
  readonly corner?: CornerKey;
  /** Why there is no answer, where the limit is that. */
  readonly reason?: readonly Line[];
}

/** The lengths that one requirement allows around the found one, for a reader who asks why. */
export interface AllowedBy extends Limit {
  /** The shortest length of the stretch it allows. Absent where it sets none. */
  readonly from?: number;
  /** The longest length of that stretch. Absent where it sets none. */
  readonly to?: number;
  /** The last length it was seen to allow away from the preferred end, where it fails further on and
   *  the search did not look for the limit. */
  readonly seenTo?: number;
  /** Its relative margin at the shortest and at the longest length of the range. */
  readonly ends: readonly [number | undefined, number | undefined];
  /** Its smallest and its largest relative margin over the lengths it was evaluated at. */
  readonly span: readonly [number, number];
}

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

/** Why a search found no length. */
export type NoLength =
  /** Two limits leave no length between them: `near` allows only lengths away from the preferred
   *  end, and `far` only lengths closer to it. `short` is the margin of `near` at the last length
   *  that `far` allows. */
  | {
      readonly why: 'conflict';
      readonly near: AllowedBy;
      readonly far: AllowedBy;
      readonly short?: number;
    }
  /** One requirement fails at every length tried: its best margin, and the length it has it at. */
  | {
      readonly why: 'never';
      readonly by: Limit;
      readonly best: { readonly at: number; readonly marginPct: number };
      readonly span: readonly [number, number];
    }
  /** The design has no answer at any length tried. */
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
  readonly none?: NoLength;
  /** What fails one step of the grid closer to the preferred end. Absent where the found length is
   *  at that end of the range: no requirement limits it. */
  readonly by?: Limit;
  /** The stored lengths tried, in the order tried, and whether each passed. */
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
    /** The first stored length beyond it, which fails. */
    readonly fails: number;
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
    [...lengthsSetBy(linesOf(doc), names)].map(([name, chains]) => [
      name,
      chains.map((chain) => chain.map((b) => b.name).join('.')),
    ]),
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

// --- one length ----------------------------------------------------------------------------------

/** What a point gives at one length: whether it has an answer, and the margin of every hard
 *  requirement with one limit there, below zero exactly where the requirement fails. */
interface Reading {
  readonly answered: boolean;
  readonly margins: ReadonlyMap<string, number>;
  readonly corner?: CornerKey;
  readonly reason?: readonly Line[];
}

/** What fails at a length: a requirement at the point of that index, or that the point has no answer
 *  (no `id`). */
interface Blocker {
  readonly id?: string;
  readonly point: number;
}

const same = (a: Blocker, b: Blocker): boolean => a.id === b.id && a.point === b.point;

/** The search for one length. A length is a whole number of steps of the drawing grid here, so that
 *  two lengths are the same exactly when their numbers are. */
class LengthSearch {
  readonly range: FindRange;
  /** The lengths of `range.stored` in grid steps, from the preferred end. */
  readonly #stops: readonly number[];
  readonly #seen = new Map<number, (Reading | undefined)[]>();
  readonly #unmoved: Blocker[] = [];
  readonly #tried = new Map<number, boolean>();
  #found: { at: number; by?: Blocker; stop: number } | undefined;
  #none: NoLength | undefined;

  constructor(
    private readonly name: string,
    private readonly prefer: 'min' | 'max',
    private readonly probe: PointProbe,
    range: FindRange,
    private readonly beside: Readonly<Record<string, number>>,
    private readonly onTried: (count: number) => void,
  ) {
    this.range = range;
    const steps = range.stored.map((l) => Math.round(l / range.grid));
    this.#stops = prefer === 'min' ? steps : steps.reverse();
  }

  /** The length of `n` grid steps, without the rounding noise of the product. */
  #length(n: number): number {
    return Number((n * this.range.grid).toPrecision(12));
  }

  // -- the readings --

  #read(n: number, point: number): Reading {
    let at = this.#seen.get(n);
    if (!at) this.#seen.set(n, (at = []));
    const known = at[point];
    if (known) return known;
    const place = this.probe.points[point];
    const got = this.probe.at({ ...this.beside, [this.name]: this.#length(n) }, place);
    const margins = new Map<string, number>();
    let answered = got.answered;
    for (const [id, c] of got.checks) {
      if (!isHardCheck(c.kind) || c.op === '==') continue;
      if (c.status === 'na') answered = false;
      // The margin the verdict reads: one on its own limit is zero, and passes.
      else margins.set(id, c.marginPct);
    }
    const index = place.rangeEnd === undefined ? 0 : 1;
    const corner = got.run.points[index]?.corner;
    const reading: Reading = {
      answered,
      margins,
      ...(corner ? { corner } : {}),
      ...(answered ? {} : { reason: pointReason({ run: got.run, index }).lines }),
    };
    at[point] = reading;
    if (at.filter(Boolean).length === 1) this.onTried(this.#seen.size);
    return reading;
  }

  /** The margin of `b` at a length; none where its point has no answer or the check none. A point
   *  that `b` says has no answer has a margin of one side or the other. */
  #margin(n: number, b: Blocker): number | undefined {
    const r = this.#read(n, b.point);
    if (b.id === undefined) return r.answered ? 1 : -1;
    return r.answered ? r.margins.get(b.id) : undefined;
  }

  #passes = (n: number, b: Blocker): boolean => (this.#margin(n, b) ?? -1) >= 0;

  /** What fails at one point, the lowest margin first; that it has no answer, where it has none. */
  #blockersAt(n: number, point: number): Blocker[] {
    const r = this.#read(n, point);
    if (!r.answered) return [{ point }];
    return [...r.margins]
      .filter(([id, m]) => m < 0 && !this.#unmoved.some((u) => same(u, { id, point })))
      .sort(([, a], [, b]) => a - b)
      .map(([id]) => ({ id, point }));
  }

  /** What fails at a length, `first` before anything else: what failed at the last one often fails
   *  here too, and one point then rejects the length. Undefined where the length passes. */
  #blocker(n: number, first?: Blocker): Blocker | undefined {
    if (first && !this.#passes(n, first))
      return this.#read(n, first.point).answered ? first : { point: first.point };
    for (let p = 0; p < this.probe.points.length; p++) {
      const [worst] = this.#blockersAt(n, p);
      if (worst) return worst;
    }
    return undefined;
  }

  // -- the search --

  /** Whether the length moves `b` at all: its margin over the lengths that the tables store. That a
   *  point has no answer always counts as moved, because the length may be the cause. */
  #moves(b: Blocker): boolean {
    if (b.id === undefined || this.#stops.length < 2) return true;
    const [a, ...rest] = this.#stops.map((n) => this.#margin(n, b));
    return a === undefined || rest.some((m) => m === undefined || !sameMargin(m, a));
  }

  /** The last length that passes on the way from `good` to `bad`, and what fails one step beyond it:
   *  `b`, which fails at `bad`, or a requirement that fails closer to `good` than `b` does. */
  #close(bad: number, good: number, b: Blocker): { good: number; by: Blocker } {
    let by = b;
    let from = bad;
    for (;;) {
      const edge = this.#edge(from, good, by);
      const other = edge === good ? undefined : this.#blocker(edge);
      if (!other) return { good: edge, by };
      [from, by] = [edge, other];
    }
  }

  /** The length next to one where `b` fails and where `b` itself passes, between a length where it
   *  fails and one where it passes. */
  #edge(bad: number, good: number, b: Blocker): number {
    let [lo, hi] = [bad, good];
    // How often in a row one end stayed: a line through the margins can creep up on the limit from
    // one side.
    let [failed, passed] = [0, 0];
    while (Math.abs(hi - lo) > 1) {
      const n = this.#between(lo, hi, b, Math.max(failed, passed) > 1);
      if (this.#passes(n, b)) [hi, failed, passed] = [n, 0, passed + 1];
      else [lo, failed, passed] = [n, failed + 1, 0];
    }
    return hi;
  }

  /** The next length to try between one where `b` fails and one where it passes: where a straight
   *  line in log(L) through the two margins crosses zero, or the middle where a margin is missing or
   *  `halve` asks for it. */
  #between(bad: number, good: number, b: Blocker, halve: boolean): number {
    const [f, g] = [this.#margin(bad, b), this.#margin(good, b)];
    const line = !halve && b.id !== undefined && f !== undefined && g !== undefined && g > f;
    const part = line ? -f / (g - f) : 0.5;
    const n = Math.round(Math.exp(Math.log(bad) + (Math.log(good) - Math.log(bad)) * part));
    const s = Math.sign(good - bad);
    return s * Math.min(Math.max(s * n, s * bad + 1), s * good - 1);
  }

  /** Find the length, or say why there is none. */
  find(): void {
    let last: Blocker | undefined;
    for (const [i, n] of this.#stops.entries()) {
      const b = this.#blocker(n, last);
      this.#tried.set(n, !b);
      if (!b) {
        const step = last && this.#close(this.#stops[i - 1], n, last);
        this.#found = { at: step?.good ?? n, stop: i, ...(step ? { by: step.by } : {}) };
        return;
      }
      last = b;
    }
    this.#classify(last!);
  }

  /** Every stored length failed. Go from the preferred end to where what fails there first passes,
   *  and ask what fails at that length. What also fails all the way back to the preferred end is a
   *  stricter limit on this side, so go on to where that passes. What passes closer to the preferred
   *  end is the other side of a conflict. */
  #classify(last: Blocker): void {
    let near = this.#blocker(this.#stops[0]) ?? last;
    let needs = this.#stops[0];
    let from = 1;
    // `needs` moves away from the preferred end in every round, so the rounds end.
    for (;;) {
      const i = this.#stops.findIndex((n, k) => k >= from && this.#passes(n, near));
      if (i < 0) {
        // The length does not move what fails: leave it to the verdict, and search with the others.
        if (!this.#moves(near)) {
          this.#unmoved.push(near);
          return this.find();
        }
        this.#none = this.#never(near);
        return;
      }
      needs = this.#edge(i === from ? needs : this.#stops[i - 1], this.#stops[i], near);
      const others = this.probe.points.flatMap((_, p) => this.#blockersAt(needs, p));
      if (!others.length) {
        // A stretch between two stored lengths passes after all.
        this.#found = { at: needs, stop: i, by: near };
        return;
      }
      const closer = this.#stops.slice(0, i).reverse();
      const stricter = others.find((b) => !closer.some((n) => this.#passes(n, b)));
      if (!stricter) {
        this.#none = this.#conflict(near, needs, others, closer);
        return;
      }
      [near, from] = [stricter, i];
    }
  }

  /** `near` allows lengths from `needs` on, and each of `others` fails there and passes at one of the
   *  lengths `closer` to the preferred end: name the one of them that allows the fewest. */
  #conflict(near: Blocker, needs: number, others: Blocker[], closer: number[]): NoLength {
    let far = needs;
    let by = others[0];
    for (const b of others) {
      if (this.#passes(far, b)) continue;
      const allows = closer.find((n) => this.#before(n, far) && this.#passes(n, b));
      if (allows !== undefined) [far, by] = [this.#edge(far, allows, b), b];
    }
    const short = near.id === undefined ? undefined : this.#margin(far, near);
    return {
      why: 'conflict',
      near: this.#allowed(near, { near: needs }),
      far: this.#allowed(by, { far }),
      ...(short === undefined ? {} : { short }),
    };
  }

  #never(b: Blocker): NoLength {
    if (b.id === undefined) return { why: 'no-answer', by: this.#limit(b, this.#stops[0]) };
    const seen = this.#marginsOf(b);
    if (!seen.length)
      return { why: 'no-answer', by: this.#limit({ point: b.point }, this.#stops[0]) };
    const best = seen.reduce((a, c) => (c.marginPct > a.marginPct ? c : a));
    return { why: 'never', by: this.#limit(b), best, span: spanOf(seen) };
  }

  // -- the reasons --

  /** Look on the other side of the found length, and for what each requirement allows. */
  reasons(): LengthReasons | undefined {
    const found = this.#found;
    if (!found) return undefined;
    const beyond = this.#stops.slice(found.stop);
    let far: { good: number; by: Blocker; fails: number; again?: number } | undefined;
    let good = found.at;
    for (const n of beyond) {
      const b = this.#blocker(n);
      this.#tried.set(n, !b);
      if (b) {
        far = { ...this.#close(n, good, b), fails: n };
        break;
      }
      good = n;
    }
    if (far) {
      const { by, fails } = far;
      for (const n of beyond.slice(beyond.indexOf(fails) + 1)) {
        if (this.#passes(n, by)) {
          far.again = n;
          break;
        }
        this.#tried.set(n, false);
      }
    }
    return {
      ...(far
        ? {
            far: {
              at: this.#length(far.good),
              by: this.#limit(far.by),
              fails: this.#length(far.fails),
              ...(far.again === undefined ? {} : { again: this.#length(far.again) }),
            },
          }
        : {}),
      allowed: this.#allowedAround(found.at, far),
    };
  }

  /** What each requirement that fails somewhere allows around the length at `value`, the strictest
   *  over the checked points. */
  #allowedAround(value: number, far: { fails: number; again?: number } | undefined): AllowedBy[] {
    const last = this.#stops[this.#stops.length - 1];
    // Both ends are asked at every point, so each requirement that fails at one of them is known.
    for (const n of [this.#stops[0], last]) this.probe.points.forEach((_, p) => this.#read(n, p));
    const before = this.#stops.filter((n) => this.#before(n, value)).reverse();
    // Where what limits the length passes again further on, the search looked no further.
    const open = far?.again !== undefined;
    const beyond = this.#stops.filter(
      (n) => this.#before(value, n) && !(open && this.#before(far.fails, n)),
    );
    const ids = new Set(
      [...this.#seen.values()].flatMap((at) =>
        at.flatMap((r) => [...(r?.margins ?? [])].flatMap(([id, m]) => (m < 0 ? [id] : []))),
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
        ...[near?.at, past?.at].map((n) => (n ? Math.abs(Math.log(n / value)) : Infinity)),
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

  #marginsOf(b: Blocker): { at: number; marginPct: number }[] {
    return [...this.#seen].flatMap(([n, at]) => {
      const m = b.id === undefined ? undefined : at[b.point]?.margins.get(b.id);
      return m === undefined ? [] : [{ at: this.#length(n), marginPct: m }];
    });
  }

  #limit(b: Blocker, n?: number): Limit {
    const r =
      n === undefined
        ? [...this.#seen.values()].find((at) => at[b.point])?.[b.point]
        : this.#read(n, b.point);
    return {
      ...(b.id === undefined ? {} : { id: b.id }),
      at: this.probe.points[b.point],
      ...(r?.corner ? { corner: r.corner } : {}),
      ...(b.id === undefined && r?.reason ? { reason: r.reason } : {}),
    };
  }

  /** What `b` allows: `near` is its limit on the side of the preferred end, and `far` on the other. */
  #allowed(b: Blocker, limits: { near?: number; far?: number; seenTo?: number }): AllowedBy {
    const [from, to] =
      this.prefer === 'min' ? [limits.near, limits.far] : [limits.far, limits.near];
    const { seenTo } = limits;
    const end = (l: number): number | undefined =>
      b.id === undefined ? undefined : this.#margin(Math.round(l / this.range.grid), b);
    const ends = [end(this.range.lo), end(this.range.hi)] as const;
    const seen = this.#marginsOf(b);
    return {
      ...this.#limit(b),
      ...(from === undefined ? {} : { from: this.#length(from) }),
      ...(to === undefined ? {} : { to: this.#length(to) }),
      ...(seenTo === undefined ? {} : { seenTo: this.#length(seenTo) }),
      ends,
      span: seen.length ? spanOf(seen) : [0, 0],
    };
  }

  /** What the search has so far. */
  result(reasons?: LengthReasons): LengthFound {
    const found = this.#found;
    return {
      name: this.name,
      prefer: this.prefer,
      range: this.range,
      ...(found ? { value: this.#length(found.at) } : {}),
      ...(this.#none ? { none: this.#none } : {}),
      ...(found?.by ? { by: this.#limit(found.by) } : {}),
      tried: [...this.#tried].map(([n, passes]) => ({ at: this.#length(n), passes })),
      count: this.#seen.size,
      beside: this.beside,
      unmoved: this.#unmoved.map((b) => this.#limit(b)),
      ...(reasons ? { reasons } : {}),
    };
  }
}

const spanOf = (seen: readonly { marginPct: number }[]): [number, number] => [
  Math.min(...seen.map((s) => s.marginPct)),
  Math.max(...seen.map((s) => s.marginPct)),
];

/** Two margins that differ by no more than the noise of the calculation. */
const sameMargin = (a: number, b: number): boolean =>
  Math.abs(a - b) <= MARGIN_SNAP_REL * Math.max(1, Math.abs(a), Math.abs(b));

// --- a sheet -------------------------------------------------------------------------------------

/** The lengths the search for `name` steps through: those every table stores between the ends of what
 *  the sheet accepts, on the drawing grid. */
function rangeOf(
  probe: PointProbe,
  name: string,
  accepts: SheetVar['range'],
): FindRange | NoLength {
  const tables = [
    ...new Set(
      (lengthsSetBy(linesOf(probe.doc), [name]).get(name) ?? []).flatMap((c) => probe.tables(c)),
    ),
  ];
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
  const searches: LengthSearch[] = [];
  const lengths: LengthFound[] = [];
  let missing: string | undefined;
  for (const name of order) {
    const p = doc.params.find((q) => q.name === name)!;
    const prefer = p.prefer!;
    const { [name]: _own, ...beside } = values;
    const none = (why: NoLength): LengthFound => ({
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
    const range = rangeOf(probe, name, p.range);
    if ('why' in range) {
      lengths.push(none(range));
      missing = name;
      continue;
    }
    const search = new LengthSearch(name, prefer, probe, range, beside, (count) =>
      opts.onProgress?.({ name, count }),
    );
    search.find();
    searches.push(search);
    const found = search.result();
    lengths.push(found);
    if (found.value === undefined) missing = name;
    else values[name] = found.value;
  }
  return {
    result: { lengths, for: inputs },
    reasons: () => ({
      lengths: lengths.map((l, i) => (searches[i] ? searches[i].result(searches[i].reasons()) : l)),
      for: inputs,
    }),
  };
}

/** Every length `doc` gives to the search, with all of its reasons (searchLengths). */
export const findLengths = (...asked: Parameters<typeof searchLengths>): FindResult =>
  searchLengths(...asked).reasons();
