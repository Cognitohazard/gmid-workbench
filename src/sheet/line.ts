// A line of text as segments: plain text, a name from the sheet, or an expression from the sheet. The panel sets names
// and expressions in code font, and `lineText` gives the plain string that a script or a test reads. The checks of the
// message standard read the text segments only, and a name or an expression counts as one word. Pure; zero DOM.

import type { ItemRef } from './states';
import { addressOf, withAddresses } from './types';

/** One piece of a line: the engine's own words, a name the sheet writes, or an expression the
 *  sheet writes. */
export interface Segment {
  /** `value`: a value as the sheet writes it (a number, a word, a reference), set apart from the
   *  words of the sentence. `equation`: an expression of the calculation, and `symbol`: that of a quantity, such
   *  as `V_GS`. A screen can typeset both. */
  readonly kind: 'text' | 'name' | 'expr' | 'value' | 'equation' | 'symbol';
  readonly text: string;
  /** For a name that names an item of the result: that item, so a reader can link to it. */
  readonly ref?: ItemRef;
}

/** A detail line, as segments. */
export type Line = readonly Segment[];

/** A name from the sheet, as a segment. A number of a design has its address in place of a name. */
export const nm = (text: string, ref?: ItemRef): Segment => ({
  kind: 'name',
  text: addressOf(text),
  ...(ref ? { ref } : {}),
});
/** An expression from the sheet, as a segment. */
export const ex = (text: string): Segment => ({ kind: 'expr', text: withAddresses(text.trim()) });
/** The symbol of a quantity, as a segment. */
export const sym = (text: string): Segment => ({ kind: 'symbol', text });

type Part = string | Segment | Line;

const isSegment = (p: Part): p is Segment => typeof p === 'object' && !Array.isArray(p);

/** Builds a line: the template's own text is text, an interpolated string is text, and a segment
 *  or a line is spliced in as it is. Neighbouring text segments are joined. */
export function t(strings: TemplateStringsArray, ...parts: Part[]): Line {
  const out: Segment[] = [];
  const push = (s: Segment): void => {
    if (!s.text) return;
    const last = out[out.length - 1];
    if (s.kind === 'text' && last?.kind === 'text')
      out[out.length - 1] = { kind: 'text', text: last.text + s.text };
    else out.push(s);
  };
  strings.forEach((str, k) => {
    push({ kind: 'text', text: str });
    if (k < parts.length) {
      const p = parts[k] as Part | undefined | null;
      // A part the data left out (a word looked up for a value no table lists) adds nothing,
      // rather than stopping the text.
      if (p === undefined || p === null) return;
      if (typeof p === 'string') push({ kind: 'text', text: p });
      else if (isSegment(p)) push(p);
      else p.forEach(push);
    }
  });
  return out;
}

/** The plain string of a line, for a script, a log or a test. */
export const lineText = (line: Line): string => line.map((s) => s.text).join('');

/** Lines joined as a list reads: "a, b and c". */
export const andLines = (ls: readonly Line[]): Line =>
  ls.reduce<Line>(
    (acc, l, k) => (k === 0 ? l : t`${acc}${k === ls.length - 1 ? ' and ' : ', '}${l}`),
    [],
  );

/** The first letter of a sentence made capital where the engine's own word opens it ("Transistor in",
 *  "The device"); a name from the sheet keeps the case the sheet writes it in. */
export const upperFirst = (l: Line): Line =>
  l[0]?.kind === 'text' && /^(the|transistor|block|neither|no|more) /.test(l[0].text)
    ? capitalized(l)
    : l;

/** A line with its first letter a capital, whatever the word. A name that opens it stays as it is
 *  written. */
export const capitalized = (l: Line): Line => {
  const [first, ...rest] = l;
  return first?.kind === 'text'
    ? [{ kind: 'text', text: first.text.charAt(0).toUpperCase() + first.text.slice(1) }, ...rest]
    : l;
};

/** A line as a clause after a name: its first word in lower case where it opens with plain text; a name keeps
 *  its case. */
export const lowerFirst = (l: Line): Line => {
  const [first, ...rest] = l;
  // An abbreviation and a symbol keep their capital, as in "KCL has no solution" and "W of M1".
  if (first?.kind !== 'text' || !/^(A |[A-Z][a-z])/.test(first.text)) return l;
  return [
    { kind: 'text', text: first.text.charAt(0).toLowerCase() + first.text.slice(1) },
    ...rest,
  ];
};

/** A sentence as a part of a line: "Raise V(vinp)." reads "raise V(vinp)". */
export function clauseOf(sentence: Line): Line {
  const line = lowerFirst(sentence);
  const last = line[line.length - 1];
  return last?.kind === 'text'
    ? [...line.slice(0, -1), { ...last, text: last.text.replace(/\.$/, '') }]
    : line;
}

export const orLines = (of: readonly Line[]): Line => of.reduce((a, b) => t`${a} or ${b}`);

/** The same for typed quantities of the block that `ref` is about, where a larger value of each makes a V_GS smaller. */
