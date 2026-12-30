// The count of the statements of a sheet. A circuit needs a certain number of them, and each has to
// say something that the rest of the sheet doesn't. The count names each statement that is one too many,
// with the others that can go in its place, and each place where one is missing.
//
// A maximum matching gives each unknown the one relation that sets it (relations.ts). A statement that
// is left over is one too many, and an unknown that is left over is still to set. A field that is empty
// is still to set in any case. A value that is marked for the tool to find counts as set. Pure; zero DOM.

import { nodeVoltageName, type ExprNode } from '../expr';
import type { NetlistAbout } from '../types';
import { lineText, placeLine, wrongText } from './describe';
import { paramLabelOf } from './labels';
import {
  originOfPart,
  type Counted,
  type GateOptions,
  type OpenBlocker,
  type StructureFinding,
} from './gate';
import { factorsOf, parseExpr, rankOf, type Poly } from './linear';
import { isSameEntry, type LinedSheet, type PartEntry } from './lines';
import { repeatsOf } from './repeats';
import { setBy } from './setters';
import {
  Relations,
  graphOf,
  isOfPoint,
  placeOfValue,
  sheetPath,
  hasRange,
  type CircuitNode,
  type NodeKind,
  type Relation,
  type Said,
  type StatementPlace,
  type Undefined,
} from './relations';
import { flatCircuit, openSwitchesAt, wireAt, type FlatUnknown } from './flat';
import { independentOf } from '../derive';
import { oneTerminalNodes } from './nodes';
import { withPointsRead } from './circuit';
import { decomposeGraph, reach } from './graph';
import { partsOf, type Level, type SheetNames, type TableNames } from './meaning';
import { SheetTree } from './structure';
import { PATH_SEP, SIZING_QUANTITIES, isMadeName, isNeeded } from './types';
import { nodeId } from './voltages';

export type { StatementPlace } from './relations';

/** Statements that repeat or contradict each other, so that one of them has to go. */
export interface TooMany {
  /** The statement to clear first, and then the others that can go in its place. */
  readonly statements: readonly StatementPlace[];
  /** The one of them that says nothing new after those that stay before it. Absent where it is an
   *  equation or a law of the circuit. */
  readonly extra?: StatementPlace;
  /** The nodes whose current balance takes part in it. One of a block has the path of the block before
   *  it, as in `bias.vb`. */
  readonly balances: readonly string[];
  /** The value that the tool can find instead, so that every other statement stays: a resistor, or else a
   *  voltage that only gates read. */
  readonly find?: StatementPlace;
}

/** A field that is still empty, or a statement that is missing on the line of a transistor. */
export interface LeftToSet {
  readonly at: StatementPlace;
  /** The other places where a statement would do the same. */
  readonly instead: readonly StatementPlace[];
  /** The statement that gives the value of an empty field already. The list is empty where the circuit
   *  gives it, and absent where nothing does. */
  readonly givenBy?: readonly StatementPlace[];
}

/** A value that the tool finds, because it is marked with `find`. */
export interface Found {
  readonly at: StatementPlace;
  /** The statement that sets it. Absent where the requirements and the goal have to. */
  readonly setBy?: StatementPlace;
}

export interface StatementCount {
  /** The statements that read a name which nothing defines. Each counts as one that sets its value, and no
   *  conflict names it. */
  readonly unread: readonly Undefined[];
  readonly tooMany: readonly TooMany[];
  readonly left: readonly LeftToSet[];
  /** The nodes whose currents all flow one way, with the transistors on each. No voltage balances them, so
   *  what is missing is a part and not a statement. */
  readonly oneWay: readonly NetlistAbout[];
  /** The nodes that only one terminal names, while a node has no voltage. The name of one of them is
   *  mostly a mistake, so `left` then leaves out every node voltage. */
  readonly oneTerminal: readonly NetlistAbout[];
  readonly found: readonly Found[];
  /** How many values the requirements and the goal pick. */
  readonly choices: number;
  /** The names of the lengths of the sheet itself among them. */
  readonly lengths: readonly string[];
  /** The values to find that only a search can give, and that have no range to search. A range has both of
   *  its ends. */
  readonly noRange: readonly StatementPlace[];
  /** The values that are an operating point, which is a length, a gm/ID or a voltage, by their ids in the
   *  structure of the sheet. */
  readonly points: ReadonlySet<string>;
  /** What nothing gives while a part is not supported, because it follows from the current of the part.
   *  Each unknown comes with the names of the parts that it follows from. */
  readonly withheld: ReadonlyMap<string, readonly string[]>;
  /** The unknowns that have no one value until each statement that is missing is there, each one that is too
   *  many is gone and each part that is left out is corrected, by their ids in the structure of the sheet. A
   *  value to pick is one of them. */
  readonly open: ReadonlySet<string>;
}

export interface CountOptions {
  /** Which statements stay where there are too many: the ones with the lower number. */
  readonly order?: (at: StatementPlace) => number;
  /** The statement that the designer changed last. It is the first one to clear. */
  readonly last?: StatementPlace;
  /** The names that the table of each transistor has, by the path of the transistor. */
  readonly columns?: TableNames['columns'];
}

/** Counts the statements of a sheet with those of its blocks. */
export const countStatements = (sheet: LinedSheet, options?: CountOptions): StatementCount =>
  countOf(sheet, options).count;

/** The values that follow from the typed numbers alone. */
function knownIn({ fixed, algebra, absent }: Relations): ReadonlySet<string> {
  const known = new Set(fixed.keys());
  for (let size = -1; size < known.size;) {
    size = known.size;
    for (const { id, reads } of algebra)
      if (!absent.has(id) && reads.every((x) => x === id || known.has(x))) known.add(id);
  }
  return known;
}

/** Each quantity of a transistor that follows from other ones of it by a definition, with these. A transistor with a gm
 *  and a gds has their ratio too, so a stated gm/gds sets nothing more on it. */
function definedTwice(all: Relations, statements: readonly Relation[]): Relation[][] {
  const known = knownIn(all);
  const stated = new Map<string, Map<string, Relation>>();
  for (const r of statements) {
    const { kind, path, name } = partsOf(statedBy(r) ?? '');
    if (kind !== 'device' || !SIZING_QUANTITIES.includes(name)) continue;
    if (!r.reads.every((id) => id === statedBy(r) || known.has(id))) continue;
    stated.set(path, (stated.get(path) ?? new Map()).set(name, r));
  }
  return [...stated.values()].flatMap((of) => {
    const own = independentOf([...of.keys()], AXES);
    const follows = (q: string, from: readonly string[]): boolean =>
      !independentOf([...from, q], AXES).includes(q);
    return [...of].flatMap(([q, r]) => {
      if (own.includes(q)) return [];
      const behind = own.filter(
        (x) =>
          !follows(
            q,
            own.filter((other) => other !== x),
          ),
      );
      return [[r, ...behind.map((x) => of.get(x)!)]];
    });
  });
}
const AXES = ['l', 'vds', 'vsb'];

/** The unknown that a statement is about. */
const statedBy = ({ at, said, reads }: Relation): string | undefined =>
  at?.list === 'required' ? said?.[0].binds[said[0].expr.trim()] : reads[0];

/** The count, and what waits for each thing in it that the designer still has to do. */
function countOf(
  sheet: LinedSheet,
  { order = keepFirst, last, columns }: CountOptions = {},
): { count: StatementCount; tree: SheetNames; blockers: () => OpenBlocker[] } {
  const all = new Relations(sheet, columns);
  const statements = [...all.statements].sort((a, b) => order(a.at!) - order(b.at!));
  // A statement that only repeats the laws of the circuit sets nothing, so it goes before any other.
  const isRead = ({ id }: Relation): boolean => !all.unread.has(id);
  const conflicts = [...repeatsOf(all), ...definedTwice(all, statements)].filter((conflict) =>
    conflict.every(isRead),
  );
  // Kirchhoff's current law gives the voltage of each of these nodes, so there is nothing to find.
  for (const [w, at] of all.toFind) {
    const balance = all.laws.find((r) => r.node === w);
    if (balance) conflicts.push([{ id: `f:${nodeId(w)}`, reads: [nodeId(w)], at }, balance]);
  }
  const again = new Set(conflicts.map(([r]) => r));
  const every = distinct([...all.laws, ...all.algebra, ...statements]);
  const said = every.filter((r) => isRead(r) && !again.has(r));
  const unread = every.filter((r) => !isRead(r));

  // A statement can be a sum of others, such as the current of a tail and those of its two halves. The
  // matching can still find an unknown for it, so these go first.
  const sums = said.filter((r) => r.form);
  const repeated = rankOf(sums.map((r) => unsettled(r.form!, all.fixed))).sums;
  for (const { row, of } of repeated) conflicts.push([row, ...of].map((i) => sums[i]));
  const out = new Set(repeated.map(({ row }) => sums[row]));

  // The tool finds each of these values, so one counts as set where no statement gives it.
  const marked = all.open.filter(({ p }) => p.open !== 'empty');
  const isTop = marked.some(({ lv }) => !lv.parent);
  const lengths = new Set(isTop ? [...setBy(sheet, 'L').keys()].map((name) => `p:${name}`) : []);
  // The search from the requirements finds a length and no other value. So a length counts as set first, and
  // another value counts only after the usual statements that the lines of transistors lack.
  const finds = all.finds();
  const isLength = (r: Relation): boolean => lengths.has(r.reads[0]);
  const others = finds.filter((r) => !isLength(r));
  const typed = [
    ...said.filter((r) => !out.has(r)),
    ...all.known,
    ...unread,
    ...finds.filter(isLength),
  ];
  const stated = [...typed, ...others];
  const given = [...typed, ...givenByParts(all, stated)];
  const { under } = decomposeGraph(graphOf(given));
  const { onLines, elsewhere } = placesToSet(all, new Set(under));
  const places = [...onLines, ...elsewhere];
  const relations = [...given, ...onLines, ...others, ...elsewhere];
  const settled = settledIn(relations);
  for (const r of said) if (settled.isOver(r)) conflicts.push(settled.wayFrom(r));

  const missing = places.filter((r) => !settled.isOver(r));
  const { settledBy } = settled;
  const without = new Set<Relation | undefined>([undefined, ...finds, ...unread, ...places]);
  // Any statement of a conflict can be the one to go, so nothing that rests on one of them is certain.
  const unsure = new Set(conflicts.flat().filter((r) => r.at && !all.algebra.includes(r)));
  const certain = given.filter(
    (r) => isRead(r) && !unsure.has(r) && !finds.includes(r) && !all.absent.has(r.id),
  );
  const { unknowns } = graphOf([...all.laws, ...all.algebra, ...all.statements, ...finds]);
  const openWith = (known: readonly Relation[]): readonly string[] =>
    decomposeGraph({ unknowns, relations: known }).under;
  // The capacitance of a component carries no direct current, so no relation reads it.
  const unreadEmpty = all.open.flatMap(({ id, p }) =>
    p.open === 'empty' && !unknowns.includes(id) ? [id] : [],
  );
  const toSet = leftToSet(all, stated, places, settled, unreadEmpty);
  // The calculation searches for some of the values to find. A sheet that is not complete has no list of them
  // yet, so the statements that are there tell which ones need a search.
  const isComplete = !(toSet.length || conflicts.length || unread.length || all.unsupported.length);
  let whole: SheetTree | undefined;
  const isSearched = (id: string): boolean => {
    if (isComplete)
      return (whole ??= new SheetTree(withPointsRead(sheet), { columns })).graph.searched
        .flat()
        .includes(partsOf(id).path + partsOf(id).name);
    if (without.has(settledBy(id))) return false;
    const loop = reach([id], (u) => settledBy(u)?.reads);
    return !followsIn(loop, id, relations, all.points);
  };
  // The list of the searches takes the graph of the whole circuit, so it is made at the first read.
  let noRange: readonly StatementPlace[] | undefined;
  const isVoltage = ({ at }: LeftToSet): boolean => at.list === 'imposed' || at.list === 'required';
  const oneTerminal = toSet.some(isVoltage) ? oneTerminalNodes(all.tree.levels.values()) : [];
  const isHidden = (x: LeftToSet): boolean => oneTerminal.length > 0 && isVoltage(x);
  const { found, choices, unpicked, byPart } = foundIn(all, finds, settled);
  const tooMany = conflicts.flatMap((conflict) => {
    const one = tooManyOf(conflict, all, last);
    return one ? [{ one, conflict }] : [];
  });
  const [byMistake, withheld] = [true, false].map((isLeftOut) =>
    [...withheldFor(all, [...stated, ...missing])].filter(
      ([, parts]) => parts.some((x) => !!x.leftOut) === isLeftOut,
    ),
  );
  return {
    count: {
      unread: [...all.unread.values()].filter((x) => x.names.length || x.wrong || x.needsCurrent),
      tooMany: tooMany.map(({ one }) => one),
      left: toSet.filter((x) => !isHidden(x)),
      oneWay: [...all.oneWay.values()],
      oneTerminal,
      found,
      choices,
      lengths: choices ? unpicked.flatMap(({ id, at }) => (lengths.has(id) ? at.name : [])) : [],
      get noRange() {
        return (noRange ??= marked
          .filter(({ id, p }) => !hasRange(p) && !all.points.has(id) && isSearched(id))
          .map(({ p, lv }) => placeOfValue(lv, p)));
      },
      points: all.points,
      withheld: new Map(withheld.map(([id, parts]) => [id, parts.map(({ name }) => name)])),
      open: new Set([...openWith(certain), ...byMistake.map(([id]) => id), ...unreadEmpty]),
    },
    tree: all.tree,
    blockers: () => {
      // The sheet with every statement that is missing, and without each one that is too many. A missing
      // statement can be what gives a value to find, so it goes before the values that the tool finds. It
      // also goes before what only a part can give.
      const filled = toSet.map(({ at }): Relation => {
        const place = places.find((r) => isSameEntry(r.at!, at));
        const absent = [...all.absent].find(([, other]) => other === at)?.[0];
        const open = all.open.find(({ p, lv }) => isSameEntry(placeOfValue(lv, p), at));
        const node = [...all.empty].find(([, other]) => isSameEntry(other, at))?.[0];
        return (
          place ??
          relations.find((r) => r.id === absent) ?? {
            id: `+:${at.sheet}${at.list}/${at.name}`,
            reads: [open ? open.id : nodeId(node!)],
            at,
          }
        );
      });
      const others = stated.filter((r) => !finds.includes(r) && !filled.includes(r));
      const ofOneTerminal = oneTerminal.map(({ wires }): StatementPlace => {
        const node = all.nodes.get(wires![0]);
        return node ? placeOfVoltage(node) : { sheet: '', list: 'imposed', name: wires![0] };
      });
      const known = [...others, ...filled, ...finds];
      const behindParts = [...withheldFor(all, known)];
      const inOrder = [...others, ...filled, ...givenByParts(all, known), ...finds];
      const { isOver } = settledIn(inOrder);
      const complete = inOrder.filter((r) => !isOver(r));
      const lacking = (
        isGone: (r: Relation) => boolean,
        more: readonly string[] = [],
      ): Pick<OpenBlocker, 'open' | 'settled'> => {
        const open = new Set([...openWith(complete.filter((r) => !isGone(r))), ...more]);
        return { open, settled: new Set(unknowns.filter((u) => !open.has(u))) };
      };
      const mistakes = new Map(complete.map((r) => [r, all.mistakesIn(r)]));
      const entries = all.unsupported.flatMap(({ entry }) => entry ?? []);
      const wrong = [...entries, ...[...mistakes.values()].flat()].filter(
        (at, i, every) => every.findIndex((x) => isSameEntry(x, at)) === i,
      );
      return [
        ...wrong.flatMap((at) => {
          const isIt = (x?: PartEntry): boolean => !!x && isSameEntry(x, at);
          const canGive = byPart.some(({ entry }) => isIt(entry));
          const reads = (r: Relation): boolean =>
            mistakes.get(r)!.some(isIt) ||
            (canGive && unpicked.some(({ id }) => r.id === `f:${id}`));
          const behind = behindParts.flatMap(([id, parts]) =>
            parts.some(({ entry }) => isIt(entry)) ? [id] : [],
          );
          // Nothing waits for a capacitor on a node whose capacitance no expression reads.
          return behind.length || complete.some(reads)
            ? [{ why: 'mistake' as const, at, ...lacking(reads, behind) }]
            : [];
        }),
        ...unread.flatMap((r) => {
          // One that reads only a part with a mistake waits for the entry of that part.
          const { at, names, needsCurrent } = all.unread.get(r.id)!;
          const why = needsCurrent ? 'no-current' : 'unresolved';
          return names.length || needsCurrent
            ? [{ why, at, names, ...lacking((x) => x === r) } as const]
            : [];
        }),
        ...[...all.oneWay].map(([id, netlist]) => ({
          why: 'one-way' as const,
          at: all.absent.get(id)!,
          netlist,
          ...lacking((r) => r.id === id),
        })),
        ...oneTerminal.map((netlist, i) => ({
          why: 'one-terminal' as const,
          at: ofOneTerminal[i],
          netlist,
          // The voltage of a node with more terminals can wait for any of these nodes.
          ...lacking((r) =>
            toSet.some(
              (x, j) =>
                r === filled[j] &&
                isHidden(x) &&
                (isSameEntry(x.at, ofOneTerminal[i]) ||
                  !ofOneTerminal.some((at) => isSameEntry(x.at, at))),
            ),
          ),
        })),
        ...toSet.flatMap((x, i) =>
          isHidden(x)
            ? []
            : [{ why: 'left' as const, at: x.at, ...lacking((r) => r === filled[i]) }],
        ),
        ...tooMany.map(({ one, conflict }) => ({
          why: 'many' as const,
          at: one.statements[0],
          ...lacking((r) => unsure.has(r) && conflict.includes(r)),
        })),
        ...(byPart.length ? [] : unpicked)
          .filter(({ id }) => complete.some((r) => r.id === `f:${id}`))
          .map(({ id, at }) => ({
            why: 'pick' as const,
            at,
            ...lacking((r) => r.id === `f:${id}`),
          })),
      ];
    },
  };
}

/** What the count tells the gate of the calculation of a sheet. */
type CountedSheet = Pick<GateOptions, 'without'> & { readonly counted: Counted };

/** What the count of a sheet finds, for the gate of its calculation. */
export function countedIn(sheet: LinedSheet, columns?: CountOptions['columns']): CountedSheet {
  const { count, tree, blockers } = countOf(sheet, { columns });
  const { unread, tooMany, left, oneWay, oneTerminal, found, choices, lengths, open, withheld } =
    count;
  // A value that is still to set can be what gives one of these, so they come after it.
  const isComplete = !left.length && !oneTerminal.length;
  const picked = choices && isComplete ? found.filter((x) => !x.setBy).map((x) => x.at) : [];
  const isLength = (at: StatementPlace): boolean =>
    !at.sheet && at.list === 'params' && lengths.includes(at.name);
  const others = picked.filter((at) => !isLength(at));
  const openLengths = picked.filter(isLength);
  const flat = flatCircuit(tree.levels.values());
  /** The switches that are off and that a node to set is behind. */
  const offAt = ({ sheet, list, name }: StatementPlace): StructureFinding['off'] => {
    const level = tree.levels.get(sheet);
    if (list !== 'imposed' || !level) return [];
    return openSwitchesAt(flat, wireAt(level, name)).map((d) => ({ device: d.name }));
  };
  const held = left.flatMap(({ at }) => {
    const off = offAt(at);
    return off?.length ? [{ at, off }] : [];
  });
  const free = left.filter(({ at }) => !held.some((x) => x.at === at));
  const findings = [
    ...unread.flatMap(({ at, names, wrong, needsCurrent }): StructureFinding[] =>
      wrong
        ? [{ why: 'file', names: [at.name], relations: [], message: wrongText(at, wrong) }]
        : needsCurrent
          ? [{ why: 'no-current', ...saidIn([at]) }]
          : names.map((name) => ({
              why: 'unresolved',
              names: [name],
              // A requirement on something that nothing defines is no reader of it.
              relations: name === at.name ? [] : [lineText(placeLine(at))],
              statements: [at],
              ...tree.noMeaningIn([name], at.sheet),
            })),
    ),
    ...[...oneWay, ...oneTerminal].map((netlist) => ({
      why: netlist.problem as 'one-way' | 'one-terminal',
      names: netlist.wires!.map(nodeVoltageName),
      relations: [],
      netlist,
    })),
    ...held.map(({ at, off }) => ({ why: 'left' as const, ...saidIn([at]), off })),
    ...(free.length ? [{ why: 'left' as const, ...saidIn(free.map((x) => x.at)) }] : []),
    ...tooMany.map((x) => ({ why: 'many' as const, ...saidIn(x.statements) })),
    ...(others.length ? [{ why: 'pick' as const, ...saidIn(others) }] : []),
    // The search for a length finds one, so only several of them are a problem.
    ...(openLengths.length > 1
      ? [
          {
            ...{ why: 'pick' as const, areLengths: true as const, ...saidIn(openLengths) },
            names: openLengths.map(({ name }) => paramLabelOf(sheet, name)),
          },
        ]
      : []),
  ];
  // What follows from several parts waits on the first of them.
  const without = new Map([...withheld].map(([id, [part]]) => [id, originOfPart(part)]));
  return { counted: { findings, open, blockers: blockers() }, without };
}

const saidIn = (
  statements: readonly StatementPlace[],
): Pick<StructureFinding, 'names' | 'relations' | 'statements'> => ({
  names: statements.map((at) => lineText(placeLine(at))),
  relations: [],
  statements,
});

/** Which relation sets each unknown, and which ones are left over. */
interface Settled {
  readonly settledBy: (unknown: string) => Relation | undefined;
  readonly isOver: (r: Relation) => boolean;
  /** A relation, and then each one that what it reads follows from, the nearest first. Each of these can
   *  be left over in the place of one that is. */
  readonly wayFrom: (r: Relation) => Relation[];
}

function settledIn(relations: readonly Relation[]): Settled {
  const { matching, left } = decomposeGraph(graphOf(relations));
  const byId = new Map(relations.map((r) => [r.id, r]));
  const over = new Set(left);
  return {
    settledBy: (u) => byId.get(matching.get(u) ?? ''),
    isOver: ({ id }) => over.has(id),
    wayFrom: (r) => {
      const next = (id: string) => byId.get(id)!.reads.flatMap((u) => matching.get(u) ?? []);
      return [...reach([r.id], next)].map((id) => byId.get(id)!);
    },
  };
}

/** The relations without a second one of the same name, for which the sheet is refused. */
const distinct = (relations: readonly Relation[]): Relation[] => {
  const seen = new Set<string>();
  return relations.filter(({ id }) => !seen.has(id) && seen.add(id));
};

/** A form without the terms that only values with a number are in. A value alone stays, because it can
 *  be opened. */
const unsettled = (form: Poly, fixed: ReadonlyMap<string, number>): Poly =>
  new Map(
    [...form].filter(([key]) => {
      const factors = factorsOf(key);
      return factors.length === 1 || factors.some((id) => !fixed.has(id));
    }),
  );

/** The order in which statements stay: the currents, the voltages of nodes, and then the sizes. With
 *  this order, statements that disagree on a current are named without the rest of the circuit. */
const keepFirst = ({ list, key }: StatementPlace): number =>
  list === 'transistors' ? (key === 'id' ? 0 : 2) : 1;

// ---------------------------------------------------------------------------------------------
// The parts that are not supported
// ---------------------------------------------------------------------------------------------

/**
 * The unknowns that the currents of the parts would give, each as a relation that counts it as set. Such a
 * part sets no voltage that the count can rely on, so the voltage of its node is still to set. It gives one
 * of the other currents at the node, because the currents there add up to zero with its own. A part that is
 * left out for a mistake gives the voltage too, because nothing is missing once the mistake is corrected.
 */
function givenByParts(all: Relations, stated: readonly Relation[]): Relation[] {
  if (!all.unsupported.length) return [];
  const under = new Set(decomposeGraph(graphOf(stated)).under);
  const voltages = [...all.nodes].flatMap(([w, { kind }]) =>
    (kind === 'part' || all.byMistake.has(w)) && under.has(nodeId(w))
      ? [{ id: `v:${w}`, reads: [nodeId(w)], node: w }]
      : [],
  );
  const { matching } = decomposeGraph(graphOf([...stated, ...voltages, ...all.unbalanced]));
  // No statement can set the voltage of a node in a second copy of a block, so only the part gives it.
  const isByPart = (node: string): boolean => all.ofCopies.has(node) || all.byMistake.has(node);
  const byParts = [...voltages.filter(({ node }) => isByPart(node)), ...all.unbalanced];
  const ids = new Set(byParts.map(({ id }) => id));
  return [...matching].flatMap(([u, id]) => (ids.has(id) ? [{ id: `s:${u}`, reads: [u] }] : []));
}

/** What `relations` don't give, by the parts at the nodes that it follows from. The parts at a node itself
 *  come first. */
function withheldFor(
  { unsupported, unbalanced, nodes }: Relations,
  relations: readonly Relation[],
): Map<string, FlatUnknown[]> {
  const out = new Map<string, FlatUnknown[]>();
  if (!unsupported.length) return out;
  const under = new Set(decomposeGraph(graphOf(relations)).under);
  const readers = new Map<string, Relation[]>();
  for (const r of relations)
    for (const u of new Set(r.reads))
      if (under.has(u)) readers.set(u, [...(readers.get(u) ?? []), r]);
  for (const part of unsupported) {
    const on = part.currentAt;
    const starts = [
      ...on.filter((w) => nodes.get(w)?.kind === 'part').map(nodeId),
      ...part.voltageAt.map(nodeId),
      ...unbalanced.flatMap((r) => (on.includes(r.node!) ? r.reads : [])),
    ].filter((u) => under.has(u));
    const next = (u: string): string[] =>
      (readers.get(u) ?? []).flatMap(({ reads }) => reads.filter((x) => under.has(x)));
    for (const u of reach(starts, next)) {
      const others = out.get(u) ?? [];
      out.set(u, starts.includes(u) ? [part, ...others] : [...others, part]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// One too many
// ---------------------------------------------------------------------------------------------

/** A conflict as the designer sees it, or undefined where no statement can go. */
function tooManyOf(
  relations: readonly Relation[],
  all: Relations,
  last: StatementPlace | undefined,
): TooMany | undefined {
  const { tree, nodes } = all;
  // A number of a design and the field that it stands in are one statement, and the field stands for it.
  const places = relations.flatMap((r) => r.at ?? []);
  const wordsOf = (at: StatementPlace): string => lineText(placeLine(at));
  const inFields = places.filter(({ name, key = '' }) => ![name, key].some(isMadeName));
  const fields = new Set(inFields.map(wordsOf));
  const statements = places.filter((at) => inFields.includes(at) || !fields.has(wordsOf(at)));
  if (!statements.length) return undefined;
  /** Whether the line of a transistor states more than the two quantities that most have. */
  const isFull = ({ sheet, name }: StatementPlace): boolean => {
    const line = tree.levels.get(name ? `${sheet}${name}${PATH_SEP}` : sheet)?.line;
    return Object.values(line?.states ?? {}).filter(Boolean).length > 2;
  };
  // The sheet of a block comes after the one around it.
  const rank = (at: StatementPlace): number =>
    last && isSameEntry(at, last)
      ? -1
      : 10 * (at.sheet.split(PATH_SEP).length - 1) + clearFirst(at, isFull(at), isHeld(at, all));
  return {
    statements: statements.sort((a, b) => rank(a) - rank(b)),
    extra: relations[0].at,
    balances: relations.flatMap(({ node }) => {
      const at = node === undefined ? undefined : nodes.get(node);
      return at ? [`${at.sheet}${at.name}`] : [];
    }),
    find: toFindIn(relations, all),
  };
}

/** The value in a conflict that the tool can find in place of its number (TooMany.find). The current of a
 *  source is none, because it is given. A resistor comes before a gate voltage, which can be a reference.
 *  An input with an operating range is none either, because the designer gives both of its ends. */
function toFindIn(
  relations: readonly Relation[],
  { nodes, ranged, ofResistors }: Relations,
): StatementPlace | undefined {
  const own = relations.filter(({ at }) => at?.sheet === '');
  const isInput = ({ at, reads }: Relation): boolean =>
    at!.list === 'imposed' &&
    nodes.get(at!.name)?.kind === 'gates' &&
    !reads.some((id) => ranged.has(id));
  return (own.find(({ id, across }) => across || ofResistors.has(id)) ?? own.find(isInput))?.at;
}

/** Whether a feedback loop holds the voltage that a statement requires. */
const isHeld = ({ sheet, name }: StatementPlace, { regulated }: Relations): boolean =>
  !sheet && regulated.has(name);

/** Whether a statement takes its value from a transistor, as in `W = M1.W`. */
const isTie = ({ reads, gives = [] }: Relation): boolean =>
  reads.some((id) => partsOf(id).kind === 'device' && !gives.includes(id));

/** Which statement to clear first: a typed current, one of a transistor that states more than two
 *  quantities, and then what the design must reach. A length and the drain and body voltages of a transistor
 *  come late, and so does a voltage that a source or a feedback loop holds, because a designer seldom
 *  gives these up. A value can stay open instead. */
const clearFirst = ({ list, key }: StatementPlace, isFull: boolean, isHeld: boolean): number => {
  if (list === 'required') return isHeld ? 5 : 2;
  if (list === 'transistors') {
    if (key === 'id') return 0;
    return key === 'L' || key === 'vds' || key === 'vsb' ? 4 : isFull ? 1 : 3;
  }
  return list === 'imposed' || list === 'elements' ? 5 : 6;
};

// ---------------------------------------------------------------------------------------------
// Still to set
// ---------------------------------------------------------------------------------------------

/** Where the voltage of a node is stated. Something outside the sheet imposes that of a supply and that of
 *  a gate. At any other node, a voltage is one that the design must reach. */
const placeOfVoltage = ({ kind, sheet, name }: CircuitNode): StatementPlace => ({
  sheet,
  ...(kind === 'balanced' || kind === 'part'
    ? { list: 'required', name: nodeVoltageName(name) }
    : { list: 'imposed', name }),
});

/** Where the voltage of each node of a sheet is stated, by the name of the node. The nodes inside its
 *  blocks are not there. */
export const voltagePlaces = (sheet: LinedSheet): ReadonlyMap<string, StatementPlace> =>
  new Map(
    [...new Relations(sheet).nodes.values()]
      .filter((node) => !node.sheet)
      .map((node) => [node.name, placeOfVoltage(node)]),
  );

/** Each statement that is missing at one of `places`, and each field that is empty. */
function leftToSet(
  all: Relations,
  stated: readonly Relation[],
  places: readonly Relation[],
  settled: Settled,
  unread: readonly string[],
): LeftToSet[] {
  const [missing, spare] = [false, true].map((isSpare) =>
    places.filter((r) => settled.isOver(r) === isSpare),
  );
  const swaps = spare.map((r) => {
    const way = settled.wayFrom(r);
    if (!all.unsupported.length) return way;
    // A way through the current of a part that is not supported is none, because nothing gives it.
    const openWith = (set: readonly Relation[]): number =>
      decomposeGraph(graphOf([...stated, ...set])).under.length;
    const open = openWith(missing);
    return way.filter(
      (out) => missing.includes(out) && openWith([...missing.filter((x) => x !== out), r]) <= open,
    );
  });
  const empty = [
    ...all.open.flatMap(({ id, p, lv }) =>
      p.open === 'empty' ? [{ id, at: placeOfValue(lv, p) }] : [],
    ),
    ...[...all.empty].map(([w, at]) => ({ id: nodeId(w), at })),
  ].filter(({ at }) => !missing.some((r) => isSameEntry(r.at!, at)));
  return [
    ...[...all.absent].flatMap(([id, at]) => (all.oneWay.has(id) ? [] : [{ at, instead: [] }])),
    ...missing.map((r) => {
      const others = spare.filter((_, i) => swaps[i].includes(r));
      return { at: r.at!, instead: others.map((other) => other.at!) };
    }),
    ...empty.map(({ id, at }): LeftToSet => {
      const i = spare.findIndex((r) => isSameEntry(r.at!, at));
      if (i >= 0)
        return {
          at,
          instead: missing.filter((r) => swaps[i].includes(r)).map((r) => r.at!),
        };
      if (unread.includes(id)) return { at, instead: [] };
      const [giver] = giversOf(id, all, settled);
      return { at, instead: [], givenBy: giver ? [giver.r.at!] : [] };
    }),
  ];
}

/** What a transistor states about its branch and its nodes, and not about itself. */
const BRANCH: ReadonlySet<string> = new Set(['id', 'vds', 'vsb']);

/**
 * Each place where a statement can stand that sets something in `under`, the usual ones first. A designer
 * gives each transistor its length and one more statement, mostly its gm/ID. Then come the open values,
 * the voltages that come from outside, the currents, the other node voltages, and the rest of what a
 * transistor can state. `onLines` has the usual ones of the transistors.
 */
function placesToSet(
  all: Relations,
  under: ReadonlySet<string>,
): Readonly<Record<'onLines' | 'elsewhere', readonly Relation[]>> {
  const out = new Map<string, Relation>();
  const add = (reads: string[], at: StatementPlace): void => {
    const id = `+:${at.sheet}${at.list}/${at.name}/${at.key}`;
    if (reads.some((u) => under.has(u)) && !out.has(id)) out.set(id, { id, reads, at });
  };
  // A second placement states nothing of its own.
  const lines = [...all.tree.levels.values()].flatMap((lv) =>
    lv.line && lv.line.placed === undefined ? [{ lv, line: lv.line }] : [],
  );
  const addQuantity = (
    lv: Level,
    name: string,
    key: string,
    reads = [`d:${lv.path}${key}`],
  ): void => add(reads, { sheet: sheetPath(lv), list: 'transistors', name, key });
  const addEach = (q: string): void => {
    for (const { lv, line } of lines) if (!line.states[q]) addQuantity(lv, line.name, q);
  };

  addEach('L');
  for (const { lv, line } of lines) {
    const own = Object.keys(line.states).filter((q) => line.states[q] && !BRANCH.has(q));
    if (own.length > (line.states.L ? 1 : 0)) continue;
    // The size where the voltages give the operating point already.
    const usual =
      line.region === 'triode' || line.region === 'none' ? ['W', 'gm_id'] : ['gm_id', 'W'];
    const ids = usual.map((q) => `d:${lv.path}${q}`);
    addQuantity(lv, line.name, usual[under.has(ids[0]) ? 0 : 1], ids);
  }
  const onLines = [...out.values()];
  for (const { id, p, lv } of all.open) add([id], placeOfValue(lv, p));

  const addNodes = (kind: NodeKind, isIn = (_wire: string): boolean => true): void => {
    for (const [w, node] of all.nodes)
      if (node.kind === kind && isIn(w) && !all.ofCopies.has(w))
        add([nodeId(w)], placeOfVoltage(node));
  };
  // A loop gives the voltage of a gate that it drives, and so does a transistor with a known source and
  // a stated gm/ID.
  const given = new Set([
    ...all.driven,
    ...lines.flatMap(({ lv, line }) => {
      const on = all.placed.get(lv);
      const isPoint = (q: string): boolean => isOfPoint(q) && q !== 'L' && !BRANCH.has(q);
      const hasPoint = Object.keys(line.states).some((q) => line.states[q] && isPoint(q));
      return on && hasPoint && !under.has(nodeId(on.s)) ? [on.g] : [];
    }),
  ]);
  addNodes('fed');
  addNodes('part');
  addNodes('gates', (w) => !given.has(w));
  addEach('id');
  addNodes('gates', (w) => given.has(w));
  addNodes('idle');
  addNodes('balanced');
  // In a circuit, only the nodes give a drain voltage.
  for (const q of [...(all.nodes.size ? [] : ['vds']), 'gm_id', 'W']) addEach(q);
  return { onLines, elsewhere: [...out.values()].slice(onLines.length) };
}

// ---------------------------------------------------------------------------------------------
// The values that the tool finds
// ---------------------------------------------------------------------------------------------

/** What sets each value that the tool finds. `finds` are the relations that count such a value as set. One
 *  statement sets one value, so the best pairs of the two go first. */
function foundIn(
  all: Relations,
  finds: readonly Relation[],
  settled: Settled,
): Pick<StatementCount, 'found' | 'choices'> & {
  /** The values that no statement sets, by their ids. */
  readonly unpicked: readonly { readonly id: string; readonly at: StatementPlace }[];
  /** The parts that are left out for a mistake and that can give one of these. */
  readonly byPart: readonly FlatUnknown[];
} {
  const picked = finds.filter((r) => !settled.isOver(r));
  const marks = [
    ...all.open.flatMap(({ id, p, lv }) =>
      p.open === 'empty' ? [] : [{ id, at: placeOfValue(lv, p) }],
    ),
    ...[...all.toFind].map(([w, at]) => ({ id: nodeId(w), at })),
  ];
  /** Whether a statement of a transistor leads to a value that is still to pick, so it sets nothing alone. */
  const isOpen = (r: Relation): boolean =>
    r.at!.list !== 'required' && settled.wayFrom(r).some((other) => picked.includes(other));
  const setBy = new Map<string, Relation | undefined>();
  const pairs = marks.flatMap(({ id }) =>
    giversOf(id, all, settled).map((giver) => ({ id, ...giver })),
  );
  for (const { id, r } of pairs.sort(bestFirst))
    if (!setBy.has(id) && ![...setBy.values()].includes(r))
      setBy.set(id, isOpen(r) ? undefined : r);
  // A part that is left out for a mistake can be what gives one of these, so nothing is to pick before that
  // part is corrected. No value follows from a capacitor.
  const byPart = all.unsupported.filter(({ leftOut }) => leftOut && leftOut !== 'capacitor');
  return {
    found: marks.map(({ id, at }) => ({ at, setBy: setBy.get(id)?.at })),
    choices: byPart.length ? 0 : picked.length,
    unpicked: marks.filter(({ id }) => !setBy.get(id)),
    byPart,
  };
}

/** A statement that can give a value which no field states. */
interface Giver {
  readonly r: Relation;
  /** The lower, the sooner a designer calls it the one that sets the value. */
  readonly rank: number;
  /** How many relations are on the shortest way from the value to the statement. */
  readonly far: number;
}

const bestFirst = (a: Giver, b: Giver): number => a.rank - b.rank || a.far - b.far;

/** Whether a statement takes its number from a value, as a field that has only the name of the value does. A quantity
 *  of a transistor that follows from the value and another one, such as an I_D that is a share of a current, is what
 *  the design must reach. */
const takes = ({ at, reads, said = [] }: Relation, id: string): boolean => {
  if (at!.list === 'required' || !reads.includes(id)) return false;
  const { expr, binds } = said.at(-1)!;
  return (
    at!.list !== 'transistors' || at!.key === 'L' || at!.key === 'W' || binds[expr.trim()] === id
  );
};

/** The statements that can give a value, the best one first. What the design must reach comes first, also as a gm or
 *  another quantity of a transistor that grows with its width. The other quantities of a transistor come next, then a
 *  length and a tie to another transistor, and last a voltage that a feedback loop holds. */
function giversOf(id: string, all: Relations, { settledBy, wayFrom }: Settled): Giver[] {
  const rankFor = (r: Relation): number => {
    const { list, key } = r.at!;
    if (list === 'required') return isHeld(r.at!, all) ? 3 : 0;
    if (r.reads.includes(id)) return 0;
    if (list !== 'transistors' || key === 'L' || isTie(r)) return 2;
    return isNeeded(key!) ? 0 : 1;
  };
  const by = settledBy(id);
  const out: Giver[] = [];
  let left = by ? wayFrom(by) : [];
  let ends = new Set([id]);
  for (let far = 1; left.length && ends.size; far++) {
    const next = left.filter(({ reads }) => reads.some((u) => ends.has(u)));
    left = left.filter((r) => !next.includes(r));
    const giving = next.filter((r) => all.statements.includes(r) && !takes(r, id));
    out.push(...giving.map((r) => ({ r, rank: rankFor(r), far })));
    ends = new Set(next.flatMap(({ reads }) => reads));
  }
  return out.sort(bestFirst);
}

// ---------------------------------------------------------------------------------------------
// The range of a search
// ---------------------------------------------------------------------------------------------

/** Whether the value at a place can grow without an end, so that only a range limits it. An example is a
 *  current. A table ends each length and each gm/ID, and the supplies limit each voltage. */
export function isEndless(
  { points }: Pick<StatementCount, 'points'>,
  { sheet, list, name, key }: StatementPlace,
): boolean {
  if (list === 'transistors') return !isOfPoint(key ?? '');
  if (list === 'imposed' || list === 'required') return false;
  const value = list === 'blocks' ? `${name}${PATH_SEP}${key}` : name;
  return !points.has(`p:${sheet}${value}`);
}

/**
 * Whether the unknown `id` of a loop follows in steps that each have one answer, once the voltages, the
 * lengths and the gm/IDs of the loop are known. The circuit and the table limit these, so a search for
 * one of them needs no range from the designer. A current that has to give a bandwidth into the
 * capacitance of its own transistor doesn't follow: gm and the capacitance both grow with the width.
 */
function followsIn(
  loop: ReadonlySet<string>,
  id: string,
  relations: readonly Relation[],
  points: ReadonlySet<string>,
): boolean {
  const isPoint = (u: string): boolean => {
    const { kind, name } = partsOf(u);
    return kind === 'node' || points.has(u) || (kind === 'device' && isOfPoint(name));
  };
  const known = new Set([...loop].filter(isPoint));
  const inLoop = relations.filter((r) => r.reads.every((u) => loop.has(u)));
  for (let before = -1; before !== known.size && !known.has(id);) {
    before = known.size;
    for (const { reads, said = [], gives = [] } of inLoop) {
      const [next, ...more] = new Set(reads.filter((u) => !known.has(u)));
      if (next !== undefined && !more.length && (gives.includes(next) || isIsolated(next, said)))
        known.add(next);
    }
  }
  return known.has(id);
}

/** The functions that can be undone. */
const ONE_TO_ONE: ReadonlySet<string> = new Set([
  ...['sqrt', 'exp', 'ln', 'log10', 'dB', 'tan', 'atan', 'deg', 'par'],
]);

/** Whether an unknown stands once in some expressions, and only under operations that can be undone. */
function isIsolated(id: string, said: readonly Said[]): boolean {
  let times = 0;
  /** Whether each operation around the unknown in `n` can be undone. */
  const isUndone = (n: ExprNode, binds: Said['binds']): boolean => {
    const before = times;
    const all = (nodes: readonly ExprNode[]): boolean =>
      nodes.map((x) => isUndone(x, binds)).every(Boolean);
    switch (n.type) {
      case 'Literal':
        return true;
      case 'Identifier':
        if (Object.hasOwn(binds, n.name) && binds[n.name] === id) times++;
        return true;
      case 'UnaryExpression':
        return all([n.argument]) && (times === before || n.operator !== 'not');
      case 'BinaryExpression':
        return all([n.left, n.right]) && (times === before || '+-*/^'.includes(n.operator));
      case 'CallExpression': {
        const name = n.callee.type === 'Identifier' ? n.callee.name : '';
        return all(n.arguments) && (times === before || ONE_TO_ONE.has(name));
      }
      case 'ConditionalExpression':
        return all([n.test, n.consequent, n.alternate]) && times === before;
    }
  };
  const nodes = said.map(({ expr, binds }) => ({
    node: parseExpr(expr),
    binds,
  }));
  return nodes.every(({ node, binds }) => node && isUndone(node, binds)) && times === 1;
}
