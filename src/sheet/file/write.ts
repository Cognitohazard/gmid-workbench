// The sheet file as text. The keys of each entry stand in the order of the tables in form.ts. The
// entries of a list stay in the order that the designer gave them, and the copies of other sheets
// stand in the order of their names. An entry that fits on one line is written on one, so a
// transistor reads as one line of a netlist.
//
// Nothing is left out: a key that the tables don't know follows those that they know. So a file with
// a mistake in it can be saved and repaired.
//
// Pure; zero DOM.

import { isObject } from '../types';
import { SHEET, type FileSheet, type Shape } from './form';

/** The longest line. A transistor with its nodes and two statements fits on it. */
const WIDTH = 140;
const INDENT = '  ';

/** Entries in the order of their names, or as they are where one of them has no name. */
function byName(items: unknown[]): unknown[] {
  const names = items.map((item) => (isObject(item) ? item.name : undefined));
  if (!names.every((name) => typeof name === 'string')) return items;
  return items
    .map((item, i) => ({ item, name: names[i] as string }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ item }) => item);
}

/** `value` with the keys of each entry in the order of its table. */
function inOrder(value: unknown, shape: Shape | undefined): unknown {
  if (!shape || 'is' in shape) return value;
  if ('single' in shape) return isObject(value) ? inOrder(value, shape.or) : value;
  if ('list' in shape) {
    if (!Array.isArray(value)) return value;
    const items = value.map((item) => inOrder(item, shape.list));
    return shape.sorted ? byName(items) : items;
  }
  if (!isObject(value)) return value;
  const shapeOf =
    'names' in shape
      ? Object.fromEntries(Object.keys(value).map((k) => [k, shape.names]))
      : shape.entry(value).keys;
  const known = Object.keys(shapeOf).filter((k) => Object.hasOwn(value, k));
  const others = Object.keys(value).filter((k) => !Object.hasOwn(shapeOf, k));
  return Object.fromEntries([
    ...known.map((k) => [k, inOrder(value[k], shapeOf[k])]),
    ...others.map((k) => [k, value[k]]),
  ]);
}

/** A number as a designer writes it: `2e-5` and not `0.00002`, but 1000 and not `1e3`. */
function numberText(x: number): string {
  const plain = JSON.stringify(x);
  const power = x.toExponential().replace('e+', 'e');
  return Number.isFinite(x) && power.length < plain.length - 1 ? power : plain;
}

const itemsOf = (value: object): [string, unknown][] =>
  Array.isArray(value)
    ? value.map((item: unknown) => ['', item])
    : Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([k, item]) => [`${JSON.stringify(k)}: `, item]);

/** A value on one line, or undefined where it holds a list of entries, which take a line each. */
function onOneLine(value: unknown): string | undefined {
  if (typeof value === 'number') return numberText(value);
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const items = itemsOf(value).map(([key, item]) => [key, onOneLine(item)]);
  if (items.some(([, item]) => item === undefined)) return undefined;
  const list = Array.isArray(value);
  if (list && value.length > 1 && value.every((x) => isObject(x) && Object.keys(x).length > 1))
    return undefined;
  const inside = items.map(([key, item]) => `${key}${item}`).join(', ');
  return list ? `[${inside}]` : inside ? `{ ${inside} }` : '{}';
}

function print(value: unknown, indent: string, room: number): string {
  const line = onOneLine(value);
  if (line !== undefined && line.length <= room) return line;
  if (typeof value !== 'object' || value === null) return line ?? 'null';
  const inner = indent + INDENT;
  const items = itemsOf(value);
  const lines = items.map(([key, item], i) => {
    const comma = i < items.length - 1 ? ',' : '';
    return `${inner}${key}${print(item, inner, WIDTH - inner.length - key.length - comma.length)}${comma}`;
  });
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  return `${open}\n${lines.join('\n')}\n${indent}${close}`;
}

/** The text of a sheet file. Reading it gives the same file. */
export const writeSheet = (file: FileSheet): string =>
  `${print(inOrder(file, { entry: () => SHEET }), '', 0)}\n`;
