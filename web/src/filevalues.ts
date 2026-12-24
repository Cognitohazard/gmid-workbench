// The numbers of a calculated sheet file at the places where the Design tab shows them: each with its unit
// and its table error, or with what it waits for.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  PATH_SEP,
  checkMarginText,
  createEngine,
  formatDisplay,
  leastHeadroomsOf,
  millivoltText,
  noValueText,
  sameCondition,
  scalarScope,
  sheetFile,
  treeCheckResults,
  waitsText,
  worstPointByCheck,
  type Blocker,
  type CheckResult,
  type ConditionKey,
  type ConditionRun,
  type SheetResult,
} from '@gmid/mostab-core';
import { fieldText } from './eng';
import type { ErrorHost, ErrorMark, ErrorPoint } from './errorHost.svelte';
import {
  idOf,
  markOf,
  noValueWords,
  numberText,
  type CountedFile,
  type FieldView,
  type FileRows,
  type RequirementPoint,
  type RequirementResult,
  type RequirementRow,
  type ShownValue,
} from './filerows';
import { escapeHtml, qLabel } from './labels';
import type { NumberFor, ValueFor } from './sheetnames';

export interface CalculatedFile {
  readonly counted: CountedFile;
  readonly rows: Pick<FileRows, 'reader' | 'nameOf' | 'requirements'>;
  /** The numbers on the screen, which are those of the design at one condition. */
  readonly result: SheetResult;
  readonly key: ConditionKey;
  /** Every condition that is calculated. */
  readonly runs: readonly ConditionRun[];
  readonly errors: Pick<ErrorHost, 'value' | 'check'>;
  /** A point of a run as text, such as "VDD = 1.62 V". */
  readonly pointName: (at: ErrorPoint) => string;
}

/** What the Design tab takes from a calculation. */
export interface FileValues {
  readonly valueFor: ValueFor;
  /** For a list of many names, because it leaves out what a value waits for. */
  readonly numberFor: NumberFor;
  readonly resultFor: ResultFor;
  readonly foundFor: (view: FieldView) => FoundValue | undefined;
  /** The id of the row of a check: its requirement, or else the part that it is about. */
  readonly rowOf: (check: string) => string | undefined;
}

/** The value of a field that is left to the tool. */
export interface FoundValue {
  /** The number as the field shows it. Absent while there is none. */
  readonly text?: string;
  readonly title: string;
  readonly mark?: ErrorMark;
}

/** The Design tab of a sheet without a calculation. */
export const NO_VALUES: FileValues = {
  valueFor: () => undefined,
  numberFor: () => undefined,
  resultFor: () => undefined,
  foundFor: () => undefined,
  rowOf: () => undefined,
};

/** What the calculation gives for a requirement. Without a limit it is only the value, and without a
 *  value it is what the value waits for. */
export type ResultFor = (row: RequirementRow) => RequirementResult | ShownValue | undefined;

/** How far a search can end from the value that the design must reach, relative to the value. */
const REACHED = 1e-3;

const engine = createEngine();

/** The check with this id at a point of some runs. */
export function checkAt(
  runs: readonly ConditionRun[],
  { key, rangeEnd }: ErrorPoint,
  id: string,
): CheckResult | undefined {
  const res = runs.find((r) => sameCondition(r.key, key))?.result;
  const at = rangeEnd === undefined ? res : res?.rangeEnds?.find((e) => e.name === rangeEnd);
  return at && treeCheckResults(at).get(id);
}

/** The id of the check that a requirement of the file is. Absent for what the design must reach exactly. */
function checkOf({ lines }: CountedFile, [list, index]: RequirementRow['path'], of: string) {
  if (list === 'checks') return lines.checks[Number(index)]?.id;
  if (list === 'required') return undefined;
  const name = list === 'transistors' ? of.split('.')[0] : undefined;
  return leastHeadroomsOf(lines).find((h) => h.of?.name === name)?.id;
}

export function fileValues(calculated: CalculatedFile): FileValues {
  const { counted, rows, result, key, runs, errors, pointName } = calculated;
  const { values } = result;
  const items = result.items ?? [];
  const worst = worstPointByCheck(runs);

  /** The number that an expression reads by this name. The voltages of a transistor that no equation
   *  can have stand only in its report. */
  function numberOf(name: string): number | undefined {
    const [, part, quantity] = /^(\w+)\.(\w+)$/.exec(name) ?? [];
    const sizing = part && result.blocks?.find((b) => b.name === part)?.sizing;
    const v =
      values[sheetFile.withJoinedNames(name)] ?? (sizing ? sizing.bias?.[quantity] : undefined);
    return Number.isFinite(v) ? v : undefined;
  }

  /** The units that the value of a name is written in. */
  function unitsOf(name: string): ReturnType<typeof sheetFile.unitsIn> {
    const { file } = counted;
    const { unit, displayUnit } = sheetFile.unitsIn(
      sheetFile.at(file, sheetFile.entryOf(file, 'value', name) ?? []),
    );
    return { unit: unit ?? rows.reader.unitOf(name), displayUnit };
  }

  /** The number of an expression of the file. */
  function evaluated(expr: unknown): number | undefined {
    if (typeof expr === 'number') return expr;
    try {
      const v = engine.evaluate(sheetFile.withJoinedNames(String(expr)), scalarScope(values));
      return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    } catch {
      return undefined;
    }
  }

  function numberFor(name: string): string | undefined {
    const v = numberOf(name);
    if (v === undefined) return undefined;
    const { unit, displayUnit } = unitsOf(name);
    // A quantity of a transistor is a plain number where its unit goes without saying, such as gm/ID.
    return formatDisplay(v, unit, displayUnit, name.includes('.'), true);
  }

  function valueFor(name: string): ShownValue | undefined {
    const v = numberOf(name);
    if (v === undefined) return waitsOf(name);
    const { unit, displayUnit: display } = unitsOf(name);
    const what = name.includes('.') ? nameHtml(name) : qLabel(name);
    return {
      html: escapeHtml(numberFor(name)!),
      mark: errors.value(`file:${name}`, { key }, name, v, { what, unit, display }),
    };
  }

  function foundFor({ found, units }: FieldView): FoundValue | undefined {
    if (found === undefined) return undefined;
    const v = numberOf(found);
    const value = valueFor(found);
    if (v === undefined)
      return { title: `The tool finds this value. ${sentence(noValueWords(value))}` };
    return {
      text: numberText(v, units, fieldText),
      title: 'The tool finds this value. Type a number to set it.',
      mark: markOf(value),
    };
  }

  /** What a value waits for. */
  function waitsOf(name: string): ShownValue | undefined {
    const joined = sheetFile.withJoinedNames(name);
    const on = result.waitsFor?.[joined] ?? [];
    // The value or the transistor that leaves it without a number says why at its own place.
    const cause = result.withheld?.[joined];
    if (!on.length && cause && cause !== joined && joined.split('__')[0] !== cause)
      return { waitsFor: [escapeHtml(cause)] };
    return missing(on, () => noValueText(items, joined) ?? (on.length ? waitsText(on) : undefined));
  }

  /** What stands in place of a number: the fields that are left to set and the names that nothing defines,
   *  as the line under the title has them, else the sentence of `reason`. */
  function missing(
    on: readonly Blocker[],
    reason: () => string | undefined,
  ): ShownValue | undefined {
    if (on.length && on.every((b) => b.why !== 'many' && b.why !== 'one-way')) {
      const names = on.flatMap((b) => b.names?.map((n) => qLabel(n)) ?? [rows.nameOf(b.at)]);
      return { waitsFor: [...new Set(names)] };
    }
    const why = reason();
    if (why === undefined) return undefined;
    return {
      why: why.replace(/^Not/, 'not').replace(/\.$/, '').replaceAll('the engine', 'the tool'),
    };
  }

  const valueText = ({ field }: RequirementRow, v: number): string =>
    escapeHtml(formatDisplay(v, field.units.unit, field.units.displayUnit, false, true));

  const valueHtml = (row: RequirementRow, { transistor, lhsValue }: CheckResult): string =>
    transistor !== undefined ? escapeHtml(millivoltText(lhsValue)) : valueText(row, lhsValue);

  /** A check at one point, in the unit of the limit that the designer typed. */
  function pointOf(row: RequirementRow, check: CheckResult, at: ErrorPoint): RequirementPoint {
    const { unit, displayUnit: display } = row.field.units;
    const marks = errors.check(`file:${check.id}`, at, check, {
      what: row.nameHtml,
      unit,
      display,
    });
    return {
      valueHtml: valueHtml(row, check),
      marginHtml: escapeHtml(marks.within?.margin ?? checkMarginText(check)),
      // A margin that is smaller than its table error decides nothing.
      status: marks.within && check.status === 'pass' ? 'amber' : (check.status as 'pass'),
      mark: marks.lhs,
      within: marks.within,
      // The row of one transistor names it already.
      ...(check.transistor !== undefined && row.path[0] === 'headroom'
        ? { partHtml: escapeHtml(check.transistor) }
        : {}),
    };
  }

  /** What the design reaches where the file states what it must be. */
  function reached(row: RequirementRow): RequirementResult | ShownValue | undefined {
    const { of, path } = row;
    const { unit, displayUnit } = row.field.units;
    const target = sheetFile.at(counted.file, path);
    const [v, asked] = [evaluated(of), evaluated(target)];
    if (v === undefined) return waitsOf(of);
    const html = escapeHtml(formatDisplay(v, unit, displayUnit, false, true));
    if (asked === undefined) return { html };
    const isReached = Math.abs(v - asked) <= REACHED * Math.max(Math.abs(v), Math.abs(asked));
    return {
      atDesign: { valueHtml: html, marginHtml: '', status: isReached ? 'pass' : 'fail' },
    };
  }

  function resultFor(row: RequirementRow): RequirementResult | ShownValue | undefined {
    if (row.path[0] === 'required') return reached(row);
    const id = checkOf(counted, row.path, row.of);
    const check = id === undefined ? undefined : checkAt(runs, { key }, id);
    const value = check && check.status !== 'na' ? undefined : evaluated(row.of);
    if (value !== undefined) return { html: valueText(row, value) };
    if (!check) return waitsOf(row.of);
    if (check.status === 'na') {
      const item = items.find((i) => i.kind === 'requirement' && !i.path.length && i.name === id);
      const on = item?.status === 'withheld' ? item.on.flatMap((o) => o.blockers ?? []) : [];
      return missing(on, () => check.detail);
    }
    const atDesign = pointOf(row, check, { key });
    const tight = worst.get(check.id);
    const isElsewhere = tight && (tight.rangeEnd !== undefined || !sameCondition(tight.key, key));
    const there = isElsewhere ? checkAt(runs, tight, check.id) : undefined;
    if (!there) return { atDesign };
    return {
      atDesign,
      worst: { ...pointOf(row, there, tight!), whereHtml: escapeHtml(pointName(tight!)) },
    };
  }

  function rowOf(check: string): string | undefined {
    const row = rows.requirements.find(({ path, of }) => checkOf(counted, path, of) === check);
    if (row) return idOf(row.path);
    const [part, inside] = check.split(PATH_SEP);
    const place = inside === undefined ? undefined : sheetFile.entryOf(counted.file, 'part', part);
    return place && idOf(place);
  }

  return { valueFor, numberFor, resultFor, foundFor, rowOf };
}

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** A quantity of a transistor as text names it: "gm of M1". */
const nameHtml = (name: string): string => {
  const at = name.lastIndexOf('.');
  return `${qLabel(name.slice(at + 1))} of ${escapeHtml(name.slice(0, at))}`;
};
