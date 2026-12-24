// The line of a sheet that has the cursor. A click on a transistor, a node or a component puts its name
// there. Only one field of the page has the cursor, so there is one such line.

let insert: ((name: string) => void) | undefined;

/** Lets the line with the cursor take names, until the function that this gives back is called. */
export function holdLine(into: (name: string) => void): () => void {
  insert = into;
  return () => {
    if (insert === into) insert = undefined;
  };
}

/** Whether a line has the cursor. A press on a name must then leave the cursor there. */
export const isLineOpen = (): boolean => insert !== undefined;

/** Puts a name into the line with the cursor. False where no line has it. */
export function insertName(name: string): boolean {
  if (!insert) return false;
  insert(name);
  return true;
}
