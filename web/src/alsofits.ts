// The words about several transistors that have the same stated values: why the first one is used, how they compare,
// and what lies between them. The sizing tool and the Design tab use them. Pure; the values come as the caller
// calculated them.

import { andList, type TurnBetween } from '@gmid/mostab-core';
import { GM_ID, LENGTH_AXIS, SWEEP_AXIS } from './dashboard';
import { valueText } from './eng';
import { axisUnit, qLabel, quantityUnit } from './labels';

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
/** Two values that read the same are not compared. */
const isSame = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-3 * Math.abs(a);

/** The unit of a quantity of a transistor. A length and a width are in metres. */
export const unitIn = (q: string): string =>
  q === 'W' || q === LENGTH_AXIS ? 'm' : quantityUnit(q) || axisUnit(q);
/** A value with its unit, as a sentence has it. */
export const saidValue = (q: string, v: number): string => valueText(v, unitIn(q));

/** What lies between two of the transistors. */
export type Turn = Pick<TurnBetween, 'quantity' | 'value' | 'isHigher'> & {
  /** The gm/ID of the transistor there. */
  readonly gmId?: number;
};

/** One of several transistors that have the same stated values. */
export interface Fitting {
  readonly valueOf: (q: string) => number | undefined;
  /** What lies between this one and another one. Undefined where it is not known. */
  readonly turnTo: (other: Fitting) => Turn | undefined;
  /** The supply current [A] and the gate area [m²] of its whole design, where they are known. */
  readonly cost: { readonly current?: number; readonly area?: number };
}

/** A value that the transistors have in common. */
export interface Shared {
  /** Its name, as safe HTML. */
  readonly nameHtml: string;
  /** Its name inside a sentence, such as "the GBW". */
  readonly saidHtml: string;
  readonly value: number;
  readonly textOf: (v: number) => string;
}

export const sharedQuantity = (q: string, value: number): Shared => ({
  nameHtml: qLabel(q),
  saidHtml: qLabel(q),
  value,
  textOf: (v) => saidValue(q, v),
});

/** What the transistors have in common. */
export interface Common {
  /** After "Two transistors", as safe HTML, such as "have a GBW of 2 GHz". */
  readonly haveHtml: string;
  /** The value that a turn is about: a stated quantity, or the target of a search. */
  readonly sharedOf: (quantity: string | undefined) => Shared | undefined;
  /** The bias axes along which they can differ. */
  readonly axes: readonly string[];
  /** The goal chooses between them. Without a goal, the one with the lowest V_GS is used. */
  readonly hasGoal: boolean;
  /** There are more of them. */
  readonly hasMore?: boolean;
}

/** Letters whose names start with a vowel, as in "an I_D". */
const VOWEL_NAMES = /^[AEFHILMNORSX]([\W_]|$)/i;
/** Some shared values as a sentence has them: "a GBW of 2 GHz and an I_D of 200 µA". */
export const havingHtml = (shared: readonly Shared[]): string =>
  `have ${andList(
    shared.map(
      ({ nameHtml, value, textOf }) =>
        `${VOWEL_NAMES.test(nameHtml) ? 'an' : 'a'} ${nameHtml} of ${textOf(value)}`,
    ),
  )}`;

export interface AlsoFits {
  /** Why the first one is used, as safe HTML. */
  readonly why: string;
  /** The quantities by which they differ, as safe HTML, and the values of each transistor, the used one first. */
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The name, as safe HTML, and the value of the quantities that tell each other one from the used one. The last one
   *  is that of its limit (limitFor). */
  readonly short: readonly (readonly (readonly [name: string, text: string])[])[];
  /** What lies between two of them, as safe HTML. */
  readonly between?: string;
}

/** The transistors that have the same stated values, the used one first. */
export function alsoFits(fits: readonly Fitting[], common: Common): AlsoFits {
  const [used, ...others] = fits;
  const { axes, hasGoal, hasMore } = common;
  const said = (fit: Fitting, q: string): string => {
    const v = fit.valueOf(q);
    return v === undefined ? '' : saidValue(q, v);
  };
  const differs = (q: string): boolean => {
    const own = used.valueOf(q);
    return others.some((o) => !isSame(own ?? NaN, o.valueOf(q) ?? NaN));
  };
  const count = `${hasMore ? 'More than ' : ''}${COUNTS[fits.length] ?? fits.length}`;
  const isPair = fits.length === 2 && !hasMore;
  const measure = hasGoal ? `${isPair ? 'smaller' : 'smallest'} current × area` : `lowest V_GS`;
  const shown = [GM_ID, ...axes, 'id', 'W', SWEEP_AXIS].filter(
    (q) => q === GM_ID || q === SWEEP_AXIS || differs(q),
  );
  const main = ['W', 'id', ...axes].find(differs);
  // Where they take the same supply current, the gate area alone decides.
  const [current, ...currents] = fits.map(({ cost }) => cost.current ?? NaN);
  const isByArea = !currents.some((i) => !isSame(current, i)) || !Number.isFinite(current);
  return {
    why: `${count} transistors ${common.haveHtml}. The one with the ${measure} is used.`.replace(
      'V_GS',
      qLabel(SWEEP_AXIS),
    ),
    columns: [...shown.map(qLabel), isByArea ? 'gate area' : 'current × area'],
    rows: fits.map((fit) => [
      ...shown.map((q) => said(fit, q)),
      isByArea ? areaText(fit) : costText(fit),
    ]),
    short: others.map((fit) => {
      const { quantity } = limitFor(fit, fits, axes) ?? { quantity: GM_ID };
      const names = new Set([...(main ? [main] : []), quantity]);
      return [...names].map((q) => [qLabel(q), said(fit, q)]);
    }),
    ...(isPair ? betweenThem(used, others[0], common) : {}),
  };
}

/** An area in square micrometres. */
const inSquareMicrometres = (v: number): string => `${valueText(v * 1e12)}\u00a0µm²`;
const areaText = ({ valueOf }: Fitting): string =>
  inSquareMicrometres((valueOf('W') ?? NaN) * (valueOf(LENGTH_AXIS) ?? NaN));
const costText = ({ cost: { current = NaN, area = NaN } }: Fitting): string =>
  `${valueText(current * area * 1e18)}\u00a0µA·µm²`;

function betweenThem(a: Fitting, b: Fitting, { sharedOf }: Common): Pick<AlsoFits, 'between'> {
  const turn = a.turnTo(b);
  const shared = turn && sharedOf(turn.quantity);
  const gmIds = [a, b].map(({ valueOf }) => valueOf(GM_ID) ?? NaN).sort((x, y) => x - y);
  if (!shared || !gmIds.every(Number.isFinite)) return {};
  const { value, isHigher } = turn;
  const { nameHtml, saidHtml, textOf } = shared;
  const [from, to] = gmIds.map((v) => valueText(v));
  return {
    between:
      `Between them, ${saidHtml} is ${isHigher ? 'higher, up' : 'lower, down'} to ${textOf(value)}. ` +
      `${nameHtml} ${isHigher ? '≥' : '≤'} ${textOf(shared.value)} leaves ${qLabel(GM_ID)} from ` +
      `${from} to ${to}.`,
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

/** A limit on one quantity of a transistor. */
export interface LimitOn {
  readonly quantity: string;
  readonly min?: number;
  readonly max?: number;
}

/** The limit that leaves `wanted` as the one that is used: on its gm/ID, or on another value where that is the same.
 *  It keeps out the one that is used now, and each other one that the goal prefers to it. */
export function limitFor(
  wanted: Fitting,
  [used, ...others]: readonly Fitting[],
  axes: readonly string[],
): LimitOn | undefined {
  const costOf = ({ cost: { current = 1, area = NaN } }: Fitting): number => current * area;
  const before = [used, ...others.filter((o) => o !== wanted && !(costOf(o) > costOf(wanted)))];
  const valueIn = ({ valueOf }: Fitting, q: string): number => valueOf(q) ?? NaN;
  const quantity = [GM_ID, ...axes, SWEEP_AXIS].find((q) =>
    before.every(
      (o) => Math.abs(valueIn(wanted, q) - valueIn(o, q)) > 1e-3 * Math.abs(valueIn(o, q)),
    ),
  );
  if (!quantity) return undefined;
  const own = valueIn(wanted, quantity);
  /** Between `wanted` and the nearest one on a side. */
  const cut = (side: readonly Fitting[]): number | undefined => {
    if (!side.length) return undefined;
    const distance = (o: Fitting): number => Math.abs(valueIn(o, quantity) - own);
    const next = side.reduce((p, o) => (distance(o) < distance(p) ? o : p));
    const near = quantity === GM_ID ? wanted.turnTo(next)?.gmId : undefined;
    return roundBetween(valueIn(next, quantity), own, near);
  };
  const min = cut(before.filter((o) => valueIn(o, quantity) < own));
  const max = cut(before.filter((o) => valueIn(o, quantity) > own));
  return { quantity, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}
