// The words of the map of two choices: what fails beyond an edge, where it fails, the room of a design,
// and what the map says where no design was found. No DOM.

import {
  COST_NAME,
  UNIT_SPACE,
  VERDICT_WORDS,
  WITHHELD_NAME,
  aggregateConditionRuns,
  andLines,
  checkMarginText,
  choiceText,
  costValue,
  gateArea,
  missedChecks,
  opening,
  sameCondition,
  sameLength,
  checkDisplayUnit,
  checkSideText,
  conditionWords,
  displayConversion,
  formatAxisTicks,
  formatDisplay,
  formatPlainTicks,
  lengthText,
  limitName,
  limitPlace,
  noLengthReason,
  lineText,
  paramLabelOf,
  parseEng,
  sampleValue,
  spellUnit,
  type CheckResult,
  type ChoiceMap,
  type ConditionRun,
  type DesignCost,
  type FindWords,
  type Limit,
  type SheetVar,
} from '@gmid/mostab-core';
import { costText } from './alsofits';
import type { ShownValue } from './filerows';
import { resultText, takesNoPrefix } from './labels';
import { ticksOf, type PlotAxis } from './mapshape';
import { lookOf } from './verdict';

export interface MapWords extends FindWords {
  /** The checks of the design on the sheet, by their tree key. */
  readonly checks: ReadonlyMap<string, CheckResult>;
}

/** What fails beyond an edge. */
export interface FailWords {
  /** The transistor that fails, by its name in the sheet. */
  readonly device?: string;
  readonly text: string;
}

/** The word for the values of a choice at which every critical requirement passes (feasibleRange). A verdict of
 *  one design never has it. */
export const FEASIBLE = 'feasible';

/** The name of the clear part, as it stands on the plot. */
export const CLEAR_NAME = FEASIBLE.replace(/^./, (c) => c.toUpperCase());

/** The words of the key of the plot, beside a dot at two lengths or a line along one. It says `feasible`
 *  too where the area has no room for the word. */
export const storedName = (two: boolean, named: boolean): string =>
  `${named ? '' : `${FEASIBLE} `}at ${two ? 'lengths' : 'a length'} in the table`;

const RELATION: Record<string, string> = { '>=': '≥', '<=': '≤', '==': '=' };
const LEAVES = { saturation: 'saturation', triode: 'the triode region' } as const;

const isNumber = (s: string): boolean => {
  try {
    return Number.isFinite(parseEng(s));
  } catch {
    return false;
  }
};

/** The requirement of a limit and its target, where the sheet compares a result with a number. `lhs` is
 *  the result as the sheet writes it. */
function targetOf(
  { id }: Limit,
  w: MapWords,
): { check: CheckResult; lhs: string; limit: string } | undefined {
  const own = w.doc.checks.find((c) => c.id === id);
  const check = id === undefined ? undefined : w.checks.get(id);
  if (!own || !check || check.op === '==') return undefined;
  const rhs = own.rhs.trim();
  const typed = isNumber(rhs) || w.doc.params.some((p) => p.name === rhs);
  return typed
    ? { check, lhs: own.lhs.trim(), limit: checkSideText(w.doc, check.id, check.rhsValue) }
    : undefined;
}

/** What fails beyond an edge, in about four words: "Gain below 32 dB", "inr leaves saturation". */
export function failWords(l: Limit, w: MapWords): FailWords {
  const check = l.id === undefined ? undefined : w.checks.get(l.id);
  if (check?.region) {
    const device = l.id!.split('.').slice(0, -1).join('.');
    const left = LEAVES[check.region];
    return device ? { device, text: `leaves ${left}` } : { text: `Leaves ${left}` };
  }
  const target = targetOf(l, w);
  const name = lineText(opening(limitName(l, w)));
  return {
    text: target ? `${name} ${target.check.op === '>=' ? 'below' : 'above'} ${target.limit}` : name,
  };
}

/** The requirement of an edge, with the checked point where it fails first: "gain ≥ 32 dB · ff · 125 °C,
 *  CM_dc = 1.35 V". The design point is not named. */
export function edgeText(l: Limit, w: MapWords): string {
  const target = targetOf(l, w);
  const name = lineText(limitName(l, w));
  const placed = w.keys.length > 1 || l.at.rangeEnd !== undefined;
  return [
    target ? `${name} ${RELATION[target.check.op]} ${target.limit}` : name,
    ...(placed ? [lineText(limitPlace(l, w))] : []),
  ].join(' · ');
}

/** What a requirement compares, with the number of its target: "Av ≥ 60". */
export function comparedText(l: Limit, w: MapWords): string | undefined {
  const target = targetOf(l, w);
  return target && `${target.lhs} ${RELATION[target.check.op]} ${target.limit}`;
}

/** The condition of a limit, where several are checked: "ff, 125 °C". */
export const cornerText = (l: Limit, w: MapWords): string | undefined =>
  w.keys.length > 1
    ? lineText(conditionWords(w.device, l.at.key)).replace(/\s·\s/g, ', ')
    : undefined;

/** The edges in the order of their colours: the requirements as the sheet lists them, and then the
 *  physical limits. */
export function inSheetOrder<T extends { readonly id: string }>(
  edges: readonly T[],
  w: MapWords,
): T[] {
  const place = ({ id }: T): number => {
    const k = w.doc.checks.findIndex((c) => c.id === id && c.kind === 'spec');
    return k < 0 ? Infinity : k;
  };
  return [...edges].sort((a, b) => {
    const [p, q] = [place(a), place(b)];
    return p === q ? 0 : p - q;
  });
}

/** Room as the designer reads it. A ratio `k` is the same step up and down, and the smaller of the two
 *  in percent is the one down, so both values can move by at least this. */
export const roomText = (k: number): string => {
  const pct = Math.floor(100 * (1 - 1 / k) + 1e-6);
  return pct > 0 ? `±${pct}${UNIT_SPACE}%` : `0${UNIT_SPACE}%`;
};

/** A gate area [m²] in square micrometres, with three digits: "5.56 µm²". */
export const areaText = (m2: number): string => {
  const v = m2 * 1e12;
  return `${v >= 100 ? v.toFixed(0) : v.toPrecision(3)}${UNIT_SPACE}µm²`;
};

/** The name of the gate area where it colours the map or marks a design on it. */
export const GATE_AREA = 'gate area';

/** What a design costs, as the table beside the map shows it: the supply current times the gate area, with a list of
 *  these two, or the gate area alone. Its line can break before the unit. Undefined where it is not known. */
export function costOnMap(
  { current, area }: DesignCost,
  isByCurrent: boolean,
): ShownValue | undefined {
  if (area === undefined) return undefined;
  const breaking = (text: string): string => text.replace(UNIT_SPACE, ' ');
  if (!isByCurrent) return { html: breaking(areaText(area)) };
  if (current === undefined) return undefined;
  const total = costText(costValue({ current, area })!);
  const rows = [
    ['supply current', formatDisplay(current, 'A', undefined, true, true)],
    [GATE_AREA, areaText(area)],
  ];
  const list = { nameHtml: COST_NAME, totalHtml: total, rows, notes: [] };
  return { html: breaking(total), list: () => ({ ...list, columns: ['name', 'number'] }) };
}

/** A value of the result that colours the map: a gate area, or a result in the unit that a check of the
 *  sheet shows it in. */
export function colourText(
  v: number,
  { name, unit }: { readonly name: string; readonly unit?: string },
  w: MapWords,
): string {
  if (name === GATE_AREA) return areaText(v);
  const check = w.doc.checks.find((c) => c.lhs.trim() === name);
  return formatDisplay(v, unit, check && checkDisplayUnit(w.doc, check), false, true);
}

/** What a finished map says where no pair passes. Undefined where one does, and while it runs. */
export function noneText({ x, y, rows, rowsLeft }: ChoiceMap, w: MapWords): string | undefined {
  for (const { name, searched, none } of [x, y])
    if (!searched)
      return none?.why === 'no-length'
        ? `none found · ${lineText(noLengthReason(none, name, w))}`
        : `none found · no range is given for ${paramLabelOf(w.doc, name)}`;
  if (rowsLeft || rows.some((r) => r.pieces.length)) return undefined;
  const why = rows.flatMap((r) => r.none ?? []);
  if (why.some((n) => n.why === 'conflict')) return 'none found';
  const names = [...new Set(why.flatMap((n) => ('by' in n ? [lineText(limitName(n.by, w))] : [])))];
  // At each place that was tried, one of these fails.
  return names.length ? `none found · ${eitherOf(names)} fails everywhere` : 'none found';
}

const eitherOf = (names: readonly string[]): string =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;

/** That the lengths of the design on the sheet are not in the tables, where the map holds only those. A
 *  value beside the range of the map is not on the plot, so nothing is said of it. */
export function estimatedText(
  { x, y }: ChoiceMap,
  design: { readonly x: number; readonly y: number },
): string | undefined {
  const own = new Set(
    [
      { axis: x, v: design.x },
      { axis: y, v: design.y },
    ].flatMap(({ axis: { searched }, v }) =>
      searched?.lengths &&
      v > searched.lo &&
      v < searched.hi &&
      !searched.lengths.some((l) => sameLength(v, l))
        ? [lengthText(v)]
        : [],
    ),
  );
  if (!own.size) return undefined;
  const are = own.size > 1 ? 'are' : 'is';
  return `${[...own].join(' and ')} ${are} not in the table, so your design is estimated.`;
}

/** The clear part and what limits it, for a reader who does not see the map: "L of in 394 nm to 2 µm,
 *  L of ld 288 nm to 1.35 µm, limited by gain, offset and saturation of inr". */
export function spokenMap(
  map: ChoiceMap,
  limits: readonly Limit[],
  params: readonly [SheetVar | undefined, SheetVar | undefined],
  w: MapWords,
): string {
  const names = [map.x, map.y].map((a) => paramLabelOf(w.doc, a.name));
  const rows = map.rows.filter((r) => r.pieces.length);
  if (!rows.length)
    return `Map of ${names.join(' and ')}: ${noneText(map, w) ?? `${WITHHELD_NAME} yet`}`;
  const ends = rows.flatMap((r) => r.pieces.flatMap((p) => p.ends.map((e) => e.at)));
  const over = [rows[0].at, rows[rows.length - 1].at];
  const along = [Math.min(...ends), Math.max(...ends)];
  const spans = map.rowsOf === 'x' ? [over, along] : [along, over];
  const by = [...new Set(limits.map((l) => lineText(limitName(l, w))))];
  const spanText = (span: number[], p: SheetVar | undefined): string =>
    [...new Set(span.map((v) => choiceText(v, p)))].join(' to ');
  return [
    ...names.map((n, i) => `${n} ${spanText(spans[i], params[i])}`),
    ...(by.length
      ? [`limited by ${lineText(andLines(by.map((n) => [{ kind: 'text', text: n }])))}`]
      : []),
  ].join(', ');
}

/** The design at a place in a few words: its tightest requirement with the margin, its gate area, and
 *  the result that colours the map. A design without a verdict says that. A mark stands before a design that misses
 *  a requirement, and `isNear` says that the error of the table is larger than each miss. */
export function placeText(
  runs: readonly ConditionRun[],
  w: MapWords,
  colour?: { readonly name: string; readonly unit?: string },
): { readonly text: string; readonly isNear: boolean } {
  const asked = runs.filter((r) => w.keys.some((k) => sameCondition(k, r.key)));
  const { tightest, verdict } = aggregateConditionRuns(asked);
  const result = (runs.find((r) => r.design === 'sized') ?? runs[0])?.result;
  const area = result && gateArea(w.doc, result);
  const is = verdict?.verdict ?? 'undetermined';
  const mark = is === 'compliant' ? '' : `${lookOf(is).glyph}${UNIT_SPACE}`;
  const said =
    tightest && is !== 'undetermined'
      ? `${mark}${lineText(limitName({ id: tightest.id, at: tightest }, w))} ${checkMarginText(tightest)}`
      : VERDICT_WORDS.undetermined;
  const shown = colour && colour.name !== GATE_AREA ? colour : undefined;
  const value = shown && sampleValue(result, shown.name);
  const parts = [
    said,
    ...(area === undefined ? [] : [areaText(area)]),
    ...(shown
      ? [`${resultText(shown.name)} ${value == null ? WITHHELD_NAME : colourText(value, shown, w)}`]
      : []),
  ];
  return { text: parts.join(' · '), isNear: is === 'borderline' };
}

/** The other requirements that a design misses, after the one of the edge. */
export function alsoText(runs: readonly ConditionRun[], id: string, w: MapWords): string {
  const asked = runs.filter((r) => w.keys.some((k) => sameCondition(k, r.key)));
  const others = missedChecks(asked)
    .filter((m) => m.critical)
    .map((m) => ({ id: [...m.ref.path, m.ref.name].join('.'), at: m.at }))
    .filter((l) => l.id !== id);
  return others.length
    ? `also ${others.map((l) => lineText(limitName(l, w))).join(', ')}`
    : 'nothing else fails here';
}

/** An axis of the map: its title with the unit, and its round values with their places. */
export interface AxisWords {
  readonly title: string;
  /** The lines of the plot. One without a number has an empty `text`. */
  readonly ticks: readonly { readonly at: number; readonly text: string }[];
}

/** Which numbers of an axis have room, at least `room` pixels apart: the two ends first, and then the
 *  ones with the fewest digits. */
function withRoom(
  at: readonly number[],
  texts: readonly string[],
  room: number,
): readonly boolean[] {
  const digits = (i: number): number => texts[i].replace(/^0\.|\D/g, '').length;
  const last = at.length - 1;
  const order = at
    .map((_, i) => i)
    .sort((a, b) => Number(b % last === 0) - Number(a % last === 0) || digits(a) - digits(b));
  const shown: number[] = [];
  for (const i of order) if (shown.every((k) => Math.abs(at[k] - at[i]) >= room)) shown.push(i);
  return at.map((_, i) => shown.includes(i));
}

/** The title and the ticks of the axis of a choice, in the unit that its field shows. The numbers stand
 *  at least `room` pixels apart. A length has a line at each length of the tables, with a number where
 *  there is room, and any other choice has round values. */
export function axisWords(
  { name, searched }: ChoiceMap['x'],
  p: SheetVar | undefined,
  w: Pick<FindWords, 'doc'>,
  axis: PlotAxis,
  room: number,
): AxisWords {
  const label = paramLabelOf(w.doc, name);
  if (!searched) return { title: label, ticks: [] };
  const given = displayConversion(p?.unit, p?.displayUnit);
  const { lo, hi, scale, lengths } = searched;
  // A gain of zero has no decibels, so such an axis stays in its own unit.
  const shown = given && [lo, hi].every((v) => Number.isFinite(given.to(v))) ? given : undefined;
  const [a, b] = shown ? [shown.to(lo), shown.to(hi)] : [lo, hi];
  const place = (v: number): number => axis.at(shown ? shown.from(v) : v);
  const values =
    lengths?.map((l) => (shown ? shown.to(l) : l)) ??
    ticksOf(a, b, scale === 'log' && shown?.unit !== 'dB', place, room);
  const plain = shown !== undefined || takesNoPrefix(p?.unit);
  const texts = (plain ? formatPlainTicks(values) : formatAxisTicks(values)).map((s) => s ?? '');
  // Every tick has the prefix of the largest one, which the title carries with the unit.
  const last = texts[texts.length - 1] ?? '';
  const prefix = plain ? '' : (last.split(UNIT_SPACE)[1] ?? '');
  const unit = shown ? spellUnit(shown.unit) : plain ? '' : `${prefix}${spellUnit(p?.unit ?? '')}`;
  const [at, numbers] = [values.map(place), texts.map((t) => t.split(UNIT_SPACE)[0])];
  const shows = lengths && withRoom(at, numbers, room);
  return {
    title: unit ? `${label}, ${unit}` : label,
    ticks: at.map((px, i) => ({ at: px, text: !shows || shows[i] ? numbers[i] : '' })),
  };
}
