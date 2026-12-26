// The picker's specification fields as the designer reads them: the label, the relation the
// requirement states, and the unit the value is typed and shown in. The core's SPEC_FIELDS keep
// the scripting names and the SI units the engine receives. The label and the display unit are
// the library sheets' own (each spec param's `label` and `displayUnit`), and the relation is the
// one their checks state, so the picker and the sheet panel read a field the same way.
//
// The engine always receives the SI value.

import {
  SPEC_FIELDS,
  displayConversion,
  formatQuantity,
  parseDisplay,
  requirementOf,
  shownUnit,
  sheetFile,
  type SpecName,
  type TargetName,
} from '@gmid/mostab-core';
import { fieldText, valueText } from './eng';
import { SEARCHABLE_SHEETS } from './library';

/** One specification field as the picker shows it. */
export interface SpecFieldView {
  readonly name: SpecName;
  /** The designer's word: "gain". */
  readonly word: string;
  /** The word with the relation the requirement states: "gain ≥". */
  readonly label: string;
  /** The display unit the value is typed and shown in, where it has one. */
  readonly display?: string;
  /** The unit as the field shows it beside its label. */
  readonly unit: string;
  /** The unit the engine receives. */
  readonly siUnit: string;
  /** What the field means, from the core. */
  readonly note: string;
  /** What an empty field uses, where every searchable sheet starts from one number. */
  readonly unset?: string;
  /** True when the display unit scales the value, so the field says what it passes on. */
  readonly converted: boolean;
  /** The field again where it is a target, which the designer marks as critical or advisory, with
   *  how it starts. A condition, such as the supply, has none. */
  readonly target?: { readonly name: TargetName; readonly critical: boolean };
}

/** The relation that a sheet's requirement states against a field: ≥ for a floor, ≤ for a ceiling. */
function relationOf(file: sheetFile.FileSheet, name: string): '≥' | '≤' | '' {
  const c = requirementOf(file, name);
  if (!c) return '';
  return (c.op === '>=') === (String(c.rhs).trim() === name) ? '≥' : '≤';
}

/** The number of sigmas that every searchable sheet with an offset target starts from. */
function sharedSigmas(): string | undefined {
  const typed = SEARCHABLE_SHEETS.flatMap((s) =>
    s.sheet.params?.some((p) => p.name === 'n_sigma')
      ? [s.example && sheetFile.heldAt(s.example, 'n_sigma').value]
      : [],
  );
  return new Set(typed).size === 1 ? String(typed[0]) : undefined;
}

export const SPEC_VIEW: readonly SpecFieldView[] = SPEC_FIELDS.map((f) => {
  // The first searchable sheet that writes the param with a label speaks for the field.
  const sheet = SEARCHABLE_SHEETS.find((s) =>
    s.sheet.params?.some((p) => p.name === f.name && p.label),
  );
  const p = sheet?.sheet.params?.find((q) => q.name === f.name);
  const word = p?.label ?? f.name;
  const rel = sheet ? relationOf(sheet.sheet, f.name) : '';
  const c = displayConversion(f.unit, p?.displayUnit);
  return {
    name: f.name,
    word,
    label: rel ? `${word} ${rel}` : word,
    display: c ? p?.displayUnit : undefined,
    unit: shownUnit(f.unit, p?.displayUnit),
    siUnit: f.unit,
    note: f.note,
    unset: f.name === 'n_sigma' ? sharedSigmas() : undefined,
    // A prefix written into the unit (nV/√Hz for V/√Hz) reads the same number either way, so only
    // a display unit that changes the number gets a line.
    converted: c !== undefined && p?.displayUnit?.slice(1) !== f.unit,
    ...('critical' in f ? { target: { name: f.name, critical: f.critical } } : {}),
  };
});

/** The SI value as the field shows it: in its display unit, with the prefix only where it has
 *  one, as every value field does. */
export const shownValue = (f: SpecFieldView, si: number): string =>
  fieldText(si, f.siUnit, f.display);

/** Read what was typed into a field (in its display unit) as the SI value the engine receives.
 *  Throws, with the reason in words, on text that is not a number, or on a value the unit cannot
 *  take (dB maps every number to a positive ratio, so it reads any typed number). */
export function typedValue(f: SpecFieldView, text: string): number {
  const v = parseDisplay(text, f.siUnit, f.display);
  if (!Number.isFinite(v)) throw new Error(`${text.trim()} is not a value ${f.word} can take`);
  return v;
}

/** The line under a converted field: what was typed, and what the engine receives. */
export function conversionText(f: SpecFieldView, si: number): string {
  const engine = f.siUnit === 'V/V' ? `${formatQuantity(si)}\u00a0V/V` : valueText(si, f.siUnit);
  return `${f.word} ${valueText(si, f.siUnit, f.display)} = ${engine}`;
}
