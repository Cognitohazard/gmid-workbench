// A finding as fields: each number stands alone, with its name above it. A screen draws them in a row, and a script
// reads the same ones. Pure; zero DOM.

import { UNIT_SPACE } from '../units';
import { t, type Line } from './line';
import type { CheckOp } from './types';

/** A value that says where a finding was read. */
export interface Place {
  readonly name: Line;
  readonly value: string;
  /** Another quantity that is the same there, such as `this W`. */
  readonly beside?: Line;
}

/** Such places as a line has them: `V(tail) = 0 V`. */
export const placesLine = (places: readonly Place[]): Line =>
  places.flatMap(({ name, value, beside }, k) => [
    ...(k ? t`, ` : []),
    ...t`${name} = ${value}${beside ? t` and ${beside}` : ''}`,
  ]);

/** A finding as values, for a reader that shows it in one line (briefLine) or as fields (fieldsOf): what has the value,
 *  the value, its limit and the difference of the two. */
export interface Brief {
  readonly name: Line;
  /** The value, or in a few words that there is none, such as `carries no current`. */
  readonly value: string;
  readonly limit?: string;
  /** What the limit is, such as `the lowest it can take`. Absent where the name of the finding says it. */
  readonly limitIs?: string;
  /** The words above the limit where it stands in a field, such as `current out of it`. Absent where they are those of
   *  `limitIs`, and where the finding needs the limit. */
  readonly limitName?: string;
  /** For a requirement: its sign, such as `≥`, and whether it only advises. */
  readonly required?: { readonly sign: string; readonly isAdvisory: boolean };
  /** Absent for a typed value, which can be off to both sides, and against a limit of zero, of which no
   *  percentage can be taken. */
  readonly difference?: string | undefined;
  /** The error of the tables, where the value misses its limit by less than it. */
  readonly error?: string;
  /** Where the value was read, such as `V(tail) = 0 V`. */
  readonly at?: readonly Place[];
  /** The part of a searched range that needs such a value, such as `V(out) below 1.08 V`. A bar of that range says it
   *  too. */
  readonly with?: Place;
  /** For a value of a transistor or of a block: the path of the transistor or of the value, and the name for its row. */
  readonly row?: { readonly device: string; readonly name: Line };
}

/** The sign of a requirement as a reader sees it. */
export const SIGNS: Readonly<Record<CheckOp, string>> = { '>=': '≥', '<=': '≤', '==': '=' };

/** Such values as one line of text: "GBW 8.484 MHz / 100 MHz −92 %". No line break parts the numbers. */
export const briefLine = (b: Brief): Line => {
  const { name, value, limit, limitIs, difference, error, at } = b;
  const against = [
    limit && `/${UNIT_SPACE}${limit}`,
    limit && difference,
    error && `±${UNIT_SPACE}${error}`,
  ]
    .map((part) => (part ? `${UNIT_SPACE}${part}` : ''))
    .join('');
  const of = limitIs ? `, ${limitIs}` : '';
  const part = b.with && t`, with ${b.with.name} ${b.with.value}`;
  return t`${name} ${value}${against}${of}${at?.length ? t` at ${placesLine(at)}` : []}${part ?? []}`;
};

/** One number, name or reason, with the words above it. */
export interface Field {
  /** Absent where the value says it all, such as `widen its range`. */
  readonly name?: Line;
  readonly value: Line;
  /** The value that misses its limit, or that the tool does not know. A screen marks it. */
  readonly isMiss?: true;
  /** How far the value is from its limit, and the error of the tables where it is larger than that. */
  readonly difference?: string;
  readonly error?: string;
  /** What an app can do for the designer where the field asks for it. */
  readonly action?: 'load' | 'simulate' | 'feedback';
}

/** Words that a reader shows as one line of text or as fields. */
export interface Worded {
  readonly line: Line;
  readonly fields: readonly Field[];
}

/** One step of what to change, or one part of a clause: "load a table to V_DS = 2.88 V". */
export interface Step extends Omit<Field, 'name'> {
  /** What joins it to the one before it. */
  readonly after?: ', or' | ' or' | ' and' | ',' | ', but';
  readonly name?: Line;
  /** What stands between the name and the value in the line. */
  readonly is?: string;
  /** The value as the line has it, where the field needs fewer words. */
  readonly said?: Line;
}

const words = (text: string): Line => (text ? [{ kind: 'text', text }] : []);

/** Such steps as one clause and as fields. */
export const stepsSaid = (steps: readonly Step[]): Worded => ({
  line: steps.flatMap(({ after = '', name = [], is = ' ', value, said = value }) => [
    ...words(after && `${after} `),
    ...name,
    ...(name.length ? words(is) : []),
    ...said,
  ]),
  fields: steps.map(({ after = '', name = [], is: _is, said: _said, ...field }) => {
    // A clause with `but` stands alone in its field.
    const join = after === ', but' ? '' : after.replace(',', '').trim();
    const own = [...words(name.length && join ? `${join} ` : join), ...name];
    return { ...field, ...(own.length ? { name: own } : {}) };
  }),
});

/** The values of a finding as fields. The value that misses is the marked one. A requirement stands before it, with its
 *  limit, because the designer asked for that. */
export function fieldsOf(brief: Brief): Field[] {
  const {
    name,
    value,
    limit,
    limitIs,
    limitName,
    required,
    difference,
    error,
    at,
    with: part,
  } = brief;
  const own = {
    value: words(value),
    isMiss: true,
    ...(difference === undefined ? {} : { difference }),
    ...(error === undefined ? {} : { error }),
  } as const;
  const above = limitName ?? limitIs?.replace(/^the /, '') ?? 'needs';
  return [
    ...(required
      ? [
          {
            name: words(required.isAdvisory ? 'advisory target missed' : 'target missed'),
            value: [...name, ...words(` ${required.sign} ${limit}`)],
          },
          { name: words('calculated'), ...own },
        ]
      : [
          { name, ...own },
          ...(limit === undefined ? [] : [{ name: words(above), value: words(limit) }]),
        ]),
    ...(at ?? []).map(({ name: of, value: x, beside }) => ({
      name: [...words('at '), ...(beside ? [...beside, ...words(' and ')] : []), ...of],
      value: words(x),
    })),
    ...(part ? [{ name: [...words('with '), ...part.name], value: words(part.value) }] : []),
  ];
}
