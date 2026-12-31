// A finding as fields: each number stands alone, with its name above it. A screen draws them in a row, and a script
// reads the same ones. Pure; zero DOM.

import type { Brief, Line } from './describe';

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
    const join = after.replace(',', '').trim();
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
