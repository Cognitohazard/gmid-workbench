// The requirements of a sheet with its design, as the Design tab shows them: what each one limits, its sign, its limit
// and how far a result can be from an exact one. It is data, as the other rows are (`filerows.ts`).

import { SIGNS, TOL_PCT_DEFAULT, sheetFile, toleranceText, type CheckOp } from '@gmid/mostab-core';
import { unitText } from './eng';
import { idOf, numberText, type FieldView, type Fields } from './filefields';
import { escapeHtml, qLabel } from './labels';
import { toleranceList, type SumList } from './sumlist';

const { at, entryOf, fieldAt, listOf, ownName } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;

export interface RequirementRow {
  readonly path: Path;
  readonly nameHtml: string;
  readonly op: string;
  readonly field: FieldView;
  /** What the list of its sign has: the sign in the file, and the limit as a button has it. Absent where the
   *  requirement has only one sign, as the headroom. */
  readonly sign?: { readonly op: CheckOp; readonly limit: string };
  /** How far the result can be from the limit of a `=`. */
  readonly tolerance?: ToleranceView;
  /** The result that it limits, as an expression. */
  readonly of: string;
  /** The line that states it, such as "T0 >= 45 dB". Absent for what the design must reach exactly. */
  readonly line?: string;
  /** Whether that line has a mistake. */
  readonly isWrong: boolean;
  /** The id of the row that gives the result, which the name leads to. */
  readonly givenBy?: string;
  readonly waitsFor: readonly string[];
  /** Absent for what the design must reach exactly, which is never advisory. */
  readonly kind?: { readonly path: Path; readonly isCritical: boolean };
}

/** The ± field of a `=`. */
export interface ToleranceView {
  readonly field: FieldView;
  /** The tolerance that counts while the field is empty. */
  readonly hint: string;
  /** Whether the sheet or the design states it. */
  readonly isStated: boolean;
  /** What its ± opens. Absent for a limit of 0, because a percentage of 0 has no size. */
  readonly list?: SumList;
}

/** What each sign means, in the order of its list. */
export const SIGN_WORDS = {
  '>=': 'at least',
  '<=': 'at most',
  '==': 'equal, within a tolerance',
} as const satisfies Record<CheckOp, string>;
const isSign = (op: string): op is CheckOp => Object.hasOwn(SIGN_WORDS, op);
/** The signs that a missed `=` can have in its place. */
export const INSTEAD = ['>=', '<='] as const;

/** What a requirement limits, by its name or as the expression that it is. */
export const limitedHtml = (lhs: string): string =>
  /^[\w.]+$/.test(lhs) ? qLabel(sheetFile.withJoinedNames(lhs)) : escapeHtml(lhs);

/** The name of a requirement: its label, or else what it limits. */
export const requirementHtml = ({ label, lhs }: Partial<sheetFile.FileCheck>): string =>
  escapeHtml(String(label ?? '')) || limitedHtml(String(lhs));

/** A limit as a line states it: a number with its unit, a name or an expression. */
function limitText(file: FileSheet, fields: Fields, path: Path): string {
  const said = at(file, path);
  const field = fieldAt(file, path);
  const isOwn = field !== undefined && ownName(file, path, field) !== undefined;
  const definition = isOwn ? entryOf(file, 'value', said) : undefined;
  const entry = definition && at(file, definition);
  const limit = entry ? (at(entry, ['value']) ?? at(entry, ['expr'])) : said;
  return typeof limit === 'number'
    ? numberText(limit, fields.unitsAt(path, entry), unitText)
    : String(limit ?? '');
}

/** The ± field of the `==` at `path`. */
function toleranceOf(
  pair: sheetFile.Pair,
  file: FileSheet,
  fields: Fields,
  path: Path,
  limitView: FieldView,
): ToleranceView {
  const ofSheet = at(pair.sheet, [...path, 'tolPct']);
  const limit = at(file, [...path, 'rhs']);
  const named = entryOf(file, 'value', limit);
  const number = named ? at(file, [...named, 'value']) : limit;
  const field = fields.toleranceAt(path, `± of ${limitView.labelHtml}`);
  const tolPct = Number(at(file, [...path, 'tolPct']) ?? TOL_PCT_DEFAULT);
  return {
    field,
    hint: toleranceText(typeof ofSheet === 'number' ? ofSheet : TOL_PCT_DEFAULT),
    isStated: ofSheet !== undefined || field.text !== '',
    ...(number === 0 ? {} : { list: toleranceList(limitView, tolPct, number) }),
  };
}

/** The requirements of the sheet. The headroom of the transistors comes last. */
export function requirementRows(
  pair: sheetFile.Pair,
  file: FileSheet,
  fields: Fields,
  reader: sheetFile.LineReader,
  equations: readonly { readonly id: string; readonly name: string }[],
): RequirementRow[] {
  const resultOf = (lhs: string): Pick<RequirementRow, 'of' | 'givenBy' | 'waitsFor'> => {
    const definition = entryOf(file, 'value', lhs);
    // A value without a field elsewhere has one under the equations.
    const value = definition?.[0] === 'params' ? [...definition, 'value'] : undefined;
    return {
      of: lhs,
      givenBy:
        equations.find((row) => row.name === lhs)?.id ??
        (value && (fields.at(value)?.id ?? idOf(value))),
      waitsFor: reader.waitsFor(lhs),
    };
  };
  const stated = (
    lhs: string,
    op: string,
    limit: Path,
    within = '',
  ): { line: string; isWrong: boolean } => {
    const sides = `${lhs} ${op} ${limitText(file, fields, limit)}`.trimEnd();
    const line = within ? `${sides} ± ${within}` : sides;
    return { line, isWrong: reader.mistakeIn(line, 'requirement') !== undefined };
  };
  const headroom = (path: Path, name: string, nameHtml: string): RequirementRow[] =>
    at(file, path) === undefined
      ? []
      : [
          {
            path,
            nameHtml,
            op: '≥',
            field: fields.add([...path, 'min'], nameHtml),
            of: name,
            ...stated(name, '>=', [...path, 'min']),
            waitsFor: [],
            kind: kindOf(file, path),
          },
        ];
  return [
    ...Object.keys(file.required ?? {}).flatMap((lhs): RequirementRow[] =>
      sheetFile.nodeOfVoltage(lhs)
        ? []
        : [
            {
              path: ['required', lhs],
              nameHtml: limitedHtml(lhs),
              op: '=',
              field: fields.add(['required', lhs], limitedHtml(lhs)),
              ...resultOf(lhs),
              isWrong: false,
            },
          ],
    ),
    ...listOf(file, 'checks').map((check, i): RequirementRow => {
      const path = ['checks', i];
      const limit = [...path, 'rhs'];
      const [lhs, op] = [String(check.lhs), String(check.op)];
      const nameHtml = requirementHtml(check);
      const field = fields.add(limit, nameHtml);
      const isEqual = op === '==';
      const tolerance = isEqual ? toleranceOf(pair, file, fields, path, field) : undefined;
      return {
        path,
        nameHtml,
        op: isSign(op) ? SIGNS[op] : op,
        field,
        ...(isSign(op) ? { sign: { op, limit: field.number ?? field.text } } : {}),
        ...(tolerance ? { tolerance } : {}),
        ...resultOf(lhs),
        ...stated(lhs, isEqual ? '=' : op, limit, tolerance?.field.text),
        kind: kindOf(file, path),
      };
    }),
    ...headroom(['headroom'], 'headroom', 'headroom'),
    ...listOf(file, 'transistors').flatMap(({ name }, i) =>
      headroom(
        ['transistors', i, 'headroom'],
        `${String(name)}.headroom`,
        `headroom of ${escapeHtml(String(name))}`,
      ),
    ),
  ];
}

const kindOf = (file: FileSheet, path: Path): RequirementRow['kind'] => ({
  path: [...path, 'kind'],
  isCritical: at(file, [...path, 'kind']) !== 'advisory',
});
