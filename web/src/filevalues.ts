// The numbers of a calculated sheet file at the places where the Design tab shows them: each with its unit
// and its table error, or with what it waits for.
//
// It is data, as the rows are (`filerows.ts`), so a test reads it without a browser.

import {
  ELEMENT_UNITS,
  GROUND,
  PATH_SEP,
  PROVIDE_SEP,
  REGION_CHECK_ID,
  VERDICT_WORDS,
  addressOf,
  askedHeadrooms,
  checkMarginText,
  devicesIn,
  fingerText,
  formatDisplay,
  headroomOfRuns,
  besideText,
  heldIn,
  isWithinTableError,
  lineText,
  nearestLines,
  isProof,
  leastHeadroomsOf,
  millivoltText,
  namespaceUnit,
  nodeOfName,
  nodeVoltageName,
  noValueText,
  partFingerText,
  pointsWithout,
  sameCondition,
  sheetFile,
  textOf,
  RANGE_END_SEP,
  treeCheckResults,
  waitsText,
  worstPointByCheck,
  type Blocker,
  type CalculatedValue,
  type CheckResult,
  type ConditionKey,
  type ConditionRun,
  type DeviceHeadroom,
  type FailsData,
  type Headroom,
  type QAWarning,
  type Item,
  type ItemRef,
  type SheetBlockReport,
  type SheetElement,
  type SheetResult,
  type TableError,
  type TransistorReport,
  type TreeReports,
  UNIT_SPACE,
} from '@gmid/mostab-core';
import { APPROX } from './approx';
import { fieldText } from './eng';
import type { ErrorHost, ErrorMark, ErrorPoint } from './errorHost.svelte';
import { errorText } from './errortext';
import { idOf, numberText, type FieldView } from './filefields';
import {
  SIGNS,
  markOf,
  noValueWords,
  type CountedFile,
  type FileRows,
  type MissedValue,
  type RequirementPoint,
  type RequirementResult,
  type RequirementRow,
  type ShownValue,
  type TransistorGroup,
} from './filerows';
import { asTool, escapeHtml, nameHtml, nameParts, qLabel } from './labels';
import { otherFits, type OtherFits } from './otherfits';
import {
  giverIn,
  isFoundVoltage,
  pastTyped,
  rangeMisses,
  voltagesAt,
  type Giver,
  type PointVoltages,
  type RangeMiss,
} from './outsidevoltages';
import type { NumberFor, ValueFor } from './sheetnames';
import {
  calculatedList,
  hasLesserForm,
  numberText as partText,
  type ComparedText,
  type ListHead,
  type ListWords,
  type SumList,
} from './sumlist';
import { checkMark, type CheckMark } from './verdict';

export interface CalculatedFile {
  readonly counted: CountedFile;
  readonly rows: Pick<FileRows, 'reader' | 'nameOf' | 'groups' | 'equations' | 'requirements'>;
  /** The numbers on the screen, which are those of the design at one condition. */
  readonly result: SheetResult;
  readonly key: ConditionKey;
  /** Every condition that is calculated. */
  readonly runs: readonly ConditionRun[];
  readonly errors: Pick<ErrorHost, 'value' | 'check'>;
  /** A point of a run as text, such as "VDD = 1.62 V". */
  readonly pointName: (at: ErrorPoint) => string;
  /** How far a small error in a current moves a node, as a sentence of safe HTML. Absent where that is not known. */
  readonly movesOf?: (node: string) => string | undefined;
}

/** What the Design tab takes from a calculation. */
export interface FileValues {
  readonly valueFor: ValueFor;
  /** The number itself, in SI units. */
  readonly numberOf: (name: string) => number | undefined;
  /** The value as text. For a list of many names, because it leaves out what a value waits for. */
  readonly numberFor: NumberFor;
  readonly resultFor: ResultFor;
  readonly foundFor: (view: FieldView) => FoundValue | undefined;
  /** What gives the voltage of a field that the tool finds. Undefined for each other field, and for a voltage that a
   *  requirement sets. */
  readonly giverOf: (view: FieldView) => Giver | undefined;
  /** That the value of a field is found outside its range. */
  readonly missOf: (view: Pick<FieldView, 'param' | 'found'>) => RangeMiss | undefined;
  /** The voltages at each calculated point, with those of the design on the screen first. */
  readonly points: readonly PointVoltages[];
  /** The voltages that lie past every typed one, in a sheet that says nothing about its supplies. */
  readonly pastTyped: ReturnType<typeof pastTyped>;
  /** The id of the row of a check: its requirement, or else the part that it is about. */
  readonly rowOf: (check: string) => string | undefined;
  /** The number of a field that holds an expression or is left to the tool. */
  readonly valueIn: (view: FieldView) => ShownValue | undefined;
  /** The value of a component inside a block, by its path, such as `bias.R1`. */
  readonly componentFor: (component: string, kind: SheetElement['kind']) => ShownValue | undefined;
  /** The headroom of a transistor, by its path, such as `bias.M3`. Absent for one that need not be in
   *  saturation. */
  readonly headroomFor: (transistor: string) => TransistorHeadroom | undefined;
  /** What a transistor misses, by its name, or what the transistors inside a block miss, by that of the
   *  block. */
  readonly missesOf: (part: string) => readonly TransistorMiss[];
  /** The region that each transistor must be in and its smallest width, by the ids of the checks. */
  readonly limits: () => ReadonlyMap<string, TransistorLimit>;
  /** What the row of a transistor says where it is a switch that is off, "off", and the row of a block, "M1 is off". */
  readonly offIn: (part: string) => readonly string[];
  /** The fingers that make the width of a transistor. Absent where its table states no finger width. */
  readonly fingersFor: (transistor: string) => FingerCount | undefined;
  /** The other transistors that would do in the place of one, by its name. */
  readonly fits: ReadonlyMap<string, OtherFits>;
  /** What is wrong with the finger widths of a group whose transistors are drawn to match. */
  readonly fingersApart: (group: TransistorGroup) => readonly string[];
  /** Whether a warning about finger widths stands in the rows in full. */
  readonly tellsFingers: (warning: QAWarning) => boolean;
  readonly voltages: CircuitVoltages;
  /** The node that has the same voltage as this one, because no current flows between the two and a part that
   *  conducts, or a voltage of the design, holds it. */
  readonly restsOn: (node: string) => string | undefined;
  readonly leastHeadroom?: LeastHeadroom;
  /** What adds up to the capacitance of a node that an expression reads. Absent for each other name. */
  readonly listOf: ListOf;
  /** How the calculation got the number under a name. Absent for a number that the designer typed. */
  readonly howOf: ListWords['howOf'];
  /** The list of the number under a name, for a place that shows it as `html`. */
  readonly howFor: (name: string, html: string) => (() => SumList) | undefined;
  /** The two numbers that a check compares, in the unit of its limit: "9.211 mV ≤ 10 mV". */
  readonly comparedText: (check: string, read: Compares, error?: TableError) => ComparedText;
  /** Whether the number of an expression rests on a lesser form: the expression reads a capacitance of a
   *  node that does, or it is the name of an equation that reads one. What follows from that equation has
   *  no mark of its own. Without a condition, the number is the one on the screen. */
  readonly isLesser: (expr: string, at?: ConditionKey) => boolean;
  /** Whether each capacitance of a node that rests on a lesser form of this table has the mark ≈ at an
   *  equation or a requirement of the sheet. */
  readonly marksAll: (table: string) => boolean;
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
  /** Whether it is a switch that is off. It has no region then. */
  readonly isOff?: true;
  /** Whether its current flows against the drawing. The end that is drawn as its drain acts as the source then. */
  readonly isAgainst?: true;
  /** Absent where the table has none. */
  readonly vdsat?: number;
  /** The region that it must be in. */
  readonly region?: {
    readonly is: 'saturation' | 'triode';
    /** What is left to the edge of the region. It is negative outside. */
    readonly margin?: number;
    /** Whether its check fails. */
    readonly isOutside: boolean;
    /** The headroom that the sheet asks for, where it has less. */
    readonly shortOfHtml?: string;
  };
}

/** The transistor that has the least headroom over every calculated point. */
export interface LeastHeadroom {
  readonly transistor: string;
  /** Its headroom in the design on the screen. */
  readonly here?: HeadroomNumber;
  /** Its least headroom, where that is at another point and reads differently. */
  readonly worst?: HeadroomNumber & { readonly whereHtml: string };
  /** The other points where a transistor that needs a headroom has none. */
  readonly withoutHtml: readonly string[];
}

export interface HeadroomNumber {
  readonly html: string;
  /** Whether the transistor has less there than it needs. */
  readonly isShort: boolean;
}

type Compares = Pick<CheckResult, 'op' | 'lhsValue' | 'rhsValue'>;

/** The list that a name or a number opens. Absent where it has none. */
export type ListOf = (name: string) => SumList | undefined;

export interface TransistorHeadroom {
  readonly value?: ShownValue;
  /** The least headroom that it must have, where it has less. It is 0 V where the sheet asks for none. */
  readonly shortOfHtml?: string;
}

/** A transistor that leaves its region, is narrower than its table allows or lacks a load, at its worst point. */
export interface TransistorMiss {
  /** What it misses: "saturation", or "saturation of ref" for a transistor inside a block. */
  readonly what: string;
  readonly status: 'fail' | 'borderline';
  /** What to do about it, where no margin tells that: the transistor lacks a load. */
  readonly says?: string;
  /** The width and the smallest one of the table. A headroom is its own margin. */
  readonly valueHtml?: string;
  readonly marginHtml: string;
  /** The error of the table, where the margin is smaller. */
  readonly error?: string;
  /** The point, where it is another one than the design on the screen. */
  readonly whereHtml?: string;
}

/** What a transistor must keep, with its margin at the worst point. */
export interface TransistorLimit {
  /** The region, such as "saturation", or "smallest width". */
  readonly name: string;
  /** The transistor, with the blocks down to it, such as `bias.ref`. */
  readonly transistor: string;
  readonly status: CheckMark;
  /** Empty where no margin tells the miss, because the transistor lacks a load. */
  readonly marginHtml: string;
  /** The margin to the edge of a region [V]. */
  readonly volts?: number;
  /** The point, where it is another one than the design on the screen. */
  readonly whereHtml?: string;
}

export interface FingerCount {
  /** The number of fingers and the width of one, such as "9.6 × 1 µm". */
  readonly text: string;
  /** Why the table does not describe the transistor, where it is narrower than one finger. */
  readonly warning?: string;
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
  numberOf: () => undefined,
  numberFor: () => undefined,
  resultFor: () => undefined,
  foundFor: () => undefined,
  giverOf: (view) => (isFoundVoltage(view) ? {} : undefined),
  missOf: () => undefined,
  points: [],
  pastTyped: [],
  valueIn: () => undefined,
  componentFor: () => undefined,
  headroomFor: () => ({}),
  missesOf: () => [],
  limits: () => new Map(),
  offIn: () => [],
  fingersFor: () => undefined,
  fits: new Map(),
  fingersApart: () => [],
  tellsFingers: () => false,
  voltages: {
    voltageOf: () => undefined,
    currentOf: () => undefined,
    saturationOf: () => undefined,
  },
  restsOn: () => undefined,
  rowOf: () => undefined,
  listOf: () => undefined,
  howOf: () => undefined,
  howFor: () => undefined,
  comparedText: () => ({ value: '', limit: '' }),
  isLesser: () => false,
  marksAll: () => false,
};

/** What the calculation gives for a requirement. Without a limit it is only the value, and without a
 *  value it is what the value waits for. */
export type ResultFor = (row: RequirementRow) => RequirementResult | ShownValue | undefined;

const SMALLEST_WIDTH = 'smallest width';

/** The rule of the warnings about finger widths. One about two transistors names them both, and one about
 *  transistors that are narrower than a finger names a table. */
const FINGER_RULE = 'sheet-finger-width';

/** A number of fingers with three digits, or as a whole number. */
const countText = (fingers: number): string =>
  String(fingers < 100 ? Number(fingers.toPrecision(3)) : Math.round(fingers));

const resultOf = (runs: readonly ConditionRun[], key: ConditionKey): SheetResult | undefined =>
  runs.find((r) => sameCondition(r.key, key))?.result;

/** What the calculation gives at a point of some runs. */
function resultAt(runs: readonly ConditionRun[], { key, rangeEnd }: ErrorPoint) {
  const res = resultOf(runs, key);
  return rangeEnd === undefined ? res : res?.rangeEnds?.find((e) => e.name === rangeEnd);
}

/** The check with this id at a point of some runs. */
export function checkAt(
  runs: readonly ConditionRun[],
  point: ErrorPoint,
  id: string,
): CheckResult | undefined {
  const at = resultAt(runs, point);
  return at && treeCheckResults(at).get(id);
}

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
export function checkOf({ lines }: CountedFile, [list, index]: RequirementRow['path'], of: string) {
  if (list === 'checks') return lines.checks[Number(index)]?.id;
  if (list === 'required') return undefined;
  const name = list === 'transistors' ? of.split('.')[0] : undefined;
  return leastHeadroomsOf(lines).find((h) => h.of?.name === name)?.id;
}

export function fileValues(calculated: CalculatedFile): FileValues {
  const { counted, rows, result, key, runs, errors, pointName, movesOf } = calculated;
  const { values } = result;
  const items = result.items ?? [];
  const worst = worstPointByCheck(runs);
  /** Whether a point is the design on the screen. */
  const isHere = (at: ErrorPoint): boolean =>
    at.rangeEnd === undefined && sameCondition(at.key, key);
  const whereOf = (at: ErrorPoint): string => escapeHtml(pointName(at));

  /** The report of a block by its path, and that of the sheet itself without one. */
  const blockAt = (path: readonly string[]) =>
    path.reduce<
      Pick<SheetBlockReport, 'transistors' | 'blocks' | 'values' | 'wiringValues'> | undefined
    >((at, name) => at?.blocks?.find((b) => b.name === name), result);
  const transistorAt = (path: readonly string[]): TransistorReport | undefined =>
    blockAt(path.slice(0, -1))?.transistors?.find((t) => t.name === path[path.length - 1]);

  /** What the design must reach exactly, by its joined name. */
  const mustReach = new Set(
    rows.requirements.flatMap(({ path, of }) =>
      path[0] === 'required' ? [sheetFile.withJoinedNames(of)] : [],
    ),
  );
  /** The report of a transistor can hold a required current that the circuit does not reach. */
  const numberOf = (name: string): number | undefined =>
    mustReach.has(sheetFile.withJoinedNames(name)) && evaluated(name) === undefined
      ? undefined
      : sheetFile.numberAt(result, name);

  /** The units that the value of a name is written in. */
  function unitsOf(name: string): ReturnType<typeof sheetFile.unitsIn> {
    const { file } = counted;
    const { unit, displayUnit } = sheetFile.unitsIn(
      sheetFile.at(file, sheetFile.entryOf(file, 'value', name) ?? []),
    );
    // No expression of this sheet can read each quantity inside a block: that of a transistor, or a node. The
    // same holds for a transistor of this sheet that has a mistake.
    const path = name.split('.');
    const quantity = path.pop()!;
    const isOfTransistor = path.length > 1 || file.transistors?.some((t) => t.name === path[0]);
    const unread =
      nodeOfName(quantity) !== undefined
        ? 'V'
        : isOfTransistor
          ? namespaceUnit(quantity)
          : undefined;
    return { unit: unit ?? rows.reader.unitOf(name) ?? unread, displayUnit };
  }

  const evaluated = (expr: unknown): number | undefined => sheetFile.numberIn(expr, values);

  const lesser = lesserNames(result);
  function isLesser(expr: string, at?: ConditionKey): boolean {
    const names = at ? lesserNames(resultOf(runs, at)) : lesser;
    if (!names.size) return false;
    return names.has(expr) || rows.reader.capacitancesIn(expr).some((name) => names.has(name));
  }
  /** The number of an expression, with the mark ≈ where it has one. */
  const marked = (text: string, expr: string, at?: ConditionKey): string =>
    (isLesser(expr, at) ? APPROX : '') + text;

  function marksAll(table: string): boolean {
    const isOf = (c: CalculatedValue): boolean => hasLesserForm(c, table);
    const inParts = ({ transistors = [], blocks = [] }: TreeReports): boolean =>
      [...transistors, ...blocks].some((r) => r.calculated?.some(isOf)) || blocks.some(inParts);
    const read = [
      ...rows.equations.flatMap(({ equation }) => equation?.expr ?? []),
      ...rows.requirements.map(({ of }) => of),
    ].flatMap((expr) => rows.reader.capacitancesIn(expr));
    return !inParts(result) && !result.calculated?.some((c) => isOf(c) && !read.includes(c.name));
  }

  // How a number was calculated
  /** The number of a part of an equation, in the unit that its name has on the sheet. A gain stands as a
   *  ratio, because an equation reads it so. The limit of a requirement has no name, and it stands in the
   *  unit `of` the requirement. */
  const partNumber =
    (of?: FieldView['units']): ListWords['numberOf'] =>
    ({ name, unit, value = NaN }) => {
      const own = of && unit === of.unit ? of : unitsOf(name);
      const display = own.displayUnit === 'dB' ? undefined : own.displayUnit;
      return escapeHtml(partText(value, unit ?? own.unit, display));
    };
  const howOf = (name: string): CalculatedValue | undefined => sheetFile.calculatedAs(result, name);
  const words: ListWords = { numberOf: partNumber(), howOf };
  /** The ratio that an equation gives for a gain that the screen has in dB. */
  const ratioHtml = (
    { unit, value = NaN }: CalculatedValue,
    display: string | undefined,
  ): string =>
    display === 'dB' ? `= ${escapeHtml(formatDisplay(value, unit, undefined, false, true))}` : '';

  function listOf(name: string): SumList | undefined {
    const how = howOf(name);
    if (how?.kind !== 'sum' || how.value === undefined) return undefined;
    return calculatedList(how, { nameHtml: '' }, words);
  }

  function howFor(name: string, html: string): (() => SumList) | undefined {
    const how = howOf(name);
    if (!how || how.value === undefined) return undefined;
    const { quantity, of } = nameParts(name);
    const head: ListHead = {
      nameHtml: qLabel(quantity),
      wordsHtml: of ?? ratioHtml(how, unitsOf(name).displayUnit),
      totalHtml: html,
      of: of && name.slice(0, -quantity.length - 1),
    };
    return () => {
      const list = calculatedList(how, head, words);
      const node = nodeOfName(name);
      const moves = node === undefined ? undefined : movesOf?.(node);
      return moves === undefined ? list : { ...list, notes: [...list.notes, { html: moves }] };
    };
  }

  /** The lists of the two numbers of a requirement at a point. */
  function listsOf(
    { nameHtml: name, field: { units } }: RequirementRow,
    { calculated }: CheckResult,
    at: ErrorPoint,
    { valueHtml, marginHtml }: Pick<RequirementPoint, 'valueHtml' | 'marginHtml'>,
  ): Pick<RequirementPoint, 'valueList' | 'marginList'> {
    const where = isHere(at) ? '' : `at ${whereOf(at)}`;
    // The parts were calculated at this point, and only the point on the screen says how.
    const here = { numberOf: partNumber(units), howOf: isHere(at) ? howOf : () => undefined };
    const { value, margin } = calculated ?? {};
    const listOf = (how: CalculatedValue | undefined, head: () => ListHead) =>
      how && (() => calculatedList(how, head(), here));
    const inWords = (...parts: string[]): string => parts.filter(Boolean).join(' ');
    return {
      valueList: listOf(value, () => ({
        nameHtml: name,
        wordsHtml: inWords(ratioHtml(value!, units.displayUnit), where),
        totalHtml: valueHtml,
      })),
      marginList: listOf(margin, () => ({
        nameHtml: 'margin',
        wordsHtml: inWords(`of ${name}`, where),
        totalHtml: marginHtml,
      })),
    };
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
    if (v === undefined) return missedAt(items, name) ?? waitsOf(name);
    const { unit, displayUnit: display } = unitsOf(name);
    const html = escapeHtml(numberFor(name)!);
    return {
      html,
      list: howFor(name, html),
      mark: errors.value(`file:${name}`, { key }, name, v, { what: nameHtml(name), unit, display }),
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

  function giverOf(view: FieldView): Giver | undefined {
    if (!isFoundVoltage(view)) return undefined;
    const html = numberFor(view.found!);
    if (html === undefined) return {};
    return giverIn(howOf(view.found!), howFor(view.found!, escapeHtml(html)));
  }

  const misses = rangeMisses(runs, isHere, whereOf);
  const missOf = ({ param, found }: Pick<FieldView, 'param' | 'found'>): RangeMiss | undefined =>
    [param && addressOf(param), found].flatMap((name) => (name && misses.get(name)) || [])[0];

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
    const v = blockAt(path)?.wiringValues?.elements[name];
    return v === undefined
      ? undefined
      : { html: escapeHtml(formatDisplay(v, ELEMENT_UNITS[kind], undefined, false, true)) };
  }

  const headrooms = new Map(askedHeadrooms(counted.lines, result).map((h) => [h.device, h]));
  const leastHeadroom = leastOf(headroomOfRuns(runs, key));
  const checks = treeCheckResults(result);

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

  /** The point where a check has its smallest margin, where that is another one than the design on the
   *  screen. */
  function worstElsewhere(id: string): ErrorPoint | undefined {
    const at = worst.get(id);
    return at && !isHere(at) ? at : undefined;
  }

  /** The other points where a check has no number, or their condition alone where that holds for all of its points. */
  function withoutNumber(id: string): ErrorPoint[] {
    const without = pointsWithout(runs, id).filter((at) => !isHere(at));
    return runs.flatMap(({ key: of, points }) => {
      const at = without.filter((p) => sameCondition(p.key, of));
      return at.length === points.length ? [{ key: of }] : at;
    });
  }

  /** What a check that fails says at a point, with its fix. */
  function saidOf(id: string, at: ErrorPoint): string {
    const item = resultAt(runs, at)?.items?.find((i) => [...i.path, i.name].join(PATH_SEP) === id);
    if (item?.status !== 'failed') return '';
    const { lines, fixText = '' } = textOf(item.cause, item);
    return [...lines, fixText].join(' ');
  }

  /** What a transistor must keep by the check `id`, with the check at its worst point. */
  function limitOf(id: string, { region, minWidth }: CheckResult) {
    const path = id.split(PATH_SEP).slice(0, -1);
    const name = region ?? (minWidth ? SMALLEST_WIDTH : undefined);
    const elsewhere = worstElsewhere(id);
    const at = elsewhere ?? { key };
    const check = name === undefined ? undefined : checkAt(runs, at, id);
    if (name === undefined || !check) return undefined;
    const [part, ...inside] = path;
    const what = inside.length ? `${name} of ${inside.join(PATH_SEP)}` : name;
    const needsLoad = check.needsLoadAt !== undefined;
    const { within } =
      check.status === 'fail' && !needsLoad
        ? errors.check(`file:${id}`, at, check, { what, unit: minWidth ? 'm' : 'V' })
        : {};
    const limit: TransistorLimit = {
      name,
      transistor: path.join(PATH_SEP),
      status: checkMark(check.status, within !== undefined),
      marginHtml: needsLoad ? '' : escapeHtml(within?.margin ?? checkMarginText(check)),
      ...(needsLoad || !check.region ? {} : { volts: check.margin }),
      // A width is the same at every point.
      ...(elsewhere && !minWidth ? { whereHtml: whereOf(elsewhere) } : {}),
    };
    return { part, what, limit, at, check, within };
  }

  function missesOf(part: string): readonly TransistorMiss[] {
    return [...checks].flatMap(([id, of]): TransistorMiss[] => {
      const found = id.startsWith(`${part}${PATH_SEP}`) ? limitOf(id, of) : undefined;
      if (found?.check.status !== 'fail') return [];
      const { what, limit, at, check, within } = found;
      const { marginHtml, whereHtml } = limit;
      const width = (v: number): string => formatDisplay(v, 'm', undefined, false, true);
      return [
        {
          what,
          status: within ? 'borderline' : 'fail',
          ...(check.needsLoadAt === undefined ? {} : { says: saidOf(id, at) }),
          ...(check.minWidth
            ? { valueHtml: escapeHtml(`${width(check.lhsValue)} / ${width(check.rhsValue)}`) }
            : {}),
          marginHtml,
          ...(within ? { error: within.error } : {}),
          ...(whereHtml === undefined ? {} : { whereHtml }),
        },
      ];
    });
  }

  const limits = (): ReadonlyMap<string, TransistorLimit> =>
    new Map(
      [...checks].flatMap(([id, check]) => {
        // The checks of a range end have the id of the end before their own. The worst point covers them.
        const limit = id.includes(RANGE_END_SEP) ? undefined : limitOf(id, check)?.limit;
        return limit ? [[id, limit] as const] : [];
      }),
    );

  const off = switchesOff(result);
  function fingersFor(transistor: string): FingerCount | undefined {
    const [count, width] = ['nf', 'Wf'].map((q) => numberOf(`${transistor}.${q}`));
    if (count === undefined || width === undefined) return undefined;
    const table = transistorAt(transistor.split(PATH_SEP))?.sizing?.partFinger;
    return {
      text: `${countText(count)} × ${fingerText(width)}`,
      ...(table === undefined ? {} : { warning: partFingerText([transistor], table, width) }),
    };
  }

  /** Whether a warning is about two transistors of a group that has a name. */
  const isAbout =
    ({ rule, location, symbol }: QAWarning) =>
    ({ kind, rows }: TransistorGroup): boolean =>
      rule === FINGER_RULE &&
      kind !== undefined &&
      [location, symbol].every((name) => rows.some((row) => row.name === name));

  const fingersApart = (group: TransistorGroup): readonly string[] =>
    result.warnings.filter((w) => isAbout(w)(group)).map(({ message }) => message);

  function tellsFingers(warning: QAWarning): boolean {
    if (warning.rule !== FINGER_RULE) return false;
    if (warning.symbol !== undefined) return rows.groups.some(isAbout(warning));
    // The transistors inside a block have no row.
    const narrow = devicesIn(result, ({ sizing }, name) => (sizing?.partFinger ? [name] : []));
    return narrow.every((name) => !name.includes(PATH_SEP));
  }

  function leastOf(all: readonly DeviceHeadroom<ErrorPoint>[]): LeastHeadroom | undefined {
    const found = all.find((h) => h.worst);
    if (!found?.worst) return undefined;
    const { device, here, worst } = found;
    const numberAt = ({ headroom }: Headroom, at: ErrorPoint): HeadroomNumber => {
      const report = resultAt(runs, at);
      const asked =
        report && askedHeadrooms(counted.lines, report).find((h) => h.device === device);
      return { html: escapeHtml(millivoltText(headroom)), isShort: !!asked?.isShort };
    };
    const [own, least] = [here && numberAt(here, { key }), numberAt(worst, worst.at)];
    const without = all.flatMap((h) => h.without).filter((at) => !isHere(at));
    return {
      transistor: device,
      ...(own ? { here: own } : {}),
      ...(own?.html === least.html && own.isShort === least.isShort
        ? {}
        : { worst: { ...least, whereHtml: whereOf(worst.at) } }),
      withoutHtml: [...new Set(without.map(whereOf))],
    };
  }

  function voltageOf(node: string): number | undefined {
    if (node === GROUND) return 0;
    const path = node.split(PATH_SEP);
    const name = nodeVoltageName(path.pop()!);
    const v = blockAt(path)?.values?.[name];
    if (Number.isFinite(v)) return v;
    if (!path.length && result.withheld?.[name] !== undefined) return undefined;
    // A supply that no value of the sheet reads has its voltage only in the check of the wiring.
    return result.nodes?.levels[node.replaceAll(PATH_SEP, PROVIDE_SEP)]?.level;
  }

  const restsOn = (node: string): string | undefined =>
    result.nodes?.levels[node.replaceAll(PATH_SEP, PROVIDE_SEP)]?.from?.replaceAll(
      PROVIDE_SEP,
      PATH_SEP,
    );

  function currentOf(source: string): number | undefined {
    const path = source.split(PATH_SEP);
    const name = path.pop()!;
    const v = path.length
      ? blockAt(path)?.wiringValues?.elements[name]
      : evaluated(counted.lines.elements?.find((e) => e.name === name)?.value);
    return v === undefined ? undefined : Math.abs(v);
  }

  function saturationOf(transistor: string): Saturation | undefined {
    const { sizing, values = {} } = transistorAt(transistor.split(PATH_SEP)) ?? {};
    if (sizing?.off) return { isOff: true };
    const check = checks.get(`${transistor}${PATH_SEP}${REGION_CHECK_ID}`);
    const is = check?.region;
    const margin = is === 'saturation' ? headrooms.get(transistor)?.here?.headroom : check?.margin;
    const shortOfHtml = headroomFor(transistor)?.shortOfHtml;
    const { vdsat = is && check.rhsValue } = values;
    if (!sizing?.ok && !Number.isFinite(vdsat)) return undefined;
    return {
      ...(sizing?.channel ? { isAgainst: true } : {}),
      ...(Number.isFinite(vdsat) ? { vdsat } : {}),
      ...(is && {
        region: {
          is,
          ...(Number.isFinite(margin) ? { margin } : {}),
          isOutside: check.status === 'fail',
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
    const part = name.split(PATH_SEP).slice(0, -1);
    if (transistorAt(part)?.sizing?.off?.isOpen)
      return {
        why: `${VERDICT_WORDS['not-calculated']}, because ${part.join(PATH_SEP)} is off and this point is outside its table`,
      };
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
      why: asTool(why.replace(/^Not/, 'not').replace(/\.$/, '')),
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
    const numbers = {
      valueHtml:
        check.transistor !== undefined
          ? escapeHtml(millivoltText(check.lhsValue))
          : valueText(row, check.lhsValue, at.key),
      // The voltage across a current source is its own margin.
      marginHtml:
        check.currentSource && !marks.within
          ? ''
          : escapeHtml(marks.within?.margin ?? checkMarginText(check)),
    };
    return {
      value: check.lhsValue,
      ...numbers,
      ...listsOf(row, check, at, numbers),
      status: checkMark(check.status, marks.within !== undefined) as 'pass',
      mark: marks.lhs,
      within: marks.within,
      // The row of one transistor names it already.
      ...(check.transistor !== undefined && row.path[0] === 'headroom'
        ? { partHtml: escapeHtml(check.transistor) }
        : {}),
    };
  }

  /** A requirement that fails at a point without a design, as it was calculated beside a value that the design just
   *  misses. */
  function failsBeside(id: string, at: ErrorPoint): FailsData | undefined {
    const items = resultAt(runs, at)?.items ?? [];
    const item = items.find((i) => i.kind === 'requirement' && !i.path.length && i.name === id);
    const data = item?.status === 'failed' && item.cause.kind === 'fails' && item.cause.data;
    return data && data.at ? data : undefined;
  }
  const besidePoint = (row: RequirementRow, data: FailsData, at: ErrorPoint): RequirementPoint => ({
    value: data.lhs,
    valueHtml:
      data.transistor === undefined
        ? valueText(row, data.lhs, at.key)
        : escapeHtml(millivoltText(data.lhs)),
    marginHtml: escapeHtml(checkMarginText(data)),
    status: 'fail',
    besideHtml: escapeHtml(lineText(besideText(data.at!))),
  });

  /** The other point where it fails most in that way. */
  function besideElsewhere(row: RequirementRow, id: string): RequirementResult['worst'] {
    const all = runs.flatMap(({ key: at, points }) =>
      points.flatMap(({ rangeEnd }) => {
        const point = { key: at, ...(rangeEnd === undefined ? {} : { rangeEnd }) };
        const data = isHere(point) ? undefined : failsBeside(id, point);
        return data ? [{ point, data }] : [];
      }),
    );
    if (!all.length) return undefined;
    const { point, data } = all.reduce((x, y) => (y.data.margin < x.data.margin ? y : x));
    const own = besidePoint(row, data, point);
    return { ...own, whereHtml: `${whereOf(point)}, ${own.besideHtml}` };
  }

  /** What stands for a value that the file requires, where the items of a point prove that the circuit can't give
   *  it there, or where it misses it by less than the error of the tables. */
  function missedAt(items: readonly Item[] = [], of: string): MissedValue | undefined {
    const isOf = ({ path, name }: Pick<ItemRef, 'path' | 'name'>): boolean =>
      !path.length && sheetFile.withJoinedNames(name) === sheetFile.withJoinedNames(of);
    const causes = items.flatMap((i) =>
      i.status === 'failed' && heldIn(i.cause).some(isOf) ? [i.cause] : [],
    );
    if (causes.some(isProof)) return { why: 'the circuit cannot give it', isMissed: true };
    const near = causes.find(isWithinTableError);
    if (!near) return undefined;
    const lines = nearestLines(heldIn(near).find(isOf)!).map(lineText);
    const why = lines.join(' ').replace(/\.$/, '');
    return {
      why: why || 'KCL has no solution with it, but the table error allows one',
      ...{ isMissed: true, isNear: true },
    };
  }

  /** The same for the first point that misses a value which the design has at its own point. One that misses it
   *  clearly comes first. */
  function missedElsewhere(of: string, own: ShownValue): MissedValue | undefined {
    const all = runs.flatMap(({ key: at, result: run }) =>
      [undefined, ...(run?.rangeEnds ?? [])].flatMap((end): MissedValue[] => {
        const missed = missedAt((end ?? run)?.items, of);
        const whereHtml = whereOf({ key: at, rangeEnd: end?.name });
        return missed ? [{ ...missed, elsewhere: { whereHtml, own } }] : [];
      }),
    );
    return all.find(({ isNear }) => !isNear) ?? all[0];
  }

  /** What the design reaches where the file states what it must be. */
  function reached(row: RequirementRow): RequirementResult | ShownValue | undefined {
    const { of } = row;
    const v = evaluated(of);
    if (v === undefined) return missedAt(items, of) ?? waitsOf(of);
    const html = valueText(row, v);
    const own = { html, list: howFor(of, html) };
    const missed = missedElsewhere(of, own);
    if (missed) return missed;
    const required = result.required?.find((r) => r.name === sheetFile.withJoinedNames(of));
    // A transistor has what its line states, so its number is there only where the circuit gives it.
    const [name, quantity = ''] = of.split('.');
    const line = counted.lines.transistors.find((t) => t.name === name);
    if (!required && !line?.states[quantity]) return own;
    return {
      atDesign: {
        value: v,
        valueHtml: html,
        valueList: own.list,
        marginHtml: '',
        status: required?.isReached === false ? 'fail' : 'pass',
      },
      withoutHtml: [],
    };
  }

  function resultFor(row: RequirementRow): RequirementResult | ShownValue | undefined {
    if (row.path[0] === 'required') return reached(row);
    const id = checkOf(counted, row.path, row.of);
    const check = id === undefined ? undefined : checkAt(runs, { key }, id);
    const value = check && check.status !== 'na' ? undefined : evaluated(row.of);
    if (value !== undefined) {
      const html = valueText(row, value);
      return { html, list: howFor(row.of, html) };
    }
    if (!check) return waitsOf(row.of);
    const beside = failsBeside(check.id, { key });
    if (beside) return { atDesign: besidePoint(row, beside, { key }), withoutHtml: [] };
    if (check.status === 'na') {
      const item = items.find((i) => i.kind === 'requirement' && !i.path.length && i.name === id);
      const on = item?.status === 'withheld' ? item.on.flatMap((o) => o.blockers ?? []) : [];
      return missing(on, () => check.detail);
    }
    const atDesign = pointOf(row, check, { key });
    const withoutHtml = withoutNumber(check.id)
      .filter((at) => !failsBeside(check.id, at))
      .map(whereOf);
    const tight = worstElsewhere(check.id);
    const there = tight && checkAt(runs, tight, check.id);
    const judged = there?.status === 'fail' ? undefined : besideElsewhere(row, check.id);
    if (judged) return { atDesign, worst: judged, withoutHtml };
    if (!there) return { atDesign, withoutHtml };
    return {
      atDesign,
      worst: { ...pointOf(row, there, tight), whereHtml: whereOf(tight) },
      withoutHtml,
    };
  }

  const requirementOf = (check: string): RequirementRow | undefined =>
    rows.requirements.find(({ path, of }) => checkOf(counted, path, of) === check);

  function comparedText(
    check: string,
    { op, lhsValue, rhsValue }: Compares,
    error?: TableError,
  ): ComparedText {
    const { region, minWidth } = checks.get(check) ?? {};
    const units = requirementOf(check)?.field.units;
    const text = (v: number): string =>
      region
        ? millivoltText(v)
        : formatDisplay(v, minWidth ? 'm' : units?.unit, units?.displayUnit, false, true);
    const as = region ? { unit: 'V' } : { unit: units?.unit, display: units?.displayUnit };
    return {
      value: text(lhsValue),
      ...(error ? { error: `±${UNIT_SPACE}${errorText(lhsValue, error, as)}` } : {}),
      limit: `${SIGNS[op]} ${text(rhsValue)}`,
    };
  }

  function rowOf(check: string): string | undefined {
    const row = requirementOf(check);
    if (row) return idOf(row.path);
    const [part, inside] = check.split(PATH_SEP);
    const place = inside === undefined ? undefined : sheetFile.entryOf(counted.file, 'part', part);
    return place && idOf(place);
  }

  return {
    valueFor,
    numberFor,
    numberOf,
    resultFor,
    foundFor,
    giverOf,
    missOf,
    points: voltagesAt(runs, isHere, whereOf),
    pastTyped:
      runs.map((r) => (r.result ? pastTyped(r.result) : [])).find((all) => all.length) ?? [],
    rowOf,
    valueIn,
    componentFor,
    headroomFor,
    missesOf,
    limits,
    offIn: (part) =>
      off.flatMap(([name, ...inside]) =>
        name === part ? [inside.length ? `${inside.join(PATH_SEP)} is off` : 'off'] : [],
      ),
    fingersFor,
    fits: otherFits({
      lines: counted.lines,
      result,
      sized: rows.groups.flatMap((g) => g.rows.flatMap((r) => (r.width ? [] : [r.name]))),
      numberOf,
      textOf: (name, v) => {
        const { unit, displayUnit } = unitsOf(name);
        return escapeHtml(formatDisplay(v, unit, displayUnit, false, true));
      },
    }),
    fingersApart,
    tellsFingers,
    voltages: {
      voltageOf,
      currentOf,
      saturationOf,
    },
    restsOn,
    leastHeadroom,
    listOf,
    howOf,
    howFor,
    comparedText,
    isLesser,
    marksAll,
  };
}

/** The path of each switch that is off in a result. */
const switchesOff = (result: TreeReports): (readonly string[])[] =>
  devicesIn(result, ({ sizing }, path) => (sizing?.off ? [path.split(PATH_SEP)] : []));

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
