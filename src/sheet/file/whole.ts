// The design in which each transistor has a whole number of fingers. The number is the one that the netlist
// of the design has, so matched transistors keep the ratio of their widths as nearly as whole fingers can.
//
// The width of most transistors is a result. Its number of fingers then takes the place of what says how
// strongly the transistor is on, such as its gm/ID, and never that of its current. Only the design changes. So
// a transistor whose width comes from something that the design has no single number for stays as it is, and
// the result says why.
//
// Pure; zero DOM.

import { grouped } from '@gmid/circuit-drawing';
import { FINGERS } from '../../namespace';
import { isOfSize, matchesIn } from '../fingers';
import { isLine, type LinedSheet } from '../lines';
import type { Level } from '../meaning';
import { paramOf, type StatedBy } from '../setters';
import { copiesOf, sizedNetlist } from '../spice';
import { treeOf, type SheetTree } from '../structure';
import {
  addressOf,
  engineSolved,
  finds,
  PATH_SEP,
  withDots,
  type SheetResult,
  type SheetVar,
} from '../types';
import { changed, type Change } from './change';
import { FIND } from './form';
import { heldAt } from './held';
import { inDesign, type Pair } from './pair';
import { rounded } from './scale';

/** Why the width of a transistor can't be rounded in the design. */
export type Stays =
  /** The circuit gives the width, or the operating point that the width follows from. */
  | { readonly by: 'circuit' }
  /** The sheet of a block sets it. */
  | { readonly by: 'block'; readonly block: string }
  /** One value of the design is the operating point of this transistor and of others. */
  | { readonly by: 'value'; readonly value: string; readonly others: readonly string[] }
  /** The sheet gives a quantity such as `W` or `gm_id` by an expression, or by a value that is not a choice. */
  | { readonly by: 'expression'; readonly quantity: string; readonly expr: string };

/** The fingers of one transistor. */
export interface FingersOf {
  /** The transistor, with the blocks down to it, such as `bias.ref`. */
  readonly name: string;
  /** The width of one finger [m]. */
  readonly width: number;
  /** How many fingers make its width now. */
  readonly count: number;
  /** How many fingers the netlist of the design has for it. */
  readonly whole: number;
  /** Why it stays as it is. Absent where it gets a whole number, and where it follows a transistor that does. */
  readonly stays?: Stays;
}

/** Whether the design has a plain number for a value, which can then be another one. */
const isNumber = (p: SheetVar): boolean =>
  p.role === 'choice' && p.expr === undefined && Number.isFinite(p.value);

export interface WholeFingers {
  /** The transistors that share their fingers, such as the two of a mirror. The one that states the size comes
   *  first in each group. */
  readonly groups: readonly (readonly FingersOf[])[];
  /** The change that gives each transistor its whole number. Absent where every number that the design can round
   *  is whole. */
  readonly change?: Change;
}

/** How far a number of fingers may be from a whole one, because a width is a rounded number. */
const NEARLY = 1e-6;
/** Whether a number of fingers counts as a whole one. */
export const isWholeCount = (count: number): boolean =>
  Math.abs(count - Math.round(count)) <= NEARLY * count;

const nameOf = ({ path }: Level): string => path.slice(0, -PATH_SEP.length);

/** What says the size of a transistor: its width, or else how strongly it is on. */
interface Size {
  readonly quantity: string;
  /** The expression, in the names of the sheet at `path`. */
  readonly text: string;
  readonly path: string;
  /** The value that is the quantity. Absent where an expression gives it. */
  readonly by?: StatedBy;
}

/** What says the size of the transistor of `lv`. Undefined where the circuit gives its gate voltage and its
 *  current, and so its width. */
function sizeOf(tree: SheetTree, lv: Level): Size | undefined {
  const { states } = lv.line!;
  const quantity = states.W
    ? 'W'
    : (Object.keys(states).find(isOfSize) ?? (states.gm ? 'gm' : undefined));
  const said = quantity === undefined ? undefined : states[quantity];
  if (quantity === undefined || !said) return undefined;
  // The lines have a number of fingers as the width that it gives, `(nf)*M1.Wf`.
  const fingers = said.key === FINGERS ? /^\((.*)\)\*\w+$/.exec(said.expr)?.[1] : undefined;
  const [text, path] = [fingers ?? said.expr, lv.parent!.path];
  return { quantity: said.key ?? quantity, text, path, by: paramOf(tree, text, path) };
}

const isWidth = ({ quantity }: Size): boolean => quantity === 'W' || quantity === FINGERS;

/** The transistors that one matches, the nearest first. */
function followedBy(name: string, matches: ReadonlyMap<string, string>): string[] {
  const followed: string[] = [];
  for (let of = matches.get(name); of !== undefined; of = matches.get(of)) {
    if (of === name || followed.includes(of)) break;
    followed.push(of);
  }
  return followed;
}

/** The transistors in groups that match, by their names. The groups have the order of the sheet, and those that are
 *  in its blocks alone come last. */
function groupsOf(all: readonly Level[], matches: ReadonlyMap<string, string>): string[][] {
  const first = (lv: Level): string => followedBy(nameOf(lv), matches).at(-1) ?? nameOf(lv);
  const isInBlock = (names: readonly string[]): boolean =>
    names.every((name) => name.includes(PATH_SEP));
  const inOrder = [...all].sort(
    (a, b) => a.path.split(PATH_SEP).length - b.path.split(PATH_SEP).length,
  );
  const groups = [...grouped(inOrder, first)].map(([lead, group]) => {
    const names = group.map(nameOf);
    return names.includes(lead) ? [lead, ...names.filter((name) => name !== lead)] : names;
  });
  return [...groups.filter((g) => !isInBlock(g)), ...groups.filter(isInBlock)];
}

/**
 * The fingers of each transistor of a calculated design, and the change that makes them whole. `lines` are those of
 * the sheet and its design, and `result` is their calculation. Undefined where the sheet is no circuit, or where a
 * transistor has no width or no known finger width.
 */
export function wholeFingers(
  pair: Pair,
  lines: LinedSheet,
  result: SheetResult,
): WholeFingers | undefined {
  const net = sizedNetlist(lines, result);
  const copies = copiesOf(net, ({ device }) => device ?? '');
  if (!copies.size || copies.size < net.devices.length) return undefined;
  const sizes = new Map(
    [...copies].map(([{ path, W, Wf }, whole]) => [path, { whole, W: W!, Wf: Wf! }]),
  );

  const tree = treeOf(lines);
  const all = [...tree.levels.values()].filter((lv) => isLine(lv.at) && sizes.has(nameOf(lv)));
  /** The transistors that state their size. A second placement has the one of the first. */
  const own = all
    .filter((lv) => lv.line!.placed === undefined)
    .map((lv) => ({ name: nameOf(lv), size: sizeOf(tree, lv) }));
  const paramFor = ({ by }: Size): SheetVar | undefined =>
    by?.at.params.find((p) => p.name === by.param);
  /** The other transistors that have their size from the same value. */
  const othersOn = (name: string, { by }: Size): string[] =>
    own.flatMap(({ name: other, size }) =>
      by && other !== name && size?.by?.at === by.at && size.by.param === by.param ? [other] : [],
    );
  /** The number of the design that can be another one for the transistor, or why there is none. One that is the
   *  operating point of several transistors can't make each of them whole. */
  const numberFor = (
    name: string,
    size: Size | undefined,
  ): { size: Size; p: SheetVar } | { stays: Stays } => {
    if (!size) return { stays: { by: 'circuit' } };
    const at = size.by?.at.path ?? size.path;
    if (at !== '') return { stays: { by: 'block', block: at.slice(0, -PATH_SEP.length) } };
    const p = paramFor(size);
    if (p && (engineSolved(p) || finds(p))) return { stays: { by: 'circuit' } };
    if (!p || !isNumber(p))
      return { stays: { by: 'expression', quantity: size.quantity, expr: withDots(size.text) } };
    const others = isWidth(size) ? [] : othersOn(name, size);
    return others.length
      ? { stays: { by: 'value', value: withDots(p.name), others } }
      : { size, p };
  };

  let next = pair;
  let isWhole = true;
  const stays = new Map<string, Stays>();
  const matches = matchesIn(lines);
  for (const { name, size: said } of own) {
    const { whole, W, Wf } = sizes.get(name)!;
    const number = numberFor(name, said);
    if ('stays' in number) {
      // One that takes its width from the transistor that it matches follows that one.
      if (!(said && isWidth(said) && matches.has(name))) stays.set(name, number.stays);
      continue;
    }
    const { size, p } = number;
    if (isWholeCount(W / Wf)) continue;
    isWhole = false;
    const address = addressOf(p.name);
    const held = heldAt(next.design, address);
    if (isWidth(size)) {
      const value = size.quantity === FINGERS ? whole : rounded(whole * Wf);
      next = inDesign(next, address, { ...held, value });
      continue;
    }
    const isInRow = address === `${name}${PATH_SEP}${size.quantity}`;
    // Its range stays. In the row of the transistor, it is then a limit of what the number of fingers gives.
    next = inDesign(next, address, { ...held, value: isInRow ? undefined : FIND });
    next = inDesign(next, `${name}${PATH_SEP}${FINGERS}`, { value: whole });
  }
  /** Why a transistor stays as it is, or the one whose width it takes. */
  const whyOf = (name: string): Stays | undefined =>
    [name, ...followedBy(name, matches)].map((of) => stays.get(of)).find(Boolean);
  return {
    groups: groupsOf(all, matches).map((names) =>
      names.map((name) => {
        const { whole, W, Wf } = sizes.get(name)!;
        const why = whyOf(name);
        return { name, width: Wf, count: W / Wf, whole, ...(why ? { stays: why } : {}) };
      }),
    ),
    ...(isWhole ? {} : { change: changed(pair, next, ['transistors']) }),
  };
}
