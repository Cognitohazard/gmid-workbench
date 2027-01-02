// Which device property each formula of a sheet leans on, and how hard. For each sized device and
// each small-signal property its table holds (SMALL_SIGNAL_KEYS), the property is taken 1 % larger
// with everything else held — the sizing, every voltage and current, every solved value — and each
// named result and each requirement's left side is read again. The sheet is not
// sized or solved again, so this is a reading of the sheet's formulas, not of the hardware: a real
// change of gds moves the operating point, and that is not in these numbers. Pure, deterministic,
// never throws.

import { DERIVED_FORMS } from '../derive';
import { SMALL_SIGNAL_KEYS } from '../namespace';
import type { DeviceTable } from '../types';
import type { DeviceResolver } from './circuit';
import { levelPrefix } from './depends';
import { solvedBeside } from './eval';
import { readingsOf } from './readings';
import { namedResults } from './sensitivity';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { incompleteReason, outsideMessage } from './describe';
import {
  withFound,
  outsideIn,
  sizedDevices,
  solvedValuesIn,
  treeCheckResults,
  type SheetResult,
} from './types';
import { type LinedSheet } from './lines';
import { partsOf } from './meaning';
import { reach, relationsOf, type StructureRelation } from './graph';
import { treeOf } from './structure';
import { givesValue } from './items';
import { isComplete } from './states';
import { validateSheet } from './validate';

/** How many times larger a property is taken: 1 % more. */
export const PROPERTY_FACTOR = 1.01;

export interface PropertyOptions {
  /** What a run of the sheet gave (SensitivityOptions.design). */
  design?: SheetResult;
  settings?: Settings;
}

/** One cell: the change of a row in percent for a 1 % larger property, or the reason there is none.
 *  Exactly 0 means that the row does not move with the property: its
 *  formula does not read it, or reads it where it has no effect, as the losing side of a max(). */
export interface PropertyCell {
  changePct?: number;
  why?: string;
}

/** One column: one small-signal property of one device (`device` as findings name it, see
 *  devicesIn), and how each row moves with it. `error` says why the column has no cells. */
export interface PropertyColumn {
  device: string;
  key: string;
  /** The property at the design, where the sheet reads it as a value; absent otherwise. */
  base?: number;
  results: ({ name: string } & PropertyCell)[];
  /** A requirement's cell is for its left side, or for its right side (`side: 'right'`) where only
   *  that side moves with the property. */
  checks: ({ id: string; side?: 'right' } & PropertyCell)[];
  error?: string;
  /** Whether that reason is a table with no column for the property. */
  notInTable?: true;
}

/** The device-property view of one sheet. `rows` names the results and requirement left sides
 *  the columns give cells for; `refused` the rows that would mislead, each with why. `solvedReads`
 *  lists each solved value whose own relation reads a small-signal property: held here, it would
 *  move with the property in the hardware, so on such a sheet every row is a reading of a formula
 *  alone, and the whole view says so. `error` says why there is no view at all. */
export interface PropertySensitivities {
  columns: PropertyColumn[];
  rows: { results: string[]; checks: string[] };
  refused: { name: string; why: string }[];
  solvedReads: string[];
  error?: string;
}

/**
 * How each named result and each requirement's left side moves when one small-signal property of
 * one device is 1 % larger, for every sized device and every such property its table holds. The sheet
 * is solved once. The calculation with the larger property holds every solved value, so it reads again
 * only what depends on the property (Calculation.run).
 */
export function devicePropertySensitivities(
  doc: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: PropertyOptions = {},
): PropertySensitivities {
  const empty = (error: string): PropertySensitivities => ({
    columns: [],
    rows: { results: [], checks: [] },
    refused: [],
    solvedReads: [],
    error,
  });
  const sheet = withFound(doc);
  if (validateSheet(sheet).some((w) => w.severity === 'error'))
    return empty('The sheet does not validate, so it has no formulas to read.');
  const { settings = DEFAULT_SETTINGS } = opts;
  const { own } = solvedBeside(sheet, table, resolveDevice, settings, opts.design);
  const { res: base, solution } = own;
  const asked = opts.design ?? base;
  const baseOutside = outsideIn(asked);
  if (baseOutside.length)
    return empty(
      `At its own values the sheet reads a device beyond its table. ${baseOutside.map(outsideMessage).join(' ')}`,
    );
  if (!solution || !isComplete(asked))
    return empty(`The sheet does not evaluate at its own values. ${incompleteReason(asked.items)}`);
  const { pass: known } = solution.report;
  const here = readingsOf(known, settings);

  // Rows. The solved values are held, so they cannot move; a requirement whose two sides no
  // property moves is a requirement on voltages or regions, refused below once the probes show it.
  const refused: { name: string; why: string }[] = [];
  const results: string[] = [];
  const solved = solvedValuesIn(base);
  for (const { name } of namedResults(sheet)) {
    if (Object.hasOwn(solved, name))
      refused.push({
        name,
        why: `${name} is a solved value, which this view holds; it does not show how it moves.`,
      });
    else results.push(name);
  }

  const columns: PropertyColumn[] = [];
  const moved = new Set<string>();
  for (const { device, values } of sizedDevices(base)) {
    const level = levelPrefix(device);
    for (const key of SMALL_SIGNAL_KEYS) {
      const without = (error: string): PropertyColumn => {
        return { device, key, results: [], checks: [], error };
      };
      if (!(key in values)) {
        const error = `The table of ${device} holds no ${key} column.`;
        columns.push({ ...without(error), notInTable: true });
        continue;
      }
      const value = values[key] * PROPERTY_FACTOR;
      const pass = known.of.run(known.trial, known, {}, { level, key, value });
      // A change that did not reach the device would read as "does not read" everywhere.
      if (pass.sized.get(level)?.quantities?.[key] !== value) {
        const error = `${key} of ${device} could not be moved, so this column is not read.`;
        columns.push(without(error));
        continue;
      }
      const there = readingsOf(pass, settings);
      const cell = (from: number, to = NaN, what = ''): PropertyCell => {
        if (Number.isNaN(to))
          return { why: `${what} has no value with ${key} of ${device} 1 % larger.` };
        if (to === from) return { changePct: 0 };
        if (!Number.isFinite(from) || from === 0)
          return { why: `${what} is zero at the design, so it has no relative change.` };
        return { changePct: (100 * (to - from)) / from };
      };
      const col: PropertyColumn = {
        device,
        key,
        ...(Number.isFinite(values[key]) ? { base: values[key] } : {}),
        results: results.map((name) => {
          if (!givesValue(base, name)) return { name, why: `${name} is withheld at the design.` };
          return { name, ...cell(here.values[name], there.values[name], name) };
        }),
        checks: [],
      };
      for (const [id, own] of here.checks) {
        const other = there.checks.get(id);
        const [left, right] = (['lhsValue', 'rhsValue'] as const).map(
          (side) => other !== undefined && other[side] !== own[side],
        );
        if (left || right) moved.add(id);
        // The side that moves: the left, as everywhere else, unless only the right one does.
        col.checks.push(
          right && !left
            ? {
                ...{ id, side: 'right' },
                ...cell(own.rhsValue, other?.rhsValue, `The right side of ${id}`),
              }
            : { id, ...cell(own.lhsValue, other?.lhsValue, `The left side of ${id}`) },
        );
      }
      columns.push(col);
    }
  }
  // A requirement no property moves, on either side, is as a rule one on voltages or regions. A 0
  // there would say the hardware does not care, so the row is refused.
  const checks: string[] = [];
  for (const id of treeCheckResults(base).keys()) {
    if (moved.has(id)) checks.push(id);
    else
      refused.push({
        name: id,
        why:
          `${id} does not move with any small-signal property, as is usual for a requirement on ` +
          `voltages or regions. A 0 in its cells would read as if the devices had no effect on it.`,
      });
  }
  for (const c of columns) c.checks = c.checks.filter((k) => moved.has(k.id));
  return { columns, rows: { results, checks }, refused, solvedReads: solvedReads(sheet, solved) };
}

/** The device quantities that read a small-signal property: the properties themselves and every
 *  derived quantity any of whose forms reads one, directly or through another. */
const SMALL_SIGNAL_READERS: ReadonlySet<string> = (() => {
  const out = new Set(SMALL_SIGNAL_KEYS);
  for (let grew = true; grew;) {
    grew = false;
    for (const [key, forms] of DERIVED_FORMS)
      if (!out.has(key) && forms.some((f) => f.compiled.names.some((n) => out.has(n)))) {
        out.add(key);
        grew = true;
      }
  }
  return out;
})();

/**
 * Each solved value anywhere in the tree whose own relation reads a small-signal property, by path
 * (`amp.L_x`): a transistor's directly, or through equations and what one sheet gives another. Held
 * in this view, such a value would move with the property in the hardware.
 */
function solvedReads(doc: LinedSheet, solved: Readonly<Record<string, number>>): string[] {
  const { graph } = treeOf(doc);
  const solves = (x: StructureRelation | undefined): boolean =>
    x !== undefined && Object.hasOwn(solved, x.about);
  const reads = (id: string): readonly string[] => {
    const by = relationsOf(graph).get(id);
    return partsOf(id).kind === 'device' || solves(by) ? [] : (by?.reads ?? []);
  };
  const small = (id: string): boolean =>
    partsOf(id).kind === 'device' && SMALL_SIGNAL_READERS.has(partsOf(id).name);
  return graph.relations
    .filter((x) => solves(x) && [...reach(x.reads, reads)].some(small))
    .map((x) => x.about);
}
