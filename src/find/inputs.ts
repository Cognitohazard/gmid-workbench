// The length that a sheet leaves open to the search: how a sheet holds what was found, and the inputs that
// a found length depends on. Pure; zero DOM.

import { withFound, PATH_SEP } from '../sheet/types';
import type { AnyTable, ConditionKey } from '../types';
import { conditionKeyId } from '../condition';
import { contentText, tableContentHash, withoutWords } from '../content';
import { ContentHash } from '../hash';
import {
  pointProbe,
  type CharacterizedDevice,
  type DeviceLookup,
  type PointProbe,
} from '../corners';
import {
  choiceKnobs,
  finds,
  settingsFrom,
  DEFAULT_SETTINGS,
  type RunOptions,
  type SheetVar,
} from '../sheet';
import { belowOf, placeOf, type LinedSheet, type TransistorLine } from '../sheet/lines';
import { setBy } from '../sheet/setters';
import type { FindResult } from './lengths';

/** How the search and the engine work, as a number in the fingerprint of what it found (foundFor). A
 *  change to either that can move a found length raises it, so that every stored length is found
 *  again. A change that rewrites the pinned library numbers (library.pin.test.ts) is such a change. */
const METHOD = 49;

/** What a sheet, a document or its lines, says of its choices. */
type Choices = Pick<LinedSheet, 'params'>;

/** The one length that a sheet leaves open to the search. A sheet that leaves more of them open is not
 *  calculated, and none of them is searched (countOf). */
export const openLength = (doc: Choices): (SheetVar & { prefer: 'min' | 'max' }) | undefined =>
  doc.params.find(finds);

/** `doc` with what a search found written on it: the length, or none where none was found. */
export function withFindResult<D extends Choices>(doc: D, { length, for: inputs }: FindResult): D {
  return {
    ...doc,
    params: doc.params.map((p) => {
      if (p.name !== length?.name) return p;
      const { found: _found, ...rest } = p;
      const { value } = length;
      return value === undefined ? rest : { ...rest, found: { value, for: inputs } };
    }),
  };
}

/** The params of a sheet that can be given to the search, each with the devices whose length it is:
 *  each choice that is a device's length and that the engine does not set. A device is named by its
 *  path of blocks, and the sheet's own device by no name. `doc` has its blocks resolved. */
export function findableLengths(doc: LinedSheet): Map<string, readonly string[]> {
  const names = choiceKnobs(doc).map((p) => p.name);
  return new Map(
    [...setBy(doc, 'L')]
      .filter(([name]) => names.includes(name))
      .map(([name, devices]) => [name, devices.map((lv) => lv.path.slice(0, -PATH_SEP.length))]),
  );
}

// --- what a found length was found for -----------------------------------------------------------

/** What an answer about a sheet was asked with. */
export interface AskedWith extends Pick<RunOptions, 'settings'> {
  /** The choices of the sheet that the answer has numbers of its own for, by their names. Without them, the
   *  answer is a found length, which stands for the length that the sheet leaves to the search. */
  readonly hasOwn?: ReadonlySet<string>;
}

/**
 * The inputs that an answer about a sheet depends on, as one string: the sheet with its blocks, the content of
 * every table it reads at each checked condition, and the settings. A choice that the answer has its own number for
 * is left out, with its range. What was found is left out too, and so is what moves no number: a label, a note, and
 * the range of a number that stays. An answer with another string was given for other inputs, for example a found
 * length (foundIsCurrent).
 */
export function foundFor(
  doc: LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base?: ConditionKey,
  { settings, hasOwn }: AskedWith = {},
): string {
  const whole = withFound(doc);
  const inputs = (d: LinedSheet, top: boolean): unknown => ({
    ...withoutWords(d),
    params: d.params.map((p) => {
      const { min, max, found: _found, prefer, range, value, open, ...rest } = p;
      // On a value nobody searches in the engine, `min` and `max` are the ends of a slider.
      const searched = p.relation !== undefined;
      return {
        ...withoutWords(rest),
        ...(searched ? { min, max } : {}),
        ...(top && hasOwn?.has(p.name)
          ? {}
          : { open, ...(top && !hasOwn && finds(p) ? { prefer, range } : { value }) }),
      };
    }),
    equations: d.equations?.map(withoutWords),
    checks: d.checks?.map(withoutWords),
    operatingAxes: d.operatingAxes?.map(withoutWords),
    blocks: d.blocks.map((b) => ({
      ...withoutWords(b),
      ...(b.doc ? { doc: inputs(b.doc, false) } : {}),
    })),
  });
  const at = base ?? keys[0];
  const probe = pointProbe(doc, primaryDevice, keys, deviceOf, base, { settings });
  const tables = new Set<AnyTable>();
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
    .text(contentText(settingsFrom(settings ?? DEFAULT_SETTINGS)));
  return `${METHOD}-${hash.toString()}`;
}

/** Whether the open length of `doc` has a value that was found for `inputs` (foundFor). A sheet that
 *  leaves none open has nothing out of date. */
export function foundIsCurrent(doc: Choices, inputs: string): boolean {
  const p = openLength(doc);
  return !p || p.found?.for === inputs;
}
