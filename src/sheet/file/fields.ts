// The fields of a sheet: which typed number stands in which field, the unit and the scale of a result,
// and what a file is with another number, expression or limit in a field.
//
// A field has the path of its key in the file, such as ['transistors', 2, 'gm_id'].
//
// Pure; zero DOM.

import { nodeVoltageName } from '../../expr';
import { namespaceUnit } from '../../namespace';
import { lineText, placeLine } from '../describe';
import { FINGER } from '../lines';
import { IDENTIFIER, isObject, splitProvide } from '../types';
import {
  appended,
  at,
  entryOf,
  keysOf,
  listOf,
  namesIn,
  readsOf,
  sheetOf,
  stated,
  withEntry,
  withRenamed,
} from './entries';
import {
  QUANTITIES,
  type FileBlock,
  type FileCheck,
  type FileChoice,
  type FileElement,
  type FileEquation,
  type FileParam,
  type FileSheet,
  type FileSpec,
} from './form';
import { nodeOfVoltage, nodeRead, withJoinedNames } from './names';
import { rescaled, scaleOf, scaleOfUnit, type Scale } from './scale';
import type { EntryPath } from './text';
import {
  componentField,
  factorField,
  freeName,
  limitField,
  namedValue,
  nodeField,
  quantityField,
  type Field,
  type Refused,
  type TypedNumber,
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
    const sheet = sheetOf(file, entry as Partial<FileBlock>);
    const param = sheet && listOf(sheet, 'params').find((p) => p.name === name);
    return { ...quantityField(String(entry.name), String(name)), ...unitsIn(param) };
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
    return limitField(String(lhs), op, resultsOf(file)(lhs).units);
  }
  return undefined;
}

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

/** The sheet without the typed number `name`, if nothing reads it any more. */
export function withoutUnread(file: FileSheet, name: string | undefined): FileSheet {
  const definition = entryOf(file, 'value', name);
  return definition && readsOf(file, name!) === 0 ? withEntry(file, definition, undefined) : file;
}

/** What a designer typed in the field of a number: the number, `find`, or nothing. */
export type TypedValue = Pick<TypedNumber, 'units'> & Pick<FileChoice, 'value'>;

/** The sheet with a value of its own in the field at `path`. Without `value` it is empty. */
export function withNamed(
  file: FileSheet,
  path: EntryPath,
  field: Field,
  { value, units }: TypedValue = {},
): FileSheet {
  const definition = entryOf(file, 'value', ownName(file, path, field));
  const { label, note } = (definition ? at(file, definition) : {}) as Partial<FileParam>;
  const rest = definition ? withEntry(file, definition, undefined) : file;
  const taken = new Set(namesIn(rest, 'value').map(String));
  const named = namedValue({ ...field, ...units }, value, taken);
  const entry = stated(Object.entries({ ...named, label, note })) as unknown as FileParam;
  return withEntry(appended(rest, 'params', entry), path, named.name);
}

/** The sheet with each typed number in `names` under the name of the first field that still reads it, so
 *  `L_M1` is `L_M2` once M1 is gone. */
export function withFieldNames(file: FileSheet, names: readonly (string | undefined)[]): FileSheet {
  const taken = new Set(namesIn(file, 'value').map(String));
  const to = new Map<string, string>();
  const fields = fieldsOf(file);
  for (const name of names) {
    const reader = fields.find(({ path }) => name !== undefined && readAt(file, path) === name);
    if (!reader || reader.field.name === name || !entryOf(file, 'value', name)) continue;
    to.set(name!, freeName(reader.field.name, taken));
    taken.add(to.get(name!)!);
  }
  return withRenamed(file, { value: to });
}

/** The value with another number, with `find`, or empty. */
export const withNumber = (param: FileParam, { value, units }: TypedValue): FileParam =>
  stated(Object.entries({ ...param, ...units, value })) as unknown as FileParam;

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
// Expressions and limits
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

/** The numbers of a value on another scale, or undefined where one of them has no number there. */
function onScale(param: FileParam, from: string, to: string): FileParam | undefined {
  const { value, operatingRange, ...rest } = param as Partial<FileSpec>;
  const numbers = [value, operatingRange?.min, operatingRange?.max].map((x) =>
    typeof x === 'number' ? rescaled(x, from, to) : x,
  );
  if (numbers.some((x) => x !== undefined && !Number.isFinite(x))) return undefined;
  const [is, min, max] = numbers;
  const units: UnitOf =
    from === 'dB' ? { unit: to, displayUnit: 'dB' } : { unit: to, displayUnit: undefined };
  return stated(
    Object.entries({
      ...rest,
      ...units,
      value: is,
      operatingRange: operatingRange && stated(Object.entries({ min, max })),
    }),
  ) as unknown as FileParam;
}

/**
 * The sheet after a change, with each typed limit on the scale of its result, or why a limit has no
 * number there. A designer can type `T0 >= 45 dB` before `T0 = dB(x)`, or make a ratio of T0 later. The
 * limit is 45 dB each time. A limit that the designer named stays, and so do an expression and a limit
 * that something else reads, because its number would change there too.
 */
export function withLimits(before: FileSheet, after: FileSheet): FileSheet | Refused {
  const was = resultsOf(before);
  const is = resultsOf(after);
  let next = after;
  for (const [i, { lhs }] of listOf(after, 'checks').entries()) {
    const old = was(lhs);
    const { units, scale } = is(lhs);
    if (scale === undefined || scale === old.scale) continue;
    const path = ['checks', i, 'rhs'];
    const field = fieldAt(after, path);
    const name = field && ownName(after, path, field);
    const place = entryOf(after, 'value', name);
    if (place?.[0] !== 'params' || readsOf(after, name!) > 1) continue;
    const limit = at(next, place) as FileParam;
    if (typeof limit.value === 'string') continue;
    // A limit without a unit was typed for the result as it was.
    const from = unitsIn(limit).unit ?? (old.scale && (old.units.unit ?? '1'));
    const to = scale === 'plain' ? (units.unit ?? 'V/V') : scale;
    if (from === undefined || rescaled(1, from, to) === undefined) continue;
    const other = onScale(limit, from, to);
    if (!other)
      return { refused: `The limit of ${String(lhs)} has no value in ${to}. Change it first.` };
    next = withEntry(next, place, other);
  }
  return next;
}
