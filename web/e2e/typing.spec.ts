import { test, expect, type Locator, type Page } from '@playwright/test';
import { expressionField, loadDemo, pickQuantity, typeExpression } from './helpers';

// The field in which a designer types an expression: the list that completes a name, and the message
// at a mistake, whose buttons correct it.

/** The Y field of the first chart, which draws gm/ID when the field opens. */
async function openField(page: Page): Promise<{ panel: Locator; y: Locator; title: Locator }> {
  await page.goto('/');
  await loadDemo(page);
  const panel = page.locator('.grid .panel').first();
  await pickQuantity(panel.locator('.qpick').first(), '__custom__');
  const y = expressionField(panel, 'Y');
  await expect(y).toBeFocused();
  return { panel, y, title: panel.locator('.ptitle') };
}

test('the list completes a name with the keys alone', async ({ page }) => {
  const { panel, y, title } = await openField(page);
  const list = panel.getByRole('listbox', { name: 'names' });
  const chosen = list.getByRole('option', { selected: true });
  const before = await y.inputValue();

  // The list opens at the second letter, with its first name chosen.
  await y.fill('');
  await y.pressSequentially('g');
  await expect(list).toHaveCount(0);
  await y.pressSequentially('m/gd');
  await expect(list.getByRole('option')).toHaveCount(1);
  await expect(chosen).toContainText(/gds\s*output conductance\s*S/);
  // Enter takes the name, and a second Enter accepts the line.
  await y.press('Enter');
  await expect(y).toHaveValue('gm/gds');
  await expect(list).toHaveCount(0);
  await y.press('Enter');
  await expect(title).toContainText('ds');

  // Down and up move through the names, past the end to the start, and Tab takes one.
  await y.fill('');
  await y.pressSequentially('cg');
  const names = await list.locator('.name').allInnerTexts();
  expect(names.length).toBeGreaterThan(2);
  await y.press('ArrowDown');
  await expect(chosen.locator('.name')).toHaveText(names[1]);
  await y.press('ArrowUp');
  await y.press('ArrowUp');
  await expect(chosen.locator('.name')).toHaveText(names[names.length - 1]);
  await y.press('ArrowDown');
  await y.press('Tab');
  await expect(y).toHaveValue(names[0]);
  await expect(y).toBeFocused();

  // A function comes with its bracket.
  await y.fill('');
  await y.pressSequentially('sq');
  await y.press('Enter');
  await expect(y).toHaveValue('sqrt(');

  // Escape closes the list, and then gives the accepted line back.
  await y.pressSequentially('gm');
  await expect(list).toBeVisible();
  await y.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(y).toHaveValue('sqrt(gm');
  await y.press('Escape');
  await expect(y).toHaveValue('gm/gds');
  expect(before).not.toBe('gm/gds');
});

test('a click takes a name from the list, and the field keeps the focus', async ({ page }) => {
  const { panel, y } = await openField(page);
  await y.fill('');
  await y.pressSequentially('2*vth + vd');
  await panel.getByRole('option', { name: /^vdsat/ }).click();
  await expect(y).toHaveValue('2*vth + vdsat');
  await expect(y).toBeFocused();
});

test('each mistake says what is wrong, and a button corrects it', async ({ page }) => {
  const { panel, y } = await openField(page);
  const canvas = panel.locator('canvas').first();
  for (const [line, says, buttons, corrected] of [
    ['2 gm/id', 'A * is missing.', ['add it'], '2*gm/id'],
    ['gmm/id', 'gmm is not defined.', ['use gm'], 'gm/id'],
    ['gain*gm', 'gain is not defined.', []],
    ['gm2/gm', 'gm2 is not defined. The slope of gm along V_GS is dgm.', []],
    ['20*log(av0)', 'log has two meanings.', ['use log10', 'use ln'], '20*log10(av0)'],
    [
      'gm*ro || 10k',
      'Put the parallel part in brackets.',
      ['use gm*(ro || 10k)'],
      'gm*(ro || 10k)',
    ],
    ['cgg || cgd', 'Capacitors in parallel add.', ['use cgg + cgd'], 'cgg + cgd'],
    ['gm || gds', 'Conductances in parallel add.', ['use gm + gds'], 'gm + gds'],
    ['ro || gm', '|| is for resistances only.', []],
    ['10K*gm', '10K has two meanings.', ['use 10k', 'use 10'], '10k*gm'],
    ['4k*T*gm', '4k has two meanings.', ['use 4e3', 'use 4*k'], '4e3*T*gm'],
    ['id*1.5V', 'A number has no unit here.', ['use 1.5'], 'id*1.5'],
    ['sqrt gm', 'Put what sqrt reads in brackets.', []],
  ] as [string, string, string[], string?][]) {
    await typeExpression(y, line);
    await expect(y, line).toHaveValue(line);
    await expect(panel.locator('.wrong'), line).toContainText(says);
    const offered = panel.locator('.wrong').getByRole('button');
    await expect(offered, line).toHaveText(buttons);
    await expect(canvas, line).toBeVisible();
    if (corrected === undefined) continue;
    await offered.first().click();
    await expect(y, line).toHaveValue(corrected);
    await expect(y, line).not.toHaveAttribute('aria-invalid');
    await expect(panel.locator('.perr'), line).toHaveCount(0);
  }
});

test('a mistake leaves the chart on the last expression, and the keys reach its button', async ({
  page,
}) => {
  const { panel, y, title } = await openField(page);
  await typeExpression(y, 'gds');
  const drawn = (await title.textContent())!;
  await y.fill('gmm');
  await y.press('Enter');
  await expect(y).toHaveAttribute('aria-invalid', 'true');
  await expect(panel.locator('.mark')).toHaveText('gmm');
  await expect(title).toHaveText(drawn);
  await expect(panel.locator('canvas').first()).toBeVisible();

  // Escape gives the accepted line back, with no message.
  await y.press('Escape');
  await expect(y).toHaveValue('gds');
  await expect(y).not.toHaveAttribute('aria-invalid');

  // The message goes when the mistake is gone from the text.
  await y.fill('gmm');
  await y.press('Enter');
  await expect(panel.locator('.wrong')).toBeVisible();
  await y.fill('gm');
  await expect(panel.locator('.wrong')).toHaveCount(0);

  await y.fill('gmm');
  await y.press('Enter');
  await y.press('Tab');
  await expect(panel.getByRole('button', { name: 'use gm' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(y).toHaveValue('gm');
  await expect(title).not.toHaveText(drawn);
});

test('on a phone, the list and the message stay inside the window', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  const { panel, y } = await openField(page);
  const inside = async (el: Locator): Promise<void> => {
    const box = (await el.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(400);
  };
  await y.fill('');
  await y.pressSequentially('gm*ro/(1 + gm*ro)*cg');
  await expect(panel.getByRole('listbox')).toBeVisible();
  await inside(panel.getByRole('listbox'));
  // Each name stays on one line.
  for (const name of await panel.locator('.offers .name').all())
    expect((await name.boundingBox())!.height).toBeLessThan(24);
  await y.press('Escape');
  await typeExpression(y, 'gm*ro || 10k');
  await inside(panel.locator('.wrong'));
  await inside(panel.locator('.wrong').getByRole('button'));
});
