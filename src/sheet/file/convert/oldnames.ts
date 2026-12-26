// The names of an old sheet that the new file can't have. The old form takes any text as the name of a
// node or a component, such as `net-1`, and calculates with it. In the new file an expression can read
// each of these, so the converter first gives the old sheet names that work. Pure; zero DOM.

import {
  DEVICE_NAMES,
  GROUND,
  joinProvide,
  splitProvide,
  type SheetSimplification,
} from '../../types';
import { FIND, unreadableName } from '../form';
import { legalName, withReads, type NameKind } from '../names';
import { freeName } from '../typed';
import type { OldBlock, OldSheet, OldValue } from './oldsheet';

/** Something that has another name in the new file. */
export interface Renamed {
  readonly kind: NameKind;
  readonly from: string;
  readonly to: string;
}

export interface OldNames {
  /** The old sheet with names that the new file can have. The sheets of its blocks stay as they are. */
  readonly doc: OldSheet;
  readonly renamed: readonly Renamed[];
  /** The new name of what an expression reads, such as a value or `block__name`. */
  readonly read: (name: string) => string;
  readonly node: (name: string) => string;
}

/** The new name for each name that `isRight` refuses. No two things of the sheet get one name. */
function newNames(
  names: readonly string[],
  lead: string,
  reserved: Iterable<string>,
  isRight = (name: string): boolean => unreadableName(name) === undefined,
): Map<string, string> {
  const taken = new Set([...reserved, ...names.filter(isRight)]);
  const out = new Map<string, string>();
  for (const name of new Set(names)) {
    if (isRight(name)) continue;
    const to = freeName(legalName(name, lead), taken);
    taken.add(to);
    out.set(name, to);
  }
  return out;
}

/** Every text in a value, such as the nodes of a transistor or a list of ports. */
const textsIn = (x: unknown): string[] =>
  typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(textsIn) : [];

/** The value with `to` for each text in it. */
const eachText = <T>(x: T, to: (text: string) => string): T => {
  if (typeof x === 'string') return to(x) as T & string;
  if (Array.isArray(x)) return x.map((item: unknown) => eachText(item, to)) as T & unknown[];
  return x && typeof x === 'object' ? withKeys(x, (key) => key, to) : x;
};

/** An object with the keys that `key` gives, and with `to` for each text in its values. */
const withKeys = <T extends object>(
  held: T,
  key: (name: string) => string,
  to: (text: string) => string,
): T => Object.fromEntries(Object.entries(held).map(([k, v]) => [key(k), eachText(v, to)])) as T;

/** Every node that an old sheet names. */
const nodesOfDoc = ({ nodes, levels, ports, elements, feedback, blocks }: OldSheet): string[] => [
  ...textsIn(nodes === 'none' ? undefined : nodes),
  ...Object.keys(levels ?? {}),
  ...textsIn(ports),
  ...textsIn(elements?.map((e) => e.between)),
  ...Object.entries(feedback ?? {}).flat(),
  ...textsIn(blocks?.map((b) => [b.nodes, b.ports])),
];

/** `entry` with each key that it has changed by the function of that name. */
function changed<T extends object>(
  entry: T,
  by: { readonly [K in keyof T]?: (value: NonNullable<T[K]>) => T[K] },
): T {
  const out = { ...entry };
  for (const key of Object.keys(by) as (keyof T)[]) {
    const value = entry[key];
    if (value !== undefined && value !== null) out[key] = by[key]!(value);
  }
  return out;
}

/** The old sheet with a name that works in place of each one that the new file can't have, everywhere that
 *  the sheet uses it. A sheet without such a name comes back as it is. */
export function withNewNames(doc: OldSheet): OldNames {
  const { params, equations, blocks = [], elements = [], givens } = doc;
  const values = newNames(
    [...params, ...equations].map((x) => x.name),
    'x',
    [FIND, ...(givens ? DEVICE_NAMES : [])],
    (name) => name !== FIND && unreadableName(name) === undefined,
  );
  const nodes = newNames(nodesOfDoc(doc), 'n', [GROUND]);
  const blockNames = newNames(
    blocks.map((b) => b.name),
    'x',
    elements.map((e) => e.name),
  );

  // Two components can have one name, and a component can have that of a block. A block keeps its name,
  // because an expression reads it.
  const taken = new Set(blocks.map((b) => blockNames.get(b.name) ?? b.name));
  const right = elements.map(({ name }, i) => {
    // A component of a damaged sheet can lack its name, and the reader says so.
    if (typeof name !== 'string') return true;
    const isFirst = elements.findIndex((e) => e.name === name) === i;
    return isFirst && !taken.has(name) && unreadableName(name) === undefined;
  });
  elements.forEach((e, i) => right[i] && taken.add(e.name));
  const parts = elements.map((e, i) => {
    if (right[i]) return e.name;
    const to = freeName(legalName(e.name, e.kind), taken);
    taken.add(to);
    return to;
  });

  const listed = (kind: NameKind, names: ReadonlyMap<string, string>): Renamed[] =>
    [...names].map(([from, to]) => ({ kind, from, to }));
  const renamed = [
    ...listed('value', values),
    ...listed('node', nodes),
    ...listed('part', blockNames),
    ...elements.flatMap(({ name }, i): Renamed[] =>
      right[i] ? [] : [{ kind: 'part', from: name, to: parts[i] }],
    ),
  ];
  const node = (name: string): string => nodes.get(name) ?? name;
  const read = (name: string): string => {
    const [block, inside] = splitProvide(name) ?? [];
    const as = block === undefined ? undefined : blockNames.get(block);
    return values.get(name) ?? (as === undefined ? name : joinProvide(as, inside!));
  };
  if (!renamed.length) return { doc, renamed, read, node };

  const same = (name: string): string => name;
  const said = (expr: string): string => withReads(expr, read);
  const isIn = <T extends object>(held: T, key = same): T => withKeys(held, key, said);
  const on = <T>(nodes: T): T => eachText(nodes, node);
  const simplified = (list: SheetSimplification[]): SheetSimplification[] =>
    list.map((s) => (typeof s === 'string' ? s : { ...s, vds: said(s.vds) }));
  return {
    renamed,
    read,
    node,
    doc: changed(doc, {
      params: (list) =>
        list.map((p) =>
          changed<OldValue>(p, {
            name: read,
            solveFor: said,
            hold: said,
            designConstraint: (c) => isIn(c),
          }),
        ),
      givens: (g) => isIn(g),
      equations: (list) => list.map((e) => ({ ...e, name: read(e.name), expr: said(e.expr) })),
      checks: (list) => list.map((c) => ({ ...c, lhs: said(c.lhs), rhs: said(c.rhs) })),
      blocks: (list) =>
        list.map((b) =>
          changed<OldBlock>(b, {
            name: (name) => blockNames.get(name) ?? name,
            params: (held) => isIn(held),
            nodes: on,
            ports: on,
            simplifications: simplified,
          }),
        ),
      provides: (names) => names.map(read),
      operatingRange: (ends) => ends.map((end) => ({ ...end, set: isIn(end.set, read) })),
      operatingAxes: (axes) =>
        axes.map((a) => ({ ...a, param: read(a.param), lo: said(a.lo), hi: said(a.hi) })),
      nodes: on,
      levels: (held) => isIn(held, node),
      elements: (list) =>
        list.map((e, i) => ({
          ...e,
          name: parts[i],
          between: on(e.between),
          value: eachText(e.value, said),
        })),
      ports: on,
      feedback: (held) => withKeys(held, node, node),
      simplifications: simplified,
      findOrder: (names) => names.map(read),
    }),
  };
}
