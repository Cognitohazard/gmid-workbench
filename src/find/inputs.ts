// The lengths that a sheet gives to the search: the edits that give one, take it back or write what was
// found, and the inputs that a found length depends on. Pure; zero DOM.

import { DESCRIPTIVE_KEYS, PATH_SEP } from '../sheet/types';
import type { ConditionKey, DeviceTable } from '../types';
import { conditionKeyId } from '../condition';
import { ContentHash, tableContentHash } from '../content';
import {
  pointProbe,
  type CharacterizedDevice,
  type DeviceLookup,
  type PointProbe,
} from '../corners';
import {
  choiceKnobs,
  finds,
  holds,
  isObject,
  settingsFrom,
  DEFAULT_SETTINGS,
  type RunOptions,
  type SheetDoc,
  type SheetRefIndex,
  type SheetVar,
} from '../sheet';
import { asLines, belowOf, placeOf, type LinedSheet, type TransistorLine } from '../sheet/lines';
import { setBy } from '../sheet/depends';
import { openedSheet } from '../sheet/resolve';
import type { FindResult } from './lengths';

/** How the search and the engine work, as a number in the fingerprint of what it found (foundFor). A
 *  change to either that can move a found length raises it, so that every stored length is found
 *  again. A change that rewrites the pinned library numbers (library.pin.test.ts) is such a change. */
const METHOD = 11;

/** What a sheet, a document or its lines, says of its choices. */
type Choices = Pick<SheetDoc, 'params' | 'findOrder'>;

/** The lengths a sheet gives to the search, in the order they are found. */
export function findOrderOf(doc: Choices): string[] {
  const names = doc.params.filter(finds).map((p) => p.name);
  const order = Array.isArray(doc.findOrder) ? doc.findOrder.filter((n) => names.includes(n)) : [];
  return [...new Set([...order, ...names])];
}

/** `doc` with what a search found written on it: each length, or none where none was found. */
export function withFindResult<D extends Choices>(doc: D, result: FindResult): D {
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
export function findableLengths(doc: SheetDoc | LinedSheet): Map<string, readonly string[]> {
  const names = choiceKnobs(doc).flatMap((p) => (holds(p) ? [] : p.name));
  return new Map(
    [...setBy(asLines(doc), 'L')]
      .filter(([name]) => names.includes(name))
      .map(([name, devices]) => [name, devices.map((lv) => lv.path.slice(0, -PATH_SEP.length))]),
  );
}

/** `doc` with its order of searches as `order`, which it states only where there are two or more. */
function inOrder<D extends Choices>(doc: D, order: string[]): D {
  const { findOrder: _order, ...rest } = doc;
  return { ...rest, ...(order.length > 1 ? { findOrder: order } : {}) } as D;
}

/**
 * `doc` with the length `name` given to the search from the end `prefer`, or typed again. One newly
 * given is found last. One typed again keeps the length that was found for it, so the number does not
 * jump, and what the sheet accepts for it.
 */
export function withPreferred<D extends Choices>(doc: D, name: string, prefer?: 'min' | 'max'): D {
  const out: D = {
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
export function withFindPlace<D extends Choices>(doc: D, name: string, at: number): D {
  const order = findOrderOf(doc).filter((n) => n !== name);
  return inOrder(doc, [...order.slice(0, at), name, ...order.slice(at)]);
}

// --- what a found length was found for -----------------------------------------------------------

/** `o` without its words, which move no number. A block's parameter or a node can have the name of
 *  such a key, so only the objects that hold words are read this way. */
const withoutWords = (o: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !DESCRIPTIVE_KEYS.has(k)));

/** What a transistor line says of its transistor. Its small sheet says the same in other words, and a
 *  file without small sheets has none. */
function statedBy({ entries: _e, block: _b, params: _p, states, ...rest }: TransistorLine): object {
  const said = Object.entries(states).map(([k, s]) => [k, s && { ...s, written: undefined }]);
  return { ...rest, states: Object.fromEntries(said) };
}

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
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  refs?: SheetRefIndex,
  base?: ConditionKey,
  opts: Pick<RunOptions, 'settings'> = {},
): string {
  const whole = openedSheet(doc, refs).doc;
  const [first] = findOrderOf(whole);
  const inputs = (d: LinedSheet, top: boolean): unknown => ({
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
    transistors: d.transistors.map(statedBy),
    blocks: d.blocks.map((b) => ({
      ...withoutWords(b),
      ...(b.doc ? { doc: inputs(b.doc, false) } : {}),
    })),
  });
  const at = base ?? keys[0];
  const probe = pointProbe(doc, primaryDevice, keys, deviceOf, refs, base, opts);
  const tables = new Set<DeviceTable>();
  const walk = (
    d: LinedSheet | TransistorLine,
    chain: Parameters<PointProbe['tables']>[0],
  ): void => {
    for (const t of probe.tables(chain)) tables.add(t);
    for (const m of placeOf(d).members) {
      const below = belowOf(m);
      if (below) walk(below, [...chain, m]);
    }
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
const typedValueIn = (doc: Choices, p: SheetVar): number | undefined =>
  doc.params.find((q) => q.name === p.name)?.value;

/** Whether every length `doc` gives to the search has a value that was found for `inputs`
 *  (foundFor). A sheet that gives none has nothing out of date. */
export const foundIsCurrent = (doc: Choices, inputs: string): boolean =>
  doc.params.filter(finds).every((p) => p.found?.for === inputs);
