// The formulas for the mismatch of a pair and for the noise of a band (device/), put together from a few operations. What
// reads an expression over ranges (span.ts) and what writes it as straight lines (mix/writer.ts) give their own
// operations, so a formula stands here one time for both. Pure; zero DOM.

/** What a formula is put together from. */
export interface Operations<T> {
  /** The number that a quantity is. Undefined where it can have several. */
  readonly numberOf: (a: T) => number | undefined;
  readonly number: (x: number) => T;
  readonly sum: (a: T, b: T) => T;
  readonly product: (a: T, b: T) => T;
  /** `a / b`. The name says what `b` is, for a message. Without one, it is the last argument. */
  readonly quotient: (a: T, b: T, name?: string) => T;
  readonly square: (a: T) => T;
  /** A quantity above zero to a power. */
  readonly power: (a: T, by: number, name: string) => T;
  readonly root: (a: T) => T;
}

type Formula = <T>(args: readonly T[], by: Operations<T>) => T | undefined;

/** A sum of two squares over the area of the two transistors of a pair. */
const overArea = <T>([a, b]: readonly T[], [W, L]: readonly T[], by: Operations<T>): T =>
  by.quotient(
    by.sum(by.square(a), by.square(b)),
    by.product(by.product(W, L), by.number(2)),
    'W*L',
  );

/** Each formula by its name in an expression. Undefined where one of the arguments has to be a number and isn't. */
export const DEVICE_FORMULAS: Readonly<Record<string, Formula>> = {
  pelgrom_vos: ([avt, abeta, W, L, gmId], by) => {
    const all = overArea([avt, by.quotient(abeta, gmId)], [W, L], by);
    return by.root(by.product(all, by.number(2)));
  },
  pelgrom_irel: ([avt, abeta, W, L, gmId], by) =>
    by.root(overArea([by.product(gmId, avt), abeta], [W, L], by)),
  // Only the noise and the corner of a transistor move with its operating point as a rule.
  noise_rms: ([white, corner, ...band], by) => {
    const [from, to, slope] = band.map(by.numberOf);
    if (from === undefined || to === undefined || slope === undefined) return undefined;
    // The integral of 1/f^slope over the band.
    const span = Math.log(to / from);
    const z = (1 - slope) * span;
    const flat = from ** (1 - slope) * span * (z === 0 ? 1 : Math.expm1(z) / z);
    const flicker = by.product(by.power(corner, slope, 'fc'), by.number(flat));
    return by.root(by.product(white, by.sum(flicker, by.number(to - from))));
  },
};
