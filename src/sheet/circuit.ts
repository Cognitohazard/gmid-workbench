// The circuit that one evaluation calculates: each sheet and each transistor of the tree, with the
// table it is sized on, how the circuit reads it, and what stands in the way of evaluating it. On
// the simplified circuit, a transistor that a declared simplification covers is read as that
// declaration says. One graph says what depends on what (structure.ts), with the names that the
// tables give, and everything that asks about dependence reads that graph. Pure; zero DOM.

import { widthInvariant } from '../derive';
import { namesOf } from '../expr';
import type { DeviceTable } from '../types';
import { noTableMessage } from './describe';
import { deviceFor, type OnDevice } from './devices';
import {
  belowOf,
  isLine,
  namesProvided,
  lineSizedFrom,
  partWord,
  placeOf,
  readsScalar,
  valuesSet,
  type LinedSheet,
  type Member,
  type SwitchState,
  type Place,
  type TransistorLine,
  mapMembers,
  FINGER,
  fingerOn,
} from './lines';
import { axesOf, typedNumber, type Placed } from './forms';
import { statesWiring } from './flat';
import { docExpressions } from './sites';
import { hasEnd, hasRange } from './relations';
import { type CircuitGraph, reach, restsOn, searchedBehind } from './graph';
import { SheetTree, treeOf } from './structure';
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
  type SimplificationName,
  type SheetVar,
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

/** Resolve a device id to its lookup table, for a transistor that names its own device, with fingers of
 *  `finger` [m] where the sheet states a finger width. The resolver may also say how to name a binding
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
   *  transistor that names no device is bound by (bindDeclaredPolarity). */
  readonly byPolarity?: (polarity: 'n' | 'p', process: string) => readonly string[];
};

/** A transistor or a block that is not evaluated, and why. */
export interface UnreadMember {
  message: string;
  /** The device of a transistor, where that is why. */
  device?: NotReadData['device'];
  /** It is this name's only one, so what it would provide is withheld on it: what reads that follows from
   *  this one, rather than failing on a name that is not defined. A second one of a name provides nothing
   *  of its own, because the first one does, and one without a name declares nothing. */
  own?: boolean;
  /** The values its parent sets that are no param of it, where that is why. */
  notParams?: readonly string[];
}

/**
 * What a transistor or a block is evaluated on with its device, or why it is not evaluated: it has no name,
 * its name is used twice, it has no sheet, it is nested too deep, it has no table, or its parent sets a
 * value that is no param of it. Without that value it is another design than the author wrote. `seen` holds
 * the names of the ones before it, and this one's is added.
 */
function memberRead(
  { on, resolveDevice, depth }: { on: OnDevice; depth: number } & Pick<Asked, 'resolveDevice'>,
  member: Member,
  seen: Set<string>,
): { at: LinedSheet | TransistorLine; on: OnDevice } | UnreadMember {
  const { name } = member;
  const what = partWord(member);
  if (!name.trim()) return { message: `a ${what} has an empty name` };
  const again = seen.has(name);
  seen.add(name);
  const at = belowOf(member);
  if (!at) return { message: `block "${name}" has no sheet`, own: !again };
  if (again)
    return {
      message: `duplicate ${what} name "${name}" — the ${what} was skipped, not silently merged`,
    };

  if (depth >= MAX_BLOCK_DEPTH)
    return {
      message: `block "${name}": composition nested deeper than ${MAX_BLOCK_DEPTH}`,
      own: true,
    };
  // A transistor without a table is refused here with the reason, before the sizing raises the general
  // "no device to size against".
  if (isLine(member)) {
    const own = deviceFor(member, on, resolveDevice);
    const { without: device } = own;
    if (device) return { message: noTableMessage(name, device), device, own: true };
    return { at, on: own };
  }
  const { params } = placeOf(at);
  const notParams = Object.keys(valuesSet(member)).filter((k) => !params.some((p) => p.name === k));
  if (notParams.length)
    return {
      message: `block "${name}": override "${notParams[0]}" does not match any child param`,
      own: true,
      notParams,
    };
  return { at, on };
}

/** A simplification that covers a transistor, as it is declared. */
export interface Declaration {
  readonly name: SimplificationName;
  /** The drain voltage the transistor is read at: its own gate voltage, or the expression typed. */
  readonly vds: 'own-gate' | string;
  /** Where it is declared: the path of the block whose sheet or entry declares it. */
  readonly at: readonly string[];
  /** The level whose names the typed voltage reads, as a path prefix. */
  readonly level: string;
  /** Whether it is declared on a transistor. */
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
  /** Those that are not, each with why. */
  readonly unread: ReadonlyMap<Member, UnreadMember>;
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
  /** The names of its resistors of 0 Ω. */
  readonly wires: ReadonlySet<string>;
  /** Whether the typed values give one of its resistors less than 0 Ω. */
  readonly isBelowZero: boolean;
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

/** Whether a transistor of the circuit is read as a diode only because a declaration says so. The nodes then do not
 *  say what its current is. */
export const isSimplified = ({ levels }: Circuit): boolean =>
  [...levels.values()].some((level) => level.bySimplification);

/** The transistors of a simplified circuit that are read at a V_DS that is not that of their nodes, by their paths: at a
 *  typed one, or at their V_GS where this gives none. */
export const drainsApart = ({
  levels,
}: Circuit): ReadonlyMap<string, { readonly expr: string; readonly at: string } | undefined> =>
  new Map(
    [...levels.values()].flatMap(
      ({
        path,
        line,
        place,
        cover,
        bySimplification,
      }): (readonly [string, { readonly expr: string; readonly at: string } | undefined])[] => {
        if (bySimplification) return [[path, undefined] as const];
        const isTyped = !!line && !!cover && place.line?.diode !== true;
        return isTyped ? [[path, { expr: cover.vds, at: cover.level }] as const] : [];
      },
    ),
  );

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
        states: { ...line.states, vds: { expr: s.vds, at: s.level } },
      };
}

/** The finger width of a transistor, which its sheet reads as `M1__Wf`. */
const fingerScalar = (
  at: LinedSheet | TransistorLine,
  table: DeviceTable | undefined,
): Record<string, number> => {
  const width = isLine(at) ? fingerOn(at, table) : undefined;
  return width === undefined || Number.isNaN(width) ? {} : { [FINGER]: width };
};

/** The resistors of a level whose resistance follows from the typed values, by name. */
function typedOhms(level: Placed): Map<string, number> {
  const parts = isLine(level.at) ? [] : (level.at.elements ?? []);
  return new Map(
    parts.flatMap(({ name, kind, value }) => {
      const ohms = kind === 'R' ? typedNumber(value, level) : undefined;
      return ohms === undefined ? [] : [[name, ohms] as const];
    }),
  );
}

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
    const names = isLine(at) ? (from.parent?.at ?? at) : at;
    const used = new Set([
      ...place.params.map((p) => p.name),
      ...place.equations.map((e) => e.name),
      ...place.members.flatMap(namesProvided),
      ...Object.keys(scalars),
    ]);
    const below: CircuitLevel[] = [];
    const unread = new Map<Member, UnreadMember>();
    const ohms = typedOhms({ ...from, at });
    const level: CircuitLevel = {
      ...from,
      at,
      place,
      wires: new Set([...ohms.keys()].filter((name) => ohms.get(name) === 0)),
      isBelowZero: [...ohms.values()].some((R) => R < 0),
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
    };
    levels.set(from.path, level);
    const seen = new Set<string>();
    for (const member of place.members) {
      const found = memberRead({ on, depth: from.depth, resolveDevice }, member, seen);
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
          read(member.simplifications, at, from.path, cover, isLine(member)),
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
 * table change nothing about what depends on what. A typed resistance of 0 Ω is the exception.
 */
export function openCircuit(asked: Asked): Circuit {
  const levels = openLevels(asked);
  const origin = structureOrigin(asked.doc);
  let known = TREES.get(origin);
  if (!known) TREES.set(origin, (known = { refused: refusesNetlist(origin), byNames: new Map() }));
  const { byNames } = known;
  const refused = known.refused || [...levels.levels.values()].some((lv) => lv.isBelowZero);
  const key = [
    String(refused),
    levels.declared.map((d) => `${d.level}${d.at.join(PATH_SEP)}:${d.vds}`).join(),
    ...[...levels.levels.values()].map(
      (lv) =>
        `${lv.path}${lv.names ? signatureOf(lv.names) : ''}${directionsOf(lv)}${[...lv.wires].join()}`,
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
      wires: (path) => at(path)?.wires,
    });
    byNames.set(key, tree);
  }
  return { ...levels, tree, graph: tree.graph };
}

/**
 * A sheet from a file where each operating point that the tool finds is what the circuit gives. A file
 * states `gm_id: g` with `g` to find. The line is then calculated as one that leaves out its
 * gm/ID, and `g` is the gm/ID that the transistor has. A second line that states `g` follows the first one.
 * A line that states another quantity gives its current in the same way, where the current has no range to search.
 * A value that a requirement reads follows from that requirement, so it stays as it is. So does one of
 * `kept`, by their paths: a value that the run sets, or one that is searched for in its typed range.
 */
export const withPointsRead = (doc: LinedSheet, kept: readonly string[] = []): LinedSheet =>
  withCurrentsRead(pointsRead(doc, kept));

function pointsRead(doc: LinedSheet, kept: readonly string[]): LinedSheet {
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
    isLine(b) || !b.doc || b.params ? b : { ...b, doc: pointsRead(b.doc, within(b.name)) },
  );
  const stays = new Set(kept);
  const sides = Object.entries(doc.required ?? {}).flat();
  const required = namesBehind(doc, sides);
  const from = new Map<string, { readonly line: string; readonly quantity: string }>();
  /** What the line of a transistor states beside a quantity to set it. */
  const beside = (line: TransistorLine, q: string): string[] =>
    lineSizedFrom(line).filter((other) => other !== q);
  /** Whether a transistor gives a quantity that grows with its width, from what its line states beside it. A value with
   *  a range is searched for there instead. */
  const givesScaled = (line: TransistorLine, q: string, p: SheetVar): boolean =>
    !hasRange(p) && beside(line, q).some((other) => other !== 'W' && !widthInvariant(other));
  for (const p of doc.params) {
    const { name, open } = p;
    if (open !== 'find' || required.has(name) || stays.has(name)) continue;
    const readers = doc.transistors.flatMap((line) => {
      const quantity = Object.keys(line.states).find(
        (q) =>
          line.states[q]?.expr.trim() === name &&
          q !== 'L' &&
          (widthInvariant(q) || givesScaled(line, q, p)),
      );
      return quantity ? [{ line: line.name, quantity, by: beside(line, quantity).length }] : [];
    });
    // One that states something beside the value gives it, and the others follow.
    const giver = readers.find(({ by }) => by > 0) ?? readers[0];
    if (giver) from.set(name, giver);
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
    if (origin !== doc) sameStructure(out, pointsRead(origin, kept));
  }
  return out;
}

/** The quantities that a transistor has at one gate voltage only. Several gate voltages can give one of the others,
 *  such as a gds. */
const AT_ONE_GATE: ReadonlySet<string> = new Set(['gm_id', 'vgs', 'id_w']);

/** Those that a transistor has at one gate voltage for its current, because they give its gm/ID. */
const AT_ONE_GATE_BY_CURRENT: ReadonlySet<string> = new Set([...AT_ONE_GATE, 'gm', 'vstar']);

/**
 * A sheet where a transistor with a typed width is placed by this width and its current, if the circuit gives that
 * current. One gate voltage gives it, so a search over a node voltage follows one transistor. The other quantity that
 * the line states is then one more that the circuit has to meet, like those in `required`. A line whose
 * current the circuit does not give stays as it is, and so does one that would need another search.
 *
 * The circuit has to meet both quantities of a line such as a gm with a gds, if the drain, source or body voltage is
 * open. Several gate voltages can have both at each trial of this voltage, so the gate voltage is found with it. The
 * same holds for one such quantity beside a current.
 */
function withCurrentsRead(doc: LinedSheet): LinedSheet {
  const known = CURRENTS_READ.get(doc);
  if (known) return known;
  const origin = structureOrigin(doc);
  const own = origin === doc ? metInstead(doc) : undefined;
  const from = own ? undefined : withCurrentsRead(origin);
  const out = metByCircuit(doc, own ?? BY_CURRENT.get(origin) ?? new Map());
  if (own) BY_CURRENT.set(doc, own);
  CURRENTS_READ.set(doc, out);
  if (out !== doc) {
    STATED.set(out, asStated(doc));
    if (from) sameStructure(out, from);
  }
  return out;
}

/** The quantities that the circuit has to meet in place of the lines that state them, by the path of the transistor. */
type MetByCircuit = ReadonlyMap<string, readonly string[]>;

/** The quantities that withCurrentsRead takes from the lines of a tree. */
function metInstead(doc: LinedSheet): MetByCircuit {
  const lines = [...treeOf(doc).levels.values()].flatMap(({ path, line }) => {
    const all = line ? atSeveralGates(line, isLengthOpen(treeOf(doc), path)) : [];
    // Whether a width or a quantity such as a gm/ID stays on the line, which then places the transistor by its current.
    const isPlacedBeside = (met: readonly string[]): boolean =>
      lineSizedFrom(line!).some((q) => q !== 'id' && !met.includes(q));
    return all.length ? [{ path, all, isPlacedBeside }] : [];
  });
  const chosen = new Map<string, readonly string[]>();
  const isSearched = (of: LinedSheet, ids: readonly string[]): boolean =>
    searchedBehind(treeOf(of).graph, ids).length > 0;
  let searches: number | undefined;
  for (const { path, all, isPlacedBeside } of lines) {
    // A length is searched for around the voltages. At each length, one gate voltage gives a gm beside a current, so
    // the gm stays on the line where no node gives this voltage.
    const isAtLengths = isLengthOpen(treeOf(doc), path) && !isGiven(treeOf(doc).graph, path, 'vgs');
    const isOne = all.length > 1 && isAtLengths;
    const met = isOne ? all.filter((q) => !AT_ONE_GATE_BY_CURRENT.has(q)) : all;
    if (!met.length || !isPlacedBeside(met)) continue;
    searches ??= treeOf(doc).graph.searched.flat().length;
    const { graph } = treeOf(metByCircuit(doc, new Map([...chosen, [path, met]])));
    const found = graph.searched.flat().length;
    // Each value that is searched for has a relation of its own.
    const isWhole = !graph.cycles.length && graph.sets.flatMap((s) => s.params).length === found;
    const isPlaced =
      isGiven(graph, path) || (isGiven(graph, path, 'vgs') && !isGateFromLine(graph, path, met));
    if (isPlaced && isWhole && found <= searches) chosen.set(path, met);
  }
  for (const { path, all, isPlacedBeside } of lines) {
    if (chosen.has(path) || isPlacedBeside(all)) continue;
    const isOpen = isSearched(metByCircuit(doc, chosen), [`d:${path}vds`, `d:${path}vsb`]);
    const met = new Map([...chosen, [path, all] as const]);
    if (isOpen && isGiven(treeOf(metByCircuit(doc, met)).graph, path)) chosen.set(path, all);
  }
  return chosen;
}

/** Whether the length of the transistor at `path` is found among the stored ones, or follows from one that is. */
const isLengthOpen = ({ graph, targets }: SheetTree, path: string): boolean =>
  [...restsOn(graph, { reads: [`d:${path}L`] })].some((id) => targets.has(id));

/** Whether an open gate voltage of a transistor follows from its line: where nothing else is open, and where the line
 *  states a gm at a known length, which grows with the gate voltage up to its peak. */
function isGateFromLine(graph: CircuitGraph, path: string, met: readonly string[]): boolean {
  const isOpen = (q: string): boolean => searchedBehind(graph, [`d:${path}${q}`]).length > 0;
  const isSet = (met.join() === 'gm' || !['vds', 'vsb'].some(isOpen)) && !isOpen('L');
  return isOpen('vgs') && isSet;
}

/** Whether the circuit gives the current of the transistor at `path`. */
const isGiven = ({ relations }: CircuitGraph, path: string, q = 'id'): boolean =>
  relations.some(({ kind, determines }) => kind === 'given' && determines === `d:${path}${q}`);

/** The quantities that set a transistor beside its width or its current, where several gate voltages can give them: one,
 *  or two that give the width too. Where its length is searched for, a gm/ID beside a width is one more, because the
 *  length has to give it. */
function atSeveralGates(line: TransistorLine, isLengthSearched: boolean): string[] {
  const set = lineSizedFrom(line);
  const others = set.filter((q) => q !== 'W' && q !== 'id');
  if (others.some((q) => line.states[q]?.at !== undefined)) return [];
  const isByCurrent = others.length === 1 && !set.includes('W');
  const atOne = isByCurrent ? AT_ONE_GATE_BY_CURRENT : AT_ONE_GATE;
  const isMet = (q: string): boolean => q === 'gm_id' && isLengthSearched && set.includes('W');
  return others.filter((q) => !atOne.has(q) || isMet(q));
}

/** A sheet where the circuit has to meet the quantities `met` of its transistors. */
function metByCircuit(doc: LinedSheet, met: MetByCircuit, path = ''): LinedSheet {
  if (![...met.keys()].some((p) => p.startsWith(path))) return doc;
  const required: Record<string, string> = {};
  const out = mapMembers(doc, (b) => {
    if (!isLine(b)) {
      const below = b.doc && metByCircuit(b.doc, met, `${path}${b.name}${PATH_SEP}`);
      return below === b.doc ? b : { ...b, doc: below };
    }
    const own = met.get(`${path}${b.name}${PATH_SEP}`);
    if (!own) return b;
    for (const q of own) required[joinProvide(b.name, q)] = b.states[q]!.expr;
    const states = Object.fromEntries(Object.entries(b.states).filter(([q]) => !own.includes(q)));
    return { ...b, states, met: own };
  });
  return Object.keys(required).length
    ? { ...out, required: { ...out.required, ...required } }
    : out;
}

const CURRENTS_READ = new WeakMap<LinedSheet, LinedSheet>();
const BY_CURRENT = new WeakMap<LinedSheet, MetByCircuit>();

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
  const { searches } = openCircuit(asked).tree;
  const within = (doc: LinedSheet, path: string): LinedSheet => {
    const found = searches.get(path) ?? [];
    const below = mapMembers(doc, (b) =>
      isLine(b) || !b.doc ? b : { ...b, doc: within(b.doc, `${path}${b.name}${PATH_SEP}`) },
    );
    const others = doc.params.filter((p) => !found.some(({ name }) => name === p.name));
    // Two sheets with one structure share the searches, and each keeps the value of its own design.
    const own = found.map((p): SheetVar => {
      const { inDesign } = doc.params.find(({ name }) => name === p.name) ?? {};
      return inDesign === p.inDesign ? p : { ...p, inDesign };
    });
    return found.length ? { ...below, params: [...others, ...own] } : below;
  };
  const out = within(asked.doc, '');
  if (out !== asked.doc) {
    STATED.set(out, asStated(asked.doc));
    UNSEARCHED.set(out, asked.doc);
    sameStructure(out, asked.doc);
  }
  return out;
}

/** Each sheet from withSearches, without its searches. */
const UNSEARCHED = new WeakMap<LinedSheet, LinedSheet>();

/** A sheet with the lengths that are known, for what follows from its statements alone. */
export interface KnownLengths {
  readonly sheet: LinedSheet;
  /** Its circuit, which is opened at the first call. */
  readonly circuit: () => Circuit;
}

/** The sheet of `asked` where some of the lengths that it finds from exact targets are typed, by their paths. A target
 *  says nothing of the circuit at its length. */
export function withLengths(asked: Asked, lengths: ReadonlyMap<string, number>): KnownLengths {
  const doc = UNSEARCHED.get(asked.doc) ?? asked.doc;
  const { targets } = openCircuit(asked).tree;
  const met = new Set(
    [...lengths.keys()].flatMap((name) => {
      const at = targets.get(`p:${name}`)?.at;
      return at ? [`${at.sheet}${at.name}`] : [];
    }),
  );
  const within = (sheet: LinedSheet, path: string): LinedSheet => {
    const below = mapMembers(sheet, (b) =>
      isLine(b) || !b.doc ? b : { ...b, doc: within(b.doc, `${path}${b.name}${PATH_SEP}`) },
    );
    const params = sheet.params.map((p): SheetVar => {
      const value = lengths.get(`${path}${p.name}`);
      const { open: _open, relation: _relation, ...typed } = p;
      return value === undefined ? p : { ...typed, value };
    });
    const required = Object.entries(sheet.required ?? {}).filter(([k]) => !met.has(`${path}${k}`));
    return { ...below, params, required: Object.fromEntries(required) };
  };
  const sheet = within(doc, '');
  const stated = asStated(doc);
  if (stated !== doc) STATED.set(sheet, within(stated, ''));
  const typed = { ...asked, doc: sheet };
  let opened: Circuit | undefined;
  return {
    sheet,
    circuit: () => (opened ??= openCircuit({ ...typed, doc: withSearches(typed) })),
  };
}

const OPENED = new WeakMap<LinedSheet, Map<string, LinedSheet>>();

/** A sheet in which some switches are taken for `states`, each by its path. */
export const withSwitchStates = (
  sheet: LinedSheet,
  states: ReadonlyMap<string, SwitchState>,
): LinedSheet =>
  withLinesAs(sheet, states, ({ off, switchIs }) => switchIs ?? (off?.isOpen ? 'open' : 'off'));

/** A sheet in which some transistors conduct both ways, each by its path. A current turns round in triode, so none of
 *  them is required in saturation. */
export const withBothWays = (sheet: LinedSheet, paths: readonly string[]): LinedSheet =>
  withLinesAs(
    sheet,
    new Map(paths.map((path) => [path, { bothWays: true, region: 'none' } as const])),
    () => 'both ways',
  );

/** A sheet in which the lines of some transistors state something else, each by its path. `keyOf` says it as text. */
function withLinesAs<T extends Partial<TransistorLine>>(
  sheet: LinedSheet,
  states: ReadonlyMap<string, T>,
  keyOf: (state: T) => string,
): LinedSheet {
  const within = (doc: LinedSheet, path: string): LinedSheet => {
    const out = mapMembers(doc, (m) => {
      const at = `${path}${m.name}`;
      if (!isLine(m)) return m.doc ? { ...m, doc: within(m.doc, `${at}${PATH_SEP}`) } : m;
      const state = states.get(at);
      return state ? { ...m, ...state } : m;
    });
    const stated = asStated(doc);
    if (stated !== doc) STATED.set(out, within(stated, path));
    return out;
  };
  // The runs of one sheet share a graph where the same switches are in the same states.
  const origin = structureOrigin(sheet);
  let known = OPENED.get(origin);
  if (!known) OPENED.set(origin, (known = new Map()));
  const key = [...states].map(([path, state]) => `${path}:${keyOf(state)}`).join();
  const out = within(sheet, '');
  const first = known.get(key);
  if (first) sameStructure(out, first);
  else known.set(key, out);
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
  if (at && (isLine(at) || Array.isArray(at.provides))) return [...placeOf(at).provides];
  const prefix = joinProvide(block.name, '');
  const read = docExpressions(parent).flatMap(namesOf);
  return [...new Set(read.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)))];
}
