// The text of a SPICE file as statements, words and numbers, by the rules of ngspice.

import { parseEng } from '../units';
import type { Statement } from './types';

/** A physical line without its end-of-line comment: from `;`, from `//`, or from a `$` that follows a
 *  space or a comma. Quoted text is kept as it is. */
function withoutComment(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (
      c === ';' ||
      (c === '/' && line[i + 1] === '/') ||
      (c === '$' && (i === 0 || /[\s,]/.test(line[i - 1])))
    )
      return line.slice(0, i);
  }
  return line;
}

/** The comment that xschem writes for the header of the top circuit, `**.subckt name ports`. Its
 *  lines are the circuit all the same, and the comment has its name and ports. */
const TOP_HEADER = /^\*\*(?=\.subckt\s)/i;

/**
 * The statements of a file: comments and empty lines removed, and each line that opens with `+`
 * joined to the statement before it, over comments and empty lines between them. The commented header
 * of the top circuit is a statement too, with its two asterisks. A `+` with no statement before it is
 * a statement of its own. In Spectre, one backslash at the end of a line continues it.
 */
export function statements(text: string, language: 'spice' | 'spectre' = 'spice'): Statement[] {
  const continued = language === 'spectre' ? '\\' : '\\\\';
  const out: Statement[] = [];
  /** Whether the lines that continue a comment (`*+`) belong to the header before them. */
  let header = false;
  /** Whether the line before ends in backslashes, which continue it too. */
  let open = false;
  text
    .replace(/^\ufeff/, '')
    .split(/\r\n|\r|\n/)
    .forEach((raw, i) => {
      const s = raw.trim();
      const last = out[out.length - 1];
      if (TOP_HEADER.test(s)) {
        out.push({ line: i + 1, text: s });
        header = true;
        return;
      }
      if (header && /^\*\s*\+/.test(s)) {
        last.text += ` ${s.replace(/^\*\s*\+/, '').trim()}`;
        return;
      }
      if (!s || /^[*#$]/.test(s)) return;
      let body = withoutComment(s).trim();
      if (!body) return;
      const joins = open || (body.startsWith('+') && last && !header);
      if (body.startsWith('+') && joins) body = body.slice(1).trim();
      open = body.endsWith(continued);
      if (open) body = body.slice(0, -continued.length).trim();
      if (joins) last.text = `${last.text} ${body}`.trim();
      else out.push({ line: i + 1, text: body });
      header = false;
    });
  return out;
}

/** A word of a statement: alone, or with the name before its equals sign. */
export interface Word {
  key?: string;
  text: string;
}

const CLOSE: Readonly<Record<string, string>> = { '(': ')', '{': '}', '[': ']' };

/**
 * The words of a statement. Spaces and commas separate them, except inside brackets and quotation
 * marks. `name = value` is one word with a key in lower case, with or without spaces around the sign.
 * Undefined where a bracket or a quotation mark does not close.
 */
export function wordsOf(text: string): Word[] | undefined {
  const out: Word[] = [];
  let i = 0;
  const skip = (): void => {
    while (i < text.length && /[\s,]/.test(text[i])) i++;
  };
  /** One run of characters up to a separator, or up to an equals sign where `key` allows one. */
  const run = (key: boolean): string | undefined => {
    const from = i;
    const open: string[] = [];
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '"' || c === "'") {
        i = text.indexOf(c, i + 1);
        if (i < 0) return undefined;
      } else if (CLOSE[c]) open.push(CLOSE[c]);
      else if (c === open[open.length - 1]) open.pop();
      else if (/[)}\]]/.test(c)) return undefined;
      else if (!open.length && (/[\s,]/.test(c) || (key && c === '='))) break;
    }
    return open.length ? undefined : text.slice(from, i);
  };
  for (skip(); i < text.length; skip()) {
    const word = run(true);
    if (word === undefined) return undefined;
    skip();
    if (text[i] !== '=') out.push({ text: word });
    else {
      i++;
      skip();
      const value = run(false);
      if (value === undefined) return undefined;
      out.push({ key: word.toLowerCase(), text: value });
    }
  }
  return out;
}

/** The words with the bracket at `at` opened, where a list of nodes stands there: `(a b c)`. */
export function openedAt(words: Word[], at: number): Word[] {
  const w = words[at];
  if (!w || w.key !== undefined || !/^\(.*\)$/.test(w.text)) return words;
  return [...words.slice(0, at), ...(wordsOf(w.text.slice(1, -1)) ?? []), ...words.slice(at + 1)];
}

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|[tgkmunpfa])?([a-z]*)$/;
const UNITS = new Set(['', 'v', 'a', 'f', 'h', 's', 'm', 'hz', 'ohm', 'ohms', 'farad', 'henry']);

/**
 * A number of SPICE: digits, a suffix without letter case (`m` is milli and `meg` is mega) and a unit
 * that changes nothing, as in `10MEGohm` or `1pF`. A letter that is both reads as the suffix, so `1F`
 * is a femto. Undefined for anything else, `4k7` included: simulators read it in different ways.
 */
export function spiceNumberOf(text: string): number | undefined {
  const m = NUMBER.exec(text.toLowerCase());
  if (!m || !UNITS.has(m[3])) return undefined;
  const [, digits, suffix = ''] = m;
  return suffix === 'a' ? Number(digits) * 1e-18 : parseEng(digits + suffix);
}
