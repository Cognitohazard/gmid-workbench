// What stands beside the number of a voltage from outside the circuit: what gives one that the tool finds, between
// which voltages it has to be, and whether it lies outside.
//
// It is data, as the numbers are (filevalues.ts), so a test reads it without a browser.

import {
  GROUND,
  addressOf,
  andList,
  formatDisplay,
  isWithinTableError,
  lineText,
  kclLine,
  sheetFile,
  type CalculatedValue,
  type ConditionRun,
  type SheetResult,
} from '@gmid/mostab-core';
import type { ErrorPoint } from './errorHost.svelte';
import { idOf, type FieldView, type Message } from './filefields';
import type { CountedFile, OutsideRow } from './filerows';
import { escapeHtml, nodeName } from './labels';
import { equationHtml } from './mathml';
import type { SumList } from './sumlist';

/** The voltage under a name such as `V(vdd)`. */
type VoltageOf = (name: string) => number | undefined;

/** Whether a field holds the voltage of a node that the tool finds. */
export const isFoundVoltage = ({ path, state }: FieldView): boolean =>
  path[0] === 'imposed' && state === 'find';

// What gives it ---------------------------------------------------------------------------------------

/** What gives a voltage that the tool finds: a sum of voltages with its list, or a law in words. It is empty while the
 *  voltage has no number, because its field says what it waits for. */
export interface Giver {
  readonly equation?: { readonly html: string; readonly list: () => SumList };
  readonly says?: string;
}

/** What gives a voltage, from how it was calculated. Undefined where a requirement sets it, which the rows name. */
export function giverIn(
  how: CalculatedValue | undefined,
  list: (() => SumList) | undefined,
): Giver | undefined {
  if (how?.kind !== 'law' && how?.kind !== 'search') return undefined;
  if (how.law === 'KCL') return { says: `${lineText(kclLine(how.node))} sets it` };
  if (how.kind === 'search' || !list) return undefined;
  return { equation: { html: equationHtml(sheetFile.withJoinedNames(how.equation)), list } };
}

// The range of a value -------------------------------------------------------------------------------

/** That a value is found outside its range. */
export interface RangeMiss {
  /** Whether it misses it by less than the error of the tables. */
  readonly isNear: boolean;
  /** The point, where only another one than the design on the screen misses it. */
  readonly whereHtml?: string;
}

/** The values that are found outside their ranges, by name. A miss of the design on the screen comes first, and then a
 *  clear one. */
export function rangeMisses(
  runs: readonly ConditionRun[],
  isHere: (at: ErrorPoint) => boolean,
  whereOf: (at: ErrorPoint) => string,
): ReadonlyMap<string, RangeMiss> {
  const all = runs.flatMap(({ key, result }) =>
    [undefined, ...(result?.rangeEnds ?? [])].flatMap((end) => {
      const at = { key, ...(end && { rangeEnd: end.name }) };
      const where = isHere(at) ? {} : { whereHtml: whereOf(at) };
      return ((end ?? result)?.items ?? []).flatMap((i): [string, RangeMiss][] => {
        const isMiss = i.status === 'failed' && !i.path.length && i.cause.kind === 'outside-range';
        if (!isMiss || i.cause.data.value === undefined) return [];
        return [[addressOf(i.name), { isNear: isWithinTableError(i.cause), ...where }]];
      });
    }),
  );
  const rank = ({ isNear, whereHtml }: RangeMiss): number =>
    (whereHtml === undefined ? 0 : 2) + Number(isNear);
  return new Map(all.sort(([, a], [, b]) => rank(b) - rank(a)));
}

// The limit of the supplies --------------------------------------------------------------------------

/** The two nodes between which the inputs have to be, as the screen names them. */
export type LimitNames = readonly [low: string, high: string];

const nameAt = (node: string): string => (node === GROUND ? '0' : nodeName(node));

/** Each voltage of a design: the calculated one, or else the number that the designer typed. */
export const voltagesOf =
  ({ pair }: CountedFile, numberOf: VoltageOf): VoltageOf =>
  (name) => {
    const node = sheetFile.nodeOfVoltage(name);
    const typed =
      node === undefined ? undefined : sheetFile.statedAt(pair, ['imposed', node]).value;
    return numberOf(name) ?? (typeof typed === 'number' ? typed : undefined);
  };

/** Between which nodes the supplies hold the inputs. Null where the sheet names no supply, and undefined where it names
 *  several and one of them has no voltage yet. */
export function limitNames(
  { lines }: CountedFile,
  voltageOf: VoltageOf,
): LimitNames | null | undefined {
  const range = sheetFile.supplyRange(lines, voltageOf);
  if (!range) return null;
  const { min, max } = range;
  if (min?.supply && max?.supply) return [nameAt(min.supply), nameAt(max.supply)];
  return lines.supplies?.length === 1 ? ['0', nodeName(lines.supplies[0])] : undefined;
}

/** What the tooltip of a limit says. */
export function limitTitle(names: LimitNames | null | undefined): string {
  const [low, high] = (names ?? []).map((n) => (n === '0' ? 'ground' : `the supply ${n}`));
  return `${low ? `From ${low} to ${high}. ` : ''}Press to type a range for this input.`;
}

/** The voltages of a design at a point, for the point on the screen without a place. */
export interface PointVoltages {
  readonly whereHtml?: string;
  readonly voltageOf: VoltageOf;
}

/** The voltages at each point of some runs, with those of the design on the screen first. */
export const voltagesAt = (
  runs: readonly ConditionRun[],
  isHere: (at: ErrorPoint) => boolean,
  whereOf: (at: ErrorPoint) => string,
): PointVoltages[] =>
  runs
    .flatMap(({ key, result }) => {
      const pointAt = (rangeEnd: string | undefined, voltageOf: VoltageOf): PointVoltages => {
        const at = { key, rangeEnd };
        return { voltageOf, ...(isHere(at) ? {} : { whereHtml: whereOf(at) }) };
      };
      if (!result) return [];
      const ends = (result.rangeEnds ?? []).map(({ name, nodes }) =>
        pointAt(name, (of) => nodes?.levels[sheetFile.nodeOfVoltage(of) ?? '']?.level),
      );
      return [pointAt(undefined, (of) => sheetFile.numberAt(result, of)), ...ends];
    })
    .sort((a, b) => Number(!!a.whereHtml) - Number(!!b.whereHtml));

/** What the rows of typed voltages say where one lies past every supply, by node, as safe HTML: "above the supply vdd".
 *  Where only another point has it so, the words name the first such point. */
export function pastSupplies(
  counted: CountedFile,
  points: readonly PointVoltages[],
): ReadonlyMap<string, string> {
  const said = new Map<string, string>();
  for (const { voltageOf, whereHtml } of points) {
    const past = sheetFile.typedPastSupplies(counted.lines, voltageOf);
    if (!past.size) continue;
    const { min, max } = sheetFile.supplyRange(counted.lines, voltageOf)!;
    for (const [node, end] of past) {
      const { supply } = (end === 'min' ? min : max)!;
      const side = end === 'min' ? 'below' : 'above';
      const than = supply === GROUND ? 'ground' : `the supply ${escapeHtml(nodeName(supply!))}`;
      const where = whereHtml === undefined ? '' : ` at ${whereHtml}`;
      if (!said.has(node)) said.set(node, `${side} ${than}${where}`);
    }
  }
  return said;
}

// The question for the supply ------------------------------------------------------------------------

/** A voltage that lies past every typed one, in a sheet that says nothing about its supplies. */
interface PastTyped {
  /** The node of an input, or the current source of the test bench that pulls a node up. */
  readonly node?: string;
  readonly part?: string;
  readonly volts: number;
  readonly end: 'min' | 'max';
}

export const pastTyped = ({ inputs = [], checks }: SheetResult): PastTyped[] => [
  ...inputs.flatMap(({ node, volts, beyondTyped: end }) =>
    end && volts !== undefined ? [{ node, volts, end }] : [],
  ),
  ...checks.flatMap(({ currentSource: { name: part, range } = {} }) =>
    range?.beyondTyped ? [{ part, volts: range.volts, end: range.beyondTyped }] : [],
  ),
];

/** The question which node is the supply, at the first row that needs the answer. */
export interface SupplyQuestion {
  /** The id of the row. */
  readonly at: string;
  readonly message: Message;
}

export function supplyQuestion(
  { pair, lines }: CountedFile,
  rows: readonly OutsideRow[],
  past: readonly PastTyped[],
): SupplyQuestion | undefined {
  const of = (row: OutsideRow): PastTyped | undefined =>
    past.find(({ node, part }) =>
      node === undefined ? row.part === part : row.nodes?.includes(node),
    );
  const row = rows.find(of);
  if (!row) return undefined;
  const { volts, end } = of(row)!;
  const likely = sheetFile.likelySupplies(lines);
  const name = (nodes: readonly string[]) => () => sheetFile.setKey(pair, ['supplies'], nodes);
  const are = likely.length > 1 ? 'are the supplies' : 'is the supply';
  const side = end === 'min' ? 'below' : 'above';
  return {
    at: idOf(row.path),
    message: {
      html: `${escapeHtml(formatDisplay(volts, 'V', undefined, true, true))} is ${side} every typed voltage.`,
      fixes: [
        ...(likely.length
          ? [{ html: `${escapeHtml(andList(likely.map(nodeName)))} ${are}`, change: name(likely) }]
          : []),
        { html: 'no supply', change: name([]) },
      ],
    },
  };
}
