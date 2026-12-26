// Short numbers for a text, for the values of a column or for the bytes of a file, to tell whether two of them
// are the same.
//
// Pure; zero DOM.

/** The next hash after the word `x`. A multiplication carries a change of a bit only to the bits above it, so
 *  the shift brings it down again. Without it, two changes of a sign cancel each other. */
const step = (h: number, x: number, prime: number): number => {
  h = Math.imul(h ^ x, prime);
  return h ^ (h >>> 15);
};

/** Two numbers to start from, and two odd numbers to multiply with. */
const START = [0x811c9dc5, 0x5bf03635] as const;
const PRIME = [0x01000193, 0x5bd1e995] as const;

/** The bytes of an array as words of 32 bits. Their number is a multiple of 4. */
const wordsOf = (a: ArrayBufferView): Uint32Array =>
  new Uint32Array(a.buffer, a.byteOffset, a.byteLength >>> 2);

/** A hash of 64 bits, fed texts and columns in order. */
export class ContentHash {
  #low: number = START[0];
  #high: number = START[1];

  #step(x: number): void {
    this.#low = step(this.#low, x, PRIME[0]);
    this.#high = step(this.#high, x, PRIME[1]);
  }

  text(s: string): this {
    for (let i = 0; i < s.length; i++) this.#step(s.charCodeAt(i));
    return this;
  }

  column(a: Float64Array): this {
    const words = wordsOf(a);
    let [low, high] = [this.#low, this.#high];
    for (let i = 0; i < words.length; i++) {
      low = step(low, words[i], PRIME[0]);
      high = step(high, words[i], PRIME[1]);
    }
    [this.#low, this.#high] = [low, high];
    return this;
  }

  /** The hash as 16 hexadecimal digits. */
  toString(): string {
    return [this.#high, this.#low].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

/** A checksum of 32 bits for an array whose size is a multiple of 4 bytes. */
export function sumOf(a: ArrayBufferView): number {
  const words = wordsOf(a);
  let h: number = START[0];
  for (let i = 0; i < words.length; i++) h = step(h, words[i], PRIME[0]);
  return h >>> 0;
}
