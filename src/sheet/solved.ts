// The values that the searches of a sheet find, as its result names them, with the range that each one was searched in.
// Pure; zero DOM.

import { nodeOfName } from '../expr';
import type { QAWarning } from '../types';
import { quantityText, rangeText } from './quantity';
import type { SheetResult, SheetVar, SolveRange, Unsearched } from './types';

/** A solved param as a report names it. */
export interface Solved {
  readonly p: SheetVar;
  /** What a message calls it. */
  readonly what: string;
  /** Where it may be searched, and where that came from. */
  readonly range: SolveRange;
  /** The two sides of its relation. */
  readonly lhs: string;
  readonly rhs: string;
}

/** What the solve reads of one sheet before it searches anything. */
export interface Solving {
  /** The sheet's own solved params that are searched. */
  unknowns: readonly Solved[];
  /** Its solved params whose relation says what they equal: calculated, and never searched. */
  calculated: readonly Solved[];
  /** Its solved params that are not searched, and why (Unsearched): what follows from one says so in
   *  those words, never that a search did not find it. */
  readonly unsearched: Map<string, Unsearched>;
  /** Its params that depend on others and are found together with them, each with the paths of all of these. */
  readonly together: Map<string, readonly string[]>;
}

/** A value, and a range, of a param as a message quotes them. */
export const valueText = ({ p }: Pick<Solved, 'p'>, x: number): string => quantityText(x, p.unit);
export const spanOf = ({ p }: Pick<Solved, 'p'>, lo: number, hi: number): string =>
  rangeText(lo, hi, p.unit);

export type OtherValues = Pick<SolveRange, 'others' | 'hasMoreOthers' | 'target'>;

/** A sheet's result with the range each of its searched params may be searched in (SheetResult.ranges),
 *  and a `sheet-range` note for each that is a wire's level, saying where its range came from, and
 *  where it landed if that is outside its author's range. The ranges of a block are its author's (see
 *  searchRangeOf). So a block notes only the range of a param that states none, which is never used
 *  silently. A param that its relation gives was searched nowhere: it is noted only where it lies
 *  outside its author's range. */
export function withRanges(
  res: SheetResult,
  path: string,
  solving: Solving,
  othersOf: (u: Solved) => OtherValues,
): SheetResult {
  const { unknowns, calculated } = solving;
  const top = path === '';
  const valueOf = ({ p }: Solved): number | undefined =>
    Object.hasOwn(res.values, p.name) ? res.values[p.name] : undefined;
  const note = (s: Solved, message = s.range.note): QAWarning => ({
    rule: 'sheet-range',
    severity: 'info',
    message,
    location: s.p.name,
  });
  /** What a note says of a value outside the range that the author typed for its search. */
  const beyond = (s: Solved): string | undefined => {
    const x = valueOf(s);
    const author = s.range.author;
    if (!author || x === undefined || (x >= author[0] && x <= author[1])) return undefined;
    return `${valueText(s, x)}, outside the author's range ${spanOf(s, ...author)}`;
  };
  const settled = res.solve?.kind === 'settled';
  const ranges = unknowns.map((u): SolveRange => {
    const isFound = valueOf(u) !== undefined;
    const range = isFound ? { ...u.range, ...othersOf(u) } : u.range;
    const landed = top && settled && u.range.from === 'wiring' ? beyond(u) : undefined;
    return landed === undefined
      ? range
      : {
          ...range,
          outside: res.values[u.p.name],
          // The choice of a sheet file has a range that it must keep, and a warning says so.
          note: u.p.range
            ? u.range.note
            : `${u.range.note} — it landed at ${landed}: min/max pick which root is meant where there ` +
              `are several, and do not bound the answer`,
        };
  });
  const notes = [
    ...unknowns.flatMap((u, i) => {
      // The sheet doesn't write a value for a node that the circuit leaves open.
      const isNode = nodeOfName(u.p.name) !== undefined;
      const said = top ? ranges[i].wires && !isNode : !u.range.author;
      return said ? [note(u, ranges[i].note)] : [];
    }),
    ...calculated.flatMap((c) => {
      const at = c.p.range ? undefined : beyond(c);
      return at === undefined ? [] : [note(c, `${c.what} is ${at}`)];
    }),
  ];
  return {
    ...res,
    ...(top && ranges.length ? { ranges } : {}),
    ...(notes.length ? { warnings: [...res.warnings, ...notes] } : {}),
  };
}
