// A set of linear equations with complex numbers, solved directly. Pure; zero DOM.

/** The smallest pivot, as a share of the largest entry of its row, that still says something. Rounding
 *  leaves about 1e-16 of the row, so a smaller pivot has fewer than four digits left. */
const LEAST_PIVOT = 1e-12;

/** A complex number for each row of a matrix: the real parts and the imaginary parts. */
export interface Vector {
  readonly re: Float64Array;
  readonly im: Float64Array;
}

/** A dense complex matrix, by rows, with its factors in its place once it is factored. */
export class Matrix {
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  /** The row that each step of the elimination swapped in. */
  private readonly swaps: Int32Array;

  constructor(private readonly n: number) {
    this.re = new Float64Array(n * n);
    this.im = new Float64Array(n * n);
    this.swaps = new Int32Array(n);
  }

  vector(): Vector {
    return { re: new Float64Array(this.n), im: new Float64Array(this.n) };
  }

  add(row: number, column: number, re: number, im: number): void {
    this.re[row * this.n + column] += re;
    this.im[row * this.n + column] += im;
  }

  private size(row: number, column: number): number {
    const at = row * this.n + column;
    return Math.abs(this.re[at]) + Math.abs(this.im[at]);
  }

  /** Factors the matrix. Each pivot is the entry that is largest beside the entries that its row had at
   *  the start. Returns the first column with no pivot, or undefined where every one has. */
  factor(): number | undefined {
    const { n, re, im } = this;
    const scale = Array.from({ length: n }, (_, i) => {
      let most = 0;
      for (let j = 0; j < n; j++) most = Math.max(most, this.size(i, j));
      return most;
    });
    for (let k = 0; k < n; k++) {
      let [pivot, best] = [k, 0];
      for (let i = k; i < n; i++) {
        const share = scale[i] === 0 ? 0 : this.size(i, k) / scale[i];
        if (share > best) [pivot, best] = [i, share];
      }
      if (!(best > LEAST_PIVOT)) return k;
      this.swaps[k] = pivot;
      if (pivot !== k) {
        for (const part of [re, im])
          for (let j = 0; j < n; j++) {
            const [a, b] = [k * n + j, pivot * n + j];
            [part[a], part[b]] = [part[b], part[a]];
          }
        [scale[k], scale[pivot]] = [scale[pivot], scale[k]];
      }
      const at = k * n + k;
      const size = re[at] ** 2 + im[at] ** 2;
      for (let i = k + 1; i < n; i++) {
        const [a, b] = [re[i * n + k], im[i * n + k]];
        if (a === 0 && b === 0) continue;
        const lr = (a * re[at] + b * im[at]) / size;
        const li = (b * re[at] - a * im[at]) / size;
        re[i * n + k] = lr;
        im[i * n + k] = li;
        for (let j = k + 1; j < n; j++) {
          const [u, v] = [re[k * n + j], im[k * n + j]];
          re[i * n + j] -= lr * u - li * v;
          im[i * n + j] -= lr * v + li * u;
        }
      }
    }
    return undefined;
  }

  /** Whether the determinant of a real matrix is negative, once it is factored. */
  isNegative(): boolean {
    const signs = Array.from(
      this.swaps,
      (other, k) => this.re[k * this.n + k] < 0 !== (other !== k),
    );
    return signs.filter(Boolean).length % 2 === 1;
  }

  /** Solves the equations whose right sides are `x`, which becomes their solution. */
  solve(x: Vector): void {
    for (let k = 0; k < this.n; k++) this.swap(x, k);
    this.sweep(x, { down: true, transposed: false });
    this.sweep(x, { down: false, transposed: false });
  }

  /** The same with the rows and the columns of the matrix exchanged. */
  solveTransposed(x: Vector): void {
    this.sweep(x, { down: true, transposed: true });
    this.sweep(x, { down: false, transposed: true });
    for (let k = this.n - 1; k >= 0; k--) this.swap(x, k);
  }

  private swap(x: Vector, k: number): void {
    const other = this.swaps[k];
    if (other !== k)
      for (const part of [x.re, x.im]) [part[k], part[other]] = [part[other], part[k]];
  }

  /** Solves one of the two triangles. The lower one has ones on its diagonal. */
  private sweep(x: Vector, { down, transposed }: { down: boolean; transposed: boolean }): void {
    const { n, re, im } = this;
    const divides = down === transposed;
    for (let step = 0; step < n; step++) {
      const i = down ? step : n - 1 - step;
      let [a, b] = [x.re[i], x.im[i]];
      for (let j = down ? 0 : i + 1; j < (down ? i : n); j++) {
        const at = transposed ? j * n + i : i * n + j;
        a -= re[at] * x.re[j] - im[at] * x.im[j];
        b -= re[at] * x.im[j] + im[at] * x.re[j];
      }
      const at = i * n + i;
      const size = re[at] ** 2 + im[at] ** 2;
      x.re[i] = divides ? (a * re[at] + b * im[at]) / size : a;
      x.im[i] = divides ? (b * re[at] - a * im[at]) / size : b;
    }
  }
}
