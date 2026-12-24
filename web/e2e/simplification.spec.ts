import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addSheet, confirmImport, loadSheetFile, pickSheet, sheetTab } from './helpers';

// Declaring a simplification from the sheet panel: the sheet's control after the verdict line, a
// block's in its row, the engine's reading of each device, the simplified circuit's report in a
// place of its own, and the declaration a group that did not settle offers, undone in one click.

/** A library sheet on the demo device and its p-channel twin, once its verdict is in. */
async function onSheet(page: Page, verdict = /feasible|non-compliant/, own?: { title: string }) {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(['e2e/fixtures/demo.mostab.csv', 'e2e/fixtures/pmos-twin.mostab.csv']);
  await confirmImport(page);
  if (own) await loadSheetFile(page, own);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, own?.title ?? '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', verdict, {
    timeout: 60_000,
  });
  return sp;
}

/** The library's folded cascode OTA with a resistor from its diode-side cascode node to ground. The
 *  current of the resistor is no fixed part of the tail current, so the tail node and the two diode-side
 *  nodes form a group of three. */
const loaded = (() => {
  const ota = JSON.parse(readFileSync('../sheets/otas/folded-cascode-ota.json', 'utf8'));
  const load = { name: 'R_node', kind: 'R', between: ['cr', 'gnd'], value: 1e9 };
  return { ...ota, title: 'Loaded folded cascode', elements: [...(ota.elements ?? []), load] };
})();

test('a declaration on the sheet reads each device, and the simplified circuit is reported apart', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sp = await onSheet(page);
  await expect(sp.locator('[data-simplified]')).toHaveCount(0);
  await expect(sp.locator('[data-read-as]')).toHaveCount(0);

  await sp.locator('[data-sheet-simplification]').selectOption('bare');
  const report = sp.locator('[data-simplified]');
  await expect(report).toBeVisible({ timeout: 60_000 });
  // The simplified circuit is not the design: its report has a panel of its own, below the
  // checks, never above the spec.
  const top = async (sel: string) => (await sp.locator(sel).first().boundingBox())?.y ?? NaN;
  expect(await top('[data-simplified]')).toBeGreaterThan(await top('.srules'));
  await expect(sp.locator('[data-simplified-mark]')).toHaveText(
    'simplified circuit · drain effects ignored (V_DS held at V_GS) · declared on the sheet',
  );
  // The engine says how each device is read: the diode-connected ones as they are.
  await expect(sp.locator('[data-block="bias"] [data-read-as]')).toHaveAttribute(
    'data-read-as',
    'dio',
  );
  await expect(sp.locator('[data-block="ldr"] [data-read-as]')).toHaveAttribute(
    'data-read-as',
    'dio',
  );
  await expect(sp.locator('[data-block="tail"] [data-read-as]')).toHaveText(
    'simplified · from the sheet',
  );
  // The report: its own title, the values found beside the design's, and what it costs.
  await expect(report).toContainText('Simplified circuit — not the design');
  await expect(report).toContainText(
    'The simplified circuit has drain effects ignored and V_DS held at V_GS.',
  );
  await expect(report.locator('[data-simplified-declared]')).toContainText(
    'bias, ldr are diode-connected and the same on both circuits',
  );
  await expect(report.locator('[data-simplified-values] [data-value]')).toHaveCount(2);
  // The mirror error is calculated and not searched, so only the relation of V_tail has a cost.
  await expect(report.locator('[data-simplified-cost] [data-cost]')).toHaveCount(1);
  await expect(report.locator('[data-cost="V_tail"]')).toContainText('CM_in = CM_dc');

  // A typed declaration on one block's entry is nearer than the sheet's.
  await sp.locator('[data-block-simplification="ld"]').selectOption('typed');
  await expect(sp.locator('[data-block="ld"] [data-read-as]')).toHaveAttribute(
    'data-read-as',
    'own',
    { timeout: 60_000 },
  );
  await expect(sp.locator('[data-block="ld"] [data-read-as]')).toContainText(
    'declared on this block, drain effects ignored (V_DS held at ',
  );
  await expect(sp.locator('[data-block="in"] [data-read-as]')).toHaveText(
    'simplified · from the sheet',
  );

  // The sheet takes the typed form too: nothing is declared until its drain voltage is typed.
  await sp.locator('[data-block-simplification="ld"]').selectOption('none');
  await sp.locator('[data-sheet-simplification]').selectOption('typed');
  const vds = sp.locator('[data-sheet-vds]');
  await expect(vds).toBeVisible();
  await expect(sp.locator('[data-simplified-mark]')).toContainText('(V_DS held at V_GS)');
  await vds.fill('0.9');
  await vds.press('Enter');
  await expect(sp.locator('[data-simplified-mark]')).toHaveText(
    'simplified circuit · drain effects ignored (V_DS held at 0.9\u00a0V) · declared on the sheet',
    { timeout: 60_000 },
  );

  // Taken back on the sheet and on the block, the report goes.
  await sp.locator('[data-block-simplification="ld"]').selectOption('none');
  await sp.locator('[data-sheet-simplification]').selectOption('none');
  await expect(report).toHaveCount(0, { timeout: 60_000 });
  await expect(sp.locator('[data-simplified-mark]')).toHaveCount(0);
  await expect(sp.locator('[data-read-as]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a group that did not settle offers the simplification that separates it, with undo', async ({
  page,
}) => {
  // Constructed: one round for linked unknowns, where the group of three needs more. So the group does
  // not settle, and the engine names the simplification that would separate it. A pair is a search
  // inside a search, which takes no rounds.
  await page.addInitScript(() =>
    localStorage.setItem('gmid.solver', JSON.stringify({ solveSweeps: 1 })),
  );
  const sp = await onSheet(page, /undetermined/, loaded);
  const offer = sp.locator('[data-separate]');
  await expect(offer).toContainText('V_tail · V_fold_r · V_c_r did not settle');
  await expect(offer).toContainText(
    'With drain effects ignored and V_DS held at V_GS, they no longer read each other.',
  );
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('none');

  await offer.getByRole('button').click();
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('bare');
  await expect(sp.locator('[data-declared]')).toContainText('Declared on the sheet:');
  await expect(sp.locator('[data-simplified]')).toBeVisible({ timeout: 60_000 });
  // With one round the full circuit still does not settle, and the box says so.
  await expect(sp.locator('[data-still-unsettled]')).toBeVisible({ timeout: 60_000 });
  // Declared, the offer is not made again.
  await expect(offer).toHaveCount(0);

  await sp.locator('[data-declared-undo]').click();
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('none');
  await expect(sp.locator('[data-declared]')).toHaveCount(0);
  await expect(offer).toBeVisible({ timeout: 60_000 });

  // An edit since the declaration retires its undo rather than overwrite newer work.
  await offer.getByRole('button').click();
  await expect(sp.locator('[data-declared]')).toBeVisible();
  await sp.locator('[data-sheet-simplification]').selectOption('none');
  await expect(sp.locator('[data-declared]')).toHaveCount(0);
  // Any edit of the sheet does, not only of the declaration.
  await offer.getByRole('button').click();
  await expect(sp.locator('[data-declared]')).toBeVisible();
  const cl = sp.locator('.svar[data-param="CL"] .num');
  await cl.fill('3p');
  await cl.blur();
  await expect(sp.locator('[data-declared]')).toHaveCount(0);
  await expect(sp.locator('[data-sheet-simplification]')).toHaveValue('bare');
});

test('a group that does not settle says why in the verdict line, and has no map', async ({
  page,
}) => {
  // The same construction: the group of the sheet does not settle in one search each.
  await page.addInitScript(() =>
    localStorage.setItem('gmid.solver', JSON.stringify({ solveSweeps: 1 })),
  );
  const sp = await onSheet(page, /undetermined/, loaded);
  // The reason is in the verdict line itself, in one sentence that names the group.
  await expect(sp.locator('[data-verdict-reason] .slead')).toHaveText(
    'Undetermined at tt: V_tail, V_fold_r and V_c_r read each other, and the engine could not settle them.',
    { timeout: 60_000 },
  );
  // The passes and the last move are the detail, behind "why".
  await expect(sp.locator('[data-verdict-reason] [data-why]')).toContainText(
    'The engine searched each of them once, and they still moved.',
  );
  await expect(sp.locator('[data-verdict-reason]')).not.toContainText('The verdict is');

  // A map says where the verdict changes, so it waits for one.
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id_in');
  await sp.locator('.swsel2 select').selectOption('L_in');
  await expect(sp.locator('[data-no-map]')).toBeVisible();
  await expect(sp.locator('[data-map-plot]')).toHaveCount(0);
});
