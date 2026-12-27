// The fields of a sheet: which field takes which number, the unit and the scale of a result, and what a
// sheet is with another expression in an equation.
//
// A field has the path of its key in the file, such as ['transistors', 2, 'gm_id'].
//
// Pure; zero DOM.

import { nodeVoltageName } from '../../expr';
import { namespaceUnit } from '../../namespace';
import { lineText, placeLine } from '../describe';
import { FINGER } from '../lines';
import { IDENTIFIER, isObject, splitProvide } from '../types';
import { insideOf, targetIn } from './address';
import { appended, at, entryOf, keysOf, listOf, sheetOf, stated, withEntry } from './entries';
import {
  QUANTITIES,
  type FileCheck,
  type FileElement,
  type FileEquation,
  type FileParam,
  type FileSheet,
} from './form';
import { nodeOfVoltage, nodeRead, withJoinedNames } from './names';
import { scaleOf, scaleOfUnit, type Scale } from './scale';
import type { EntryPath } from './text';
import {
  componentField,
  factorField,
  limitField,
  nodeField,
  quantityField,
  sheetFinger,
  type Field,
  type UnitOf,
} from './typed';

// ---------------------------------------------------------------------------------------------
// The result of an expression
// ---------------------------------------------------------------------------------------------

/** The units that an entry states. */
export function unitsIn(entry: unknown): UnitOf {
  const [unit, displayUnit] = ['unit', 'displayUnit'].map((key) => at(entry, [key]));
  return {
    unit: typeof unit === 'string' ? unit : undefined,
    displayUnit: typeof displayUnit === 'string' ? displayUnit : undefined,
  };
}

/** What is known of the result of an expression: the units that the sheet states for it, and its scale.
 *  The scale is undefined while the expression reads a name that nothing defines. */
interface Result {
  readonly units: UnitOf;
  readonly scale?: Scale;
}

/** What is known of the result of each expression in the names of a sheet. A name leads to the equation
 *  that defines it, also in the sheet of a block. */
export function resultsOf(file: FileSheet): (expr: unknown) => Result {
  const known = new Map<string, Result>();

  const ofPart = (part: string, rest: string): Result => {
    const block = listOf(file, 'blocks').find((b) => b.name === part);
    const sheet = block && sheetOf(file, block);
    if (sheet) return resultsOf(sheet)(rest);
    const unit = namespaceUnit(rest);
    return unit === undefined ? { units: {} } : { units: { unit }, scale: scaleOfUnit(unit) };
  };
  const ofExpression = (expr: string): Result => {
    const read = nodeRead(expr);
    if (read) return { units: { unit: read.letter === 'V' ? 'V' : 'F' }, scale: 'plain' };
    const scale = scaleOf(expr, (name) => ofName(name).scale);
    return { units: scale === undefined || scale === 'plain' ? {} : { unit: scale }, scale };
  };
  const ofEntry = (entry: unknown): Result => {
    const units = unitsIn(entry);
    const by = at(entry, ['expr']) ?? at(entry, ['value']);
    const found: Result = typeof by === 'string' ? ofExpression(by) : { units, scale: 'plain' };
    // An expression such as `dB(x)` says more of its result than a unit beside it.
    return units.unit === undefined || scaleOfUnit(found.units.unit) !== 'plain'
      ? found
      : { units, scale: scaleOfUnit(units.unit) };
  };
  const ofName = (name: string): Result => {
    const inPart = splitProvide(name);
    if (inPart) return ofPart(...inPart);
    const definition = entryOf(file, 'value', name);
    if (!definition) return { units: {} };
    const found = known.get(name);
    if (found) return found;
    // A value that depends on itself has no scale that is known.
    known.set(name, { units: {} });
    const result = ofEntry(at(file, definition));
    known.set(name, result);
    return result;
  };
  return (expr) => {
    if (typeof expr !== 'string') return { units: {}, scale: 'plain' };
    const name = withJoinedNames(expr.trim());
    return IDENTIFIER.test(name) ? ofName(name) : ofExpression(expr);
  };
}

// ---------------------------------------------------------------------------------------------
// The fields and their numbers
// ---------------------------------------------------------------------------------------------

/** What a width such as `4*M0.W`, `(3/2)*M0.W` or `M0.W` says: the transistor that it is taken from, and
 *  the factor without its parentheses. A width that says anything else is taken from none, and neither is
 *  one with a factor that reads a transistor. */
export function widthFrom(said: unknown): { of: string; times?: string } | undefined {
  const [, single, inside, of] = WIDTH.exec(String(said)) ?? [];
  const times = single ?? inside?.trim();
  if (of === undefined || /[A-Za-z_]\w*\./.test(inside ?? '')) return undefined;
  return { of, ...(times === undefined ? {} : { times }) };
}
const WIDTH =
  /^\s*(?:(?:([A-Za-z_]\w*|\d+\.?\d*|\.\d+)|\(((?:[^()]|\([^()]*\))*)\))\s*\*\s*)?([A-Za-z_]\w*)\.W\s*$/;

/** A factor as an expression writes it, in parentheses where it is an expression itself. */
export const factorText = (times: string): string =>
  /^[\w.]+$/.test(times) ? times : `(${times})`;

/** The name that the field at `path` reads, or else what it says. The one in a width such as `m_M5*M6.W` is
 *  the factor. */
const readAt = (file: FileSheet, path: EntryPath): unknown => {
  const said = at(file, path);
  return (path[0] === 'transistors' && path[2] === 'W' && widthFrom(said)?.times) || said;
};

/** The field for a number that gets a name, or undefined where `path` leads to another key. */
export function fieldAt(file: FileSheet, path: EntryPath): Field | undefined {
  const [list, i, key, name] = path;
  if (path.length === 1 && list === FINGER) return sheetFinger;
  if (path.length === 2 && list === 'imposed') return nodeField(String(i));
  if (path.length === 2 && list === 'required') {
    const node = nodeOfVoltage(String(i));
    if (node) return nodeField(node);
    // A current or a ratio that the design must reach is no voltage.
    return { ...nodeField('required'), unit: undefined, ...resultsOf(file)(i).units };
  }
  const entry = at(file, path.slice(0, 2));
  if (!isObject(entry) || typeof i !== 'number') return undefined;
  if (list === 'blocks' && key === 'params' && path.length === 4) {
    const units = unitsInside(insideOf(file, i), String(name));
    return { ...quantityField(String(entry.name), String(name)), ...units };
  }
  if (path.length !== 3) return undefined;
  if (list === 'transistors' && (key === FINGER || QUANTITIES.includes(String(key))))
    return readAt(file, path) === at(file, path)
      ? quantityField(String(entry.name), String(key))
      : factorField(String(entry.name));
  if (list === 'elements' && key === 'value')
    return componentField(entry as unknown as FileElement);
  if (list === 'checks' && key === 'rhs') {
    const { lhs, op } = entry as unknown as FileCheck;
    const { units } = resultsOf(file)(lhs);
    const { displayUnit = units.displayUnit } = unitsIn(entry);
    const unit = isRatioIn(entry, units) ? RATIO : units.unit;
    return limitField(String(lhs), op, { unit, displayUnit });
  }
  return undefined;
}

/** The units of what an address names in the sheet of a block. */
function unitsInside(sheet: FileSheet | undefined, address: string): UnitOf {
  const to = sheet && targetIn(sheet, address, true);
  if (!to || 'refused' in to) return {};
  const path = 'block' in to ? ['blocks', to.block, 'params', to.rest] : to.path;
  if (path[0] === 'params') return unitsIn(at(sheet, path.slice(0, 2)));
  const { unit, displayUnit } = fieldAt(sheet, path) ?? {};
  return unitsIn({ unit, displayUnit });
}

/** The unit of a limit in decibels where the sheet states none for the result. */
export const RATIO = 'V/V';

/** Whether the limit of a requirement is shown in decibels, so that its result is a ratio, and the result has
 *  no unit that says so. */
export const isRatioIn = (check: unknown, { unit }: UnitOf): boolean =>
  unit === undefined && at(check, ['displayUnit']) === 'dB';

/** Whether a path leads to the finger width of a transistor or of the sheet. A value of a block can have its name. */
export const isFinger = (path: EntryPath): boolean =>
  path.at(-1) === FINGER && path[0] !== 'blocks';

/** Each field of a sheet that states something, with its path. */
export function fieldsOf(file: FileSheet): { path: EntryPath; field: Field }[] {
  const paths = [
    ...(['transistors', 'elements', 'checks'] as const).flatMap((list) =>
      listOf(file, list).flatMap((entry, i) => keysOf(entry).map((key) => [list, i, key])),
    ),
    ...(['imposed', 'required'] as const).flatMap((map) =>
      keysOf(file[map]).map((node) => [map, node]),
    ),
    ...listOf(file, 'blocks').flatMap((block, i) =>
      keysOf(block.params).map((name) => ['blocks', i, 'params', name]),
    ),
  ];
  return paths.flatMap((path) => {
    const field = fieldAt(file, path);
    return field ? [{ path, field }] : [];
  });
}

/**
 * The name in the field at `path`, if it is the one that a number typed there gets. A name that the
 * designer chose is none, and neither is that of another field, to which this one is tied.
 */
export function ownName(file: FileSheet, path: EntryPath, field: Field): string | undefined {
  const name = readAt(file, path);
  if (typeof name !== 'string') return undefined;
  if (name === field.name) return name;
  const isNumbered = name.startsWith(field.name) && /^_\d+$/.test(name.slice(field.name.length));
  return isNumbered && !fieldsOf(file).some((f) => f.field.name === name) ? name : undefined;
}

/** The words for each value whose name comes from its field, such as "gm/ID of M1" for `gm_id_M1`. The
 *  designer typed only its number, so the screen shows these words in place of the name. */
export function fieldWords(file: FileSheet): Map<string, string> {
  const words = new Map<string, string>();
  for (const { path, field } of fieldsOf(file)) {
    const [list, i, key, param] = path;
    const name = ownName(file, path, field);
    if (name === undefined || words.has(name)) continue;
    if (list === 'imposed' || list === 'required') {
      words.set(name, list === 'imposed' ? nodeVoltageName(String(i)) : String(i));
    } else if (list === 'transistors' || list === 'blocks') {
      const of = String(at(file, [list, i, 'name']));
      const width = key === 'W' ? widthFrom(at(file, path)) : undefined;
      words.set(
        name,
        width
          ? `width ratio of ${of} to ${width.of}`
          : lineText(placeLine({ sheet: '', list, name: of, key: String(param ?? key) })),
      );
    }
  }
  return words;
}

/** Whether `path` leads to the drain voltage that a simplification types. */
export const isDrainHeld = (path: EntryPath): boolean =>
  path[path.length - 3] === 'simplifications' && path[path.length - 1] === 'vds';

/** The unit of a number that has no name of its own, or undefined for a key that holds no number. */
export function unitsOfNumber(file: FileSheet, path: EntryPath): UnitOf | undefined {
  const key = path[path.length - 1];
  if (path[path.length - 2] === 'headroom' && key === 'min') return { unit: 'V' };
  if (isDrainHeld(path)) return { unit: 'V' };
  if (path[0] === 'checks' && key === 'tolPct') return {};
  const isEnd = path.length === 4 && ['range', 'operatingRange'].includes(String(path[2]));
  if (path[0] !== 'params' || !(isEnd || path[2] === 'value')) return undefined;
  return unitsIn(at(file, path.slice(0, 2)));
}

// ---------------------------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------------------------

/** The sheet with the equation `name = expr` in place of the value or the equation `name`. */
export function withEquation(file: FileSheet, name: string, expr: string): FileSheet {
  const definition = entryOf(file, 'value', name);
  if (definition?.[0] === 'equations') return withEntry(file, [...definition, 'expr'], expr);
  const { label, unit, note } = (definition ? at(file, definition) : {}) as Partial<FileParam>;
  const equation = stated(Object.entries({ name, label, expr, unit, note }));
  return appended(
    definition ? withEntry(file, definition, undefined) : file,
    'equations',
    equation as unknown as FileEquation,
  );
}

/** The equation with another expression. A unit that says the scale of the old one goes with it. */
export function withExpression(file: FileSheet, path: EntryPath, expr: string): FileSheet {
  const present = at(file, path) as FileEquation;
  const next = withEntry(file, [...path, 'expr'], expr);
  const { unit } = unitsIn(present);
  if (scaleOfUnit(unit) === 'plain') return next;
  const results = resultsOf(file);
  const scale = (x: unknown): Scale | undefined =>
    scaleOf(String(x), (name) => results(name).scale);
  return scale(present.expr) === unit && scale(expr) !== unit
    ? withEntry(next, [...path, 'unit'], undefined)
    : next;
}
