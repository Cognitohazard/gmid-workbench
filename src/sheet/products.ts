// Products and quotients of named values, as Kirchhoff's current law combines the currents and the
// widths of transistors. A sum in a product stays one factor of it, so what two values share cancels in
// their quotient. The quotient then reads only what it depends on. Pure; zero DOM.

import { add, scale, type Poly } from './linear';

/** A number times powers of factors. A factor is a term, or a sum by its spelling. A zero has the number
 *  0 and no factors. */
export interface Product {
  readonly k: number;
  readonly of: ReadonlyMap<string, number>;
}

const NOTHING: Product = { k: 0, of: new Map() };
export const ONE: Product = { k: 1, of: new Map() };

export const negative = (a: Product): Product => ({ ...a, k: -a.k });

/** The product of terms. */
export const productOf = (terms: readonly string[], k = 1): Product => {
  const of = new Map<string, number>();
  for (const t of terms) of.set(t, (of.get(t) ?? 0) + 1);
  return { k, of };
};

/** a·b, or a/b with the power -1. */
export function times(a: Product, b: Product, power: 1 | -1 = 1): Product {
  if (!a.k || !b.k) return NOTHING;
  const k = power === 1 ? a.k * b.k : a.k / b.k;
  if (!b.of.size) return { k, of: a.of };
  if (!a.of.size && power === 1) return { k, of: b.of };
  const of = new Map(a.of);
  for (const [f, n] of b.of) {
    const sum = (of.get(f) ?? 0) + power * n;
    if (sum) of.set(f, sum);
    else of.delete(f);
  }
  return { k, of };
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

const spell = ({ of }: Product): string =>
  [...of]
    .sort(([x], [y]) => cmp(x, y))
    .map(([f, n]) => (n === 1 ? f : `${f}^${n}`))
    .join('*');

/** The part of what is added up below which a sum is what rounding leaves of zero. */
const ROUNDING = 1e-9;

/** The factors that all of some products share, each with its lowest power. */
function shared(terms: readonly Product[]): Product {
  const of = new Map<string, number>();
  for (const f of new Set(terms.flatMap((t) => [...t.of.keys()]))) {
    const least = Math.min(...terms.map((t) => t.of.get(f) ?? 0));
    if (least) of.set(f, least);
  }
  return { k: 1, of };
}

/** A value and its slope along each term that it reads. */
export interface Sloped {
  readonly value: number;
  readonly slopes: Poly;
}

/** The sums that stand in the products of one circuit. */
export class Sums {
  /** The products that a sum adds up, by its spelling. Each has plain terms alone. */
  private readonly parts = new Map<string, readonly Product[]>();

  /** The sum of some products as one product. Equal sums get one spelling, however they are made up. */
  of(terms: readonly Product[]): Product {
    const some = terms.filter((t) => t.k);
    if (some.length < 2) return some[0] ?? NOTHING;
    // Most sums add up plain numbers, which have no factors to compare.
    if (some.every((t) => !t.of.size)) {
      const [sum, size] = some.reduce(([s, n], { k }) => [s + k, n + Math.abs(k)], [0, 0]);
      return Math.abs(sum) > ROUNDING * size ? { k: sum, of: NOTHING.of } : NOTHING;
    }
    const common = shared(some);
    const alike = new Map<string, { sum: Product; size: number }>();
    for (const t of some.flatMap((x) => this.expanded(times(x, common, -1)))) {
      const key = spell(t);
      const { sum = NOTHING, size = 0 } = alike.get(key) ?? {};
      alike.set(key, { sum: { ...t, k: sum.k + t.k }, size: size + Math.abs(t.k) });
    }
    const left = [...alike]
      .filter(([, { sum, size }]) => Math.abs(sum.k) > ROUNDING * size)
      .sort(([x], [y]) => cmp(x, y))
      .map(([, { sum }]) => sum);
    if (!left.length) return NOTHING;
    // The sum is written with a plus sign where most of its terms have one.
    const plus = left.filter((t) => t.k > 0).length * 2 - left.length;
    const k = Math.abs(left[0].k) * (Math.sign(plus) || Math.sign(left[0].k));
    const own = times(shared(left), { k, of: new Map() });
    const parts = left.map((t) => times(t, own, -1));
    const all = times(common, own);
    if (parts.length === 1) return all;
    const name = `(${parts.map((t) => `${Number(t.k.toPrecision(12))}*${spell(t)}`).join(' + ')})`;
    if (!this.parts.has(name)) this.parts.set(name, parts);
    return times(all, productOf([name]));
  }

  /** The terms that a product reads. */
  termsOf({ of }: Product): Set<string> {
    return new Set(
      [...of.keys()].flatMap((f) => this.parts.get(f)?.flatMap((t) => [...t.of.keys()]) ?? [f]),
    );
  }

  /** Whether a product is positive wherever its terms are. */
  isPositive({ k, of }: Product): boolean {
    return k > 0 && ![...of.keys()].some((f) => this.parts.get(f)?.some((t) => t.k < 0));
  }

  /** The differences that all of some products are multiplied by, which can each be zero. A difference is
   *  a sum with parts of both signs: what it adds up, and what it takes away. */
  differences(terms: readonly Product[]): (readonly [readonly Product[], readonly Product[]])[] {
    // A plain number shares no factor with anything.
    if (terms.some((t) => !t.of.size)) return [];
    return [...shared(terms).of].flatMap(([f, n]) => {
      const parts = n > 0 ? (this.parts.get(f) ?? []) : [];
      const [plus, minus] = [parts.filter((t) => t.k > 0), parts.filter((t) => t.k < 0)];
      return plus.length && minus.length ? [[plus, minus] as const] : [];
    });
  }

  /** The value of a product where each term has a number, and its slope along each term. */
  slopesOf({ k, of }: Product, valueOf: (term: string) => number): Sloped {
    let value = k;
    let slopes = new Map<string, number>();
    for (const [f, n] of of) {
      const parts = this.parts.get(f)?.map((t) => this.slopesOf(t, valueOf));
      const own = parts
        ? {
            value: parts.reduce((v, t) => v + t.value, 0),
            slopes: parts.reduce<Poly>((all, t) => add(all, t.slopes), new Map()),
          }
        : { value: valueOf(f), slopes: new Map([[f, 1]]) };
      slopes = add(scale(slopes, own.value ** n), own.slopes, value * n * own.value ** (n - 1));
      value *= own.value ** n;
    }
    return { value, slopes };
  }

  /** A product as an expression, with each term by its name. */
  write({ k, of }: Product, nameOf: (term: string) => string): string {
    const factor = (f: string): string => {
      const parts = this.parts.get(f);
      if (!parts) return nameOf(f);
      const plus = parts.filter((t) => t.k > 0);
      const [first, ...rest] = [...plus, ...parts.filter((t) => t.k < 0)].map((t) =>
        this.write(t, nameOf),
      );
      const sum = rest.map((t) => (t.startsWith('-') ? ` - ${t.slice(1)}` : ` + ${t}`));
      return `(${first}${sum.join('')})`;
    };
    const powers = (sign: 1 | -1): string[] =>
      [...of]
        .sort(([x], [y]) => cmp(x, y))
        .flatMap(([f, n]) => new Array<string>(Math.max(sign * n, 0)).fill(factor(f)));
    const [over, under] = [powers(1), powers(-1)];
    const top = [...(Math.abs(k) === 1 && over.length ? [] : [Math.abs(k)]), ...over].join('*');
    const bottom = under.length > 1 ? `/(${under.join('*')})` : under.map((u) => `/${u}`).join('');
    return `${k < 0 ? '-' : ''}${top}${bottom}`;
  }

  /** A product with no sum below the line as products of plain terms, which add up to it. */
  private expanded({ k, of }: Product): Product[] {
    let out: Product[] = [{ k, of: new Map([...of].filter(([f]) => !this.parts.has(f))) }];
    for (const [f, n] of of)
      for (let i = 0; i < n && this.parts.has(f); i++)
        out = out.flatMap((t) => this.parts.get(f)!.map((p) => times(t, p)));
    return out;
  }
}
