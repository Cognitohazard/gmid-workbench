// A small normal form for sheet expressions, for the places that compare expressions by what they
// say rather than by how they are spelled: the voltages of the nodes (voltages.ts, forms.ts), whose
// statements are linear forms over params and device quantities.
//
// An expression becomes a polynomial over FACTORS: a factor is an atom the caller names (a param,
// a device quantity) or an opaque term (a function call, a quotient by something that is not a
// number). Products are expanded and constants folded, so `p*q` and `q*p`, or `a - (b - c)` and
// `a + c - b`, have one canonical spelling. This is limited normalization, not algebra: nothing is
// solved and no identity beyond expansion and folding is used. Pure; zero DOM.

import { CONSTANTS } from '../constants';
import { parse, scalarFunction, type ExprNode } from '../expr';
import { IDENTIFIER } from './types';

type Node = ExprNode;

/** A polynomial: each monomial's key mapped to its coefficient. The key is `''` for the constant,
 *  the factor itself for a monomial of one factor, and the sorted factors as a JSON list for a
 *  product — so a key is never taken apart by splitting a string, and an opaque factor that itself
 *  spells a product stays whole. */
export type Poly = Map<string, number>;

/** The factors a monomial key stands for (see Poly): no factor spelling starts with `[`. */
export const factorsOf = (key: string): string[] =>
  key === '' ? [] : key.startsWith('[') ? (JSON.parse(key) as string[]) : [key];

/** The key of a monomial with these factors. */
const keyOf = (factors: readonly string[]): string => {
  const sorted = [...factors].sort();
  return sorted.length <= 1 ? (sorted[0] ?? '') : JSON.stringify(sorted);
};

/** How the normal form reads one identifier: as a polynomial (an atom, a number, or an alias the
 *  caller expanded), or undefined for a name the caller does not know — which is then an
 *  expression constant where it names one (a sheet's own names shadow the constants, as they do
 *  in evaluation) and an opaque unresolved term otherwise. */
export type Resolver = (name: string) => Poly | undefined;

// Parses by source string. A parse is read-only to every reader here (normalize and selectorRoot
// only walk it), so one per distinct source is shared; the sources are a document's own
// expressions, a small author-fixed set.
const PARSE_CACHE = new Map<string, Node | null>();

/** Parse an expression as the engine does — an engineering-notation literal (`100m`) is a number —
 *  or undefined where the parser refuses it. */
export function parseExpr(src: string): Node | undefined {
  let node = PARSE_CACHE.get(src);
  if (node === undefined) {
    try {
      node = parse(src);
    } catch {
      node = null;
    }
    PARSE_CACHE.set(src, node);
  }
  return node ?? undefined;
}

/** A factor that names an atom the caller resolved — an identifier — rather than an opaque term. */
const PLAIN_FACTOR = IDENTIFIER;

/** A number at twelve significant digits, as a canonical spelling or a message shows it. */
export const shown = (c: number): string => String(Number(c.toPrecision(12)));

export const constPoly = (c: number): Poly => new Map(c === 0 ? [] : [['', c]]);
export const atomPoly = (name: string): Poly => new Map([[name, 1]]);

/** A coefficient below this part of the largest number that went into it is what rounding leaves of zero. Each
 *  operation leaves about 1e-16 of its largest number. */
const ROUNDING = 1e-13;

/**
 * The largest number that went into a coefficient, for each one that is smaller than that. In a computer, 6800 times
 * 1/6800 is not exactly 1. If the rest of 1e-16 stayed, it would read as an equation that the sheet does not have.
 * Its size alone does not show that it is only rounding, because two resistances can differ by a factor of a million.
 * So it is compared with the numbers that it was made from. A copy that is made by hand loses them, and `picked`
 * keeps them.
 */
const LARGEST = new WeakMap<Poly, ReadonlyMap<string, number>>();

/** The largest number that went into the coefficient `c` of a monomial. */
const largestOf = (p: Poly, m: string, c: number): number => LARGEST.get(p)?.get(m) ?? Math.abs(c);

/** A polynomial that is added up. */
class Total {
  readonly #sum: Poly;
  readonly #largest: Map<string, number>;

  constructor(from?: Poly) {
    this.#sum = new Map(from);
    this.#largest = new Map(from && LARGEST.get(from));
  }

  /** Adds `c` to the coefficient of `m`. `largest` is the largest number that went into `c`. */
  add(m: string, c: number, largest: number): void {
    const was = this.#sum.get(m) ?? 0;
    const size = Math.max(this.#largest.get(m) ?? Math.abs(was), largest);
    const v = was + c;
    if (Math.abs(v) <= ROUNDING * size) {
      this.#sum.delete(m);
      this.#largest.delete(m);
      return;
    }
    this.#sum.set(m, v);
    if (Math.abs(v) < size) this.#largest.set(m, size);
    else this.#largest.delete(m);
  }

  get poly(): Poly {
    if (this.#largest.size) LARGEST.set(this.#sum, this.#largest);
    return this.#sum;
  }
}

/** The polynomial a + k·b, without each monomial that cancels to zero. */
export function add(a: Poly, b: Poly, k = 1): Poly {
  const out = new Total(a);
  for (const [m, c] of b) out.add(m, k * c, Math.abs(k) * largestOf(b, m, c));
  return out.poly;
}

/** The monomials of a polynomial that `nameOf` gives a name, by these names. */
export function picked(p: Poly, nameOf: (m: string) => string | undefined): Poly {
  const out = new Total();
  for (const [m, c] of p) {
    const name = nameOf(m);
    if (name !== undefined) out.add(name, c, largestOf(p, m, c));
  }
  return out.poly;
}

/** The polynomial k·a. */
export const scale = (a: Poly, k: number): Poly => add(new Map(), a, k);

/** Past this many monomials a product in an expression is not expanded further: it becomes one opaque
 *  term. */
const MAX_MONOMIALS = 64;

/** The polynomial a·b, or undefined where it has more than `most` monomials. */
export function mul(a: Poly, b: Poly, most = MAX_MONOMIALS): Poly | undefined {
  const out = new Total();
  for (const [ma, ca] of a)
    for (const [mb, cb] of b)
      out.add(
        keyOf([...factorsOf(ma), ...factorsOf(mb)]),
        ca * cb,
        largestOf(a, ma, ca) * largestOf(b, mb, cb),
      );
  return out.poly.size > most ? undefined : out.poly;
}

/** `form` with each factor that `by` gives a value for replaced by it. A product with too many terms
 *  stays as it is. */
export function replaced(form: Poly, by: (factor: string) => Poly | undefined): Poly {
  const out = new Total();
  for (const [key, c] of form) {
    const largest = largestOf(form, key, c);
    const values = factorsOf(key).map(by);
    const product = values.some((v) => v)
      ? factorsOf(key).reduce<Poly | undefined>(
          (p, f, i) => p && mul(p, values[i] ?? atomPoly(f)),
          constPoly(1),
        )
      : undefined;
    if (!product) out.add(key, c, largest);
    else for (const [m, k] of product) out.add(m, c * k, largest * largestOf(product, m, k));
  }
  return out.poly;
}

/** The constant a polynomial is, or undefined when it carries any other monomial. */
export function constantOf(p: Poly): number | undefined {
  if (p.size === 0) return 0;
  return p.size === 1 && p.has('') ? (p.get('') as number) : undefined;
}

/** The canonical spelling of a polynomial: its monomials in sorted order with their coefficients
 *  at twelve significant digits, so a rounding difference in the last place spells the same. */
export function canon(p: Poly): string {
  const terms = [...p]
    .filter(([, c]) => Number(c.toPrecision(12)) !== 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([m, c]) => (m === '' ? shown(c) : `${shown(c)}*${factorsOf(m).join(' * ')}`));
  return terms.length ? terms.join(' + ') : '0';
}

/** A polynomial as one opaque factor. */
const opaque = (tag: string, ...parts: Poly[]): Poly =>
  atomPoly(`${tag}(${parts.map(canon).join(', ')})`);

/** Functions whose arguments may be written in any order. */
const SYMMETRIC: ReadonlySet<string> = new Set(['min', 'max', 'par']);

/** The polynomial `node` stands for, reading each identifier through `resolve`. `signOf` gives the sign
 *  that a name always has, so that its size is the name or its negative. */
export function normalize(
  node: Node,
  resolve: Resolver,
  signOf?: (name: string) => 1 | -1 | undefined,
): Poly {
  switch (node.type) {
    case 'Literal':
      if (typeof node.value === 'number') return constPoly(node.value);
      if (typeof node.value === 'boolean') return constPoly(node.value ? 1 : 0);
      return atomPoly(`lit(${node.raw})`);
    case 'Identifier':
      return (
        resolve(node.name) ??
        (Object.prototype.hasOwnProperty.call(CONSTANTS, node.name)
          ? constPoly(CONSTANTS[node.name])
          : atomPoly(`unresolved(${node.name})`))
      );
    case 'UnaryExpression': {
      const a = normalize(node.argument, resolve, signOf);
      if (node.operator === '-') return scale(a, -1);
      if (node.operator === '+') return a;
      return opaque(`op${node.operator}`, a);
    }
    case 'BinaryExpression': {
      const a = normalize(node.left, resolve, signOf);
      const b = normalize(node.right, resolve, signOf);
      const ca = constantOf(a);
      const cb = constantOf(b);
      switch (node.operator) {
        case '+':
          return add(a, b);
        case '-':
          return add(a, b, -1);
        case '*':
          return mul(a, b) ?? opaque('mul', a, b);
        case '/':
          if (cb !== undefined && cb !== 0) return scale(a, 1 / cb);
          return mul(a, opaque('inv', b)) ?? opaque('div', a, b);
        case '^': {
          if (ca !== undefined && cb !== undefined) return constPoly(Math.pow(ca, cb));
          if (cb !== undefined && Number.isInteger(cb) && cb >= 0 && cb <= 4) {
            let out: Poly | undefined = constPoly(1);
            for (let i = 0; i < cb && out; i++) out = mul(out, a);
            if (out) return out;
          }
          return opaque('pow', a, b);
        }
        default:
          return opaque(`op${node.operator}`, a, b);
      }
    }
    case 'ConditionalExpression':
      return opaque(
        'cond',
        normalize(node.test, resolve, signOf),
        normalize(node.consequent, resolve, signOf),
        normalize(node.alternate, resolve, signOf),
      );
    case 'CallExpression': {
      const fn = node.callee.type === 'Identifier' ? node.callee.name : '?';
      const [of] = node.arguments;
      const sign = fn === 'abs' && of?.type === 'Identifier' ? signOf?.(of.name) : undefined;
      if (sign) return scale(normalize(of, resolve), sign);
      const args = node.arguments.map((a) => normalize(a, resolve, signOf));
      const consts = args.map(constantOf);
      // A call of a function the engine evaluates, on constant arguments, is the number it returns.
      const fold = scalarFunction(fn);
      if (fold && consts.every((c) => c !== undefined)) {
        const v = fold(...(consts as number[]));
        if (Number.isFinite(v)) return constPoly(v);
      }
      const parts = args.map(canon);
      if (SYMMETRIC.has(fn)) parts.sort();
      return atomPoly(`${fn}(${parts.join(', ')})`);
    }
    default:
      return atomPoly(`?(${JSON.stringify(node)})`);
  }
}

/** The polynomial an expression stands for (see normalize), or one opaque factor spelling the source
 *  when the parser refuses it. */
export function normalizeSrc(
  src: string,
  resolve: Resolver,
  signOf?: (name: string) => 1 | -1 | undefined,
): Poly {
  const node = parseExpr(src);
  return node ? normalize(node, resolve, signOf) : atomPoly(`src(${src.replace(/\s+/g, '')})`);
}

/** Whether a polynomial is linear in atoms the caller resolved: every monomial is the constant or
 *  one plain factor. */
export function isLinear(p: Poly): boolean {
  for (const m of p.keys()) if (m !== '' && !PLAIN_FACTOR.test(m)) return false;
  return true;
}

/**
 * A linear form for the rank count: `p` itself where it is linear in plain atoms; anything else is
 * ONE opaque atom, interned by its canonical spelling, so two relations written as the same
 * non-linear value share one unknown — and a value and its negative share it with opposite signs,
 * the spelling taken with its first monomial positive. Opaque atoms are spelled with a leading `~`
 * so a caller can tell them from plain ones. The form of a linear form is itself.
 */
export function linearForm(p: Poly): Poly {
  if (isLinear(p) || hasOpaque(p)) return p;
  const first = [...p.keys()].sort()[0];
  const k = first !== undefined && (p.get(first) as number) < 0 ? -1 : 1;
  return new Map([[`~(${canon(scale(p, k))})`, k]]);
}

/** Whether a linear form carries an opaque atom (see linearForm). */
export const hasOpaque = (p: Poly): boolean => [...p.keys()].some((m) => m.startsWith('~'));

/**
 * The root shape a declared axis-sign selector is read in: `sel * (E)` or `(E) * sel`, optionally
 * under one unary minus (`-(sel * E)` or `-sel * E`). `isSelector` says which names are declared
 * selectors; both operands are tried, so `V_x * p_sign` finds `p_sign` although `V_x` is an
 * identifier too. Returns the selector's name, the expression it multiplies, and the sign the minus
 * contributes; undefined for any other shape.
 */
export function selectorRoot(
  node: Node,
  isSelector: (name: string) => boolean,
): { name: string; inner: Node; sign: 1 | -1 } | undefined {
  let outer: 1 | -1 = 1;
  let n = node;
  if (n.type === 'UnaryExpression' && n.operator === '-') {
    outer = -1;
    n = n.argument;
  }
  if (n.type !== 'BinaryExpression' || n.operator !== '*') return undefined;
  /** The selector an operand names, with the sign a minus of its own adds — only where the whole
   *  expression carries none, so at most one minus is read. */
  const named = (x: Node): { name: string; sign: 1 | -1 } | undefined => {
    if (x.type === 'Identifier' && isSelector(x.name)) return { name: x.name, sign: outer };
    if (
      outer === 1 &&
      x.type === 'UnaryExpression' &&
      x.operator === '-' &&
      x.argument.type === 'Identifier' &&
      isSelector(x.argument.name)
    )
      return { name: x.argument.name, sign: -1 };
    return undefined;
  };
  const left = named(n.left);
  if (left) return { ...left, inner: n.right };
  const right = named(n.right);
  if (right) return { ...right, inner: n.left };
  return undefined;
}

/** The size below which what is left of a sum is rounding and no term, relative to its largest summand. */
const RANK_TOL = 1e-9;

/** The rank of a list of linear forms (rankOf). */
export interface Rank {
  readonly rank: number;
  /** The rows that raised it, by index: the first maximal independent set in the order of the list. */
  readonly independent: number[];
  /** What is left of each independent row without the pivots of the rows before it, with a pivot of its
   *  own. The pivot is the constant only where no atom is left. */
  readonly basis: readonly { readonly pivot: string; readonly row: Poly }[];
  /** Each other row, with the independent rows that it is a sum of, all by index. */
  readonly sums: { readonly row: number; readonly of: readonly number[] }[];
}

/**
 * The rank of a list of linear forms, by elimination in the order given. The constant term is a column
 * like any atom, so a row that reduces to a nonzero constant (two levels that contradict) counts. A
 * coefficient is zero where rounding alone is left of what was added up for it. It is not compared with
 * the others of its row, because their units can differ: an equation that divides a current by a
 * capacitance of 1 pF has 1 beside 1e12.
 */
export function rankOf(rows: readonly Poly[]): Rank {
  const basis: {
    readonly pivot: string;
    readonly row: Tally<string>;
    readonly from: Tally<number>;
  }[] = [];
  const independent: number[] = [];
  const sums: { row: number; of: number[] }[] = [];
  rows.forEach((original, i) => {
    const row: Tally<string> = new Map();
    addTo(row, tallyOf(original));
    // The rows of the list that it is a sum of, with their factors.
    const from: Tally<number> = new Map();
    for (const b of basis) {
      const c = row.get(b.pivot)?.c;
      if (c === undefined) continue;
      const k = -c / b.row.get(b.pivot)!.c;
      addTo(row, b.row, k);
      row.delete(b.pivot);
      addTo(from, b.from, k);
    }
    if (row.size === 0) {
      sums.push({ row: i, of: [...from.keys()].sort((a, b) => a - b) });
      return;
    }
    let pivot = '';
    let best = 0;
    for (const [m, { c }] of row)
      if (m !== '' && (Math.abs(c) > best || (Math.abs(c) === best && m < pivot))) {
        best = Math.abs(c);
        pivot = m;
      }
    addTo(from, new Map([[i, { c: 1, size: 1 }]]));
    basis.push({ pivot, row, from });
    independent.push(i);
  });
  return {
    rank: basis.length,
    independent,
    basis: basis.map(({ pivot, row }) => ({ pivot, row: polyOf(row) })),
    sums,
  };
}

/** What is left of a form where each row of `basis` (rankOf) is zero. Two forms that the rows make equal
 *  leave the same. */
export function reducedBy(form: Poly, { basis }: Pick<Rank, 'basis'>): Poly {
  const left = tallyOf(form);
  // A row has no pivot of the rows before it, so each pivot that goes stays out.
  for (const { pivot, row } of basis) {
    const c = left.get(pivot)?.c;
    if (c !== undefined) addTo(left, tallyOf(row), -c / row.get(pivot)!);
  }
  return polyOf(left);
}

/** Sums by key, each with the size of its largest summand. */
type Tally<K> = Map<K, { readonly c: number; readonly size: number }>;

const tallyOf = (of: Poly): Tally<string> =>
  new Map([...of].map(([m, c]) => [m, { c, size: largestOf(of, m, c) }]));

const polyOf = (sums: Tally<string>): Poly => {
  const out = new Total();
  for (const [m, { c, size }] of sums) out.add(m, c, size);
  return out.poly;
};

/** Adds `k` times `b` to `a`, and leaves out each sum of which only rounding is left. */
function addTo<K>(a: Tally<K>, b: Tally<K>, k = 1): void {
  for (const [m, by] of b) {
    const was = a.get(m);
    const c = (was?.c ?? 0) + k * by.c;
    const size = Math.max(was?.size ?? 0, Math.abs(k) * by.size);
    if (Math.abs(c) > RANK_TOL * size) a.set(m, { c, size });
    else a.delete(m);
  }
}
