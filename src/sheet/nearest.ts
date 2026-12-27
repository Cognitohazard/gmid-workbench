// A design that misses a voltage which its sheet requires by less than the error of the tables. It has no operating
// point, so its requirements have no numbers, although one of them can fail clearly. The design is calculated here
// with the nearest voltage that its circuit gives (statedcircuit.ts). The error of the tables can move that voltage past
// the required one, which then lies inside of it. So the design is calculated there too. How much a number changes on
// the way says how much the error can change it besides. Pure; zero DOM.

import { asWritten, evaluatePartly, searchedCircuit, type HeldDesign } from './held';
import type { LinedSheet } from './lines';
import { entryOf, isOfCircuit } from './required';
import { mapSheets } from './sized';
import { statedCircuit, type RequiredEntry } from './statedcircuit';
import { hasDesign, heldIn, isToJudgeBeside, type InputEnd, type Item } from './states';
import { withDots, type SheetResult } from './types';

/** A design with another value in place of one that its sheet requires, and its result. */
export interface DesignBeside {
  readonly value: number;
  readonly design: HeldDesign;
  readonly res: SheetResult;
}

/** The design with the nearest value that its circuit gives, and with others inside of it. */
export interface NearestDesigns {
  readonly entry: RequiredEntry;
  readonly nearest: DesignBeside;
  /** The design further inside, and half as far: by the miss, or by as much as the required value can lie inside on
   *  tables that are off by their error, whichever is more. */
  readonly further: readonly DesignBeside[];
  /** The inputs that a voltage nearer to the required one would need beyond the sources. */
  readonly inputs: readonly InputEnd[];
}

/** The designs beside the required value that a point just misses, or undefined where they are not known. */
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
  const found = stated.nearest(entry, others);
  if (!found) return undefined;
  const { value: at, inside, inputs } = found;
  const besideAt = (v: number): DesignBeside | undefined => {
    const [sheet, written] = [design.sheet, design.written].map((s) => requiring(s, entry, v));
    const beside = { ...design, sheet, written };
    const res = evaluatePartly(beside, set);
    // At one of several operating points, a requirement can hold that fails at another one.
    if (!hasDesign(res.items ?? []) || res.operatingPoints) return undefined;
    return { value: v, design: beside, res };
  };
  // The first value is at the end of what the circuit gives, where a search can end just outside.
  const by = at - value;
  let nearest: DesignBeside | undefined;
  for (const part of [0, 0.1, 0.3, 1]) nearest ??= besideAt(at + by * part);
  if (!nearest) return undefined;
  // A number can follow from the voltage itself too, which is as far off as the miss. It can turn on the way, so one
  // point between shows it.
  const most = Math.sign(by) * Math.max(inside, Math.abs(by));
  const further = [most / 2, most].flatMap((d) => besideAt(nearest.value + d) ?? []);
  return further.length === 2 ? { entry, nearest, further, inputs } : undefined;
}

/** A sheet with another value for one that it requires. */
const requiring = (sheet: LinedSheet, { path, name }: RequiredEntry, value: number): LinedSheet =>
  mapSheets(sheet, (s, at) => {
    if (at !== path) return s;
    const said = Object.entries(s.required ?? {});
    const required = said.map(([of, by]) => [of, withDots(of) === name ? String(value) : by]);
    return { ...s, required: Object.fromEntries(required) };
  });
