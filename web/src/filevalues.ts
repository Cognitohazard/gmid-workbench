// The numbers of a calculated sheet file at the places where the Design tab shows them: each with its unit
// and its table error, or with what it waits for.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  ELEMENT_UNITS,
  askedHeadrooms,
  checkMarginText,
  createEngine,
  formatDisplay,
  leastHeadroomsOf,
  millivoltText,
  namespaceUnit,
  noValueText,
  sameCondition,
  scalarScope,
  sheetFile,
  treeCheckResults,
  waitsText,
  worstPointByCheck,
  type Blocker,
  type CalculatedValue,
  type CheckResult,
  type ConditionKey,
  type ConditionRun,
  type SheetBlockReport,
  type SheetElement,
  type SheetResult,
  type TreeSizings,
} from '@gmid/mostab-core';
import { APPROX } from './approx';
import { fieldText } from './eng';
import type { ErrorHost, ErrorMark, ErrorPoint } from './errorHost.svelte';
import {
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
import { capacitanceList, hasLesserForm, type SumList } from './sumlist';

export interface CalculatedFile {
  readonly counted: CountedFile;
  readonly rows: Pick<FileRows, 'reader' | 'nameOf' | 'equations' | 'requirements'>;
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
  /** The number of a field that holds an expression or is left to the tool. */
  readonly valueIn: (view: FieldView) => ShownValue | undefined;
  /** The value of a component inside a block, by its path, such as `bias.R1`. */
  readonly componentFor: (component: string, kind: SheetElement['kind']) => ShownValue | undefined;
  /** The headroom of a transistor, by its path, such as `bias.M3`. Absent for one that need not be in
   *  saturation. */
  readonly headroomFor: (transistor: string) => TransistorHeadroom | undefined;
  readonly listOf: ListOf;
  /** Whether the number of an expression rests on a lesser form: the expression reads a capacitance of a
   *  node that does, or it is the name of an equation that reads one. What follows from that equation has
   *  no mark of its own. Without a condition, the number is the one on the screen. */
  readonly isLesser: (expr: string, at?: ConditionKey) => boolean;
  /** Whether each capacitance of a node that rests on a lesser form of this table has the mark ≈ at an
   *  equation or a requirement of the sheet. */
  readonly marksAll: (table: string) => boolean;
}

/** What adds up to the number that an expression reads by this name. Absent where the name has no list, or
 *  no number. */
export type ListOf = (name: string) => SumList | undefined;

export interface TransistorHeadroom {
  readonly value?: ShownValue;
  /** The least headroom that it must have, where it has less. It is 0 V where the sheet asks for none. */
  readonly shortOfHtml?: string;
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
  valueIn: () => undefined,
  componentFor: () => undefined,
  headroomFor: () => ({}),
  listOf: () => undefined,
  isLesser: () => false,
  marksAll: () => false,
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
  const res = resultAt(runs, key);
  const at = rangeEnd === undefined ? res : res?.rangeEnds?.find((e) => e.name === rangeEnd);
  return at && treeCheckResults(at).get(id);
}

const resultAt = (runs: readonly ConditionRun[], key: ConditionKey): SheetResult | undefined =>
  runs.find((r) => sameCondition(r.key, key))?.result;

/** The capacitances of nodes that rest on a lesser form, and the equations that read one. */
function lesserNames({ calculated = [], items = [] }: Partial<SheetResult> = {}): Set<string> {
  const equations = items.filter(
    (i) =>
      i.kind === 'value' &&
      !i.path.length &&
      i.status === 'ok' &&
      i.attributes?.kind === 'value' &&
      i.attributes.fallbacks?.length,
  );
  return new Set([...calculated.filter((c) => hasLesserForm(c)), ...equations].map((x) => x.name));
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

  /** The report of a block or of a transistor, by its path. */
  const reportAt = (path: readonly string[]) =>
    path.reduce<
      Pick<SheetBlockReport, 'blocks' | 'values' | 'sizing' | 'wiringValues'> | undefined
    >((at, name) => at?.blocks?.find((b) => b.name === name), result);

  /** The number that an expression reads by this name, also one of a transistor inside a block, which
   *  only the report of the block has. The voltages of a transistor that no equation can have stand only
   *  in its report. */
  function numberOf(name: string): number | undefined {
    const path = name.split('.');
    const quantity = path.pop()!;
    const joined = sheetFile.withJoinedNames([...path.slice(-1), quantity].join('.'));
    const v =
      values[sheetFile.withJoinedNames(name)] ??
      (path.length
        ? (reportAt(path.slice(0, -1))?.values?.[joined] ??
          reportAt(path)?.sizing?.bias?.[quantity])
        : undefined);
    return Number.isFinite(v) ? v : undefined;
  }

  /** The units that the value of a name is written in. */
  function unitsOf(name: string): ReturnType<typeof sheetFile.unitsIn> {
    const { file } = counted;
    const { unit, displayUnit } = sheetFile.unitsIn(
      sheetFile.at(file, sheetFile.entryOf(file, 'value', name) ?? []),
    );
    // No expression of this sheet can read each quantity of a transistor inside a block.
    const [block, , quantity] = name.split('.').slice(-3);
    const inBlock = block && quantity ? namespaceUnit(quantity) : undefined;
    return { unit: unit ?? rows.reader.unitOf(name) ?? inBlock, displayUnit };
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

  const lesser = lesserNames(result);
  function isLesser(expr: string, at?: ConditionKey): boolean {
    const names = at ? lesserNames(resultAt(runs, at)) : lesser;
    if (!names.size) return false;
    return names.has(expr) || rows.reader.capacitancesIn(expr).some((name) => names.has(name));
  }
  /** The number of an expression, with the mark ≈ where it has one. */
  const marked = (text: string, expr: string, at?: ConditionKey): string =>
    (isLesser(expr, at) ? APPROX : '') + text;

  function marksAll(table: string): boolean {
    const isOf = (c: CalculatedValue): boolean => hasLesserForm(c, table);
    const inBlocks = ({ blocks = [] }: TreeSizings): boolean =>
      blocks.some((b) => b.calculated?.some(isOf) || inBlocks(b));
    const read = [
      ...rows.equations.flatMap(({ equation }) => equation?.expr ?? []),
      ...rows.requirements.map(({ of }) => of),
    ].flatMap((expr) => rows.reader.capacitancesIn(expr));
    return !inBlocks(result) && !result.calculated?.some((c) => isOf(c) && !read.includes(c.name));
  }

  function listOf(name: string): SumList | undefined {
    const calculated = result.calculated?.find((c) => c.name === name);
    return calculated && capacitanceList(calculated);
  }

  function numberFor(name: string): string | undefined {
    const v = numberOf(name);
    if (v === undefined) return undefined;
    const { unit, displayUnit } = unitsOf(name);
    // A quantity of a transistor is a plain number where its unit goes without saying, such as gm/ID.
    return marked(formatDisplay(v, unit, displayUnit, name.includes('.'), true), name);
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

  function valueIn({ found, text, units }: FieldView): ShownValue | undefined {
    if (found !== undefined) return valueFor(found);
    const v = evaluated(text);
    if (v === undefined) return undefined;
    const number = formatDisplay(v, units.unit, units.displayUnit, false, true);
    return { html: escapeHtml(marked(number, text)) };
  }

  function componentFor(component: string, kind: SheetElement['kind']): ShownValue | undefined {
    const path = component.split('.');
    const name = path.pop()!;
    const v = reportAt(path)?.wiringValues?.elements[name];
    return v === undefined
      ? undefined
      : { html: escapeHtml(formatDisplay(v, ELEMENT_UNITS[kind], undefined, false, true)) };
  }

  const headrooms = new Map(askedHeadrooms(counted.lines, result).map((h) => [h.device, h]));

  function headroomFor(transistor: string): TransistorHeadroom | undefined {
    const asked = headrooms.get(transistor);
    if (!asked) return undefined;
    const { here, least, isShort } = asked;
    if (!here) {
      const [vds, vdsat] = ['vds', 'vdsat'].map((q) => valueFor(`${transistor}.${q}`));
      return {
        value: vds && 'html' in vds ? (vdsat && !('html' in vdsat) ? vdsat : undefined) : vds,
      };
    }
    return {
      value: { html: escapeHtml(millivoltText(here.headroom)) },
      ...(isShort ? { shortOfHtml: escapeHtml(millivoltText(least)) } : {}),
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

  const valueText = ({ field, of }: RequirementRow, v: number, at?: ConditionKey): string => {
    const { unit, displayUnit } = field.units;
    return escapeHtml(marked(formatDisplay(v, unit, displayUnit, false, true), of, at));
  };

  /** A check at one point, in the unit of the limit that the designer typed. */
  function pointOf(row: RequirementRow, check: CheckResult, at: ErrorPoint): RequirementPoint {
    const { unit, displayUnit: display } = row.field.units;
    const marks = errors.check(`file:${check.id}`, at, check, {
      what: row.nameHtml,
      unit,
      display,
    });
    return {
      valueHtml:
        check.transistor !== undefined
          ? escapeHtml(millivoltText(check.lhsValue))
          : valueText(row, check.lhsValue, at.key),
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
    const target = sheetFile.at(counted.file, path);
    const [v, asked] = [evaluated(of), evaluated(target)];
    if (v === undefined) return waitsOf(of);
    const html = valueText(row, v);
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

  return {
    valueFor,
    numberFor,
    resultFor,
    foundFor,
    valueIn,
    componentFor,
    headroomFor,
    listOf,
    isLesser,
    marksAll,
  };
}

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** A quantity of a transistor as text names it: "gm of M1". */
const nameHtml = (name: string): string => {
  const at = name.lastIndexOf('.');
  return `${qLabel(name.slice(at + 1))} of ${escapeHtml(name.slice(0, at))}`;
};
