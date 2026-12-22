// The walk that decides which way a searched relation moves in its unknown, from the structure
// graph of the sheet and the two evaluations at the ends of the search. Pure and DOM-free: it reads
// the graph, the values and sizing reports the two end evaluations hold, and each device's table,
// and makes no evaluation of its own.
//
// From the relation's expression it follows the graph back to the unknown: a typed value, a default
// or a fixed quantity is constant; another param the node solves is held where it was found, and is
// recorded, since a proof then rests on that param having only one root; an equation, an override
// or a given moves the way its expression does (direction.ts); a diode's drain voltage moves with
// its gate voltage; a quantity read from a device's table moves by the device rules and the table
// checks (tablecheck.ts). Anything that reads itself, or a value a block solves inside itself, is
// not shown. "Not shown" is never evidence that the relation is not monotonic.

import {
  expressionDirection,
  type Direction,
  type ExpressionReason,
  type Shown,
} from './direction';
import {
  deviceDirection,
  type InputMotion,
  type SizedFrom,
  type TableCheckRecord,
  type TableReason,
} from './tablecheck';
import { CONSTANTS } from '../constants';
import type { DeviceTable } from '../types';
import { DEVICE_NAMES, type SheetGivens, type SizingReport } from './types';
import { metaScalars } from '../derive';
import { identifiersOf, type StructureRelation, type StructureUnknown } from './structure';

/** Why a search's relation is not shown to move one way, or why a search is not a proof although
 *  it is. Each carries what a sentence about it needs. */
export type ProofReason =
  | ExpressionReason
  | TableReason
  /** The search is of a hold: a sized design is not checked. */
  | { readonly kind: 'hold' }
  /** The stretch searched is not the whole range the wiring allows. */
  | { readonly kind: 'range' }
  /** The unknown is settled together with others by repetition. */
  | { readonly kind: 'group'; readonly members: readonly string[] }
  /** The relation reads `name`, an unknown found earlier whose root is not shown to be the only
   *  one in its own range. */
  | { readonly kind: 'earlier'; readonly name: string }
  /** The relation reads `name` where another search landed on it, within that search's
   *  tolerance of its root, and the engine could not show the sign that the proof needs at every
   *  value that tolerance allows. `why` says what stopped it:
   *  - `tolerance`: the relation reads opposite signs, or zero, at the two ends of the bracket
   *    around that root, so a root of the relation within the tolerance is not excluded;
   *  - `end`: the search took an end of its range as the root by its tolerance, with no bracket
   *    around the root;
   *  - `chain`: the search for `name` read other params found before it, so the tolerance of those
   *    moves its root by an amount that the engine does not bound;
   *  - `corner`: at a corner of the brackets, a device is outside its table or not sized;
   *  - `budget`: the evaluations ran out before every corner of the brackets was read;
   *  - `walk`: the relation was not shown to move one way across the brackets (`walk` is the
   *    walk's own reason);
   *  - `many`: more params than the engine reads the corners of;
   *  - `pair`: the proof is over a pair, and it reads its corners only where `name` landed. */
  | {
      readonly kind: 'landed';
      readonly name: string;
      readonly why: 'tolerance' | 'end' | 'chain' | 'corner' | 'budget' | 'walk' | 'many' | 'pair';
      readonly walk?: ProofReason;
    }
  /** The relation reads `name`, which a block finds by a search of its own. */
  | { readonly kind: 'block-search'; readonly name: string }
  /** `name` reads itself. */
  | { readonly kind: 'cycle'; readonly name: string }
  /** The relation does not move with the unknown at all. */
  | { readonly kind: 'level' }
  /** The search runs inside a block, whose inputs its parent may still be finding. */
  | { readonly kind: 'block' }
  /** The engine kept no record of the two ends this search read. */
  | { readonly kind: 'no-record' }
  /** The search is the outer one of a pair, with `inner` found at each of its trial values, and
   *  the proof over the pair failed at `step`: the engine read no physical range for the inner
   *  member (`range`), the inner member was found outside that range (`outside`), a corner of the
   *  two ranges does not read the design (`corner`), the evaluations ran out before every corner
   *  was read (`budget`), the inner relation was not shown to move one way along the diagonal
   *  opposite the outer one's (`across`), or not shown to move strictly one way in the inner
   *  member at the outer end the proof reads (`edge`). `why` is the walk's own reason, where the
   *  walk gave one. */
  | {
      readonly kind: 'nested';
      readonly inner: string;
      readonly step: 'range' | 'outside' | 'corner' | 'budget' | 'across' | 'edge';
      readonly why?: ProofReason;
    };

/** A relation's direction in its unknown, as a failed search records it: shown rising or falling,
 *  with every table check it rests on, or not shown with one reason. */
export type ProofDirection =
  | {
      readonly shown: true;
      readonly way: 'rising' | 'falling';
      readonly strict: boolean;
      readonly checks: readonly TableCheckRecord[];
      /** The sheet also declares a simplification, and this proof is about its full circuit. */
      readonly fullCircuit?: true;
      /** The search is the outer one of a pair: the proof covers every value of `inner` that
       *  solves its own relation (see the nested proof in eval.ts). */
      readonly nested?: { readonly inner: string };
    }
  | { readonly shown: false; readonly reason: ProofReason };

/** One level of the sheet tree at the two ends of a search: what each end's evaluation holds for
 *  it, the table its device is sized on, and the givens its device is read with. */
export interface ProofLevel {
  readonly values: readonly [Readonly<Record<string, number>>, Readonly<Record<string, number>>];
  readonly sizing: readonly [SizingReport | undefined, SizingReport | undefined];
  /** The same level at other evaluations inside the stretch walked. A value the walk takes for a
   *  constant must read the same there as at the two ends. */
  readonly more?: readonly {
    readonly values: Readonly<Record<string, number>>;
    readonly sizing: SizingReport | undefined;
  }[];
  readonly table?: DeviceTable;
  readonly givens?: SheetGivens;
}

export interface WalkInput {
  readonly relations: readonly StructureRelation[];
  readonly unknowns: readonly StructureUnknown[];
  /** The relation searched, and the unknown it is searched for (graph ids). */
  readonly relation: string;
  readonly unknown: string;
  /** The level at `path` (`''`, `in.`), or undefined where an end does not hold it. */
  readonly level: (path: string) => ProofLevel | undefined;
  /** Other solved params of the node that move between the two ends, by graph id, each with the
   *  way it moves as the unknown rises. Every other solved param is held where it was found. */
  readonly moving?: ReadonlyMap<string, Shown>;
}

export interface WalkResult {
  readonly direction: Direction<ProofReason>;
  /** Every table check the direction rests on. */
  readonly checks: readonly TableCheckRecord[];
  /** Params of the searched node, other than the unknown, that the relation reads: each is held
   *  where it was found. */
  readonly earlier: readonly string[];
}

const RISING: Shown = { shown: true, way: 'rising', strict: true };
const CONSTANT: Shown = { shown: true, way: 'constant', strict: false };
const notShown = (reason: ProofReason): Direction<ProofReason> => ({ shown: false, reason });

/** The device a level path names in a reason: `''` for the sheet's own, else the block path. */
const deviceName = (path: string): string => path.replace(/\.$/, '');

/** Which pair of givens a device is sized from, where a device rule covers it. */
function sizedFrom(g: SheetGivens): SizedFrom | undefined {
  const has = (k: keyof SheetGivens): boolean => g[k] !== undefined;
  const bound = (['gm', 'gm_id', 'id', 'W', 'ft', 'gm_gds', 'av0', 'vstar', 'vgs'] as const).filter(
    has,
  );
  const is = (a: string, b: string): boolean =>
    bound.length === 2 && bound.includes(a as never) && bound.includes(b as never);
  if (is('gm_id', 'id')) return 'gm_id+id';
  if (is('W', 'id')) return 'W+id';
  if (is('vgs', 'W')) return 'vgs+W';
  if (is('vgs', 'id')) return 'vgs+id';
  return undefined;
}

/**
 * The direction of the searched relation's expression in its unknown, following the graph back from
 * it (see the file's opening). Every name an expression reads is passed with its value at both ends,
 * whether or not it stands for an unknown, so a name the sheet binds is never taken for a constant
 * of the same name.
 */
export function walkRelation(inp: WalkInput): WalkResult {
  const byDetermines = new Map<string, StructureRelation>();
  for (const r of inp.relations) if (r.determines !== null) byDetermines.set(r.determines, r);
  const unknowns = new Map(inp.unknowns.map((u) => [u.id, u]));
  const memo = new Map<string, Direction<ProofReason>>();
  const visiting = new Set<string>();
  const checks: TableCheckRecord[] = [];
  const earlier = new Set<string>();

  const walk = (id: string): Direction<ProofReason> => {
    if (id === inp.unknown) return RISING;
    const hit = memo.get(id);
    if (hit) return hit;
    const u = unknowns.get(id);
    const name = u?.name ?? id.slice(2);
    if (visiting.has(id)) return notShown({ kind: 'cycle', name });
    visiting.add(id);
    const out = walkOne(id, u, name);
    visiting.delete(id);
    memo.set(id, out);
    return out;
  };

  const walkOne = (
    id: string,
    u: StructureUnknown | undefined,
    name: string,
  ): Direction<ProofReason> => {
    const rel = byDetermines.get(id);
    if (!rel) {
      // A param no relation determines is one the engine solves: the node's own is held where it
      // was found; a block's is found by the block's own search at every evaluation.
      if (u?.solved && u.level === '') {
        const moves = inp.moving?.get(id);
        if (moves) return moves;
        earlier.add(name);
        return CONSTANT;
      }
      return notShown({ kind: 'block-search', name });
    }
    // A param or an equation of a sized level named like a device quantity: the sizing writes the
    // device's value over it, so what the engine reads is not what the relation says.
    const level = inp.level(rel.level);
    const own = name.slice(rel.level.length);
    if ((rel.kind === 'value' || rel.kind === 'equation') && level?.givens && DEVICE_NAMES.has(own))
      return notShown({ kind: 'unknown-name', name });
    switch (rel.kind) {
      case 'value':
        // A typed value is the same at both ends; one that is not was set by something the graph
        // does not see, and is not followed.
        return level &&
          [level.values[1], ...(level.more ?? []).map((m) => m.values)].some(
            (v) => v[own] !== level.values[0][own],
          )
          ? notShown({ kind: 'unknown-name', name })
          : CONSTANT;
      case 'default':
      case 'fixed':
        return CONSTANT;
      case 'diode':
        return walk(`d:${rel.level}vgs`);
      case 'table':
        return device(rel);
      default:
        return expression(rel);
    }
  };

  /** A direction read as constant whose value differs between the two ends, or at another
   *  evaluation the walk was given (`more`): the engine moved it by something the graph does not
   *  see, so it is not followed. */
  const settled = (
    d: Direction<ProofReason>,
    ends: readonly [number, number],
    name: string,
    more: readonly number[] = [],
  ): Direction<ProofReason> =>
    d.shown &&
    d.way === 'constant' &&
    [ends[1], ...more].some((v) => v !== ends[0] && !(Number.isNaN(v) && Number.isNaN(ends[0])))
      ? notShown({ kind: 'unknown-name', name })
      : d;

  const expression = (rel: StructureRelation): Direction<ProofReason> => {
    if (rel.expr === undefined) return notShown({ kind: 'cycle', name: rel.about });
    const level = inp.level(rel.at ?? rel.level);
    if (!level) return notShown({ kind: 'block-search', name: rel.about });
    const valueIn = (values: Readonly<Record<string, number>>, n: string): number => {
      const v = values[n];
      if (v !== undefined) return v;
      return Object.prototype.hasOwnProperty.call(CONSTANTS, n) ? CONSTANTS[n] : NaN;
    };
    const endOf = (n: string, e: 0 | 1): number => valueIn(level.values[e], n);
    const names: Record<string, { dir: Direction<ProofReason>; ends: [number, number] }> = {};
    const scalars = level.table ? metaScalars(level.table.meta) : {};
    for (const n of identifiersOf(rel.expr)) {
      const bound = rel.binds?.[n];
      const ends: [number, number] = [endOf(n, 0), endOf(n, 1)];
      // A name the graph does not bind is constant only where the engine reads it so: a constant,
      // or a scalar of the table, the same at both ends. Anything else (a column the table passes
      // through, a name the sizing writes) is not followed.
      const known =
        Object.prototype.hasOwnProperty.call(CONSTANTS, n) ||
        Object.prototype.hasOwnProperty.call(scalars, n);
      names[n] = {
        dir: settled(
          bound ? walk(bound) : known ? CONSTANT : notShown({ kind: 'unknown-name', name: n }),
          ends,
          n,
          (level.more ?? []).map((m) => valueIn(m.values, n)),
        ),
        ends,
      };
    }
    return expressionDirection<ProofReason>(rel.expr, names);
  };

  const device = (rel: StructureRelation): Direction<ProofReason> => {
    const P = rel.level;
    const quantity = rel.about.slice(P.length);
    const dev = deviceName(P);
    const level = inp.level(P);
    const [s0, s1] = level?.sizing ?? [undefined, undefined];
    const givens = level?.givens;
    const from = givens && sizedFrom(givens);
    if (!level?.table || !givens || !s0?.ok || !s1?.ok || !from)
      return notShown({
        kind: 'no-rule',
        device: dev,
        quantity,
        sizedFrom: from ?? 'other',
        moving: [],
      });
    const sizedIn = (
      k: string,
      s: SizingReport | undefined,
      values: Readonly<Record<string, number>>,
    ): number =>
      !s?.ok
        ? NaN
        : k === 'vgs' || k === 'id' || k === 'W' || k === 'L'
          ? s[k]
          : (values[k] ?? NaN);
    const sized = (k: string, s: SizingReport, e: 0 | 1): number => sizedIn(k, s, level.values[e]);
    const more = level.more ?? [];
    const motion = (
      k: string,
      a: number,
      b: number,
      also: readonly number[],
    ): InputMotion<ProofReason> => ({
      dir: settled(walk(`d:${P}${k}`), [a, b], `${P}${k}`, also),
      ends: [a, b],
    });
    const given: Record<string, InputMotion<ProofReason>> = {};
    for (const k of from.split('+'))
      given[k] = motion(
        k,
        sized(k, s0, 0),
        sized(k, s1, 1),
        more.map((m) => sizedIn(k, m.sizing, m.values)),
      );
    const bias: Record<string, InputMotion<ProofReason>> = {};
    const axes = new Set([...Object.keys(s0.bias ?? {}), ...Object.keys(s1.bias ?? {})]);
    for (const a of axes) {
      if (givens.diode === true && a === 'vds') continue;
      bias[a] = motion(
        a,
        s0.bias?.[a] ?? NaN,
        s1.bias?.[a] ?? NaN,
        more.map((m) => (m.sizing?.ok ? (m.sizing.bias?.[a] ?? NaN) : NaN)),
      );
    }
    const r = deviceDirection<ProofReason>(
      {
        device: dev,
        table: level.table,
        sizedFrom: from,
        diode: givens.diode === true,
        L: motion(
          'L',
          s0.L,
          s1.L,
          more.map((m) => (m.sizing?.ok ? m.sizing.L : NaN)),
        ),
        givens: given,
        bias,
      },
      quantity === 'w' ? 'W' : quantity,
    );
    if (!r.shown) return r;
    checks.push(...r.checks);
    return { shown: true, way: r.way, strict: r.strict };
  };

  // The searched relation determines nothing (a residual), so it is walked by its expression.
  const searched = inp.relations.find((r) => r.id === inp.relation);
  const result = searched ? expression(searched) : notShown({ kind: 'level' });
  return { direction: result, checks, earlier: [...earlier] };
}

/**
 * The direction of a searched relation, read for a proof: shown rising or falling with the checks it
 * rests on, or not shown with its reason. A relation that does not move is not shown either.
 */
export function relationDirection(inp: WalkInput): {
  direction: ProofDirection;
  earlier: readonly string[];
} {
  const w = walkRelation(inp);
  const d = w.direction;
  if (!d.shown) return { direction: { shown: false, reason: d.reason }, earlier: w.earlier };
  if (d.way === 'constant')
    return { direction: { shown: false, reason: { kind: 'level' } }, earlier: w.earlier };
  return {
    direction: { shown: true, way: d.way, strict: d.strict, checks: w.checks },
    earlier: w.earlier,
  };
}
