// Two halves of a circuit that are equal, such as the two sides of a fully differential amplifier. A
// designer calculates one half, because the other one is at the same voltages and carries the same
// currents. Pure; zero DOM.

import { componentId } from './currents';
import { sizedAt, type FlatCircuit } from './flat';
import { add, atomPoly, canon, replaced, scale, type Poly } from './linear';
import type { Stated } from './plan';
import { GROUND, PATH_SEP, type DeviceNodes } from './types';
import { nodeId } from './voltages';

/** A transistor or a component, as an exchange of two halves reads it. */
interface Part {
  /** What a part that takes its place has in common with it. */
  readonly is: string;
  readonly ends: readonly string[];
  /** Whether it is the same part with its two ends exchanged. */
  readonly turns: boolean;
  /** The unknown of its current. */
  readonly id: string;
}

/** An unknown of the other half that is equal to one of the half that is calculated, or to minus it. */
export interface Same {
  readonly id: string;
  readonly sign: 1 | -1;
}

/** The statements that two halves can share. */
interface Circuit extends Pick<Stated, 'voltages' | 'laws' | 'open'> {
  readonly ids: Map<string, string>;
}

/** An exchange of two halves that gives the same circuit again. */
interface Exchange {
  /** The node that takes the place of each node that moves. */
  readonly nodes: ReadonlyMap<string, string>;
  /** What each unknown of the other half is. */
  readonly same: ReadonlyMap<string, Same>;
}

const endsOf = ({ d, g, s, b }: DeviceNodes): string[] => [d, g, s, b];

/** The unknown that `same` gives for `id`. It gives the current of a transistor, and each other quantity
 *  of the transistor belongs with its current. */
function insteadOf(same: ReadonlyMap<string, Same>, id: string): Same | undefined {
  const at = Math.max(id.lastIndexOf(PATH_SEP), id.indexOf(':')) + 1;
  const quantity = id.slice(at);
  const is = same.get(id.startsWith('d:') ? `${id.slice(0, at)}id` : id);
  return is && id.startsWith('d:') ? { ...is, id: is.id.slice(0, -'id'.length) + quantity } : is;
}

/** Where each node goes when `x` takes the place of `y` and the circuit stays the same, or undefined. */
function exchangeOf(parts: readonly Part[], x: Part, y: Part): Map<string, string> | undefined {
  const to = new Map([[GROUND, GROUND]]);
  const fits = (p: Part, ends: readonly string[]): boolean =>
    p.ends.every((v, i) => (to.get(v) ?? ends[i]) === ends[i] && (to.get(ends[i]) ?? v) === v);
  const put = (p: Part, ends: readonly string[]): boolean =>
    p.ends.every((v, i) => {
      if ((to.get(v) ?? ends[i]) !== ends[i] || (to.get(ends[i]) ?? v) !== v) return false;
      to.set(v, ends[i]).set(ends[i], v);
      return true;
    });
  if (!put(x, y.ends)) return undefined;
  for (let known = 0; known !== to.size;) {
    known = to.size;
    for (const p of parts) {
      if (!p.ends.some((v) => (to.get(v) ?? v) !== v)) continue;
      const places = new Map(
        parts
          .filter((q) => q.is === p.is)
          .flatMap((q) => (q.turns ? [q.ends, [...q.ends].reverse()] : [q.ends]))
          .filter((ends) => fits(p, ends))
          .map((ends) => [ends.join(), ends]),
      );
      if (!places.size) return undefined;
      if (places.size === 1 && !put(p, [...places.values()][0])) return undefined;
    }
  }
  return to;
}

/** The exchanges of two halves of a circuit, each found from two placements of one transistor. No two of
 *  them move the same node. */
function exchangesOf({ devices, elements }: FlatCircuit): Exchange[] {
  const placed: Part[] = devices.flatMap(({ at, wires }) =>
    wires.map((on) => ({
      is: `M ${sizedAt(at).path}`,
      ends: endsOf(on),
      turns: false,
      id: `d:${at.path}id`,
    })),
  );
  const parts = [
    ...placed,
    ...elements.map((e): Part => {
      const { kind, value } = e.element;
      const is = `${kind} ${e.sheet.statedAt.path} ${String(value)}`;
      return { is, ends: [e.from, e.to], turns: kind === 'R' || kind === 'C', id: componentId(e) };
    }),
  ];
  const out: Exchange[] = [];
  const isMoved = (p: Part): boolean => p.ends.some((v) => out.some(({ nodes }) => nodes.has(v)));
  placed.forEach((x, i) => {
    for (const y of placed.slice(i + 1)) {
      if (y.is !== x.is || y.ends.join() === x.ends.join() || isMoved(x) || isMoved(y)) continue;
      const to = exchangeOf(parts, x, y);
      const same = to && sameOf(parts, to);
      if (same) out.push({ nodes: new Map([...to].filter(([v, w]) => v !== w)), same });
    }
  });
  return out;
}

/** What each unknown of one half is, where the exchange `to` puts each part in the place of an equal one.
 *  The half that is calculated is the one that the circuit names first. */
function sameOf(
  parts: readonly Part[],
  to: ReadonlyMap<string, string>,
): Map<string, Same> | undefined {
  const same = new Map<string, Same>();
  const names = [...new Set(parts.flatMap((p) => p.ends))];
  for (const v of names) {
    const w = to.get(v) ?? v;
    if (names.indexOf(w) < names.indexOf(v)) same.set(nodeId(v), { id: nodeId(w), sign: 1 });
  }
  const left = [...parts];
  for (const [i, p] of parts.entries()) {
    const ends = p.ends.map((v) => to.get(v) ?? v).join();
    const isIn = (q: Part, turned: boolean): boolean =>
      q.is === p.is && (turned ? q.turns && [...q.ends].reverse().join() : q.ends.join()) === ends;
    const at = left.findIndex((q) => isIn(q, false) || isIn(q, true));
    if (at < 0) return undefined;
    const [q] = left.splice(at, 1);
    if (parts.indexOf(q) < i && q.id !== p.id)
      same.set(p.id, { id: q.id, sign: isIn(q, false) ? 1 : -1 });
  }
  return same;
}

/** The node that takes the place of each node when two equal halves of a circuit are exchanged. A node
 *  that both halves share isn't in it. */
export const equalNodes = (flat: FlatCircuit): ReadonlyMap<string, string> =>
  new Map(exchangesOf(flat).flatMap(({ nodes }) => [...nodes]));

/**
 * The statements of a circuit with each two equal halves as one, and what each unknown of the other half
 * is. Two halves are equal where exchanging them gives the same circuit again, and where what the sheet
 * states of its voltages stays the same too.
 */
export function withOneHalf<T extends Circuit>(
  stated: T,
  flat: FlatCircuit,
): T & { readonly same: ReadonlyMap<string, Same> } {
  const { ids } = stated;
  const terms = new Map([...ids].map(([term, id]) => [id, term]));
  const termOf = (id: string): string => {
    if (!terms.has(id)) {
      terms.set(id, id);
      ids.set(id, id);
    }
    return terms.get(id)!;
  };
  /** A form with each voltage and each current replaced by the one that takes its place. */
  const put = (form: Poly, by: (id: string) => Same | undefined): Poly =>
    replaced(form, (f) => {
      const is = by(ids.get(f) ?? '');
      return is && scale(atomPoly(termOf(is.id)), is.sign);
    });
  const { voltages, open } = stated;
  const same = new Map<string, Same>();
  for (const { nodes, same: own } of exchangesOf(flat)) {
    const both = new Map(own);
    for (const [id, is] of own) both.set(is.id, { ...is, id });
    const to = (id: string): Same | undefined => {
      const w = nodes.get(id.slice('n:'.length));
      if (id.startsWith('d:')) return insteadOf(both, id);
      return id.startsWith('n:') && w !== undefined ? { id: nodeId(w), sign: 1 } : undefined;
    };
    const at = (w: string): string => nodes.get(w) ?? w;
    const said = (a: string, b: string, form: Poly): string => [a, b, canon(form)].join();
    const all = new Set([
      ...voltages.map((s) => said(s.a, s.b, s.form)),
      ...(open?.equal ?? []).map((s) => canon(s.form)),
    ]);
    const isSame =
      voltages.every(
        (s) => s.through !== undefined || all.has(said(at(s.a), at(s.b), put(s.form, to))),
      ) && (open?.equal ?? []).every((s) => all.has(canon(put(s.form, to))));
    if (isSame) for (const [id, is] of own) same.set(id, is);
  }
  if (!same.size) return { ...stated, same };
  const by = (id: string): Same | undefined => insteadOf(same, id);
  const on = (w: string): string => (same.get(nodeId(w))?.id ?? nodeId(w)).slice('n:'.length);
  const once = new Set<string>();
  return {
    ...stated,
    same,
    voltages: voltages.flatMap((s) => {
      if (s.through !== undefined && same.has(s.through)) return [];
      const own = { ...s, a: on(s.a), b: on(s.b), form: put(s.form, by) };
      const key = [own.a, own.b, s.through, canon(own.form)].join();
      if (once.has(key)) return [];
      once.add(key);
      return [own];
    }),
    laws: stated.laws.map((row) =>
      [...row].reduce<Poly>((sum, [id, c]) => {
        const is = by(id);
        return add(sum, new Map([[is?.id ?? id, c * (is?.sign ?? 1)]]));
      }, new Map()),
    ),
    ...(open && {
      open: {
        ...open,
        equal: open.equal.map((s) => ({ ...s, form: put(s.form, by) })),
        nodes: open.nodes.filter((w) => !same.has(nodeId(w))),
      },
    }),
  };
}
