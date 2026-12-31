// The engine's tolerances and caps as one value handed to every evaluation: held to their limits,
// defaulted where absent, and — at their defaults — the numbers every golden is pinned at.

import { describe, expect, it } from 'vitest';
import {
  atHalfMicron,
  linesWithLibrary,
  loadedAt,
  loadLibrary,
  sheet,
  table,
  wholeFile,
} from './library.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import type { FileSized } from './file';
import type { LinedSheet } from './lines';
import { withParams } from './types';
import {
  changedSettings,
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  SETTINGS_LIMITS,
  settingsFrom,
  sheetSensitivities,
  sweepSheet,
  type Settings,
} from './index';
import { runTrial as runSheet } from './trial.fixtures';

const with_ = (over: Partial<Settings>): { settings: Settings } => ({
  settings: { ...DEFAULT_SETTINGS, ...over },
});

describe('settings values', () => {
  it('are the defaults wherever nothing usable is given', () => {
    expect(settingsFrom(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFrom('six')).toEqual(DEFAULT_SETTINGS);
    expect(settingsFrom({ solveSweeps: 'many', nearMiss: NaN })).toEqual(DEFAULT_SETTINGS);
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(changedSettings(DEFAULT_SETTINGS)).toEqual([]);
  });

  it('are held to their limits, with every count a whole number', () => {
    const s = settingsFrom({ solveSweeps: 2.6, solveEvaluations: 1, solveTolRel: -1, nearMiss: 9 });
    expect(s.solveSweeps).toBe(3);
    expect(s.solveEvaluations).toBe(SETTINGS_LIMITS.solveEvaluations.min);
    expect(s.solveTolRel).toBe(SETTINGS_LIMITS.solveTolRel.min);
    expect(s.nearMiss).toBe(SETTINGS_LIMITS.nearMiss.max);
    expect(changedSettings(s)).toEqual([
      'solveTolRel',
      'solveSweeps',
      'solveEvaluations',
      'nearMiss',
    ]);
    // Every default sits inside its own limits, so holding the defaults changes nothing.
    for (const k of SETTING_KEYS) {
      const { min, max } = SETTINGS_LIMITS[k];
      expect(DEFAULT_SETTINGS[k], k).toBeGreaterThanOrEqual(min);
      expect(DEFAULT_SETTINGS[k], k).toBeLessThanOrEqual(max);
    }
  });
});

describe('evaluating under settings', () => {
  /** Eight values that are searched for one after another. */
  const eight = (): LinedSheet => {
    const names = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `A${i}`);
    return linesOfFile({
      formatVersion: 3,
      title: 'Eight values',
      params: [
        { name: 'k', owner: 'choice', value: 0.5, range: { min: 0.1, max: 0.6 } },
        ...names.map((name) => sought(name, 0, 10)),
      ],
      equations: names.map((name) => ({ name: `r_${name}`, expr: `${name}^3 + k*${name}` })),
      required: Object.fromEntries(names.map((name, i) => [`r_${name}`, 18 + i])),
    });
  };

  it('gives every library sheet the same answer at the defaults, given or not', () => {
    // The goldens run with no settings at all; this holds the explicit defaults to them.
    for (const { file, doc } of loadLibrary())
      expect(runSheet(doc, table, undefined, { settings: DEFAULT_SETTINGS }), file).toEqual(
        runSheet(doc, table),
      );
  });

  it('finds a cascode of known widths that is short of saturation, and names it', () => {
    // The widths leave the NMOS cascode little drain voltage, so the node voltages change strongly with one
    // another. A resistor at one node keeps the voltages from following one after another.
    const widths: Record<string, number> = {
      in: 4.699e-6,
      casc_n: 3.03e-7,
      casc_p: 2.407e-7,
      mirr: 3.282e-7,
    };
    const file = loadedAt('br', wholeFile('otas/telescopic-cascode-ota'));
    const transistors = file.transistors!.map((t) => {
      if (!(t.name in widths)) return t;
      const { gm_id: _, ...rest } = t as FileSized;
      return { ...rest, W: widths[t.name] };
    });
    const doc = withParams(linesWithLibrary({ ...file, transistors }), {
      gm_id_casc: 7,
      gm_id_cbn: 9,
    });
    const r = runSheet(doc, ekvTable());
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.verdict).toMatchObject({
      verdict: 'non-compliant',
      failed: expect.arrayContaining([
        expect.objectContaining({ path: ['casc_n'], name: 'region' }),
      ]),
    });
    // The same voltages come out where the widths follow from the gm/ID values and the voltages are searched
    // for in passes.
    const nodes = { tail: 0.35282, a: 0.69109, b: 1.65219, ar: 0.69939, br: 1.65553 };
    for (const [node, v] of Object.entries(nodes))
      expect(r.values[`V(${node})`], node).toBeCloseTo(v, 4);
  });

  it('stops a solve at the evaluation budget it is given, and says how large it was', () => {
    const doc = eight();
    expect(runSheet(doc, table).solve).toEqual({ kind: 'settled' });
    const res = runSheet(doc, table, undefined, {
      settings: { ...DEFAULT_SETTINGS, solveEvaluations: 100 },
    });
    expect(res.solve).toMatchObject({ kind: 'not-settled', why: 'budget' });
    expect(res.warnings.find((w) => w.rule === 'sheet-solve')?.message).toMatch(
      /^The tool stopped at its limit of 100 calculations/,
    );
  });

  it('lands a solved param within the looser tolerance it is given, not on the same value', () => {
    const doc = sheet('applications/sc-settling-to-ota-spec.json');
    const tight = runSheet(doc, table);
    const loose = runSheet(doc, table, undefined, with_({ solveTolRel: 1e-3 }));
    const [min, max] = tight.ranges!.find((r) => r.param === 'beta')!.range!;
    const at = [loose, tight].map((r) => r.values.beta);
    expect(at[0]).not.toBe(at[1]);
    // Both land within their tolerance of the root, so they agree to the looser one (with the
    // relation's slope, a few times it).
    expect(Math.abs(at[0] - at[1])).toBeLessThan(10 * 1e-3 * (max - min));
  });

  it('marks a pass amber under a wider near-miss margin', () => {
    const doc = atHalfMicron('otas/five-transistor-ota.json');
    const status = (r: ReturnType<typeof runSheet>): string | undefined =>
      r.checks.find((c) => c.id === 'gain-spec')?.status;
    const at = runSheet(doc, table);
    expect(status(at)).toBe('pass');
    const margin = at.checks.find((c) => c.id === 'gain-spec')!.marginPct;
    expect(status(runSheet(doc, table, undefined, with_({ nearMiss: margin * 1.01 })))).toBe(
      'amber',
    );
    expect(status(runSheet(doc, table, undefined, with_({ nearMiss: margin * 0.99 })))).toBe(
      'pass',
    );
  });

  it('reads the tolerance of a current balance from the settings', () => {
    // The two currents differ by 0.05 %, and the default tolerance is 0.1 %.
    const stage = linesOfFile({
      formatVersion: 3,
      title: 'Stage',
      ports: ['in', 'bias', 'out', 'vdd'],
      imposed: { vdd: 1.8, out: 0.9, in: 'find', bias: 'find' },
      transistors: [
        { ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, gm_id: 12, id: 1e-5 },
        { ...wired('M2', 'n', 'vdd bias out gnd'), L: 5e-7, gm_id: 12, id: 1.0005e-5 },
      ],
    });
    const balance = (s?: Partial<Settings>): number =>
      runSheet(stage, table, undefined, s ? with_(s) : {}).warnings.filter((w) =>
        /do not balance/.test(w.message),
      ).length;
    expect(balance()).toBe(0);
    expect(balance({ kclTolRel: 0 })).toBeGreaterThan(0);
  });

  it('reaches the sweeps and the sensitivity readout too', () => {
    const doc = eight();
    const few = with_({ solveEvaluations: 100 });
    expect(sweepSheet(doc, 'k', table, 2).complete).toEqual([true, true]);
    expect(sweepSheet(doc, 'k', table, 2, undefined, few).complete).toEqual([false, false]);
    const rows = sheetSensitivities(doc, table, undefined, few);
    expect(rows.every((r) => r.error?.includes('does not evaluate at its own values'))).toBe(true);
  });
});
