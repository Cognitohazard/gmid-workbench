import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, N, P, slow, table, whole } from './circuit';
import {
  designList,
  loadSheetFile,
  open,
  openSettings,
  pickQuantity,
  sheetList,
  storedTables,
} from './helpers';

// Two designs side by side: `Keep` stores the present design, and `Compare` shows another one beside it.

/** The text that a reader sees, without the label of a column that only a narrow row shows. */
const SHOWN = { useInnerText: true };

/** The bar over the rows of the shown sheet, and the panel that stands under it. */
const comparison = (page: Page) => {
  const sheet = page.locator('.sheet:visible');
  const panel = sheet.locator('[data-compare-panel]');
  const list = panel.locator('.qtrigger');
  return {
    sheet,
    panel,
    list,
    bar: (name: string): Locator => sheet.getByRole('button', { name, exact: true }),
    row: (name: string): Locator =>
      panel.getByRole('row').filter({ has: page.getByRole('rowheader', { name }) }),
    pick: async (name: string): Promise<void> => {
      await list.click();
      await panel.getByRole('option', { name }).click();
    },
  };
};

test('a kept design stands beside the present one, with what differs and both results', async ({
  page,
}) => {
  const { type, line } = await open(page, whole());
  const { bar, panel, row, list } = comparison(page);
  await expect(line).toContainText('Compliant at tt');

  await bar('Keep').click();
  await expect(bar('Kept')).toHaveAttribute('aria-disabled', 'true');
  // A second press stores nothing.
  await bar('Kept').click({ force: true });
  await type('gm/ID of M1', '15');
  await expect(bar('Keep')).toHaveAttribute('aria-disabled', 'false');

  await bar('Compare').click();
  await expect(list).toContainText(/^kept \d\d:\d\d · gm\/ID of M1 12/);
  await expect(row('gm/ID of M1')).toContainText(/12\s+15\s+\+25/, SHOWN);
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*compliant/i);
  await expect(row('Av')).toContainText(/≥\s20\sdB\s+✓\s+25\.61\sdB\s+✓\s+27\.49\sdB\s+\+1\.9\sdB/);
  await expect(row('gate area')).toContainText(/1\.82\sµm²\s+2\.61\sµm²\s+\+43\s%/);
  await panel.getByText('widths', { exact: true }).click();
  await expect(row('W of M1, M2')).toContainText('762.8 nm');

  // The panel stays open while a row beside it changes.
  await type('Av', '30');
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*non-compliant/i);
  await expect(row('Av').last()).toContainText(
    /25\.61\sdB\s+≥\s20\sdB\s+✗\s+27\.49\sdB\s+≥\s30\sdB/,
  );

  // `Escape` closes the open list, and then the panel.
  await list.click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(bar('Compare')).toBeFocused();

  // It does the same from the button that opened it.
  await bar('Compare').click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('the comparison shows which transistor leaves its region, and why a design is undetermined', async ({
  page,
}) => {
  const { type, line } = await open(page, whole());
  const { bar, panel, row } = comparison(page);
  await expect(line).toContainText('Compliant at tt');
  await bar('Keep').click();
  await bar('Compare').click();
  await type('V(vinp)', '0.98');
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*compliant/i);
  await expect(row('saturation')).toHaveCount(0);
  // A lower gm/ID gives M5 a larger V_DSAT than its V_DS.
  await type('gm/ID of M6', '6');
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*non-compliant/i);
  await expect(row('saturation of M5')).toHaveText(
    /✓\s+\+209\smV\s+✗\s+−38\smV\s+−247\smV\s*$/,
    SHOWN,
  );
  await expect(panel.locator('[data-why]')).toHaveCount(0);

  await type('V(vdd)', '0.9');
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*undetermined/i);
  await expect(panel.locator('[data-why]')).toHaveText(
    /^now: V_DS of M1 232\smV\s\/\s300\smV, the start of its table at V\(tail\)\s=\s0\sV\.$/,
  );
});

test('the comparison starts with the design before the last change where the designer has one design', async ({
  page,
}) => {
  const { type } = await open(page, whole());
  const { bar, panel, row, list } = comparison(page);
  await bar('Compare').click();
  await expect(panel).toContainText(
    'The sheet has no other design, and no change to compare with.',
  );
  await type('gm/ID of M3', '7');
  await expect(list).toContainText('before the last change · gm/ID of M3 8');
  await expect(row('gm/ID of M3')).toContainText(/8\s+7/, SHOWN);
  await expect(panel.getByRole('button', { name: 'delete', exact: true })).toHaveCount(0);
});

test('a kept design gives the same results after a reload, and it is deleted after a question', async ({
  page,
}) => {
  const { type } = await open(page, whole());
  const { bar, panel, row } = comparison(page);
  await bar('Keep').click();
  await type('gm/ID of M1', '15');
  await bar('Compare').click();
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*compliant/i);
  const before = await panel.innerText();

  await storedTables(page, 2);
  await page.reload();
  await expect(inPanel(page).design).toBeVisible();
  await bar('Compare').click();
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*compliant/i);
  await expect.poll(() => panel.innerText()).toBe(before);

  // The question starts at `Cancel`, and `Escape` closes the question only.
  const remove = panel.getByRole('button', { name: 'delete', exact: true });
  const question = panel.getByRole('group', { name: /^Delete kept \d\d:\d\d\?$/ });
  await remove.click();
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.click();
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(panel).toContainText('The sheet has no other design');
  await expect(bar('Keep')).toHaveAttribute('aria-disabled', 'false');
  await expect(bar('Compare')).toBeFocused();
});

test('another open sheet is compared by its requirements, without its choices', async ({
  page,
}) => {
  await open(page, whole());
  const sheet = whole({ gain: 15 });
  const change = { IB: { value: 5e-6 }, V_vinp: { operatingRange: { min: '1', max: 1.3 } } };
  const params = sheet.params.map((p) => ({ ...p, ...change[p.name as keyof typeof change] }));
  await loadSheetFile(page, { ...sheet, title: 'half the current', params });
  const { sheet: shown, bar, panel, row, pick } = comparison(page);
  await expect(shown.locator('[data-sheets-open]')).toHaveText('2 open');
  await bar('Compare').click();
  await pick('OTA with a circuit');
  await expect(panel).toContainText('each sheet has its own equations');
  // Half the current gives half the slew rate, which is too small.
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*non-compliant/i);
  await expect(row('Av')).toContainText(/≥\s20\sdB.*≥\s23\.52\sdB/s);
  await expect(row('gate area')).toContainText('−50 %');
  await expect(row('range, asked')).toContainText(/not asked\s+1\sto\s1\.3\sV/);
  await expect(panel.getByText('choices', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('widths', { exact: true })).toHaveCount(0);
});

test('both designs are checked at the conditions of the sheet, and a missing number is said', async ({
  page,
}) => {
  const { type } = await open(page, whole(), [table(N), table(P), table(N, slow), table(P, slow)]);
  const { sheet, bar, row } = comparison(page);
  await sheet.getByRole('button', { name: /^all conditions/ }).click();
  await bar('Keep').click();
  await type('gm/ID of M1', '15');
  await bar('Compare').click();
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*compliant/i);
  // The larger output conductance gives the lower gain.
  await expect(row('Av').locator('[title]').first()).toHaveAttribute(
    'title',
    /^worst at ss\s·\s−40\s°C$/,
  );

  await type('gm/ID of M3', '');
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*undetermined/i);
  await expect(row('Av')).toContainText('not calculated');
  await expect(row('gate area')).toContainText('not calculated');
});

test('a difference never comes from two sets of conditions, or from an earlier design', async ({
  page,
}) => {
  const { type } = await open(page, whole(), [table(N), table(P), table(N, slow), table(P, slow)]);
  const { sheet, bar, row, panel } = comparison(page);
  await bar('Keep').click();
  await type('gm/ID of M1', '15');
  await bar('Compare').click();
  await expect(row('Verdict')).toContainText(/verdict\s*compliant\s*compliant/i);

  // Every state of the row of the gain: the two values, then the difference.
  await panel.evaluate((el) => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    const look = (): void => {
      const cells = [...el.querySelectorAll('[data-verdicts], [data-result]')].slice(0, 3);
      const gain = cells.find((r) => r.textContent?.includes('Av'));
      const said = [cells[0], gain].map((r) =>
        [...(r?.querySelectorAll('[role=cell]') ?? [])].map((c) =>
          c.textContent?.replace(/\s+/g, ' ').trim(),
        ),
      );
      const state = said.map((s) => s.join(' | ')).join(' || ');
      if (w.seen.at(-1) !== state) w.seen.push(state);
    };
    look();
    new MutationObserver(look).observe(el, {
      ...{ subtree: true, childList: true, characterData: true, attributes: true },
    });
  });
  /** What stood in the panel while `change` was calculated, and after that. */
  const seen = async (change: () => Promise<void>): Promise<string[]> => {
    await change();
    await expect(panel).not.toContainText('calculating');
    return page.evaluate(() => {
      const w = window as unknown as { seen: string[] };
      return w.seen.splice(0, w.seen.length - 1);
    });
  };
  const last = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen[0]);
  const changes = [
    () => sheet.getByRole('button', { name: /^all conditions/ }).click(),
    () => type('gm/ID of M1', '20'),
  ];
  for (const change of changes) {
    const before = await last();
    const [first, ...during] = await seen(change);
    expect(first).toBe(before);
    expect(await last()).not.toBe(before);
    expect(during.length).toBeGreaterThan(0);
    for (const state of during) {
      expect(state).toContain('calculating');
      // The old numbers stay without a mark and without a difference.
      expect(state).toMatch(/\d dB \| .*\d dB \| $/);
      expect(state).not.toMatch(/calculating \| calculating.*[✓✗]/);
    }
  }
});

test('the list opens the comparison with a netlist, and the cursor comes back', async ({
  page,
}) => {
  await open(page, whole());
  const { sheet, bar, panel, pick } = comparison(page);
  await expect(sheet.locator('[data-netlist-compare]')).toHaveCount(0);
  await bar('Compare').click();
  await pick('a netlist…');
  await expect(panel).toBeHidden();
  const dialog = page.getByRole('dialog', { name: /netlist/i });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(bar('Compare')).toBeFocused();
});

test('another sheet from the list opens beside a sheet, which keeps its designs', async ({
  page,
}) => {
  const { type, field } = await open(page, whole());
  const { sheet, bar } = comparison(page);
  await bar('Keep').click();
  await type('gm/ID of M1', '15');
  const pick = (value: string) => pickQuantity(sheetList(sheet), value);
  const count = sheet.locator('[data-sheets-open]');
  await expect(count).toHaveText('1 open');

  await pick('0:0');
  await expect(count).toHaveText('2 open');
  await pick('open:0');
  await pick('empty');
  await expect(count).toHaveText('3 open');
  // A sheet that is still empty gives its place to the next one.
  await pick('0:0');
  await expect(count).toHaveText('3 open');

  await pick('open:0');
  await expect(field('gm/ID of M1')).toHaveValue('15');
  await bar('Compare').click();
  await expect(comparison(page).list).toContainText(/^kept \d\d:\d\d · gm\/ID of M1 12/);
  await expect(bar('Undo')).toHaveAttribute('aria-disabled', 'false');
});

test('settings list each design of a sheet that has several, and delete one', async ({ page }) => {
  await open(page, whole());
  const { sheet, bar } = comparison(page);
  const settings = await openSettings(page, 'stored');
  const designs = settings.locator('[data-stored-design]');
  await expect(designs).toHaveCount(0);
  await page.keyboard.press('Escape');
  await bar('Keep').click();
  await openSettings(page, 'stored');
  await expect(designs).toHaveCount(2);
  await expect(designs.nth(1)).toContainText(/^kept \d\d:\d\d.*OTA with a circuit · .*B/s);
  // The open one gives its place to the other.
  await designs.first().getByRole('button', { name: 'Delete' }).click();
  await expect(designs).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(designList(sheet)).toContainText(/kept \d\d:\d\d/);
});
