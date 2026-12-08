// The QA findings as the summary line lists them: one sentence each, quantities typeset, lengths
// in engineering notation, and a finding that repeats across lengths folded into one line that
// lists them. The rule's code stays on the line as data (and in its tooltip), not in its words.

import { formatQuantity, type QAWarning, type Severity } from '@gmid/mostab-core';
import { qLabel } from './labels';

export interface QALine {
  readonly rule: string;
  readonly severity: Severity;
  /** The sentence, safe for {@html}: every run of the message is escaped or typeset. */
  readonly html: string;
  /** The rule's code and where each folded finding was found. */
  readonly title: string;
  /** How many lengths the line folds together (0 when it names none). */
  readonly lengths: number;
}

/** A length as the checks write it into a message (`L=1.800e-7`), with the word before it. */
const AT_LENGTH = /\b(?:in |at )?L=([-+]?\d*\.?\d+(?:e[-+]?\d+)?)/g;
/** The quantities a check names in its words, typeset as everywhere else in the app. */
const TYPESET = new Set(['gds', 'gm', 'gmb', 'vds', 'vgs', 'vsb', 'vth', 'vdsat', 'id', 'ft']);
const PLACE = '\u0000';

const escape = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** The words of a message, escaped, with the quantities it names typeset. */
function typeset(text: string): string {
  return text
    .split(/(\b[a-z_]+\b)/)
    .map((run) => (TYPESET.has(run) ? qLabel(run) : escape(run)))
    .join('');
}

/** Fold the findings into lines: the same rule saying the same thing at several lengths is one
 *  line listing the lengths, in the order the checks found them. */
export function qaLines(warnings: readonly QAWarning[]): QALine[] {
  const groups = new Map<string, { w: QAWarning; lengths: number[]; where: string[] }>();
  for (const w of warnings) {
    const lengths = [...w.message.matchAll(AT_LENGTH)].map((m) => Number(m[1]));
    const shape = w.message.replace(AT_LENGTH, PLACE);
    const key = `${w.severity}|${w.rule}|${shape}`;
    const g = groups.get(key) ?? { w, lengths: [], where: [] };
    for (const l of lengths) if (!g.lengths.includes(l)) g.lengths.push(l);
    if (w.location) g.where.push(w.location);
    groups.set(key, g);
  }
  // The most severe first: errors, then warnings, then notes, each in the order found.
  const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  return [...groups.values()]
    .sort((a, b) => rank[a.w.severity] - rank[b.w.severity])
    .map(({ w, lengths, where }) => {
      const shape = w.message.replace(AT_LENGTH, PLACE);
      // The lengths are listed once, where the first one stood.
      const i = shape.indexOf(PLACE);
      const once =
        i < 0
          ? shape
          : shape.slice(0, i + 1) +
            shape
              .slice(i + 1)
              .split(PLACE)
              .join('');
      // The checks join a finding to its consequence with a dash; a sentence reads it as a colon.
      const words = once.replace(' — device ', ': the device ');
      const [before, after = ''] = words.split(PLACE);
      const at = lengths.length
        ? `at L = ${lengths.map((l) => formatQuantity(l, 'm')).join(', ')}`
        : '';
      const html = `${typeset(before)}${at ? escape(at) : ''}${typeset(after)}`;
      return {
        rule: w.rule,
        severity: w.severity,
        html,
        title: [w.rule, ...where].join(' · '),
        lengths: lengths.length,
      };
    });
}

/** The count the summary gives, matching the lines the list shows: one per folded line, with the
 *  lengths a single line folds, or the findings several lines fold ("1 warning (4 lengths)").
 *  Each severity is counted under its own word ("1 error, 3 warnings, 2 notes"), so a closed
 *  summary never reads an error as a warning, or a note as one. */
export function qaCountText(warnings: readonly QAWarning[]): string {
  const [head, detail] = qaCountParts(warnings);
  return detail ? `${head} ${detail}` : head;
}

/** qaCountText in two parts: the count by severity, and the detail that says how the lengths
 *  fold ("(4 lengths)"), empty where there is none — so a narrow line can keep the count and
 *  leave the detail to the open list. */
export function qaCountParts(warnings: readonly QAWarning[]): [string, string] {
  if (!warnings.length) return ['no warnings', ''];
  const lines = qaLines(warnings);
  const n = lines.length;
  const count = (k: number, one: string, many: string): string =>
    k ? `${k} ${k === 1 ? one : many}` : '';
  const of = (sev: Severity) => lines.filter((l) => l.severity === sev).length;
  const head = [
    count(of('error'), 'error', 'errors'),
    count(of('warning'), 'warning', 'warnings'),
    count(of('info'), 'note', 'notes'),
  ]
    .filter(Boolean)
    .join(', ');
  if (n === warnings.length) return [head, ''];
  return [
    head,
    n === 1 && lines[0].lengths > 1
      ? `(${lines[0].lengths} lengths)`
      : `(${warnings.length} findings across lengths)`,
  ];
}

/** The most severe finding among them, for the summary's mark. */
export function worstSeverity(warnings: readonly QAWarning[]): Severity | undefined {
  if (warnings.some((w) => w.severity === 'error')) return 'error';
  if (warnings.some((w) => w.severity === 'warning')) return 'warning';
  return warnings.length ? 'info' : undefined;
}

/** The mark a finding of this severity carries, so the severity never rests on colour alone. */
export function severityMark(sev: Severity): string {
  return sev === 'error' ? '✗' : sev === 'warning' ? '≈' : 'i';
}
