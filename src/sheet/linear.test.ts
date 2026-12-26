// The normal form the wiring check counts constraints in: canonical spellings, the selector
// shape, and the rank count. Every expectation is worked by hand from the expression.

import { describe, it, expect } from 'vitest';
import {
  add,
  atomPoly,
  canon,
  isLinear,
  linearForm,
  mul,
  normalizeSrc,
  parseExpr,
  picked,
  rankOf,
  reducedBy,
  replaced,
  scale,
  selectorRoot,
  type Poly,
} from './linear';

// Every name an atom, except the expression constants, which a sheet's resolver also leaves alone.
const CONST_NAMES = new Set(['pi', 'k', 'q', 'T', 'eps']);
const plain = (n: string): Poly | undefined => (CONST_NAMES.has(n) ? undefined : atomPoly(n));
const form = (src: string): Poly => normalizeSrc(src, plain);
const poly = (o: Record<string, number>): Poly => new Map(Object.entries(o));

describe('the normal form', () => {
  it('spells p*r and r*p, and a - (b - c) and a + c - b, the same', () => {
    expect(canon(form('p*r'))).toBe(canon(form('r*p')));
    expect(canon(form('a - (b - c)'))).toBe(canon(form('a + c - b')));
    // (a + b)*c expands to a*c + b*c: two monomials, each a product of two atoms.
    expect(canon(form('(a + b)*c'))).toBe('1*a * c + 1*b * c');
  });

  it('folds constants and a division by a number, and reads a constant name as its value', () => {
    expect(canon(form('2*(x/4) + 3 - 1'))).toBe('2 + 0.5*x');
    expect(canon(form('pi - pi'))).toBe('0');
    // `q` is the electron charge, a constant, not an atom.
    expect(canon(form('q/q'))).toBe('1');
  });

  it('is linear only over plain atoms: a product of two atoms or a call is not', () => {
    expect(isLinear(form('VDD - V_out + 0.2'))).toBe(true);
    expect(isLinear(form('p_sign*(VDD - V_out)'))).toBe(false);
    expect(isLinear(form('VDD - abs(x)'))).toBe(false);
  });

  it('interns a non-linear value as one opaque atom, the same for p*r and r*p, and for its negative', () => {
    const a = linearForm(form('p*r'));
    const b = linearForm(form('r*p'));
    expect([...a.keys()]).toEqual([...b.keys()]);
    expect([...a.keys()][0].startsWith('~')).toBe(true);
    const neg = linearForm(form('-(r*p)'));
    expect([...neg.keys()]).toEqual([...a.keys()]);
    expect([...neg.values()]).toEqual([-1]);
  });

  it('keeps an opaque factor that spells a product whole, so its spelling stays canonical', () => {
    // 1/(a*c) is one factor whose own spelling holds a product; split on the product's ' * ' it
    // came apart into '1*c) * inv(1*a * x'.
    expect(canon(form('x/(a*c)'))).toBe('1*inv(1*a * c) * x');
    expect(canon(form('x/(c*a)'))).toBe(canon(form('x/(a*c)')));
    expect(canon(form('y*abs(a*b)'))).toBe(canon(form('abs(b*a)*y')));
  });

  it('reads an engineering literal as the number it is, as the engine does', () => {
    // 100m is 0.1, so VDD - 100m is a number subtracted from an atom: linear, nothing opaque.
    expect(canon(form('VDD - 100m'))).toBe('-0.1 + 1*VDD');
    expect(isLinear(form('VDD - 100m'))).toBe(true);
    expect(canon(form('100n*x'))).toBe(canon(form('1e-7*x')));
  });

  it('reads an expression the parser refuses as one opaque term', () => {
    expect(parseExpr('VDD - (')).toBeUndefined();
    expect(isLinear(form('VDD - ('))).toBe(false);
  });

  it("folds a constant call of any function the engine evaluates, through the engine's own table", () => {
    expect(canon(form('par(2, 2)'))).toBe('1');
    expect(canon(form('max(1, 3) + x'))).toBe('3 + 1*x');
    // A call the engine would refuse — par of one argument — stays a term.
    expect(isLinear(form('par(2)'))).toBe(false);
  });
});

// Every test below declares `s` (and nothing else) a selector.
const sel = (node: NonNullable<ReturnType<typeof parseExpr>>) =>
  selectorRoot(node, (n) => n === 's');

describe('the axis-sign selector shape', () => {
  it('tries both operands, so a bare name on the left does not hide the selector on the right', () => {
    expect(sel(parseExpr('V_x*s')!)?.name).toBe('s');
    expect(sel(parseExpr('V_x*s')!)?.inner).toEqual(parseExpr('V_x'));
    expect(sel(parseExpr('V_x*w')!)).toBeUndefined();
  });

  it('is a whole-expression product, on either side, under at most one minus', () => {
    expect(sel(parseExpr('s*(VDD - V_out)')!)?.name).toBe('s');
    expect(sel(parseExpr('(VDD - V_out)*s')!)?.name).toBe('s');
    expect(sel(parseExpr('-(s*(VDD - V_out))')!)?.sign).toBe(-1);
    expect(sel(parseExpr('-s*(VDD - V_out)')!)?.sign).toBe(-1);
  });

  it('is not a selector distributed over a sum', () => {
    expect(sel(parseExpr('s*VDD - s*V_out')!)).toBeUndefined();
    expect(sel(parseExpr('VDD - V_out')!)).toBeUndefined();
  });
});

describe('the product of two forms', () => {
  it('cancels what is equal, and is not formed past the number of terms allowed', () => {
    const [a, b] = [form('x + y'), form('x - y')];
    expect(canon(mul(a, b)!)).toBe('1*x * x + -1*y * y');
    expect(mul(a, b, 2)).toBeDefined();
    expect(mul(a, b, 1)).toBeUndefined();
  });
});

describe('a sum of which only rounding is left', () => {
  // 1/6800 has no exact value in a computer, and 6800 times it is a little off 1.
  const ohms = 6800;
  const current = scale(poly({ vdd: 1, a: -1 }), 1 / ohms);

  it('has no term, whatever the size of its parts', () => {
    expect(ohms * (1 / ohms)).not.toBe(1);
    expect(add(poly({ vdd: 1, a: -1 }), current, -ohms).size).toBe(0);
    for (const size of [1e-12, 1, 1e12]) {
      const parts = poly({ x: 0.1 * size });
      expect(add(add(parts, poly({ x: 0.2 * size })), poly({ x: 0.3 * size }), -1).size).toBe(0);
    }
  });

  it('keeps a small number that is not rounding', () => {
    // A current through 1 GΩ beside one through 1 Ω.
    expect(add(poly({ a: 1 }), poly({ b: 1e-15 }))).toEqual(poly({ a: 1, b: 1e-15 }));
    expect(add(poly({ a: 1 }), poly({ a: -1 + 1e-9 })).get('a')).toBeCloseTo(1e-9, 14);
  });

  it('is compared with the largest number that went into it, also after more steps', () => {
    // 1e6 + 1/3 - 1e6 leaves an error of about 1e-11 in the third.
    const third = add(add(poly({ x: 1e6 }), poly({ x: 1 / 3 })), poly({ x: 1e6 }), -1);
    expect(third.get('x')).not.toBe(1 / 3);
    const left = [
      add(third, poly({ x: 1 / 3 }), -1),
      add(scale(third, 3), poly({ x: 1 }), -1),
      add(mul(third, poly({ y: 1 }))!, mul(poly({ x: 1 / 3 }), poly({ y: 1 }))!, -1),
      add(
        replaced(poly({ z: 1 }), () => third),
        poly({ x: 1 / 3 }),
        -1,
      ),
      add(
        picked(third, () => 'z'),
        poly({ z: 1 / 3 }),
        -1,
      ),
    ];
    expect(left.map((form) => form.size)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('the size of a name', () => {
  it('is the name or its negative where its sign is known, and else a term of its own', () => {
    const size = (sign: 1 | -1): string => canon(normalizeSrc('abs(x)', plain, () => sign));
    expect([size(1), size(-1)]).toEqual(['1*x', '-1*x']);
    expect(canon(form('abs(x)'))).toBe('1*abs(1*x)');
  });
});

describe('the rank count', () => {
  it('counts p - q and 2p - 2q as one constraint', () => {
    expect(rankOf([poly({ p: 1, q: -1 }), poly({ p: 2, q: -2 })]).rank).toBe(1);
  });

  it('counts two levels that contradict — a row that reduces to a constant — as a constraint', () => {
    // a = 1 and a = 2: subtracting leaves 0 = 1, which is a constraint no value meets.
    const r = rankOf([poly({ a: 1, '': -1 }), poly({ a: 1, '': -2 })]);
    expect(r.rank).toBe(2);
    expect(r.independent).toEqual([0, 1]);
  });

  it('treats what rounding leaves of a cancellation as zero', () => {
    // 0.3x + 0.9y is three times 0.1x + 0.3y; eliminating it in floating point leaves about 1e-16.
    expect(rankOf([poly({ x: 0.1, y: 0.3 }), poly({ x: 0.3, y: 0.9 })]).rank).toBe(1);
  });

  it('takes no multiple of a row for what rounding leaves of its pivot', () => {
    const rows = [poly({ a: 1, b: 0.1 }), poly({ b: 1, c: 1 }), poly({ a: 3, b: 0.3 })];
    expect(rankOf(rows).sums).toEqual([{ row: 2, of: [0] }]);
  });

  it('leaves the same of two forms that the rows make equal, without what rounding leaves', () => {
    const rows = rankOf([poly({ x: 0.1, y: 0.3, z: -1 }), poly({ y: 1, w: -1 })]);
    const left = (form: Record<string, number>): string => canon(reducedBy(poly(form), rows));
    expect(left({ x: 0.1, w: 0.3 })).toBe(left({ z: 1 }));
    expect(left({ x: 0.3, y: 0.9, z: -3 })).toBe(canon(poly({})));
    expect(left({ x: 1 })).not.toBe(left({ z: 1 }));
  });

  it.each([3, 6, 9])('counts the currents of resistors that differ by %d decades', (decades) => {
    // The currents into all nodes add up to zero, so one balance follows from the others. With a node on ground,
    // none does.
    let seed = decades;
    const next = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let k = 0; k < 300; k++) {
      const nodes = 3 + (k % 18);
      const any = (): number => Math.floor(next() * nodes);
      const ends = Array.from({ length: 2 * nodes }, (_, i) =>
        i && i < nodes ? [i, Math.floor(next() * i)] : [any(), any()],
      );
      const rows = Array.from({ length: nodes }, (): Poly => new Map());
      for (const [a, b] of ends) {
        if (a === b) continue;
        const between = poly({ [a]: 1, [b]: -1 });
        const siemens = 10 ** (-decades * next());
        rows[a] = add(rows[a], between, siemens);
        rows[b] = add(rows[b], between, -siemens);
      }
      const order = rows.map((row) => [next(), row] as const).sort(([a], [b]) => a - b);
      const all = order.map(([, row]) => row);
      expect(rankOf(all).rank).toBe(nodes - 1);
      expect(rankOf([...all, poly({ 0: 1 })]).rank).toBe(nodes);
      // Without the last one, no balance follows from the others. A sum of two of them follows from these two.
      const rest = all.slice(0, -1);
      const of = [nodes - 3, nodes - 2];
      const sum = add(rest[of[0]], rest[of[1]]);
      expect(rankOf([...rest, sum]).sums).toEqual([{ row: nodes - 1, of }]);
    }
  });

  it('compares a coefficient with those of its own atom, because each has a unit of its own', () => {
    // A slew rate as a current over 1 pF, the current, and a statement that repeats the first one.
    const slew = poly({ SR: 1, I: -1e12 });
    expect(rankOf([poly({ I: 1, '': -2e-5 }), slew]).rank).toBe(2);
    expect(rankOf([slew, poly({ I: 1, '': -2e-5 })]).rank).toBe(2);
    expect(rankOf([slew, poly({ x: 1 }), poly({ SR: 1e-12, I: -1 })]).sums).toEqual([
      { row: 2, of: [0] },
    ]);
  });

  it('keeps the first maximal independent set in the order given', () => {
    const rows = [poly({ x: 1 }), poly({ x: 2 }), poly({ y: 1 }), poly({ x: 1, y: 1 })];
    expect(rankOf(rows)).toMatchObject({ rank: 2, independent: [0, 2] });
  });

  it('gives each other row as a sum of the independent ones that it needs', () => {
    // The last row is x + y, and z takes no part in it.
    const rows = [poly({ x: 1, y: -1 }), poly({ z: 1 }), poly({ y: 1 }), poly({ x: 1, y: 1 })];
    expect(rankOf(rows).sums).toEqual([{ row: 3, of: [0, 2] }]);
  });

  it('gives each independent row a pivot that the rows after it do not have', () => {
    // The constant is the largest number of each row, and no pivot.
    const rows = [poly({ x: 1, y: 1, '': -9 }), poly({ x: 1, y: -1, '': -5 })];
    const [first, second] = rankOf(rows).basis;
    expect([first.pivot, second.pivot]).toEqual(['x', 'y']);
    expect([...second.row]).toEqual([
      ['y', -2],
      ['', 4],
    ]);
    expect(rankOf([poly({ x: 1 }), poly({ x: 1, '': 1 })]).basis[1].pivot).toBe('');
  });
});
