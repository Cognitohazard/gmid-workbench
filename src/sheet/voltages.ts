// What a netlist and the lines of a sheet say about the voltages of the nodes, as statements about pairs
// of nodes: a source holds a node, a transistor's V_DS puts its drain above its source, and Ohm's law
// puts one end of a resistor above the other. One statement gives each node its voltage (plan.ts). V_DS,
// V_SB and V_GS of each transistor are then differences of node voltages. A statement that gives no node
// is left over, and the check of the wiring compares it with the two nodes. Pure; zero DOM.

import { REF, placedName, prefixAt, type FlatCircuit, type FlatDevice } from './flat';
import { axisPoly, givenPlace, sourceOf, typedOf, type Forms } from './forms';
import { componentId } from './currents';
import { add, atomPoly, constPoly, factorsOf, mul, scale, type Poly } from './linear';
import type { Level } from './structure';
import { inNamesOfSheet } from './lines';
import { nodeVoltageName } from '../expr';
import { GROUND, PATH_SEP, PROVIDE_SEP } from './types';

/** The canonical order of the kinds of statement: the reference first. */
export const STATEMENT_KINDS = { ground: 0, placement: 1, element: 2, anchor: 3 } as const;

/** The terminal pairs of a transistor that a sheet states a voltage of. */
export type TerminalPair = 'gs' | 'ds' | 'bs';

/** The signs that turn the voltages of a transistor, as its table states them, into differences above
 *  its source: `m` for the gate and the drain, `k` for the body. `axis` is the direction of its vgs
 *  axis. */
export interface TerminalSigns {
  readonly m: 1 | -1;
  readonly k: 1 | -1;
  readonly axis: 1 | -1 | undefined;
}

/** One statement: V(a) - V(b) is `sign` times what it says. */
export interface VoltageStatement {
  readonly a: string;
  readonly b: string;
  readonly sign: 1 | -1;
  /** The expression that says it, and where the sheet writes it. Without one, the statement is the
   *  V_GS that the sizing gives a transistor (`gate`), or zero. */
  readonly expr?: {
    readonly src: string;
    readonly at: Level;
    readonly post: boolean;
    readonly place: string;
  };
  /** What it says, where that is read already. */
  readonly said?: Written;
  /** For a line of the sheet that makes two expressions equal: the two, as the line has them. */
  readonly sides?: readonly [string, string];
  /** The level of the transistor whose V_GS the sizing gives. */
  readonly gate?: Level;
  /** For a resistor, the unknown that stands for its current. `expr` is then its resistance, and the
   *  statement is Ohm's law. */
  readonly through?: string;
  /** V(a) - V(b), as a form. */
  readonly form: Poly;
  readonly kind: number;
  /** The path of the sheet that declares it. */
  readonly inst: string;
  /** What parts it from the other statements of the sheet about the two nodes. */
  readonly tie: string;
  readonly label: string;
  /** For a transistor's voltage: whose, which, and the direction of its table's vgs axis. */
  readonly terminal?: {
    readonly device: string;
    readonly path: string;
    readonly pair: TerminalPair;
    readonly axis: TerminalSigns['axis'];
  };
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** An order of statements that does not follow the order of the file: by their two nodes, and then by
 *  what states them. `rankOf` gives what a node and a part are compared by, which is else their name. */
export const statementOrder =
  (rankOf?: (id: string) => string) =>
  (x: VoltageStatement, y: VoltageStatement): number => {
    const [[xa, xb], [ya, yb]] = [x, y].map(({ a, b }) =>
      [a, b].map((w) => (rankOf ? rankOf(nodeId(w)) : w)).sort(cmp),
    );
    const [xp, yp] = [x, y].map(({ terminal, through }) => {
      const id = terminal ? `d:${terminal.path}` : through;
      return rankOf && id ? rankOf(id) : '';
    });
    const byNodes = cmp(xa, ya) || cmp(xb, yb) || x.kind - y.kind;
    return byNodes || cmp(xp, yp) || cmp(x.inst, y.inst) || cmp(x.tie, y.tie);
  };

/** The order of statements by the names of what they are about. */
export const byStatement = statementOrder();

/** The term of a form that stands for the current of a component. */
export const currentTerm = (label: string): string => `I(${label})`;

/** What a statement says, as a form that `sym` reads: V(a) - V(b). */
export function formOf(
  { expr, gate, through, label, sign, terminal }: Omit<VoltageStatement, 'form'>,
  sym: Forms,
): Poly {
  if (gate) return scale(atomPoly(`${prefixAt(gate)}vgs`), sign);
  if (!expr) return new Map();
  const { src, at, place } = expr;
  if (through !== undefined) {
    const current = atomPoly(currentTerm(label));
    return mul(current, sym.srcIn(src, at, place)) ?? atomPoly(`~(${label})`);
  }
  const said = terminal
    ? axisPoly(sym, terminal.axis, sourceOf(src, at, place))
    : sym.srcIn(src, at, place);
  return scale(said, sign);
}

/** Every statement about the voltages of a flat circuit. `signsAt` gives the signs of a transistor,
 *  or undefined for one that relates no nodes. */
export function statementsOf(
  flat: FlatCircuit,
  sym: Forms,
  ids: Map<string, string>,
  signsAt: (dev: FlatDevice) => TerminalSigns | undefined,
): VoltageStatement[] {
  const out: VoltageStatement[] = [];
  const say = (s: Omit<VoltageStatement, 'form'>): void => {
    out.push({ ...s, form: formOf(s, sym) });
  };
  for (const dev of flat.devices) {
    const { line, at, name } = dev;
    const signs = signsAt(dev);
    if (!signs) continue;
    // The nodes alone give a voltage that such a line doesn't state.
    const isOpen = inNamesOfSheet(line);
    const { m, k, axis } = signs;
    ids.set(`${prefixAt(at)}vgs`, `d:${at.path}vgs`);
    // The drain of a transistor connected as a diode is at the voltage of its gate.
    const drain = line.diode === true ? 'vgs' : 'vds';
    dev.wires.forEach((n, i) => {
      const state = (a: string, pair: TerminalPair, key: string, sign: 1 | -1): void => {
        const src = typedOf(line, key, axis);
        if (isOpen && (pair === 'gs' ? false : src === undefined || line.diode)) return;
        say({
          a,
          b: n.s,
          sign,
          ...(src !== undefined
            ? { expr: { src, at, post: false, place: givenPlace(at, key) } }
            : key === 'vgs'
              ? { gate: at }
              : {}),
          kind: STATEMENT_KINDS.placement,
          inst: dev.inst,
          tie: `${name}#${String(i).padStart(4, '0')}:${pair}`,
          label: `${placedName(dev, i)}.${pair}`,
          terminal: { device: name, path: at.path, pair, axis },
        });
      };
      // Its line can state that voltage by either name.
      const isByDrain = isOpen && line.diode && !line.states.vgs && !!line.states.vds;
      state(n.g, 'gs', isByDrain ? 'vds' : 'vgs', m);
      state(n.d, 'ds', drain, m);
      state(n.b, 'bs', 'vsb', k);
    });
  }
  const source = (
    a: string,
    b: string,
    src: unknown,
    sheet: FlatCircuit['sheets'][number],
    rest: Pick<VoltageStatement, 'kind' | 'tie' | 'label' | 'through'>,
  ): void => {
    const at = sheet.statedAt;
    const text = typeof src === 'number' ? String(src) : src;
    if (typeof text !== 'string') return;
    const place = `${rest.kind === STATEMENT_KINDS.anchor ? 'level' : 'element'} ${at.path}${rest.tie}`;
    const expr = { src: text, at, post: true, place };
    say({ a, b, sign: 1, expr, inst: sheet.inst, ...rest });
  };
  const where = (inst: string, x: string): string => (inst ? `${inst}.${x}` : x);
  for (const { sheet, written, wire, expr } of flat.levels)
    source(wire, REF, expr, sheet, {
      kind: STATEMENT_KINDS.anchor,
      tie: written,
      label: where(sheet.inst, `levels.${written}`),
    });
  for (const e of flat.elements) {
    const { sheet, element, from, to, idle } = e;
    const { name, kind, value } = element;
    if (kind !== 'V' && kind !== 'R') continue;
    source(from, to, idle ? 0 : value, sheet, {
      kind: STATEMENT_KINDS.element,
      tie: String(name),
      label: where(sheet.inst, String(name)),
      ...(kind === 'R' && !idle ? { through: componentId(e) } : {}),
    });
  }
  const placed = flat.devices.flatMap(({ wires }) => wires.flatMap((n) => Object.values(n)));
  if (placed.includes(GROUND) || out.some((s) => s.a === GROUND || s.b === GROUND))
    say({
      a: GROUND,
      b: REF,
      sign: 1,
      kind: STATEMENT_KINDS.ground,
      inst: '',
      tie: '',
      label: GROUND,
    });
  return out;
}

/** An expression with the unknown that each of its names stands for. */
export interface Written {
  readonly expr: string;
  /** The level that the other names of the expression are read at. */
  readonly at: string;
  readonly binds: Readonly<Record<string, string>>;
  readonly scalars?: Readonly<Record<string, { level: string; name: string }>>;
  readonly unplaced?: readonly string[];
}

/** The unknown that stands for the voltage of a node. */
export const nodeId = (wire: string): string => `n:${wire}`;

/** The unknown that stands for the capacitance of a node. The relation of a solved value has the letter `c`. */
export const capacitanceId = (wire: string): string => `C:${wire}`;

/** The value that a search gives a node, by its path in the tree. */
const SEARCHED_NODE = /^(.*)V\((\w+)\)$/;

/** The name that an expression reads an unknown by: a quantity of a block as its parent reads it, the
 *  voltage of a node as V_ and its name, and the current of a component as I_ and its name. `taken` holds
 *  the names that stand for something else. */
export function nameFor(id: string, taken: { has(name: string): boolean }): string {
  const own = id.slice(2);
  const symbol = { 'n:': 'V', 'i:': 'I' }[id.slice(0, 2)];
  const searched = SEARCHED_NODE.exec(own);
  if (searched) return nodeVoltageName(searched[1].split(PATH_SEP).join(PROVIDE_SEP) + searched[2]);
  let name = symbol ? `${symbol}_${own.replace(/\W/g, '_')}` : own.split('.').join(PROVIDE_SEP);
  while (taken.has(name)) name += '_';
  return name;
}

/** Gives each unknown the name that an expression reads it by, and fills `binds` with it. `taken` holds
 *  the names that stand for something else. */
export function namer(taken: Iterable<string> = []): {
  binds: Record<string, string>;
  nameOf: (id: string) => string;
} {
  const names = new Map<string, string>();
  const binds: Record<string, string> = {};
  const nameOf = (id: string): string => {
    let name = names.get(id);
    if (name === undefined) {
      names.set(id, (name = nameFor(id, new Set([...taken, ...names.values()]))));
      binds[name] = id;
    }
    return name;
  };
  return { binds, nameOf };
}

/** Writes forms as expressions over their plain terms, which `binds` fills with. A form with a term that
 *  is not plain gives undefined. */
function writer(
  ids: ReadonlyMap<string, string>,
  taken: Iterable<string> = [],
): { binds: Record<string, string>; write: (form: Poly) => string | undefined } {
  const { binds, nameOf } = namer(taken);
  const write = (form: Poly): string | undefined => {
    const terms: { readonly text: string; readonly c: number }[] = [];
    for (const [key, c] of [...form].sort(([x], [y]) => cmp(x, y))) {
      const product: string[] = [];
      for (const f of factorsOf(key)) {
        const id = ids.get(f);
        if (id === undefined) return undefined;
        product.push(nameOf(id));
      }
      const k = Math.abs(c);
      terms.push({ text: [...(k === 1 && product.length ? [] : [k]), ...product].join('*'), c });
    }
    // What is added comes first, so that a difference reads as a designer writes it.
    const [plus, minus] = [terms.filter(({ c }) => c > 0), terms.filter(({ c }) => c <= 0)];
    const sum = plus.map(({ text }) => text).join(' + ');
    const less = minus.map(({ text }) => `- ${text}`).join(' ');
    return [sum, less].filter(Boolean).join(' ') || '0';
  };
  return { binds, write };
}

/** A voltage or a current as an expression over the plain terms of its form, or undefined where a term
 *  is not plain. A term that cancels is then not read. `taken` holds the names that stand for
 *  something else. */
export function plainVoltage(
  form: Poly,
  ids: ReadonlyMap<string, string>,
  taken: Iterable<string> = [],
): Written | undefined {
  const { binds, write } = writer(ids, taken);
  const expr = write(form);
  return expr === undefined ? undefined : { expr, at: '', binds };
}

/** The value of `term` at which `form` is zero, or undefined where the form is not a straight line in it
 *  with plain terms. */
export function zeroOf(
  form: Poly,
  term: string,
  ids: ReadonlyMap<string, string>,
): Written | undefined {
  const rest: Poly = new Map();
  let slope: Poly = new Map();
  for (const [key, c] of form) {
    const factors = factorsOf(key);
    const others = factors.filter((f) => f !== term);
    if (others.length === factors.length) rest.set(key, -c);
    else if (others.length < factors.length - 1) return undefined;
    else
      slope = add(
        slope,
        others.map(atomPoly).reduce((p, f) => mul(p, f)!, constPoly(c)),
      );
  }
  if (!slope.size) return undefined;
  const { binds, write } = writer(ids);
  const [top, bottom] = [write(rest), write(slope)];
  return top === undefined || bottom === undefined
    ? undefined
    : { expr: bottom === '1' ? top : `(${top})/(${bottom})`, at: '', binds };
}

/** What a statement says, as an expression: V(a) - V(b), without its sign. */
export function saidBy(
  { expr, gate, through, said: known }: VoltageStatement,
  read: (src: string, at: Level, post: boolean) => Written,
): Written {
  if (known) return known;
  if (expr) {
    const said = read(expr.src, expr.at, expr.post);
    if (through === undefined) return said;
    const taken = new Set([...Object.keys(said.binds), ...Object.keys(said.scalars ?? {})]);
    const current = nameFor(through, taken);
    return {
      ...said,
      expr: `${current}*(${said.expr})`,
      binds: { ...said.binds, [current]: through },
    };
  }
  return gate
    ? { expr: 'vgs', at: '', binds: { vgs: `d:${gate.path}vgs` } }
    : { expr: '0', at: '', binds: {} };
}
