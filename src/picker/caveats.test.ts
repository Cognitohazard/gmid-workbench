// What a picker candidate rests on that the spec did not state. Pinned on the example sheets and
// the synthetic demo device, so it holds whatever the library's own sheets are doing.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice, withoutColumns } from '../demo';
import { runSheet } from '../sheet';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor } from '../sheet/file/file.fixtures';
import type { DeviceTable } from '../types';
import { pickTopology, runCaveats } from './index';
import { libraryEntries, REFS, table as nTable } from '../sheet/library.fixtures';

const declared = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.05 } });
/** The same device as the importer reads a file with no `gamma` or `gmb` column and no
 *  `# temp:` header: γ read back from the stored noise against gm alone, at an assumed 27 °C. */
const lessDeclared: DeviceTable = {
  ...withoutColumns(declared, ['gamma', 'gmb']),
  meta: { ...declared.meta, temp: undefined, filled: ['temp'] },
};
/** One transistor on its nodes, with a noise figure. */
const single = linesOfFile({
  formatVersion: 3,
  title: 'one transistor',
  params: [{ name: 'I', owner: 'choice', value: 2e-5, unit: 'A', range: { min: 2e-6, max: 1e-4 } }],
  ports: ['in', 'out'],
  imposed: { in: 'find', out: 0.6 },
  transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, id: 'I', gm_id: 12 }],
  equations: [{ name: 'noise', expr: 'M1.vnth', unit: 'V/sqrt(Hz)' }],
  checks: [{ id: 'gain', kind: 'critical', lhs: 'M1.gm_gds', op: '>=', rhs: 10 }],
});
const entry = { path: 'stages/single-nmos', doc: single };

describe('runCaveats', () => {
  it('owes nothing on a run whose devices read every figure by its definition', () => {
    expect(runCaveats(runSheet(single, declared))).toEqual({
      sentences: [],
      items: 0,
    });
  });

  it('names the devices whose noise falls back or rests on an assumed temperature', () => {
    expect(runCaveats(runSheet(single, lessDeclared))).toEqual({
      sentences: [
        'noise: measured · no gmb column: gamma, svth_m, vnth_m · at 27\u00a0°C (assumed) — "M1"',
      ],
      items: 1,
    });
  });

  it('names a body bias left at its default only where no netlist gives it', () => {
    // On nodes, the voltage between source and body follows from them. Without nodes, the sizing takes
    // the default, which is an assumption.
    const table = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.05 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    });
    const onNodes = runSheet(single, table);
    expect(m1Of(onNodes).sizing?.ok).toBe(true);
    expect(m1Of(onNodes).sizing?.assumed).toBeUndefined();
    expect(runCaveats(onNodes)).toEqual({ sentences: [], items: 0 });
    const bare = runSheet(
      linesOfFile(oneTransistor({ L: 5e-7, id: 2e-5, gm_id: 12, vds: 0.6 })),
      table,
    );
    expect(m1Of(bare).sizing?.assumed).toEqual(['vsb']);
    expect(runCaveats(bare)).toEqual({
      sentences: ['vsb left at its default: "M1"'],
      items: 1,
    });
  });
});

describe('pickTopology carries the run’s caveats', () => {
  it('on the candidate, beside the verdict, with how many things they name', () => {
    const plain = pickTopology({}, entry, declared, undefined, { evalBudget: 4 });
    expect(plain.caveats).toBeUndefined();
    expect(plain.caveatItems).toBeUndefined();
    const c = pickTopology({}, entry, lessDeclared, undefined, { evalBudget: 4 });
    expect(c.verdict).toBe(plain.verdict);
    const expected = runCaveats(runSheet(single, lessDeclared));
    expect(c.caveats).toEqual(expected.sentences);
    expect(c.caveatItems).toBe(expected.items);
  });
});

describe('a design sized on a table of the other polarity says so', () => {
  // One n-channel table loaded, a sheet whose p-channel blocks name no device: every p-channel
  // block is sized on the n table. The run warns (sheet-polarity); the picker row must too.
  const folded = libraryEntries().find((e) => e.path === 'otas/folded-cascode-ota')!;

  it('names each such block in the run’s caveats', () => {
    const res = runSheet(folded.doc, nTable, undefined, REFS);
    const mismatched = res.warnings
      .filter((w) => w.rule === 'sheet-polarity' && w.severity === 'warning')
      .map((w) => w.location);
    expect(mismatched.length).toBeGreaterThan(0);
    const c = runCaveats(res);
    const line = c.sentences.find((s) => s.startsWith('sized on a table of the other polarity'));
    expect(line).toBeDefined();
    for (const at of mismatched) expect(line).toContain(`"${at}"`);
    expect(c.items).toBeGreaterThanOrEqual(mismatched.length);
  });

  it('on the picker row, as data a script reads', () => {
    const row = pickTopology({}, folded, nTable, undefined, { evalBudget: 4, refs: REFS });
    expect(row.verdict).not.toBe('could-not-be-searched');
    expect(row.caveats?.some((s) => s.startsWith('sized on a table of the other polarity'))).toBe(
      true,
    );
  });

  it('owes nothing on a sheet whose blocks are all of the table’s polarity', () => {
    const c = runCaveats(runSheet(single, declared));
    expect(c.sentences.some((s) => s.includes('polarity'))).toBe(false);
  });
});
