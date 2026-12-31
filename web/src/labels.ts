import {
  BASE_QUANTITIES,
  DERIVED_QUANTITIES,
  GROUND,
  PROVIDE_SEP,
  formatQuantity,
  isPureNumberUnit,
  nodeIn,
  nodeOfName,
  plainNumber,
  UNIT_SPACE,
  spellUnit,
  stepsText,
  quantityAvailability,
  type TableStart,
} from '@gmid/mostab-core';

// Pretty quantity labels with subscripts, for DISPLAY only (axis labels, table headers)
// — rendered via Svelte's {@html}. Editor inputs keep the raw keys (you can't type a
// subscript). Any expression not in the map falls back to ESCAPED plain text, so {@html}
// is always safe even for arbitrary user-typed expressions.
const SUBSCRIPTED: Readonly<Record<string, string>> = {
  // capacitances c<i><j> and terminal charges q<i>, read off the namespace: C_gd, C_jd, Q_g, …
  ...Object.fromEntries(
    BASE_QUANTITIES.filter((q) => q.unit === 'F' || q.unit === 'C').map((q) => [
      q.key,
      `${q.key[0].toUpperCase()}<sub>${q.key.slice(1)}</sub>`,
    ]),
  ),
  // derived design quantities
  gm_id: 'g<sub>m</sub>/I<sub>D</sub>',
  id_w: 'I<sub>D</sub>/W',
  ft: 'f<sub>T</sub>',
  gm_gds: 'g<sub>m</sub>/g<sub>ds</sub>',
  av0: 'A<sub>v0</sub>',
  ro: 'r<sub>o</sub>',
  vstar: 'V*',
  ft_eff: '(g<sub>m</sub>/I<sub>D</sub>)·f<sub>T</sub>',
  av0_ft: 'A<sub>v0</sub>·f<sub>T</sub>',
  gm_cgd: 'g<sub>m</sub>/C<sub>gd</sub>',
  cgd_cgg: 'C<sub>gd</sub>/C<sub>gg</sub>',
  gmb_gm: 'g<sub>mb</sub>/g<sub>m</sub>',
  // noise (measured + γ-model)
  vnth: 'v<sub>n,th</sub>',
  vnth_m: 'v<sub>n,th</sub>',
  vnfl: 'v<sub>n,fl</sub>',
  svth: 'S<sub>v,th</sub>',
  svth_m: 'S<sub>v,th</sub>',
  svfl: 'S<sub>v,fl</sub>',
  // base quantities
  vgs: 'V<sub>GS</sub>',
  vds: 'V<sub>DS</sub>',
  vsb: 'V<sub>SB</sub>',
  vth: 'V<sub>TH</sub>',
  vdsat: 'V<sub>dsat</sub>',
  id: 'I<sub>D</sub>',
  gm: 'g<sub>m</sub>',
  dgm: 'g<sub>m</sub>′',
  d2gm: 'g<sub>m</sub>″',
  gds: 'g<sub>ds</sub>',
  gmb: 'g<sub>mb</sub>',
  sth: 'S<sub>th</sub>',
  sfl: 'S<sub>fl</sub>',
  ef: 'EF',
  l: 'L',
  w: 'W',
  gamma: 'γ',
};

/** Text made safe for {@html}. */
export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** The name of a node as the screen writes it. The file has the reference node in lower case. */
export const nodeName = (node: string): string => (node === GROUND ? 'GND' : node);
export const voltageHtml = (node: string): string => `V(${escapeHtml(nodeName(node))})`;

// Fold a qualifier into an already-rendered label's subscript — `g<sub>m</sub>` + "in" →
// `g<sub>m,in</sub>` — or add a subscript when the label has none (`V*` → `V*<sub>in</sub>`).
function withQualifier(html: string, qual: string): string {
  if (!qual) return html;
  const q = escapeHtml(qual);
  const i = html.lastIndexOf('</sub>');
  return i >= 0 ? `${html.slice(0, i)},${q}${html.slice(i)}` : `${html}<sub>${q}</sub>`;
}

/**
 * Safe HTML label for an identifier: the exact SUBSCRIPTED form when known, else a best-effort
 * typeset of an authored name — `child__key` renders the quantity with the block as a subscript
 * qualifier (`in__gm` → g_{m,in}), and a trailing `_suffix` becomes a subscript (`Av_target` →
 * Av_target, `V_x` → V_x). Splitting at the LAST underscore keeps a known compound head intact
 * (`gm_id_casc` keeps g_m/I_D). Always escaped, so {@html} stays safe for arbitrary names.
 */
export function qLabel(expr: string): string {
  // hasOwn, not a bare index: an authored name like `constructor` or `toString` would otherwise
  // reach a prototype member and render native-code junk instead of the name the author typed.
  const known = Object.hasOwn(SUBSCRIPTED, expr) ? SUBSCRIPTED[expr] : undefined;
  if (known) return known;
  // A node has the name that the circuit gives it: V(net_1).
  if (nodeIn(expr)) return escapeHtml(expr);
  const sep = expr.indexOf(PROVIDE_SEP);
  if (sep >= 0) {
    return withQualifier(qLabel(expr.slice(sep + PROVIDE_SEP.length)), expr.slice(0, sep));
  }
  const us = expr.lastIndexOf('_');
  if (us > 0 && us < expr.length - 1) {
    return withQualifier(qLabel(expr.slice(0, us)), expr.slice(us + 1));
  }
  return escapeHtml(expr);
}

/** The symbol of a quantity in a text of the core, such as `V_GS` or `gm/ID`, as safe HTML. */
export const symbolHtml = (symbol: string): string =>
  symbol
    .split('/')
    .map((part) => qLabel(part === 'ID' ? 'id' : part))
    .join('/');

/** The quantities of a transistor that a designer calls by a word. */
const QUANTITY_WORDS: ReadonlyMap<string, string> = new Map([
  ['nf', 'fingers'],
  ['Wf', 'finger width'],
]);
/** Safe HTML name of a quantity that a transistor states, such as `fingers` for `nf`. */
export const quantityWords = (quantity: string): string =>
  QUANTITY_WORDS.get(quantity) ?? qLabel(quantity);

/** A quantity of a transistor or a voltage, by its name in the file: "gm of M1", or "V(tail) in amp" for a
 *  node inside a block. */
export function nameHtml(name: string): string {
  const { quantity, of } = nameParts(name);
  return of === undefined ? qLabel(quantity) : `${qLabel(quantity)} ${of}`;
}

/** The same quantity of several transistors: "gm of M1, M2". */
export function namesHtml(names: readonly string[]): string {
  const [first, ...others] = names;
  const { quantity } = nameParts(first);
  const devices = others.map((name) => escapeHtml(name.slice(0, -quantity.length - 1)));
  return [nameHtml(first), ...devices].join(', ');
}

/** That no stored length gives the quantity `name` its typed value exactly, as safe HTML. */
export const stepsHtml = (name: string, text: string, labelOf = qLabel): string =>
  stepsText(name, text)
    .map((part) => (part.kind === 'expr' ? labelOf(part.text) : escapeHtml(part.text)))
    .join('');

/** The two parts of such a name: the quantity, and "of M1" or "in amp" as safe HTML. */
export function nameParts(name: string): { readonly quantity: string; readonly of?: string } {
  const at = name.lastIndexOf('.');
  const quantity = name.slice(at + 1);
  if (at < 0) return { quantity };
  const joins = nodeOfName(quantity) === undefined ? 'of' : 'in';
  return { quantity, of: `${joins} ${escapeHtml(name.slice(0, at))}` };
}

/**
 * A sentence from the core as safe HTML, with the names it carries typeset: each of `quantities`
 * as its display symbol, each of `columns` and every `# KEY:` header in mono. A name that is both
 * (a base quantity whose own column is missing) is a column. Everything else is escaped text.
 */
export function markNames(
  text: string,
  quantities: Iterable<string>,
  columns: Iterable<string>,
): string {
  const cols = new Set(columns);
  const qs = new Set(quantities);
  return text.replace(/#\s?[A-Za-z_]\w*:|[A-Za-z_]\w*|[^#A-Za-z_]+|#/g, (tok) => {
    if ((tok.length > 1 && tok.startsWith('#')) || cols.has(tok))
      return `<code>${escapeHtml(tok)}</code>`;
    if (qs.has(tok)) return qLabel(tok);
    return escapeHtml(tok);
  });
}

/** The names a table's missing-input sentences carry: the quantities it cannot give, and the
 *  columns they need. */
export function unavailableNames(table: TableStart): { quantities: string[]; columns: string[] } {
  const out = quantityAvailability(table).filter((a) => !a.available);
  return {
    quantities: out.map((a) => a.key),
    columns: [...new Set(out.flatMap((a) => a.missing))],
  };
}

// A small LaTeX-ish symbol table for inline math in author prose — enough for analog-design
// notation (Greek, comparisons, ·, √) without pulling in a math engine that would bloat the
// self-contained offline build. Keyed by the command name (without the backslash).
const TEX_SYMBOLS: Readonly<Record<string, string>> = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', ast: '∗',
  leq: '≤', geq: '≥', ll: '≪', gg: '≫', neq: '≠', approx: '≈', sim: '∼', propto: '∝', equiv: '≡',
  parallel: '∥', infty: '∞', partial: '∂', sqrt: '√', to: '→', rightarrow: '→', ldots: '…',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  kappa: 'κ', lambda: 'λ', mu: 'µ', nu: 'ν', xi: 'ξ', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ',
  chi: 'χ', psi: 'ψ', omega: 'ω', pi: 'π', Delta: 'Δ', Omega: 'Ω', Phi: 'Φ', Sigma: 'Σ',
}; // prettier-ignore

// The part of the LaTeX subset that is sink-independent: \frac{a}{b} → a/b, \sqrt{x} → √(x),
// \cmd → its symbol. Both renderers below wrap this; the ONE place a command is added or a
// pattern fixed. Sub/superscripts are deliberately NOT here — they are exactly what differs
// between an HTML sink (<sub> tags) and a text sink (braces dropped).
function texSubst(tex: string): string {
  return tex
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1/$2')
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\([A-Za-z]+)/g, (_m, c: string) =>
      Object.hasOwn(TEX_SYMBOLS, c) ? TEX_SYMBOLS[c] : c,
    );
}

/** Split author prose on `$…$` fences and render each run with the sink's own renderer: `math`
 *  for an inline-math run (fences already stripped), `text` for the prose between them. An
 *  unpaired `$` never matches, so it passes through as ordinary prose. */
function overMathRuns(s: string, math: (t: string) => string, text: (t: string) => string): string {
  return s
    .split(/(\$[^$]*\$)/)
    .map((seg, i) => (i % 2 === 1 ? math(seg.slice(1, -1)) : text(seg)))
    .join('');
}

/**
 * Render author prose that may carry inline math delimited by `$…$` (a deliberate LaTeX subset —
 * no math engine, to keep the offline build lean). Math runs escape FIRST, so only our own
 * <sub>/<sup> tags reach the output; prose outside the fences is escaped too. Always
 * {@html}-safe.
 */
export function mathText(s: string): string {
  return overMathRuns(
    s,
    (tex) =>
      texSubst(escapeHtml(tex))
        .replace(/_\{([^{}]*)\}/g, '<sub>$1</sub>')
        .replace(/\^\{([^{}]*)\}/g, '<sup>$1</sup>')
        .replace(/_([A-Za-z0-9])/g, '<sub>$1</sub>')
        .replace(/\^([A-Za-z0-9*])/g, '<sup>$1</sup>')
        .replace(/\*/g, '·'),
    escapeHtml,
  );
}

/**
 * The same author prose rendered for a plain-TEXT sink — a `title` attribute, a copied
 * report — where markup cannot go. Symbols still resolve (`\gamma` → γ); the `$` fences and the
 * sub/superscript braces drop away, so a note reads as `V_GS` rather than as raw `$V_{GS}$`.
 * Never emits HTML, so callers must NOT pass it to {@html}.
 */
export function mathPlain(s: string): string {
  return overMathRuns(
    s,
    (tex) =>
      texSubst(tex)
        .replace(/([_^])\{([^{}]*)\}/g, '$1$2')
        .replace(/\*/g, '·'),
    (t) => t,
  );
}

/** Canonical base-quantity key → SI unit (e.g. 'vgs' → 'V'); for axis and bias readouts. */
export const baseUnit: ReadonlyMap<string, string> = new Map(
  BASE_QUANTITIES.map((q) => [q.key, q.unit]),
);
/** Unit string for a base-quantity key, '' if unknown. */
export const axisUnit = (name: string): string => baseUnit.get(name) ?? '';

/** Whether a ratio reads as zero at the decimals its column is read to: it would show as 0.00 at two.
 *  A difference of two full evaluations leaves float noise (−6.5e-8, 9.16e-15) where the true change is
 *  nothing, and that noise is not a number the designer should see. */
export const isRatioZero = (v: number, decimals = 2): boolean =>
  Math.abs(v) < 0.5 * 10 ** -decimals;

/** A pure number — a relative change per relative change, or a change in percent — to two decimals with
 *  its sign, or to `decimals`, the true minus for a negative one, in plain decimals: an SI prefix on a
 *  ratio would read as a unit (`7.12m` as milli). A value that is zero at these decimals reads 0.00, with no
 *  sign. Display only: a netlist or an export writes the ASCII minus. */
export const signedRatio = (v: number, decimals = 2): string =>
  !Number.isFinite(v)
    ? String(v)
    : isRatioZero(v, decimals)
      ? (0).toFixed(decimals)
      : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(decimals)}`;

/** A namespace unit as a reader writes it (the core's spellUnit). */
const readUnit = spellUnit;

const quantityUnits: ReadonlyMap<string, string> = new Map(
  [...BASE_QUANTITIES, ...DERIVED_QUANTITIES].map((q) => [q.key, readUnit(q.unit)]),
);

/** The unit of a named quantity, base or derived ('' for a pure number, a custom expression, or a
 *  name the namespace does not define): what an axis title shows after the name. */
export const quantityUnit = (name: string): string => quantityUnits.get(name) ?? '';

/** The unit that an axis title of the Viewer shows after the name. gm/ID is a transconductance for each
 *  ampere there, as its field and the usual charts write it, while a sheet writes the same unit 1/V. */
export const titleUnit = (name: string): string => (name === 'gm_id' ? 'S/A' : quantityUnit(name));

/** Whether a quantity's value reads as a plain number, as its readout writes it (formatQuantity
 *  with quantityUnit): a pure number in the namespace, or a name whose unit is not declared (a
 *  custom expression, a passed-through column). */
export const isPlainQuantity = (name: string): boolean => isPureNumberUnit(quantityUnit(name));

/** Whether a number in `unit` is written without an SI prefix: a pure number, or a reciprocal such as
 *  1/V. */
export const takesNoPrefix = (unit: string | undefined): boolean =>
  isPureNumberUnit(unit) || unit?.startsWith('1/') === true;

/** A quantity label as plain text, for a sink that cannot take markup (a canvas label). */
export const qPlain = (expr: string): string =>
  qLabel(expr)
    .replace(/<\/?sub>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');

/** HTML label to plain text, as qPlain does. */
export const htmlPlain = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');

/** A result that a transistor or a block gives, as the quantity of that part: `M3__gds` → g_ds of M3.
 *  Undefined for a result of the sheet itself. */
function ofPartHtml(name: string): string | undefined {
  const sep = name.lastIndexOf(PROVIDE_SEP);
  if (sep <= 0) return undefined;
  const part = name.slice(0, sep).split(PROVIDE_SEP).join('.');
  return `${qLabel(name.slice(sep + PROVIDE_SEP.length))} of ${escapeHtml(part)}`;
}

/** A result in a list, on a chart or on a map: "gds of M3", or the name that the sheet gives it. */
export const resultText = (name: string): string => {
  const html = ofPartHtml(name);
  return html === undefined ? name : htmlPlain(html);
};

/**
 * Readable names for the rows of a table of a sheet's results, one per name, no two alike. A
 * sheet's own result reads as its symbol (`cgg_in` → C_gg,in); a value a block provides reads as
 * the block's quantity of that block, as the sheet's own labels say it (`in__cgg` → C_gg of in), so
 * it is never taken for a result of the sheet. A name `words` gives words for (a requirement, by
 * the label the panel shows) reads as those words. Where two names would still read alike, each
 * says what it is in words (`roleOf`, else result or value of a part), and any still alike are
 * numbered; a readable name never carries a scripting name. `html` is markup for {@html}; `plain` the same words
 * for a title or an accessible name.
 */
export function rowLabels(
  names: readonly string[],
  words?: (name: string) => string | undefined,
  roleOf?: (name: string) => string,
): Map<string, { html: string; plain: string }> {
  const out = new Map<string, { html: string; plain: string }>();
  for (const name of names) {
    const said = words?.(name);
    const html = said !== undefined ? escapeHtml(said) : (ofPartHtml(name) ?? qLabel(name));
    out.set(name, { html, plain: htmlPlain(html) });
  }
  // Names that still read alike say what each row is, in words: a result, a value of a part, or
  // the role `roleOf` gives; never a scripting name. Rows of one role that still clash are numbered.
  const clashes = (): Set<string> => {
    const n = new Map<string, number>();
    for (const { plain } of out.values()) n.set(plain, (n.get(plain) ?? 0) + 1);
    return new Set([...n].filter(([, c]) => c > 1).map(([p]) => p));
  };
  const role = (name: string): string =>
    roleOf?.(name) ?? (name.includes(PROVIDE_SEP) ? 'value of a part' : 'result');
  let alike = clashes();
  for (const [name, l] of out)
    if (alike.has(l.plain))
      out.set(name, { html: `${l.html} (${role(name)})`, plain: `${l.plain} (${role(name)})` });
  alike = clashes();
  const count = new Map<string, number>();
  for (const [name, l] of out)
    if (alike.has(l.plain)) {
      const k = (count.get(l.plain) ?? 0) + 1;
      count.set(l.plain, k);
      out.set(name, { html: `${l.html} ${k}`, plain: `${l.plain} ${k}` });
    }
  return out;
}

/** A value with its unit, for a quantity whose unit may be a reciprocal: `12 /V` where the unit is
 *  `1/V` (an SI prefix on a reciprocal reads wrongly, so its number is written plainly), else as
 *  formatQuantity writes it — `500 nm`, `20 µA`. */
export function valueWithUnit(v: number, unit: string): string {
  if (unit.startsWith('1/')) return `${plainNumber(v, 4)}${UNIT_SPACE}/${unit.slice(2)}`;
  return formatQuantity(v, unit);
}

/** A sentence of the core as the screen says it. The screen has no word for the part that calculates. */
export const asTool = (sentence: string): string =>
  sentence.replace(/\b([Tt]he) engine\b/g, '$1 tool');
