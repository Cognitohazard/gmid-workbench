// The results of two designs beside each other: each requirement at its worst checked point, the supply
// current, the gate area and the widths. Both designs are calculated with the tables that are loaded now
// and at the same conditions, so a difference comes from the designs or from their equations.
//
// It is data, so a test reads it without a browser.

import {
  ALL_CORNERS,
  aggregateConditionRuns,
  baseOf,
  conditionTextIn,
  formatDisplay,
  gateArea,
  isPureNumberUnit,
  isWithinTableError,
  lineText,
  pointReason,
  rangeEndNames,
  sameCondition,
  sizedDevices,
  supplyCurrent,
  type CharacterizedDevice,
  type Compared,
  type ConditionAggregate,
  type ConditionIssue,
  type ConditionKey,
  type ConditionRun,
  type CornerSelection,
  type DesignVerdict,
  type DeviceLookup,
  type MissedCheck,
  type SelectionRun,
  type SheetResult,
  type SizedTransistor,
  sheetFile,
} from '@gmid/mostab-core';
import { limitHtml } from './differences';
import { differenceText, rangeText } from './eng';
import type { ErrorHost } from './errorHost.svelte';
import { channelOf, describeBinding, devicePdk, type Bench } from './families';
import {
  countText,
  countedOf,
  fileRows,
  openEntries,
  type CountedFile,
  type FileRows,
  type MissedValue,
  type OpenEntries,
  type OutsideRow,
  type RequirementPoint,
  type RequirementRow,
} from './filerows';
import { checkAt, checkOf, fileValues, type FileValues, type TransistorLimit } from './filevalues';
import { escapeHtml, htmlPlain, qLabel } from './labels';
import { areaText } from './mapwords';
import { shownAs, type ShownVerdict } from './verdict';

type Pair = sheetFile.Pair;

// ---------------------------------------------------------------------------------------------
// The conditions of the two designs
// ---------------------------------------------------------------------------------------------

/** The device whose conditions a design is calculated at. It is the active one, unless the design names
 *  tables of another process only. */
export function primaryFor(
  { design }: Pair,
  active: CharacterizedDevice,
  deviceOf: DeviceLookup,
): CharacterizedDevice {
  const named = Object.values(design.tables ?? {}).flatMap((table) => deviceOf(table) ?? []);
  if (!named.length || named.some((d) => devicePdk(d) === devicePdk(active))) return active;
  return named.find((d) => channelOf(d) === channelOf(active)) ?? named[0];
}

/** The conditions at which two designs on different processes are compared. */
export interface PairedConditions {
  /** Those of the other design, with the one that it is sized at. */
  readonly selection: CornerSelection;
  /** Whether a condition of the present design has one beside it. */
  readonly isPaired: (key: ConditionKey) => boolean;
  /** The conditions that only one of the two has. Both designs leave them out. */
  readonly leftOut: readonly string[];
}

/**
 * Pairs the conditions of the present design with those of another process. Each design is sized at the
 * nominal condition of its own process, so `tt` stands beside `typical`. Any other two have one name
 * and one temperature.
 */
export function pairedConditions(
  { keys, base }: Pick<SelectionRun, 'keys' | 'base'>,
  selection: CornerSelection,
  present: CharacterizedDevice,
  other: CharacterizedDevice,
): PairedConditions {
  const [nominal, otherNominal] = [present, other].map((device) => baseOf(device, ALL_CORNERS));
  const pairOf = (key: ConditionKey): ConditionKey | undefined =>
    nominal && otherNominal && sameCondition(key, nominal)
      ? otherNominal
      : other.keys.find(
          (k) => sameCondition(k, key) && !(otherNominal && sameCondition(k, otherNominal)),
        );
  const conditions = keys.map(pairOf).filter((key) => key !== undefined);
  const sizedAt = (base && pairOf(base)) ?? otherNominal;
  const alone = [
    ...keys.filter((key) => !pairOf(key)).map((key) => conditionTextIn(present, key)),
    ...(selection.conditions === 'all' ? other.keys : [])
      .filter((key) => !conditions.some((k) => sameCondition(k, key)))
      .map((key) => conditionTextIn(other, key)),
  ];
  return {
    selection: { ...selection, conditions, ...(sizedAt && { base: sizedAt }) },
    isPaired: (key) => pairOf(key) !== undefined,
    leftOut: [...new Set(alone)],
  };
}

// ---------------------------------------------------------------------------------------------
// One design with its numbers
// ---------------------------------------------------------------------------------------------

export interface Design {
  readonly counted: CountedFile;
  readonly rows: FileRows;
  /** Absent while the design is not calculated. */
  readonly result?: SheetResult;
  readonly runs: readonly ConditionRun[];
  readonly values?: FileValues;
  /** The verdict that the design has on the screen. Undetermined while something in the sheet is left open. */
  readonly verdict: ShownVerdict;
  /** The device that names the conditions. */
  readonly primary?: CharacterizedDevice;
}

/** A sheet and its design with the lines, the count and the rows. */
export function countedDesign(pair: sheetFile.Pair): Pick<Design, 'counted' | 'rows'> {
  const counted = countedOf(pair);
  return { counted, rows: fileRows(counted) };
}

/** The verdict of a design: undetermined while something in its sheet is left open, else the one over every
 *  point that is checked. Without any point, it is undetermined where the design waits for a table whose file
 *  can't be read now (`isClosed`). */
export const designVerdict = (
  open: OpenEntries | undefined,
  over: ConditionAggregate['verdict'],
  isClosed: boolean,
): (Compared & { readonly verdict: DesignVerdict }) | undefined =>
  open || (isClosed && !over) ? { verdict: 'undetermined' } : over;

/** Whether a check that a design misses decides its verdict. It is critical and has a number, and a non-compliant
 *  design misses it by more than the error of the table. */
export function decidesVerdict(
  { critical, fails }: MissedCheck,
  verdict: ShownVerdict | undefined,
): boolean {
  if (!critical || !fails) return false;
  if (verdict === 'borderline') return true;
  return verdict === 'non-compliant' && !isWithinTableError({ kind: 'fails', data: fails });
}

/** The run where a design is sized, else the first. */
export const homeRunOf = (runs: readonly ConditionRun[]): ConditionRun | undefined =>
  runs.find((r) => r.design === 'sized') ?? runs[0];

/** The issues of a condition that has no result for want of a table that the bench holds, but whose file can't
 *  be read now. */
export const closedIn = (
  run: ConditionRun | undefined,
  isClosed: Bench['isClosed'],
): readonly ConditionIssue[] =>
  (run?.state === 'not-evaluated' ? run.issues : []).filter(
    (i) =>
      i.kind === 'absent-condition' && i.missing === 'condition' && isClosed(i.device, run!.key),
  );

/** The name of a checked point as a value shows it, such as "ss 125 °C, VDD = 1.62 V". */
function pointNames(
  { counted: { lines } }: Pick<Design, 'counted'>,
  runs: readonly ConditionRun[],
  primary: CharacterizedDevice | undefined,
): (point: { readonly key: ConditionKey; readonly rangeEnd?: string }) => string {
  const calculated = runs.find(({ result }) => result?.rangeEnds)?.result;
  const ends = rangeEndNames(lines, calculated?.rangeEnds ?? []);
  return ({ key, rangeEnd }) =>
    [
      ...(runs.length > 1 ? [conditionTextIn(primary, key)] : []),
      ...(rangeEnd !== undefined
        ? [ends.get(rangeEnd) ?? rangeEnd]
        : runs.length > 1
          ? []
          : ['the design point']),
    ].join(', ');
}

/** A design with what its calculation gives. `primary` is the device that names the conditions, and `isClosed`
 *  tells which tables can't be read now. The runs have their verdicts after the comparison with the errors of
 *  the table, and `errors` gives a miss that is smaller than its error. */
export function calculatedDesign(
  { counted, rows }: Pick<Design, 'counted' | 'rows'>,
  runs: readonly ConditionRun[],
  primary: CharacterizedDevice | undefined,
  isClosed: Bench['isClosed'],
  errors?: Pick<ErrorHost, 'check'>,
): Design {
  const run = homeRunOf(runs);
  const result = run?.result;
  const over = aggregateConditionRuns(runs).verdict;
  const verdict = shownAs(
    designVerdict(openEntries(rows), over, closedIn(run, isClosed).length > 0),
  );
  if (!result) return { counted, rows, runs, verdict, primary };
  return {
    ...{ counted, rows, runs, result, verdict, primary },
    values: fileValues({
      ...{ counted, rows, runs, result, key: run.key },
      errors: {
        // A number beside that of another design has no error of its own.
        value: () => undefined,
        check: (place, point, check, as, worst) =>
          errors && (worst?.check ?? check).status === 'fail'
            ? { within: errors.check(place, point, check, as, worst).within }
            : {},
      },
      pointName: pointNames({ counted }, runs, primary),
    }),
  };
}

/** Gives a design to show: the design itself, or the last one that had its numbers while it is calculated again.
 *  `of` tells which design it is, because the numbers of another one say nothing about it. */
export function lastCalculated(): (design: Design, isWaiting: boolean, of?: unknown) => Design {
  let last: { readonly of: unknown; readonly design: Design } | undefined;
  return (design, isWaiting, of) => {
    if (isWaiting) return last && last.of === of ? last.design : design;
    if (design.result) last = { of, design };
    return design;
  };
}

// ---------------------------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------------------------

/** What one design has in a row of the table. */
export type ResultCell =
  | {
      readonly html: string;
      readonly status?: RequirementPoint['status'];
      /** The limit, where the two designs have another one. */
      readonly limitHtml?: string;
      /** The point where the value is the worst, such as "VDD = 1.62 V". */
      readonly at?: string;
    }
  | {
      readonly missing: 'not asked' | 'not calculated' | MissedValue['why'];
      readonly limitHtml?: string;
    };

export interface ResultRow {
  readonly nameHtml: string;
  /** The limit, where both designs have it. */
  readonly limitHtml?: string;
  readonly one: ResultCell;
  /** What the second design has, or why it has no value of its own. */
  readonly other: ResultCell | { readonly reasonHtml: string };
  readonly difference?: string;
}

/** A cell with the number in it, from which the difference comes. */
interface Valued {
  readonly cell: ResultCell;
  readonly value?: number;
}
const NOT_CALCULATED: Valued = { cell: { missing: 'not calculated' } };

/** Whether a requirement has a number at each checked point. */
const isEverywhere = (runs: readonly ConditionRun[], id: string): boolean =>
  runs.every(({ key, result }) =>
    [undefined, ...(result?.rangeEnds ?? [])].every((end) => {
      const check = checkAt(runs, { key, rangeEnd: end?.name }, id);
      return !end?.error && check !== undefined && check.status !== 'na';
    }),
  );

/** The value of a requirement at its worst checked point. A critical one without a number at one of the
 *  points has none, because the design is undetermined for that reason. */
function worstOf({ values, runs, counted }: Design, row: RequirementRow): Valued {
  const given = values?.resultFor(row);
  if (given && 'why' in given && given.isMissed) return { cell: { missing: given.why } };
  if (!given || !('atDesign' in given))
    return given && 'html' in given ? { cell: { html: given.html } } : NOT_CALCULATED;
  const id = checkOf(counted, row.path, row.of);
  if (id !== undefined && row.kind?.isCritical && !isEverywhere(runs, id)) return NOT_CALCULATED;
  const { atDesign, worst } = given;
  const { value, valueHtml: html, status } = worst ?? atDesign;
  const at = worst ? htmlPlain(worst.whereHtml) : 'the design point';
  return { value, cell: { html, status, at } };
}

/** The critical requirements that decide a non-compliant or a borderline design. */
export const missedIn = (design: Design): readonly RequirementRow[] =>
  design.rows.requirements.filter((row) => {
    const { cell } = worstOf(design, row);
    const status = design.verdict === 'borderline' ? 'borderline' : 'fail';
    return row.kind?.isCritical !== false && 'status' in cell && cell.status === status;
  });

/** Why a design has its verdict where no missed requirement says it (missedIn), in one sentence. It is the reason
 *  of the first point that decides the verdict. `at` names that point, where it is not the one that the design is
 *  sized at. Undefined for a compliant design, and for a non-compliant one that misses a requirement. */
export function whyNot(
  design: Design,
): { readonly at?: string; readonly text: string } | undefined {
  const { counted, runs, primary } = design;
  const isMissed = missedIn(design).length > 0;
  const sized = runs.find((r) => r.design === 'sized');
  const nameOf = pointNames({ counted }, runs, primary);
  const deciding = aggregateConditionRuns(runs).verdict?.decidedBy ?? [];
  for (const run of runs)
    for (const [index, { verdict, rangeEnd }] of run.points.entries()) {
      if (isMissed && verdict?.verdict === 'non-compliant') continue;
      if (!deciding.some((d) => sameCondition(d.key, run.key) && d.rangeEnd === rangeEnd)) continue;
      const [line] = pointReason({
        ...{ run, index, base: sized?.result, device: primary, doc: counted.lines },
        nameBinding: describeBinding,
      }).lines;
      if (!line) continue;
      const isBase = run === sized && rangeEnd === undefined;
      const at = isBase ? undefined : nameOf({ key: run.key, rangeEnd });
      return { at, text: lineText(line) };
    }
  return undefined;
}

/** Whether a design misses what a transistor must keep. */
const isMiss = (limit: TransistorLimit | undefined): boolean =>
  limit?.status === 'fail' || limit?.status === 'borderline';

/** Why a design has its verdict where no row of its results shows it, after the name of the design: "now: The
 *  tool found no V(tail) that balances the currents of M1 and M2." A design with something left open says how
 *  much. */
export function reasonText(design: Design, name: string): string | undefined {
  const { verdict, values } = design;
  if (verdict === 'non-compliant' || verdict === 'borderline') {
    const status = verdict === 'borderline' ? 'borderline' : 'fail';
    const limits = [...(values?.limits().values() ?? [])];
    if (missedIn(design).length || limits.some((l) => l.status === status)) return undefined;
  }
  const open = openEntries(design.rows);
  if (open) return `${name}: ${countText(open)}.`;
  const why = whyNot(design);
  return why && `${name}${why.at === undefined ? '' : ` at ${why.at}`}: ${why.text}`;
}

const isHeadroom = ({ path }: RequirementRow): boolean => path.includes('headroom');
const unitOf = ({ field }: RequirementRow): string =>
  isPureNumberUnit(field.units.unit) ? '' : field.units.unit!;

/** The requirements of two designs in pairs by their names. The two sheets of one design can have a
 *  requirement in two units, and two different sheets can't. */
function pairs(
  one: readonly RequirementRow[],
  other: readonly RequirementRow[],
  isOneSheet: boolean,
): (readonly [RequirementRow | undefined, RequirementRow | undefined])[] {
  const left = new Set(other);
  const paired = one.map((row) => {
    const able = [...left].filter(
      (r) => r.nameHtml === row.nameHtml && (isOneSheet || unitOf(r) === unitOf(row)),
    );
    // Two requirements on one result, such as a lowest and a highest value, have one name.
    const partner = able.find((r) => r.op === row.op) ?? able[0];
    left.delete(partner);
    return [row, partner] as const;
  });
  return [...paired, ...[...left].map((row) => [undefined, row] as const)];
}

function requirementResult(
  [one, other]: readonly [Design, Design],
  [row, partner]: readonly [RequirementRow | undefined, RequirementRow | undefined],
): ResultRow {
  const [a, b] = (
    [
      [one, row],
      [other, partner],
    ] as const
  ).map(([design, asked]) =>
    asked
      ? { ...worstOf(design, asked), limit: limitHtml(design.counted.file, asked.path) }
      : { cell: { missing: 'not asked' } as const, value: undefined, limit: undefined },
  );
  const isOneLimit = a.limit === b.limit;
  const { nameHtml, field } = (row ?? partner)!;
  const isOneUnit = row && partner && unitOf(row) === unitOf(partner);
  const difference =
    isOneUnit && a.value !== undefined && b.value !== undefined
      ? differenceText(a.value, b.value, field.units, isHeadroom(row))
      : '';
  const cell = ({ cell, limit }: typeof a): ResultCell =>
    isOneLimit || limit === undefined ? cell : { ...cell, limitHtml: limit };
  return {
    nameHtml,
    ...(isOneLimit && { limitHtml: a.limit }),
    one: cell(a),
    other: cell(b),
    ...(difference && { difference }),
  };
}

/** The verdicts of a design that is not calculated at each point. */
const WITHOUT_ANSWER: ReadonlySet<ShownVerdict> = new Set([
  'undetermined',
  'no-operating-point',
  'not-calculated',
]);

/** The regions and the smallest widths of transistors that at least one of two designs misses, each at its worst
 *  point. Transistors with the same numbers have one row. */
function limitRows(designs: readonly [Design, Design]): ResultRow[] {
  const [a, b] = designs.map(({ values }) => values?.limits());
  const cell = ({ verdict }: Design, limit: TransistorLimit | undefined): ResultCell => {
    const isOpen = WITHOUT_ANSWER.has(verdict);
    if (!limit) return { missing: isOpen ? 'not calculated' : 'not asked' };
    const { status, marginHtml, whereHtml } = limit;
    // Without an answer, the worst point is not known, so a transistor in its region here can leave it elsewhere.
    if (status === 'na' || (isOpen && !isMiss(limit))) return { missing: 'not calculated' };
    const at = whereHtml === undefined ? 'the design point' : htmlPlain(whereHtml);
    return { html: marginHtml || 'no load', status, at };
  };
  const rows = new Map<string, { readonly names: string[]; readonly row: ResultRow }>();
  for (const id of new Set([...(a?.keys() ?? []), ...(b?.keys() ?? [])])) {
    const limits = [a?.get(id), b?.get(id)] as const;
    if (!limits.some(isMiss)) continue;
    const { name, transistor } = (limits[0] ?? limits[1])!;
    const [one, other] = [cell(designs[0], limits[0]), cell(designs[1], limits[1])];
    const [from, to] = [one, other].map((c, i) => ('html' in c ? limits[i]?.volts : undefined));
    const difference =
      from === undefined || to === undefined ? '' : differenceText(from, to, { unit: 'V' }, true);
    const row = { nameHtml: escapeHtml(name), one, other, ...(difference && { difference }) };
    const key = JSON.stringify(row);
    rows.set(key, { names: [...(rows.get(key)?.names ?? []), escapeHtml(transistor)], row });
  }
  return [...rows.values()].map(({ names, row }) => ({
    ...row,
    nameHtml: `${row.nameHtml} of ${names.join(', ')}`,
  }));
}

/** A row with one number of each design. */
export function numberRow(
  nameHtml: string,
  numbers: readonly (number | undefined)[],
  html: (value: number) => string,
): ResultRow {
  const cell = (value: number | undefined): ResultCell =>
    value === undefined ? { missing: 'not calculated' } : { html: html(value) };
  const [a, b] = numbers;
  const difference = a === undefined || b === undefined ? '' : differenceText(a, b, {});
  return { nameHtml, one: cell(a), other: cell(b), ...(difference && { difference }) };
}

/** The range that a value outside the circuit must work over, or undefined where it has none. An end that
 *  the file leaves out is at the value of the design point. */
function rangeCell(
  { counted: { lines }, result }: Design,
  { range, param, field }: OutsideRow,
): ResultCell | undefined {
  if (!range) return undefined;
  const axis = lines.operatingAxes?.find((a) => a.param === param);
  const [min, max] = [axis?.lo, axis?.hi].map((end) =>
    sheetFile.numberIn(end, result?.values ?? {}),
  );
  if (min === undefined || max === undefined) return { missing: 'not calculated' };
  return { html: escapeHtml(rangeText(min, max, field.units)) };
}

/** The ranges that two different sheets must work over, by what each range is of. */
function rangeRows(one: Design, other: Design): ResultRow[] {
  const [a, b] = [one, other].map(
    (design) =>
      new Map(
        design.rows.outside.flatMap((row) => {
          const cell = rangeCell(design, row);
          return cell ? [[row.word, cell] as const] : [];
        }),
      ),
  );
  return [...new Set([...a.keys(), ...b.keys()])].map((word) => ({
    nameHtml: `${escapeHtml(word)} range, asked`,
    one: a.get(word) ?? { missing: 'not asked' },
    other: b.get(word) ?? { missing: 'not asked' },
  }));
}

/** The rows of results of two designs: each requirement, each limit of a transistor that one of them misses, and
 *  then the supply current and the gate area at the design point. Two different sheets also have the ranges that
 *  each one must work over. */
export function resultRows(one: Design, other: Design, isOneSheet: boolean): ResultRow[] {
  const designs = [one, other] as const;
  const requirements = pairs(one.rows.requirements, other.rows.requirements, isOneSheet);
  const numbers = (of: (result: SheetResult, design: Design) => number | undefined) =>
    designs.map((design) => design.result && of(design.result, design));
  return [
    ...requirements.map((pair) => requirementResult(designs, pair)),
    ...limitRows(designs),
    ...(isOneSheet ? [] : rangeRows(one, other)),
    numberRow(
      'supply current',
      numbers((result, { counted: { file, lines } }) => supplyCurrent(file, lines, result)),
      (v) => escapeHtml(formatDisplay(v, 'A', undefined)),
    ),
    numberRow(
      'gate area',
      numbers((result, { counted: { lines } }) => gateArea(lines, result)),
      (v) => escapeHtml(areaText(v)),
    ),
  ];
}

/** The width of each transistor of two designs of one sheet. Transistors with the same widths in both
 *  have one row. */
export function widthRows(one: Design, other: Design): ResultRow[] {
  const [a, b] = [one, other].map(
    ({ result }) =>
      new Map((result ? sizedDevices(result) : []).map((t: SizedTransistor) => [t.device, t.W])),
  );
  const names = new Map<string, string[]>();
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const widths = JSON.stringify([a.get(name), b.get(name)]);
    names.set(widths, [...(names.get(widths) ?? []), name]);
  }
  return [...names.values()].map((alike) =>
    numberRow(
      `${qLabel('W')} of ${alike.map(escapeHtml).join(', ')}`,
      [a.get(alike[0]), b.get(alike[0])],
      (v) => escapeHtml(formatDisplay(v, 'm', undefined)),
    ),
  );
}
