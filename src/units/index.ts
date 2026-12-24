// Engineering-notation parse/format. Pure, deterministic, zero DOM imports.
//
// SPICE/SI suffix convention (case-insensitive):
//   f=1e-15 p=1e-12 n=1e-9 u=1e-6 m=1e-3 k=1e3 meg=1e6 g=1e9 t=1e12
// Note the SPICE quirk: 'm' is MILLI and 'meg' is MEGA. Suffixes bind directly
// to the number with no intervening space.

/** Suffix -> multiplier. Keys are lower-cased; lookup is case-insensitive. */
const SUFFIX_FACTORS: Readonly<Record<string, number>> = {
  f: 1e-15,
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  meg: 1e6, // checked before single-char 'm'/'g' so "meg" wins
  k: 1e3,
  g: 1e9,
  t: 1e12,
};

// Number body: optional sign, digits with optional fraction (or bare fraction),
// optional scientific exponent. Examples: 1.8, .5, 1e-7, 2.5E3, -3.
const NUMBER_BODY = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

/** The minus sign a reader reads (U+2212). The display formatters write it for a negative number
 *  and the parsers read it as a hyphen, so a value shown in a field reads back as typed. */
export const MINUS = '\u2212';

/** Text with every minus sign as the ASCII hyphen a number parser reads. */
export const asciiMinus = (s: string): string => s.replace(/\u2212/g, '-');

/** A number's text with its sign as a reader reads it: the minus sign, not the hyphen. An exponent
 *  keeps its hyphen: 2.5e-6 is notation for a positive number, not a negative one. */
export const withMinus = (s: string): string => s.replace(/^-/, MINUS);

/** A rounded number written to exactly `sig` significant figures, trailing zeros kept, never in
 *  exponent form: 0.5170, 370.0, 12350. */
export const keptFigures = (r: number, sig: number): string =>
  Math.abs(r) >= 10 ** sig ? String(r) : r.toPrecision(sig);

/**
 * Parse engineering notation into a plain number.
 *
 * Accepts plain decimals, scientific notation, and an optional trailing SI/SPICE
 * suffix bound to the number with no space (e.g. "100n", "0.1u", "10MEG").
 *
 * @throws {TypeError} on empty, malformed, or unrecognized-suffix input.
 */
export function parseEng(s: string): number {
  if (typeof s !== 'string') {
    throw new TypeError(`parseEng: expected string, got ${typeof s}`);
  }
  const trimmed = asciiMinus(s.trim());
  if (trimmed === '') {
    throw new TypeError('parseEng: empty input');
  }

  const m = NUMBER_BODY.exec(trimmed);
  if (m === null) {
    throw new TypeError(`parseEng: invalid number in "${s}"`);
  }

  const numStr = m[0];
  const mantissa = Number(numStr);
  if (!Number.isFinite(mantissa)) {
    throw new TypeError(`parseEng: invalid number in "${s}"`);
  }

  const rest = trimmed.slice(numStr.length).trim();
  if (rest === '') {
    return mantissa;
  }

  // "meg" is three chars and must win over the single 'm' / 'g'; the table
  // lookup keys are unique so a direct lower-cased lookup of the whole suffix
  // resolves the ambiguity correctly.
  const factor = SUFFIX_FACTORS[rest.toLowerCase()];
  if (factor === undefined) {
    throw new TypeError(`parseEng: unrecognized suffix "${rest}" in "${s}"`);
  }
  const value = mantissa * factor;
  // The mantissa check above cannot catch an overflow introduced by the suffix
  // (e.g. "1e307k" → Infinity); a parsed magnitude must always be a real number.
  if (!Number.isFinite(value)) {
    throw new TypeError(`parseEng: "${s}" overflows to a non-finite value`);
  }
  return value;
}

// SI prefixes for parseSI: case-sensitive, so lowercase m is milli and uppercase M is mega. Both
// micro signs are read (U+00B5, which formatQuantity writes, and the Greek mu U+03BC), and so is
// the ASCII u.
const SI_PREFIX_FACTORS: Readonly<Record<string, number>> = {
  f: 1e-15,
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  '\u00b5': 1e-6,
  '\u03bc': 1e-6,
  m: 1e-3,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
};
const SI_PREFIX_LIST = 'f p n u µ m k M G T, or meg';

/**
 * Parse a value typed into a field whose quantity has the unit `unit`, reading SI prefixes the
 * way they are displayed: case-sensitive, so `m` is milli and `M` is mega. `meg` in any case is
 * mega too, for SPICE habits. A space may stand between the number and what follows it, and the
 * field's own unit may follow the prefix: with unit `Hz`, "8 MHz", "8M", "8 mHz", "1meg" and "8"
 * all parse. Anything else throws, with the reason as its message; nothing is guessed.
 *
 * One reading needs a rule: where the unit is itself a prefix letter (`m`, metres), "5m" is
 * 5 milli (the SPICE habit, as without a unit) and "5 m", with a space, is 5 metres, the form
 * formatQuantity writes. "5 mm" is 5 milli-metres either way.
 *
 * Unlike parseEng, which keeps the SPICE meaning scripts rely on (case-insensitive, `M` is
 * milli), every formatQuantity(x, unit) output reads back through parseSI(…, unit).
 *
 * @throws {TypeError} on empty input, a malformed number, an unknown prefix, a unit other than
 *   the field's, or a value that overflows.
 */
export function parseSI(s: string, unit?: string): number {
  if (typeof s !== 'string') {
    throw new TypeError(`expected text, got ${typeof s}`);
  }
  const trimmed = asciiMinus(s.trim());
  if (trimmed === '') {
    throw new TypeError('empty: type a number');
  }
  const m = NUMBER_BODY.exec(trimmed);
  const mantissa = m === null ? NaN : Number(m[0]);
  if (m === null || !Number.isFinite(mantissa)) {
    throw new TypeError(`not a number: "${trimmed}"`);
  }
  const after = trimmed.slice(m[0].length);
  const rest = after.trimStart();
  const spaced = rest.length < after.length;
  // A dimensionless field ('1' or none) takes no trailing unit.
  const u = unit && unit !== '1' ? unit : undefined;

  let factor: number;
  if (rest === '') {
    factor = 1;
  } else if (
    u !== undefined &&
    rest === u &&
    (spaced || !Object.prototype.hasOwnProperty.call(SI_PREFIX_FACTORS, u))
  ) {
    // The unit alone. A unit that is itself a prefix letter reads as the unit only after a space.
    factor = 1;
  } else {
    const meg = /^meg/i.exec(rest);
    const prefix = meg ? meg[0] : rest[0];
    const f = meg
      ? 1e6
      : Object.prototype.hasOwnProperty.call(SI_PREFIX_FACTORS, prefix)
        ? SI_PREFIX_FACTORS[prefix]
        : undefined;
    const tail = rest.slice(prefix.length);
    if (f === undefined) {
      throw new TypeError(
        `"${rest}" in "${trimmed}" is not an SI prefix${u ? ` or the unit ${u}` : ''}: ` +
          `use ${SI_PREFIX_LIST}${u ? `, then ${u} if you like` : ''}`,
      );
    }
    if (tail !== '' && tail !== u && u !== undefined && tail.trimStart() === u) {
      throw new TypeError(
        `"${trimmed}" has a space between the prefix and the unit: write ${m[0]}${UNIT_SPACE}${prefix}${u}`,
      );
    }
    if (tail !== '' && tail !== u) {
      throw new TypeError(
        u
          ? `"${tail}" in "${trimmed}" is not the unit ${u}`
          : `"${tail}" in "${trimmed}" follows the prefix, and this value takes no unit`,
      );
    }
    factor = f;
  }
  const value = mantissa * factor;
  if (!Number.isFinite(value)) {
    throw new TypeError(`"${trimmed}" is too large a number`);
  }
  return value;
}

// Engineering-suffix ladder for formatting. Index 0 is the lowest group; entries
// step by 1e3, '' is the unity group. The ladder deliberately mirrors the
// `parseEng` suffix set EXACTLY (and uses SPICE 'meg' for mega rather than SI
// 'M') so that every formatEng output round-trips through parseEng. Magnitudes
// outside [1e-15, 1e12) fall back to scientific notation.
const ENG_SUFFIXES: readonly string[] = [
  'f', // 1e-15
  'p', // 1e-12
  'n', // 1e-9
  'u', // 1e-6
  'm', // 1e-3
  '', // 1e0
  'k', // 1e3
  'meg', // 1e6
  'g', // 1e9
  't', // 1e12
];
// Standard SI prefixes (capital for ≥1e3, single-char). Same ladder positions as
// ENG_SUFFIXES, so they share ZERO_INDEX. For DISPLAY only — `M`/`G` do NOT round-trip
// through parseEng (case-insensitive, where 'm' is milli), which is why parse-coupled
// values keep formatEng and only labels/ticks use formatSI.
const SI_SUFFIXES: readonly string[] = ['f', 'p', 'n', 'µ', 'm', '', 'k', 'M', 'G', 'T'];
const ZERO_INDEX = 5; // position of '' (1e0) in either ladder

/** Shared engineering-notation core: pick a 1e3-group suffix from `suffixes`. */
function formatLadder(x: number, sig: number, suffixes: readonly string[]): string {
  const p = ladderParts(x, sig, suffixes);
  return p.number + p.prefix;
}

/** ladderParts for a reader: the SI ladder, and a true minus. */
function siParts(x: number, sig: number, trailing = false): { number: string; prefix: string } {
  const p = ladderParts(x, sig, SI_SUFFIXES, trailing);
  return { number: withMinus(p.number), prefix: p.prefix };
}

/** formatLadder in two parts: the number, and the prefix that follows it — empty for a value
 *  that needs none and for one outside the ladder, which reads in scientific notation. */
function ladderParts(
  x: number,
  sig: number,
  suffixes: readonly string[],
  trailing = false,
): { number: string; prefix: string } {
  if (!Number.isFinite(x)) {
    // NaN / ±Infinity have no engineering suffix; render the JS string.
    return { number: String(x), prefix: '' };
  }
  if (x === 0) {
    return { number: '0', prefix: '' };
  }

  const safeSig = Math.max(1, Math.floor(sig));
  const sign = x < 0 ? '-' : '';
  const abs = Math.abs(x);

  // Engineering exponent: multiple of 3 with mantissa in [1, 1000).
  let exp3 = Math.floor(Math.log10(abs) / 3) * 3;
  let mantissa = abs / 10 ** exp3;

  // Round the mantissa to `safeSig` sig-figs, then correct any boundary spill
  // (e.g. 999.95 -> 1000) by bumping to the next engineering group.
  mantissa = roundSig(mantissa, safeSig);
  if (mantissa >= 1000) {
    mantissa /= 1000;
    exp3 += 3;
    mantissa = roundSig(mantissa, safeSig);
  }

  const idx = ZERO_INDEX + exp3 / 3;
  if (idx >= 0 && idx < suffixes.length) {
    const n = trailing ? keptFigures(mantissa, safeSig) : trimZeros(mantissa, safeSig);
    return { number: sign + n, prefix: suffixes[idx] };
  }

  // Out of suffix range: fall back to scientific notation with the same sig-figs.
  return {
    number: sign + trimZeros(abs / 10 ** exp3, safeSig) + 'e' + (exp3 >= 0 ? '+' : '') + exp3,
    prefix: '',
  };
}

/**
 * Format a number in engineering notation with a SPICE/SI suffix (k, meg, g, m, u, …).
 * Round-trips through parseEng. Picks the suffix so the mantissa lands in [1, 1000),
 * renders `sig` significant figures, strips trailing zeros, emits "0" for zero.
 */
export function formatEng(x: number, sig = 4): string {
  return formatLadder(x, sig, ENG_SUFFIXES);
}

/**
 * Like formatEng but with standard SI prefixes (1e9 → "1G", 1e6 → "1M", 1e-6 → "1µ").
 * Display only (axis ticks, labels) — does NOT round-trip through parseEng.
 */
export function formatSI(x: number, sig = 4): string {
  const p = siParts(x, sig);
  return p.number + p.prefix;
}

/** What joins a number to its unit or prefix in text a reader reads: a no-break space, so a line
 *  never breaks between `20` and `mV`. Text a machine reads (a netlist) writes an ordinary space. */
export const UNIT_SPACE = '\u00a0';

/** A value with its unit as a reader reads one: the SI prefix joined to the unit and set off from
 *  the number — `900 mV`, `10 µA`. `sig` significant figures, as formatSI; with `trailing`, all
 *  of them are written (`370.0 mV`), so values read side by side carry the same figures.
 *
 *  A dimensionless value (no unit, `1`, or a ratio of like units: `V/V`, `A/A`) is a plain
 *  number and never takes a prefix, since a
 *  prefix with no unit after it reads as a unit (`517.9 m` is not metres): `0.5179`, `12`,
 *  `1500`. Only a magnitude a plain number cannot hold readably, below 0.001 or from a million
 *  up, is written with an exponent: `2.5e-6`. */
export function formatQuantity(x: number, unit?: string, sig = 4, trailing = false): string {
  if (isPureNumberUnit(unit)) return plainNumber(x, sig, trailing);
  const p = siParts(x, sig, trailing);
  return `${p.number}${UNIT_SPACE}${p.prefix}${unit}`;
}

/** A dimensionless value as a plain number with `sig` significant figures (trailing zeros
 *  dropped, unless `trailing`), or with an exponent below 0.001 or from a million up. */
export function plainNumber(x: number, sig = 4, trailing = false): string {
  if (!Number.isFinite(x)) return String(x);
  const s = Math.max(1, Math.floor(sig));
  // Rounded first, so the form is chosen on the number written: 999999.7 is 1e6, 0.00099996 is
  // 0.001.
  const r = Number(x.toPrecision(s));
  if (r === 0) return '0';
  const a = Math.abs(r);
  if (a < 1e-3 || a >= 1e6) {
    const [m, e] = r.toExponential(s - 1).split('e');
    return withMinus(`${trailing ? m : String(Number(m))}e${Number(e)}`);
  }
  return withMinus(trailing ? keptFigures(r, s) : String(r));
}

/** Whether a unit names a pure number: none, `1`, or a ratio of like units (`V/V`, `A/A`). */
export function isPureNumberUnit(unit: string | undefined): boolean {
  return !unit || unit === '1' || unit === 'V/V' || unit === 'A/A';
}

/** An axis tick as formatQuantity writes a value whose unit is in the axis title: the number, then
 *  its SI prefix set off by a space — `10 m`, `100 M`, `1`. `sig` significant figures. */
export function formatTick(x: number, sig = 3, trailing = false): string {
  const p = siParts(x, sig, trailing);
  return p.prefix ? `${p.number}${UNIT_SPACE}${p.prefix}` : p.number;
}

/**
 * The ticks of one linear axis, written in one form: every tick carries the SI prefix of the
 * largest of them, set off by a space as formatTick sets it, so an axis that crosses a prefix
 * reads `0.85, 0.9, 1, 1.05` rather than `850 m … 1.05`. A tick that is not finite is null (a
 * label the axis leaves out). `sig` significant figures, enough for the round values an axis
 * places its ticks at; with `trailing`, every value keeps all `sig` of them (66.0, not 66), as a
 * column of measured values reads.
 */
export function formatAxisTicks(
  values: readonly number[],
  sig = 6,
  trailing = false,
): (string | null)[] {
  const big = Math.max(0, ...values.filter(Number.isFinite).map(Math.abs));
  // The prefix of the largest tick, held to the table; none for an axis of zeros.
  const k =
    big > 0
      ? Math.max(0, Math.min(SI_SUFFIXES.length - 1, ZERO_INDEX + Math.floor(Math.log10(big) / 3)))
      : ZERO_INDEX;
  const f = 10 ** ((k - ZERO_INDEX) * 3);
  const prefix = SI_SUFFIXES[k];
  return values.map((v) => {
    if (!Number.isFinite(v)) return null;
    // A tick that is zero but for rounding in the splits reads 0, not an exponent.
    const r = (v / f).toPrecision(sig);
    const n = Math.abs(v) < big * 1e-9 ? '0' : trailing ? r : String(Number(r));
    return withMinus(prefix && n !== '0' ? `${n}${UNIT_SPACE}${prefix}` : n);
  });
}

/**
 * The ticks of one linear axis whose unit is a pure number (isPureNumberUnit), written in one form
 * as plainNumber writes such a value: plain numbers (`0.85, 0.9, 1`), or, where the largest tick
 * is below 0.001 or from a million up, every tick with an exponent (`5e5, 1e6, 1.5e6`). A tick
 * that is not finite is null; a tick that is zero but for rounding reads 0.
 */
export function formatPlainTicks(values: readonly number[], sig = 6): (string | null)[] {
  // The form is chosen on the largest tick as written: 999999.7 is 1e6, 0.0009999999 is 0.001.
  const big = Math.max(0, ...values.filter(Number.isFinite).map(Math.abs));
  const top = Number(big.toPrecision(sig));
  const exp = top > 0 && (top < 1e-3 || top >= 1e6);
  return values.map((v) => {
    if (!Number.isFinite(v)) return null;
    if (Math.abs(v) < big * 1e-9) return '0';
    if (!exp) return withMinus(String(Number(v.toPrecision(sig))));
    const [m, e] = v.toExponential(sig - 1).split('e');
    return withMinus(`${String(Number(m))}e${Number(e)}`);
  });
}

/** Round a positive value to `sig` significant figures. */
function roundSig(v: number, sig: number): number {
  if (v === 0) return 0;
  const d = Math.ceil(Math.log10(v));
  const power = sig - d;
  const factor = 10 ** power;
  return Math.round(v * factor) / factor;
}

/**
 * Render a value to at most `sig` significant figures with no trailing zeros and
 * no trailing decimal point.
 */
function trimZeros(v: number, sig: number): string {
  // toPrecision gives correct sig-figs; parseFloat + String drops trailing
  // zeros and avoids exponential for the small magnitudes we produce here.
  const p = v.toPrecision(sig);
  const n = Number(p);
  return String(n);
}
export * from './display';

/** Names as a sentence lists them: `a`, `a and b`, `a, b and c`. */
export const andList = (names: readonly string[]): string =>
  names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : (names[0] ?? '');

/** Names in a line that has to stay short: three of them at most, and how many more there are. */
export const fewNames = (names: readonly string[]): string =>
  names.length > 3
    ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
    : andList(names);
