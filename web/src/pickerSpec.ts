// The picker's specification fields as the designer reads them: a plain label, the relation the
// requirement states, and the unit the value is typed and shown in. The core's SPEC_FIELDS keep
// the scripting names and the SI units the engine receives; this file is the one place that
// turns them into words, so when the sheet format carries each param's label and display unit,
// only this file changes.
//
// A display unit is chosen by the field's SI unit, never by its name: any V/V quantity is typed
// in dB, any V/s in V/µs, any V/√Hz in nV/√Hz, any angle in degrees. The engine always receives
// the SI value.

import { SPEC_FIELDS, formatQuantity, parseSI, type SpecName } from '@gmid/mostab-core';
import { fieldText } from './eng';

/** How a value in one SI unit is typed and shown. `eng` reads SI prefixes and shows the value
 *  with them and its unit ("2 pF"), as every value field does; otherwise the number is plain in
 *  the display unit, which the field may also end in ("23.5 dB"). */
interface DisplayUnit {
  readonly unit: string;
  /** The value cannot be zero or negative in this unit (a ratio typed in dB). */
  readonly positive?: boolean;
  readonly eng: boolean;
  readonly toSI: (shown: number) => number;
  readonly fromSI: (si: number) => number;
}

const SAME = (u: string): DisplayUnit => ({ unit: u, eng: true, toSI: (x) => x, fromSI: (x) => x });
const SCALED = (u: string, k: number): DisplayUnit => ({
  unit: u,
  eng: false,
  toSI: (x) => x * k,
  fromSI: (x) => x / k,
});

/** The display unit of each SI unit the specification uses. */
const BY_UNIT: Readonly<Record<string, DisplayUnit>> = {
  'V/V': {
    unit: 'dB',
    eng: false,
    positive: true,
    toSI: (db) => 10 ** (db / 20),
    fromSI: (vv) => 20 * Math.log10(vv),
  },
  'V/s': SCALED('V/µs', 1e6),
  'V/sqrt(Hz)': SCALED('nV/√Hz', 1e-9),
  deg: SCALED('°', 1),
};

/** The designer's word for each field and the relation it states. */
const WORDS: Readonly<Record<SpecName, { label: string; rel: '≥' | '≤' | '' }>> = {
  VDD: { label: 'supply', rel: '' },
  CL: { label: 'load capacitance', rel: '' },
  Av_target: { label: 'gain', rel: '≥' },
  GBW_target: { label: 'GBW', rel: '≥' },
  SR_target: { label: 'slew rate', rel: '≥' },
  vn_target: { label: 'input noise', rel: '≤' },
  vos_target: { label: 'offset', rel: '≤' },
  PM_target: { label: 'phase margin', rel: '≥' },
  CM_lo: { label: 'input CM from', rel: '' },
  CM_hi: { label: 'input CM to', rel: '' },
};

/** One specification field as the picker shows it. */
export interface SpecFieldView {
  readonly name: SpecName;
  /** The designer's word, with the relation: "gain ≥". */
  readonly label: string;
  /** The unit the value is typed and shown in. */
  readonly unit: string;
  /** The unit the engine receives. */
  readonly siUnit: string;
  /** What the field means, from the core. */
  readonly note: string;
  /** True when the display unit differs from the SI unit, so the field says what it passes on. */
  readonly converted: boolean;
}

export const SPEC_VIEW: readonly SpecFieldView[] = SPEC_FIELDS.map((f) => {
  const w = WORDS[f.name];
  const d = BY_UNIT[f.unit];
  return {
    name: f.name,
    label: w.rel ? `${w.label} ${w.rel}` : w.label,
    unit: d?.unit ?? f.unit,
    siUnit: f.unit,
    note: f.note,
    // A new symbol for the same number (degrees) converts nothing, and a noise density reads the
    // same with its prefix written out, so neither gets a line.
    converted: !!d && d.toSI(1) !== 1 && f.unit !== 'V/sqrt(Hz)',
  };
});

const displayOf = (f: SpecFieldView): DisplayUnit => BY_UNIT[f.siUnit] ?? SAME(f.siUnit);

/** A plain number to at most four significant figures, without trailing zeros. */
const plain = (v: number): string => String(Number(v.toPrecision(4)));

/** The SI value as the field shows it, in its display unit. */
export function shownValue(f: SpecFieldView, si: number): string {
  const d = displayOf(f);
  return d.eng ? fieldText(si, f.siUnit) : plain(d.fromSI(si));
}

/** The SI unit as the designer writes it. */
const written = (u: string): string => u.replace('sqrt(Hz)', '√Hz');

/** Read what was typed into a field (in its display unit) as the SI value the engine receives.
 *  Throws, with the reason in words, on text that is not a number, or on a value the unit cannot
 *  take (a gain at or below zero V/V cannot be typed, since dB maps every number to a positive
 *  ratio). */
export function typedValue(f: SpecFieldView, text: string): number {
  const d = displayOf(f);
  if (d.eng) return parseSI(text, f.siUnit);
  const t = text.trim();
  const body = t.endsWith(d.unit) ? t.slice(0, -d.unit.length).trim() : t;
  // A field shown in a scaled unit takes a plain number in that unit: "5n" in nV/√Hz would
  // otherwise be scaled twice and read as 5e-18 V/√Hz.
  if (!PLAIN.test(body)) throw new Error(`type a plain number in ${f.unit}, without a prefix`);
  const v = d.toSI(Number(body));
  if (!Number.isFinite(v) || (d.positive && v <= 0))
    throw new Error(`${body} ${f.unit} is not a value ${f.label.replace(/ [≥≤]$/, '')} can take`);
  return v;
}

/** A plain decimal number, with an optional exponent and no SI prefix. */
const PLAIN = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** The line under a converted field: what was typed, and what the engine receives. */
export function conversionText(f: SpecFieldView, si: number): string {
  const engine =
    f.siUnit === 'V/V' ? `${formatQuantity(si)} V/V` : formatQuantity(si, written(f.siUnit));
  return `${f.label.replace(/ [≥≤]$/, '')} ${shownValue(f, si)} ${f.unit} = ${engine}`;
}
