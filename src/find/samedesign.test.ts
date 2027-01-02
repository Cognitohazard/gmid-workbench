// A later calculation about the design that a run gave, on a sheet whose typed values fit two designs.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions, type DeviceLookup } from '../corners';
import { ekvTable } from '../demo/ekv.fixtures';
import { twoFit } from '../sheet/file/file.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { devicePropertySensitivities } from '../sheet/properties';
import { sheetReason } from '../sheet/reasons';
import { sheetSensitivities } from '../sheet/sensitivity';
import type { SheetResult } from '../sheet/types';
import { worksOver } from './worksover';

const AT = { corner: 'tt', temp: 27 };
const table = { ...ekvTable(), id: { device: 'dev', condition: AT } };
const [device] = groupDevices([table]);
const deviceOf: DeviceLookup = Object.assign(() => undefined, {});

const runsOf = (sheet: LinedSheet) => runConditions(sheet, device, [AT], deviceOf);
const sheet = twoFit();
const inSaturation = twoFit('saturated');
const runs = runsOf(inSaturation);
const design = runs[0].result!;

/** What a calculation gives for the design of the run, for the sheet with the requirement, and for the sheet by
 *  itself. */
const three = <T>(ask: (doc: LinedSheet, design?: SheetResult) => T): [T, T, T] => [
  ask(sheet, design),
  ask(inSaturation),
  ask(sheet),
];

describe('a later calculation about the design that a run gave', () => {
  it('has two designs to tell apart', () => {
    const [saturated, triode] = [design, runsOf(sheet)[0].result!].map((r) => r.transistors![0]);
    expect(saturated.values!.vgs).toBeCloseTo(0.393, 3);
    expect(triode.values!.vgs - saturated.values!.vgs).toBeGreaterThan(0.1);
  });

  it('gives the changes of that design', () => {
    const [ofDesign, required, alone] = three((doc, known) =>
      sheetSensitivities(doc, table, undefined, { params: ['I1'], design: known }).map((s) =>
        s.results.find(({ name }) => name === 'A'),
      ),
    );
    expect(ofDesign).toEqual(required);
    expect(ofDesign).not.toEqual(alone);
  });

  it('gives the reason of such a change', () => {
    const asked = { param: 'I1', side: 'more', of: { result: 'A' } } as const;
    const [ofDesign, required, alone] = three((doc, known) =>
      sheetReason(doc, table, undefined, asked, { design: known }),
    );
    expect(ofDesign).toBeDefined();
    expect(ofDesign).toEqual(required);
    expect(ofDesign).not.toEqual(alone);
  });

  it('gives the effect of its transistors', () => {
    const [ofDesign, required, alone] = three((doc, known) =>
      devicePropertySensitivities(doc, table, undefined, { design: known }).columns.map(
        ({ key, base }) => [key, base],
      ),
    );
    expect(ofDesign).toEqual(required);
    expect(ofDesign).not.toEqual(alone);
  });

  it('gives how far a voltage from outside can go with its sizes', () => {
    const over = (known?: typeof runs) =>
      worksOver('VD', sheet, device, [AT], deviceOf, undefined, { runs: known }).ends!;
    // The transistor in triode loses its r_out at a lower V_DS, and the one in saturation keeps it to the end.
    expect(over()[0].by?.id).toBe('output');
    expect(over(runs)[0].by).toBeUndefined();
  });
});
