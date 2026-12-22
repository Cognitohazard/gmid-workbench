// The solver's tolerances and caps as this bench sets them: the core's Settings, kept in $state
// so every sheet panel and the picker re-evaluate when one changes, and persisted locally so a
// reload keeps them. Only values that differ from the defaults are retained — a bench at its
// defaults stores nothing — and every retained value is shown on the settings page, where it can
// be reset alone or with the rest; clearing the bench clears them too. Nothing leaves the machine.

import {
  DEFAULT_SETTINGS,
  PICKER_EVAL_BUDGET,
  PICKER_MS_BUDGET,
  SETTINGS_LIMITS,
  changedSettings,
  settingValue,
  settingsFrom,
  type Settings,
} from '@gmid/mostab-core';
import { PICKER_BUDGET_HELP, SOLVER_HELP } from './help';
import { loadJSON, removeJSON, saveJSON, storedKey } from './storage';

export const SOLVER_KEY = storedKey('gmid.solver', 'the solver settings you changed');

const store = $state<{ settings: Settings }>({
  settings: loadJSON(SOLVER_KEY, settingsFrom, () => ({ ...DEFAULT_SETTINGS })),
});

/** Write what differs from the defaults, or remove the key when nothing does. */
function persist(): void {
  const changed = changedSettings(store.settings);
  if (!changed.length) removeJSON(SOLVER_KEY);
  else saveJSON(SOLVER_KEY, Object.fromEntries(changed.map((k) => [k, store.settings[k]])));
}

/** The settings every evaluation on this bench runs under. A plain copy, so it can cross to the
 *  evaluation worker inside a job. */
export function solverSettings(): Settings {
  return { ...store.settings };
}

/** The settings that differ from their defaults, in display order. */
export function changedSolverSettings(): (keyof Settings)[] {
  return changedSettings(store.settings);
}

/** Why a setting cannot take this value: the limit it lies past, or undefined where it can. */
export function settingRefusal(key: keyof Settings, value: number): string | undefined {
  const { min, max } = SETTINGS_LIMITS[key];
  if (value < min) return `the lowest value is ${settingText(key, min)}`;
  return value > max ? `the highest value is ${settingText(key, max)}` : undefined;
}

/** Set one setting, held to its limits (settingValue). */
export function setSolverSetting(key: keyof Settings, value: number): void {
  store.settings = { ...store.settings, [key]: settingValue(key, value) };
  persist();
}

/** Put one setting back to its default. */
export function resetSolverSetting(key: keyof Settings): void {
  setSolverSetting(key, DEFAULT_SETTINGS[key]);
}

/** Put every setting back to its default, and retain nothing. */
export function resetSolverSettings(): void {
  store.settings = { ...DEFAULT_SETTINGS };
  removeJSON(SOLVER_KEY);
}

/** A setting's number as a field and its default show it: plain where that reads at a glance
 *  (6, 10000, 0.05, 0.002), and in exponent form from 1e-3 down, where a run of zeros would
 *  have to be counted (1e-3 and 1e-6, not 0.001 and 0.000001). The field reads either form back, and SI prefixes too. */
export function settingNumber(v: number): string {
  const r = Number(v.toPrecision(6));
  const a = Math.abs(r);
  return a !== 0 && (a <= 1e-3 || a >= 1e6) ? r.toExponential().replace('e+', 'e') : String(r);
}

/** A setting's value as the settings page and the panel marker show it: its number as
 *  settingNumber writes it (plain, or exponent form from 1e-3 down: a tolerance reads `1e-6`), with its
 *  unit where it has one. */
export function settingText(key: keyof Settings, v: number): string {
  const unit = SOLVER_HELP[key].unit;
  return `${settingNumber(v)}${unit ? ` ${unit}` : ''}`;
}

// The topology picker's two per-sheet search bounds. Kept beside the solver's settings, on the
// same terms: only a value that differs from its default is stored, and each can be reset.
export const PICKER_KEY = storedKey('gmid.picker', 'the picker bounds you changed');
export type PickerBudget = { msBudget: number; evalBudget: number };
export const PICKER_BUDGET_KEYS = ['msBudget', 'evalBudget'] as const;
export const DEFAULT_PICKER_BUDGET: PickerBudget = {
  msBudget: PICKER_MS_BUDGET,
  evalBudget: PICKER_EVAL_BUDGET,
};

function budgetFrom(raw: unknown): PickerBudget {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_PICKER_BUDGET };
  for (const k of PICKER_BUDGET_KEYS) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= PICKER_BUDGET_HELP[k].floor) out[k] = v;
  }
  return out;
}

const budget = $state<{ value: PickerBudget }>({
  value: loadJSON(PICKER_KEY, budgetFrom, () => ({ ...DEFAULT_PICKER_BUDGET })),
});

/** The picker bounds that differ from their defaults. */
export function changedPickerBudget(): (keyof PickerBudget)[] {
  return PICKER_BUDGET_KEYS.filter((k) => budget.value[k] !== DEFAULT_PICKER_BUDGET[k]);
}

function persistBudget(): void {
  const changed = changedPickerBudget();
  if (!changed.length) removeJSON(PICKER_KEY);
  else saveJSON(PICKER_KEY, Object.fromEntries(changed.map((k) => [k, budget.value[k]])));
}

/** The picker's per-sheet bounds in force. */
export function pickerBudget(): PickerBudget {
  return { ...budget.value };
}

/** Why a picker bound cannot take this value, or undefined where it can. */
export function pickerBudgetRefusal(key: keyof PickerBudget, value: number): string | undefined {
  const { floor, unit } = PICKER_BUDGET_HELP[key];
  return value < floor
    ? `the lowest value is ${settingNumber(floor)}${unit ? ` ${unit}` : ''}`
    : undefined;
}

/** Set one picker bound; a value below its floor, or not a number, is ignored. */
export function setPickerBudget(key: keyof PickerBudget, value: number): void {
  if (!Number.isFinite(value) || value < PICKER_BUDGET_HELP[key].floor) return;
  budget.value = { ...budget.value, [key]: value };
  persistBudget();
}

/** Put one picker bound back to its default. */
export function resetPickerBudget(key: keyof PickerBudget): void {
  setPickerBudget(key, DEFAULT_PICKER_BUDGET[key]);
}

/** Put both picker bounds back to their defaults, and retain nothing. */
export function resetPickerBudgets(): void {
  budget.value = { ...DEFAULT_PICKER_BUDGET };
  removeJSON(PICKER_KEY);
}
