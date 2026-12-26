// One line of a circuit as a part: its type, its nodes as written, its model and its values as
// written. It reads the line by itself; what the names mean is the circuit's to say (circuit.ts).

import { openedAt, spiceNumberOf, wordsOf, type Word } from './text';
import type { Definition, PartLine, Statement } from './types';

/** The number of nodes of each type that needs no more than that. A controlled source has its control
 *  after them. */
const NODES: Readonly<Record<string, number>> = {
  E: 2,
  F: 2,
  G: 2,
  H: 2,
  B: 2,
  J: 3,
  Z: 3,
  S: 4,
  W: 2,
  T: 4,
  O: 4,
  U: 3,
};

/** Whether text can be a value: a number, or an expression in braces or quotation marks. */
const isValue = (s: string): boolean => /^[{'"]/.test(s) || spiceNumberOf(s) !== undefined;

/** The words after the nodes of a source that are no DC value: `dc` itself, and the functions of time. */
const TIME_WORD = /^(sin|pulse|exp|pwl|sffm|am|trnoise|trrandom|external)\b/i;
const SOURCE_WORDS = new RegExp(`^(dc|ac|distof[12]|portnum|z0|r|td)\\b|${TIME_WORD.source}`, 'i');

/** The parentheses of a function of time and what follows them. */
const TIME_ARGUMENTS = /(?<=\s(?:sin|pulse|exp|pwl|sffm|am|trnoise|trrandom)\s*)\(.*$/i;

/** What the words after the nodes of a V or an I say: its DC value, as `dc 1` or `1`, or 0 where the
 *  line gives none, and whether it has an AC value or a function of time. A function of time without a
 *  DC value leaves the value open. */
function sourceValue(words: Word[]): Pick<PartLine, 'value' | 'varies'> {
  const after = (name: string): string | undefined => {
    const at = words.findIndex((w) => (w.key ?? w.text.toLowerCase()) === name);
    return at < 0 || words[at].key !== undefined ? words[at]?.text : (words[at + 1]?.text ?? '');
  };
  const first = words[0];
  const plain =
    first && first.key === undefined && !SOURCE_WORDS.test(first.text) ? first.text : undefined;
  const wave = words.some((w) => TIME_WORD.test(w.key ?? w.text));
  const ac = after('ac');
  const value = after('dc') ?? plain ?? (wave ? undefined : '0');
  return {
    ...(value !== undefined ? { value } : {}),
    ...(wave || (ac !== undefined && spiceNumberOf(ac) !== 0) ? { varies: true as const } : {}),
  };
}

/** The definition that a call of `name` made inside `from` reaches. */
export function definitionOf(name: string, from: Definition): Definition | undefined {
  const key = name.toLowerCase();
  for (let d: Definition | undefined = from; d; d = d.outer) {
    const hit = d.inner.get(key);
    if (hit) return hit;
  }
  return undefined;
}

/** The subcircuit that a call opens. One with ports and no content only states the ports of a part. Its call
 *  stays closed, like the call of a subcircuit that the file does not define. */
export function openedBy(p: PartLine, from: Definition): Definition | undefined {
  const called = p.letter === 'X' ? definitionOf(p.model!, from) : undefined;
  if (!called || called.parts.length || called.unread.length) return called;
  return called.ports.length === p.nodes.length ? undefined : called;
}

/** The `.model` line that gives `name` inside `from`; a binned model is `name.1`, `name.2` and on. */
export function modelOf(
  name: string,
  from: Definition,
): { type: string; polarity?: 'n' | 'p' } | undefined {
  const key = name.toLowerCase();
  for (let d: Definition | undefined = from; d; d = d.outer) {
    const hit = d.models.get(key);
    if (hit) return hit;
  }
  return undefined;
}

/** The part that a line of `def` states, or why the reader cannot use the line. */
export function partOf(st: Statement, def: Definition): PartLine | { reason: string } {
  // SPICE does not check the parentheses of a function of time, and no DC value depends on them.
  const split = wordsOf(/^[vi]/i.test(st.text) ? st.text.replace(TIME_ARGUMENTS, '') : st.text);
  if (!split) return { reason: 'A parenthesis, a brace or a quotation mark is not closed.' };
  const words = openedAt(split, 1);
  const name = words[0]?.key === undefined ? (words[0]?.text ?? '') : '';
  const letter = name.charAt(0).toUpperCase();
  if (!/[A-Z]/.test(letter))
    return { reason: 'The line does not start with the name of a component.' };
  const rest = words.slice(1).filter((w) => w.key !== undefined || !/^params:$/i.test(w.text));
  const given = new Map(rest.flatMap((w) => (w.key === undefined ? [] : [[w.key, w.text]])));
  const part = { ...st, letter, name, given };
  // CDL writes a slash between the nodes of a call and the name of the subcircuit.
  if (letter === 'X') {
    const ends = rest.findIndex((w) => w.key !== undefined);
    const slash = (ends < 0 ? rest.length : ends) - 2;
    if (rest[slash]?.text === '/') rest.splice(slash, 1);
  }
  if (rest.some((w) => w.key === undefined && w.text === '/'))
    return { reason: 'A slash can stand only before the name of a subcircuit. Remove the slash.' };

  if (letter === 'V' || letter === 'I') {
    const nodes = rest.slice(0, 2);
    if (nodes.length < 2 || nodes.some((w) => w.key !== undefined))
      return { reason: `${name} needs two nodes.` };
    return { ...part, nodes: nodes.map((w) => w.text), ...sourceValue(rest.slice(2)) };
  }

  // Every other type states its nodes and its model before its named values.
  const named = rest.findIndex((w) => w.key !== undefined);
  const plain = (named < 0 ? rest : rest.slice(0, named)).map((w) => w.text);
  const after = named < 0 ? [] : rest.slice(named).filter((w) => w.key === undefined);
  const stray = after.find((w) => !/^(on|off|noisy|noiseless)$/i.test(w.text));

  const n = NODES[letter];
  if (n) {
    if (plain.length < n) return { reason: `${name} needs ${n} nodes.` };
    // The simple form of a voltage-controlled source also has the two nodes that control it.
    const control = /[EG]/.test(letter) && plain.length === 5 && !/^poly/i.test(plain[2]) ? 2 : 0;
    const model = /[JZSU]/.test(letter) ? plain[n] : undefined;
    return { ...part, nodes: plain.slice(0, n + control), ...(model ? { model } : {}) };
  }
  if (stray) return { reason: `The word ${stray.text} after the parameters is not understood.` };

  switch (letter) {
    case 'R':
    case 'C':
    case 'L': {
      if (plain.length < 2) return { reason: `${name} needs two nodes.` };
      const [a, b, ...tail] = plain;
      const value = given.get(letter.toLowerCase()) ?? tail.find(isValue);
      const models = tail.filter((t) => !isValue(t));
      if (models.length > 1 || tail.length - models.length > 1)
        return { reason: `${name} has more than two nodes, a value and a model.` };
      return {
        ...part,
        nodes: [a, b],
        ...(value !== undefined ? { value } : {}),
        ...(models[0] ? { model: models[0] } : {}),
      };
    }
    case 'M': {
      const [d, g, s, b, model, ...more] = plain.filter((w) => !/^off$/i.test(w));
      if (!model || more.length) return { reason: `${name} needs four nodes and a model.` };
      return { ...part, nodes: [d, g, s, b], model };
    }
    case 'D':
    case 'Q': {
      // The model follows the nodes, and an area can follow the model. A bipolar transistor may have
      // a fourth node, so the model is the first name after three nodes that the file defines as one,
      // otherwise the last word that is no number.
      const least = letter === 'D' ? 2 : 3;
      const defined = plain.findIndex((w, i) => i >= least && modelOf(w, def));
      const at =
        defined >= 0
          ? defined
          : plain.reduce((k, w, i) => (isValue(w) || /^(on|off)$/i.test(w) ? k : i), -1);
      if (at < least) return { reason: `${name} needs ${least} nodes and a model.` };
      return { ...part, nodes: plain.slice(0, at), model: plain[at] };
    }
    case 'X':
    case 'N': {
      if (!plain.length) return { reason: `${name} needs the name of a subcircuit.` };
      return { ...part, nodes: plain.slice(0, -1), model: plain[plain.length - 1] };
    }
    default:
      return { reason: `A component of type ${letter} is not read.` };
  }
}
