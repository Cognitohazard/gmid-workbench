// How a list and a sentence are written in plain words.

/** "a", "a and b", "a, b and c". */
export const andWords = (xs: readonly string[]): string =>
  xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** `s` as the first words of a sentence. */
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
