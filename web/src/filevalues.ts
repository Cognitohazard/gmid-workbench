// The numbers of a calculated sheet file at the places where the Design tab shows them: each with its unit
// and its table error, or with what it waits for.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  GROUND,
  PATH_SEP,
  PROVIDE_SEP,
  REGION_CHECK_ID,
  checkMarginText,
  coveredBy,
  createEngine,
  formatDisplay,
  headroomOfRuns,
  leastHeadroomsOf,
  millivoltText,
  nodeVoltageName,
  noValueText,
  sameCondition,
  scalarScope,
  sheetFile,
  treeCheckResults,
  worstPointByCheck,
  type Blocker,
  type CheckResult,
  type ConditionKey,
  type ConditionRun,
  type DeviceHeadroom,
  type SheetBlockReport,
  type SheetResult,
} from '@gmid/mostab-core';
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
import type { ValueFor } from './sheetnames';

export interface CalculatedFile {
  readonly counted: CountedFile;
  readonly rows: Pick<FileRows, 'reader' | 'nameOf'>;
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
  readonly resultFor: ResultFor;
  readonly foundFor: (view: FieldView) => FoundValue | undefined;
  /** The number of a field that holds an expression or is left to the tool. */
  readonly numberFor: (view: FieldView) => ShownValue | undefined;
  /** The headroom of a transistor, by its path, such as `bias.M3`. Absent for one that need not be in
   *  saturation. */
  readonly headroomFor: (transistor: string) => TransistorHeadroom | undefined;
  readonly voltages: CircuitVoltages;
  readonly leastHeadroom?: LeastHeadroom;
}

/** What the picture of the branches reads. A part and a node inside a block have its name before their own,
 *  such as `bias.M1`. */
export interface CircuitVoltages {
  /** The voltage of a node [V]. */
  readonly voltageOf: (node: string) => number | undefined;
  /** The size of the current of a current source [A]. */
  readonly currentOf: (source: string) => number | undefined;
  readonly saturationOf: (transistor: string) => Saturation | undefined;
}

/** Where a sized transistor is between triode and saturation, in volts. */
export interface Saturation {
  /** Absent where the table has none. */
  readonly vdsat?: number;
  /** The region that it must be in. */
  readonly region?: {
    readonly is: 'saturation' | 'triode';
    /** What is left to the edge of the region. It is negative outside. */
    readonly margin?: number;
    /** The headroom that the sheet asks for, where it has less. */
    readonly shortOfHtml?: string;
  };
}

/** The transistor that has the least headroom over every calculated point. */
export interface LeastHeadroom {
  readonly transistor: string;
  /** Its headroom in the design on the screen. */
  readonly hereHtml?: string;
  /** The point with the least headroom, where it is another one. */
  readonly worst?: { readonly valueHtml: string; readonly whereHtml: string };
  /** The points that have no answer. */
  readonly withoutHtml: readonly string[];
}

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
  resultFor: () => undefined,
  foundFor: () => undefined,
  numberFor: () => undefined,
  headroomFor: () => ({}),
  voltages: {
    voltageOf: () => undefined,
    currentOf: () => undefined,
    saturationOf: () => undefined,
  },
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

  /** The number of an expression of the file, or of a block, which has values of its own. */
  function evaluated(expr: unknown, of = values): number | undefined {
    if (typeof expr === 'number') return expr;
    try {
      const v = engine.evaluate(sheetFile.withJoinedNames(String(expr)), scalarScope(of));
      return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    } catch {
      return undefined;
    }
  }

  function valueFor(name: string): ShownValue | undefined {
    const v = numberOf(name);
    if (v === undefined) return waitsOf(name);
    const { unit, displayUnit: display } = unitsOf(name);
    // A quantity of a transistor is a plain number where its unit goes without saying, such as gm/ID.
    const isOfTransistor = name.includes('.');
    const what = isOfTransistor ? nameHtml(name) : qLabel(name);
    return {
      html: escapeHtml(formatDisplay(v, unit, display, isOfTransistor, true)),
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

  function numberFor({ found, text, units }: FieldView): ShownValue | undefined {
    if (found !== undefined) return valueFor(found);
    const v = evaluated(text);
    if (v === undefined) return undefined;
    return { html: escapeHtml(formatDisplay(v, units.unit, units.displayUnit, false, true)) };
  }

  const leastFirst = headroomOfRuns(runs, key);
  const leastHeadroom = leastOf(leastFirst.find((h) => h.worst));
  const headrooms = new Map(leastFirst.map((h) => [h.device, h.here?.headroom]));
  const checks = treeCheckResults(result);
  const least = leastByTransistor(counted.lines, checks);

  function headroomFor(transistor: string): TransistorHeadroom | undefined {
    if (!headrooms.has(transistor)) return undefined;
    const headroom = headrooms.get(transistor);
    if (headroom === undefined) {
      const [vds, vdsat] = ['vds', 'vdsat'].map((q) => valueFor(`${transistor}.${q}`));
      return {
        value: vds && 'html' in vds ? (vdsat && !('html' in vdsat) ? vdsat : undefined) : vds,
      };
    }
    const asked = least.get(transistor) ?? 0;
    return {
      value: { html: escapeHtml(millivoltText(headroom)) },
      ...(headroom < asked ? { shortOfHtml: escapeHtml(millivoltText(asked)) } : {}),
    };
  }

  function leastOf(found: DeviceHeadroom<ErrorPoint> | undefined): LeastHeadroom | undefined {
    if (!found?.worst) return undefined;
    const { id, device, here, worst } = found;
    const isHere = (at: ErrorPoint): boolean =>
      at.rangeEnd === undefined && sameCondition(at.key, key);
    const points = runs.flatMap(({ key, result }): ErrorPoint[] => [
      { key },
      ...(result?.rangeEnds ?? []).map(({ name }) => ({ key, rangeEnd: name })),
    ]);
    const isUnknown = (at: ErrorPoint): boolean =>
      !isHere(at) && !Number.isFinite(checkAt(runs, at, id)?.margin);
    const at = (point: ErrorPoint): string => escapeHtml(pointName(point));
    return {
      transistor: device,
      ...(here ? { hereHtml: escapeHtml(millivoltText(here.headroom)) } : {}),
      ...(isHere(worst.at)
        ? {}
        : {
            worst: {
              valueHtml: escapeHtml(millivoltText(worst.headroom)),
              whereHtml: at(worst.at),
            },
          }),
      withoutHtml: points.filter(isUnknown).map(at),
    };
  }

  /** The report of a block or a transistor by its path. */
  const reportOf = (
    path: string,
  ): Pick<SheetBlockReport, 'blocks' | 'point' | 'values'> | undefined =>
    path
      .split(PATH_SEP)
      .reduce<Pick<SheetBlockReport, 'blocks' | 'point' | 'values'> | undefined>(
        (at, name) => at?.blocks?.find((b) => b.name === name),
        result,
      );

  function voltageOf(node: string): number | undefined {
    if (node === GROUND) return 0;
    const cut = node.lastIndexOf(PATH_SEP);
    const name = nodeVoltageName(node.slice(cut + 1));
    const v = (cut < 0 ? result : reportOf(node.slice(0, cut)))?.values?.[name];
    if (Number.isFinite(v)) return v;
    if (cut < 0 && result.withheld?.[name] !== undefined) return undefined;
    // A supply that no value of the sheet reads has its voltage only in the check of the wiring.
    return result.nodes?.levels[node.replaceAll(PATH_SEP, PROVIDE_SEP)]?.level;
  }

  function currentOf(source: string): number | undefined {
    const names = source.split(PATH_SEP);
    const own = names.pop();
    let sheet: CountedFile['lines'] | undefined = counted.lines;
    for (const name of names) sheet = sheet?.blocks.find((b) => b.name === name)?.doc;
    const expr = sheet?.elements?.find(({ name }) => name === own)?.value;
    const at = names.length ? reportOf(names.join(PATH_SEP))?.values : values;
    const v = at && evaluated(expr, at);
    return v === undefined ? undefined : Math.abs(v);
  }

  function saturationOf(name: string): Saturation | undefined {
    // The second placement of a transistor has the sizes and the voltages of the first one.
    const transistor = name.replace(/\[\d+\]$/, '');
    const check = checks.get(`${transistor}${PATH_SEP}${REGION_CHECK_ID}`);
    const is = check?.region;
    const margin = is === 'saturation' ? headrooms.get(transistor) : check?.margin;
    const shortOfHtml = headroomFor(transistor)?.shortOfHtml;
    // The design at another condition has the numbers of the check only.
    const point = reportOf(transistor)?.point;
    const vdsat = point ? point.vdsat : is && check.rhsValue;
    if (!point && !Number.isFinite(vdsat)) return undefined;
    return {
      ...(Number.isFinite(vdsat) ? { vdsat } : {}),
      ...(is && {
        region: {
          is,
          ...(Number.isFinite(margin) ? { margin } : {}),
          ...(shortOfHtml === undefined ? {} : { shortOfHtml }),
        },
      }),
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
    return missing(on, noValueText(items, joined));
  }

  /** What stands in place of a number: the fields that are left to set, by the names that the line under
   *  the title has for them, else the sentence `why`. */
  function missing(on: readonly Blocker[], why: string | undefined): ShownValue | undefined {
    if (on.length && on.every((b) => b.why !== 'many'))
      return { waitsFor: [...new Set(on.map(({ at }) => rows.nameOf(at)))] };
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
      return missing(on, check.detail);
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
    resultFor,
    foundFor,
    numberFor,
    headroomFor,
    voltages: {
      voltageOf,
      currentOf,
      saturationOf,
    },
    leastHeadroom,
  };
}

/** The least headroom that a sheet and its blocks ask of each transistor, by its path [V]. */
function leastByTransistor(
  sheet: CountedFile['lines'],
  checks: ReadonlyMap<string, CheckResult>,
  path = '',
): Map<string, number> {
  const least = new Map<string, number>();
  const ask = (transistor: string, v: number): void =>
    void least.set(transistor, Math.max(v, least.get(transistor) ?? v));
  for (const h of leastHeadroomsOf(sheet)) {
    const limit = checks.get(path + h.id)?.rhsValue;
    if (Number.isFinite(limit))
      for (const { device } of coveredBy(sheet, h, path)) ask(device, limit!);
  }
  for (const { name, doc } of sheet.blocks)
    if (doc)
      for (const [transistor, v] of leastByTransistor(doc, checks, path + name + PATH_SEP))
        ask(transistor, v);
  return least;
}

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** A quantity of a transistor as text names it: "gm of M1". */
const nameHtml = (name: string): string => {
  const at = name.lastIndexOf('.');
  return `${qLabel(name.slice(at + 1))} of ${escapeHtml(name.slice(0, at))}`;
};
