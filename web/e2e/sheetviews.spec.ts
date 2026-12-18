import { test, expect } from '@playwright/test';
import { loadDemo, addSheet, sheetTab } from './helpers';

// The sheet panel's 2-D map: one hue for the margin, a texture for each verdict that is not a
// margin, the design as set outlined, and a click that sets the design to a cell, undone in one
// click.

test('map: names each cell under the pointer, outlines the design, and a click sets the design', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await sp.locator('.swsel2 select').selectOption('L');
  const map = sp.locator('[data-sweep-map]');
  const cells = map.locator('.smapc');
  await expect(cells).toBeVisible({ timeout: 30_000 });

  // The axes carry units; the legend names the margin ramp, each textured verdict and the design.
  // The title carries the base unit and every tick the prefix of the largest, as every chart's
  // axes do.
  await expect(map.locator('[data-axis-title="y"]')).toContainText('length (m)');
  const ticks = await map.locator('.yticks span').allInnerTexts();
  expect(ticks.length).toBeGreaterThan(1);
  for (const t of ticks) expect(t).toMatch(/^[\d.]+\u00a0µ$/);
  await expect(map.locator('[data-legend]')).toHaveCount(5);
  // Every feasible cell is shaded by a measured margin; the rest take their verdict's look.
  await expect(cells).toHaveAttribute('data-map-looks', /margin:\d+/);
  await expect(cells).not.toHaveAttribute('data-map-looks', /unmeasured/);
  // The design as set sits on the plane, outlined.
  const before = await cells.getAttribute('data-design-cell');
  expect(before).toMatch(/^\d+,\d+$/);

  // Under the pointer: where the cell is, its verdict, and what limits it.
  const box = (await cells.boundingBox())!;
  await cells.hover({ position: { x: box.width - 4, y: 4 } });
  await expect(cells).toHaveAttribute('title', /^gm\/ID = [^,]+, length = [^:]+: \S/);

  // A click writes the cell's two values into the sheet; the outline follows, and undo takes the
  // two values back. The fields are read in the Design tab, which the map leaves closed.
  const gm = sp.locator('.svar[data-param="gm_id"] .num');
  const len = sp.locator('.svar[data-param="L"] .num');
  const gmBefore = await gm.inputValue();
  const lBefore = await len.inputValue();
  await cells.click({ position: { x: box.width - 4, y: 4 } });
  await expect(sp.locator('[data-map-set]')).toContainText('Set from the map: gm/ID\u00a0=\u00a0');
  await expect(gm).not.toHaveValue(gmBefore);
  await expect(cells).not.toHaveAttribute('data-design-cell', before!, { timeout: 30_000 });
  await sp.locator('[data-map-set] button', { hasText: 'undo' }).click();
  await expect(gm).toHaveValue(gmBefore);
  await expect(len).toHaveValue(lBefore);
  await expect(sp.locator('[data-map-set]')).toHaveCount(0);

  // An edit after a click retires the undo rather than letting it overwrite the edit.
  await cells.click({ position: { x: box.width - 4, y: 4 } });
  await expect(sp.locator('[data-map-set]')).toBeVisible();
  await sheetTab(sp, 'design');
  await gm.fill('10');
  await gm.blur();
  await sheetTab(sp, 'sweep');
  await expect(cells).toBeVisible();
  await expect(sp.locator('[data-map-set]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
