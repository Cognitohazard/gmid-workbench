// One short number for a text or for the values of a column, to tell whether two of them are the same.
//
// Pure; zero DOM.

/** A 32-bit FNV-1a hash, fed text and columns in order. */
export class ContentHash {
  #h = 0x811c9dc5;

  #step(x: number): void {
    this.#h = Math.imul(this.#h ^ x, 0x01000193);
  }

  text(s: string): this {
    for (let i = 0; i < s.length; i++) this.#step(s.charCodeAt(i));
    return this;
  }

  column(a: Float64Array): this {
    // byteLength is a multiple of 8, so a u32 view covers every byte; one step per
    // 32-bit word instead of per byte keeps the megabyte-scale hash cheap at boot.
    const w = new Uint32Array(a.buffer, a.byteOffset, a.byteLength >>> 2);
    for (let i = 0; i < w.length; i++) this.#step(w[i]);
    return this;
  }

  /** The hash as a whole number of 32 bits. */
  get value(): number {
    return this.#h >>> 0;
  }

  toString(): string {
    return this.value.toString(36);
  }
}
