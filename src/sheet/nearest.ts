// A design that misses a voltage which its sheet requires by less than the error of the tables. It has no operating
// point, so its requirements have no numbers, although one of them can fail clearly. The design is calculated here
// with the nearest voltage that its circuit gives (statedcircuit.ts), and once more from there as far inside as the
// miss is wide. How much a number changes between the two says how much the miss can change it. Pure; zero DOM.

import { asWritten, evaluatePartly, heldFrom, searchedCircuit, type HeldDesign } from './held';
import type { LinedSheet } from './lines';
import { entryOf, isOfCircuit } from './required';
import { mapSheets } from './sized';
import { statedCircuit, type RequiredEntry } from './statedcircuit';
import { hasDesign, heldIn, isToJudgeBeside, type Item } from './states';
import { withDots, type SheetResult } from './types';

/** A design with another value in place of one that its sheet requires, and its result. */
export interface DesignBeside {
  readonly value: number;
  readonly design: HeldDesign;
  readonly res: SheetResult;
}

/** The design with the nearest value that its circuit gives, and with one as far inside. */
export interface NearestDesigns {
  readonly entry: RequiredEntry;
  readonly nearest: DesignBeside;
  readonly further: DesignBeside;
}

/** The two designs beside the required value that a point just misses, or undefined where they are not known. */
export function nearestDesigns(
  held: HeldDesign,
  set: Readonly<Record<string, number>>,
  items: readonly Item[],
): NearestDesigns | undefined {
  const miss = items.find(isToJudgeBeside);
  const [missed, ...more] = miss ? heldIn(miss.cause) : [];
  // Several values that are missed together have no nearest one.
  if (!missed || more.length) return undefined;
  // The run that sizes a design holds nothing yet where it finds no operating point.
  const design = held.complete ? held : asWritten(held);
  const stated = statedCircuit(searchedCircuit(design, set));
  const entries = stated.required.filter(isOfCircuit);
  const entry = entryOf(entries, miss!, missed);
  if (!entry || !stated.isKnown) return undefined;
  const { value = NaN } = entry;
  const others = entries.filter((e) => e !== entry);
  const at = stated.nearest(entry, others);
  if (at === undefined) return undefined;
  const besideAt = (v: number): DesignBeside | undefined => {
    const [sheet, written] = [design.sheet, design.written].map((s) => requiring(s, entry, v));
    const beside = { ...design, sheet, written };
    const res = evaluatePartly(beside, set);
    // At one of several operating points, a requirement can hold that fails at another one.
    if (!hasDesign(res.items ?? []) || res.operatingPoints) return undefined;
    return { value: v, design: held.complete ? beside : heldFrom(beside, res), res };
  };
  // The first value is at the end of what the circuit gives, where a search can end just outside.
  const by = at - value;
  const nearest = besideAt(at) ?? besideAt(at + by / 10);
  const further = nearest && besideAt(nearest.value + by);
  return further && { entry, nearest, further };
}

/** A sheet with another value for one that it requires. */
const requiring = (sheet: LinedSheet, { path, name }: RequiredEntry, value: number): LinedSheet =>
  mapSheets(sheet, (s, at) => {
    if (at !== path) return s;
    const said = Object.entries(s.required ?? {});
    const required = said.map(([of, by]) => [of, withDots(of) === name ? String(value) : by]);
    return { ...s, required: Object.fromEntries(required) };
  });
