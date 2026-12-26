// A block whose device gives no table: what the design point says of itself, and what a range end
// that waits on it says, by the design point's own verdict.

import { describe, it, expect } from 'vitest';
import type { FileCheck } from './file';
import { runSheet } from './index';
import { incompleteMessage } from './describe';
import { sheet, table } from './library.fixtures';
import type { LinedSheet } from './lines';

const UNLOADED = 'pmos_demo · demo_c';
/** The 5T OTA with its two PMOS load transistors named to a device no table answers to. */
const unbound = (checks: FileCheck[] = []): LinedSheet =>
  sheet('otas/five-transistor-ota.json', (file) => ({
    ...file,
    transistors: file.transistors!.map((m) =>
      m.name === 'ldr' || m.name === 'ld' ? { ...m, device: UNLOADED } : m,
    ),
    checks: [...file.checks!, ...checks],
  }));
const run = (doc: LinedSheet) =>
  runSheet(
    doc,
    table,
    Object.assign((): undefined => undefined, { nameOf: (b: string) => b }),
  );
/** The first sentence each range end gives for why it is not calculated. */
const endReasons = (res: ReturnType<typeof run>): string[] =>
  (res.rangeEnds ?? []).map(
    (e) => incompleteMessage(e.items ?? [], { end: e.name, design: res }).split('\n')[1],
  );

describe('a range end that waits on a design point with a block that has no table', () => {
  it('says the design point is undetermined where it is', () => {
    const res = run(unbound());
    expect(res.verdict?.verdict).toBe('undetermined');
    const reasons = endReasons(res);
    expect(reasons.length).toBeGreaterThan(0);
    for (const r of reasons) expect(r).toMatch(/because the design point is undetermined\.$/);
  });

  it('names no verdict where a requirement that fails decides it', () => {
    // A check that fails whatever is loaded: the design point is non-compliant, and a range end
    // waiting on it must not read it as undetermined, nor as having no design.
    const res = run(unbound([{ id: 'never', kind: 'critical', lhs: 'VDD', op: '<=', rhs: 0 }]));
    expect(res.verdict?.verdict).toBe('non-compliant');
    const reasons = endReasons(res);
    expect(reasons.length).toBeGreaterThan(0);
    for (const r of reasons)
      expect(r).toMatch(/because the design point has values the engine could not calculate\.$/);
  });
});
