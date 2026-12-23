// The value of an expression in a SPICE file, from the parameters that it can see. The expression
// engine of the core calculates it, after numbers with suffixes are written out.

import { createEngine } from '../expr';
import { spiceNumberOf } from './text';
import type { Definition } from './types';

/** The parameters that a line can see: its own subcircuit's, then those of the call that opened it,
 *  up to the top level. Each keeps its text and the frame that text is read in. */
export interface Frame {
  params: Map<string, Given>;
  up?: Frame;
}
interface Given {
  text: string;
  frame: Frame;
}

/** What an expression reads: see CircuitValue. `missing` holds the names that have no value. */
export interface Reading {
  text: string;
  value?: number;
  missing: string[];
}

/** The frame of `def`: what its header states, or the call where it gives another value (read in the
 *  frame of the call), and its `.param` lines. */
export function frameOf(def: Definition, up?: Frame, call?: Map<string, string>): Frame {
  const frame: Frame = { params: new Map(), ...(up ? { up } : {}) };
  for (const [name, text] of def.header) {
    const own = call?.get(name);
    frame.params.set(name, own !== undefined && up ? { text: own, frame: up } : { text, frame });
  }
  for (const [name, text] of def.params) frame.params.set(name, { text, frame });
  return frame;
}

/** The parameter `name` that a frame can see. */
export function lookUp(name: string, frame: Frame): Given | undefined {
  for (let f: Frame | undefined = frame; f; f = f.up) {
    const hit = f.params.get(name.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

/** No constants: a name such as `k` or `q` that the file does not define has no value here. */
const engine = createEngine({});

const NUMBERS = /(?<![\w.$])(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:[a-z_]\w*)?/g;
const NAMES = /(?<![\w.$])[a-z_$][\w$]*/g;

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
  const read = (name: string): Reading => {
    const hit = seen.get(name);
    if (hit) return hit;
    const given = lookUp(name, frame);
    const r: Reading = !given
      ? { text: name, missing: [name] }
      : busy.has(given)
        ? { text: name, missing: [] }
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
    const compiled = engine.compile(numbers);
    if (compiled.names.map(read).every((r) => r.value !== undefined)) {
      const v = compiled.eval({ resolve: (n) => read(n).value });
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
  return { text, missing: [...new Set([...seen.values()].flatMap((r) => r.missing))] };
}
