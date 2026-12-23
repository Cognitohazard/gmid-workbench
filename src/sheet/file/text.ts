// A sheet file as text: its value, and the place of each entry in it. A finding can then point at
// the line that it is about, also in a file that is not valid JSON. JSON.parse gives no places, and
// it drops the first of two equal keys without a word.
//
// Pure; zero DOM.

/** The way from the top of a file to one entry of it, or to one key of an entry. */
export type EntryPath = readonly (string | number)[];

/** A part of a text: from `from` up to `to`, starting on line `line`, which counts from 1. */
export interface TextPlace {
  readonly from: number;
  readonly to: number;
  readonly line: number;
}

/** One value of the text. A value under a key starts at the key. */
interface TextNode {
  readonly from: number;
  readonly to: number;
  readonly value: unknown;
  readonly under?: ReadonlyMap<string | number, TextNode>;
}

export interface ParsedText {
  readonly value: unknown;
  /** The keys that an object holds twice. The value has the last one, as JSON.parse does. */
  readonly twice: readonly EntryPath[];
  /** The place of an entry. Where the text holds only a part of the way to it, this is the place of
   *  the last entry on that way, so a key that is missing leads to the entry that needs it. */
  readonly placeOf: (path: EntryPath) => TextPlace;
}

/** Why a text is not JSON, and where it stops being JSON. */
export interface TextProblem {
  readonly problem: string;
  readonly at: TextPlace;
}

/** How deep lists and objects may stand in one another. A sheet needs far less, and a deeper file
 *  would end the reading with an overflow. */
const MAX_DEPTH = 200;

const BLANK = /[ \t\n\r]*/y;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const STRING = /"[^"\\\u0000-\u001f]*(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})[^"\\\u0000-\u001f]*)*"/y;
const WORD = /true|false|null/y;

class Stop extends Error {
  constructor(
    readonly why: string,
    readonly at: number,
  ) {
    super(why);
  }
}

const placeAt = (text: string, from: number, to: number): TextPlace => ({
  from,
  to,
  line: text.slice(0, from).split('\n').length,
});

export function parseText(text: string): ParsedText | TextProblem {
  const twice: EntryPath[] = [];
  let at = 0;

  const match = (re: RegExp): string | undefined => {
    re.lastIndex = at;
    const found = re.exec(text)?.[0];
    if (found !== undefined) at += found.length;
    return found;
  };
  const next = (): string | undefined => {
    match(BLANK);
    return text[at];
  };
  /** Reads what stands between two brackets, one after the other with commas. */
  const between = (close: string, one: () => void): void => {
    at++;
    if (next() !== close)
      for (;;) {
        one();
        const then = next();
        if (then === close) break;
        if (then !== ',') throw new Stop(`A comma or ${close} is missing.`, at);
        at++;
      }
    at++;
  };

  const read = (path: EntryPath): TextNode => {
    const open = next();
    const from = at;
    if (path.length > MAX_DEPTH) throw new Stop('The entries stand too deep in one another.', at);
    const under = new Map<string | number, TextNode>();
    if (open === '[') {
      const items: unknown[] = [];
      between(']', () => {
        const item = read([...path, items.length]);
        under.set(items.length, item);
        items.push(item.value);
      });
      return { from, to: at, value: items, under };
    }
    if (open === '{') {
      between('}', () => {
        next();
        const start = at;
        const key = match(STRING);
        if (key === undefined) throw new Stop('A key in quotation marks is missing.', at);
        const name = JSON.parse(key) as string;
        if (next() !== ':') throw new Stop('A colon is missing after the key.', at);
        at++;
        const here = [...path, name];
        if (under.has(name)) twice.push(here);
        under.set(name, { ...read(here), from: start });
      });
      const value = Object.fromEntries([...under].map(([k, node]) => [k, node.value]));
      return { from, to: at, value, under };
    }
    const token = match(STRING) ?? match(NUMBER) ?? match(WORD);
    if (token === undefined)
      throw new Stop(open === undefined ? 'The text ends too early.' : 'A value is missing.', at);
    const value: unknown = JSON.parse(token);
    if (value === Infinity || value === -Infinity) throw new Stop('The number is too large.', from);
    return { from, to: at, value };
  };

  try {
    const root = read([]);
    if (next() !== undefined) throw new Stop('The text goes on after the end of the sheet.', at);
    const placeOf = (path: EntryPath): TextPlace => {
      let node = root;
      for (const step of path) {
        const below = node.under?.get(step);
        if (!below) break;
        node = below;
      }
      return placeAt(text, node.from, node.to);
    };
    return { value: root.value, twice, placeOf };
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return { problem: e.why, at: placeAt(text, e.at, e.at) };
  }
}
