// The factors of a sparse square matrix, for equations that are solved many times while one column after another is
// exchanged. Pure; zero DOM.

/** A sparse matrix by its columns. The entries of column j are those from `start[j]` up to `start[j + 1]`. */
export interface Columns {
  readonly start: Int32Array;
  readonly row: Int32Array;
  readonly number: Float64Array;
}

/** A pivot up to this size says nothing. */
const LEAST_PIVOT = 1e-11;

/** The pivot that keeps the factors sparse is taken where it is at least this part of the largest one. */
const WANTED = 1e-3;

/** Any other pivot is at least this part of the largest one, and then the one in the emptiest row. */
const LARGE = 0.1;

/** Smaller entries of the factors, and of a column that is exchanged, are left out. */
const TINY = 1e-14;

/** Places with a number each, in typed arrays that grow. */
class Entries {
  at = new Int32Array(1024);
  number = new Float64Array(1024);
  length = 0;

  push(at: number, number: number): void {
    if (this.length === this.at.length) {
      const [places, numbers] = [this.at, this.number];
      this.at = new Int32Array(2 * this.length);
      this.number = new Float64Array(2 * this.length);
      this.at.set(places);
      this.number.set(numbers);
    }
    this.at[this.length] = at;
    this.number[this.length++] = number;
  }
}

/** The order in which the columns are eliminated. */
interface Order {
  /** The places of the columns in the square matrix, one for each step. */
  readonly places: Int32Array;
  /** For each place, the row that keeps the factors sparse, or -1 where none stands out. */
  readonly wanted: Int32Array;
  /** How many entries each row still had when the columns and rows with one entry were gone. */
  readonly entries: Int32Array;
}

/** A column that depends on those before it, and the rows that are then without a pivot. */
export interface Dependent {
  readonly place: number;
  readonly rows: readonly number[];
}

/**
 * The factors L and U of the square matrix of some columns. Each exchange of a column after that adds one correction, so
 * the factors are made anew from time to time.
 */
export class Factors {
  readonly #size: number;
  /** L by steps, each entry with its row. The diagonal is one. */
  #lower = new Entries();
  readonly #lowerStart: Int32Array;
  /** U by steps, each entry with its step. The diagonal stands apart. */
  #upper = new Entries();
  readonly #upperStart: Int32Array;
  readonly #diagonal: Float64Array;
  /** The row and the place of each step. */
  readonly #rowOf: Int32Array;
  #placeOf: Int32Array;
  readonly #work: Float64Array;
  /** The exchanges since the factors were made: the place, the pivot, and the other entries of the column. */
  #exchanged: { readonly place: number; readonly pivot: number; readonly end: number }[] = [];
  #corrections = new Entries();

  constructor(size: number) {
    this.#size = size;
    this.#lowerStart = new Int32Array(size + 1);
    this.#upperStart = new Int32Array(size + 1);
    this.#diagonal = new Float64Array(size);
    this.#rowOf = new Int32Array(size);
    this.#placeOf = new Int32Array(size);
    this.#work = new Float64Array(size);
  }

  /** How many columns were exchanged since the factors were made. */
  get exchanges(): number {
    return this.#exchanged.length;
  }

  /** Factors the columns `chosen` of a matrix, one for each place. Where they depend on one another, it stops and names
   *  one of them. */
  factor(matrix: Columns, chosen: Int32Array): Dependent | undefined {
    const size = this.#size;
    const { start, row, number } = matrix;
    const [lower, upper] = [(this.#lower = new Entries()), (this.#upper = new Entries())];
    this.#exchanged = [];
    this.#corrections = new Entries();
    const { places, wanted, entries } = ordered(matrix, chosen);
    this.#placeOf = places;
    /** The step that each row is the pivot of, or -1. */
    const stepOf = new Int32Array(size).fill(-1);
    const reached = new Int32Array(size);
    const isReached = new Int32Array(size).fill(-1);
    const [path, next] = [new Int32Array(size), new Int32Array(size)];
    const work = this.#work;

    /** The rows that an entry in one row reaches through the steps before, each one after those that it changes. They
     *  are put in front of `top`. */
    const reachFrom = (from: number, step: number, top: number): number => {
      const begin = (r: number): number => (stepOf[r] < 0 ? -1 : this.#lowerStart[stepOf[r]]);
      let depth = 0;
      path[0] = from;
      next[0] = begin(from);
      isReached[from] = step;
      while (depth >= 0) {
        const r = path[depth];
        const end = stepOf[r] < 0 ? -1 : this.#lowerStart[stepOf[r] + 1];
        let other = -1;
        while (next[depth] < end && other < 0) {
          const q = lower.at[next[depth]++];
          if (isReached[q] !== step) other = q;
        }
        if (other < 0) {
          reached[--top] = r;
          depth--;
          continue;
        }
        isReached[other] = step;
        path[++depth] = other;
        next[depth] = begin(other);
      }
      return top;
    };

    for (let step = 0; step < size; step++) {
      const column = chosen[places[step]];
      let top = size;
      for (let k = start[column]; k < start[column + 1]; k++)
        if (isReached[row[k]] !== step) top = reachFrom(row[k], step, top);
      for (let k = top; k < size; k++) work[reached[k]] = 0;
      for (let k = start[column]; k < start[column + 1]; k++) work[row[k]] = number[k];
      let largest = 0;
      for (let k = top; k < size; k++) {
        const r = reached[k];
        const before = stepOf[r];
        const value = work[r];
        if (before < 0) largest = Math.max(largest, Math.abs(value));
        else if (value !== 0) {
          upper.push(before, value);
          for (let q = this.#lowerStart[before]; q < this.#lowerStart[before + 1]; q++)
            work[lower.at[q]] -= value * lower.number[q];
        }
      }
      if (!(largest > LEAST_PIVOT)) {
        const rows = [...stepOf.keys()].filter((r) => stepOf[r] < 0);
        return { place: places[step], rows };
      }
      let pivot = wanted[places[step]];
      if (pivot < 0 || stepOf[pivot] >= 0 || isReached[pivot] !== step) pivot = -1;
      else if (Math.abs(work[pivot]) < WANTED * largest) pivot = -1;
      if (pivot < 0)
        for (let k = top; k < size; k++) {
          const r = reached[k];
          if (stepOf[r] >= 0 || Math.abs(work[r]) < LARGE * largest) continue;
          const fewer = pivot < 0 ? -1 : entries[r] - entries[pivot];
          if (fewer < 0 || (fewer === 0 && Math.abs(work[r]) > Math.abs(work[pivot]))) pivot = r;
        }
      stepOf[pivot] = step;
      this.#rowOf[step] = pivot;
      this.#diagonal[step] = work[pivot];
      for (let k = top; k < size; k++) {
        const r = reached[k];
        if (stepOf[r] < 0 && Math.abs(work[r]) > TINY) lower.push(r, work[r] / work[pivot]);
      }
      this.#lowerStart[step + 1] = lower.length;
      this.#upperStart[step + 1] = upper.length;
    }
    return undefined;
  }

  /** Solves the equations whose right sides are in `x`, by rows. `x` becomes the solution, by places. */
  solve(x: Float64Array): void {
    const size = this.#size;
    const [work, diagonal, rowOf, placeOf] = [
      this.#work,
      this.#diagonal,
      this.#rowOf,
      this.#placeOf,
    ];
    const [lower, upper] = [this.#lower, this.#upper];
    for (let step = 0; step < size; step++) {
      const value = x[rowOf[step]];
      work[step] = value;
      if (value === 0) continue;
      for (let q = this.#lowerStart[step]; q < this.#lowerStart[step + 1]; q++)
        x[lower.at[q]] -= value * lower.number[q];
    }
    for (let step = size - 1; step >= 0; step--) {
      if (work[step] === 0) continue;
      const value = (work[step] /= diagonal[step]);
      for (let q = this.#upperStart[step]; q < this.#upperStart[step + 1]; q++)
        work[upper.at[q]] -= value * upper.number[q];
    }
    for (let step = 0; step < size; step++) x[placeOf[step]] = work[step];
    const { at, number } = this.#corrections;
    let from = 0;
    for (const { place, pivot, end } of this.#exchanged) {
      const value = (x[place] /= pivot);
      if (value !== 0) for (let q = from; q < end; q++) x[at[q]] -= value * number[q];
      from = end;
    }
  }

  /** The same with the rows and the columns of the matrix exchanged. `x` is by places first, and by rows at the end. */
  solveTransposed(x: Float64Array): void {
    const size = this.#size;
    const [work, diagonal, rowOf, placeOf] = [
      this.#work,
      this.#diagonal,
      this.#rowOf,
      this.#placeOf,
    ];
    const [lower, upper] = [this.#lower, this.#upper];
    const { at, number } = this.#corrections;
    for (let k = this.#exchanged.length - 1; k >= 0; k--) {
      const { place, pivot, end } = this.#exchanged[k];
      let value = x[place];
      for (let q = k ? this.#exchanged[k - 1].end : 0; q < end; q++) value -= x[at[q]] * number[q];
      x[place] = value / pivot;
    }
    for (let step = 0; step < size; step++) {
      let value = x[placeOf[step]];
      for (let q = this.#upperStart[step]; q < this.#upperStart[step + 1]; q++)
        value -= work[upper.at[q]] * upper.number[q];
      work[step] = value / diagonal[step];
    }
    for (let step = 0; step < size; step++) x[rowOf[step]] = work[step];
    for (let step = size - 1; step >= 0; step--) {
      let value = x[rowOf[step]];
      for (let q = this.#lowerStart[step]; q < this.#lowerStart[step + 1]; q++)
        value -= x[lower.at[q]] * lower.number[q];
      x[rowOf[step]] = value;
    }
  }

  /** Puts another column in one place. `column` is the solution for its entries (solve). */
  exchange(place: number, column: Float64Array): void {
    for (let k = 0; k < this.#size; k++)
      if (k !== place && Math.abs(column[k]) > TINY) this.#corrections.push(k, column[k]);
    this.#exchanged.push({ place, pivot: column[place], end: this.#corrections.length });
  }
}

/** An order of elimination with few new entries. A column with one entry left comes first, then the column of a row with
 *  one entry left. The others follow, the emptiest one first. */
function ordered({ start, row }: Columns, chosen: Int32Array): Order {
  const size = chosen.length;
  const [inColumn, inRow] = [new Int32Array(size), new Int32Array(size)];
  for (let place = 0; place < size; place++) {
    const column = chosen[place];
    inColumn[place] = start[column + 1] - start[column];
    for (let k = start[column]; k < start[column + 1]; k++) inRow[row[k]]++;
  }
  // The places by rows.
  const rowStart = new Int32Array(size + 1);
  for (let r = 0; r < size; r++) rowStart[r + 1] = rowStart[r] + inRow[r];
  const filled = rowStart.slice();
  const placesIn = new Int32Array(rowStart[size]);
  for (let place = 0; place < size; place++)
    for (let k = start[chosen[place]]; k < start[chosen[place] + 1]; k++)
      placesIn[filled[row[k]]++] = place;

  const places = new Int32Array(size);
  const wanted = new Int32Array(size).fill(-1);
  const isTaken = new Uint8Array(size);
  let count = 0;
  const columnsWithOne: number[] = [];
  const rowsWithOne: number[] = [];
  const isRowTaken = new Uint8Array(size);
  const take = (place: number, r: number): void => {
    isTaken[place] = 1;
    isRowTaken[r] = 1;
    places[count++] = place;
    wanted[place] = r;
    for (let k = rowStart[r]; k < rowStart[r + 1]; k++)
      if (!isTaken[placesIn[k]] && --inColumn[placesIn[k]] === 1) columnsWithOne.push(placesIn[k]);
    for (let k = start[chosen[place]]; k < start[chosen[place] + 1]; k++)
      if (!isRowTaken[row[k]] && --inRow[row[k]] === 1) rowsWithOne.push(row[k]);
  };
  const openRowOf = (place: number): number => {
    for (let k = start[chosen[place]]; k < start[chosen[place] + 1]; k++)
      if (!isRowTaken[row[k]]) return row[k];
    return -1;
  };
  const openPlaceOf = (r: number): number => {
    for (let k = rowStart[r]; k < rowStart[r + 1]; k++)
      if (!isTaken[placesIn[k]]) return placesIn[k];
    return -1;
  };
  for (let k = 0; k < size; k++) {
    if (inColumn[k] === 1) columnsWithOne.push(k);
    if (inRow[k] === 1) rowsWithOne.push(k);
  }
  while (columnsWithOne.length || rowsWithOne.length) {
    const byColumn = columnsWithOne.pop();
    const byRow = byColumn === undefined ? rowsWithOne.pop()! : -1;
    const place = byColumn ?? (isRowTaken[byRow] ? -1 : openPlaceOf(byRow));
    if (place < 0 || isTaken[place]) continue;
    const r = byColumn === undefined ? byRow : openRowOf(place);
    if (r >= 0) take(place, r);
  }
  const others = Array.from(isTaken.keys()).filter((place) => !isTaken[place]);
  others.sort((a, b) => inColumn[a] - inColumn[b] || a - b);
  places.set(others, count);
  return { places, wanted, entries: inRow };
}
