import { test, expect } from '@playwright/test';
import { toMostabCsv } from '../../src/demo/index';
import { foldedDemo } from '../../src/lookup/fold.fixtures';
import { shiftedThreshold } from '../../src/corners/conditions.fixtures';
import type { DeviceTable } from '../../src/types';
import { open, says, sheetTab } from './helpers';

// A sheet whose typed values several transistors fit. Each design is judged at every condition that is checked. The line
// under the title counts the designs where not all of them were calculated.

const SCREENS = 'e2e/__screens__';

const typical = foldedDemo(0.3, {
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 1, step: 0.25 },
});
/** A table at a process corner, as the browser loads it. */
const tableAt = (corner: string, table: DeviceTable) => ({
  name: `folded-${corner}.mostab.csv`,
  mimeType: 'text/csv',
  buffer: Buffer.from(
    toMostabCsv({ ...table, id: { device: 'nmos_folded', condition: { corner, temp: 27 } } }),
  ),
});
const TT = tableAt('tt', typical);
const SS = tableAt('ss', shiftedThreshold(typical, 0.05));

/** Transistors that each have their gm/gds at three gate voltages, and a limit on the sum of these voltages. */
const stages = (count: number, limit: number) => {
  const each = Array.from({ length: count }, (_, i) => i + 1);
  return {
    ...{ formatVersion: 3, title: 'Stages with a typed gm/gds' },
    ports: each.map((k) => `d${k}`),
    imposed: Object.fromEntries(
      each.flatMap((k) => [
        [`d${k}`, 0.9],
        [`g${k}`, 'find'],
      ]),
    ),
    transistors: each.map((k) => ({
      ...{ name: `M${k}`, type: 'n', d: `d${k}`, g: `g${k}`, s: 'gnd', b: 'gnd' },
      ...{ L: 1.8e-7, region: 'none', id: 1e-5, gm_gds: 40 },
    })),
    checks: [
      {
        ...{ id: 'swing', label: 'V_bias', kind: 'critical', op: '<=', rhs: limit },
        lhs: each.map((k) => `M${k}.vgs`).join(' + '),
      },
    ],
  };
};

test('a transistor that misses at one corner gives way to another one, and the note names the corner', async ({
  page,
}) => {
  const { panel, line, design, row } = await open(page, stages(1, 0.4), [TT, SS]);
  const gate = row('transistors.0').locator('.value.vgs');
  await says(line, /^at tt: Compliant/);
  await expect(gate).toContainText('393.9\u00a0mV');

  await design.getByRole('button', { name: /^all conditions/ }).click();
  await says(line, /^at 2 of 2 conditions: Compliant/);
  await expect(gate).toContainText('265\u00a0mV');
  await sheetTab(panel, 'details');
  await expect(panel).toContainText(
    /Another transistor has .{1,60} too, but M1\.vgs is 0\.4[14]\d\sV at ss, and its limit is 0\.4\sV\./,
  );
  await panel.screenshot({ path: `${SCREENS}/several-designs-corner.png` });
});

test('where more designs fit than were calculated, the line counts them and leads to a transistor', async ({
  page,
}) => {
  const { panel, line, row } = await open(page, stages(3, 0.8), [TT]);
  await says(
    line,
    'at tt: Undetermined | designs that fit: more than 9 | calculated: 9, each one misses | ' +
      'choose one with a range for: gm/ID of M1',
  );
  // The design with the numbers of the sheet is the closest one, and it misses the limit.
  await expect(row('checks.0')).toContainText('1.022\u00a0V');
  await panel.screenshot({ path: `${SCREENS}/several-designs-part.png` });
  await line.getByRole('button', { name: 'gm/ID of M1' }).click();
  await expect(row('transistors.0')).toHaveClass(/sflash/);
});
