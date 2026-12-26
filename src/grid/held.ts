// What the calculations keep of the tables: the parts that they read, and what they worked out from them.
// Everything here can be read or calculated again. So one list with one limit holds it all, and what was
// used longest ago goes first.
//
// The list doesn't keep a table in memory. Where nothing else uses a table, all that is kept of it goes with
// it.

/** Something that is kept, and how to let go of it. Its owner holds it. */
export class Held {
  /** Its size. */
  bytes = 0;
  /** The place of its last use among all uses. */
  lastUse = 0;
  constructor(readonly drop: () => void) {}

  use(): void {
    this.lastUse = ++uses;
  }

  /** Counts `bytes` more for it, and makes room for them. That can drop this one too. */
  grow(bytes: number): void {
    if (this.bytes === 0 && bytes > 0) list.add(new WeakRef(this));
    this.bytes += bytes;
    this.use();
    sum += bytes;
    if (sum > most) makeRoom();
  }
}

const list = new Set<WeakRef<Held>>();
let uses = 0;
/** The bytes of all that is in the list. It also counts what left the memory with its table since the last
 *  count. */
let sum = 0;
/** The limit, 512 MB where nobody sets one. */
let most = 2 ** 29;
/** How much of the limit is left in use when it is reached, so that the next read doesn't reach it again. */
const LEFT = 0.75;

function makeRoom(): void {
  const all = [...list].flatMap((ref) => {
    const held = ref.deref();
    if (held) return [{ ref, held }];
    list.delete(ref);
    return [];
  });
  sum = all.reduce((n, { held }) => n + held.bytes, 0);
  if (sum <= most) return;
  all.sort((a, b) => a.held.lastUse - b.held.lastUse);
  for (const { ref, held } of all) {
    if (sum <= LEFT * most) return;
    list.delete(ref);
    sum -= held.bytes;
    held.bytes = 0;
    held.drop();
  }
}

/** Sets how much all calculations together keep of the tables [bytes]. A smaller limit costs time and changes no
 *  result. */
export function keepAtMost(bytes: number): void {
  most = bytes;
  makeRoom();
}

/** How much is kept now [bytes]. */
export function bytesKept(): number {
  return [...list].reduce((n, ref) => n + (ref.deref()?.bytes ?? 0), 0);
}
