// Which transistors of a sheet take their sizes from another one, and why they do: the outputs of a
// current mirror, the two sides of a matched pair, or only the same size.
//
// A tie is what the file states: a width such as `4*M0.W`, a length that another transistor states, or a
// second placement. Pure; zero DOM.

import { grouped, matchesOf, railsIn, type Match, type Part } from '@gmid/circuit-drawing';
import { unionFind } from '../nodes';
import { isOfPoint } from '../relations';
import { at, entryOf, keysOf, listOf, stated, withEntry } from './entries';
import {
  factorText,
  fieldAt,
  ownName,
  unitsIn,
  widthFrom,
  withNamed,
  withoutUnread,
  type TypedValue,
} from './fields';
import {
  FIND,
  QUANTITIES,
  type FileElement,
  type FileParam,
  type FilePlaced,
  type FileSheet,
  type FileSized,
} from './form';
import { OF_ITS_PLACE } from './remove';
import { rounded } from './scale';
import { quantityField } from './typed';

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

/** Why some transistors have one size. */
export type TiedKind =
  'current mirror' | 'cascodes' | 'matched pair' | 'current mirrors, matched' | 'same size';

/** Transistors that stand together, by their index in the list: one that states the sizes, and then each
 *  that takes its width from it. A transistor alone has no `kind`. */
export interface TiedGroup {
  readonly members: readonly number[];
  readonly kind?: TiedKind;
}

/** The transistors of a sheet in groups with one size, in the order of the list. */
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
    return members.length > 1 ? { members, kind: kindOf(matches, members, sources) } : { members };
  });
}

/** The transistors that match in the whole circuit, by their index in the list. `ratio` compares the widths of
 *  two of them. Two components are equal where the file gives them one value. */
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
  const components = (listOf(file, 'elements') as Partial<FileElement>[]).flatMap(
    ({ name = '', kind, between, value }) =>
      kind && Array.isArray(between) && between.length === 2 && between.every(isNode)
        ? [{ part: { name, kind, between }, value: String(paramOf(file, value)?.value ?? value) }]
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

/** Why the transistors of one group have one size. `sources` has the source node of each transistor. */
function kindOf(
  matches: readonly Match[],
  members: readonly number[],
  sources: readonly unknown[],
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
  return own.length ? 'matched pair' : 'same size';
}

/** The names of the transistors that can still take their widths from a netlist: each one that no other
 *  one sizes. There is none as soon as one of them states what sizes it, such as a gm/ID. */
export function unsizedTransistors(file: FileSheet): string[] {
  const all = transistorsOf(file);
  // A transistor without a region carries no current, and it has its width from the start.
  const own = [...all.keys()].filter((i) => !widthTie(file, i) && all[i].region !== 'none');
  const isSized = (i: number): boolean =>
    QUANTITIES.some((q) => q !== 'L' && !OF_ITS_PLACE.has(q) && all[i][q] !== undefined);
  return own.some(isSized) ? [] : own.map((i) => String(all[i].name));
}

/** The sheet in which each transistor that nothing sizes has its width [m] of `widths`, by its name. */
export function withWidths(file: FileSheet, widths: Readonly<Record<string, number>>): FileSheet {
  let next = file;
  for (const name of unsizedTransistors(file)) {
    const path = Object.hasOwn(widths, name) ? entryOf(file, 'part', name) : undefined;
    if (path)
      next = withNamed(next, [...path, 'W'], quantityField(name, 'W'), { value: widths[name] });
  }
  return next;
}

/** The value that a name stands for, or undefined where it is another name. */
const paramOf = (file: FileSheet, name: unknown): FileParam | undefined => {
  const definition = entryOf(file, 'value', name);
  return definition?.[0] === 'params' ? (at(file, definition) as FileParam) : undefined;
};

/** What a statement says without the name that the file gives its number: the number, `find`, an
 *  expression, or undefined where the value is open. */
function saidBy(file: FileSheet, said: unknown): TypedValue | string | undefined {
  const param = paramOf(file, said);
  const value = param ? param.value : said;
  if (value === FIND) return { value };
  if (typeof value !== 'number') return value === undefined ? undefined : String(value);
  return { value, ...(param ? { units: unitsIn(param) } : {}) };
}

/** The product of some factors and an expression. */
const product = (factors: readonly string[], expression: string): string =>
  [...factors.map(factorText), factors.length ? factorText(expression) : expression].join('*');

/** The transistor at the start of the ties of another one, and the factors on the way there. A factor in
 *  the field of a transistor is its number or `find`. */
function rootOf(file: FileSheet, index: number): { first: number; factors: string[] } {
  const all = transistorsOf(file);
  const factors: string[] = [];
  const seen = new Set<number>();
  let first = index;
  for (let tie = widthTie(file, index); tie && !seen.has(first); tie = widthTie(file, first)) {
    seen.add(first);
    const own = ownFactor(file, first);
    const times = (own === tie.times && paramOf(file, own)?.value) || tie.times;
    if (times !== undefined) factors.push(String(times));
    first = all.findIndex((t) => t.name === tie!.of);
  }
  return { first, factors };
}

/** The name of the factor that has its field at the width of the transistor at `index`. */
function ownFactor(file: FileSheet, index: number): string | undefined {
  const path = ['transistors', index, 'W'];
  const field = fieldAt(file, path);
  return field && ownName(file, path, field);
}

/** The transistor at the start of the lengths that the one at `index` follows. */
function lengthRootOf(file: FileSheet, index: number): AnyTransistor {
  const all = transistorsOf(file);
  const seen = new Set<number>();
  let first = index;
  for (let of = lengthTie(file, index); of !== undefined; of = lengthTie(file, first)) {
    if (seen.has(first)) break;
    seen.add(first);
    first = all.findIndex((t) => t.name === of);
  }
  return all[first];
}

/**
 * The sheet in which each transistor of `indices` states its own sizes, or its own length where it takes
 * only that from another one. They start as those of the transistor that it was tied to, so the design
 * stays near the one before. A quantity that grows with the width gets the factor of the tie.
 */
export function untied(file: FileSheet, indices: readonly number[]): FileSheet {
  let next = file;
  const isTied = (i: number): boolean => !!widthTie(file, i) || lengthTie(file, i) !== undefined;
  for (const i of indices.filter(isTied)) {
    const { placed, ...own } = transistorsOf(file)[i];
    const { first, factors } = rootOf(file, i);
    const from = transistorsOf(file)[first];
    const { device, Wf, region, headroom, simplifications } = from;
    const shared = placed === undefined ? {} : { device, Wf, region, headroom, simplifications };
    const { W, L, ...rest } = own;
    const kept = {
      ...(lengthTie(file, i) === undefined ? { L } : {}),
      ...(widthTie(file, i) ? {} : { W }),
    };
    const sizes: AnyTransistor & Record<string, unknown> = { ...from, L: lengthRootOf(file, i).L };
    const path = ['transistors', i];
    next = withEntry(next, path, stated(Object.entries({ ...rest, ...kept, ...shared })));
    const states = (q: string): boolean => at(next, [...path, q]) !== undefined;
    for (const q of QUANTITIES) {
      const said = saidBy(file, OF_ITS_PLACE.has(q) || states(q) ? undefined : sizes[q]);
      if (said === undefined) continue;
      const by = isOfPoint(q) ? [] : factors;
      const times = by.reduce((x, factor) => x * Number(factor), 1);
      const way = [...path, q];
      const field = quantityField(String(own.name), q);
      const { value, units = undefined } = typeof said === 'string' ? { value: said } : said;
      if (value === FIND || by.includes(FIND)) next = withNamed(next, way, field, { value: FIND });
      else if (typeof value === 'number' && !Number.isNaN(times))
        next = withNamed(next, way, field, { value: rounded(value * times), units });
      else next = withEntry(next, way, product(by, String(value)));
    }
    next = withoutUnread(next, ownFactor(file, i));
  }
  return next;
}
