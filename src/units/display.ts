// A display unit: the unit a value is shown and typed in when it is not the unit the engine reads
// it in. Pure, deterministic, zero DOM imports.
//
// Three kinds, each an exact conversion stated by the unit's own spelling:
//   - dB of a voltage ratio: a value in V/V (or a bare ratio, unit 1) shown as 20·log10.
//   - a fixed SI prefix on the same unit: `mV` for V, `µA` for A.
//   - a fixed SI prefix on a quotient's denominator: `V/µs` for V/s.
// Anything else is not a display unit of that quantity, and the value is shown in its own unit.

import {
  UNIT_SPACE,
  asciiMinus,
  formatQuantity,
  formatTick,
  isPureNumberUnit,
  keptFigures,
  parseSI,
  plainNumber,
  withMinus,
} from './index';

/** SI prefix → power of ten, as a display unit may fix one. */
const PREFIX_POWER: Readonly<Record<string, number>> = {
  f: -15,
  p: -12,
  n: -9,
  µ: -6,
  u: -6,
  m: -3,
  k: 3,
  M: 6,
  G: 9,
  T: 12,
};

/** How a value in `unit` reads in `display`: the conversion each way. */
export interface DisplayConversion {
  /** The display unit, as written after the number. */
  readonly unit: string;
  /** Engine value → displayed number. */
  readonly to: (v: number) => number;
  /** Displayed number → engine value. */
  readonly from: (d: number) => number;
}

const RATIO_UNITS: ReadonlySet<string> = new Set(['V/V', '1', 'A/A']);

/**
 * The conversion from `unit` to `display`, or undefined when `display` is not a display unit of
 * `unit` (or is the unit itself). dB is 20·log10 of a ratio, so it is offered for V/V, A/A and a
 * bare ratio only.
 */
export function displayConversion(
  unit: string | undefined,
  display: string | undefined,
): DisplayConversion | undefined {
  if (!display || display === unit) return undefined;
  if (display === 'dB')
    return unit !== undefined && RATIO_UNITS.has(unit)
      ? { unit: 'dB', to: (v) => 20 * Math.log10(v), from: (d) => 10 ** (d / 20) }
      : undefined;
  if (!unit) return undefined;
  const scaled = (power: number): DisplayConversion => ({
    unit: display,
    to: (v) => v / 10 ** power,
    from: (d) => d * 10 ** power,
  });
  // A prefix on the whole unit: mV for V.
  const head = display.slice(0, 1);
  if (display.slice(1) === unit && head in PREFIX_POWER) return scaled(PREFIX_POWER[head]);
  // A prefix on the denominator of a quotient: V/µs for V/s, which is 1e6 V/s per V/µs.
  const slash = unit.indexOf('/');
  const dslash = display.indexOf('/');
  if (slash > 0 && dslash > 0 && display.slice(0, dslash) === unit.slice(0, slash)) {
    const den = unit.slice(slash + 1);
    const dden = display.slice(dslash + 1);
    const p = dden.slice(0, 1);
    if (dden.slice(1) === den && p in PREFIX_POWER) return scaled(-PREFIX_POWER[p]);
  }
  return undefined;
}

/** The displayed number, without its unit: four significant figures, or two decimals in dB, so
 *  a gain just short of its limit never reads as equal to it. */
function displayNumber(d: number, unit: string, trailing = false): string {
  const n = unit === 'dB' ? Math.round(d * 100) / 100 : Number(d.toPrecision(4));
  return withMinus(!trailing ? String(n) : unit === 'dB' ? n.toFixed(2) : keptFigures(n, 4));
}

/** A unit as a reader writes it: `ohm` → Ω, `sqrt(Hz)` → √Hz, `^2` → ², `deg` → °, `*` → ·, and nothing for a pure
 *  number (`1`). A field keeps the spelling it is typed in; a value only read takes this one. */
export function spellUnit(u: string): string {
  if (u === '1') return '';
  if (u === 'deg') return '°';
  return u
    .replace(/\*/g, '·')
    .replace(/\bohm\b/g, 'Ω')
    .replace(/sqrt\(([^)]*)\)/g, '√$1')
    .replace(/\^2/g, '²');
}

/**
 * A value as a reader reads it: in its display unit where it has one (`23.5 dB`, `5 V/µs`), else
 * in engineering notation with its own unit (formatQuantity). `ratioBare` writes a ratio (V/V, 1/V,
 * 1) as the number alone, the unit set beside it; `spelled` writes the unit as a reader does
 * (spellUnit), for a value that is only read; `trailing` keeps every significant figure (`0.5170`,
 * not `0.517`), so values read side by side carry the same number of figures.
 */
export function formatDisplay(
  v: number,
  unit: string | undefined,
  display: string | undefined,
  ratioBare = false,
  spelled = false,
  trailing = false,
): string {
  const c = displayConversion(unit, display);
  // A value the display unit cannot write (a gain of zero or below has no dB) reads in its own
  // unit, which says it is not in the display unit.
  const d = c?.to(v);
  if (c && d !== undefined && Number.isFinite(d))
    return `${displayNumber(d, c.unit, trailing)}${UNIT_SPACE}${spelled ? spellUnit(c.unit) : c.unit}`;
  // A pure number is plain wherever it is read (`0.5176`). A ratio whose unit is read beside it
  // takes its prefix set off by a space (`517.6 m`).
  // A gain the display unit could not write keeps its unit, which says it is not in that unit.
  if (isPureNumberUnit(unit))
    return c && unit !== '1'
      ? `${plainNumber(v, 4, trailing)}${UNIT_SPACE}${unit}`
      : plainNumber(v, 4, trailing);
  if (ratioBare && !c && unit !== undefined && BARE_UNITS.has(unit))
    return formatTick(v, 4, trailing);
  return formatQuantity(v, spelled && unit !== undefined ? spellUnit(unit) : unit, 4, trailing);
}

/** The unit a field's label carries, spelled as a reader writes it: the display unit where it
 *  converts the value, else the value's own unit ('' for a pure number). The field and its label
 *  read one unit, even where a sheet names a display unit that does not apply. */
export const shownUnit = (unit: string | undefined, display: string | undefined): string =>
  spellUnit(displayConversion(unit, display)?.unit ?? unit ?? '1');

/** Text typed with a unit as a reader spells it, with that unit written as the sheet writes it
 *  (`60°` → `60deg`), so the parser reads either spelling. */
function unwrite(t: string, unit: string | undefined): string {
  if (unit === undefined) return t;
  const spelled = spellUnit(unit);
  return spelled && spelled !== unit && t.endsWith(spelled)
    ? `${t.slice(0, -spelled.length).trimEnd()} ${unit}`
    : t;
}

/** Units a ratio is read in: in a field its value reads as the number alone, the unit beside it. */
export const BARE_UNITS: ReadonlySet<string> = new Set(['1', '1/V', 'V/V']);

/**
 * Read a typed value back into the engine's unit: a number in the display unit, with or without
 * the display unit after it (`23.5`, `23.5 dB`); with no display unit, parseSI against `unit`.
 *
 * @throws {TypeError} on text that is not a number in that unit, or a number with a prefix and
 *   no unit in a field with a display unit.
 */
export function parseDisplay(
  text: string,
  unit: string | undefined,
  display: string | undefined,
): number {
  const c = displayConversion(unit, display);
  // A unit may be typed as the field shows it (`60°`, `5 nV/√Hz`) or as the sheet writes it.
  const t = asciiMinus(text.trim());
  if (!c) return parseSI(unwrite(t, unit), unit);
  // The display unit may also be typed with an ASCII u for µ (`V/us`).
  const suffix = [c.unit, spellUnit(c.unit), c.unit.replace('µ', 'u')].find((u) => t.endsWith(u));
  const body = suffix ? t.slice(0, -suffix.length).trim() : t;
  const d = Number(body);
  if (body !== '' && Number.isFinite(d)) return c.from(d);
  // Not a number in the display unit: the value may be typed in its own unit instead, written
  // out (`15 V/V` in a dB field, `5e6 V/s` in a V/µs one). A prefix alone is refused: "5n" in a
  // nV/√Hz field could mean either unit, and read the wrong way it is scaled twice.
  const own = unwrite(t, unit);
  if (unit !== undefined && own.endsWith(unit)) {
    try {
      return parseSI(own, unit);
    } catch {
      // fall through to the reason below
    }
  }
  throw new TypeError(
    `type a plain number in ${spellUnit(c.unit)}, without a prefix, or a value in ${spellUnit(unit ?? '')}`,
  );
}
