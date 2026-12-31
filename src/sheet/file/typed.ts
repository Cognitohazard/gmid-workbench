// What a designer types into a field or on a line of a sheet: a number with its prefix and unit, an
// expression, a requirement such as `T0 >= 45 dB`, or an equation. The file keeps a typed number as a
// value with a name, so that it can have a range and be swept. The name follows from the field.
//
// Pure; zero DOM.

import { statedUnit, unitSpelling, type UnitRead } from '../../expr/units';
import { namespaceUnit } from '../../namespace';
import { asciiMinus, displayConversion, parseDisplay, spellUnit } from '../../units';
import { FINGER } from '../lines';
import { ELEMENT_UNITS, isConstantName, type CheckOp } from '../types';
import type { FileElement, FileParam } from './form';
import { nodeRead } from './names';
import { rescaled, rounded } from './scale';

// ---------------------------------------------------------------------------------------------
// The names of typed numbers
// ---------------------------------------------------------------------------------------------

/** The unit of a number, and the unit that it is shown in where that is another one. */
export interface UnitOf {
  readonly unit?: string;
  readonly displayUnit?: string;
}

/** A field for a number: the name under which the file keeps it, and whose value it is. */
export interface Field extends UnitOf {
  readonly name: string;
  readonly owner: FileParam['owner'];
}

/** A quantity of a transistor, such as `gm_id_M1`. */
export const quantityField = (transistor: string, quantity: string): Field => ({
  name: `${quantity}_${transistor}`,
  owner: 'choice',
  unit: namespaceUnit(quantity),
});

/** The finger width of the sheet, for each transistor that has none of its own. */
export const sheetFinger: Field = { name: FINGER, owner: 'choice', unit: namespaceUnit(FINGER) };

/** The factor of a width that a transistor takes from another one, such as `m_M5` in `m_M5*M6.W`. */
export const factorField = (transistor: string): Field => ({
  name: `m_${transistor}`,
  owner: 'choice',
  unit: '1',
});

/** The value of a component. It has the name of the component, so an equation can read `R1`. */
export const componentField = ({
  name,
  kind,
  testbench,
}: Pick<FileElement, 'name' | 'kind' | 'testbench'>): Field => ({
  name,
  owner: testbench ? 'spec' : 'choice',
  unit: ELEMENT_UNITS[kind],
});

/** The voltage of a node, such as `V_out`. */
export const nodeField = (node: string): Field => ({ name: `V_${node}`, owner: 'spec', unit: 'V' });

const END_OF_NAME: Readonly<Record<CheckOp, string>> = { '>=': 'min', '<=': 'max', '==': 'equal' };

/** The limit of a requirement, such as `T0_min` for the requirement `T0 >= 45 dB`. */
export function limitField(limited: string, op: CheckOp, unit: UnitOf = {}): Field {
  const read = nodeRead(limited);
  const name = read
    ? `${read.letter}_${read.node}`
    : /^[\w.]+$/.test(limited)
      ? limited.replaceAll('.', '_')
      : 'limit';
  return { name: `${name}_${END_OF_NAME[op]}`, owner: 'spec', ...unit };
}

/** `wanted`, or the first of `wanted_2`, `wanted_3`, … that is not taken. The name of a constant is
 *  taken, because a value with that name hides the constant from every equation. */
export function freeName(wanted: string, taken: ReadonlySet<string>): string {
  let name = wanted;
  for (let i = 2; taken.has(name) || isConstantName(name); i++) name = `${wanted}_${i}`;
  return name;
}

/** Whether `name` is the one that a number gets from its field (`freeName`). */
export const isNamedAfter = (name: unknown, field: Field): boolean =>
  typeof name === 'string' &&
  (name === field.name ||
    (name.startsWith(field.name) && /^_\d+$/.test(name.slice(field.name.length))));

// ---------------------------------------------------------------------------------------------
// The text of a field
// ---------------------------------------------------------------------------------------------

/** A typed number in SI units. `units` is there where the text states another unit than its field. */
export interface TypedNumber {
  readonly value: number;
  readonly units?: UnitOf;
}

/** Why a text or a change is not taken. */
export interface Refused {
  readonly refused: string;
}

/** What a text says: a number, an expression, or why it is neither. */
export type Typed = TypedNumber | { readonly expression: string } | Refused;

const NUMBER_AND_REST = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(\S.*)$/s;
const WORD = /^[\p{L}_°%][\p{L}\d_]*$/u;

const samePowers = (a: UnitRead, b: UnitRead): boolean =>
  // The last one is the power of ten of the prefix.
  a.powers.slice(0, -1).every((x, i) => Math.abs(x - b.powers[i]) < 1e-9);

/** The scales that the spelling of a unit names, as in `rad/s`. The powers of a unit don't show them. */
const scalesIn = (unit: string): string => (unit.match(/\b(?:dB|deg|rad)\b/g) ?? []).join();

/** Whether the text after a number can be a unit, such as `V/s`, `V/sqrt(Hz)`, `m^2` or `1/V`. The rest
 *  of an expression is none: `180 - deg(x)` is not 180 of the unit `- deg(x)`. */
function canBeUnit(text: string): boolean {
  const factors = text.replace(/^1\s*\//, '').replace(/\^\s*(?:-?[\d.]+|\([-\d./]+\))/g, '');
  return (
    /^\s*[\p{L}°%√]/u.test(factors) &&
    !/[-+\d]/.test(factors) &&
    !/(?<!\p{L})(?!sqrt\b)\p{L}+\s*\(/u.test(factors)
  );
}

/** A number with a unit that is not spelled as the field spells it, such as `45 dB` for a ratio. */
function withItsUnit(text: string, { unit }: UnitOf): TypedNumber | 'other unit' | undefined {
  const [, digits, stated] = NUMBER_AND_REST.exec(asciiMinus(text)) ?? [];
  if (stated === undefined || !canBeUnit(stated)) return undefined;
  const read = statedUnit(stated, stated);
  if (read.unstated.length) return undefined;
  const ten = read.powers[read.powers.length - 1];
  const value = rounded(Number(digits) * 10 ** ten);
  if (!Number.isFinite(value)) return 'other unit';
  const base = ten
    ? unitSpelling({ powers: [...read.powers.slice(0, -1), 0], unstated: [] })
    : stated.replace(/[ΩΩ]/g, 'ohm').replace(/°/g, 'deg');

  if (unit === undefined && base !== 'dB') {
    // A prefix in front of the whole unit is written with the number, as in `15 m` beside `V`.
    const shown = ten && !stated.endsWith(base) && displayConversion(base, stated);
    return { value, units: { unit: base, ...(shown ? { displayUnit: stated } : {}) } };
  }
  const to = unit ?? 'V/V';
  if (scalesIn(base) === scalesIn(to))
    return samePowers(read, statedUnit(to, to)) ? { value } : 'other unit';
  const other = rescaled(value, base, to);
  if (other === undefined || !Number.isFinite(other)) return 'other unit';
  return { value: other, ...(base === 'dB' ? { units: { unit: to, displayUnit: 'dB' } } : {}) };
}

/**
 * Reads the text of a field. `unit` is the unit of the field, if it has one, and `displayUnit` the one
 * that it is shown in. An expression is taken as it is typed, also with a mistake in it, because the
 * sheet shows the mistake at its place and leaves out only what reads it.
 */
export function readTyped(text: string, field: UnitOf = {}): Typed {
  const typed = text.trim();
  // A prefix belongs to the power, so 1 µm^2 is 1e-12 m^2.
  if (!/[\^²]/.test(typed))
    try {
      return { value: rounded(parseDisplay(typed, field.unit, field.displayUnit)) };
    } catch {
      // not a number as the field writes it
    }
  const read = withItsUnit(typed, field);
  const [, , rest = ''] = NUMBER_AND_REST.exec(asciiMinus(typed)) ?? [];
  if (read === 'other unit' || (!read && WORD.test(rest.trim()))) {
    const units = [field.displayUnit, field.unit].filter((u) => u && u !== '1') as string[];
    const as = units.length
      ? ` in ${units.map(spellUnit).join(' or ')}`
      : field.unit
        ? ' without a unit'
        : '';
    return { refused: `${typed} is not a number${as}.` };
  }
  return read ?? { expression: typed };
}

// ---------------------------------------------------------------------------------------------
// A line
// ---------------------------------------------------------------------------------------------

/** A requirement as a line states it. Without `limit`, the limit is still to be typed. */
export interface RequirementLine {
  readonly lhs: string;
  readonly op: CheckOp;
  readonly limit?: string;
  /** How far the result can be from the limit of a `==`, in percent of it. */
  readonly tolPct?: number;
}

/** An equation as a line states it. */
export interface EquationLine {
  readonly name: string;
  readonly expr: string;
}

const COMPARISONS = /[<>=!]=|=[<>]|[<>≤≥=]/g;
const OPS: Readonly<Record<string, CheckOp>> = {
  '>=': '>=',
  '=>': '>=',
  '≥': '>=',
  '>': '>=',
  '<=': '<=',
  '=<': '<=',
  '≤': '<=',
  '<': '<=',
  '==': '==',
  '=': '==',
};
const TURNED: Readonly<Record<CheckOp, CheckOp>> = { '>=': '<=', '<=': '>=', '==': '==' };

/** The same requirement with its two sides exchanged: `x <= y` is `y >= x`. */
export const turned = <L extends RequirementLine & { readonly limit: string }>(line: L): L => ({
  ...line,
  lhs: line.limit,
  op: TURNED[line.op],
  limit: line.lhs,
});

/** The comparisons of a line that do not stand in brackets. */
const comparisonsOf = (line: string): RegExpExecArray[] =>
  [...line.matchAll(COMPARISONS)].filter(({ index }) => {
    const before = line.slice(0, index);
    return before.split('(').length === before.split(')').length;
  });

const PERCENT = /^((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*%?$/;

/** Reads how far a result can be from the limit of a `==`: `1 %` or `1`, in percent of the limit. */
export function readTolerance(text: string): { readonly tolPct: number } | Refused {
  const [, digits] = PERCENT.exec(text.trim()) ?? [];
  if (digits !== undefined) return { tolPct: Number(digits) };
  const typed = readTyped(text);
  const { unit = '', displayUnit = unit } = ('value' in typed && typed.units) || {};
  const spelled = spellUnit(displayUnit);
  return {
    refused: spelled
      ? `± takes a percentage. Write one line with ≥ and one with ≤ for a range in ${spelled}.`
      : '± takes a percentage, such as 1 %.',
  };
}

/** A side of a line with a tolerance after it, such as `1.13 V ± 1 %`. It can be typed as `+-` or `+/-` too. */
const WITH_TOLERANCE = /^(.*?)\s*(?:±|\+\/-|\+-(?=\s*[\d.]))(.*)$/s;

/**
 * Reads a line as a requirement: `T0 >= 45 dB`, `45 dB <= T0`, or `T0` alone, which is at least a
 * value that is still to be typed. The signs `>` and `=>` are read as `>=`, `<` and `=<` as `<=`, and `=` as `==`. The
 * limit of a `==` can have a tolerance, as in `V(cas) = 1.13 V ± 1 %`.
 */
export function readRequirement(line: string): RequirementLine | Refused {
  const isNumber = (text: string): boolean => 'value' in readTyped(text);
  const [found, second] = comparisonsOf(line);
  if (second) return { refused: 'A requirement has one limit. Write a line for each limit.' };
  const op = found ? OPS[found[0]] : '>=';
  if (!op) return { refused: 'Write ≥, ≤ or = between the result and its limit.' };
  const at = found ? found.index : line.length;
  const sides = [line.slice(0, at), line.slice(at + (found?.[0].length ?? 0))];
  const [first, last] = sides.map((side) => WITH_TOLERANCE.exec(side) ?? [side, side]);
  const [left, right] = [first[1].trim(), last[1].trim()];
  const within = last[2] ?? first[2];
  if (within !== undefined && op !== '==')
    return { refused: 'Only = takes ±. Write one line with ≥ and one with ≤ for a range.' };
  const tolerance = within === undefined ? undefined : readTolerance(within);
  if (tolerance && 'refused' in tolerance) return tolerance;
  if (left && !isNumber(left))
    return { lhs: left, op, ...(right ? { limit: right } : {}), ...tolerance };
  if (right && !isNumber(right))
    return left
      ? turned({ lhs: left, op, limit: right, ...tolerance })
      : { lhs: right, op: TURNED[op], ...tolerance };
  return { refused: 'Write the name of a result, such as gain >= 40 dB.' };
}

/** Reads a line as an equation, `T0 = beta*A_ea`. */
export function readEquation(line: string): EquationLine | Refused {
  const [found] = comparisonsOf(line);
  const name = line.slice(0, found?.index ?? 0).trim();
  const expr = line.slice((found?.index ?? 0) + 1).trim();
  return found?.[0] === '=' && name && expr
    ? { name, expr }
    : { refused: 'Write a name, = and an expression, such as gain = M1.gm*Rout.' };
}
