// A length that the sheet gives to the search: the list that says who sets it, the found length with
// its bar and its reasons, what the panel shows while a search runs and after it was stopped, a
// length that no search finds, two lengths in their order, and a click on the map that takes a length
// back from the search. The numbers are the synthetic device's.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { addSheet, loadDemo, loadDemoPair, pickSheet, sheetTab } from './helpers';

const value = (sp: Locator, name: string) => sp.locator(`.svar[data-param="${name}"] .num`);
const list = (sp: Locator, name: string) => sp.locator(`[data-prefer="${name}"]`);
const line = (sp: Locator, name: string) => sp.locator(`[data-found="${name}"]`);

async function type(sp: Locator, name: string, text: string) {
  await value(sp, name).fill(text);
  await value(sp, name).press('Enter');
}

/** The 5T OTA with an offset target that a load length can meet, and a gain that a short one
 *  misses. */
async function ota(page: Page) {
  await page.goto('/');
  await loadDemoPair(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await type(sp, 'vos_target', '30m');
  await type(sp, 'Av_target', '28.3');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  return sp;
}

test('a length is found from the requirements, with its reasons, and typed again', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sp = await ota(page);

  // Only the lengths that the designer chooses have the list.
  await expect(sp.locator('[data-prefer]')).toHaveCount(3);
  await expect(list(sp, 'gm_id_ld')).toHaveCount(0);
  await expect(list(sp, 'L_ld')).toHaveValue('');

  await list(sp, 'L_ld').selectOption('min');
  await expect(line(sp, 'L_ld')).toHaveText('offset sets it · was\u00a0600\u00a0nm · ▸ why');
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');
  await expect(value(sp, 'L_ld')).not.toBeEditable();
  // The offset just holds at the end of the range where it is tightest. The input headroom is
  // advisory here, so it can fail at the found length, and the headline names it.
  await expect(sp.locator('[data-check-sub="offset-spec"] [data-worst-at]')).toHaveText(
    /^worst \+1\u00a0% at tt, CM_dc\u00a0=\u00a01\.35\u00a0V$/,
  );
  await expect(sp.locator('[data-verdict-sentence]')).toContainText(
    /✗ input headroom [\d.]+\u00a0mV \/ 100\u00a0mV at CM_dc\s=\s1\.35\u00a0V, advisory/,
  );
  await expect(sp.locator('[data-sets-length]')).toHaveText('· sets L of ld');
  await expect(sp.locator('[data-check-sub="offset-spec"] [data-sets-length]')).toHaveCount(1);

  await sp.locator('[data-length-toggle="L_ld"]').click();
  const why = sp.locator('[data-length-why="L_ld"]');
  await expect(why).toContainText('L of ld · shortest preferred · shared by ldr and ld');
  await expect(why.locator('[data-found-lines]')).toContainText(
    '460\u00a0nm passes every critical requirement.',
  );
  await expect(why.locator('[data-found-lines]')).toContainText(
    'One 5\u00a0nm step shorter, the offset fails at CM_dc = 1.35\u00a0V.',
  );
  await expect(why.locator('[data-allowed-row]')).toContainText([
    'from 460\u00a0nm',
    'from 300\u00a0nm',
  ]);
  await expect(why.locator('[data-allowed-row]')).toContainText(['offset', 'gain']);
  await expect(why.locator('[data-tried]')).toHaveText(['✗', '✓', '✓', '✓']);

  // A range is what the designer accepts. The table's own ends stand in its empty fields.
  const from = why.locator('[data-range-end="min"]');
  await expect(from).toHaveAttribute('placeholder', '180 n');
  await from.fill('600n');
  await from.press('Enter');
  await expect(line(sp, 'L_ld')).toContainText('your range sets it · was\u00a0460\u00a0nm');
  await expect(value(sp, 'L_ld')).toHaveValue('600 n');
  // A range past the table holds no length, so there is no bar of it.
  await from.fill('5u');
  await from.press('Enter');
  await expect(value(sp, 'L_ld')).toHaveValue('none');
  await expect(why.locator('[data-found-lines]')).toContainText(
    'Type a range between 180\u00a0nm and 2\u00a0µm.',
  );
  await expect(why.locator('[data-length-bar]')).toHaveCount(0);
  await from.fill('');
  await from.press('Enter');
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');

  // Typed again, the number stays and is the designer's to edit.
  await list(sp, 'L_ld').selectOption('');
  await expect(line(sp, 'L_ld')).toHaveCount(0);
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');
  await expect(value(sp, 'L_ld')).toBeEditable();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  expect(errors).toEqual([]);
});

test('while a length is searched the numbers carry no verdict, and a stopped search says so', async ({
  page,
}) => {
  const sp = await ota(page);
  const verdict = sp.locator('[data-feasibility]');
  await list(sp, 'L_ld').selectOption('min');
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');
  await expect(verdict).toHaveAttribute('data-verdict', 'feasible');

  // A slider that is held starts no search: the design at the last length follows it.
  const slider = sp.locator('.svar[data-param="gm_id_ld"] .sld');
  await slider.evaluate((el: HTMLInputElement) => {
    el.value = '9';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(sp.locator('[data-finding]')).toHaveText(
    'Release the slider to find the shortest L of ld. The numbers below are at 460\u00a0nm, the length before your edit.',
  );
  await expect(verdict).toHaveAttribute('data-verdict', 'not-calculated');
  await expect(sp.locator('[data-compliance]')).toHaveCount(0);
  await expect(sp.locator('[data-check="gain-spec"] .g')).toBeHidden();
  await expect(sp.locator('[data-range-end][data-verdict]').first()).toHaveAttribute(
    'data-verdict',
    'not-calculated',
  );
  await expect(line(sp, 'L_ld')).toHaveText('waits for the slider');

  // Released, the search starts. It is stopped in the same frame, before it can end.
  await slider.evaluate(async (el: HTMLInputElement) => {
    el.dispatchEvent(new Event('change', { bubbles: true }));
    while (!document.querySelector('[data-find-stop]'))
      await new Promise((r) => requestAnimationFrame(r));
    const stop = document.querySelector<HTMLButtonElement>('[data-find-stop]')!;
    stop.focus();
    stop.click();
  });
  await expect(line(sp, 'L_ld')).toHaveText('out of date · find again');
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');
  await expect(sp.locator('[data-out-of-date]')).toHaveText(
    'The shortest L of ld was not found, because the search stopped. The design is at 460\u00a0nm, the length before your edit.',
  );
  // The verdict is then the one of the design at that length.
  await expect(verdict).not.toHaveAttribute('data-verdict', 'not-calculated');

  // The netlist is refused, with the way out. Then the keyboard goes on from the button it was on.
  await sp.locator('[data-find-again]').press('Enter');
  await expect(line(sp, 'L_ld')).toContainText('offset sets it');
  await expect(sp.locator('[data-length-toggle="L_ld"]')).toBeFocused();
  await expect(sp.locator('[data-out-of-date]')).toHaveCount(0);
});

test('a found length is kept with the sheet, and opening it starts no search', async ({ page }) => {
  const sp = await ota(page);
  await list(sp, 'L_ld').selectOption('min');
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');
  await expect(line(sp, 'L_ld')).toContainText('offset sets it');
  await page.waitForTimeout(500); // the bench is stored after a pause

  await page.reload();
  await loadDemoPair(page);
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');
  await expect(line(sp, 'L_ld')).toHaveText('found · ▸ why');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');

  // The reasons are not stored. They are calculated when they are asked for.
  await sp.locator('[data-length-toggle="L_ld"]').click();
  await expect(line(sp, 'L_ld')).toHaveText('offset sets it · ▾ why');
  await expect(sp.locator('[data-allowed-row]')).toHaveCount(2);
});

test('where no length passes, the design is undetermined and the reasons say what to change', async ({
  page,
}) => {
  const sp = await ota(page);
  await list(sp, 'L_ld').selectOption('min');
  await type(sp, 'vos_target', '10m');

  await expect(value(sp, 'L_ld')).toHaveValue('none');
  await expect(sp.locator('[data-verdict-sentence]')).toHaveText(
    'Undetermined at tt: offset fails at every tried L of ld.',
  );
  await expect(line(sp, 'L_ld')).toHaveText('offset fails at every length · ▸ why');
  await expect(sp.locator('[data-check-sub="gain-spec"]')).toContainText(
    'Not calculated, because no L of ld was found.',
  );
  // The tail node waits for the length too, so no search ran for it.
  await expect(sp.locator('[data-search="V_tail"]')).toHaveText('not calculated');
  // Nothing on the panel reads as a failure or as a fault of the sheet.
  await expect(sp.locator('.srules .g.fail')).toHaveCount(0);
  await expect(sp.locator('[data-warnings]')).toHaveCount(0);

  await sp.locator('[data-length-toggle="L_ld"]').click();
  await expect(sp.locator('[data-found-lines]')).toContainText(
    'Its best margin is −36\u00a0%, at 2\u00a0µm.',
  );
});

test('two lengths are found one after the other, in the order the designer sets', async ({
  page,
}) => {
  const sp = await ota(page);
  await list(sp, 'L_ld').selectOption('min');
  await list(sp, 'L_in').selectOption('min');
  await expect(line(sp, 'L_ld')).toHaveText(/^1st · /);
  await expect(line(sp, 'L_in')).toHaveText(/^2nd · .* why$/);
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');

  // The first is found with the second at the length typed for it.
  await sp.locator('[data-length-toggle="L_ld"]').click();
  const why = sp.locator('[data-length-why="L_ld"]');
  await expect(why.locator('[data-found-lines]')).toContainText(
    'With L of in at 1\u00a0µm, 460\u00a0nm passes every critical requirement.',
  );
  await expect(why.locator('[data-find-start="L_in"]')).toHaveValue('1 µ');

  // Until both are found again, the design at the two earlier lengths is on the screen.
  const slider = sp.locator('.svar[data-param="gm_id_ld"] .sld');
  const move = (to: string, event: string) =>
    slider.evaluate(
      (el: HTMLInputElement, [v, e]) => {
        el.value = v;
        el.dispatchEvent(new Event(e, { bubbles: true }));
      },
      [to, event],
    );
  const at = await slider.inputValue();
  await move('9', 'input');
  await expect(sp.locator('[data-finding]')).toContainText('Release the slider to find');
  await expect(sp.locator('[data-check="gain-spec"]')).toContainText('dB');
  await expect(sp.locator('[data-warnings]')).toHaveCount(0);
  await move(at, 'input');
  await move(at, 'change');
  await expect(line(sp, 'L_in')).toHaveText(/^2nd · .* why$/);

  // Where the first is not found, the second waits for it, and the reasons name its typed value.
  await type(sp, 'vos_target', '10m');
  await expect(line(sp, 'L_in')).toHaveText('2nd · waits for L of ld · ▸ why');
  await expect(value(sp, 'L_ld')).toHaveValue('none');
  await expect(value(sp, 'L_in')).toHaveValue('—');
  await expect(why.locator('[data-found-lines]')).toContainText(
    'In this search, L of in was at 1\u00a0µm, the length you typed.',
  );
  await expect(sp.locator('[data-check-sub="gain-spec"]')).toContainText(
    'Not calculated, because no L of ld was found.',
  );
  await type(sp, 'vos_target', '30m');
  await expect(value(sp, 'L_ld')).toHaveValue('460 n');

  await why.locator('[data-find-place]').selectOption('1');
  await expect(line(sp, 'L_in')).toHaveText(/^1st · .* why$/);
  await expect(line(sp, 'L_ld')).toHaveText(/^2nd · .* why$/);
  await expect(why.locator('[data-find-start]')).toHaveCount(0);
});

test('a sweep, a map and the sensitivities say at which found length they are', async ({
  page,
}) => {
  const sp = await ota(page);
  await list(sp, 'L_ld').selectOption('min');
  await expect(line(sp, 'L_ld')).toContainText('offset sets it');
  const kept = sp.locator('[data-kept-lengths]:visible');
  const stays =
    'L of ld stays at 460\u00a0nm here, the length found for the design as set. After an edit, it is found again.';

  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('I_tail');
  await expect(kept).toHaveText(stays, { timeout: 30_000 });
  await expect(sp.locator('[data-sweep-window]')).toContainText(
    /^With L of ld at 460\u00a0nm, the sheet is feasible for /,
  );
  // A sweep of the length itself keeps no length.
  await sp.locator('.swsel select').selectOption('L_ld');
  await expect(sp.locator('[data-sweep-window]')).toContainText(
    /^The sheet is feasible for L of ld /,
    {
      timeout: 30_000,
    },
  );
  await expect(kept).toHaveCount(0);

  await sheetTab(sp, 'sensitivity');
  await sp.locator('.sensb').click();
  await expect(kept).toHaveText(
    'When another choice changes, L of ld stays at 460\u00a0nm. After an edit, it is found again.',
    { timeout: 30_000 },
  );
});

test('a click on the map types a length that was found, and undo gives it back to the search', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await list(sp, 'L').selectOption('max');
  await expect(line(sp, 'L')).toContainText('why');
  const found = await value(sp, 'L').inputValue();

  await sheetTab(sp, 'sweep');
  await sp.locator('.swsel select').selectOption('gm_id');
  await sp.locator('.swsel2 select').selectOption('L');
  const cells = sp.locator('[data-sweep-map] .smapc');
  await expect(cells).toBeVisible({ timeout: 30_000 });
  const box = (await cells.boundingBox())!;
  await cells.click({ position: { x: box.width - 4, y: box.height - 4 } });
  await expect(list(sp, 'L')).toHaveValue('');
  await sp.locator('[data-map-set] button', { hasText: 'undo' }).click();
  await expect(list(sp, 'L')).toHaveValue('max');
  await expect(value(sp, 'L')).toHaveValue(found);
});
