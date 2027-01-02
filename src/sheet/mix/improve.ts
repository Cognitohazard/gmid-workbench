// The way from one real design to a better one in small steps. The slopes of every limit along every value say together
// which move of the chosen voltages and currents helps the target that is missed most. Each step ends at a real design,
// with Kirchhoff's current law at every place, and it counts only where this design is better. Pure; zero DOM.

import { LinearProgram } from '../../linearprogram';
import type { Ranges } from '../divide';
import {
  goalAt,
  lackOf,
  marginsAt,
  missOf,
  STRICT,
  worstBeside,
  type Goal,
  type Margin,
} from './margins';
import type { Places } from './places';
import { RealDesigns, type Chosen } from './real';

/** The most that a step moves a value of the design point: 100 mV for a node voltage. */
const FARTHEST = 0.1;
/** The same after steps that went as the slopes said. */
const FARTHEST_LATER = 0.15;
/** The most that a value at another place moves beside that. */
const ELSEWHERE = 3;
/** A step that is this small changes nothing. */
const NEAREST = 1e-4;

/** A design is near the place where the slopes put it, up to this distance. */
const BESIDE = 0.08;

/** A step counts where the largest miss gets smaller by at least this part of what the slopes promise. */
const KEPT = 0.1;
/** The slopes hold well where a step keeps this part. The next one can then go farther. */
const MOSTLY = 0.5;

/** How many moves bring a design back inside its limits at most, after a step. */
const BACK = 3;

/** How many of the last designs a move takes into account at most, beside the one that it starts from. */
const LAST = 6;
/** They count up to this many times the length of a step from there. */
const AROUND = 3;

/** What a move costs beside the largest miss, so that nothing moves without a reason. */
const MOVING = 1e-3;
/** What the largest miss costs beside the goal of the sheet. */
const MISS_BESIDE = 20;
/** The largest miss that a move can have, where the design itself has none that is as large. */
const MOST_MISSING = 1e3;

/** A step that makes the goal smaller by less than this part is not worth a design. */
const LEAST_GAIN = 1e-3;

/** How much a part that is missing at a limit which comes first counts beside the same part at a target. */
const FIRST = 1e3;
/** Such a limit of the circuit still holds where the targets miss by less than their whole, because a margin of 1 mV
 *  then counts as much as that. */
const PHYSICAL = { whole: 1e-3, enough: 5e-4, weight: FIRST } as const;

/** A limit that keeps its miss can lose this much beside that, as a part of the limit. */
const HELD_TO = 1e-4;

/** How many steps the solver takes at most for one move. */
const STEPS = 20_000;

/** A real design with its margins. */
export interface Design {
  readonly values: Float64Array;
  readonly margins: readonly Margin[];
  /** By how much it misses what it should have at least. Zero where it meets everything. */
  readonly miss: number;
  /** What the goal of the sheet makes small. Undefined where the design gives no number for it. */
  readonly goal?: Goal | undefined;
}

/** A move as the slopes say. */
interface Move {
  readonly to: Float64Array;
  /** By how much the largest miss gets smaller, or the logarithm of the goal. */
  readonly promised: number;
}

/** The limits that keep their miss, by their numbers, each with its margin. */
type Held = ReadonlyMap<number, number>;
/** No limit keeps its miss yet. The limits of the circuit itself already come before the targets. */
export const CLOSEST: Held = new Map();

/** A limit as the closest design counts it. The limits of the circuit itself come first, such as the region of a
 *  transistor, and so do the ranges that the designer accepts. Only the targets share what is missing. */
function asFirst(margin: Margin, { all }: Places): Margin {
  const { of } = margin;
  if ('value' in of) return { ...margin, weight: FIRST };
  return all[of.place].targets.includes(of.aim) ? margin : { ...margin, ...PHYSICAL };
}

/** The small steps between the designs of some places. */
export class SmallSteps {
  readonly real: RealDesigns;
  /** How many designs were calculated. */
  count = 0;

  constructor(
    readonly places: Places,
    /** What the values can be. */
    readonly ranges: Ranges,
  ) {
    this.real = new RealDesigns(places);
  }

  /** A design by its values. With `held`, its miss is the one that the closest design makes small. */
  designAt(values: Float64Array, held?: Held): Design | undefined {
    const margins = marginsAt(this.places, this.ranges, values)?.map((margin, i): Margin => {
      const whole = held?.get(i);
      if (whole !== undefined) return { ...margin, whole, enough: whole - HELD_TO, weight: STRICT };
      return held ? asFirst(margin, this.places) : margin;
    });
    return margins && { values, margins, miss: missOf(margins), goal: goalAt(this.places, values) };
  }

  /** Goes from a design towards one that meets everything, with at most `most` designs. */
  improved(from: Design, most: number): Design {
    return this.#steps(from, most, false);
  }

  /** Goes from a design towards the closest one where none meets everything. Each transistor stays in its region first, as
   *  the circuit needs it, and then the largest miss of the targets gets smaller. The limit that is missed most keeps its
   *  miss, and the largest miss of the others gets smaller, until they are met. So the design misses as few limits as
   *  these steps can reach. What the goal of the sheet makes small comes last. */
  closest(from: Design, most: number): Design {
    const end = this.count + most;
    const held = new Map(CLOSEST);
    let at = this.#steps(this.designAt(from.values, held)!, most, false, held);
    while (this.count < end) {
      const worst = worstBeside(at.margins, held);
      if (worst === undefined) break;
      held.set(worst, at.margins[worst].by);
      at = this.#steps(this.designAt(at.values, held)!, end - this.count, false, held);
    }
    if (at.miss === 0) at = this.#steps(at, end - this.count, true, held);
    return this.designAt(at.values, CLOSEST)!;
  }

  /** Goes from a design that meets everything towards one with less of what the goal of the sheet makes small. Each design
   *  on the way meets everything too. */
  lowered(from: Design, most: number): Design {
    return this.#steps(from, most, true);
  }

  /** The values that are chosen stay the same ones on the whole way. */
  #steps(from: Design, most: number, isLower: boolean, held?: Held): Design {
    /** What gets smaller from step to step. */
    const sizeOf = ({ miss, goal }: Design): number =>
      isLower ? (miss === 0 && goal ? goal.ln : Infinity) : miss;
    const isEnd = ({ miss }: Design): boolean => !isLower && miss === 0;
    let at = from;
    let far = FARTHEST;
    let chosen: Chosen | undefined;
    const last: Design[] = [];
    /** A design after a move. Each one shows its limits to the next moves. */
    const nextTo = (to: Float64Array): Design | undefined => {
      const next = this.#designNear(chosen!, to, held);
      if (next) last.unshift(next);
      last.splice(LAST);
      return next;
    };
    for (let i = 0; i < most && !isEnd(at) && far > NEAREST; i++) {
      chosen ??= this.real.chosenAt(at.values);
      const move = chosen && this.#moveFrom(at, far, isLower, last);
      if (!chosen || !move || !(move.promised > (isLower ? LEAST_GAIN : 0))) break;
      const gainOf = (next: Design): number => sizeOf(at) - sizeOf(next);
      let next = nextTo(move.to);
      // Some limits are sharp, such as an offset of a few millivolts. The values that follow are not quite where the slopes
      // put them, and further moves from there bring the design back inside its limits.
      for (let k = 0; k < BACK && next?.miss && gainOf(next) <= MOSTLY * move.promised; k++) {
        const again = this.#moveFrom(next, far, false, last);
        const back = again && nextTo(again.to);
        if (!back || back.miss >= next.miss) break;
        next = back;
      }
      if (next && (isEnd(next) || gainOf(next) > KEPT * move.promised)) {
        if (gainOf(next) > MOSTLY * move.promised) far = Math.min(1.5 * far, FARTHEST_LATER);
        at = next;
      } else far /= 3;
    }
    return at;
  }

  #designNear(chosen: Chosen, to: Float64Array, held?: Held): Design | undefined {
    this.count++;
    const values = this.real.beside(chosen, to, BESIDE);
    return values && this.designAt(values, held);
  }

  /** The best move where every limit and every equation follows its slopes. It lowers the largest miss. With `isLower`, it
   *  lowers the goal of the sheet too. A limit on the size of an error, such as an offset, has a kink where the error is
   *  zero. The slopes of the last designs show its other side. */
  #moveFrom(
    from: Design,
    far: number,
    isLower: boolean,
    last: readonly Design[],
  ): Move | undefined {
    const { values, margins, miss: missed, goal } = from;
    if (isLower && !goal) return undefined;
    const lines = this.real.linesAt(values);
    if (!lines) return undefined;
    const program = new LinearProgram();
    const [, second = values.length] = this.places.starts;
    // How far each value can rise and fall. What is inside a typed range stays there.
    const most = [...values.keys()].map((i): [up: number, down: number] =>
      i < second ? [far, far] : [ELSEWHERE * far, ELSEWHERE * far],
    );
    const open = margins.filter(({ of, by, whole, slopes }) => {
      if (!('value' in of) || by < whole) return true;
      const side = slopes[of.value] > 0 ? 1 : 0;
      most[of.value][side] = Math.min(most[of.value][side], by - whole);
      return false;
    });
    const costs = isLower ? goal!.slopes : undefined;
    const moves = most.map((sides, i) =>
      sides.map((end, side) =>
        program.addValue(0, end, MOVING + (side ? -1 : 1) * (costs?.[i] ?? 0)),
      ),
    );
    const add = (row: number, slopes: Float64Array, by: number): void =>
      slopes.forEach((x, i) => {
        if (!x) return;
        program.add(row, moves[i][0], x * by);
        program.add(row, moves[i][1], -x * by);
      });
    for (const slopes of lines.slopes) {
      const size = slopes.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
      add(program.addRow(0, true), slopes, 1 / size);
    }
    const miss = program.addValue(0, Math.max(MOST_MISSING, 2 * missed), isLower ? MISS_BESIDE : 1);
    for (const { by, whole, weight, slopes } of open) {
      const row = program.addRow(weight * (by - whole), false);
      add(row, slopes, -weight);
      program.add(row, miss, -1);
    }
    const near = last.filter(
      (one) =>
        one !== from && values.every((x, i) => Math.abs(x - one.values[i]) <= AROUND * most[i][0]),
    );
    const isMissed = margins.map((_, k) =>
      [from, ...near].some((one) => lackOf(one.margins[k]) > 0),
    );
    for (const one of near)
      for (const [k, { of, by, whole, weight, slopes }] of one.margins.entries()) {
        if (!isMissed[k] || 'value' in of) continue;
        const away = slopes.reduce((sum, x, i) => sum + x * (values[i] - one.values[i]), 0);
        const row = program.addRow(weight * (by + away - whole), false);
        add(row, slopes, -weight);
        program.add(row, miss, -1);
      }
    const { ending, values: found } = program.solve(STEPS);
    if (ending !== 'best') return undefined;
    const moved = moves.map(([up, down]) => found[up] - found[down]);
    return {
      to: values.map((x, i) => x + moved[i]),
      promised: costs
        ? -moved.reduce((sum, by, i) => sum + by * costs[i], 0)
        : missed - found[miss],
    };
  }
}
