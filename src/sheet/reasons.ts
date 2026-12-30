// Why a result moves with a choice of the designer. The result follows from quantities of the transistors, from
// node voltages and from typed values through the equations of the sheet. Each of them is a part of the change.
// This says how far each part moves, and how much of the change of the result comes from it.
//
// The designs are the ones that gave the number in the Sensitivity tab (sensitivity.ts), so the parts explain that
// number and no other one. Pure, deterministic, never throws.

import { grouped, isSameRatio } from '@gmid/circuit-drawing';
import { compileExpr } from '../derive';
import type { DeviceTable } from '../types';
import { valueOf, type Order, type Pass, type Reading } from './calculate';
import { asWritten, calculatedOf, idsOf, isByEquation, partOf } from './calculated';
import { sidesOf } from './checks';
import type { DeviceResolver } from './circuit';
import { withJoinedNames } from './file';
import { flatCircuit, matchesIn } from './flat';
import { idOf, nameInFile, partsOf } from './meaning';
import type { LinedSheet } from './lines';
import { unionFind } from './nodes';
import { valueIn } from './readings';
import {
  changeIn,
  sensitivitySteps,
  type Read,
  type SensitivityOptions,
  type Step,
} from './sensitivity';
import { sharesOf, type Equation, type Share } from './shares';
import { isNumberName } from './sized';
import {
  nameIn,
  PATH_SEP,
  RANGE_END_SEP,
  type CalculatedPart,
  type CalculatedValue,
} from './types';
import { unitAt } from './units';

/** A part, or a cause of it, counts from this share of the largest one. */
const COUNTS = 0.1;

/** Two parts against each other nearly cancel from this ratio. */
const NEARLY = 0.75;

/** How far a quantity can be from the design where its transistor is read again by its gm/ID. An interpolated gm/ID is
 *  not exactly gm over I_D. */
const SAME_POINT = 0.01;

/** What the table gives the quantities of a transistor at. */
const CAUSES = ['gm_id', 'vds', 'vsb', 'L', 'id'] as const;
export type CauseKey = (typeof CAUSES)[number];

/** A quantity at the design, and how far it moves with the step of the choice: for 1 % more of it, or at its next
 *  length. */
export interface MovedValue extends CalculatedPart {
  readonly value: number;
  readonly change: number;
}

/** One of the quantities that a transistor is read at, as the cause of a change of another one. */
export interface ReasonCause {
  readonly key: CauseKey;
  /** This quantity in each transistor of the part. */
  readonly of: readonly MovedValue[];
  /** How far each quantity of the part moves when only this one does. */
  readonly changes: readonly number[];
  /** How much of the change of the result comes from that. */
  readonly moves: number;
}

/** A quantity that the result follows from. */
export interface ReasonPart {
  /** The quantity, or the same one of several transistors: of those that match, where one equation reads them, or of
   *  those that move the result only together. */
  readonly of: readonly MovedValue[];
  /** How much of the change of the result comes from this part. Two parts can act on each other, as the factors of a
   *  product do. Each then has one half of what only both together do. */
  readonly moves: number;
  /** How much it is of the sum around it, from 0 to 1, and the name of the equation that has the sum. A sum in the
   *  left side of a requirement has no name. */
  readonly share?: { readonly in?: string; readonly of: number };
  /** What moves it, the largest first. None where that is the choice itself. Absent where the table does not tell, as
   *  for a node voltage, and for a part that is listed only for its share. */
  readonly causes?: readonly ReasonCause[];
}

/** What the change comes down to, where it is one of these:
 *  - `share`: one part, which is this share of a sum;
 *  - `against`: two parts that nearly cancel, the one with the larger effect as `more`. */
export type ReasonInShort =
  | { readonly kind: 'share'; readonly part: ReasonPart }
  | { readonly kind: 'against'; readonly more: ReasonPart; readonly less: ReasonPart };

/** Why a result moves with a choice. */
export interface SheetReason {
  readonly choice: MovedValue;
  /** The result, or the left side of the requirement. */
  readonly result: MovedValue;
  /** The equations in which the parts stand. With several of them, that of the result is the first. */
  readonly equations: readonly CalculatedValue[];
  /** The parts that count, the largest first. */
  readonly parts: readonly ReasonPart[];
  /** What these parts leave of the change of the result: the smaller parts, and what only three or more parts do
   *  together. */
  readonly rest: number;
  readonly inShort?: ReasonInShort;
}

/** The number that is asked about. */
export interface ReasonAsked {
  /** The choice, by its name. */
  readonly param: string;
  /** The result by its name, or the requirement by its key in the sensitivities (SheetSensitivityCheck.id). */
  readonly of: { readonly result: string } | { readonly check: string };
}

/** Why a number of the sensitivities is what it is. Undefined where they have no such number, and their entry then
 *  says why. The names are those of the calculation or those of a file, such as `M1.gm_id`. */
export function sheetReason(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  { param, of }: ReasonAsked,
  opts: Omit<SensitivityOptions, 'params' | 'check'> = {},
): SheetReason | undefined {
  const params = [nameIn(doc, param)];
  const asked = { ...opts, params, ...('check' in of ? { check: of.check } : {}) };
  const [{ entry, step }] = sensitivitySteps(doc, table, resolveDevice, asked);
  const named = 'result' in of ? { result: withJoinedNames(of.result) } : of;
  const number =
    'result' in named
      ? entry.results.find(({ name }) => name === named.result)
      : entry.checks.find(({ id }) => id === named.check);
  const hasNumber = (number?.relPerPct ?? number?.changePct) !== undefined;
  return step && hasNumber ? reasonIn(step, named) : undefined;
}

/** The same in a step that is calculated already. */
export function reasonIn(step: Step, of: ReasonAsked['of']): SheetReason | undefined {
  const at = 'check' in of ? leftSideOf(of.check, step.own) : resultOf(of.result);
  if (!at) return undefined;
  const reads = [step.own, ...step.taken];
  const designs = reads.flatMap((read): Design[] => {
    const [pass, value] = [at.passOf(read), at.numberIn(read)];
    return pass && value !== undefined ? [{ pass, value }] : [];
  });
  if (designs.length !== reads.length) return undefined;
  const [own, ...taken] = designs;
  return new Change(step, own, taken, at).reason();
}

/** A design, with the number that is asked about. */
interface Design {
  readonly pass: Pass;
  readonly value: number;
}

/** A number of a design: the expression that gives it, which the sheet at `path` could write. */
interface Asked {
  readonly expr: string;
  readonly path: string;
  readonly numberIn: (read: Read) => number | undefined;
  readonly passOf: (read: Read) => Pass | undefined;
}

const resultOf = (name: string): Asked => ({
  expr: name,
  path: '',
  numberIn: ({ values }) => values[name],
  passOf: ({ pass }) => pass,
});

/** The left side of a requirement, by its key. */
function leftSideOf(key: string, { checks }: Read): Asked | undefined {
  const check = checks.get(key);
  if (!check) return undefined;
  const end = key.indexOf(RANGE_END_SEP) + 1;
  const path = key.slice(end, key.length - check.id.length);
  return {
    ...(check.transistor === undefined
      ? { expr: sidesOf(check)[0], path }
      : { expr: 'abs(vds) - vdsat', path: `${path}${check.transistor}${PATH_SEP}` }),
    numberIn: (read) => read.checks.get(key)?.lhsValue,
    passOf: (read) => (end ? read.atEnd : read.pass),
  };
}

/** The value of a quantity of the circuit, by its unknown. Only one that something reads has a place in the
 *  calculation, and a transistor gives the others too. */
const numberOf = (pass: Pass, id: string): number | undefined =>
  valueIn(pass, id) ?? partOf(pass, id).value;

/** Whether an equation only passes on the number of another value, as `amp.CL = CL` does. */
const isAlias = ({ reading }: Equation): boolean => reading.src.trim() === reading.names[0];

/** Tells which moves are not small beside the largest one of `all`. A move without a number does not count. The equations
 *  can give none where only this part changes, for example the root of a negative difference. */
function counting(all: readonly number[]): (moves: number) => boolean {
  const largest = Math.max(0, ...all.filter(Number.isFinite).map(Math.abs));
  return (moves) => moves !== 0 && Math.abs(moves) >= COUNTS * largest;
}

const byMoves = (a: { readonly moves: number }, b: { readonly moves: number }): number =>
  Math.abs(b.moves) - Math.abs(a.moves);

/** Other numbers for some quantities, by their places. */
type Numbers = ReadonlyMap<number, number>;

/** How far some quantities move the result where they are the first to move, where they are the last, and the mean. */
interface Effect {
  readonly first: number;
  readonly last: number;
  readonly moves: number;
}

/** Some quantities that move together, by their places. */
interface Moving extends Effect {
  readonly cells: readonly number[];
  readonly share?: Share;
}

/** The change of one number in one step of a choice. */
class Change {
  /** The unknown at each place. A quantity that nothing in the circuit reads has a place after the others. */
  private readonly ids: string[];
  private readonly values: readonly (number | undefined)[];
  /** The equations between the parts and the result, in the order of calculation. The last one is the expression of
   *  the result. */
  private readonly equations: readonly Equation[];
  /** What the result follows from through these equations, by its places. */
  private readonly parts: readonly number[];

  constructor(
    private readonly step: Step,
    private readonly own: Design,
    private readonly taken: readonly Design[],
    private readonly at: Asked,
  ) {
    const { pass } = own;
    this.ids = [...idsOf(pass.of.order)];
    const root = this.readingOf(at);
    const equations: Equation[] = [];
    const parts: number[] = [];
    const seen = new Set<number>();
    const visit = (cell: number): void => {
      if (seen.has(cell)) return;
      seen.add(cell);
      const id = this.ids[cell];
      const by = this.givenBy(id);
      if (!by || !('reading' in by) || !isByEquation(pass, id)) return void parts.push(cell);
      // At an end of the operating range, a line states each size as a number, and the size is the part.
      if (by.reading.names.some(isNumberName)) return void parts.push(cell);
      by.reading.cells.forEach(visit);
      equations.push({ id, cell, reading: by.reading });
    };
    root.cells.forEach(visit);
    this.equations = [...equations, { reading: root }];
    this.parts = parts;
    this.values = this.ids.map((id) => numberOf(pass, id));
  }

  /** An expression with the place of each quantity that it reads. */
  private readingOf({ expr, path }: Asked): Reading {
    const { circuit, order } = this.own.pass.of;
    const cells = new Map<string, number>();
    const scalars = new Map<string, { readonly level: string; readonly name: string }>();
    for (const [name, m] of circuit.tree.meanings(expr, path))
      if (m.kind === 'value') scalars.set(name, { level: m.at.path, name: m.name });
      else {
        const id = idOf(m);
        cells.set(name, order.cell.get(id) ?? this.ids.push(id) - 1);
      }
    const names = [...cells.keys(), ...scalars.keys()];
    const compiled = compileExpr(expr);
    return { src: expr, level: path, names, cells, scalars, unplaced: [], compiled };
  }

  reason(): SheetReason | undefined {
    const { own, step, at } = this;
    const change = this.changeOf(
      own.value,
      this.taken.map(({ value }) => value),
    );
    if (!Number.isFinite(change)) return undefined;
    const shareOf = sharesOf(this.equations, own.pass);
    const each = this.alike().map((cells): Moving => {
      const share = shareOf(cells);
      return { cells, ...this.effectOf(cells), ...(share ? { share } : {}) };
    });
    const all = this.together(each, change) ?? each;
    const isCounted = counting(all.map(({ moves }) => moves));
    const counted = all.filter(({ moves }) => isCounted(moves)).sort(byMoves);
    // Where one part does it alone and is a small share of a sum, the larger ones say why the result moves so little.
    const [first, ...others] = counted;
    const larger = all.filter(
      ({ share }) =>
        share && !others.length && share.in === first?.share?.in && share.of > first.share.of,
    );
    const parts = [
      ...counted.map((p) => this.described(p, this.causesOf(p.cells))),
      ...larger.sort(byMoves).map((p) => this.described(p)),
    ];
    const inShort = this.inShort(counted, parts);
    const { value: from, name } = step.knob;
    const choice = this.changeOf(
      from,
      step.offsets.map((dx = 0) => from + dx),
    );
    const unit = unitAt(own.pass.of.circuit.tree, at.expr, at.path);
    return {
      choice: { ...partOf(own.pass, `p:${name}`), value: from, change: choice },
      result: {
        name: asWritten(own.pass, at.path, at.expr).equation,
        ...(unit === undefined ? {} : { unit }),
        value: own.value,
        change,
      },
      equations: this.equationsOf([...counted, ...larger].flatMap(({ cells }) => cells)),
      parts,
      rest: change - parts.reduce((sum, { moves }) => sum + moves, 0),
      ...(inShort ? { inShort } : {}),
    };
  }

  // The numbers ------------------------------------------------------------------------------------

  /** How far a value moves in the step, from its values in the designs. */
  private readonly changeOf = (own: number, taken: readonly (number | undefined)[]): number =>
    changeIn(this.step, own, taken);

  /** A quantity by its unknown, with how far it moves in the step. */
  private moved(id: string): MovedValue {
    const value = numberOf(this.own.pass, id) ?? NaN;
    const change = this.changeOf(
      value,
      this.taken.map(({ pass }) => numberOf(pass, id)),
    );
    return { ...partOf(this.own.pass, id), value, change };
  }

  /** The numbers of some quantities in each design beside this one. */
  private numbersOf(cells: readonly number[]): Numbers[] {
    return this.taken.map(({ pass }) => {
      const numbers = cells.map((cell) => [cell, numberOf(pass, this.ids[cell])] as const);
      return new Map(numbers.filter((x): x is [number, number] => x[1] !== undefined));
    });
  }

  /** The design where some quantities have other numbers. Only the equations without one are calculated again. */
  private again(numbers: Numbers): { values: readonly (number | undefined)[]; result?: number } {
    const { of } = this.own.pass;
    const values = this.values.map((x, cell) => numbers.get(cell) ?? x);
    let result: number | undefined;
    for (const { cell, reading } of this.equations) {
      result = numbers.get(cell ?? NaN) ?? valueOf(reading, { of, values });
      if (cell !== undefined) values[cell] = result;
    }
    return { values, ...(result === undefined ? {} : { result }) };
  }

  /** How much of the change of the result comes from some quantities that go to `numbers`. This is the mean of two
   *  changes, one before and one after everything else goes to its numbers in each design. So two quantities that act
   *  on each other have one half each of what only both together do, and the effects of the two add up to the change. */
  private effectOf(cells: readonly number[], numbers = this.numbersOf(cells)): Effect {
    const others = this.numbersOf(this.parts.filter((cell) => !cells.includes(cell)));
    const both = others.map((some, i) => new Map([...some, ...numbers[i]]));
    const [first, last] = [this.movesBy(numbers), this.movesBy(both) - this.movesBy(others)];
    return { first, last, moves: (first + last) / 2 };
  }

  /** How far the result moves when only some quantities have other numbers in each design. */
  private movesBy(numbers: readonly Numbers[]): number {
    const own = this.again(new Map()).result ?? NaN;
    return this.changeOf(
      own,
      numbers.map((some) => this.again(some).result),
    );
  }

  // The parts --------------------------------------------------------------------------------------

  /** The parts, with the same quantity of matched transistors together where one equation reads them. */
  private alike(): number[][] {
    const { find, union } = unionFind();
    const placeOf = new Map(this.parts.map((cell) => [this.ids[cell], cell]));
    const quantities = new Set(
      this.parts.flatMap((cell) => {
        const { kind, name } = partsOf(this.ids[cell]);
        return kind === 'device' ? name : [];
      }),
    );
    const ordered = matchedIn(this.own.pass).flatMap((paths) =>
      [...quantities].flatMap((name) => {
        const cells = paths.flatMap((path) => placeOf.get(`d:${path}${name}`) ?? []);
        for (const { reading } of this.equations) {
          const read = new Set(reading.cells.values());
          const [first, ...others] = cells.filter((cell) => read.has(cell));
          for (const cell of others) union(String(first), String(cell));
        }
        return cells;
      }),
    );
    const all = new Set([...ordered, ...this.parts]);
    return [...grouped(all, (cell) => find(String(cell))).values()];
  }

  /** The parts that move the result only together, as one part. The smaller one of two equal currents rises only where
   *  both do. Undefined where the parts move the result alone, or are different quantities. */
  private together(each: readonly Moving[], change: number): Moving[] | undefined {
    const small = COUNTS * Math.abs(change);
    if (!(each.reduce((sum, { first }) => sum + Math.abs(first), 0) < small)) return undefined;
    const cells = each.flatMap((part) => (Math.abs(part.last) >= small ? part.cells : []));
    const names = new Set(cells.map((cell) => partsOf(this.ids[cell]).name));
    return names.size === 1 ? [{ cells, ...this.effectOf(cells) }] : undefined;
  }

  private described({ cells, moves, share }: Moving, causes?: readonly ReasonCause[]): ReasonPart {
    const of = cells.map((cell) => this.moved(this.ids[cell]));
    return {
      of,
      moves,
      ...(share ? { share: this.named(share) } : {}),
      ...(causes ? { causes } : {}),
    };
  }

  private named({ in: { id }, of }: Share): NonNullable<ReasonPart['share']> {
    return { ...(id === undefined ? {} : { in: nameInFile(id) }), of };
  }

  /** What the table says about the change of a quantity of some transistors: it is read again with only one of the
   *  values that it is read at in place of the one at the design. */
  private causesOf(cells: readonly number[]): readonly ReasonCause[] | undefined {
    if (cells.every((cell) => this.isChoice(this.ids[cell]))) return [];
    const reads = cells.map((cell) => this.readAgain(this.ids[cell]));
    const causes = CAUSES.flatMap((key): ReasonCause[] => {
      const numbers = reads.map((read) => read?.(key));
      if (numbers.some((x) => x === undefined)) return [];
      const inDesigns = this.taken.map(
        (_, i) => new Map(cells.map((cell, j) => [cell, numbers[j]![i]] as const)),
      );
      return [
        {
          key,
          of: cells.map((cell) => this.moved(`d:${partsOf(this.ids[cell]).path}${key}`)),
          changes: cells.map((cell, j) => this.changeOf(this.values[cell]!, numbers[j]!)),
          moves: this.effectOf(cells, inDesigns).moves,
        },
      ];
    });
    const isCounted = counting(causes.map(({ moves }) => moves));
    const counted = causes.filter(({ moves }) => isCounted(moves)).sort(byMoves);
    const [first, ...others] = counted;
    const isChoice = first?.of.every(({ name }) => this.isChoice(`d:${name}`));
    if (isChoice && !others.length) return [];
    return counted.length ? counted : undefined;
  }

  /** The numbers of a quantity of a transistor in the designs beside this one, where the transistor is read with only
   *  `key` at its value there. Undefined where the table does not place the transistor by these values, for example
   *  below the gate voltage of its largest gm/ID. */
  private readAgain(id: string): ((key: CauseKey) => number[] | undefined) | undefined {
    const { kind, path, name } = partsOf(id);
    if (kind !== 'device' || CAUSES.some((key) => key === name)) return undefined;
    const { of, sized } = this.own.pass;
    const isDiode = of.circuit.levels.get(path)?.line?.diode === true;
    const keys = CAUSES.filter((key) => !(isDiode && key === 'vds'));
    const own = sized.get(path)?.quantities;
    if (!own || keys.some((key) => own[key] === undefined)) return undefined;
    const states = keys.map((key) => [key, own[key]] as const);
    const read = (other?: readonly [CauseKey, number]): number | undefined =>
      of.sizedBy(path, new Map([...states, ...(other ? [other] : [])]))?.quantities?.[name];
    const again = read();
    if (again === undefined || Math.abs(again / own[name] - 1) > SAME_POINT) return undefined;
    return (key) => {
      if (!keys.includes(key)) return undefined;
      const numbers = this.taken.flatMap(({ pass }) => {
        const value = pass.sized.get(path)?.quantities?.[key];
        const there = value === undefined ? undefined : read([key, value]);
        return there === undefined ? [] : [own[name] + there - again];
      });
      return numbers.length === this.taken.length ? numbers : undefined;
    };
  }

  /** What gives an unknown. A line can state a quantity of its transistor by another one, such as the width of a
   *  copy. */
  private givenBy(id: string): ReturnType<Order['givenBy']['get']> {
    const { givenBy, cell } = this.own.pass.of.order;
    const stated = partsOf(id).kind === 'device' ? cell.get(`s:${id.slice(2)}`) : undefined;
    return givenBy.get(stated ?? cell.get(id) ?? NaN);
  }

  /** Whether an unknown has the number of the choice. */
  private isChoice(id: string): boolean {
    const by = this.givenBy(id);
    if (id === `p:${this.step.knob.name}`) return true;
    if (by?.kind !== 'statement' && by?.kind !== 'expression') return false;
    const [cell] = by.reading.cells.values();
    return isAlias(by) && cell !== undefined && this.isChoice(this.ids[cell]);
  }

  // The words --------------------------------------------------------------------------------------

  /** The equations that read some quantities, from the one of the result down. With several of them, the equation of the
   *  result stands first, because it says how the others act together. */
  private equationsOf(cells: readonly number[]): CalculatedValue[] {
    const { pass, value } = this.own;
    const read = new Set(cells);
    const some = new Set<Equation>();
    for (const equation of this.equations) {
      if (![...equation.reading.cells.values()].some((cell) => read.has(cell))) continue;
      if (!isAlias(equation)) some.add(equation);
      else if (equation.cell !== undefined) read.add(equation.cell);
    }
    const last = this.equations.filter((equation) => !isAlias(equation)).at(-1);
    if (some.size > 1 && last) some.add(last);
    const { expr, path } = this.at;
    return this.equations
      .filter((equation) => some.has(equation))
      .reverse()
      .flatMap(({ id }) =>
        id === undefined
          ? { name: 'value', value, kind: 'expression', ...asWritten(pass, path, expr) }
          : (calculatedOf(pass, id) ?? []),
      );
  }

  private inShort(
    counted: readonly Moving[],
    [first, second]: readonly ReasonPart[],
  ): ReasonInShort | undefined {
    if (counted.length === 1) return first.share && { kind: 'share', part: first };
    if (counted.length !== 2 || first.moves * second.moves > 0) return undefined;
    return Math.abs(second.moves) < NEARLY * Math.abs(first.moves)
      ? undefined
      : { kind: 'against', more: first, less: second };
  }
}

/** The transistors that match, by their levels: the circuit pairs them (matchesIn), and they have one table, one length
 *  and one width. Each group has the order of the sheet. */
function matchedIn({ of: { circuit }, sized }: Pass): string[][] {
  const flat = flatCircuit(circuit.tree.levels.values());
  const placed = flat.devices.map(({ at: { path }, line }) => {
    const { meta, id } = circuit.levels.get(path)?.table ?? {};
    const { L, W } = sized.get(path)?.report ?? {};
    return { path, polarity: line.polarity ?? meta?.polarity?.device, device: id?.device, L, W };
  });
  const areEqual = (a: number, b: number): boolean => {
    const [x, y] = [placed[a], placed[b]];
    if (x && y) return x.device === y.device && isSameRatio(x.L, y.L) && isSameRatio(x.W, y.W);
    const [p, q] = [a, b].map((i) => flat.elements[i - placed.length]?.element.value);
    return p !== undefined && p === q;
  };
  const { find, union } = unionFind();
  const ratio = (a: number, b: number): number | undefined => (areEqual(a, b) ? 1 : undefined);
  for (const { a, b } of matchesIn(flat, (i) => placed[i].polarity, ratio))
    union(placed[a].path, placed[b].path);
  return [
    ...grouped(
      placed.map(({ path }) => path),
      find,
    ).values(),
  ];
}
