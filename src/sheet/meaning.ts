// What the names in the expressions of a sheet and its blocks stand for: the levels of the tree, the
// unknown that each name is, and why a name stands for nothing. It holds the names, and no order of
// calculation, no table and no value. The relations of a circuit (relations.ts) and the graph of what
// depends on what (structure.ts) are made from it. Pure; zero DOM.

import {
  parse,
  type ExprNode,
  namesOf,
  nodeCapacitanceName,
  nodeOfCapacitance,
  nodeOfName,
  nodeVoltageName,
} from '../expr';
import {
  BASE_KEYS,
  DERIVED_QUANTITIES,
  PER_WIDTH_KEYS,
  SIZING_SCALARS,
  TABLE_AFFIX,
} from '../namespace';
import { CONSTANTS } from '../constants';
import {
  GROUND,
  MAX_BLOCK_DEPTH,
  META_PUBLISHED,
  PATH_SEP,
  PROVIDE_SEP,
  addressOf,
  splitProvide,
} from './types';
import {
  belowOf,
  isLine,
  passedTo,
  readsScalar,
  unsupportedPart,
  TRANSISTOR_NAMES,
  type LinedSheet,
  type Place,
  type Member,
  type PartEntry,
  type TransistorLine,
  FINGER,
  isBeforeSizing,
  placeOf,
} from './lines';
import { entryLeftOut, hasParts, nodesIn, wireAt } from './flat';
import { capacitanceId } from './voltages';

export type UnknownKind = 'param' | 'equation' | 'device' | 'node' | 'component' | 'capacitance';

type Degree = number | null; // null: a sum of unlike degrees, read as width-dependent

/** The width degree of an expression over the base namespace: a per-width base is degree one, a
 *  voltage or a constant zero; products add, quotients subtract, a sum of unlike degrees is
 *  `null`. Degree zero is width-invariant. */
function degree(n: ExprNode): Degree {
  switch (n.type) {
    case 'Literal':
      return 0;
    case 'Identifier':
      return PER_WIDTH_KEYS.has(n.name) ? 1 : 0;
    case 'UnaryExpression':
      return degree(n.argument);
    case 'BinaryExpression': {
      const a = degree(n.left);
      const b = degree(n.right);
      if (a === null || b === null) return null;
      switch (n.operator) {
        case '*':
          return a + b;
        case '/':
          return a - b;
        case '+':
        case '-':
          return a === b ? a : null;
        case '^':
          if (n.right.type === 'Literal' && typeof n.right.value === 'number')
            return a * n.right.value;
          return a === 0 && b === 0 ? 0 : null;
        default:
          return a === 0 && b === 0 ? 0 : null;
      }
    }
    case 'CallExpression': {
      const args = n.arguments.map(degree);
      if (args.some((d) => d === null)) return null;
      const ds = args as number[];
      const name = n.callee.type === 'Identifier' ? n.callee.name : '';
      if (name === 'sqrt') return ds[0] / 2;
      if (name === 'abs' || name === 'min' || name === 'max' || name === 'par')
        return ds.every((d) => d === ds[0]) ? ds[0] : null;
      return ds.every((d) => d === 0) ? 0 : null;
    }
    case 'ConditionalExpression': {
      const a = degree(n.consequent);
      const b = degree(n.alternate);
      return a !== null && a === b ? a : null;
    }
  }
}

const INVARIANCE = new Map<string, boolean>();

/**
 * Whether a device quantity is width-invariant: a terminal voltage, a ratio of per-width
 * quantities, a sizing scalar. Read off the namespace — a derived quantity's own definition
 * decides — so a quantity added there is classed without a list here. A name the namespace does
 * not know (a pass-through column) is read as width-dependent, the safe direction: it then reads
 * the width, and a loop through it is reported rather than missed.
 */
export function widthInvariant(q: string): boolean {
  const hit = INVARIANCE.get(q);
  if (hit !== undefined) return hit;
  let out: boolean;
  if (q === 'W' || PER_WIDTH_KEYS.has(q)) out = false;
  else if (BASE_KEYS.has(q) || META_PUBLISHED.has(q)) out = true;
  else if ((SIZING_SCALARS as readonly string[]).includes(q)) out = true;
  else {
    const def = DERIVED_QUANTITIES.find((d) => d.key === q);
    if (!def) out = false;
    else {
      try {
        out = degree(parse(def.expr)) === 0;
      } catch {
        out = false;
      }
    }
  }
  INVARIANCE.set(q, out);
  return out;
}

/** One place of the tree where names are read: a sheet, or a transistor line. */
export interface Level extends Place {
  at: LinedSheet | TransistorLine;
  /** `''` at the top, `in.` below, like the validator's level paths. */
  path: string;
  member?: Member;
  parent?: Level;
  kids: Map<string, Level>;
  /** The names of its resistors of 0 Ω, where the values of the sheet are known. Each is a wire. */
  wires?: ReadonlySet<string>;
}

function levelsOf(top: LinedSheet): Level[] {
  const out: Level[] = [];
  const enroll = (lv: Level, depth: number): void => {
    out.push(lv);
    if (depth >= MAX_BLOCK_DEPTH) return;
    for (const member of lv.members) {
      const at = belowOf(member);
      if (!at || lv.kids.has(member.name)) continue;
      const kid: Level = {
        ...placeOf(at),
        at,
        path: `${lv.path}${member.name}${PATH_SEP}`,
        member,
        parent: lv,
        kids: new Map(),
      };
      lv.kids.set(member.name, kid);
      enroll(kid, depth + 1);
    }
  };
  enroll({ ...placeOf(top), at: top, path: '', kids: new Map() }, 0);
  return out;
}

/** The table scalars a sizing writes over with the sized device's own (the width `w`). */
export const SIZED_META: ReadonlySet<string> = new Set(
  [...META_PUBLISHED].filter((k) => PER_WIDTH_KEYS.has(k)),
);

/** The device coordinates every sized device has as unknowns, whatever its givens name. */
export const COORDINATES: readonly string[] = ['L', 'vgs', 'vds', 'vsb', 'W', 'id'];

/** Why a name stands for nothing in a sheet file, where it reads a node or a part. The sheet:
 *  - `no-circuit`: places no part of a circuit, so nothing says what is on the node;
 *  - `no-node`: has no node of the name;
 *  - `ground`: reads ground, which has no capacitance of its own;
 *  - `no-part`: has no transistor and no block of the name;
 *  - `no-column`: reads something of a transistor that is no quantity and no column of its table;
 *  - `no-value`: reads something of a block that the block does not give. */
export type NoMeaning = 'no-circuit' | 'no-node' | 'ground' | 'no-part' | 'no-column' | 'no-value';

/** Names such as `C(mir)` and `M1__gm` that stand for nothing in a sheet file, each with why. */
export type NoMeanings = Readonly<Record<string, NoMeaning>>;

/** What a name in an expression stands for. */
export interface NameMeaning {
  /** `node` is the voltage of a node and `capacitance` its capacitance, each by the name of the node in the
   *  flat circuit. `value` is a constant or a scalar of the table. `refused` is a value or an equation of
   *  the sheet whose name is not allowed. `nothing` is a name that nothing provides. */
  readonly kind:
    'param' | 'equation' | 'device' | 'node' | 'capacitance' | 'value' | 'refused' | 'nothing';
  /** Its name at the place that has it, or that does not provide it. */
  readonly name: string;
  readonly at: Level;
  /** For the name of a quantity of a node or a part that a sheet file does not have: why. */
  readonly noMeaning?: NoMeaning;
}

/** What a caller that has the tables knows of the names in them. */
export interface TableNames {
  /** The columns each level's table carries, by level path, where the caller has the tables: a
   *  name a sized level does not otherwise place but its table carries is a quantity of that
   *  level's device. Without it, such a name is unresolved. */
  readonly columns?: (path: string) => ReadonlySet<string> | undefined;
  /** Whether the sizing of the level's device gives a quantity of the name, by level path, where the
   *  caller has the tables. Such a quantity takes the place of a param of its name in everything
   *  read after the sizing. Without it, that holds for each quantity of a transistor, except where the
   *  param is what the sheet states for the quantity, and so has the same value. */
  readonly gives?: (path: string, name: string) => boolean;
}

/** Where a name is read, beside the level it is read at. */
export interface ReadAt extends TableNames {
  /** The name is read after the level's sizing. A statement of the level's transistor and what the
   *  level sets for a block are read before it, so a param there keeps its own value. */
  readonly post: boolean;
  /** The equation whose expression reads it, by its name. */
  readonly equation?: string;
}

/**
 * What a name read at `lv` stands for: the first of a param, an equation, a scalar a child provides
 * (an alias into the child), a quantity of the level's own sized device, a table scalar and a
 * constant. A quantity that the sizing gives comes before a param of its name in what is read after
 * the sizing (`gives`). An equation named like a quantity of the device or a scalar of its table
 * takes its place for every other reader, and reads the device's own under that name.
 *
 * What a line states for its transistor is written in the names of the sheet that holds the line, unless
 * the line comes from a sheet of its own.
 */
export function meaningOf(lv: Level, name: string, from: ReadAt): NameMeaning {
  const is = (kind: NameMeaning['kind']): NameMeaning => ({ kind, name, at: lv });
  const { post } = from;
  const charged = nodeOfCapacitance(name);
  const node = charged ?? nodeOfName(name);
  const sheet = isLine(lv.at) ? lv.parent : lv;
  if (node !== undefined && sheet) {
    const doc = sheet.at as LinedSheet;
    const kind = charged === undefined ? 'node' : 'capacitance';
    const isKnown = node === GROUND ? kind === 'node' : nodesIn(doc).has(node);
    const at = topOf(sheet);
    // The capacitance of a node follows from what is on it.
    if (isKnown && (kind === 'node' || hasParts(at.at as LinedSheet)))
      return { kind, name: wireAt(sheet, node), at };

    const noMeaning = node === GROUND ? 'ground' : hasParts(doc) ? 'no-node' : 'no-circuit';
    return { ...is('nothing'), noMeaning };
  }
  if (!post && sheet && sheet !== lv && isLine(lv.at)) return meaningOf(sheet, name, from);
  // A transistor of a file has a finger width before it is sized.
  if (name === FINGER && lv.line) return is('value');
  const quantity = !!lv.line && TRANSISTOR_NAMES.has(name) && !META_PUBLISHED.has(name);
  const own = quantity && lv.line?.states[name]?.expr.trim() !== name;
  const given = !!lv.line && post && (from.gives?.(lv.path, name) ?? own);
  if (lv.params.some((p) => p.name === name)) return is(given ? 'device' : 'param');
  const selfRead = !!lv.line && name === from.equation && (quantity || META_PUBLISHED.has(name));
  if (lv.equations.some((e) => e.name === name) && !selfRead) return is('equation');
  // A column the level's table carries beyond the namespace, under its own name or its affixed one
  // (`table__<column>`): a quantity of the device, read at its operating point like any other.
  if (lv.line && from.columns?.(lv.path)?.has(name)) return is('device');
  const split = splitProvide(name);
  if (split) {
    const kid = lv.kids.get(split[0]);
    const { columns, gives } = from;
    // While a transistor of a sheet file has no table, a name that nothing defines can be a column of it.
    const isColumn = kid && isLine(kid.at) && columns && (columns(kid.path)?.has(split[1]) ?? true);
    const m =
      kid && (isColumn || kid.provides.includes(split[1]))
        ? meaningOf(kid, split[1], { post: true, columns, gives })
        : undefined;
    // A name that a sheet with a transistor provides and does not define can only be a column of its
    // table. Where that table is not known, it counts as one.
    if (m?.kind === 'nothing' && m.at.line && !columns?.(m.at.path)) {
      const affix = splitProvide(m.name)?.[0];
      if (!affix || affix === TABLE_AFFIX) return { ...m, kind: 'device' };
    }
    // A sheet provides what it has a value for, and a constant is no value of a sheet.
    const isConstant = m?.kind === 'value' && !isBeforeSizing(m.name);
    if (m && m.kind !== 'nothing' && !isConstant) return m;
    const nothing: NameMeaning = m ? { ...m, kind: 'nothing' } : is('nothing');
    // A part that is there and has no level is a block without a sheet.
    const isFile = !!sheet;
    if (!isFile || (!kid && lv.members.some((x) => x.name === split[0]))) return nothing;
    return { ...nothing, noMeaning: !kid ? 'no-part' : isLine(kid.at) ? 'no-column' : 'no-value' };
  }
  if (lv.line && post && SIZED_META.has(name)) return is('device');
  if (readsScalar((sheet ?? lv).at, name)) return is('value');
  const constant = Object.prototype.hasOwnProperty.call(CONSTANTS, name);
  // A quantity with the name of a constant (`gamma`) is the constant on a table that lacks it.
  if (quantity && !(constant && from.gives?.(lv.path, name) === false)) return is('device');
  return is(constant ? 'value' : 'nothing');
}

/** The level at the top of the tree. */
const topOf = (lv: Level): Level => (lv.parent ? topOf(lv.parent) : lv);

const KINDS: Readonly<Record<string, UnknownKind>> = {
  p: 'param',
  e: 'equation',
  d: 'device',
  n: 'node',
  i: 'component',
  C: 'capacitance',
};

/** An unknown by its id: `d:amp.m1.gm` is the quantity `gm` at the level `amp.m1.`. */
export const partsOf = (
  id: string,
): { readonly kind: UnknownKind; readonly path: string; readonly name: string } => {
  const path = sheetOf(id.slice(2));
  const kind = KINDS[id[0]];
  return { kind, path, name: id.slice(2 + path.length) };
};

/** The name of an unknown as a sheet file writes it from the sheet at the top: `M1.gm`, `V(out)`, `C(mir)`,
 *  `bias.V(x)` or `Av`. The current of the component R1, which no file reads, is `I_R1`. */
export function nameInFile(id: string): string {
  const { kind, path, name } = partsOf(id);
  const ofNode = (as: (node: string) => string): string => {
    const at = name.split(PROVIDE_SEP);
    const node = at.pop() as string;
    return [...at, as(node)].join(PATH_SEP);
  };
  switch (kind) {
    case 'node':
      return ofNode(nodeVoltageName);
    case 'capacitance':
      return ofNode(nodeCapacitanceName);
    case 'component':
      return `${path}I_${name}`;
    default:
      return path + addressOf(name);
  }
}

/** The unknown that a name stands for, by the meaning of the name. */
export const idOf = (m: NameMeaning): string =>
  m.kind === 'capacitance' ? capacitanceId(m.name) : `${m.kind[0]}:${m.at.path}${m.name}`;

/** What `expr` reads at `lv`, with the expression and each name's unknown kept beside it. Every
 *  identifier is resolved in the engine's own scope order, constants' names included: a param,
 *  an equation or a device quantity of the level is what the engine reads under a constant's
 *  name, and binds to it. */
export function boundAt(
  lv: Level,
  expr: unknown,
  from: ReadAt,
  unknown: (m: NameMeaning) => string = idOf,
): Bound {
  const binds: Record<string, string> = {};
  const scalars: Record<string, { level: string; name: string }> = {};
  const unplaced: string[] = [];
  for (const n of namesOf(expr)) {
    const m = meaningOf(lv, n, from);
    if (m.kind === 'nothing') unplaced.push(`${m.at.path}${m.name}`);
    else if (m.kind !== 'value') binds[n] = unknown(m);
    else if (m.at !== lv || m.name !== n) scalars[n] = { level: m.at.path, name: m.name };
  }
  return { ids: Object.values(binds), expr: String(expr), at: lv.path, binds, scalars, unplaced };
}

/** What an expression reads (Builder.bound): the unknowns, and the expression they were read from. */
export interface Bound {
  ids: string[];
  expr: string;
  at: string;
  binds: Record<string, string>;
  scalars: Record<string, { level: string; name: string }>;
  /** The names nothing on the sheet places, qualified. */
  unplaced: readonly string[];
}

/** The path of the sheet that holds a quantity, as a prefix of its own path. */
export const sheetOf = (id: string): string => id.slice(0, id.lastIndexOf(PATH_SEP) + 1);

/**
 * A sheet and its blocks, with what each name in their expressions stands for. A question about what an
 * expression reads asks this, and reads no name by a rule of its own.
 */
export class SheetNames {
  /** The sheet and each block and named transistor below it, by path, each after the one above. */
  readonly levels: ReadonlyMap<string, Level>;
  readonly top: Level;

  constructor(
    doc: LinedSheet,
    private readonly tables: TableNames = {},
  ) {
    const levels = levelsOf(doc);
    this.top = levels[0];
    this.levels = new Map(levels.map((lv) => [lv.path, lv]));
  }

  /** The names that the table of each transistor has. Undefined where no tables are given. */
  get columns(): TableNames['columns'] {
    return this.tables.columns;
  }

  /** What a name in an expression of the level at `path` stands for. `post` says whether the level's
   *  transistor is sized where the expression is read (ReadAt). */
  meaning(name: string, path: string, post = true): NameMeaning {
    const lv = this.at(path);
    if (lv === this.top && !isLine(lv.at)) {
      const isRefused = lv.at.leftOut?.some((x) => x.isValue && x.location === name);
      if (isRefused) return { kind: 'refused', name, at: lv };
    }
    return meaningOf(lv, name, { ...this.tables, post });
  }

  /** Why each of `names` that a sheet file writes at `path` and that stands for nothing does so. */
  noMeaningIn(names: readonly string[], path: string): { readonly noMeaning?: NoMeanings } {
    const why = names.flatMap((name) => {
      const { noMeaning } = this.meaning(name, path, false);
      return noMeaning ? [[name, noMeaning] as const] : [];
    });
    return why.length ? { noMeaning: Object.fromEntries(why) } : {};
  }

  /** Each name that an expression of the level at `path` reads, in the order of first use, with what
   *  it stands for. */
  meanings(expr: unknown, path: string, post = true): ReadonlyMap<string, NameMeaning> {
    return new Map(namesOf(expr).map((name) => [name, this.meaning(name, path, post)]));
  }

  /** What an expression reads at the level at `path`: the unknowns, and the names that nothing
   *  provides, qualified. */
  reads(expr: unknown, path: string, post = true): Pick<Bound, 'ids' | 'binds' | 'unplaced'> {
    return boundAt(this.at(path), expr, { ...this.tables, post });
  }

  /** The nodes whose voltage an expression of the top sheet reads. */
  nodesRead(expr: string): string[] {
    const parts = this.reads(expr, '').ids.map(partsOf);
    return parts.flatMap(({ kind, name }) => (kind === 'node' ? [name] : []));
  }

  /** The names in an expression of the level at `path` that nothing defines. An output of a block whose
   *  sheet is missing is none of them, because that is reported for the block. */
  undefinedIn(expr: unknown, path: string): string[] {
    const { members } = this.at(path);
    return this.reads(expr, path).unplaced.flatMap((full) => {
      const name = full.slice(path.length);
      const of = splitProvide(name)?.[0];
      return members.some((m) => m.name === of && !belowOf(m)) ? [] : [name];
    });
  }

  /** The entry of the part that a name with its path, such as `ota.M4__gds`, is of, where the part is left
   *  out for a mistake. */
  leftOutAt(full: string): PartEntry | undefined {
    const start = full.lastIndexOf(PATH_SEP) + 1;
    const lv = this.at(full.slice(0, start));
    const of = splitProvide(full.slice(start))?.[0];
    const part = isLine(lv.at) ? undefined : unsupportedPart(lv.at, of);
    return part && entryLeftOut(lv, part);
  }

  /** What the expression that a parent sets for a param reads, or undefined for an unknown that no
   *  parent sets. */
  passed(id: string): Pick<Bound, 'ids' | 'binds' | 'unplaced'> | undefined {
    const { kind, path, name } = partsOf(id);
    const { member, parent } = this.at(path);
    const over = kind === 'param' && member ? passedTo(member, name) : undefined;
    return over !== undefined && parent ? this.reads(over, parent.path, false) : undefined;
  }

  /** The level at `path`. A path that leads to no sheet is a place where no name has a meaning. */
  private at(path: string): Level {
    return (
      this.levels.get(path) ?? {
        ...this.top,
        path,
        params: [],
        equations: [],
        provides: [],
        line: undefined,
        members: [],
        kids: new Map(),
      }
    );
  }
}

/** The names of a sheet read alone, without tables. */
export function namesOfSheet(doc: LinedSheet): SheetNames {
  let names = NAMES.get(doc);
  if (!names) NAMES.set(doc, (names = new SheetNames(doc)));
  return names;
}
const NAMES = new WeakMap<LinedSheet, SheetNames>();
