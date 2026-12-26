// The circuit that one evaluation calculates: each sheet and each transistor of the tree, with the
// table it is sized on, how the circuit reads it, and what stands in the way of evaluating it. On
// the simplified circuit, a transistor that a declared simplification covers is read as that
// declaration says. One graph says what depends on what (structure.ts), with the names that the
// tables give, and everything that asks about dependence reads that graph. Pure; zero DOM.

import { namesOf } from '../expr';
import type { DeviceTable } from '../types';
import { noTableMessage } from './describe';
import { deviceFor, type OnDevice } from './devices';
import {
  belowOf,
  formatOf,
  inNamesOfSheet,
  isLine,
  isSelector,
  namesProvided,
  placeOf,
  readsScalar,
  type LinedSheet,
  type Member,
  type Place,
  type TransistorLine,
  mapMembers,
  FINGER,
  fingerOn,
} from './lines';
import { axesOf, axisDirection } from './forms';
import { statesWiring } from './flat';
import { formatProblems, selectorReads } from './nodes';
import { docExpressions } from './sites';
import { hasEnd } from './relations';
import {
  type CircuitGraph,
  isSetByGm,
  treeOf,
  type Level,
  SheetTree,
  reach,
  widthInvariant,
} from './structure';
import type { NotReadData, UnresolvedDevice } from './states';
import { tableNames, type TableNames } from './transistor';
import { netlistRefused } from './validate';
import {
  MAX_BLOCK_DEPTH,
  PATH_SEP,
  firstSimplification,
  joinProvide,
  sameStructure,
  sheetScalars,
  splitProvide,
  structureOrigin,
  type SelectorSource,
  type SimplificationName,
  blockPath,
  type SelectorDevice,
} from './types';

/** How a caller names a device binding in a sentence: the binding as a sheet stores it, in, and
 *  the name the caller shows a reader for it, out. A binding is whatever the caller writes into a
 *  sheet (an app may store an identity key no reader should meet); without a namer, a sentence
 *  quotes the binding as stored. */
export type BindingNamer = (binding: string) => string;

/** The device of a sheet (DeviceResolver.own). */
export interface OwnDevice {
  readonly name: string;
  readonly channel?: 'n' | 'p';
  /** The process that its tables declare, or `''`. */
  readonly process: string;
  /** Its table for a finger width [m], or for the only one there is. */
  readonly table: (finger: number | undefined) => DeviceTable | undefined;
}

/** Resolve a device id to its lookup table (for a block that names its own device), for a transistor
 *  with fingers of `finger` [m] where the sheet states a finger width.
 *  Absent ⇒ children inherit the parent's table. The resolver may also say how to name a binding
 *  in a sentence (`nameOf`), for the one sentence the engine writes about a binding it could not
 *  resolve; a plain function is a resolver without one. */
export type DeviceResolver = ((id: string, finger?: number) => DeviceTable | undefined) & {
  readonly nameOf?: BindingNamer;
  /** Why a binding gives no table for a finger width [m] (see UnresolvedDevice); without it, the
   *  device is taken as not loaded. No binding is the device of the sheet. */
  readonly whyNot?: (binding: string | undefined, finger?: number) => UnresolvedDevice;
  /** The finger widths [m] that a binding has tables for. No binding is the device of the sheet. */
  readonly fingers?: (binding: string | undefined) => readonly number[];
  /** The device of the sheet, where it is loaded with the tables of each finger width. The table that
   *  the caller gives beside the resolver is only the one of the sheet's own finger width. */
  readonly own?: OwnDevice;
  /** That a design was sized on these tables, so no channel type is compared with them again. A transistor
   *  that names no device takes the table of the sheet, whatever its type. */
  readonly wasSized?: true;
  /** Where the caller gives the sheet no table of its own device, why (see UnresolvedDevice): the
   *  sizing then names that device and the fix, rather than that there is no device. */
  readonly ownDevice?: {
    readonly name: string;
    readonly problem: UnresolvedDevice;
    /** For a finger width (NotReadData.device). */
    readonly candidates?: readonly string[];
    readonly finger?: number;
  };
  /** The binding of each loaded device of a channel type, of the process the run is about: what a
   *  block that declares its type and names no device is bound by (bindDeclaredPolarity). */
  readonly byPolarity?: (polarity: 'n' | 'p', process: string) => readonly string[];
};

/** A block that is not evaluated, and why. */
export interface UnreadBlock {
  message: string;
  /** The device it names, where that is why. */
  device?: NotReadData['device'];
  /** The block is this name's only one and its sheet is known, so what it would provide is withheld
   *  on it, as a block's withheld outputs are: what reads them follows from this block, rather than
   *  failing on a name that is not defined. A duplicate name provides nothing of its own (its first
   *  sibling does), and an unnamed block declares nothing. */
  own?: boolean;
  /** The values its parent sets that are no param of it, where that is why. */
  notParams?: readonly string[];
}

/**
 * The sheet or line a block of a sheet is evaluated on with its device, or why it is not evaluated: it
 * has no name, no sheet answers its reference, its name is used twice, its format is one this app
 * does not read, it is nested too deep, its device table does not resolve, or its parent sets a value
 * that is no param of it. Without that value it is another design than the author wrote. `seen` holds the names
 * of the blocks before it, and this one's is added. A duplicate or empty name would silently
 * overwrite the outputs of the block before it, so a direct call of evaluateSheet, which runs no
 * validation, is refused it here.
 */
function blockRead(
  {
    on,
    resolveDevice,
    depth,
    isFromFile,
  }: { on: OnDevice; depth: number; isFromFile?: boolean } & Pick<Asked, 'resolveDevice'>,
  block: Member,
  seen: Set<string>,
): { at: LinedSheet | TransistorLine; on: OnDevice } | UnreadBlock {
  const { name } = block;
  if (!name.trim()) return { message: 'a block has an empty name' };
  const again = seen.has(name);
  seen.add(name);
  const at = belowOf(block);
  // A ref that reached evaluation unmaterialized (the caller skipped resolveSheetRefs,
  // or resolution failed and already named why) must never size on nothing.
  if (!at) {
    const ref = isLine(block) ? undefined : block.ref;
    return {
      message:
        ref !== undefined
          ? `block "${name}": unresolved reference "${ref}" — resolve against a sheet library before evaluation`
          : `block "${name}" has neither an embedded doc nor a ref`,
      own: !again,
    };
  }
  if (again)
    return {
      message: `duplicate block name "${name}" — the block was skipped, not silently merged`,
    };
  // A child document in a format this app does not read is kept as stored, never evaluated.
  if (!isLine(at) && formatOf(at) === 'unknown')
    return { message: `block "${name}": ${formatProblems(at)[0].message}`, own: true };
  if (depth >= MAX_BLOCK_DEPTH)
    return {
      message: `block "${name}": composition nested deeper than ${MAX_BLOCK_DEPTH}`,
      own: true,
    };
  // A block without a table is refused here with the reason, before the sizing raises the general
  // "no device to size against".
  const own = deviceFor(block, on, resolveDevice);
  if (own.without) {
    const device =
      isFromFile && isLine(block) ? { ...own.without, isTransistor: true as const } : own.without;
    return { message: noTableMessage(name, device), device, own: true };
  }
  const { params } = placeOf(at);
  const notParams = Object.keys(block.params ?? {}).filter(
    (k) => !params.some((p) => p.name === k),
  );
  if (notParams.length)
    return {
      message: `block "${name}": override "${notParams[0]}" does not match any child param`,
      own: true,
      notParams,
    };
  return { at, on: own };
}

/**
 * The axis-sign selectors `doc` declares, each with where its value comes from: the vgs axis
 * direction of the tables of the devices that read it (its own device on `table`, a block's on the
 * table its binding resolves to, else its parent's), as the engine reads a table scalar such as
 * T or w. A block that is not evaluated (blockRead) reads none. A selector no device reads keeps its
 * typed value. Empty on a document in the earlier format, which declares no selectors.
 */
function selectorSources(
  doc: LinedSheet,
  own: OnDevice,
  resolveDevice: DeviceResolver | undefined,
  from: number,
): SelectorSource[] {
  const declared = doc.params.filter((p) => isSelector(doc, p));
  if (!declared.length) return [];
  const tree = treeOf(doc);
  const reading = new Map<string, SelectorDevice[]>(declared.map((p) => [p.name, []]));
  const visit = (lv: Level, on: OnDevice, depth: number): void => {
    const { table: t } = on;
    const device = blockPath(lv.path);
    for (const r of t ? selectorReads(tree, lv) : [])
      if (t && r.at === tree.top)
        reading.get(r.name)?.push({ device, table: t.id.device, sign: axisDirection(t, 'vgs') });
    const seen = new Set<string>();
    for (const member of lv.members) {
      const found = blockRead({ on, depth, resolveDevice }, member, seen);
      if ('at' in found) visit(lv.kids.get(member.name) as Level, found.on, depth + 1);
    }
  };
  visit(tree.top, own, from);
  return declared.map((p): SelectorSource => {
    const devices = reading.get(p.name) ?? [];
    const signs = new Set(devices.flatMap((x) => (x.sign === undefined ? [] : [x.sign])));
    if (signs.size > 1) return { name: p.name, from: 'conflict', declared: p.value, devices };
    const [sign] = signs;
    return sign === undefined
      ? { name: p.name, from: 'declared', value: p.value, devices }
      : { name: p.name, from: 'table', value: sign, declared: p.value, devices };
  });
}

/** The sources each document `withTableSelectors` wrote was read from, by that document. */
const WRITTEN_SOURCES = new WeakMap<LinedSheet, SelectorSource[]>();
const TABLE_SELECTED = new WeakMap<LinedSheet, WeakMap<object, WeakMap<object, LinedSheet>>>();

/**
 * `doc` with each axis-sign selector that a table sets (selectorSources) at the table's sign, in
 * its own params and in the sheet of every block below it, each read against the table its devices
 * are sized on. Everything the evaluation reads of the document before it evaluates (the wiring's
 * search ranges, the structural analysis) then reads the value the evaluation uses. The same
 * document where no selector changes; read once per document, table and resolver.
 */
export function withTableSelectors(
  doc: LinedSheet,
  on: OnDevice,
  resolve: DeviceResolver | undefined,
  depth = 0,
): LinedSheet {
  const { table } = on;
  let byTable = TABLE_SELECTED.get(doc);
  if (!byTable) TABLE_SELECTED.set(doc, (byTable = new WeakMap()));
  let byResolver = byTable.get(table ?? NO_KEY);
  if (!byResolver) byTable.set(table ?? NO_KEY, (byResolver = new WeakMap()));
  const known = byResolver.get(resolve ?? NO_KEY);
  if (known) return known;
  const sources = selectorSources(doc, on, resolve, depth);
  const set = new Map(
    sources.flatMap((x) =>
      x.from === 'table' && x.value !== x.declared ? [[x.name, x.value]] : [],
    ),
  );
  const seen = new Set<string>();
  const below = mapMembers(doc, (b) => {
    const found = blockRead({ on, depth, resolveDevice: resolve }, b, seen);
    if (isLine(b) || !('at' in found) || isLine(found.at)) return b;
    const child = withTableSelectors(found.at, found.on, resolve, depth + 1);
    return child === b.doc ? b : { ...b, doc: child };
  });
  const out: LinedSheet = set.size
    ? {
        ...below,
        params: doc.params.map((p) => (set.has(p.name) ? { ...p, value: set.get(p.name)! } : p)),
      }
    : below;
  if (out !== doc) {
    WRITTEN_SOURCES.set(out, sources);
    sameStructure(out, doc);
  }
  byResolver.set(resolve ?? NO_KEY, out);
  return out;
}

const NO_KEY = {};

/** A simplification that covers a transistor, as it is declared. */
export interface Declaration {
  readonly name: SimplificationName;
  /** The drain voltage the transistor is read at: its own gate voltage, or the expression typed. */
  readonly vds: 'own-gate' | string;
  /** Where it is declared: the path of the block whose sheet or entry declares it. */
  readonly at: readonly string[];
  /** The level whose names the typed voltage reads, as a path prefix. */
  readonly level: string;
  /** Whether it is declared on a transistor of a sheet file. */
  readonly isTransistor: boolean;
}

/** One sheet of the tree, or one named transistor, as the circuit has it. */
export interface CircuitLevel {
  /** Its path in the tree, as a prefix: `''` at the top, `amp.` for a block. */
  readonly path: string;
  readonly depth: number;
  readonly at: LinedSheet | TransistorLine;
  readonly place: Place;
  readonly parent?: CircuitLevel;
  /** The entry of the parent that places it. */
  readonly member?: Member;
  /** Its blocks and named transistors that are evaluated, in the file's order. */
  readonly below: readonly CircuitLevel[];
  /** Its blocks that are not, each with why. */
  readonly unread: ReadonlyMap<Member, UnreadBlock>;
  readonly table: DeviceTable | undefined;
  /** Its transistor, as this circuit reads it. */
  readonly line?: TransistorLine;
  /** Whether the transistor is read on its diode diagonal because a declaration says so. */
  readonly bySimplification: boolean;
  /** On the simplified circuit, the declaration that covers the level. */
  readonly cover?: Declaration;
  /** The names the sheet reads the transistor's table by. */
  readonly names?: TableNames;
  /** The scalars of the table that the level reads by their own names. */
  readonly scalars: Readonly<Record<string, number>>;
  readonly selectors: readonly SelectorSource[];
}

/** What a circuit is opened from. */
export interface Asked {
  readonly doc: LinedSheet;
  readonly table: DeviceTable | undefined;
  readonly resolveDevice: DeviceResolver | undefined;
  /** Absent, the full circuit, as the sheet states it; `simplified`, the same circuit read under the
   *  simplifications declared on it. */
  readonly circuit?: 'simplified';
}

export interface Circuit {
  readonly top: CircuitLevel;
  /** Every level that is evaluated, each after the one above it, by path. */
  readonly levels: ReadonlyMap<string, CircuitLevel>;
  /** What each name in the sheet and its blocks stands for. */
  readonly tree: SheetTree;
  /** What depends on what in the whole tree. */
  readonly graph: CircuitGraph;
  /** On the simplified circuit, each declaration that was read, in the order of the tree. */
  readonly declared: readonly Declaration[];
}

/** The first simplification a list declares that the engine evaluates, read where it is declared. A
 *  name the engine does not evaluate covers nothing (validation refuses it). */
function declarationIn(
  list: unknown,
  at: readonly string[],
  level: string,
  isTransistor: boolean,
): Declaration | undefined {
  const s = firstSimplification(list);
  if (!s) return undefined;
  const vds = s.form === 'bare' ? 'own-gate' : typeof s.vds === 'string' ? s.vds : 'NaN';
  return { name: s.name, vds, at, level, isTransistor };
}

/** A transistor's line as the simplified circuit reads it under `s`: a device that is not
 *  diode-connected is read at a drain voltage equal to its own gate voltage (the diode diagonal),
 *  or at the typed one. A diode-connected device, and any device no declaration covers, is read as
 *  stated. */
function simplifiedLine(line: TransistorLine, s: Declaration | undefined): TransistorLine {
  if (!s || line.diode === true) return line;
  return s.vds === 'own-gate'
    ? { ...line, diode: true, states: { ...line.states, vds: undefined } }
    : {
        ...line,
        states: { ...line.states, vds: { expr: s.vds, written: s.vds, at: s.level } },
      };
}

/** The finger width of a transistor, which its sheet reads as `M1__Wf`. */
const fingerScalar = (
  at: LinedSheet | TransistorLine,
  table: DeviceTable | undefined,
): Record<string, number> => {
  const width = isLine(at) && inNamesOfSheet(at) ? fingerOn(at, table) : undefined;
  return width === undefined || Number.isNaN(width) ? {} : { [FINGER]: width };
};

/** The levels of a tree from its top down. */
function openLevels(asked: Asked): Pick<Circuit, 'top' | 'levels' | 'declared'> {
  const { resolveDevice, circuit } = asked;
  const levels = new Map<string, CircuitLevel>();
  const declared: Declaration[] = [];
  const read = (
    list: unknown,
    at: readonly string[],
    level: string,
    above: Declaration | undefined,
    isTransistor = false,
  ): Declaration | undefined => {
    if (!circuit) return undefined;
    const own = declarationIn(list, at, level, isTransistor);
    if (own) declared.push(own);
    return own ?? above;
  };
  const open = (
    at: LinedSheet | TransistorLine,
    on: OnDevice,
    from: Pick<CircuitLevel, 'path' | 'depth' | 'parent' | 'member'>,
    entry: Declaration | undefined,
    chain: readonly string[],
  ): CircuitLevel => {
    const { table } = on;
    const place = placeOf(at);
    const cover = isLine(at) ? entry : read(at.simplifications, chain, from.path, entry);
    // A transistor that is a capacitor has no V_DS on any circuit, so no declaration covers it.
    const own = place.line?.capacitor ? undefined : cover;
    const line = place.line && simplifiedLine(place.line, own);
    // The names the sheet gives a meaning of its own: its params, its equations, its blocks'
    // outputs and the table's own scalars (`T`, `UT`, `w`).
    const scalars = table ? sheetScalars(table.meta) : {};
    /** The sheet whose names it is written in. */
    const names = isLine(at) && inNamesOfSheet(at) ? (from.parent?.at ?? at) : at;
    const used = new Set([
      ...place.params.map((p) => p.name),
      ...place.equations.map((e) => e.name),
      ...place.members.flatMap(namesProvided),
      ...Object.keys(scalars),
    ]);
    const below: CircuitLevel[] = [];
    const unread = new Map<Member, UnreadBlock>();
    const level: CircuitLevel = {
      ...from,
      at,
      place,
      below,
      unread,
      table,
      ...(line ? { line } : {}),
      bySimplification: own?.vds === 'own-gate' && place.line?.diode !== true,
      ...(own ? { cover: own } : {}),
      ...(line && table ? { names: tableNames(line, table, used) } : {}),
      scalars: Object.fromEntries(
        Object.entries({ ...scalars, ...fingerScalar(at, table) }).filter(
          ([n]) =>
            n === FINGER ||
            (readsScalar(names, n) &&
              ![...place.params, ...place.equations].some((x) => x.name === n)),
        ),
      ),
      // A document the evaluation already set from its tables keeps the sources read from the one the
      // sheet wrote, so the note still says what the sheet typed.
      selectors: isLine(at)
        ? []
        : (WRITTEN_SOURCES.get(at) ?? selectorSources(at, on, resolveDevice, from.depth)),
    };
    levels.set(from.path, level);
    const seen = new Set<string>();
    const isFromFile = !isLine(at) && at.fromFile;
    for (const member of place.members) {
      const found = blockRead({ on, depth: from.depth, resolveDevice, isFromFile }, member, seen);
      if (!('at' in found)) {
        unread.set(member, found);
        continue;
      }
      const path = `${from.path}${member.name}${PATH_SEP}`;
      const at = [...chain, member.name];
      below.push(
        open(
          found.at,
          found.on,
          { path, depth: from.depth + 1, parent: level, member },
          read(member.simplifications, at, from.path, cover, isFromFile && isLine(member)),
          at,
        ),
      );
    }
    return level;
  };
  return {
    top: open(asked.doc, { table: asked.table }, { path: '', depth: 0 }, undefined, []),
    levels,
    declared,
  };
}

/**
 * The circuit that `asked` describes. Its graph is read once for each structure (sameStructure) and
 * each set of names that the tables give, because the typed values of a sheet and the numbers in a
 * table change nothing about what depends on what.
 */
export function openCircuit(asked: Asked): Circuit {
  const levels = openLevels(asked);
  const origin = structureOrigin(asked.doc);
  let known = TREES.get(origin);
  if (!known) TREES.set(origin, (known = { refused: refusesNetlist(origin), byNames: new Map() }));
  const { refused, byNames } = known;
  const key = [
    levels.declared.map((d) => `${d.level}${d.at.join(PATH_SEP)}:${d.vds}`).join(),
    ...[...levels.levels.values()].map(
      (lv) => `${lv.path}${lv.names ? signatureOf(lv.names) : ''}${directionsOf(lv)}`,
    ),
  ].join('|');
  let tree = byNames.get(key);
  if (!tree) {
    const at = (path: string): CircuitLevel | undefined => levels.levels.get(path);
    tree = new SheetTree(origin, {
      lineAt: (path, line) => at(path)?.line ?? line,
      columns: (path) => {
        const names = at(path)?.names;
        return (
          names && new Set([...names.columns.values()].filter((n): n is string => n !== undefined))
        );
      },
      gives: (path, name) => at(path)?.names?.gives.has(name) ?? false,
      axes: (path) => axesOf(at(path)?.table),
      refused,
      isSimplified: levels.declared.length > 0,
    });
    byNames.set(key, tree);
  }
  return { ...levels, tree, graph: tree.graph };
}

/**
 * A sheet from a file where each operating point that the tool finds is what the circuit gives. A file
 * states `gm_id: g` with `g` to find. The line is then calculated as one that leaves out its
 * gm/ID, and `g` is the gm/ID that the transistor has. A second line that states `g` follows the first one.
 * A line that states its gm gives its current in the same way, where that needs no search.
 * A value that a requirement reads follows from that requirement, so it stays as it is. So does one of
 * `kept`, by their paths: a value that the run sets, or one that is searched for in its typed range.
 */
export function withPointsRead(doc: LinedSheet, kept: readonly string[] = []): LinedSheet {
  if (!doc.fromFile) return doc;
  let made = POINTS_READ.get(doc);
  if (!made) POINTS_READ.set(doc, (made = new Map()));
  const key = kept.join();
  const known = made.get(key);
  if (known) return known;
  const within = (block: string): string[] =>
    kept.flatMap((path) => {
      const start = `${block}${PATH_SEP}`;
      return path.startsWith(start) ? [path.slice(start.length)] : [];
    });
  const below = mapMembers(doc, (b) =>
    isLine(b) || !b.doc || b.params ? b : { ...b, doc: withPointsRead(b.doc, within(b.name)) },
  );
  const stays = new Set(kept);
  const sides = Object.entries(doc.required ?? {}).flat();
  // A requirement on a gm reads the gm/ID of the transistor too (openOf in structure.ts).
  const points = doc.transistors.flatMap((line) =>
    isSetByGm(line) && sides.some((side) => side.trim() === joinProvide(line.name, 'gm'))
      ? (line.states.gm_id?.written ?? [])
      : [],
  );
  const required = namesBehind(doc, [...sides, ...points]);
  const from = new Map<string, { line: string; quantity: string }>();
  const gives = ({ states }: TransistorLine, q: string, name: string): boolean =>
    q === 'id'
      ? !!states.gm && !treeOf(doc).graph.searched.flat().includes(name)
      : q !== 'L' && widthInvariant(q);
  for (const { name, open } of doc.params) {
    if (open !== 'find' || required.has(name) || stays.has(name)) continue;
    for (const line of doc.transistors) {
      const quantity = Object.keys(line.states).find(
        (q) => line.states[q]?.written.trim() === name && gives(line, q, name),
      );
      if (quantity && !from.has(name)) from.set(name, { line: line.name, quantity });
    }
  }
  const leavesOut = (line: TransistorLine): TransistorLine => {
    const own = [...from.values()].filter((x) => x.line === line.name);
    if (!own.length) return line;
    const states = Object.entries(line.states).filter(([q]) => !own.some((x) => x.quantity === q));
    return { ...line, states: Object.fromEntries(states) };
  };
  const out: LinedSheet = !from.size
    ? below
    : {
        ...below,
        transistors: below.transistors.map(leavesOut),
        params: below.params.map((p) => {
          const at = from.get(p.name);
          if (!at) return p;
          const { open: _, ...rest } = p;
          return { ...rest, expr: joinProvide(at.line, at.quantity) };
        }),
      };
  made.set(key, out);
  if (out !== doc) {
    STATED.set(out, asStated(doc));
    const origin = structureOrigin(doc);
    if (origin !== doc) sameStructure(out, withPointsRead(origin, kept));
  }
  return out;
}

/** The operating points of a sheet that withPointsRead reads from their transistors although a range is typed
 *  for them, by their paths. A current is read in any case. */
export const typedPoints = (doc: LinedSheet, path = ''): string[] => [
  ...doc.params.flatMap((p) => {
    const quantity = p.open || !p.expr || !hasEnd(p) ? undefined : splitProvide(p.expr)?.[1];
    return quantity === undefined || quantity === 'id' ? [] : [`${path}${p.name}`];
  }),
  ...doc.blocks.flatMap((b) => (b.doc ? typedPoints(b.doc, `${path}${b.name}${PATH_SEP}`) : [])),
];

const POINTS_READ = new WeakMap<LinedSheet, Map<string, LinedSheet>>();
const STATED = new WeakMap<LinedSheet, LinedSheet>();

/** A sheet as its file states it, before withPointsRead and withSearches. */
export const asStated = (doc: LinedSheet): LinedSheet => STATED.get(doc) ?? doc;

/** The names that some expressions of a sheet read, with those that its values and equations read on the
 *  way. */
function namesBehind(doc: LinedSheet, expressions: readonly string[]): Set<string> {
  const said = new Map(
    [...doc.params, ...doc.equations].map(({ name, expr }) => [name, expr] as const),
  );
  return reach(expressions.flatMap(namesOf), (n) => namesOf(said.get(n)));
}

/** A sheet from a file with the values that its wiring needs a search for (SheetTree.searches) beside its
 *  own values, in each sheet of the tree. */
export function withSearches(asked: Asked): LinedSheet {
  if (!asked.doc.fromFile) return asked.doc;
  const { searches } = openCircuit(asked).tree;
  const within = (doc: LinedSheet, path: string): LinedSheet => {
    const found = searches.get(path) ?? [];
    const below = mapMembers(doc, (b) =>
      isLine(b) || !b.doc ? b : { ...b, doc: within(b.doc, `${path}${b.name}${PATH_SEP}`) },
    );
    const others = doc.params.filter((p) => !found.some(({ name }) => name === p.name));
    return found.length ? { ...below, params: [...others, ...found] } : below;
  };
  const out = within(asked.doc, '');
  if (out !== asked.doc) {
    STATED.set(out, asStated(asked.doc));
    sameStructure(out, asked.doc);
  }
  return out;
}

const TREES = new WeakMap<
  LinedSheet,
  { readonly refused: boolean; readonly byNames: Map<string, SheetTree> }
>();

const refusesNetlist = (doc: LinedSheet): boolean => statesWiring(doc) && netlistRefused(doc);

/** What the graph reads of a table's names, as text. */
const signatureOf = ({ gives, columns }: TableNames): string =>
  `(${[...gives].join()};${[...columns.values()].join()})`;

/** The directions of the axes of a level's table, as text: they set the signs of its transistor. */
const directionsOf = ({ line, table }: CircuitLevel): string => {
  const { axis = 0, bodyAxis } = axesOf(line && table);
  return `/${axis}/${bodyAxis}`;
};

/** What a block that is not evaluated would provide to `parent`, as the parent reads it: the keys
 *  its sheet declares, or, where its sheet is not known or not read (a reference no library answers,
 *  a format this app does not read), every `block__key` name the parent reads. */
export function providesOf(parent: LinedSheet, block: Member): string[] {
  const at = belowOf(block);
  if (at && (isLine(at) || (formatOf(at) !== 'unknown' && Array.isArray(at.provides))))
    return [...placeOf(at).provides];
  const prefix = joinProvide(block.name, '');
  const read = docExpressions(parent).flatMap(namesOf);
  return [...new Set(read.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)))];
}
