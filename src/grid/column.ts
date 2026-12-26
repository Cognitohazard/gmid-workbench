// The values of one column of a table. Read them through these functions, because no other file
// depends on the form in which a column is stored.
//
// Pure and deterministic. Zero DOM imports.

/** A column of a table as it is stored: plain data, which the browser can store and send. */
export type Column = Float64Array;

/** The value of a column at one point. */
export const valueAt = (column: Column, i: number): number => column[i];

/** The values of a column at the points [from, to). They are not to be changed, because they are the
 *  stored ones. */
export const numbersOf = (column: Column, from = 0, to = lengthOf(column)): Float64Array =>
  from === 0 && to === column.length ? column : column.subarray(from, to);

/** The number of points of a column. */
export const lengthOf = (column: Column): number => column.length;
