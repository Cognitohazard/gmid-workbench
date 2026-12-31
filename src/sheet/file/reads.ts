// What the lines of a sheet read. The designer types a requirement and an equation as a line, and this
// gives the names that such a line can read, the first mistake in it, and the names that no line defines
// yet.
//
// A designer writes a design from the top down: first `T0 = beta*A_ea`, and then `beta` and `A_ea`. So a
// new name is no mistake. It is left to set, and it has a place among the equations at once.
//
// Pure; zero DOM.

import { isAlike, mistakeIn, namesOn, nearName, type Mistake } from '../../expr/typing';
import { unitSpelling } from '../../expr/units';
import { nodeCapacitanceName, nodeIn, nodeOfCapacitance, nodeVoltageName, parse } from '../../expr';
import { CONSTANTS } from '../../constants';
import { BASE_QUANTITIES, DERIVED_QUANTITIES } from '../../namespace';
import { andList } from '../../units';
import { loopedEquations } from '../depends';
import { nodesIn } from '../flat';
import { TRANSISTOR_NAMES, membersOf, namesProvided, type LinedSheet } from '../lines';
import { DEVICE_NAMES, GROUND, IDENTIFIER, PROVIDE_SEP, withDots } from '../types';
import { unitWords, unitsOfExpression } from '../units';
import { setReads } from '../validate';
import { at, entryOf, listOf, namesIn } from './entries';
import {
  factorText,
  fieldAt,
  fieldsOf,
  isDrainHeld,
  ownName,
  unitsOfNumber,
  widthFrom,
} from './fields';
import {
  FIND,
  expressionsOf,
  type FileCheck,
  type FileEquation,
  type FileParam,
  type FileSheet,
} from './form';
import { withJoinedNames } from './names';
import { readSheet } from './read';
import type { EntryPath } from './text';
import { readEquation, readRequirement, readTyped } from './typed';

/** A name that a line can read. */
export interface ReadableName {
  /** As the line writes it: `Rout`, `M1.gm`, `V(out)`, `C(out)`. */
  readonly name: string;
  readonly of: 'value' | 'quantity' | 'node' | 'capacitance' | 'constant';
}

/** A name that a line reads and nothing defines. */
export interface MissingName {
  readonly name: string;
  /** Its place in the list of equations: the index that an equation of this name gets there. */
  readonly index: number;
  /** The name that was probably meant, if there is one. */
  readonly near?: string;
}

export type LineKind = 'requirement' | 'equation';

/** What reads the typed lines of one sheet. */
export interface LineReader {
  /** Every name that a line of this kind can read, without the names that a typed number gets from its
   *  field, because the screen never shows those. */
  names(of: LineKind): readonly ReadableName[];
  /** The unit of a name, or undefined where it is not known. */
  unitOf(name: string): string | undefined;
  /** The first mistake of a line. Undefined for a line that can be read, and for a text that is no line
   *  of this kind, because `typeEquation` and `typeRequirement` say what is wrong with that one. */
  mistakeIn(line: string, of: LineKind): Mistake | undefined;
  /** The first mistake of the expression in the field at `path`, with the corrected expression as the
   *  line of each correction. Undefined for a number, and for the name of an equation that has a line of
   *  its own, because that line has the mistake. */
  mistakeAt(path: EntryPath): Mistake | undefined;
  /** Units that don't fit in the equation, the requirement or the field at `path`, in a few words, such
   *  as `V plus A` or `This gives S, not 1/V`. They are no mistake: the calculation gives the value all
   *  the same, so nothing waits for it. */
  unitClashAt(path: EntryPath): string | undefined;
  /** The names that nothing defines, in the order in which their lines stand. */
  readonly missing: readonly MissingName[];
  /** What an expression waits for before the sheet can be calculated, directly or through equations: the
   *  names that nothing defines and the equations with a mistake. The result says what else a value
   *  waits for (SheetResult.waitsFor). */
  waitsFor(expr: string): readonly string[];
  /** The capacitances of nodes that an expression reads itself, such as `C(out)`. */
  capacitancesIn(expr: string): readonly string[];
}

/** The quantities that equations read most, which a list shows first. */
const FIRST_QUANTITIES = ['ro', 'gds', 'gm', 'gm_id', 'id', 'cgg', 'W', 'L'];
/** The quantities of a transistor. */
const OFFERED: readonly string[] = [
  ...new Set([
    ...FIRST_QUANTITIES,
    ...[...BASE_QUANTITIES, ...DERIVED_QUANTITIES]
      .map((q) => q.key)
      .filter((k) => TRANSISTOR_NAMES.has(k)),
  ]),
];
const HEADROOM = 'headroom';

/** The parts of a line that are no plain number, with the place of each one in the line. */
function partsIn(line: string, of: LineKind): { text: string; from: number }[] {
  const read = of === 'equation' ? readEquation(line) : readRequirement(line);
  if ('refused' in read) return [];
  const start = line.length - line.trimStart().length;
  const sides = 'expr' in read ? [read.expr] : [read.lhs, read.limit];
  return sides.flatMap((text) => {
    if (!text || 'value' in readTyped(text)) return [];
    const isFirst = !('expr' in read) && line.startsWith(text, start);
    // A tolerance can follow the limit. It holds only a number.
    return [{ text, from: isFirst ? start : line.lastIndexOf(text) }];
  });
}

/** What the number in the field at `path` is, as an expression reads it: `M1.L`, `R1` or `V(out)`. */
function quantityAt(file: FileSheet, path: EntryPath): string {
  const [list, i, key, param] = path;
  if (list === 'imposed') return nodeVoltageName(String(i));
  if (list === 'required') return String(i);
  const name = String(at(file, [list, i, 'name']));
  return list === 'transistors' || list === 'blocks' ? `${name}.${param ?? key}` : name;
}

/** The names of the columns in the table of a transistor, by the name of the transistor. Undefined while it
 *  has no table. */
export type ColumnsOf = (transistor: string) => Iterable<string> | undefined;

/** Reads the lines of a sheet. `lines` are those of the reader (`readSheet`), if they are there already.
 *  With `columnsOf`, a line can read a column that only the table of a transistor has. While there is no
 *  table, a quantity that no table must have is no mistake, because the table can have it. */
export function lineReader(
  file: FileSheet,
  lines: LinedSheet | undefined = readSheet(file).lines,
  columnsOf?: ColumnsOf,
): LineReader {
  /** The quantity in the field of each typed value, by the name that the value has from its field. */
  const own = new Map(
    fieldsOf(file).flatMap(({ path, field }): [string, string][] => {
      const name = path[0] === 'elements' ? undefined : ownName(file, path, field);
      return name === undefined ? [] : [[name, quantityAt(file, path)]];
    }),
  );
  // A component has the name of its value too, where no other value has that name.
  const components = listOf(file, 'elements').filter((e) => e.kind !== 'unsupported');
  const values = [...new Set([...namesIn(file, 'value'), ...components.map((e) => e.name)])].filter(
    (n) => typeof n === 'string',
  );
  const parts = new Set(namesIn(file, 'part'));
  const nodes = lines ? nodesIn(lines) : new Set<string>();
  const transistors = listOf(file, 'transistors').map((t) => String(t.name));
  const blocks = (lines ? membersOf(lines) : []).filter((m) => !transistors.includes(m.name));
  /** The columns that only the table of a transistor has. */
  const columns = new Map(
    transistors.map((t) => [
      t,
      [...(columnsOf?.(t) ?? [])].filter((c) => IDENTIFIER.test(c) && !DEVICE_NAMES.has(c)),
    ]),
  );
  /** The transistors whose table can still have any column. */
  const withoutTable = new Set(columnsOf && transistors.filter((t) => !columnsOf(t)));

  const readable: readonly ReadableName[] = [
    ...values.map((name) => ({ name, of: 'value' }) as const),
    ...[
      ...transistors.flatMap((t) => [...OFFERED, ...columns.get(t)!].map((q) => `${t}.${q}`)),
      ...blocks.flatMap(namesProvided).map(withDots),
    ].map((name) => ({ name, of: 'quantity' }) as const),
    ...[...nodes].map((n) => ({ name: nodeVoltageName(n), of: 'node' }) as const),
    ...[...nodes]
      .filter((n) => n !== GROUND)
      .map((n) => ({ name: nodeCapacitanceName(n), of: 'capacitance' }) as const),
    ...Object.keys(CONSTANTS).map((name) => ({ name, of: 'constant' }) as const),
  ];
  const offered = readable.filter(({ name }) => !own.has(name));
  const known = new Set([
    ...readable.map((n) => n.name),
    ...transistors.flatMap((t) => [...TRANSISTOR_NAMES].map((q) => `${t}.${q}`)),
  ]);
  /** The requirement of the headroom is a line, and no value of the sheet. */
  const headroom = [
    ...(values.includes(HEADROOM) ? [] : [HEADROOM]),
    ...transistors.map((t) => `${t}.${HEADROOM}`),
  ];

  /** The names that a word can be another spelling of. A value `Q` can stand beside the constant `q`, and
   *  a value `vout` beside the node `VOUT`. */
  const likely = [...known].filter(
    (n) => nodeIn(n) === undefined && (n.length > 1 || values.includes(n)),
  );
  /** Whether a line can read `name` before a line defines it. */
  function isNew(name: string): boolean {
    const [part, ...quantity] = name.split('.');
    // A block whose sheet is not there can have every name.
    if (quantity.length)
      return (
        withoutTable.has(part) || blocks.some((b) => b.name === part && !namesProvided(b).length)
      );
    return (
      IDENTIFIER.test(name) &&
      !name.includes(PROVIDE_SEP) &&
      !parts.has(name) &&
      !nodes.has(name) &&
      // The parser has its own reading of `this` and `true`.
      parse(name).type === 'Identifier' &&
      !likely.some((n) => isAlike(n, name))
    );
  }

  function unitOf(name: string): string | undefined {
    const { unit } = lines ? unitsOfExpression(lines, withJoinedNames(name)) : {};
    return unit && !unit.unstated.length ? unitSpelling(unit) : undefined;
  }

  /** The mistake of a name such as `M9.gm`, where no part is M9. It can mean the same quantity of another
   *  part, or a name that has `_` in place of the dot. */
  function ofNoPart(found: Mistake, part: string): Mistake {
    const quantity = found.word.slice(part.length).toLowerCase();
    const isNear = (use: string): boolean =>
      isAlike(use, found.word) || use.toLowerCase().endsWith(quantity);
    return { ...found, word: part, fixes: found.fixes.filter(({ use }) => isNear(use)) };
  }

  /** The mistake of an expression, with a name of a part that has no such quantity told apart. */
  function mistakeOf(expr: string, names: readonly string[]): Mistake | undefined {
    const found = mistakeIn(expr, names, unitOf, isNew);
    if (found?.kind !== 'unknown-name') return found;
    const [part, ...quantity] = found.word.split('.');
    if (!parts.has(part)) return known.has(part) ? found : ofNoPart(found, part);
    if (quantity.length) return { ...found, kind: 'unknown-quantity' };
    const example = offered.find((n) => n.name.startsWith(`${part}.`))?.name;
    return example === undefined ? found : { ...found, kind: 'part', word: example, fixes: [] };
  }

  /** The mistake of an expression, or of a number with a word after it: `2 pi` lacks a sign, and `10 mega` is no number. */
  function mistakeOfText(text: string, names: readonly string[]): Mistake | undefined {
    const found = mistakeOf(text, names);
    if (!('refused' in readTyped(text))) return found;
    const isProduct = found?.fixes.some(({ line }) =>
      namesOn(line, known).every((name) => known.has(name) || !isNew(name)),
    );
    return found && (found.kind !== 'missing-times' || isProduct)
      ? found
      : { kind: 'not-number', at: [{ from: 0, to: text.length }], word: text, fixes: [] };
  }

  /** The equations that read each other, from the first one on the screen. */
  const loops = (lines ? loopedEquations(lines) : []).flatMap((names) => {
    const loop = names.slice(1);
    const places = loop.map((name) => entryOf(file, 'value', name)?.[1] as number | undefined);
    const here = places.filter((place) => place !== undefined);
    const first = places.indexOf(Math.min(...here));
    return here.length ? [[...loop.slice(first), ...loop.slice(0, first)]] : [];
  });
  /** What the sheet says of a value or of a component with that name. */
  const saidOf = (name: string): unknown => {
    const place = entryOf(file, 'value', name);
    return place
      ? at(file, [...place, 'expr'])
      : at(
          components.find((e) => e.name === name),
          ['value'],
        );
  };
  /** The mistake of an equation as the sheet has it, or of the value of a component, where it reads itself
   *  through others. */
  function mistakeOfLoop(line: string): Mistake | undefined {
    const read = readEquation(line);
    if ('refused' in read) return undefined;
    const loop = loops.find((names) => names.includes(read.name));
    if (!loop || saidOf(read.name) !== read.expr) return undefined;
    const names = andList(loop.map((name) => own.get(name) ?? withDots(name)));
    const says = loop.length > 1 ? `${names} read each other` : `${names} reads itself`;
    return { kind: 'loop', at: [], word: loop[0] === read.name ? says : '', fixes: [] };
  }

  /** The other width that the width at `path` is stated from. */
  const widthAt = (path: EntryPath): ReturnType<typeof widthFrom> =>
    path[0] === 'transistors' && path[2] === 'W' ? widthFrom(at(file, path)) : undefined;

  function mistakeAt(path: EntryPath): Mistake | undefined {
    const width = widthAt(path);
    // The field of a width such as `k*M6.W` holds the factor.
    if (width?.times === undefined) return mistakeOfField(path, at(file, path));
    const found = mistakeOfField(path, width.times);
    const fixes = found?.fixes.map((f) => ({ ...f, line: `${factorText(f.line)}*${width.of}.W` }));
    return found && { ...found, fixes: fixes! };
  }

  /** The expression in the field at `path`, where `said` stands in the file. What another name gives has
   *  its message where that name stands, so here it is that name alone (`isOther`). */
  function expressionIn(path: EntryPath, said: unknown): { text: unknown; isOther: boolean } {
    const field = fieldAt(file, path);
    const definition = entryOf(file, 'value', said);
    const isOther = !!definition && !(field && ownName(file, path, field));
    const key = definition?.[0] === 'equations' ? 'expr' : 'value';
    return { text: definition && !isOther ? at(file, [...definition, key]) : said, isOther };
  }

  /** The mistake of what the field at `path` says. */
  function mistakeOfField(path: EntryPath, said: unknown): Mistake | undefined {
    const { text, isOther } = expressionIn(path, said);
    if (typeof text !== 'string' || text === FIND) return undefined;
    const quantity = quantityAt(file, path);
    if (namesOn(text, known).includes(quantity))
      return { kind: 'loop', at: [], word: `${quantity} reads itself`, fixes: [] };
    const calculated = isDrainHeld(path) && lines && calculatedIn(lines, String(said));
    if (calculated) return { kind: 'not-typed', at: [], word: calculated, fixes: [] };
    if (isOther) return undefined;
    const names = [...known].filter((name) => name !== quantity);
    // An expression alone in the field of a component is the one of the component.
    const name = entryOf(file, 'value', said) ? String(said) : quantity;
    return mistakeOfText(text, names) ?? mistakeOfLoop(`${name} = ${text}`);
  }

  /** The first name in an expression whose value is not typed. One that nothing defines is still to set. */
  const calculatedIn = (sheet: LinedSheet, expr: string): string | undefined =>
    setReads(sheet, withJoinedNames(expr))
      .map(withDots)
      .find((name) => known.has(name));

  function unitClashAt(path: EntryPath): string | undefined {
    if (!lines) return undefined;
    const said = at(file, path);
    const { name, expr, unit, lhs, rhs } = (said ?? {}) as Partial<FileEquation & FileCheck>;
    const inNames = (e: unknown): string => withJoinedNames(String(e));
    if (path[0] === 'equations' && path.length === 2)
      return unitWords(lines, {
        exprs: [inNames(expr)],
        what: String(name),
        unit: { kind: 'declared', unit },
      });
    if (path[0] === 'checks' && path.length === 2)
      return unitWords(lines, {
        exprs: [lhs, rhs].map(inNames),
        what: String(lhs),
        unit: { kind: 'sides', unit },
        requirement: said,
      });
    const { text } = expressionIn(path, widthAt(path)?.times ?? said);
    if (typeof text !== 'string' || text === FIND) return undefined;
    const what = quantityAt(file, path);
    const stated = (fieldAt(file, path) ?? unitsOfNumber(file, path))?.unit;
    return unitWords(lines, {
      exprs: [inNames(text)],
      what,
      unit: { kind: 'needed', unit: stated ?? unitOf(what) },
    });
  }

  const places = placesOf(file, known, isNew);
  const missing = places.map((m) => ({
    ...m,
    near: nearName(
      m.name,
      offered.flatMap(({ name, of }) => (of === 'constant' ? [] : [name])),
    ),
  }));

  function firstMistake(line: string, of: LineKind): Mistake | undefined {
    const names = [...known, ...(of === 'requirement' ? headroom : [])];
    for (const { text, from } of partsIn(line, of)) {
      const found = mistakeOfText(text, names);
      if (!found) continue;
      const [before, after] = [line.slice(0, from), line.slice(from + text.length)];
      return {
        ...found,
        at: found.at.map((s) => ({ from: s.from + from, to: s.to + from })),
        fixes: found.fixes.map((f) => ({
          line: before + f.line + after,
          // A number without its unit says little beside the line, so this gives the expression.
          use: found.kind === 'unit' ? f.line : f.use,
        })),
      };
    }
    return of === 'equation' ? mistakeOfLoop(line) : undefined;
  }

  const waits = new Map<string, readonly string[]>();
  function waitsFor(expr: string): readonly string[] {
    return [...new Set(namesOn(expr, known).flatMap(waitsOf))];
  }
  /** What the value of one name waits for. */
  function waitsOf(name: string): readonly string[] {
    const found = waits.get(name);
    if (found) return found;
    waits.set(name, []); // what an equation that reads itself finds
    const definition = entryOf(file, 'value', name);
    const entry = (definition ? at(file, definition) : {}) as Partial<FileParam & FileEquation>;
    const { value, expr } = entry;
    const isWrong = expr !== undefined && firstMistake(`${name} = ${expr}`, 'equation');
    const own = isWrong || places.some((m) => m.name === name);
    waits.set(name, own ? [name] : waitsFor(String(expr ?? value ?? '')));
    return waits.get(name)!;
  }

  return {
    names: (of) =>
      of === 'equation'
        ? offered
        : [...headroom.map((name) => ({ name, of: 'quantity' }) as const), ...offered],
    unitOf,
    mistakeIn: firstMistake,
    mistakeAt,
    unitClashAt,
    missing,
    waitsFor,
    capacitancesIn: (expr) =>
      namesOn(expr, known).filter((name) => nodeOfCapacitance(name) !== undefined),
  };
}

/**
 * The names that nothing defines, each with its place among the equations: under the equation that reads
 * it first, after what that equation reads before it. So `T0 = beta*A_ea` has `beta` and `A_ea` under
 * it, in this order, and a line stays where it is when another one is filled in. What a requirement reads
 * comes before what an equation reads.
 */
function placesOf(
  file: FileSheet,
  known: ReadonlySet<string>,
  isNew: (name: string) => boolean,
): MissingName[] {
  const equations = listOf(file, 'equations');
  const indexOf = new Map(equations.map(({ name }, i) => [name, i]));
  const readsIn = (expressions: readonly unknown[]): string[] => [
    ...new Set(expressions.flatMap((e) => (typeof e === 'string' ? namesOn(e, known) : []))),
  ];
  const reads = equations.map(({ expr }) => readsIn([expr]));

  const ends: number[] = [];
  /** The last equation of what the equation `i` reads, directly or through others. */
  function endOf(i: number): number {
    if (ends[i] === undefined) {
      ends[i] = i;
      for (const name of reads[i]) {
        const at = indexOf.get(name);
        if (at !== undefined && at > i) ends[i] = Math.max(ends[i], endOf(at));
      }
    }
    return ends[i];
  }

  const found = new Map<string, { name: string; after: number; by: number }>();
  const place = (names: readonly string[], by: number): void => {
    let after = by;
    for (const name of names) {
      const at = indexOf.get(name);
      if (at !== undefined && at > by) after = Math.max(after, endOf(at));
      else if (!known.has(name) && !found.has(name) && isNew(name) && !name.includes('.'))
        found.set(name, { name, after, by });
    }
  };
  const { equations: _, ...rest } = file;
  place(
    readsIn([
      ...listOf(file, 'checks').flatMap(({ lhs, rhs }) => [lhs, rhs]),
      ...expressionsOf(rest),
    ]),
    -1,
  );
  reads.forEach(place);
  return [...found.values()]
    .sort((a, b) => a.after - b.after || b.by - a.by)
    .map(({ name, after }) => ({ name, index: after + 1 }));
}
