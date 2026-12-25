// The engine's tolerances and caps as one value handed to every evaluation: held to their limits,
// defaulted where absent, and — at their defaults — the numbers every golden is pinned at.

import { olderForm } from './lines.fixtures';
import { describe, expect, it } from 'vitest';
import { atHalfMicron, loadedAt, loadLibrary, REFS, sheet, table } from './library.fixtures';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import type { LinedSheet } from './lines';
import { withParams, type SheetDoc } from './types';
import {
  changedSettings,
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  SETTINGS_LIMITS,
  settingsFrom,
  sheetSensitivities,
  sweepable,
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
  it('gives every library sheet the same answer at the defaults, given or not', () => {
    // The goldens run with no settings at all; this holds the explicit defaults to them.
    for (const { file, doc } of loadLibrary())
      expect(runSheet(doc, table, undefined, REFS, { settings: DEFAULT_SETTINGS }), file).toEqual(
        runSheet(doc, table, undefined, REFS),
      );
  });

  it('reports a dependent set of the folded cascode as not settled when it gets one sweep', () => {
    const doc = loadedAt('cr', sheet('otas/folded-cascode-ota.json'));
    expect(runSheet(doc, table, undefined, REFS).solve).toEqual({ kind: 'settled' });
    const one = runSheet(doc, table, undefined, REFS, with_({ solveSweeps: 1 }));
    expect(one.solve).toMatchObject({ kind: 'not-settled', why: 'sweeps' });
    expect(one.verdict?.verdict).toBe('undetermined');
    expect(one.warnings.find((w) => w.rule === 'sheet-solve')?.message).toContain(
      'The engine searched each of them once, and they still moved.',
    );
    // A range end of a design that did not stand is never asked.
    expect(one.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual([undefined, undefined]);
  });

  it('says that a set whose moves grow did not settle, and not that a range is too narrow', () => {
    // Each value moves `k` times as far as the one before it, the other way. With k above one, the sweeps
    // leave the solution near 0.45, until one value has no solution in its range beside the others.
    const three = (k: number): LinedSheet =>
      linesOfFile({
        formatVersion: 3,
        title: 'Three values',
        params: ['a', 'b', 'c'].map((name) => sought(name, 0, 0.9)),
        equations: ['a', 'b', 'c'].map((name, i) => ({
          name: `r_${name}`,
          expr: `${name} + 0.1*${name}^3 + ${k}*(${'cab'[i]} - 0.45)`,
        })),
        required: { r_a: 0.45, r_b: 0.45, r_c: 0.45 },
      });
    expect(runSheet(three(0.5), table).solve).toEqual({ kind: 'settled' });
    for (const k of [1.2, 1.5, 3]) {
      const r = runSheet(three(k), table);
      expect(r.solve, `${k}`).toMatchObject({ kind: 'not-settled', why: 'sweeps' });
      expect(r.verdict?.verdict).toBe('undetermined');
      const { message } = r.warnings.find((w) => w.rule === 'sheet-solve')!;
      expect(message).toMatch(/After (?:one pass|\d+ passes) they still move\. [abc] moved by /);
      expect(message).toMatch(/then found nothing beside the new values of the others\.$/);
      expect(message).not.toMatch(/[Ww]iden/);
    }
  });

  it('settles a cascode that is short of saturation after two sweeps, and names it', () => {
    // A low gm/ID in the NMOS cascode and in the diode that biases its gate leaves the cascode
    // little drain voltage, so the node voltages change strongly with one another.
    const doc = withParams(loadedAt('br', sheet('otas/telescopic-cascode-ota.json')), {
      gm_id_casc: 7,
      gm_id_cbn: 9,
      gm_id_mir: 6,
    });
    const two = runSheet(doc, ekvTable(), undefined, REFS, with_({ solveSweeps: 2 }));
    expect(two.solve).toMatchObject({ kind: 'not-settled', why: 'sweeps' });
    const r = runSheet(doc, ekvTable(), undefined, REFS);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.verdict).toMatchObject({
      verdict: 'non-compliant',
      failed: expect.arrayContaining([
        expect.objectContaining({ path: ['casc_n'], name: 'region' }),
      ]),
    });
  });

  it('stops a solve at the evaluation budget it is given, and says how large it was', () => {
    // Four pairs, each found by a search inside a search.
    const four = [1, 2, 3, 4];
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'four pairs',
      params: four.flatMap((i) =>
        [`A${i}`, `B${i}`].map((name) => ({
          name,
          owner: 'choice' as const,
          value: 'find' as const,
          range: { min: 0, max: 10 },
        })),
      ),
      equations: four.flatMap((i) => [
        { name: `P${i}`, expr: `A${i}*A${i} + B${i}` },
        { name: `Q${i}`, expr: `B${i}*B${i} + A${i}` },
      ]),
      required: Object.fromEntries(
        four.flatMap((i) => [
          [`P${i}`, 18],
          [`Q${i}`, 8],
        ]),
      ),
    });
    expect(runSheet(doc, table).solve).toEqual({ kind: 'settled' });
    const res = runSheet(doc, table, undefined, undefined, {
      settings: { ...DEFAULT_SETTINGS, solveEvaluations: 100 },
    });
    expect(res.solve).toMatchObject({ kind: 'not-settled', why: 'budget' });
    expect(res.warnings.find((w) => w.rule === 'sheet-solve')?.message).toMatch(
      /^The tool stopped at its limit of 100 calculations/,
    );
  });

  it('lands a solved param within the looser tolerance it is given, not on the same value', () => {
    const doc = sheet('otas/folded-cascode-ota.json');
    const tight = runSheet(doc, table, undefined, REFS);
    const loose = runSheet(doc, table, undefined, REFS, with_({ solveTolRel: 1e-3 }));
    const v = doc.params.find((p) => p.name === 'V_tail')!;
    const span = (v.max as number) - (v.min as number);
    expect(loose.values.V_tail).not.toBe(tight.values.V_tail);
    // Both land within their tolerance of the root, so they agree to the looser one (with the
    // relation's slope, a few times it).
    expect(Math.abs(loose.values.V_tail - tight.values.V_tail)).toBeLessThan(10 * 1e-3 * span);
  });

  it('marks a pass amber under a wider near-miss margin', () => {
    const doc = atHalfMicron('otas/five-transistor-ota.json');
    const status = (r: ReturnType<typeof runSheet>): string | undefined =>
      r.checks.find((c) => c.id === 'gain-spec')?.status;
    const at = runSheet(doc, table, undefined, REFS);
    expect(status(at)).toBe('pass');
    const margin = at.checks.find((c) => c.id === 'gain-spec')!.marginPct;
    expect(status(runSheet(doc, table, undefined, REFS, with_({ nearMiss: margin * 1.01 })))).toBe(
      'amber',
    );
    expect(status(runSheet(doc, table, undefined, REFS, with_({ nearMiss: margin * 0.99 })))).toBe(
      'pass',
    );
  });

  it('reads the wiring check’s two tolerances from the settings', () => {
    // A p cascode whose stated body bias is 30 mV short of the imposed wires it sits between, read on
    // its table: the loop through its body misses by 30 mV, past the 10 mV default and inside a
    // 50 mV tolerance.
    const p = signedMirrorDemo(table);
    const doc: SheetDoc = olderForm({
      title: 'p cascode',
      polarity: 'n',
      formatVersion: 2,
      params: [
        { name: 'VDD', value: 1.8, unit: 'V', class: 'independent' },
        { name: 'V_b', value: 1.4, unit: 'V', class: 'independent' },
        { name: 'V_out', value: 0.9, unit: 'V', class: 'independent' },
        { name: 'sp', value: -1, convention: 'axis-sign' },
      ],
      blocks: [
        {
          name: 'c',
          device: 'p',
          doc: {
            title: 'p device',
            polarity: 'p',
            params: [
              { name: 'vd', value: -0.5 },
              { name: 'vs', value: 0.4 },
            ],
            givens: { L: '0.5e-6', id: '10e-6', gm_id: '10', vds: 'vd', vsb: 'vs' },
            equations: [],
            checks: [],
            provides: ['vgs', 'id', 'gm', 'gds', 'W'],
          },
          params: { vd: 'sp*(V_b - V_out)', vs: 'VDD - V_b - 0.03' },
          nodes: { d: 'out', g: 'g', s: 'b', b: 'vdd' },
        },
      ],
      levels: { vdd: 'VDD', b: 'V_b', out: 'V_out' },
      ports: ['g'],
      equations: [],
      checks: [],
    });
    const on = (id: string) => (id === 'p' ? p : undefined);
    const strict = runSheet(doc, table, on);
    expect(strict.nodes!.disputes).toHaveLength(1);
    expect(strict.nodes!.closureError).toBeCloseTo(0.03, 9);
    const lax = runSheet(doc, table, on, undefined, with_({ closureTol: 0.05 }));
    expect(lax.nodes!.disputes).toEqual([]);
    expect(lax.warnings.some((w) => w.message.startsWith('The wiring does not close'))).toBe(false);
    // A current-balance tolerance of zero raises the rounding residual the 0.1 % default leaves
    // in the data unraised.
    const five = atHalfMicron('otas/five-transistor-ota.json');
    const balance = (s?: Partial<Settings>): number =>
      runSheet(five, table, undefined, REFS, s ? with_(s) : {}).warnings.filter((w) =>
        /do not balance/.test(w.message),
      ).length;
    expect(balance()).toBe(0);
    expect(balance({ kclTolRel: 0 })).toBeGreaterThan(0);
  });

  it('reaches the sweeps and the sensitivity readout too', () => {
    // The tail current: both ends of its range keep every device on the present table, so the
    // sweep reads the settings, not the table's edge.
    const doc = loadedAt('cr', sheet('otas/folded-cascode-ota.json'));
    const knob = doc.params.find((p) => sweepable(p) && p.name === 'I_tail')!.name;
    expect(sweepSheet(doc, knob, table, 2, undefined, REFS).complete).toEqual([true, true]);
    const swept = sweepSheet(doc, knob, table, 2, undefined, REFS, with_({ solveSweeps: 1 }));
    expect(swept.complete).toEqual([false, false]);
    const rows = sheetSensitivities(doc, table, undefined, {
      refs: REFS,
      settings: { ...DEFAULT_SETTINGS, solveSweeps: 1 },
    });
    expect(rows.every((r) => r.error?.includes('does not evaluate at its own values'))).toBe(true);
  });
});
