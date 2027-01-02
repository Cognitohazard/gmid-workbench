// The equations of a sheet at one point, as straight lines of values (lines.ts). Its unknowns are those of the common
// search (conditions.ts), while each of them lies in a range. What can't be written is left out, and then more fits and
// never less. Pure; zero DOM.

import { CONSTANTS } from '../../constants';
import { derivedForm, metaScalars, tableHolds, widthPower } from '../../derive';
import { parse, type ExprNode } from '../../expr';
import { printExpr } from '../../expr/print';
import { BASE_KEYS } from '../../namespace';
import { isSignedByCgs } from '../../smallsignal/terms';
import type { Equation, Side } from '../conditions';
import type { Ranges } from '../divide';
import { NoValue, NotWritten, VOLTAGES, type Device, type Reading } from '../devicespan';
import type { Summand } from '../graph';
import { factorsOf, keyOf, type Poly } from '../linear';
import { NoSpan, type Range, type Tilted } from '../span';
import type { Logs, SaidAt, Unknowns } from '../unknowns';
import {
  absOf,
  Amount,
  anyIn,
  atanOf,
  expOf,
  inverseOf,
  lnOf,
  mostOf,
  numberOf,
  powerOf,
  productOf,
  sumOf,
  type OfDevice,
} from './amounts';
import { Empty, numberLine, plusLine, timesLine, type Line, type Lines } from './lines';

/** What the table points of one transistor give together (mix.ts). */
export interface Mixed {
  /** The logarithm of its current for each metre of width. */
  readonly density: Line;
  /** The logarithm of a sum of its conductances or capacitances, divided by its current. Or a quantity that its width
   *  doesn't change, such as a voltage, by itself. Undefined where its table gives none. */
  readonly of: (names: ReadonlyMap<string, number>) => Line | undefined;
}

/** Gives what the points of a transistor give together, from the range of its density. Undefined where they give nothing,
 *  for example at a V_DS of 0 V. */
export type MixOf = (dev: Device, density: Range) => Mixed | undefined;

const ANY: Range = [-Infinity, Infinity];

export class Writer {
  readonly #known = new Map<string, Amount>();
  readonly #quantities = new Map<string, Amount>();
  readonly #mixes = new Map<string, Mixed | undefined>();
  readonly #reading: Reading;

  constructor(
    readonly lines: Lines,
    readonly unknowns: Unknowns,
    { low, high }: Ranges,
    readonly mixOf: MixOf,
    /** Whether the lines hold for the tables with their error, and past the ends of them. */
    readonly isProof = false,
  ) {
    // An expression can read what no condition reads.
    this.#reading = { ...unknowns.reading(low, high), isBeside: true };
  }

  /** Writes each condition. */
  equations(all: readonly Equation[]): void {
    all.forEach((equation, i) => this.lines.write(`equation ${i}`, () => this.#equation(equation)));
  }

  /** Forgets each quantity that is an expression of one line, because more is known of the line now. */
  forget(): void {
    for (const all of [this.#known, this.#quantities])
      for (const [id, { known }] of all) if (known.of) all.delete(id);
  }

  #equation(equation: Equation): void {
    if ('densities' in equation) {
      const [left, right] = [equation.densities, equation.are];
      const all = left.map(([dev, power]) => timesLine(this.#densityOf(dev), power));
      this.lines.equal(
        plusLine(
          all.reduce((a, b) => plusLine(a, b)),
          this.#lnOf(right),
          -1,
        ),
      );
    } else if ('dev' in equation)
      this.#equal([this.quantity(equation.dev, equation.quantity)], this.#monomials(equation.is));
    else if ('sum' in equation) this.#equal(this.#products(equation.sum), []);
    else {
      const [left, right] = equation.sides.map((side) => this.#side(side));
      this.#equal([left], [right]);
    }
  }

  /** Says that two sums are equal. */
  #equal(left: readonly Amount[], right: readonly Amount[]): void {
    const all = [...left, ...right.map((a) => a.times(-1))].filter(
      ({ range }) => range[0] || range[1],
    );
    const [ups, downs] = [1, -1].map((way) =>
      all.filter(({ sign }) => sign === way).map((a) => a.times(way)),
    );
    if (!all.length) return;
    // Quantities of one sign are zero together only where each of them is, for example at the end of a range.
    const isMixed = ups.length > 0 && downs.length > 0 && ups.length + downs.length === all.length;
    if (!isMixed || all.every((a) => a.isStraight)) {
      const sum = all.map((a) => a.own()).reduce((a, b) => plusLine(a, b), numberLine(0));
      // A sum of currents is divided by the largest one.
      const size = Math.max(...all.flatMap(({ range }) => range.map(Math.abs)));
      this.lines.equal(timesLine(sum, 1 / size));
      return;
    }
    const [a, b] = [ups, downs].map((of) => this.#sum(of).ln());
    this.lines.equal(plusLine(a, b, -1));
  }

  #side(side: Side): Amount {
    if ('id' in side) return this.unknown(side.id);
    if ('form' in side) return this.form(side.form);
    const value = this.expression(side.said);
    return side.times === undefined
      ? value
      : productOf(this.lines, this.unknown(side.times), value);
  }

  #sum(all: readonly Amount[]): Amount {
    return sumOf(this.lines, all, (of) => this.#joined(of));
  }

  /** A sum of products of unknowns. */
  form(form: Poly): Amount {
    return this.#sum(this.#products(form));
  }
  /** The parts of a sum of products. What one unknown multiplies together is one part, so that the unknown counts one
   *  time. An example is a current that two transistors share by a ratio. */
  #products(form: Poly): Amount[] {
    const counts = new Map<string, number>();
    for (const m of form.keys())
      for (const id of new Set(m === '' ? [] : factorsOf(m)))
        counts.set(id, (counts.get(id) ?? 0) + 1);
    const [id, most] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 1]);
    if (most < 2) return this.#monomials(form);
    const [own, others]: [Map<string, number>, Map<string, number>] = [new Map(), new Map()];
    for (const [m, times] of form) {
      const all = m === '' ? [] : factorsOf(m);
      const at = all.indexOf(id);
      if (at < 0) others.set(m, times);
      else own.set(keyOf(all.filter((_, i) => i !== at)), times);
    }
    const shared = productOf(this.lines, this.unknown(id), this.#sum(this.#products(own)));
    return [shared, ...this.#products(others)];
  }
  #monomials(form: Poly): Amount[] {
    return [...form].map(([m, times]) =>
      (m === '' ? [] : factorsOf(m))
        .map((id) => this.unknown(id))
        .reduce((a, b) => productOf(this.lines, a, b), numberOf(this.lines, 1))
        .times(times),
    );
  }

  /** A product of powers as the line of its logarithm. */
  #lnOf({ k, of }: Logs): Line {
    return [...of].reduce((all, [id, n]) => plusLine(all, this.unknown(id).ln(), n), numberLine(k));
  }

  /** The range of a quantity over the ranges of the values to find. */
  #rangeOf(read: (r: Reading) => Tilted): Range {
    try {
      const { value } = read(this.#reading);
      return value.some(Number.isNaN) ? ANY : value;
    } catch (e) {
      if (e instanceof NoValue) throw new Empty();
      if (e instanceof NoSpan || e instanceof NotWritten) return ANY;
      throw e;
    }
  }

  /** An unknown as a relation names it. */
  unknown(id: string): Amount {
    const { id: own, sign } = this.unknowns.ofHalf(id);
    let at = this.#known.get(own);
    if (!at) this.#known.set(own, (at = this.#make(own)));
    return sign < 0 ? at.times(-1) : at;
  }

  #make(id: string): Amount {
    const { lines, unknowns } = this;
    const by = unknowns.standsFor(id);
    if ('number' in by) return numberOf(lines, by.number);
    const read = (r: Reading): Tilted => unknowns.read(id, r);
    if ('place' in by) {
      const range = this.#rangeOf(read);
      if (!by.isLog) return new Amount(lines, { range, own: lines.value(range) });
      const ln = lines.value(unknowns.ln(id, this.#reading).value);
      return new Amount(lines, { range, ln });
    }
    return this.#from(id, by).inside(this.#rangeAsRead(read));
  }

  /** What the tables as they are leave a quantity. This says nothing in a proof, because its lines take in more. */
  #rangeAsRead(read: (r: Reading) => Tilted): Range {
    return this.isProof ? ANY : this.#rangeOf(read);
  }

  #from(
    id: string,
    by: Exclude<ReturnType<Unknowns['standsFor']>, { number: number } | { place: number }>,
  ): Amount {
    if ('sum' in by) return this.form(by.sum);
    if ('form' in by) return this.form(by.form);
    if ('said' in by) return this.expression(by.said);
    if ('capacitance' in by)
      return this.#sum(
        this.unknowns.capacitanceParts(by.capacitance).flatMap((part) => this.#charge(part)),
      );
    if ('product' in by)
      return new Amount(this.lines, { range: [0, Infinity], ln: this.#lnOf(by.product) });
    if ('quantity' in by) return this.quantity(by.dev, by.quantity);
    // The width follows from a quantity that is known.
    const { dev, widthBy } = by;
    const known = this.unknown(`d:${dev.path}${widthBy}`);
    const power = widthPower(widthBy)!;
    const column = this.#mixed(dev)?.of(new Map([[widthBy, Math.sign(known.range[0])]]));
    if (!column || power !== 1) throw new NotWritten(`${id} follows from ${widthBy}`);
    const perWidth = plusLine(column, this.#densityOf(dev));
    return new Amount(this.lines, { range: [0, Infinity], ln: plusLine(known.ln(), perWidth, -1) });
  }

  #charge({ said, charge }: Summand): Amount[] {
    if (!charge) return [this.expression(said)];
    const read = (name: string): Amount => this.unknown(said.binds[name]);
    return charge.terms.map(([name, times]) => {
      if (!isSignedByCgs(name)) return absOf(this.lines, read(name)).times(times);
      const { sign } = read('cgs');
      if (!sign) throw new NotWritten('the sign of cgs is not known');
      return read(name).times(times * sign);
    });
  }

  /** What is mixed from the table points of a transistor. */
  #mixed(dev: Device): Mixed | undefined {
    if (!this.#mixes.has(dev.path)) {
      const isMixed = !dev.either && dev.volts.some((form) => form.size > (form.has('') ? 1 : 0));
      const range = isMixed ? this.#densityOver(dev) : undefined;
      this.#mixes.set(dev.path, range && range[1] > -Infinity ? this.mixOf(dev, range) : undefined);
    }
    return this.#mixes.get(dev.path);
  }

  /** The range of ln(I/W) of a transistor inside its table. */
  #densityOver(dev: Device): Range {
    const { spans } = this.unknowns;
    const read = (r: Reading): Tilted => spans.lnCurrent(dev, r);
    if (!this.isProof) return this.#rangeOf(read);
    const error = dev.at.errorOver('id', dev.at.whereKnown(spans.volts(dev, this.#reading)));
    try {
      const [low, high] = this.#rangeOf(read);
      return error === undefined ? ANY : [low - error, high + error];
    } catch (e) {
      // It can still be past an end of its table.
      if (e instanceof Empty) return ANY;
      throw e;
    }
  }

  /** The logarithm of the current of a transistor for each metre of its width. */
  #densityOf(dev: Device): Line {
    return this.#mixed(dev)?.density ?? this.#perWidth(dev, 'id').ln();
  }

  /** A quantity of a transistor that isn't mixed, at a width of 1 m. Its voltages give the range of it alone. */
  #perWidth(dev: Device, name: string): Amount {
    const key = `${dev.path}${name} for a width`;
    let at = this.#quantities.get(key);
    if (!at) {
      const all = this.#atTableWidth(dev, name);
      const by = 1 / dev.W0 ** (widthPower(name) ?? 0);
      const range: Range = [all[0] * by, all[1] * by];
      this.#quantities.set(key, (at = anyIn(this.lines, range, `${dev.path}${name} has no end`)));
    }
    return at;
  }

  #atTableWidth(dev: Device, name: string): Range {
    const { spans } = this.unknowns;
    const read = (r: Reading): Tilted => spans.atTableWidth(dev, name, r);
    if (!this.isProof) return this.#rangeOf(read);
    const isColumn = !dev.either && dev.table.grid.quantities.has(name);
    const error = isColumn ? dev.at.errorOver(name, spans.volts(dev, this.#reading)) : undefined;
    if (error === undefined) return ANY;
    const [low, high] = this.#rangeOf(read);
    return [low * Math.exp(-error), high * Math.exp(error)];
  }

  /** The current of a transistor as the other relations give it, or as its table does. */
  #current(dev: Device): Amount {
    const id = `d:${dev.path}id`;
    return this.unknowns.isGiven(id)
      ? absOf(this.lines, this.unknown(id))
      : this.quantity(dev, 'id');
  }

  /** Some quantities of a transistor that grow with its width, each times a number, together. */
  #joined({ path, of }: OfDevice): Amount | undefined {
    const dev = this.unknowns.device(path);
    const line = this.#mixed(dev)?.of(of);
    if (!line) return undefined;
    const ln = plusLine(line, this.#current(dev).ln());
    return new Amount(this.lines, { range: [0, Infinity], ln, device: { path, of } });
  }

  /** A quantity of a transistor at its size. */
  quantity(dev: Device, name: string): Amount {
    const key = `${dev.path}${name}`;
    let at = this.#quantities.get(key);
    if (!at) this.#quantities.set(key, (at = this.#quantity(dev, name)));
    return at;
  }

  #quantity(dev: Device, name: string): Amount {
    const { lines, unknowns } = this;
    const { path, table } = dev;
    const id = `d:${path}${name}`;
    if (VOLTAGES.has(name) || name === 'W' || name === 'L') return this.unknown(id);
    const mixed = this.#mixed(dev);
    const range = this.#rangeAsRead((r) => unknowns.spans.quantity(dev, name, r));
    const known = (of: Amount): Amount => of.inside(range);
    const withWidth = (of: Amount, power: number): Amount =>
      power ? productOf(lines, of, powerOf(lines, this.unknown(`d:${path}W`), power)) : of;
    if (!mixed) return known(withWidth(this.#perWidth(dev, name), widthPower(name) ?? 0));
    if (name === 'id' || name === 'id_w') {
      const density = expOf(lines, new Amount(lines, { range: ANY, own: mixed.density }));
      return known(withWidth(density, name === 'id' ? 1 : 0));
    }
    const scalars = metaScalars(table.meta);
    const { quantities } = table.grid;
    const isColumn = quantities.has(name);
    const holds = tableHolds(table.grid, scalars);
    const form = isColumn && BASE_KEYS.has(name) ? undefined : derivedForm(name, holds);
    if (form) {
      const read = (q: string): Amount | undefined => {
        if (q === 'w' && unknowns.isGiven(`d:${path}W`)) return this.unknown(`d:${path}W`);
        if (q === 'w' || (!quantities.has(q) && Object.hasOwn(scalars, q)))
          return numberOf(lines, scalars[q]);
        // A quantity of the table goes before a constant of the same name.
        return quantities.has(q) || derivedForm(q, holds) ? this.quantity(dev, q) : undefined;
      };
      return known(this.node(parse(form.compiled.src), read));
    }
    if (!isColumn) throw new NotWritten(`${id} has no column`);
    const power = widthPower(name) ?? 0;
    // A column of points has one sign. A transcapacitance can be negative.
    for (const sign of power === 1 ? [1, -1] : []) {
      const all = this.#joined({ path, of: new Map([[name, sign]]) });
      if (all) return known(all.times(sign));
    }
    const own = power ? undefined : mixed.of(new Map([[name, 1]]));
    return own
      ? new Amount(lines, { range, own })
      : known(withWidth(this.#perWidth(dev, name), power));
  }

  /** An expression of the sheet. */
  expression({ expr, at, binds }: SaidAt): Amount {
    const scalars = this.unknowns.circuit.levels.get(at)?.scalars ?? {};
    return this.node(parse(expr), (name) =>
      Object.hasOwn(binds, name)
        ? this.unknown(binds[name])
        : Object.hasOwn(scalars, name)
          ? numberOf(this.lines, scalars[name])
          : undefined,
    );
  }

  /** An expression with what each of its names stands for. */
  node(n: ExprNode, read: (name: string) => Amount | undefined): Amount {
    const { lines } = this;
    const of = (part: ExprNode): Amount => this.node(part, read);
    switch (n.type) {
      case 'Literal':
        return numberOf(lines, Number(n.value));
      case 'Identifier': {
        const at = read(n.name);
        if (at) return at;
        if (Object.hasOwn(CONSTANTS, n.name)) return numberOf(lines, CONSTANTS[n.name]);
        throw new NotWritten(`nothing gives ${n.name}`);
      }
      case 'UnaryExpression':
        if (n.operator === '-') return of(n.argument).times(-1);
        if (n.operator === '+') return of(n.argument);
        break;
      case 'BinaryExpression': {
        switch (n.operator) {
          case '+':
          case '-':
            return this.#sum(addends(n).map(({ node, times }) => of(node).times(times)));
          case '*':
            return productOf(lines, of(n.left), of(n.right));
          case '/':
            return productOf(lines, of(n.left), inverseOf(lines, of(n.right)));
          case '^': {
            const power = of(n.right);
            if (power.isNumber) return powerOf(lines, of(n.left), power.range[0]);
            return expOf(lines, productOf(lines, lnOf(lines, of(n.left)), power));
          }
        }
        break;
      }
      case 'ConditionalExpression': {
        const test = this.#decided(n.test, of);
        if (test !== undefined) return of(test ? n.consequent : n.alternate);
        break;
      }
      case 'CallExpression': {
        const name = n.callee.type === 'Identifier' ? n.callee.name : '';
        const made = this.#call(name, n.arguments.map(of));
        if (made) return made;
        break;
      }
    }
    throw new NotWritten(`no straight lines for ${printExpr(n)}`);
  }

  /** What a comparison says where the ranges of its sides decide it. */
  #decided(n: ExprNode, of: (part: ExprNode) => Amount): boolean | undefined {
    if (n.type !== 'BinaryExpression') return undefined;
    const [a, b] = [n.left, n.right].map((part) => of(part).range);
    switch (n.operator) {
      case '<':
      case '<=':
        return a[1] < b[0] ? true : a[0] > b[1] ? false : undefined;
      case '>':
      case '>=':
        return a[0] > b[1] ? true : a[1] < b[0] ? false : undefined;
      default:
        return undefined;
    }
  }

  #call(name: string, args: readonly Amount[]): Amount | undefined {
    const { lines } = this;
    const [a, b] = args;
    const product = (...of: Amount[]): Amount => of.reduce((x, y) => productOf(lines, x, y));
    const number = (x: number): Amount => numberOf(lines, x);
    const root = (x: Amount): Amount => powerOf(lines, x, 0.5);
    const squares = (...of: Amount[]): Amount => this.#sum(of.map((x) => powerOf(lines, x, 2)));
    switch (name) {
      case 'sqrt':
        return root(a);
      case 'ln':
        return lnOf(lines, a);
      case 'log10':
        return lnOf(lines, a).times(1 / Math.LN10);
      case 'dB':
        return lnOf(lines, absOf(lines, a)).times(20 / Math.LN10);
      case 'exp':
        return expOf(lines, a);
      case 'abs':
        return absOf(lines, a);
      case 'atan':
        return atanOf(lines, a);
      case 'deg':
        return a.times(180 / Math.PI);
      case 'max':
        return mostOf(lines, args, 1);
      case 'min':
        return mostOf(lines, args, -1);
      case 'par':
        return inverseOf(lines, this.#sum(args.map((x) => inverseOf(lines, x))));
      case 'pelgrom_vos':
      case 'pelgrom_irel': {
        const [, , W, L, gmId] = args;
        const area = inverseOf(lines, product(number(2), W, L));
        if (name === 'pelgrom_irel') return root(product(squares(product(gmId, a), b), area));
        const beta = product(b, inverseOf(lines, gmId));
        return root(product(number(2), squares(a, beta), area));
      }
      case 'noise_rms': {
        const [white, corner, from, to, slope] = args;
        if (![from, to, slope].every((x) => x.isNumber)) return undefined;
        const [f0, f1, ef] = [from, to, slope].map(({ range }) => range[0]);
        const span = Math.log(f1 / f0);
        const z = (1 - ef) * span;
        const band = f0 ** (1 - ef) * span * (z === 0 ? 1 : Math.expm1(z) / z);
        const flicker = powerOf(lines, corner, ef).times(band);
        return root(product(white, this.#sum([flicker, number(f1 - f0)])));
      }
      default:
        return undefined;
    }
  }
}

/** The parts of a sum, each with its sign. */
function addends(n: ExprNode, times = 1): { readonly node: ExprNode; readonly times: number }[] {
  if (n.type === 'BinaryExpression' && (n.operator === '+' || n.operator === '-'))
    return [...addends(n.left, times), ...addends(n.right, n.operator === '-' ? -times : times)];
  if (n.type === 'UnaryExpression' && n.operator === '-') return addends(n.argument, -times);
  return [{ node: n, times }];
}
