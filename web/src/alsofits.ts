// The words about several transistors that have the same typed values: why the first one is used, how they compare,
// and what lies between them. Pure; the values come as the caller calculated them.

import { andList, givesWidth, turnBetween, widthInvariant, type Stated } from '@gmid/mostab-core';
import { GM_ID, LENGTH_AXIS, SWEEP_AXIS } from './dashboard';
import { valueText } from './eng';
import { valueIn, type Fit } from './fivevalues';
import { axisUnit, qLabel, quantityUnit } from './labels';

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
/** Two values that read the same are not compared. */
const isSame = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-3 * Math.abs(a);

/** The unit of a quantity in the tool. A length and a width are in metres. */
export const unitIn = (q: string): string =>
  q === 'W' || q === LENGTH_AXIS ? 'm' : quantityUnit(q) || axisUnit(q);
/** A value with its unit, as a sentence has it. */
export const saidValue = (q: string, v: number): string => valueText(v, unitIn(q));

/** An area in square micrometres. */
const areaText = (v: number): string => `${valueText(v * 1e12)}\u00a0µm²`;

export interface AlsoFits {
  /** Why the first one is used, as safe HTML. */
  readonly why: string;
  /** The quantities by which they differ, as safe HTML, and the values of each transistor, the used one first. */
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The name, as safe HTML, and the value of two quantities that tell each other one from the used one. */
  readonly short: readonly (readonly (readonly [name: string, text: string])[])[];
  /** What lies between two of them, as safe HTML. */
  readonly between?: string;
}

/** The transistors that have the values `stated`, the used one first. */
export function alsoFits(fits: readonly Fit[], stated: readonly Stated[]): AlsoFits {
  const [used, ...others] = fits;
  const differs = (q: string): boolean =>
    others.some((o) => !isSame(valueIn(used, q)!, valueIn(o, q)!));
  // A value that gives the operating point is the one that they share. Two that grow with the width give it together.
  const free = stated.filter(([q]) => widthInvariant(q));
  const said = (free.length ? free : stated).map(([q, v]) => `${qLabel(q)} of ${saidValue(q, v)}`);
  const count = COUNTS[fits.length] ?? String(fits.length);
  const shown = [GM_ID, ...Object.keys(used.at), 'id', 'W', SWEEP_AXIS].filter(
    (q) => q === GM_ID || q === SWEEP_AXIS || differs(q),
  );
  const main = ['W', 'id', ...Object.keys(used.at)].find(differs);
  const isPlaced = Object.keys(used.at).some(differs);
  const area = ({ at, result }: Fit): number => result.W * (at[LENGTH_AXIS] ?? 0);
  return {
    why:
      `${count} transistors have ${isPlaced ? 'these values' : `a ${andList(said)}`}. ` +
      `The one with the ${fits.length > 2 ? 'smallest' : 'smaller'} current × area is used.`,
    columns: [...shown.map(qLabel), 'gate area'],
    rows: fits.map((fit) => [
      ...shown.map((q) => saidValue(q, valueIn(fit, q)!)),
      areaText(area(fit)),
    ]),
    short: others.map((fit) =>
      [...(main ? [main] : []), GM_ID].map((q) => [qLabel(q), saidValue(q, valueIn(fit, q)!)]),
    ),
    ...(fits.length === 2 && !isPlaced ? betweenThem(used, others[0], stated) : {}),
  };
}

function betweenThem(a: Fit, b: Fit, stated: readonly Stated[]): Pick<AlsoFits, 'between'> {
  if (stated.length !== 2 || givesWidth(stated.map(([q]) => q)) === undefined) return {};
  const turn = turnBetween(a.slice, a.at[LENGTH_AXIS], stated, [a.result.vgs, b.result.vgs]);
  if (!turn) return {};
  const { quantity: q, value, isHigher } = turn;
  const typed = stated.find(([name]) => name === q)![1];
  const [from, to] = [a, b].map((fit) => fit.result.gm_id).sort((x, y) => x - y);
  return {
    between:
      `Between them, ${qLabel(q)} is ${isHigher ? 'higher, up' : 'lower, down'} to ${saidValue(q, value)}. ` +
      `${qLabel(q)} ${isHigher ? '≥' : '≤'} ${saidValue(q, typed)} leaves ${qLabel(GM_ID)} from ` +
      `${valueText(from)} to ${valueText(to)}.`,
  };
}

/** A round number between two values, as near to `near` as it can be, where one is given. */
function roundBetween(a: number, b: number, near = (a + b) / 2): number {
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  const size = Math.floor(Math.log10(Math.max(Math.abs(lo), Math.abs(hi))));
  for (let digits = 1; digits < 9; digits++) {
    const step = 10 ** (size - digits);
    const v = Number((Math.round(near / step) * step).toPrecision(digits + 1));
    if (v > lo && v < hi) return v;
  }
  return near;
}

/** The limits that leave `wanted` as the first one that is used: one on its gm/ID, or on another value where that is
 *  the same. `before` has the ones that are used in its place now. */
export function limitsFor(
  wanted: Fit,
  before: readonly Fit[],
  stated: readonly Stated[],
): { readonly quantity: string; readonly min?: number; readonly max?: number } | undefined {
  const differs = (q: string): boolean =>
    before.every((o) => !isSame(valueIn(wanted, q)!, valueIn(o, q)!));
  const quantity = [GM_ID, ...Object.keys(wanted.at), SWEEP_AXIS].find(differs);
  if (!quantity) return undefined;
  const v = valueIn(wanted, quantity)!;
  const others = before.map((o) => ({ o, v: valueIn(o, quantity)! }));
  const cut = (side: typeof others, isBelow: boolean): number | undefined => {
    if (!side.length) return undefined;
    const next = side.reduce((p, q) => (isBelow === q.v > p.v ? q : p));
    const isOnePlace = Object.keys(wanted.at).every((a) => wanted.at[a] === next.o.at[a]);
    const turn =
      quantity === GM_ID && isOnePlace && givesWidth(stated.map(([q]) => q)) !== undefined
        ? turnBetween(wanted.slice, wanted.at[LENGTH_AXIS], stated, [
            wanted.result.vgs,
            next.o.result.vgs,
          ])?.gmId
        : undefined;
    return roundBetween(next.v, v, turn);
  };
  const [min, max] = [
    cut(
      others.filter((o) => o.v < v),
      true,
    ),
    cut(
      others.filter((o) => o.v > v),
      false,
    ),
  ];
  return { quantity, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}
