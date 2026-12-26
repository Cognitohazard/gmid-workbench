import { test, expect, type Page } from '@playwright/test';
import { whole } from './circuit';
import { open, openList, sheetTab } from './helpers';

// How a number of a sheet was calculated. A press on the number opens a list with the equation that gave it
// and the number of each part.

/** The five-transistor OTA with its supply from 1.7 V to 1.9 V. */
const overSupply = () => {
  const { params } = whole();
  const range = { operatingRange: { min: 1.7, max: 1.9 } };
  const swing = { id: 'swing', kind: 'critical', lhs: 'V(vdd) - V(tail)', op: '<=', rhs: 1.6 };
  return whole({
    params: params.map((p) => (p.name === 'VDD' ? { ...p, ...range } : p)),
    checks: [...whole().checks, swing],
  });
};

const lines = (page: Page) => openList(page).locator('tr, p');

test('a press on a number opens how it was calculated, and closes it', async ({ page }) => {
  const { row, line } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  const [W, id] = ['W', 'id'].map((q) =>
    row('transistors.0').locator(`.value.${q}`).getByRole('button'),
  );
  const list = openList(page);

  // The pointer opens nothing, because the numbers of a row stand close together.
  await W.hover();
  await page.waitForTimeout(300);
  await expect(list).toHaveCount(0);

  await W.click();
  await expect(W).toHaveAttribute('aria-expanded', 'true');
  await expect(lines(page)).toHaveText([
    /^W of M1\s*762\.8\snm$/,
    /^I\s*D\s*KCL at node tail\s*9\.466\sµA$/,
    /^I\s*D\s*\/W\s*table at gm\/ID\s12, L\s500\snm, VDS\s[\d.]+\smV, VSB\s444\.1\smV\s*12\.41\sµA\/µm$/,
  ]);
  await expect(list.locator('.eqn')).toHaveAttribute('data-typed', 'id/id_w');
  // A second press closes it, and so does a press elsewhere.
  await W.click();
  await expect(list).toHaveCount(0);
  await W.click();
  await line.click({ position: { x: 2, y: 2 } });
  await expect(list).toHaveCount(0);

  // Another number closes the list of the first one.
  await W.click();
  await id.click();
  await expect(list).toHaveCount(1);
  await expect(lines(page).first()).toHaveText(/^ID of M1\s*9\.466\sµA$/);
  await expect(lines(page).last()).toHaveText('KCL at node tail sets it.');
  await expect(W).toHaveAttribute('aria-expanded', 'false');
});

test('the keyboard opens a list, and the arrow keys go along the numbers of a row', async ({
  page,
}) => {
  const { row, line } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  const number = (q: string) => row('transistors.0').locator(`.value.${q}`).getByRole('button');
  const list = openList(page);
  await number('W').focus();
  await page.keyboard.press('Enter');
  await expect(lines(page).first()).toContainText('W of M1');
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(number('W')).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(number('id')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(lines(page).last()).toHaveText('Read from the table of nmos_demo at this point.');
  await page.keyboard.press('Escape');
  // The Tab key leaves the numbers of the row, so a sheet with many of them has few stops.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+Tab');
  await expect(number('W')).toBeFocused();
});

test('a voltage that can be typed has the way to its field in the list', async ({ page }) => {
  const { row, line, design } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  const number = row('node.tail').getByRole('button', { name: /^V\(tail\) / });
  await number.click();
  await expect(lines(page).first()).toHaveText(/^V\(tail\)\s*444\.1\smV$/);
  await openList(page).getByRole('button', { name: 'type a value' }).click();
  await expect(openList(page)).toHaveCount(0);
  await expect(design.getByRole('textbox', { name: 'V(tail)' })).toBeFocused();
});

test('a typed number has no list', async ({ page }) => {
  const { row, line } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  await expect(row('node.vdd').locator('[data-number]')).toHaveCount(0);
});

test('the list of a requirement is of the point that the row shows', async ({ page }) => {
  const { row, line } = await open(page, overSupply());
  await expect(line).toContainText('Compliant');
  const margin = (name: RegExp) => row('checks.2').getByRole('button', { name });
  const expression = String.raw`V\(vdd\)−V\(tail\)`;
  // The margin is smallest at the highest supply, and the value in its list is the one there.
  await margin(/^worst margin/).click();
  await expect(lines(page)).toHaveText([
    /^margin of V\(vdd\) - V\(tail\) at VDD\s=\s1\.9\sV\s*\+9\s%$/,
    new RegExp(String.raw`^value\s*${expression}\s*1\.4\d+\sV$`),
    /^limit\s*1\.6\sV$/,
  ]);
  await margin(/^margin/).click();
  await expect(lines(page).nth(1)).toHaveText(
    new RegExp(String.raw`^value\s*${expression}\s*1\.356\sV$`),
  );
});

test('each number of an operating point has its list under Details', async ({ page }) => {
  const { panel, line } = await open(page, whole());
  await expect(line).toContainText('Compliant at tt');
  await sheetTab(panel, 'details');
  const point = panel.locator('[data-op-point="M1"]');
  await point.locator('summary').click();
  await point.getByRole('button', { name: /^gm of M1/ }).click();
  await expect(lines(page).first()).toContainText('gm of M1');
  await expect(openList(page).locator('.eqn')).toHaveAttribute('data-typed', 'gm_id*id');
  // No column of the table holds f_T, so its definition gives it.
  await page.keyboard.press('Escape');
  await point.getByRole('button', { name: /^fT of M1/ }).click();
  await expect(openList(page).locator('.eqn')).toHaveAttribute('data-typed', 'gm/(2*pi*cgg)');
  await expect(lines(page).last()).toContainText(
    'Its parts are read from the table of nmos_demo at',
  );
  await expect(point.getByRole('button', { name: /^ID\/W of M1/ })).toContainText('µA/µm');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 400, height: 800 }, hasTouch: true });

  test('a tap opens each list inside the screen', async ({ page }) => {
    const { row, line } = await open(page, whole());
    await expect(line).toContainText('Compliant at tt');
    const numbers = [
      row('transistors.0').locator('.value.W'),
      row('node.net1'),
      row('checks.1').locator('.value'),
      row('equations.1'),
    ];
    for (const number of numbers) {
      await number.getByRole('button').and(page.locator('[data-number]')).first().tap();
      const list = openList(page);
      await expect(list).toBeVisible();
      const { x, width } = (await list.boundingBox())!;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(400);
      expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
    }
  });
});
