// What the sheet panel reads in the designer's words: a check by its label in the verdict
// sentence, a check over a formula in its short form, a field without the unit its label carries,
// warnings that say the same of several blocks folded into one line, the corners checkbox naming
// every corner it counts, the sensitivity table's units, and the corners list naming every corner
// the count counts over several conditions.

import { test, expect, type Page } from '@playwright/test';
import {
  addSheet,
  confirmImport,
  loadDemo,
  loadDemoPair,
  pickSheet,
  selectCondition,
  selectTable,
  splitAcrossLines,
  sheetSide,
  sheetTab,
} from './helpers';

async function fiveT(page: Page) {
  await addSheet(page);
  const sp = page.locator('.grid .panel').last();
  await pickSheet(sp, '5T OTA');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'non-compliant');
  return sp;
}

test('sheet panel: checks, fields and warnings read in the designer’s words', async ({ page }) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await fiveT(page);

  // The verdict sentence quotes the failing check by its label, and links to its row.
  const quoted = sp.locator('[data-verdict-reason] [data-ref="requirement::offset-spec"]').first();
  await expect(quoted).toHaveText('offset');

  // A check whose left side is a formula reads as its label against its limit; the whole relation
  // opens with its note, on a click.
  const sat = sp.locator('.srules tr:has([data-note-toggle="input-sat-margin"])');
  await expect(sp.locator('[data-check-sub="input-sat-margin"] .rrel')).toHaveText(
    'input headroom ≥ 100\u00a0mV',
  );
  await sat.locator('[data-note-toggle="input-sat-margin"]').click();
  await expect(sp.locator('[data-note="input-sat-margin"]')).toContainText('relation min(');
  // A check over a name reads as written. The distance around the sign is no text.
  await expect(sp.locator('[data-check-sub="gain-spec"] .rrel')).toHaveText(/^Av≥Av/);

  // A field shows its value with the prefix only; its label carries the unit.
  await expect(sp.locator('.svar[data-param="CL"] .num')).toHaveValue('2 p');
  // A field never wraps: it shows, and copies out, an ordinary space between number and prefix.
  expect(await sp.locator('.svar[data-param="CL"] .num').inputValue()).not.toMatch(/\u00a0/);
  await expect(sp.locator('.svar[data-param="CL"]')).toContainText('F');

  // The two p-channel blocks name no device and are bound to the one p-channel table loaded; the
  // notes say so in one line, and no polarity warning is left.
  const bound = sp.locator('[data-bound-note]');
  await expect(bound).toHaveCount(1);
  await expect(bound).toHaveText(
    'blocks ldr and ld name no device and declare polarity p; they are sized on pmos_twin, the one p-channel device loaded',
  );
  await expect(bound.locator('code')).toHaveText(['ldr', 'ld', 'pmos_twin']);
  await expect(
    sp.locator('[data-warnings] .pwarn').filter({ hasText: 'names no device' }),
  ).toHaveCount(0);

  // The corners checkbox names each corner it counts: both ends and the design value.
  await expect(sp.locator('[data-corner-axis="CM_dc"]')).toHaveText(
    'CM_dc at 1\u00a0V, 1.1\u00a0V (design) and 1.35\u00a0V',
  );
});

test('sensitivity: the margin column names its unit and reads one way; values carry no unit', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await fiveT(page);
  await sheetTab(sp, 'sensitivity');
  await sp.getByRole('button', { name: 'sensitivities' }).click();
  const sens = sp.locator('[data-sensitivity-view]');
  await expect(sens).toBeVisible({ timeout: 60_000 });
  // The limiting check is the offset, in volts: the head says so, and every cell is three
  // significant figures and a prefix.
  await expect(sens.locator('[data-margin-head]')).toHaveText('margin (V), +1\u00a0%');
  const steps = await sens.locator('td[data-margin-step]').allInnerTexts();
  expect(steps.length).toBeGreaterThan(0);
  for (const s of steps.filter(Boolean))
    expect(s).toMatch(/^(?:[+−][\d.]+(\u00a0[fpnµmkMG])?|0\.00)$/);
  // Three figures in every cell, trailing zeros kept (+66.0 µ, not +66 µ); a zero reads 0.00.
  const moved = steps.filter((s) => s && s !== '0.00');
  for (const s of moved) expect(s.replace(/[^\d]/g, '').replace(/^0+/, '').length).toBe(3);
  // One prefix for the whole column: the prefix of its largest value.
  const prefixes = new Set(moved.map((s) => s.split(' ')[1] ?? ''));
  expect(prefixes.size).toBe(1);
  // The knob's value and step read as its field does: the prefix only, the unit by the knob.
  const tail = sens.locator('tr[data-knob="I_tail"]');
  await expect(tail.locator('td[data-value]')).toHaveText('20 µ');
  // The knob's name is the cell after its Probe tick.
  await expect(tail.locator('td').nth(1)).toContainText('tail current');
  await expect(tail.locator('td').nth(1)).toContainText('A');

  // The decisions table names its rows in words, and no two alike: the sheet's own C_gg,in and the
  // input block's C_gg read apart.
  const decisions = sp.locator('[data-decisions-view]');
  const names = await decisions.locator('tbody th').allInnerTexts();
  expect(names.length).toBeGreaterThan(10);
  expect(new Set(names).size).toBe(names.length);
  await expect(decisions.locator('th[data-result="cgg_in"]')).toHaveText('Cgg,in');
  await expect(decisions.locator('th[data-result="in__cgg"]')).toHaveText('Cgg of in');

  // The device-property table names its rows and columns the same way, no two rows alike: a
  // block's value as the quantity of that block, a requirement by the panel's label for it, each
  // column by its symbol. The toggle shows the scripting names.
  await sp.locator('[data-properties-button]').click();
  const props = sp.locator('[data-properties-view]');
  await expect(props).toBeVisible({ timeout: 60_000 });
  // Two groups, as the sensitivity table separates them, and no two rows alike within a group.
  await expect(props.locator('tr[data-group="results"]')).toHaveText('results');
  await expect(props.locator('tr[data-group="checks"]')).toHaveText('requirements and checks');
  for (const g of ['results', 'checks']) {
    const rows = await props.locator(`th[data-row-group="${g}"]`).allInnerTexts();
    expect(rows.length).toBeGreaterThan(3);
    expect(new Set(rows).size).toBe(rows.length);
  }
  // The sheet's result GBW and its requirement labelled GBW each read plain GBW, one per group,
  // with no scripting name beside either.
  await expect(props.locator('th[data-row-group="results"][data-row="GBW"]')).toHaveText('GBW');
  await expect(props.locator('th[data-row-group="checks"][data-row="gbw-spec"]')).toHaveText('GBW');
  // The notes name columns as the table does, and one line names every table that lacks the
  // same columns.
  await expect(
    props
      .locator('p[data-note]', { hasText: 'Nothing here moves with' })
      .first()
      .locator('sub')
      .first(),
  ).toBeVisible();
  await expect(props.locator('p[data-note]', { hasText: /^The tables of / })).toHaveCount(1);
  await expect(props.locator('p[data-note]', { hasText: /^The table of / })).toHaveCount(0);
  await expect(props.locator('th[data-row="in__gm"]')).toHaveText('gm of in');
  await expect(props.locator('th[data-row="gain-spec"]')).toHaveText('gain');
  // A check of a block it refuses reads by the panel's words for it too, not by its id.
  const region = props.locator('th[data-row="in.region"]');
  await expect(region).toBeVisible();
  await expect(region).not.toHaveText('in.region');
  await expect(region).toContainText('in');
  await expect(props.locator('th[data-column="cgg"]').first().locator('sub')).toHaveText('gg');
  await props.locator('[data-show-names]').click();
  await expect(props.locator('th[data-row="gain-spec"]')).toHaveText('gain-spec');
  await expect(
    props
      .locator('p[data-note]', { hasText: 'Nothing here moves with' })
      .first()
      .locator('code')
      .first(),
  ).toBeVisible();
  await expect(props.locator('th[data-column="cgg"]').first()).toHaveText('cgg');
});

test('corners: over several conditions the list names every corner the count counts', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo.mostab.csv',
      'e2e/fixtures/demo-ss.mostab.csv',
      'e2e/fixtures/pmos-twin.mostab.csv',
      'e2e/fixtures/pmos-twin-ss.mostab.csv',
    ]);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  const sp = await fiveT(page);
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  const count = sp.locator('[data-compliance]');
  await expect(count).toHaveText(/^Complies at \d+ of 6 corners/);
  // Three at the condition shown, three under the other, each group named by its condition.
  await expect(sp.locator('.sedge')).toHaveCount(6);
  await expect(sp.locator('[data-corners-at]')).toHaveCount(1);
  await expect(sp.locator('[data-corners-at] .sedge[data-design-point]')).toHaveCount(1);
  await expect(sp.locator('[data-corners-at] .sedge[data-range-end]')).toHaveCount(2);
  // The count wraps in a narrow panel, and the badge beside it that passes keeps its green.
  const colour = (selector: string) =>
    sp
      .locator(selector)
      .first()
      .evaluate((e) => getComputedStyle(e).color);
  const ok = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--ok)';
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  await expect(sp.locator('.wireb')).toHaveText('wiring clean');
  expect(await colour('.wireb')).toBe(ok);
});

test('corners: a condition with no table for a device gives its reason once', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo.mostab.csv',
      'e2e/fixtures/demo-ss.mostab.csv',
      'e2e/fixtures/pmos-twin.mostab.csv',
    ]);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  const sp = await fiveT(page);
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  // The engine ran no corner at ss, so the group gives the one reason, and its chips do not.
  const ss = sp.locator('[data-corners-at="ss@-40"]');
  await expect(ss.locator('[data-shared-reason]')).toContainText('has no table at ss');
  await expect(ss.locator('.sedge')).toHaveCount(3);
  await expect(ss.locator('.sedge', { hasText: 'has no table' })).toHaveCount(0);
});

test('a feasible headline names each corner that gave no answer, and why', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  // The 5T OTA's p-channel loads are bound to the one p-channel device loaded.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/pmos-twin.mostab.csv');
  await confirmImport(page);
  await selectTable(page, 'nmos_demo');
  const sp = await fiveT(page);
  // Relax the offset target so the design holds where it was sized, and claim a common-mode
  // range whose upper end no tail-node position reaches.
  const vos = sp.locator('.svar[data-param="vos_target"] .num');
  await vos.fill('20m');
  await vos.press('Enter');
  const hi = sp.locator('.svar[data-param="CM_hi"] .num');
  await hi.fill('1.7');
  await hi.press('Enter');
  await expect(sp.locator('[data-compliance]')).toContainText('1 undetermined');
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  const lead = sp.locator('[data-verdict-sentence] .slead');
  // The clause names the tightest of the Requirements group — the offset, though a physical limit
  // (the common mode, +10 %) is nearer its own — in the designer's form, the label not opening it.
  await expect(lead).toContainText(
    /^Feasible at tt: every requirement holds at the design point; the tightest critical one is offset, 16\.16\u00a0mV against at most 20\u00a0mV, margin \+19\u00a0%\./,
  );
  const tight = lead.locator('[data-tightest]');
  await expect(tight.locator('[data-ref="requirement::offset-spec"]')).toHaveText('offset');
  // The badge stays the verdict where the design was sized; the headline says the open corner.
  await expect(lead.locator('[data-open-corner]')).toHaveCount(1);
  await expect(lead.locator('[data-open-corner]')).toHaveText(
    'At CM_dc\u00a0=\u00a01.7\u00a0V, the result is undetermined.',
  );
  // The reason follows as a sentence of its own, in the engine's words.
  await expect(lead.locator('[data-open-reason]')).toHaveText(/^No value of V_tail .+\.$/);
  // On a narrow window the undetermined chip wraps its reason; nothing is cut.
  await page.setViewportSize({ width: 400, height: 900 });
  // The headline wraps around a name and its value, never inside them: "CM_dc = 1.7 V" and each
  // number with its unit stay on one line.
  expect(
    await splitAcrossLines(lead, /\w+\s=\s[\d.]+\s[pnµm]?V|[\d.]+\s[pnµm]?V|[\d.]+\s%/g),
  ).toEqual([]);
  const chip = sp.locator('.sedge[data-range-end][data-verdict="undetermined"]');
  await expect(chip).toContainText('No value of V_tail makes CM_in equal to CM_dc');
  const cut = await chip.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(cut).toBe(false);
});

test('over several conditions the feasible headline says each open corner once per condition', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo.mostab.csv',
      'e2e/fixtures/demo-ss.mostab.csv',
      'e2e/fixtures/pmos-twin.mostab.csv',
      'e2e/fixtures/pmos-twin-ss.mostab.csv',
    ]);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  const sp = await fiveT(page);
  for (const [name, v] of [
    ['vos_target', '20m'],
    ['CM_hi', '1.7'],
  ]) {
    const f = sp.locator(`.svar[data-param="${name}"] .num`);
    await f.fill(v);
    await f.press('Enter');
  }
  await sp.locator('[data-corner-conditions] [data-mode="all"]').click();
  await expect(sp.locator('[data-compliance]')).toContainText('undetermined');
  const open = sp.locator('[data-verdict-sentence] [data-open-corner]');
  await expect(open.first()).toBeVisible();
  // Each sentence names where; no two sentences say the same thing.
  const texts = await open.allInnerTexts();
  expect(new Set(texts).size).toBe(texts.length);
  for (const t of texts) expect(t).toMatch(/^At .+, the result is undetermined/);
});

test('device properties: at 400 px the table scrolls inside its own box and the page does not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await fiveT(page);
  await sheetTab(sp, 'sensitivity');
  await sp.getByRole('button', { name: 'sensitivities' }).click();
  await expect(sp.locator('[data-sensitivity-view]')).toBeVisible({ timeout: 60_000 });
  await sp.locator('[data-properties-button]').click();
  const props = sp.locator('[data-properties-view]');
  await expect(props).toBeVisible({ timeout: 60_000 });
  const box = props.locator('.stable');
  const wide = await box.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(wide.scroll).toBeGreaterThan(wide.client); // wider than its box: it scrolls there
  await box.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  // Scrolled to its end, the last column sits inside the box, and so inside the 400 px page.
  const last = await props
    .locator('th[data-column="cgg"]')
    .last()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const b = (el.closest('.stable') as HTMLElement).getBoundingClientRect();
      return { right: r.right, boxRight: b.right, boxLeft: b.left, left: r.left };
    });
  expect(last.left).toBeGreaterThanOrEqual(last.boxLeft - 1);
  expect(last.right).toBeLessThanOrEqual(last.boxRight + 1);
  expect(last.boxRight).toBeLessThanOrEqual(400);
  const page_ = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    view: window.innerWidth,
  }));
  expect(page_.scroll).toBeLessThanOrEqual(page_.view);
});

test('sheet panel: a corner chip counts the advisory targets missed there, and keeps its verdict word', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await fiveT(page);
  // As an advisory requirement, the input headroom fails only at the top of the common-mode range.
  await sp.locator('[data-critical="input-sat-margin"]').uncheck();
  const chip = sp.locator('.sedge[data-range-end]', { has: page.locator('[data-advisory-fails]') });
  await expect(chip).toHaveCount(1);
  await expect(chip.locator('[data-advisory-fails]')).toHaveText('✗ 1 target missed');
  await expect(chip).toContainText('CM_dc = 1.35 V');
  await expect(chip).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sp.locator('.sedge[data-design-point] [data-advisory-fails]')).toHaveCount(0);
  // With the offset met, the chip is compliant, and still says that a target is missed there.
  const vos = sp.locator('.svar[data-param="vos_target"] .num');
  await vos.fill('30m');
  await vos.press('Enter');
  await expect(chip).toHaveAttribute('data-verdict', 'compliant');
  await expect(chip).toContainText('compliant · ✗ 1 target missed ·');
});

test('sheet panel: the critical box decides what a miss does, and stays after a reload', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await fiveT(page);
  // Meet every target except the GBW, at each end of the common-mode range.
  for (const [name, v] of [
    ['vos_target', '30m'],
    ['CM_hi', '1.25'],
    ['GBW_target', '100M'],
  ]) {
    const f = sp.locator(`.svar[data-param="${name}"] .num`);
    await f.fill(v);
    await f.press('Enter');
  }
  const badge = sp.locator('[data-feasibility]');
  const sentence = sp.locator('[data-verdict-sentence]');
  const row = sp.locator('.srules tr[data-check="gbw-spec"]');
  const box = row.getByRole('checkbox', { name: 'GBW is critical' });

  // Advisory: the design is feasible, the headline names the miss, and its name opens the row.
  await box.uncheck();
  await expect(badge).toHaveAttribute('data-verdict', 'feasible');
  await expect(sentence).toContainText(
    /^\s*Feasible at tt, but GBW misses its advisory target: [\d.]+\u00a0MHz against at least 100\u00a0MHz\./,
  );
  await expect(row).not.toHaveClass(/hl/);
  const missed = await sentence.innerText();
  await sentence.locator('[data-ref="requirement::gbw-spec"]').click();
  await expect(row).toBeInViewport();

  // The setting is stored with the sheet.
  await page.waitForTimeout(500);
  await page.reload();
  await expect(box).not.toBeChecked();
  await expect(sentence).toHaveText(missed);

  // Critical: the same miss makes the design non-compliant, and the headline gives its margin.
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  await expect(badge).toHaveAttribute('data-verdict', 'non-compliant');
  await expect(sentence).toContainText(
    /^\s*Non-compliant at tt: GBW [\d.]+\u00a0MHz against at least/,
  );
  await expect(row).toHaveClass(/hl/);

  // Two missed advisory targets are counted. A miss at the design point is named with its values,
  // and one at an end of the operating range with that end.
  await box.uncheck();
  await sp.locator('[data-critical="input-sat-margin"]').uncheck();
  const hi = sp.locator('.svar[data-param="CM_hi"] .num');
  await hi.fill('1.35');
  await hi.press('Enter');
  await expect(sentence).toContainText(
    /^\s*Feasible at tt, but 2 advisory targets are missed: GBW, [\d.]+\u00a0MHz against at least 100\u00a0MHz, and input headroom at CM_dc\u00a0=\u00a01\.35\u00a0V\./,
  );
});

test('sheet panel at 400 px: the critical box stands at the right end of the name, and works', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto('/');
  await loadDemoPair(page);
  const sp = await fiveT(page);
  await sheetSide(sp, 'result');
  const row = sp.locator('.srules tr[data-check="offset-spec"]');
  const box = row.getByRole('checkbox', { name: 'offset is critical' });
  await expect(box).toBeChecked();
  const at = await row.evaluate((r) => {
    const rect = (q: string) => r.querySelector(q)!.getBoundingClientRect();
    const [name, value, input] = [rect('.rid'), rect('.rnum'), rect('input')];
    return {
      tap: rect('.rcrit label').width,
      sameLine: input.top < name.bottom && input.bottom > name.top,
      below: value.top >= name.bottom - 1,
      right: input.right,
      row: r.getBoundingClientRect().right,
    };
  });
  expect(at.sameLine).toBe(true);
  expect(at.below).toBe(true);
  expect(at.row - at.right).toBeLessThan(20);
  expect(at.row).toBeLessThanOrEqual(400);
  // A finger needs room around the box, or it hits the name of the row.
  expect(at.tap).toBeGreaterThanOrEqual(40);
  // The offset is the one target that this design misses at its design point.
  await box.uncheck();
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'feasible');
  await expect(sp.locator('[data-verdict-sentence]')).toContainText('offset');
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(wide[0]).toBeLessThanOrEqual(wide[1]);
});

test('a sized design that complies with a corner open says its requirements hold with its design values', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles([
      'e2e/fixtures/demo.mostab.csv',
      'e2e/fixtures/demo-ss.mostab.csv',
      'e2e/fixtures/pmos-twin.mostab.csv',
      'e2e/fixtures/pmos-twin-ss.mostab.csv',
    ]);
  await confirmImport(page);
  await selectCondition(page, 'tt');
  const sp = await fiveT(page);
  // A gain target the design meets at ss too, an offset target it meets, and a common-mode range
  // whose upper end no tail-node position reaches.
  for (const [name, v] of [
    ['Av_target', '15'],
    ['vos_target', '20m'],
    ['CM_hi', '1.7'],
  ]) {
    const f = sp.locator(`.svar[data-param="${name}"] .num`);
    await f.fill(v);
    await f.press('Enter');
  }
  // Hold the design sized at tt, at ss.
  await sp.locator('[data-corner-conditions] [data-mode="chosen"]').click();
  await sp.locator('[data-corner-condition="ss@-40"] input').check();
  await sp.locator('[data-corner-condition="tt"] input').uncheck();
  await sp.locator('[data-corner-base]').selectOption({ index: 0 });
  await expect(sp.locator('[data-badge-stamp]')).toHaveText(
    'ss · −40\u00a0°C, with the hardware sized at tt',
  );
  await expect(sp.locator('[data-feasibility]')).toHaveAttribute('data-verdict', 'compliant');
  // The sized design is not the design point it was sized at: its requirements hold with its
  // design values, and the open corner is said apart.
  const lead = sp.locator('[data-verdict-sentence] .slead');
  await expect(lead).toContainText(
    /^Compliant at ss\u00a0·\u00a0−40\u00a0°C, with the hardware sized at tt: every requirement holds with its design values\./,
  );
  await expect(lead).not.toContainText('design point');
  await expect(lead.locator('[data-open-corner]')).toHaveText(
    'At CM_dc\u00a0=\u00a01.7\u00a0V, the result is undetermined.',
  );
});
