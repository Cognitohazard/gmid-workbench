// The results of two designs beside each other, on a common-source stage and the demo tables.

import {
  ALL_CORNERS,
  conditionKeyOf,
  groupDevices,
  missedChecks,
  runConditions,
  selectionRun,
  sheetFile,
  type ConditionKey,
  type CornerSelection,
  type DesignVerdict,
  type MissedCheck,
} from '@gmid/mostab-core';
import { describe, expect, it } from 'vitest';
import { withCondition } from '../../src/condition';
import { generateDemoDevice } from '../../src/demo';
import { amplifier, damage, numbersFrom } from '../../src/sheet/file/file.fixtures';
import {
  calculatedDesign,
  countedDesign,
  decidesVerdict,
  pairedConditions,
  missedIn,
  primaryFor,
  reasonText,
  resultRows,
  whyNot,
  widthRows,
  type Design,
  type ResultRow,
} from './designresults';
import { htmlPlain } from './labels';
import { pairOf } from './pairs.fixtures';

type FileSheet = sheetFile.FileSheet;

const table = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});
/** The demo table at a condition, as a device of a process. */
const tableAt = (corner: string, temp: number, pdk?: string, device = 'nmos_demo') => {
  const moved = withCondition(table, { corner, temp });
  if (!moved.ok) throw new Error(moved.error);
  const { id, meta, ...rest } = moved.table;
  return { ...rest, id: { ...id, device }, meta: { ...meta, pdk } };
};
const [device] = groupDevices([tableAt('tt', 27), tableAt('ss', -40)]);

const NOMINAL: CornerSelection = { ...ALL_CORNERS, conditions: [{ corner: 'tt', temp: 27 }] };
/** What the bench says where each table can be read (Bench.isClosed). */
const isOpen = () => false;
/** A sheet with its calculation at the selected conditions. */
function designOf(file: FileSheet, selection: CornerSelection = NOMINAL): Design {
  const design = countedDesign(pairOf(file))!;
  const { lines } = design.counted;
  const { keys, base, doc } = selectionRun(device, lines, selection);
  const runs = runConditions(doc, device, keys, () => device, base);
  return calculatedDesign(design, runs, device, isOpen);
}

const cellText = (cell: ResultRow['other']): string => {
  if ('reasonHtml' in cell) return cell.reasonHtml;
  return [
    'missing' in cell ? cell.missing : `${cell.status ? `${cell.status} ` : ''}${cell.html}`,
    ...(cell.limitHtml ? [`(${cell.limitHtml})`] : []),
    ...('at' in cell && cell.at ? [`at ${cell.at}`] : []),
  ].join(' ');
};
const inLine = ({ nameHtml, limitHtml, one, other, difference }: ResultRow): string =>
  htmlPlain(
    [
      [nameHtml, limitHtml].filter(Boolean).join(' '),
      cellText(one),
      cellText(other),
      ...(difference ? [difference] : []),
    ].join(' | '),
  ).replaceAll('\u00a0', ' ');

const { params, checks, transistors } = amplifier() as Required<FileSheet>;
const withParam = (name: string, change: object): FileSheet =>
  amplifier({ params: params.map((p) => (p.name === name ? { ...p, ...change } : p)) });

describe('the results of two designs', () => {
  const now = designOf(amplifier());

  it('stand at the worst point of each design, with the difference in percent of the first', () => {
    const kept = designOf(withParam('gm_id_in', { value: 15 }));
    expect([kept.verdict, now.verdict]).toEqual(['compliant', 'compliant']);
    expect(resultRows(kept, now, true).map(inLine)).toMatchInlineSnapshot(`
      [
        "A0 ≥ 15 | pass 24.95 at V(out) = 700 mV | pass 19.88 at V(out) = 700 mV | −20 %",
        "supply current | 20 µA | 20 µA | 0 %",
        "gate area | 1.86 µm² | 1.12 µm² | −40 %",
      ]
    `);
    expect(widthRows(kept, now).map(inLine)).toMatchInlineSnapshot(`
      [
        "W of M1 | 2.98 µm | 1.511 µm | −49 %",
        "W of M2 | 733.8 nm | 733.8 nm | 0 %",
      ]
    `);
  });

  it('have each limit under its value where the limits differ', () => {
    const [check] = checks;
    const other = designOf(amplifier({ checks: [{ ...check, rhs: 20 }] }));
    expect(inLine(resultRows(other, now, true)[0])).toMatchInlineSnapshot(
      `"A0 | fail 19.88 (≥ 20) at V(out) = 700 mV | pass 19.88 (≥ 15) at V(out) = 700 mV | 0 %"`,
    );
  });

  it('say what one of two sheets does not ask, and pair a name only in one unit', () => {
    const [check] = checks;
    const more = { ...check, id: 'swing', lhs: 'V(vdd) - V(out)', rhs: 0.5 };
    const other = designOf(amplifier({ title: 'another stage', checks: [check, more] }));
    expect(resultRows(other, now, false).map(inLine)).toMatchInlineSnapshot(`
      [
        "A0 ≥ 15 | pass 19.88 at V(out) = 700 mV | pass 19.88 at V(out) = 700 mV | 0 %",
        "V(vdd) - V(out) | pass 700 mV (≥ 0.5) at V(out) = 1.1 V | not asked",
        "voltage range, asked | 0.7 to 1.1 V | 0.7 to 1.1 V",
        "supply current | 20 µA | 20 µA | 0 %",
        "gate area | 1.12 µm² | 1.12 µm² | 0 %",
      ]
    `);
    // The same name for a result in another unit is not the same requirement.
    const current = designOf(
      amplifier({
        equations: [{ name: 'A0', expr: 'M1.id', unit: 'A' }],
        checks: [{ ...check, rhs: 1e-6 }],
      }),
    );
    const rows = resultRows(current, now, false);
    expect(rows.slice(0, 2).map((r) => [r.one, r.other].map((c) => 'missing' in c))).toEqual([
      [false, true],
      [true, false],
    ]);
  });

  it('have a row for each transistor that leaves its region in one of the two designs', () => {
    const over = (min: number, max: number): FileSheet =>
      withParam('V_out', { operatingRange: { min, max } });
    const rowsOf = (one: Design, other: Design): string[] =>
      resultRows(one, other, true)
        .map(inLine)
        .filter((line) => line.startsWith('saturation'));
    const low = designOf(over(0.05, 1.1));
    expect(rowsOf(now, now)).toEqual([]);
    expect(rowsOf(now, low)).toMatchInlineSnapshot(`
      [
        "saturation of M1 | pass +503 mV at V(out) = 700 mV | fail −168 mV at V(out) = 50 mV | −670 mV",
      ]
    `);
    // A transistor that leaves it in both designs has a row too.
    expect(rowsOf(designOf(over(0.05, 1.79)), low)).toMatchInlineSnapshot(`
      [
        "saturation of M1 | fail −168 mV at V(out) = 50 mV | fail −168 mV at V(out) = 50 mV | 0 mV",
        "saturation of M2 | fail −288 mV at V(out) = 1.79 V | pass +431 mV at V(out) = 1.1 V | +719 mV",
      ]
    `);
    // Without an answer, a point where the transistor keeps its region says nothing about the worst one.
    const open = designOf(amplifier({ checks: [{ ...checks[0], lhs: 'A0*sqrt(-1)' }] }));
    expect(rowsOf(low, open)).toMatchInlineSnapshot(`
      [
        "saturation of M1 | fail −168 mV at V(out) = 50 mV | not calculated",
      ]
    `);
  });

  it('share a row where two transistors leave their region alike', () => {
    // The stage twice, on one output voltage.
    const { ports, imposed } = amplifier() as Required<FileSheet>;
    const again = transistors.map((t, i) => ({ ...t, name: `M${i + 3}`, d: 'out2', g: `${t.g}2` }));
    const twice = (min: number): Design =>
      designOf({
        ...withParam('V_out', { operatingRange: { min, max: 1.1 } }),
        ports: [...ports, 'in2', 'vb2', 'out2'],
        imposed: { ...imposed, out2: 'V_out', in2: 'find', vb2: 'find' },
        transistors: [...transistors, ...again],
      });
    expect(resultRows(twice(0.7), twice(0.05), true).map(inLine)[1]).toMatchInlineSnapshot(
      `"saturation of M1, M3 | pass +503 mV at V_out = 700 mV | fail −168 mV at V_out = 50 mV | −670 mV"`,
    );
  });

  it('leave the reason of a verdict to a line where no row shows it', () => {
    const low = designOf(withParam('V_out', { operatingRange: { min: 0.05, max: 1.1 } }));
    expect([low.verdict, reasonText(low, 'now')]).toEqual(['non-compliant', undefined]);
    expect(reasonText(now, 'now')).toBeUndefined();
    const said = (lhs: string): string | undefined =>
      reasonText(designOf(amplifier({ checks: [{ ...checks[0], lhs }] })), 'kept 14:20');
    expect(said('A0*sqrt(-1)')).toBe('kept 14:20: The left side of gain gives no number.');
    expect(said('A0 + sqrt(1 - V(out))')).toMatch(
      /^kept 14:20 at V\(out\)\s=\s1\.1\sV: The left side of gain gives no number\.$/,
    );
    const unsized = transistors.map(({ ...t }) => {
      if (t.name === 'M2') delete (t as { gm_id?: unknown }).gm_id;
      return t;
    });
    expect(reasonText(designOf(amplifier({ transistors: unsized })), 'now')).toBe(
      'now: 1 left to set.',
    );
  });

  it('have the range that each of two sheets asks, also where an end is an expression', () => {
    const { value } = params.find((p) => p.name === 'V_out') as { value: number };
    const asked = (operatingRange: object): string => {
      const other = designOf(withParam('V_out', { operatingRange }));
      return inLine(resultRows(other, now, false).find((r) => r.nameHtml.includes('asked'))!);
    };
    expect(asked({ min: '0.8', max: '0.6*VDD' })).toContain('| 0.8 to 1.08 V | 0.7 to 1.1 V');
    // An end that is left out is at the design point.
    expect(value).toBe(0.9);
    expect(asked({ max: 1 })).toContain('| 0.9 to 1 V |');
    expect(asked({ min: 0.8, max: '2*nothing' })).toContain('| not calculated |');
    expect(asked(undefined as never)).toContain('| not asked |');
  });

  it('are not calculated where the design has no number, without a part of the gate area', () => {
    const unsized = transistors.map(({ ...t }) => {
      if (t.name === 'M2') delete (t as { gm_id?: unknown }).gm_id;
      return t;
    });
    const open = designOf(amplifier({ transistors: unsized }));
    expect(open.verdict).toBe('undetermined');
    expect(resultRows(open, now, true).map(inLine)).toMatchInlineSnapshot(`
      [
        "A0 ≥ 15 | not calculated | pass 19.88 at V(out) = 700 mV",
        "supply current | not calculated | 20 µA",
        "gate area | not calculated | 1.12 µm²",
      ]
    `);
  });

  it('are undetermined without a table that the design is sized with, where only its file is closed', () => {
    const design = countedDesign(pairOf(amplifier()));
    const hot = { corner: 'tt', temp: 125 };
    const runs = runConditions(design.counted.lines, device, [hot], () => device, hot);
    const verdictWith = (isClosed: boolean) =>
      calculatedDesign(design, runs, device, () => isClosed).verdict;
    expect([verdictWith(true), verdictWith(false)]).toEqual(['undetermined', 'not-calculated']);
  });

  it('name the condition of the worst point where several are checked', () => {
    const all = designOf(amplifier(), ALL_CORNERS);
    expect(all.runs).toHaveLength(2);
    expect(inLine(resultRows(all, all, true)[0])).toMatchInlineSnapshot(
      `"A0 ≥ 15 | pass 19.88 at tt, V(out) = 700 mV | pass 19.88 at tt, V(out) = 700 mV | 0 %"`,
    );
  });

  it('show the miss of a requirement that has no number at another point', () => {
    // No square root has a number at the high end of V(out), and the gain is the smallest at the low end.
    const lhs = 'A0 + 0*sqrt(1 - V(out))';
    const [low, high] = [15, 20].map((rhs) =>
      designOf(amplifier({ checks: [{ ...checks[0], lhs, rhs }] })),
    );
    expect(inLine(resultRows(high, low, true)[0])).toContain(
      '| fail 19.88 (≥ 20) at V(out) = 700 mV | not calculated (≥ 15)',
    );
    expect([low.verdict, missedIn(low)]).toEqual(['undetermined', []]);
    expect([high.verdict, missedIn(high).length]).toEqual(['non-compliant', 1]);
  });

  it('say why a verdict is what it is, by the missed requirements or by the first point without an answer', () => {
    const [first] = checks;
    const missed = designOf(amplifier({ checks: [{ ...first, rhs: '1000' }] }));
    expect(missed.verdict).toBe('non-compliant');
    expect(missedIn(missed).map(({ nameHtml }) => htmlPlain(nameHtml))).toEqual(['A0']);
    expect(whyNot(missed)).toBeUndefined();
    // It misses by more than the error of the table, so it decides both verdicts of a miss and no other one.
    const [miss] = missedChecks(missed.runs);
    const decides = (of: Partial<MissedCheck>, verdict: DesignVerdict): boolean =>
      decidesVerdict({ ...miss, ...of }, verdict);
    expect(decides({}, 'non-compliant')).toBe(true);
    expect(decides({}, 'undetermined')).toBe(false);
    expect(decides({ critical: false }, 'non-compliant')).toBe(false);
    expect(decides({ fails: undefined }, 'non-compliant')).toBe(false);
    const tableError = { error: 2 * Math.abs(miss.fails!.margin) };
    const nearMiss = { fails: { ...miss.fails!, tableError } };
    expect(decides(nearMiss, 'non-compliant')).toBe(false);
    expect(decides(nearMiss, 'borderline')).toBe(true);

    // A miss that is smaller than the error of the table makes the design borderline.
    const runs = missed.runs.map((run) => ({
      ...run,
      points: run.points.map((p) => ({
        ...p,
        verdict: { ...p.verdict!, verdict: 'borderline' as const, notCompared: undefined },
      })),
    }));
    const near = calculatedDesign(missed, runs, device, isOpen, {
      check: () => ({ within: { margin: '−1 %', error: '2 %' } }),
    });
    expect(near.verdict).toBe('borderline');
    expect(missedIn(near).map(({ nameHtml }) => htmlPlain(nameHtml))).toEqual(['A0']);

    const at = (lhs: string): Design => designOf(amplifier({ checks: [{ ...first, lhs }] }));
    const open = at('A0*sqrt(-1)');
    expect(open.verdict).toBe('undetermined');
    expect(whyNot(open)).toEqual({ text: 'The left side of gain gives no number.' });
    expect(whyNot(at('A0 + sqrt(1 - V(out))'))).toEqual({
      at: expect.stringMatching(/^V\(out\)\s=\s1\.1\sV$/),
      text: 'The left side of gain gives no number.',
    });
    expect([missedIn(now), whyNot(now)]).toEqual([[], undefined]);

    // At this width, the gm/ID of M1 is about 12 /V. No requirement fails.
    const [m1, m2] = transistors;
    const outside = designOf({
      ...withParam('gm_id_in', { value: 'find', range: { min: 6, max: 8 } }),
      transistors: [{ ...m1, W: 1.5e-6 }, m2],
    });
    expect([outside.verdict, missedIn(outside)]).toEqual(['non-compliant', []]);
    expect(whyNot(outside)?.text).toMatch(
      /needs gm_id_in = 12\s\S+, but its range ends at 8\s\S+\.$/,
    );

    // A miss within the error of the table at one point is not the reason of a point without an answer.
    const several = open.runs.flatMap((run) => [
      ...runs.filter((r) => r.design === 'sized'),
      { ...run, design: 'checked' as const, key: { corner: 'ss', temp: -40 } },
    ]);
    const mixed = calculatedDesign(missed, several, device, isOpen);
    expect(mixed.verdict).toBe('undetermined');
    expect(whyNot(mixed)?.text).toBe('The left side of gain gives no number.');
  });

  it('can be shown for any damaged file that can be read', () => {
    const next = numbersFrom(3);
    for (let n = 0; n < 200; n++) {
      const damaged = structuredClone(amplifier());
      damage(damaged, next);
      const file = JSON.parse(JSON.stringify(damaged)) as FileSheet;
      if (!sheetFile.readSheet(file as unknown).lines) continue;
      const design = countedDesign(pairOf(file));
      const other = calculatedDesign(design, [], device, isOpen);
      resultRows(other, now, true);
      resultRows(now, other, false);
    }
  });
});

describe('two designs on two processes', () => {
  const typical = tableAt('typical', 27, 'two', 'nmos_two');
  const [a, given] = groupDevices([
    tableAt('tt', 27, 'one'),
    tableAt('ss', -40, 'one'),
    tableAt('ff', 125, 'one'),
    typical,
    tableAt('ss', -40, 'two', 'nmos_two'),
    tableAt('sf', 27, 'two', 'nmos_two'),
  ]);
  const b = { ...given, nominal: conditionKeyOf(typical.id) };

  it('pair the nominal conditions, then those of one name and temperature', () => {
    const run = selectionRun(a, countedDesign(pairOf(amplifier()))!.counted.lines, ALL_CORNERS);
    const { selection, isPaired, leftOut } = pairedConditions(run, ALL_CORNERS, a, b);
    const corners = (keys: readonly ConditionKey[]) => keys.map((k) => k.corner).sort();
    expect(corners(selection.conditions as ConditionKey[])).toEqual(['ss', 'typical']);
    expect(selection.base?.corner).toBe('typical');
    expect(corners(run.keys.filter(isPaired))).toEqual(['ss', 'tt']);
    expect(leftOut.map((name) => name.replaceAll(/\s/g, ' '))).toEqual(['ff · 125 °C', 'sf']);
  });

  it('calculate a sheet on the process of the devices that it names', () => {
    const deviceOf = (binding: string) => (binding === 'two' ? b : undefined);
    const bound = transistors.map((t) => ({ ...t, device: 'two' }));
    expect(primaryFor(pairOf(amplifier({ transistors: bound })), a, deviceOf).device).toBe(
      'nmos_two',
    );
    expect(primaryFor(pairOf(amplifier()), a, deviceOf).device).toBe('nmos_demo');
  });
});
