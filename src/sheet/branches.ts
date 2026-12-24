// The branches of a circuit: the parts that direct current passes one after another, from the node
// where a branch starts to the node where it ends. Kirchhoff's current law gives the parts of one branch
// the same current. It reads the flat circuit and no value. Pure; zero DOM.

import { currentsAt } from './balances';
import type { FlatCircuit, FlatDevice, FlatElement } from './flat';
import type { DeviceNodes } from './types';

/** A part between two nodes. Current passes it from `upper` to `lower`. */
export interface SeriesPart {
  /** What a message names it by: `in`, `pair[1]`, `bias.iref`. */
  readonly name: string;
  readonly upper: string;
  readonly lower: string;
  /** Whether current can pass it either way, as in a resistor. Its two nodes then have no order of
   *  their own. */
  readonly either: boolean;
}

/** Parts in series, in the order from the first node down to the last one. */
export interface Branch<P extends SeriesPart = SeriesPart> {
  readonly parts: readonly P[];
  /** Whether a part of it states the direction. Without one, the branch may as well be read the other
   *  way round. */
  readonly directed: boolean;
}

/** A part of a branch that carries direct current: one placement of a transistor, or a component. */
export type CurrentPart = SeriesPart &
  ({ readonly device: FlatDevice; readonly on: DeviceNodes } | { readonly element: FlatElement });

/** Every part of a flat circuit that carries direct current. A transistor that is a capacitor is among
 *  them, with both its ends on one node. */
export function currentParts(flat: FlatCircuit): CurrentPart[] {
  const ends = new Map<DeviceNodes | FlatElement, { upper?: string; lower?: string }>();
  const out: CurrentPart[] = [];
  for (const [node, currents] of currentsAt(flat, () => true))
    for (const c of currents) {
      const own = 'device' in c ? c.on : c.element;
      const at = ends.get(own) ?? {};
      ends.set(own, at);
      // A current that leaves the node enters the part there.
      if (c.into === -1) at.upper = node;
      else at.lower = node;
      if (at.upper === undefined || at.lower === undefined) continue;
      const { upper, lower } = at;
      if ('device' in c)
        out.push({ name: c.placed, upper, lower, either: false, device: c.device, on: c.on });
      else {
        const either = c.element.element.kind === 'R' || c.element.element.kind === 'V';
        out.push({ name: c.terminal, upper, lower, either, element: c.element });
      }
    }
  return out;
}

/**
 * The parts in series, as branches. A branch passes a node where exactly two parts meet and current
 * can go from one into the other. It ends at every other node, and at each node of `ends`.
 */
export function branchesOf<P extends SeriesPart>(
  parts: readonly P[],
  ends: ReadonlySet<string>,
): Branch<P>[] {
  const at = new Map<string, P[]>();
  for (const p of parts)
    for (const w of new Set([p.upper, p.lower])) at.set(w, [...(at.get(w) ?? []), p]);
  const free = new Set(parts);
  const turned = (p: P): P => ({ ...p, upper: p.lower, lower: p.upper });
  /** The part that follows at `node`, where the branch goes on, turned so that it starts there. */
  const next = (node: string, start: 'upper' | 'lower'): P | undefined => {
    const met = at.get(node) as P[];
    const p = met.find((x) => free.has(x));
    if (!p || met.length !== 2 || ends.has(node) || p.upper === p.lower) return undefined;
    const fits = p[start] === node;
    if (!fits && !p.either) return undefined;
    free.delete(p);
    return fits ? p : turned(p);
  };
  // A part that states the direction starts a branch before one that doesn't.
  const starts = [...parts.filter((p) => !p.either), ...parts.filter((p) => p.either)];
  return starts.flatMap((first) => {
    if (!free.delete(first)) return [];
    const run = [first];
    for (let p = next(first.lower, 'upper'); p; p = next(p.lower, 'upper')) run.push(p);
    for (let p = next(first.upper, 'lower'); p; p = next(p.upper, 'lower')) run.unshift(p);
    return [{ parts: run, directed: !first.either }];
  });
}
