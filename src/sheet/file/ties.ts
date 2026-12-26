// Which transistors of a sheet take their sizes from another one, and why they do: the outputs of a
// current mirror, the two sides of a matched pair, or only a tie of the widths.
//
// A tie is what the file states: a width such as `4*M0.W`, a length that another transistor states, or a
// second placement. Pure; zero DOM.

import { grouped, matchesOf, railsIn, type Match, type Part } from '@gmid/circuit-drawing';
import { FINGER } from '../lines';
import { unionFind } from '../nodes';
import { isOfPoint } from '../relations';
import { at, entryOf, keysOf, listOf, stated, withEntry } from './entries';
import { factorText, fieldAt, ownName, widthFrom } from './fields';
import {
  FIND,
  QUANTITIES,
  type FileElement,
  type FileParam,
  type FilePlaced,
  type FileSheet,
  type FileSized,
} from './form';
import { heldAt, withTable } from './held';
import {
  filled,
  inDesign,
  inSheet,
  ofPart,
  statedAt,
  withPart,
  withoutUnread,
  type Pair,
} from './pair';
import { OF_ITS_PLACE, factorIn } from './remove';
import { rounded } from './scale';

/** A width that is taken from another transistor, `times` as wide. */
export interface WidthTie {
  readonly of: string;
  /** The factor, which can be an expression such as `3/2`. Absent where the two widths are equal. */
  readonly times?: string;
}

type AnyTransistor = Partial<FileSized & FilePlaced>;
const transistorsOf = (file: FileSheet): AnyTransistor[] => listOf(file, 'transistors');

/** The transistor from which the one at `index` takes its width, or undefined where it takes it from
 *  none. */
export function widthTie(file: FileSheet, index: number): WidthTie | undefined {
  const { name, placed, W } = transistorsOf(file)[index] ?? {};
  const tie = typeof placed === 'string' ? { of: placed } : widthFrom(W);
  if (!tie || tie.of === name || entryOf(file, 'part', tie.of)?.[0] !== 'transistors')
    return undefined;
  return Number(tie.times) === 1 ? { of: tie.of } : tie;
}

/** Whether the transistor at `index` takes its width from the one at `from`, also through others. */
function follows(file: FileSheet, index: number, from: number): boolean {
  const all = transistorsOf(file);
  const seen = new Set<number>();
  for (let i = index; i >= 0 && !seen.has(i);) {
    seen.add(i);
    const tie = widthTie(file, i);
    i = tie ? all.findIndex((t) => t.name === tie.of) : -1;
    if (i === from) return true;
  }
  return false;
}

/**
 * The transistor from which the one at `index` takes its length, or undefined where the length is its
 * own. Transistors that read one named length share it. It belongs to the one that also gives the width,
 * then to the one that the name is about, as `L_M1` is about M1, and else to the first of them.
 */
export function lengthTie(file: FileSheet, index: number): string | undefined {
  const all = transistorsOf(file);
  const { name, placed, L } = all[index] ?? {};
  if (typeof placed === 'string') return placed;
  if (typeof L !== 'string') return undefined;
  const text = L.trim();
  const direct = all.find((t) => t.name !== undefined && t.name !== name && text === `${t.name}.L`);
  if (direct || entryOf(file, 'value', text)?.[0] !== 'params') return direct?.name;

  const isOwn = (i: number): boolean => {
    const path = ['transistors', i, 'L'];
    const field = fieldAt(file, path);
    return !!field && ownName(file, path, field) !== undefined;
  };
  const width = widthTie(file, index)?.of;
  const peers = all.flatMap((t, i) =>
    i !== index && t.name !== undefined && String(t.L).trim() === text && !follows(file, i, index)
      ? [i]
      : [],
  );
  const first =
    peers.find((i) => all[i].name === width) ??
    (isOwn(index) ? undefined : (peers.find(isOwn) ?? peers.find((i) => i < index)));
  return first === undefined ? undefined : all[first].name;
}

/**
 * The sheet in which each transistor that shares the named length of the one at `index`, and takes its
 * length from another one, reads that one instead of the name. The length at `index` can then say something
 * else, and the others still follow.
 */
export function withLengthsTied(file: FileSheet, index: number): FileSheet {
  const all = transistorsOf(file);
  let next = file;
  for (const [i, { L }] of all.entries()) {
    const of = i !== index && L === all[index].L ? lengthTie(file, i) : undefined;
    if (of !== undefined) next = withEntry(next, ['transistors', i, 'L'], `${of}.L`);
  }
  return next;
}

/** The transistor that the one at `index` matches: it takes its width from it, and both have one type and one
 *  table. So both have one finger width, unless the one at `index` states its own. */
function matchOf({ sheet, design }: Pair, index: number): string | undefined {
  const all = transistorsOf(sheet);
  const { name, type, placed } = all[index] ?? {};
  const of = widthTie(sheet, index)?.of;
  if (of === undefined || placed !== undefined) return of;
  const [own, its] = [name, of].map((part) => design.tables?.[String(part)]);
  return all.find((t) => t.name === of)?.type === type && own === its ? of : undefined;
}

/** Why some transistors stand together. Those with `tied widths` have widths in a ratio. */
export type TiedKind =
  | 'current mirror'
  | 'cascodes'
  | 'matched pair'
  | 'current mirrors, matched'
  | 'same size'
  | 'tied widths';

/** Transistors that stand together, by their index in the list: one that states the sizes, and then each
 *  that takes its width from it. A transistor alone has no `kind`. */
export interface TiedGroup {
  readonly members: readonly number[];
  readonly kind?: TiedKind;
}

/** The transistors of a sheet in groups with tied widths, in the order of the list. `file` has its numbers in
 *  the fields. */
export function tiedGroups(file: FileSheet): TiedGroup[] {
  const all = transistorsOf(file);
  const ties = all.map((_, i) => widthTie(file, i));
  const indexOf = new Map(all.map((t, i) => [t.name, i]));
  const { find, union } = unionFind();
  ties.forEach((tie, i) => tie && union(String(i), String(indexOf.get(tie.of))));
  const groups = grouped(all.keys(), (i) => find(String(i)));

  /** The width of a transistor over that of the first one of its group, as far as the factors are numbers. */
  const widthOf = (i: number, seen: readonly number[] = []): number => {
    const tie = ties[i];
    if (!tie || seen.includes(i)) return 1;
    return Number(tie.times ?? 1) * widthOf(indexOf.get(tie.of)!, [...seen, i]);
  };
  const matches = matchesIn(file, (i, j) =>
    find(String(i)) === find(String(j)) ? widthOf(j) / widthOf(i) : undefined,
  );
  const sources = all.map(({ s }) => s);
  return [...groups.values()].map((group) => {
    // Two transistors that take the width from each other have no first one.
    const first = group.find((i) => !ties[i]) ?? group[0];
    const members = [first, ...group.filter((i) => i !== first)];
    return members.length > 1
      ? { members, kind: kindOf(matches, members, sources, ties) }
      : { members };
  });
}

/** The transistors that match in the whole circuit, by their index in the list. `ratio` compares the widths of
 *  two of them. Two components are equal where their fields give one number or one name, also where both are
 *  empty. */
function matchesIn(
  file: FileSheet,
  ratio: (i: number, j: number) => number | undefined,
): readonly Match[] {
  const isNode = (w: unknown): w is string => typeof w === 'string';
  const placed = transistorsOf(file).flatMap(({ type, d, g, s, b }, i) =>
    (type === 'n' || type === 'p') && isNode(d) && isNode(g) && isNode(s) && isNode(b)
      ? [{ i, part: { name: `${i}`, kind: type, d, g, s, b } }]
      : [],
  );
  const valueOf = (said: unknown): string => {
    const path = entryOf(file, 'value', said);
    const param = path?.[0] === 'params' ? (at(file, path) as FileParam) : undefined;
    return String(param?.value === FIND ? said : (param?.value ?? said));
  };
  const components = (listOf(file, 'elements') as Partial<FileElement>[]).flatMap(
    ({ name = '', kind, between, value }) =>
      kind && Array.isArray(between) && between.length === 2 && between.every(isNode)
        ? [{ part: { name, kind, between }, value: valueOf(value) }]
        : [],
  );
  const parts: Part[] = [...placed, ...components].map(({ part }) => part);
  const ports: unknown[] = [
    ...(Array.isArray(file.ports) ? file.ports : []),
    ...keysOf(file.imposed),
  ];
  const matches = matchesOf(parts, railsIn({ parts, ports: ports.filter(isNode) }), (a, b) => {
    if (a < placed.length) return ratio(placed[a].i, placed[b].i);
    const [x, y] = [a, b].map((k) => components[k - placed.length]);
    return x.value === y.value ? 1 : undefined;
  });
  return matches.map((m) => ({ ...m, a: placed[m.a].i, b: placed[m.b].i }));
}

/** Why the transistors of one group stand together. `sources` has the source node of each transistor. */
function kindOf(
  matches: readonly Match[],
  members: readonly number[],
  sources: readonly unknown[],
  ties: readonly (WidthTie | undefined)[],
): TiedKind {
  const own = matches.filter(({ a, b }) => members.includes(a) && members.includes(b));
  const mirrors = own.filter(({ kind }) => kind === 'mirror');
  const { find, union } = unionFind();
  for (const { a, b } of mirrors) union(String(a), String(b));
  const isOne = new Set(members.map((i) => find(String(i)))).size === 1;
  // The cascodes of a mirror stand on its transistors, so each has a source node of its own. The inputs of two
  // pairs on one mirror stand in the same way.
  if (mirrors.some(({ a, b }) => sources[a] === sources[b]))
    return isOne ? 'current mirror' : 'current mirrors, matched';
  if (isOne) return 'cascodes';
  if (own.length) return 'matched pair';
  return members.some((i) => ties[i]?.times !== undefined) ? 'tied widths' : 'same size';
}

/** The names of the transistors that can still take their widths from a netlist: each one that no other
 *  one sizes. There is none as soon as one of them states what sizes it, such as a gm/ID. `file` has its
 *  numbers in the fields. */
export function unsizedTransistors(file: FileSheet): string[] {
  const all = transistorsOf(file);
  // A transistor without a region carries no current, and it has its width from the start.
  const own = [...all.keys()].filter((i) => !widthTie(file, i) && all[i].region !== 'none');
  const isSized = (i: number): boolean =>
    QUANTITIES.some((q) => q !== 'L' && !OF_ITS_PLACE.has(q) && all[i][q] !== undefined);
  return own.some(isSized) ? [] : own.map((i) => String(all[i].name));
}

/** The pair in which each transistor that nothing sizes has its width [m] of `widths`, by its name. */
export const withWidths = (pair: Pair, widths: Readonly<Record<string, number>>): Pair =>
  unsizedTransistors(filled(pair))
    .filter((name) => Object.hasOwn(widths, name))
    .reduce((next, name) => inDesign(next, `${name}.W`, { value: widths[name] }), pair);

/** The product of some factors and an expression. */
const product = (factors: readonly string[], expression: string): string =>
  [...factors.map(factorText), factors.length ? factorText(expression) : expression].join('*');

/** The transistor at the start of the ties of another one, and the factors on the way there. A factor in
 *  the field of a transistor is its number or `find`. */
function rootOf(pair: Pair, index: number): { first: number; factors: string[] } {
  const { sheet, design } = pair;
  const all = transistorsOf(sheet);
  const factors: string[] = [];
  const seen = new Set<number>();
  let first = index;
  for (let tie = widthTie(sheet, index); tie && !seen.has(first); tie = widthTie(sheet, first)) {
    seen.add(first);
    const own = factorIn(sheet, ['transistors', first, 'W']);
    const times = (own !== undefined && heldAt(design, own).value) || tie.times;
    if (times !== undefined) factors.push(String(times));
    first = all.findIndex((t) => t.name === tie!.of);
  }
  return { first, factors };
}

/** The transistor at the start of the lengths that the one at `index` follows. */
function lengthRootOf(file: FileSheet, index: number): number {
  const all = transistorsOf(file);
  const seen = new Set<number>();
  let first = index;
  for (let of = lengthTie(file, index); of !== undefined; of = lengthTie(file, first)) {
    if (seen.has(first)) break;
    seen.add(first);
    first = all.findIndex((t) => t.name === of);
  }
  return first;
}

/** The finger width that the transistor at `index` has from the one that it matches: a number of the design, or
 *  what the sheet says. Undefined where it states its own, and where it has the one of the sheet. */
function fingerFrom(pair: Pair, index: number): string | number | undefined {
  const { sheet } = pair;
  const all = transistorsOf(sheet);
  const said = (i: number) => statedAt(pair, ['transistors', i, FINGER]).value;
  const seen = new Set<number>();
  let [i, width] = [index, said(index)];
  for (let of = matchOf(pair, i); of !== undefined; of = matchOf(pair, i)) {
    if (width !== undefined && width !== `${of}.${FINGER}`) break;
    seen.add(i);
    i = all.findIndex((t) => t.name === of);
    if (seen.has(i)) return undefined;
    width = said(i);
  }
  return i === index ? undefined : width;
}

/**
 * The pair in which each transistor of `indices` states its own sizes, or its own length where it takes
 * only that from another one. They start as those of the transistor that it was tied to, so the design
 * stays near the one before. A quantity that grows with the width gets the factor of the tie.
 */
export function untied(pair: Pair, indices: readonly number[]): Pair {
  const { sheet } = pair;
  const before = filled(pair);
  let next = pair;
  const isTied = (i: number): boolean => !!widthTie(sheet, i) || lengthTie(sheet, i) !== undefined;
  for (const i of indices.filter(isTied)) {
    const { placed, W, L, Wf, ...own } = transistorsOf(sheet)[i];
    const { first, factors } = rootOf(pair, i);
    const path = ['transistors', i];
    const from = ['transistors', first];
    const kept = {
      ...(lengthTie(sheet, i) === undefined ? { L } : {}),
      ...(widthTie(sheet, i) ? {} : { W }),
      ...(Wf === `${matchOf(pair, i)}.${FINGER}` ? {} : { Wf }),
    };
    const { region } = transistorsOf(sheet)[first];
    const shared = placed === undefined ? {} : { region };
    next = inSheet(next, path, stated(Object.entries({ ...own, ...kept, ...shared })));
    if (placed !== undefined) {
      const { device } = transistorsOf(before)[first];
      next = { ...next, design: withTable(next.design, String(own.name), device) };
      for (const key of ['headroom', 'simplifications'] as const)
        next = withPart(next, key, path, ofPart(pair, key, from));
    }
    for (const q of QUANTITIES) {
      const isStated = at(filled(next), [...path, q]) !== undefined;
      const source = q === 'L' ? ['transistors', lengthRootOf(sheet, i)] : from;
      const said =
        OF_ITS_PLACE.has(q) || isStated ? undefined : statedAt(pair, [...source, q]).value;
      if (said === undefined) continue;
      const by = isOfPoint(q) ? [] : factors;
      const times = by.reduce((x, factor) => x * Number(factor), 1);
      const address = `${String(own.name)}.${q}`;
      if (said === FIND || by.includes(FIND)) next = inDesign(next, address, { value: FIND });
      else if (typeof said === 'number' && !Number.isNaN(times))
        next = inDesign(next, address, { value: rounded(said * times) });
      else next = inSheet(next, [...path, q], product(by, String(said)));
    }
    const finger = fingerFrom(pair, i);
    if (typeof finger === 'number')
      next = inDesign(next, `${String(own.name)}.${FINGER}`, { value: finger });
    else if (finger !== undefined) next = inSheet(next, [...path, FINGER], finger);
    next = withoutUnread(next, factorIn(sheet, [...path, 'W']));
  }
  return next;
}
