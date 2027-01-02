// The real designs beside a mix. A design has a few values that can be chosen, and everything else follows from them by
// the equations of the sheet. The chosen ones are node voltages and currents, because gm/ID, the widths and the sizes of
// other parts follow from these. The common search (cut.ts) finds what follows, so Kirchhoff's current law holds at every
// design and at every place where it is checked. Pure; zero DOM.

import { CUT, type Conditions } from '../conditions';
import {
  linesOf,
  solutionBeside,
  solutionsOf,
  type LinesAt,
  type Problem,
  type Term,
} from '../cut';
import { VOLTAGES } from '../devicespan';
import type { Ranges } from '../divide';
import { decomposeGraph } from '../graph';
import type { LinedSheet } from '../lines';
import { partsOf } from '../meaning';
import type { Places } from './places';

/** A value is told from the others where its own part of the equations is at least this much of it. Two node voltages that
 *  are nearly equal are not both chosen in this way. */
const TOLD = 0.02;
/** The same where no value is left that is told so clearly. */
const HARDLY = 1e-6;

/** Two values whose parts differ by less than this are equally good. */
const SAME = 1e-6;

/** The values of a design that are chosen, by their places in the problem. */
export type Chosen = readonly number[];

/** In what order the values of a design follow from others. The last ones are chosen where the equations allow it. */
function orderOf({ names, written }: Conditions): readonly number[] {
  const { params, toFind = [] } = written.unknowns.circuit.top.at as LinedSheet;
  return names.map((id) => {
    const { kind, name } = partsOf(id);
    if (kind === 'param') return params.some((p) => p.name === name && p.unit === 'A') ? 3 : 0;
    if (kind === 'device' && !VOLTAGES.has(name)) return name === 'W' ? 1 : 2;
    return toFind.includes(name) ? 4 : 5;
  });
}

/** The designs of some places. */
export class RealDesigns {
  readonly #order: readonly number[];
  /** The choices of the sheet that are open. */
  readonly #typed: Chosen;
  readonly #linesAt: (at: Float64Array) => LinesAt | undefined;
  /** The same for the equations of the design point alone. */
  readonly #ownLinesAt: (at: Float64Array) => LinesAt | undefined;
  #last: { readonly key: string; readonly follows: Pick<Problem, 'setBy' | 'stages'> } | undefined;

  constructor(readonly places: Places) {
    const [{ conditions }] = places.all;
    this.#order = orderOf(conditions);
    this.#typed = places.problem.setBy.flatMap((sum, i) => (sum < 0 ? [i] : []));
    this.#linesAt = linesOf(places.problem);
    this.#ownLinesAt = linesOf(conditions.problem);
  }

  /** How the equations move with each value at a design. */
  linesAt(at: Float64Array): LinesAt | undefined {
    return this.#linesAt(at);
  }

  /** The values to choose near a place, so that the equations give all others. Undefined where they don't. All of them
   *  belong to the design point, because its sizes give everything at the other places. Names and the order of the file
   *  change nothing, because what a value does in all equations together decides. */
  chosenAt(at: Float64Array): Chosen | undefined {
    const { values } = this.places.all[0].conditions.problem;
    const lines = this.#ownLinesAt(at.slice(0, values.length));
    if (!lines) return undefined;
    const rows = lines.slopes.map((slopes) => {
      const size = slopes.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
      return slopes.map((x) => x / size);
    });
    // What is left of the part that each value has in the equations, without the values that follow already.
    const left = values.map((_, i) => Float64Array.from(rows, (row) => row[i]));
    const follows = new Set<number>();
    const isBefore = (a: number, b: number): boolean => {
      for (const of of [at, values.map((v) => v.low), values.map((v) => v.high)])
        if (of[a] !== of[b]) return of[a] < of[b];
      return a < b;
    };
    const groups = [...new Set(this.#order)].sort((a, b) => a - b);
    for (const least of [TOLD, HARDLY])
      for (const group of groups) {
        const open = new Set(
          [...values.keys()].filter((i) => this.#order[i] === group && !follows.has(i)),
        );
        while (open.size && follows.size < rows.length) {
          let [best, most] = [-1, 0];
          for (const i of open) {
            const size = Math.sqrt(left[i].reduce((sum, x) => sum + x * x, 0));
            const isSame = best >= 0 && Math.abs(size - most) <= SAME * most;
            if (isSame ? isBefore(i, best) : size > most) [best, most] = [i, size];
          }
          if (most < least) break;
          open.delete(best);
          follows.add(best);
          const own = left[best].map((x) => x / most);
          left.forEach((of, i) => {
            if (follows.has(i)) return;
            const by = of.reduce((sum, x, row) => sum + x * own[row], 0);
            if (by) of.forEach((_, row) => (of[row] -= by * own[row]));
          });
        }
      }
    return follows.size === rows.length
      ? [...values.keys()].filter((i) => !follows.has(i))
      : undefined;
  }

  /** The designs near the place of a mix, the nearest one first. The voltages of the mix are chosen first. They can differ
   *  a little from those of a circuit, and then no design has all of them. The open choices of the sheet are chosen
   *  there, because every node voltage follows from them. */
  near(at: Float64Array): Float64Array[] {
    for (const chosen of [this.chosenAt(at), this.#typed]) {
      const found = chosen ? this.with(chosen, at) : [];
      if (found.length) return found;
    }
    return [];
  }

  /** The designs whose chosen values are those of a place, the nearest one first. */
  with(chosen: Chosen, at: Float64Array): Float64Array[] {
    const problem = this.#problemAt(chosen, at);
    return problem ? solvedNear(problem, at) : [];
  }

  /** One of them where the others are at most `far` from those of the place. The steps along the slopes of the equations
   *  lead to it from a place that is known well. Where they don't, the common search looks for it. */
  beside(chosen: Chosen, at: Float64Array, far: number): Float64Array | undefined {
    const problem = this.#problemAt(chosen, at, {
      low: at.map((x) => x - far),
      high: at.map((x) => x + far),
    });
    return problem && (solutionBeside(problem, at) ?? solvedNear(problem, at)[0]);
  }

  /** The problem of these designs. The values that are not chosen are in some ranges, or anywhere. */
  #problemAt(chosen: Chosen, at: Float64Array, ranges?: Ranges): Problem | undefined {
    const problem = this.#withChosen(chosen, at);
    if (!problem) return undefined;
    const isChosen = new Set(chosen);
    const values = problem.values.map((value, i) =>
      isChosen.has(i)
        ? { ...value, low: at[i] - CHOSEN, high: at[i] + CHOSEN }
        : {
            ...value,
            low: Math.max(value.low, ranges?.low[i] ?? -Infinity),
            high: Math.min(value.high, ranges?.high[i] ?? Infinity),
          },
    );
    return values.every(({ low, high }) => low <= high) ? { ...problem, values } : undefined;
  }

  /** The problem in which the chosen values have their numbers. Exactly one equation gives each of the others. Undefined
   *  where that isn't so. */
  #withChosen(chosen: Chosen, at: Float64Array): Problem | undefined {
    const { problem } = this.places;
    const own = chosen.map((i): Term => {
      const number = at[i];
      return {
        reads: [i],
        limits: (low, high, out) => {
          out.low = low[i] - number;
          out.high = high[i] - number;
        },
        line: (low, high, out) => {
          out[0] = out[1] = (low[i] + high[i]) / 2 - number;
          out[2] = out[3] = 1;
          return true;
        },
        inverse: (low, high, out) => {
          out.low = low + number;
          out.high = high + number;
        },
      };
    });
    const terms = [...problem.terms, ...own];
    const sums = [
      ...problem.sums,
      ...own.map((_, i) => ({ terms: [{ term: problem.terms.length + i, times: 1 }] })),
    ];
    const key = chosen.join();
    if (this.#last?.key !== key) {
      const equations = [
        ...problem.setBy.filter((sum) => sum >= 0),
        ...own.map((_, i) => problem.sums.length + i),
      ];
      const { matching, components, under, over } = decomposeGraph({
        unknowns: problem.values.map((_, i) => `${i}`),
        relations: equations.map((sum) => ({
          id: `${sum}`,
          reads: [...new Set(sums[sum].terms.flatMap(({ term }) => terms[term].reads))].map(String),
        })),
      });
      if (under.length || over.length) return undefined;
      this.#last = {
        key,
        follows: {
          setBy: problem.values.map((_, i) => Number(matching.get(`${i}`))),
          stages: components.map((of) => of.map(Number)),
        },
      };
    }
    return { ...problem, terms, sums, ...this.#last.follows };
  }
}

/** How exactly a chosen value has its number. */
const CHOSEN = 1e-9;

/** Every solution of a problem, the nearest one to a place first. */
function solvedNear(problem: Problem, at: Float64Array): Float64Array[] {
  const far = (of: Float64Array): number =>
    of.reduce((most, x, i) => Math.max(most, Math.abs(x - at[i])), 0);
  return solutionsOf(problem, CUT)
    .found.map(({ values }) => values)
    .sort((a, b) => far(a) - far(b));
}
