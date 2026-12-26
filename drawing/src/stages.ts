// The stages of a circuit with two halves: the parts that share a direct current, also through a mirror. No
// direct current passes a gate, a capacitor or a switch in the signal path, so another stage starts there.
// Pure; zero DOM.

import type { DrawnPart } from './circuit';
import { grouped } from './grouped';
import type { Halves } from './halves';

/**
 * The stage of each part of a circuit in balance. Two opposite nodes are then at one voltage and count as one
 * node. A node that leads to one other node alone takes no current. The mirrors that a signal passes are in the
 * stage of the current that they copy. A part without a current is in the stage that it is on, and in none
 * where it leads from one stage to another. `isRail` tells whether a node is a
 * supply or ground, and `isPort` whether something outside connects to it, so that it can take a current.
 */
export function stagesIn(
  parts: readonly DrawnPart[],
  { opposite }: Halves,
  isRail: (node: string) => boolean,
  isPort: (node: string) => boolean,
): Map<DrawnPart, number> {
  const nodeOf = (w: string): string => {
    const other = opposite.get(w);
    return other !== undefined && other < w ? other : w;
  };
  const endsOf = (p: DrawnPart): [string, string] => [nodeOf(p.upper), nodeOf(p.lower)];
  const flowing = new Set(
    parts.filter((p) => p.kind !== 'C' && nodeOf(p.upper) !== nodeOf(p.lower)),
  );
  for (let count = -1; count !== flowing.size;) {
    count = flowing.size;
    const leadsTo = new Map<string, Set<string>>();
    for (const p of flowing) {
      const [x, y] = endsOf(p);
      leadsTo.set(x, (leadsTo.get(x) ?? new Set()).add(y));
      leadsTo.set(y, (leadsTo.get(y) ?? new Set()).add(x));
    }
    const isEnd = (w: string): boolean => !isRail(w) && !isPort(w) && leadsTo.get(w)!.size < 2;
    for (const p of flowing) if (endsOf(p).some(isEnd)) flowing.delete(p);
  }

  /** The gate and the source of a transistor whose gate swaps, which tell with which others it is a mirror. A
   *  bias voltage does not swap, and a mirror of it says nothing of the stages. */
  const mirrorOf = ({ kind, gate, upper, lower }: DrawnPart): string | undefined =>
    gate !== undefined && opposite.has(gate)
      ? [kind, nodeOf(gate), nodeOf(/^p/.test(kind) ? upper : lower)].join(' ')
      : undefined;
  const mirrors = grouped(flowing, (p) => mirrorOf(p) ?? '');
  mirrors.delete('');

  const stages = new Map<DrawnPart, number>();
  const stageAt = new Map<string, number>();
  let count = 0;
  for (const first of flowing) {
    if (stages.has(first)) continue;
    const stage = new Set([first]);
    for (const p of stage) {
      for (const q of mirrors.get(mirrorOf(p) ?? '') ?? []) stage.add(q);
      for (const w of endsOf(p)) {
        if (isRail(w) || stageAt.has(w)) continue;
        stageAt.set(w, count);
        for (const q of flowing) if (endsOf(q).includes(w)) stage.add(q);
      }
    }
    for (const p of stage) stages.set(p, count);
    count++;
  }
  for (const p of parts) {
    if (flowing.has(p)) continue;
    const [stage, ...more] = new Set(endsOf(p).flatMap((w) => stageAt.get(w) ?? []));
    if (stage !== undefined && !more.length) stages.set(p, stage);
  }
  return stages;
}
