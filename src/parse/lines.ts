// Reads the lines of a CSV from its bytes. The rows of numbers are most of a file, and a text for each number of
// them would take most of the time.
//
// Pure; zero DOM.

import { decimal, isDecimal } from '../decimal';

/** The bytes of a file. A `Uint8Array` is one, and so is a reader that fetches a part of a file from
 *  the disk when it is asked for it. */
export interface Bytes {
  readonly length: number;
  subarray(from: number, to: number): Uint8Array;
}

/** How much of a file is read at a time [bytes]. */
const PIECE = 2 ** 20;

const [NEWLINE, RETURN, SPACE, PLUS, MINUS, POINT, ZERO, E] = [...'\n\r +-.0e'].map((c) =>
  c.charCodeAt(0),
);
/** The bit in which an `e` differs from an `E`. */
const LOWER = 0x20;
const isDigit = (c: number): boolean => c >= ZERO && c <= ZERO + 9;

/** The mark that some programs write at the start of a text file. */
const MARK = [0xef, 0xbb, 0xbf];
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** A line of a file, without its line break. */
export class Line {
  /** `number` is the number of the line as a text editor counts it. */
  constructor(
    readonly bytes: Uint8Array,
    readonly from: number,
    readonly to: number,
    readonly number: number,
  ) {}

  get text(): string {
    return decoder.decode(this.bytes.subarray(this.from, this.to));
  }

  /** Whether the line starts as a row of numbers does. An empty line and a comment do not. */
  get isRow(): boolean {
    const c = this.bytes[this.from];
    return this.to > this.from && (isDigit(c) || c === MINUS || c === POINT);
  }

  /**
   * Reads the cells of the line into `out`, which has a place for each. False where the line has another number
   * of cells, or a cell that is not written as a plain number.
   */
  readNumbers(delimiter: number, out: Float64Array): boolean {
    const { bytes, to } = this;
    let i = this.from;
    for (let cell = 0; cell < out.length; cell++) {
      while (bytes[i] === SPACE) i++;
      const isNegative = bytes[i] === MINUS;
      if (isNegative) i++;
      const start = i;
      // The digits as one whole number, and how many places the point stands before its end.
      let digits = 0;
      let n = 0;
      let places = 0;
      for (; isDigit(bytes[i]); i++, digits++) n = n * 10 + bytes[i] - ZERO;
      if (bytes[i] === POINT)
        for (i++; isDigit(bytes[i]); i++, digits++, places++) n = n * 10 + bytes[i] - ZERO;
      if (!digits) return false;
      if ((bytes[i] | LOWER) === E) {
        i++;
        const sign = bytes[i] === MINUS ? -1 : 1;
        if (sign < 0 || bytes[i] === PLUS) i++;
        const first = i;
        let power = 0;
        for (; isDigit(bytes[i]); i++) power = power * 10 + bytes[i] - ZERO;
        if (i === first) return false;
        places -= sign * power;
      }
      const end = i;
      while (bytes[i] === SPACE) i++;
      if (cell < out.length - 1 ? bytes[i] !== delimiter : i !== to) return false;
      i++;
      // 15 digits are always an exact whole number.
      const v =
        digits <= 15 && isDecimal(n, places)
          ? decimal(n, places)
          : Number(decoder.decode(bytes.subarray(start, end)));
      if (v === Infinity) return false;
      out[cell] = isNegative ? -v : v;
    }
    return true;
  }
}

/** The place of the first character of a line break at `i` or after it. This loop runs slower inside a generator. */
function breakFrom(bytes: Uint8Array, i: number): number {
  while (i < bytes.length && bytes[i] !== NEWLINE && bytes[i] !== RETURN) i++;
  return i;
}

/**
 * The lines of a file, one after another. No more than a small piece of the file is in memory at a time, because it
 * can be larger than what a browser holds.
 */
export function* linesOf(input: string | Bytes): Generator<Line> {
  const file: Bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  /** The start of a line that goes on in the next piece. */
  let rest = new Uint8Array(0);
  /** The place after the last carriage return. A line feed there belongs to the same line break. */
  let afterReturn = -1;
  let number = 1;
  for (let at = 0; at < file.length; at += PIECE) {
    const piece = file.subarray(at, Math.min(at + PIECE, file.length));
    const bytes = new Uint8Array(rest.length + piece.length);
    bytes.set(rest);
    bytes.set(piece, rest.length);
    let from = at === 0 && MARK.every((c, i) => bytes[i] === c) ? MARK.length : 0;
    for (let i = breakFrom(bytes, rest.length); i < bytes.length; i = breakFrom(bytes, from)) {
      if (bytes[i] === RETURN || i !== afterReturn) yield new Line(bytes, from, i, number++);
      from = i + 1;
      if (bytes[i] === RETURN) afterReturn = from;
    }
    rest = bytes.slice(from);
    afterReturn -= from;
  }
  yield new Line(rest, 0, rest.length, number);
}
