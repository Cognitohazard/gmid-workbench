// The value of an expression in a SPICE file, from the parameters that it can see. The expression
// engine of the core calculates it, after numbers with suffixes are written out.

import { createEngine } from '../expr';
import { spiceNumberOf } from './text';
import type { Definition } from './types';

/** The parameters that a line can see: its own subcircuit's, then those of the call that opened it,
 *  up to the top level. */
export interface Frame {
  params: Map<string, Given>;
  up?: Frame;
}
/** A parameter: its text, and the frame that the names in it are read in. */
interface Given {
  text: string;
  frame: Frame;
  /** What stands for its value where simulators do not agree on it, such as `w of X1`. */
  unsure?: string;
}

/** What an expression reads: see CircuitValue. */
export interface Reading {
  text: string;
  value?: number;
  /** The names that have no value. */
  missing: string[];
  /** Present where the value depends on a parameter that simulators read in different ways. */
  unsure?: true;
}

/** The frame of the top level, or of a subcircuit that is opened by itself from the top level. */
export function frameOf(def: Definition, up?: Frame): Frame {
  const frame: Frame = { params: new Map(), ...(up ? { up } : {}) };
  for (const [name, text] of def.params) frame.params.set(name, { text, frame });
  return frame;
}

/**
 * The frame of a subcircuit that the call `path` opens in the frame `up`, with the values that the
 * call gives, and the names of those that have no certain value.
 *
 * A name in such a value belongs to the caller. ngspice reads it in the called subcircuit where that
 * has a parameter of the same name, except in `w={w}`. Where the two readings differ, the parameter
 * has no value.
 */
export function calledFrame(
  def: Definition,
  up: Frame,
  call: ReadonlyMap<string, string>,
  path: string,
): { frame: Frame; unsure: string[] } {
  const frame = frameOf(def, up);
  const inside = frameOf(def, up);
  const given = [...call].filter(([name]) => def.params.has(name));
  for (const [name, text] of given) {
    frame.params.set(name, { text, frame: up });
    inside.params.set(name, { text, frame: inside });
  }
  const unsure = given.flatMap(([name, text]) => {
    const a = reading(text, up);
    const b = reading(name, inside);
    return a.value === b.value && (a.value !== undefined || a.text === b.text) ? [] : [name];
  });
  for (const name of unsure) frame.params.get(name)!.unsure = `${name} of ${path}`;
  return { frame, unsure };
}

/** The parameter `name` that a frame can see. One of `busy`, which is being read, does not see
 *  itself: `w={w}` reads the `w` of the frame around it. */
export function lookUp(
  name: string,
  frame: Frame,
  busy: ReadonlySet<Given> = new Set(),
): Given | undefined {
  for (let f: Frame | undefined = frame; f; f = f.up) {
    const hit = f.params.get(name.toLowerCase());
    if (hit && !busy.has(hit)) return hit;
  }
  return undefined;
}

/** No constants: a name such as `k` or `q` that the file does not define has no value here. */
const engine = createEngine({});

const NUMBERS = /(?<![\w.$])(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:[a-z_]\w*)?/g;
const NAMES = /(?<![\w.$])[a-z_$][\w$]*/g;

/** What `!` of SPICE applies to: a name, a call or brackets, with one more level of brackets inside. */
const NEGATED = /!\s*((?:[a-z_$][\w$]*\s*)?\((?:[^()]|\([^()]*\))*\)|[a-z_$][\w$]*)/g;

/** An expression of SPICE in the words of the engine, where `||` means in parallel. SPICE calculates
 *  `!a > b` as (!a) > b, and its `log` is the natural logarithm. */
const inEngineWords = (s: string): string =>
  s
    .replace(NEGATED, '(not $1)')
    .replace(/\|\|/g, ' or ')
    .replace(/&&/g, ' and ')
    .replace(/(?<![\w.$])log\s*\(/g, 'ln(');

/** An expression without the braces or quotation marks around it. */
const unwrapped = (s: string): string =>
  /^(?:\{(.*)\}|'(.*)'|"(.*)")$/
    .exec(s)
    ?.slice(1)
    .find((x) => x !== undefined) ?? s;

/**
 * Read an expression in a frame. It has no value where a name has none, or where the engine and SPICE
 * could read it in different ways: a function that the engine does not have, and a power, whose
 * order of evaluation differs.
 */
export function reading(src: string, frame: Frame, busy: ReadonlySet<Given> = new Set()): Reading {
  const inner = unwrapped(src.trim()).trim().toLowerCase();
  const plain = spiceNumberOf(inner);
  if (plain !== undefined) return { text: src, value: plain, missing: [] };

  const seen = new Map<string, Reading>();
  const readName = (name: string): Reading => {
    const hit = seen.get(name);
    if (hit) return hit;
    const given = lookUp(name, frame, busy);
    const r: Reading = !given
      ? { text: name, missing: [name] }
      : given.unsure !== undefined
        ? { text: given.unsure, missing: [], unsure: true }
        : reading(given.text, given.frame, new Set([...busy, given]));
    seen.set(name, r);
    return r;
  };

  let value: number | undefined;
  try {
    if (/\^|\*\*/.test(inner)) throw new TypeError('a power');
    const numbers = inner.replace(NUMBERS, (n) => {
      const v = spiceNumberOf(n);
      if (v === undefined) throw new TypeError(`not a number: ${n}`);
      return `(${v})`;
    });
    const compiled = engine.compile(inEngineWords(numbers));
    if (compiled.names.map(readName).every((r) => r.value !== undefined)) {
      const v = compiled.eval({ resolve: (n) => readName(n).value });
      if (typeof v === 'number' && Number.isFinite(v)) value = v;
    }
  } catch {
    // The expression has no value; its text says what it is.
  }
  if (value !== undefined) return { text: src, value, missing: [] };
  const text = inner.replace(NAMES, (n) => {
    const r = seen.get(n);
    if (!r) return n;
    if (r.value !== undefined) return String(r.value);
    return n === inner || /^\w+$/.test(r.text) ? r.text : `(${r.text})`;
  });
  const read = [...seen.values()];
  return {
    text,
    missing: [...new Set(read.flatMap((r) => r.missing))],
    ...(read.some((r) => r.unsure) ? { unsure: true } : {}),
  };
}
