import { test, expect } from '@playwright/test';
import {
  expressionField,
  loadDemo,
  typeExpression,
  loadDemoNoVsb,
  pickQuantity,
  storedTables,
  confirmImport,
  curves,
  openSettings,
  selectTable,
  deviceOptions,
  biasField,
  setBias,
  overlayTable,
  removeTable,
  dashMenu,
  overlayChoices,
} from './helpers';

const SCREENS = 'e2e/__screens__';

// Drive a range <input> reliably (Playwright's fill() is flaky on type=range).
async function setSlider(input: import('@playwright/test').Locator, value: string) {
  // Fire input (live drag) AND change (release): controls that commit only on release — e.g.
  // the UI-scale slider, which applies its zoom on pointer-up to avoid a moving-target drag —
  // ignore input alone.
  await input.evaluate((el, v) => {
    (el as HTMLInputElement).value = v as string;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test('panels: canonical grid renders, every picker option computes, hover gives the operating point', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // Four canonical gm/ID design charts are drawn after the demo device loads, no expression typing.
  await expect(page.locator('.grid canvas')).toHaveCount(4);
  const p0 = page.locator('.grid .panel').first();
  const cbox = await p0.locator('canvas').boundingBox();
  expect(cbox!.width).toBeGreaterThan(150);
  expect(cbox!.height).toBeGreaterThan(120);

  // Each panel owns its L color key (uPlot's own legend is off): demo nMOS has 4 lengths.
  await expect.poll(() => curves(p0)).toContain('L = 180\u00a0nm');
  await expect.poll(() => curves(p0)).toContain('L = 2\u00a0µm');

  // Help icons explain the selected quantities in place via a native title tooltip, and pin
  // that text open on click so it can be read (and copied) while working the control.
  const help = p0.locator('.help').first();
  await expect(help).toHaveAttribute('title', /.+/);
  const tip = await help.getAttribute('title');
  await help.click();
  const bubble = page.locator('.bubble:popover-open');
  await expect(bubble).toHaveText(tip!);
  // The tooltip stands down while the bubble is up, so the two never stack.
  await expect(help).not.toHaveAttribute('title', /.+/);
  // Placed against its trigger and inside the viewport — not left at the top-layer origin.
  const hb = (await help.boundingBox())!;
  const bb = (await bubble.boundingBox())!;
  expect(bb.y).toBeGreaterThan(hb.y);
  expect(bb.x).toBeGreaterThanOrEqual(0);
  expect(bb.x + bb.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Dismissal: a click outside closes it, and so does Escape.
  await page.mouse.click(5, 5);
  await expect(bubble).toHaveCount(0);
  await help.click();
  await expect(bubble).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(bubble).toHaveCount(0);
  await expect(help).toHaveAttribute('title', /.+/);

  // Every quantity the picker dropdown offers is computable on this device — selecting it as
  // a panel's Y must NOT raise the per-panel error (the picker reflects what the grid resolves).
  const ySel = p0.locator('.qpick').first();
  await ySel.locator('.qtrigger').click();
  const opts = await ySel
    .locator('.qopt[data-value]:not([aria-disabled="true"])')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-value')!).filter(Boolean));
  await page.keyboard.press('Escape');
  expect(opts.length).toBeGreaterThan(3);
  for (const v of opts) {
    await pickQuantity(ySel, v);
    await expect(p0.locator('.perr'), `option "${v}" raised an error`).toHaveCount(0);
  }

  // Hover a panel with spread curves (gm/gds) → the FULL operating point: the sweep
  // coordinate (vgs) is recovered from the gm/ID cursor (invertX), then looked up.
  // The panel sits in the second row, and a mouse position below the viewport hovers nothing,
  // so bring it into view before measuring where its canvas is.
  const gmgds = page.locator('.grid .panel').nth(2);
  await gmgds.scrollIntoViewIfNeeded();
  const b = await gmgds.locator('canvas').boundingBox();
  await page.mouse.move(b!.x + b!.width * 0.7, b!.y + b!.height * 0.4);
  await expect(gmgds.locator('.pfoot')).toContainText('vgs');
  await expect(gmgds.locator('.pfoot')).toContainText('fT');
  await page.screenshot({ path: `${SCREENS}/panels.png`, fullPage: true });

  // A typed expression that does not parse says so at its field, and the chart keeps the last one
  // that did.
  await pickQuantity(ySel, '__custom__');
  const yCustom = expressionField(p0, 'Y');
  await typeExpression(yCustom, 'gm/(');
  await expect(yCustom).toHaveAttribute('aria-invalid', 'true');
  await expect(yCustom).toHaveValue('gm/(');
  await expect(p0.locator('.perr')).toHaveCount(0);
  await expect(p0.locator('canvas')).toBeVisible();

  expect(errors).toEqual([]);
});

test('quantity picker: keyboard navigation', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);

  const picker = page.locator('.grid .panel').first().locator('.qpick').first();
  const trigger = picker.locator('.qtrigger');
  const menu = picker.locator('.qmenu');

  // Open the listbox: focus moves inside it (an option), not left on the trigger.
  await trigger.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(trigger).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('option');

  // Escape closes the menu AND returns focus to the trigger.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('importer: loads a mostab CSV, swaps the device, surfaces QA, seeds the sizer', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page); // app boots empty; load the demo device first

  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);

  // Device swapped to the imported table; QA panel surfaces the 200mV vgs step.
  await expect(page.locator('[data-device]')).toContainText('nch_lvt');
  await expect(page.locator('.qa [data-rule="vgs-step"]').first()).toBeAttached();
  // Deepened data-trust: the fixture's gm is not d(id)/d(vgs), and the QA panel says so.
  await expect(page.locator('.qa [data-rule="gm-consistency"]').first()).toBeAttached();
  // Panels re-seed for the new device and render (fixture has 2 L lines).
  await expect(page.locator('.grid canvas').first()).toBeVisible();
  await expect.poll(() => curves(page.locator('.grid .panel').first())).toContain('L = ');
  await page.screenshot({ path: `${SCREENS}/import-mostab.png` });

  // The matching panel seeds A_Vth / A_β from the table's Pelgrom metadata, not generic
  // defaults: # AVT 3.5e-9 V·m → 3.5 mV·µm, # ABETA 2e-8 ·m → 2 %·µm.
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await expect(sizer.getByPlaceholder('mV·µm')).toHaveValue('3.5');
  await expect(sizer.getByPlaceholder('%·µm')).toHaveValue('2');
  await expect(sizer.locator('[data-from="avth"]')).toHaveText('from the device');
  // The 1/f corner seeds from # FCO: 2e6 too, shown in engineering notation.
  await expect(sizer.getByPlaceholder('Hz · e.g. 1 MHz')).toHaveValue('2 M'); // the label carries the unit
  await expect(sizer.locator('[data-fco-from]')).toHaveText(
    'from the device; type a value to override',
  );
  await page.locator('[data-view="viewer"]').click(); // back to the viewer

  // Switch back to the demo with the device select (the import accumulated, so both are loaded).
  // QA follows the ACTIVE device: the import's gm-consistency warning is gone — the demo has its
  // own (different) QA, not the stale import's.
  await selectTable(page, 'nmos_demo');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(page.locator('.qa [data-rule="gm-consistency"]')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('importer: a single-axis table (no L) renders one curve per panel, no error', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/single-l.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nch_singleL');
  // No L axis → the preset family is (none); panels chart a single curve, no per-panel error.
  await expect(page.locator('.grid canvas').first()).toBeVisible();
  await expect(page.locator('.grid .perr')).toHaveCount(0);
  await expect(page.locator('.grid .panel').first().locator('select.fam')).toHaveValue('');
});

test('templates: add a canonical panel from the menu, no expression typing', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4);

  // Pick "I_D vs V_GS" from the template menu → a 5th panel pre-set to X=vgs, Y=id, drawn.
  await (await dashMenu(page)).locator('select.tpl').selectOption({ label: 'I_D vs V_GS' });
  await expect(page.locator('.grid .panel')).toHaveCount(5);
  const last = page.locator('.grid .panel').last();
  await expect(last.locator('.qpick').first()).toHaveAttribute('data-value', 'id'); // Y
  await expect(last.locator('.qpick').nth(1)).toHaveAttribute('data-value', 'vgs'); // X
  await expect(last.locator('canvas')).toBeVisible();
  await expect(last.locator('.perr')).toHaveCount(0);

  // The menu snaps back to its placeholder after adding (ready for the next pick).
  await expect(page.locator('select.tpl')).toHaveValue('');
});

test('templates: the menu only offers plots the active device can compute', async ({ page }) => {
  await page.goto('/');
  // Import a sparse table — VGS/ID/GM + W metadata only, no CGG and no GDS columns.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/single-l.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nch_singleL');

  const offered = () =>
    page
      .locator('select.tpl option')
      .evaluateAll((os) =>
        os
          .map((o) => (o as HTMLOptionElement).textContent?.trim() ?? '')
          .filter((t) => t && !t.startsWith('+ panel')),
      );
  const names = await offered();
  // Computable from VGS/ID/GM (+ W metadata) → stay offered.
  expect(names).toContain('I_D vs V_GS');
  expect(names).toContain('I_D/W vs gm/ID');
  // Need CGG / GDS columns this table lacks → must NOT be advertised (would open as a .perr panel).
  expect(names).not.toContain('f_T vs gm/ID');
  expect(names).not.toContain('gain (gm/g_ds) vs gm/ID');
  expect(names).not.toContain('f_T vs I_D');

  // An offered template still adds a real, non-erroring panel.
  const before = await page.locator('.grid .panel').count();
  await (await dashMenu(page)).locator('select.tpl').selectOption({ label: 'I_D vs V_GS' });
  await expect(page.locator('.grid .panel')).toHaveCount(before + 1);
  await expect(page.locator('.grid .panel').last().locator('.perr')).toHaveCount(0);
});

test('size: bind any two of {gm, gm/ID, ID} → width, vgs, feasibility', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  await expect(sizer).toBeVisible();
  await expect(sizer).toContainText('enter exactly two'); // nothing entered yet
  await expect(sizer.locator('[data-pair]')).toContainText('Type any two');

  // gm/ID = 15 (below the demo's ~30 ceiling) at ID = 100 µA.
  await sizer.getByPlaceholder('1/V').fill('15');
  await sizer.getByPlaceholder('A · e.g. 100u').fill('100u');

  await expect(sizer.locator('[data-bind="W"] input')).toHaveValue(/ [nµ]$/); // solved a width
  await expect(sizer.locator('.feas.ok')).toBeVisible(); // 15 < ceiling → feasible

  // The sizing bias is surfaced as an editable field that tracks the dashboard's shared
  // vds (not a hidden midpoint): set vds to 1.2 V in the viewer row and the sizer reads it.
  await expect(sizer.locator('.bias')).toContainText('VDS');
  await page.locator('[data-view="viewer"]').click();
  await setBias(page, 'vds', '1.2');
  await page.locator('[data-view="sizer"]').click();
  await expect(sizer.locator('.bax input').first()).toHaveValue('1.2');
  // And a typed value commits BACK to the shared bias — the viewer row's field follows.
  await sizer.locator('.bax input').first().fill('900m');
  await sizer.locator('.bax input').first().dispatchEvent('change');
  await page.locator('[data-view="viewer"]').click();
  await expect(biasField(page, 'vds')).toHaveValue('900 m');
  await page.locator('[data-view="sizer"]').click();
  // An out-of-range value is CLAMPED to the table's swept range at commit — the
  // readout must never claim an operating point the table cannot represent.
  await sizer.locator('.bax input').first().fill('5');
  await sizer.locator('.bax input').first().dispatchEvent('change');
  await expect(sizer.locator('.bax input').first()).toHaveValue('1.2');
  // ...and the clamp is SAID, not just snapped; an in-range commit clears the note.
  await expect(sizer.locator('.bnote')).toHaveText(
    'VDS = 5\u00a0V is outside the table. The transistor is read at VDS = 1.2\u00a0V, where the ' +
      'table ends.',
  );
  // The copied report says it too.
  await sizer.getByRole('button', { name: 'copy' }).click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')).toContain(
    '# warning: vds = 5 V is outside the table. The transistor is read at vds = 1.2 V, where the ' +
      'table ends.',
  );
  await sizer.locator('.bax input').first().fill('800m');
  await sizer.locator('.bax input').first().dispatchEvent('change');
  await expect(sizer.locator('.bnote')).toHaveCount(0);
  // Matching & noise budget: the sized geometry yields a Pelgrom offset, and the
  // thermal-noise density sits in its own line, labelled with where its γ comes from — the
  // demo table stores a gamma column of its own.
  await expect(sizer).toContainText('Noise and matching');
  await expect(sizer.locator('.budget')).toContainText('σ(Vos) pair');
  // A percentage carries no SI prefix: σ(I)/I reads in plain percent, never milli-percent.
  await expect(sizer.locator('.budget dd').last()).toHaveText(/^\d+(\.\d+)?\u00a0%$/);
  // The demo declares neither Pelgrom coefficient: each is labelled a placeholder on its own, and
  // the budget says what rests on them.
  await expect(sizer.locator('[data-from="avth"]')).toContainText(
    'placeholder: type your foundry’s value',
  );
  await expect(sizer.locator('[data-from="abeta"]')).toContainText(
    'placeholder: type your foundry’s value',
  );
  await expect(sizer.locator('[data-match-note]')).toContainText(
    'AVT and Aβ are generic placeholders',
  );
  // It names the coefficients as their fields are labelled, and the figures above it.
  await expect(sizer.locator('[data-match-note]')).toContainText('every σ above rests');
  await expect(sizer.locator('[data-match-note] sub').first()).toHaveText('VT');
  await expect(sizer.locator('.noise')).toContainText('V/√Hz'); // thermal noise
  await expect(sizer.locator('.noise small').first()).toHaveText('γ from the table');
  // Total integrated input-referred noise (thermal + 1/f over the band); raising the
  // 1/f corner increases it.
  const rms = sizer.locator('.noise dd').last();
  const rms0 = await rms.textContent();
  await sizer.getByPlaceholder('Hz · e.g. 1 MHz').fill('100meg');
  await expect(rms).not.toHaveText(rms0 ?? '');
  // Offset tracks the matching coefficient — doubling A_Vth changes σ(Vth)
  // (area-domain physics, separate from gm/ID).
  const sigVth = sizer.locator('.budget dd').first();
  const before = await sigVth.textContent();
  await sizer.getByPlaceholder('mV·µm').fill('8'); // 2× A_Vth
  await expect(sigVth).not.toHaveText(before ?? '');
  // A typed A_Vth is labelled as entered; A_β alone is still a placeholder, and only the figures
  // that read it are said to rest on it.
  await expect(sizer.locator('[data-from="avth"]')).toHaveText('entered');
  await expect(sizer.locator('[data-from="abeta"]')).toContainText('placeholder');
  await expect(sizer.locator('[data-match-note]')).toContainText(
    'Aβ is a generic placeholder (1\u00a0%·µm)',
  );
  await expect(sizer.locator('[data-match-note]')).toContainText('σ(Vos) and σ(I)/I above rest');
  // Noise is independent of the matching coeffs: a garbage A_Vth hides the matching
  // budget but the noise line stays visible.
  await sizer.getByPlaceholder('mV·µm').fill('oops');
  await expect(sizer.locator('.budget')).toHaveCount(0);
  await expect(sizer.locator('.noise')).toContainText('V/√Hz');
  await sizer.getByPlaceholder('mV·µm').fill('4'); // restore
  await page.screenshot({ path: `${SCREENS}/size-panel.png` });

  // An out-of-reach gm/ID (above the achievable ceiling) reports a clear error, in
  // engineering notation and naming what the length CAN reach.
  await sizer.getByPlaceholder('1/V').fill('60');
  await expect(sizer.locator('.err')).toContainText('out of reach');

  // The entered problem survives a reload with the bench: reopening the sizer brings
  // back the typed bind pair, not a blank panel to refill.
  await page.reload();
  await page.locator('[data-view="sizer"]').click();
  await expect(page.locator('aside.sizer').getByPlaceholder('1/V')).toHaveValue('60');
  await expect(page.locator('aside.sizer').getByPlaceholder('A · e.g. 100u')).toHaveValue('100 µ');
});

test('size: a spec-first bind — fT sets the operating point, and an unreachable one names the lengths that do', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  const lSelect = sizer.locator('select:not([data-sizer-device])').first();

  // The demo's fT reaches ~171 GHz at L = 180 nm but only ~1.3 GHz at L = 2 µm, so 30 GHz
  // is a target the shortest device meets and the longest cannot — the case where "which L?"
  // is the actual design question.
  await lSelect.selectOption({ label: '2 µm' });
  await sizer.getByPlaceholder('Hz · e.g. 5G').fill('30G');
  await sizer.getByPlaceholder('A · e.g. 100u').fill('100u');

  await expect(sizer.locator('.err')).toContainText('out of reach');
  // The achievable range is restated in engineering notation, not raw floats.
  await expect(sizer.locator('.err')).toContainText('it reaches');
  await expect(sizer.locator('.err')).not.toContainText('e+');
  // Exactly the lengths that work — a filter that dropped nothing would list all four.
  await expect(sizer.locator('.hint')).toHaveText('works at L = 180\u00a0nm');

  // Take that advice and the same spec sizes: fT is bound, so gm/ID and the width follow —
  // and the device that comes back actually meets the 30 GHz it was sized to.
  await lSelect.selectOption({ label: '180 nm' });
  await expect(sizer.locator('.err')).toHaveCount(0);
  await expect(sizer.locator('.feas.ok')).toBeVisible();
  // fT is typed; gm/ID is worked out, so it sits in a sunk, read-only field.
  await expect(sizer.locator('[data-bind="ft"]')).toHaveAttribute('data-state', 'typed');
  await expect(sizer.locator('[data-bind="gm_id"] input')).not.toHaveValue('');
  await expect(sizer.locator('[data-bind="gm_id"] input')).toHaveAttribute('readonly', '');

  // Two operating-point targets and no size: they over-determine vgs and say so by name,
  // rather than silently letting one win.
  await sizer.getByPlaceholder('A · e.g. 100u').fill('');
  await sizer.getByPlaceholder('1/V').fill('15');
  await expect(sizer.locator('.err')).toContainText('both set the operating point');
});

test('size: the pair in force is named, the rest is worked out, and releasing one reopens the fields', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  const field = (k: string) => sizer.locator(`[data-bind="${k}"]`);

  await field('gm_id').locator('input').fill('15');
  await expect(sizer.locator('[data-pair]')).toContainText('You set gm/ID. Type one more.');
  // One typed value determines nothing: every other field stays open for typing.
  await expect(field('ft')).toHaveAttribute('data-state', 'open');

  await field('id').locator('input').fill('10u');
  await expect(sizer.locator('[data-pair]')).toContainText('You set gm/ID and ID.');
  // The two in force carry the accent tint; the other four are worked out: sunk, read-only, in
  // engineering notation with the prefix only, since the label carries the unit.
  await expect(field('gm_id').locator('label.fld')).toHaveClass(/\bchanged\b/);
  await expect(field('id').locator('label.fld')).toHaveClass(/\bchanged\b/);
  for (const k of ['ft', 'gm_gds', 'gm', 'W']) {
    await expect(field(k)).toHaveAttribute('data-state', 'solved');
    await expect(field(k).locator('input')).toHaveAttribute('readonly', '');
  }
  await expect(field('gm').locator('input')).toHaveValue('150 µ');
  await expect(field('W').locator('input')).toHaveValue(/^\d+(\.\d+)? [nµ]$/);
  await expect(sizer.locator('[data-out="vgs"] input')).toHaveValue(/ m$/);

  // Releasing one of the two clears it; the worked-out values are withheld, never left standing,
  // and the fields take typing again.
  await sizer.getByRole('button', { name: 'release id' }).click();
  await expect(field('id').locator('input')).toHaveValue('');
  await expect(sizer.locator('[data-pair]')).toContainText('You set gm/ID. Type one more.');
  for (const k of ['ft', 'gm_gds', 'gm', 'W', 'id']) {
    await expect(field(k)).toHaveAttribute('data-state', 'open');
    await expect(field(k).locator('input')).toHaveValue('');
  }
  await expect(sizer.locator('[data-out="vgs"] input')).toHaveValue('');

  // A different pair: gm/ID with W, and now ID is the worked-out one.
  await field('W').locator('input').fill('1u');
  await expect(sizer.locator('[data-pair]')).toContainText('You set gm/ID and W.');
  await expect(field('id')).toHaveAttribute('data-state', 'solved');
  await expect(field('id').locator('input')).toHaveValue(/ µ$/);
});

test('size: two columns where its container is wide, one where it is narrow', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  const top = (label: string) =>
    sizer
      .locator('.gh', { hasText: new RegExp('^\\s*' + label) })
      .evaluate((el) => el.getBoundingClientRect());

  // In its full-width tab: operating point and bias on the left, size and noise on the right,
  // side by side.
  let op = await top('Operating point');
  let size = await top('Size');
  expect(size.left).toBeGreaterThan(op.left + 200);
  expect(Math.abs(size.top - op.top)).toBeLessThan(4);
  const bias = await top('Bias');
  expect(bias.left).toBeCloseTo(op.left, 0);

  // In a 400 px window it falls back to one column: size below the operating point and its bias.
  await page.setViewportSize({ width: 400, height: 900 });
  op = await top('Operating point');
  size = await top('Size');
  expect(size.top).toBeGreaterThan(op.top);
  expect(size.left).toBeCloseTo(op.left, 0);
});

test('size: a coefficient that is a placeholder, not from the process, reads amber with its note', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  // The demo declares no Pelgrom coefficients: both fields are the amber placeholder state.
  const abeta = sizer.locator('label.fld', { has: page.locator('#sz-abeta') });
  await expect(abeta).toHaveClass(/\bout\b/);
  await expect(sizer.locator('[data-from="abeta"]')).toHaveText(
    'placeholder: type your foundry’s value',
  );
  await expect(sizer.locator('[data-from="abeta"]')).toHaveClass(/\bout\b/);
  // Typing the foundry's value replaces the placeholder: the field turns white and says so.
  await sizer.locator('#sz-abeta').fill('0.8');
  await expect(abeta).not.toHaveClass(/\bout\b/);
  await expect(sizer.locator('[data-from="abeta"]')).toHaveText('entered');
  // A_VT is still the placeholder.
  await expect(sizer.locator('label.fld', { has: page.locator('#sz-avth') })).toHaveClass(
    /\bout\b/,
  );
});

test('export: csv copies the plotted curves, png downloads the chart image', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();

  // csv → clipboard: a header row (x + one label per curve) and numeric rows.
  await p0.locator('button.csv').click();
  await expect(p0.locator('button.csv')).toHaveText('copied ✓');
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  const lines = tsv.split('\n');
  expect(lines[0]).toContain('gm_id');
  // Data for other tools: a header joins number and unit with an ordinary space and writes no
  // typographic minus.
  expect(lines[0]).toContain('L = 180 nm');
  expect(lines[0]).not.toMatch(/[\u00a0\u2212]/);
  expect(lines[0].split('\t').length).toBeGreaterThan(2); // x + several curves
  expect(lines.length).toBeGreaterThan(10);
  expect(Number.isFinite(parseFloat(lines[1].split('\t')[0]))).toBe(true);

  // png → a real download with a chart-derived filename.
  const [dl] = await Promise.all([page.waitForEvent('download'), p0.locator('button.png').click()]);
  expect(dl.suggestedFilename()).toMatch(/\.png$/);
});

test('dense family: colorbar by default, switchable to a sampled subset, persisted', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // Fan gm/gds over vds (25 values > 8) → a colormap + colorbar, NOT a 25-swatch legend
  // that would bury the chart.
  const pg = page.locator('.grid .panel').nth(2);
  await pg.locator('select.fam').selectOption('vds');
  await expect(pg.locator('.cbar')).toBeVisible();
  await expect(pg.locator('.cbar')).toContainText('1.2'); // colorbar max label
  await expect(pg.locator('.plegend')).toContainText('colorbar');
  // The legend control lives in the panel toolbar, not its own row above the chart.
  await expect(pg.locator('.ptools .plegend')).toBeVisible();
  expect(await pg.locator('.pfoot .sw').count()).toBeLessThanOrEqual(1); // no swatch dump

  // Switch to a sampled subset: N=5 → 5 discrete legend swatches, no colorbar; the sampled
  // labels span the family (endpoints kept — confirms the drawn subset's identity).
  await pg.locator('.plegend button', { hasText: 'colorbar' }).click();
  await expect(pg.locator('.plegend')).toContainText('sample');
  await pg.locator('.num').fill('5');
  await pg.locator('.num').blur();
  await expect(pg.locator('.cbar')).toHaveCount(0);
  await expect(pg.locator('.pfoot .sw')).toHaveCount(5);
  await expect(pg.locator('.pfoot')).toContainText('VDS = 0\u00a0V');
  await expect(pg.locator('.pfoot')).toContainText('VDS = 1.2\u00a0V');

  // The legend config persists across a reload: the device restores from local storage
  // and the saved layout — sampled legend, N=5 — restores against it.
  await page.reload();
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  const pg2 = page.locator('.grid .panel').nth(2);
  await expect(pg2.locator('.plegend')).toContainText('sample');
  await expect(pg2.locator('.pfoot .sw')).toHaveCount(5);

  expect(errors).toEqual([]);
});

test('near-constant X (gm/ID swept over L) draws with a non-fatal warning', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  await p0.locator('select.fam').selectOption('vds'); // family ≠ l so the sweep ≠ family
  await page.locator('.viewbar .axis select').selectOption('l'); // gm/ID barely varies along L
  await expect(p0.locator('.pwarn')).toContainText(/nearly constant/i);
  await expect(p0.locator('canvas')).toBeVisible(); // non-fatal — the chart still draws
});

test('one gm/ID at several gate voltages: the Sizer and the charts say which one they read', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-folded.mostab.csv');
  await confirmImport(page);
  const note = page.locator('.grid .panel').first().locator('.pwarn');
  await expect(note).toContainText('several VGS give the same gm/ID');
  // A phone has no tooltip, so the note shows all of its text there.
  await page.setViewportSize({ width: 400, height: 900 });
  await expect(note).toContainText('so it has a step.');
  expect(await note.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.locator('[data-view="sizer"]').click();
  const sizer = page.locator('aside.sizer');
  const gmId = sizer.locator('[data-bind="gm_id"] input');
  const warns = sizer.locator('.warns').first();
  await gmId.fill('20');
  await sizer.locator('[data-bind="id"] input').fill('10u');
  await expect(warns).toContainText('at 3 gate voltages');
  await expect(warns).toContainText('the nearest to strong inversion');
  await gmId.fill('25');
  await expect(warns).toContainText('times as wide');
  await gmId.fill('12');
  await expect(sizer.locator('.warns').filter({ hasText: 'gate voltages' })).toHaveCount(0);
});

test('a panel that does not fan L exposes an L bias slider (no silent first-L bias)', async ({
  page,
}) => {
  await page.goto('/');
  // The device with one bias axis: what is counted below is the viewer row's bias fields, and a
  // table with a body-bias sweep would put a second pinned axis in it from the start.
  await loadDemoNoVsb(page);
  const fields = page.locator('[data-viewbar] [data-bias]');
  // Overview: every panel fans L → only the vds field is shown (L would be inert).
  await expect(fields).toHaveCount(1);
  await expect(fields).toHaveAttribute('data-bias', 'vds');
  // Make the first panel single-curve (family = none): it now pins L, so the L field must
  // appear — otherwise L would be silently fixed to its first node with no control.
  await page.locator('.grid .panel').first().locator('select.fam').selectOption('');
  await expect(fields).toHaveCount(2);
  await expect(fields.first()).toHaveAttribute('data-bias', 'l'); // l axis, first
  await expect(fields.last()).toHaveAttribute('data-bias', 'vds');
});

test('a bias typed past the sweep reads the end of the table, and the viewer row says so', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemoNoVsb(page);
  const note = page.locator('[data-viewbar] [data-bias-note="vds"]');
  await expect(note).toHaveCount(0);

  // Past the top: the field reads the top of the sweep, and the row names both values.
  await setBias(page, 'vds', '5');
  await expect(biasField(page, 'vds')).toHaveValue('1.2');
  await expect(note).toHaveText(
    "vds = 5\u00a0V is outside the table — clamped to 1.2\u00a0V, the table's top",
  );
  // Below the bottom: the same, at the other end.
  await setBias(page, 'vds', '-1');
  await expect(note).toContainText("the table's bottom");
  // A value inside the sweep clears it.
  await setBias(page, 'vds', '800m');
  await expect(note).toHaveCount(0);
});

test('columns follow the window: charts shrink back and do not overlap (2 → 1 → 2 columns)', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid canvas')).toHaveCount(4);
  const top = async () => {
    const a = await page.locator('.grid .panel').nth(0).boundingBox();
    const b = await page.locator('.grid .panel').nth(1).boundingBox();
    return a && b ? Math.round(b.y - a.y) : NaN;
  };
  // Wide: two to a row. Narrow: one to a row (the second panel sits below the first). Wide again.
  await expect.poll(top).toBe(0);
  await page.setViewportSize({ width: 700, height: 800 });
  await expect.poll(top).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(top).toBe(0);

  // The two top-row panels sit side by side: their canvases must not overlap — i.e. the chart
  // shrank back instead of keeping its 1-column width and spilling into its neighbor.
  await expect
    .poll(async () => {
      const c0 = await page.locator('.grid .panel').nth(0).locator('canvas').boundingBox();
      const c1 = await page.locator('.grid .panel').nth(1).locator('canvas').boundingBox();
      return c0 && c1 ? c0.x + c0.width <= c1.x + 4 : false;
    })
    .toBe(true);
});

test('overlay: a second loaded device draws alongside the active one, dashed and labelled', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  // The device select lists the loaded devices from the first load; with one table there is
  // nothing to overlay.
  await expect(deviceOptions(page)).toHaveCount(1);
  await expect(overlayChoices(page)).toHaveCount(0);

  // Import a real device; it ACCUMULATES (the demo stays) and the select lists both.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await expect(page.locator('[data-device]')).toContainText('nch_lvt'); // the import is active

  // QA follows the ACTIVE device (derived, not a stale stored array): nch_lvt has warnings;
  // making the clean demo active must clear them — not keep showing the last import's QA.
  await expect(page.locator('.qa [data-rule="gm-consistency"]').first()).toBeAttached();
  await selectTable(page, 'nmos_demo'); // demo active
  await expect(page.locator('.qa [data-rule="gm-consistency"]')).toHaveCount(0); // demo's QA differs
  await selectTable(page, 'nch_lvt'); // back to nch_lvt
  await expect(page.locator('.qa [data-rule="gm-consistency"]').first()).toBeAttached();

  const p0 = page.locator('.grid .panel').first();
  const before = (await curves(p0)).split(', ').length; // active device's curves only
  expect(before).toBeGreaterThan(0);
  await expect.poll(() => curves(p0)).not.toContain('nmos_demo'); // demo not overlaid yet

  // Overlay the demo (not the active one) from the chart's menu: its curves join every panel,
  // device-prefixed.
  await overlayTable(page, 'nmos_demo');
  await expect.poll(() => curves(p0)).toContain('nmos_demo'); // overlay curves present
  expect((await curves(p0)).split(', ').length).toBeGreaterThan(before); // more curves than before
  await expect(p0.locator('.perr')).toHaveCount(0); // both devices resolve the panel's expressions
  await expect(p0.locator('canvas').first()).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/overlay.png`, fullPage: true });

  // Removing the overlaid device drops its curves; the select keeps the one left.
  await removeTable(page, 'nmos_demo');
  await expect(deviceOptions(page)).toHaveCount(1);
  await expect.poll(() => curves(p0)).not.toContain('nmos_demo');

  expect(errors).toEqual([]);
});

test('overlay: NMOS vs signed-PMOS compares on shared gm/ID axes (bias mirrored, not dropped)', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/pmos-demo.mostab.csv');
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);

  // Make the NMOS demo active (positive bias axes), then overlay the signed PMOS.
  // Its vds axis is [-1.2, 0]; the bench bias (+vds) used to make every PMOS
  // curve NaN and silently drop the device from the chart.
  await selectTable(page, 'nmos_demo');
  await overlayTable(page, 'pmos_demo');
  const p0 = page.locator('.grid .panel').first();
  await expect.poll(() => curves(p0)).toContain('pmos_demo'); // curves actually drew
  await expect(p0.locator('.pwarn', { hasText: 'mirrored' }).first()).toBeVisible(); // adaptation surfaced
  await expect(p0.locator('canvas')).toBeVisible();

  expect(errors).toEqual([]);
});

test('overlay: a table read away from the pinned bias says where', async ({ page }) => {
  await page.goto('/');
  // The primary sweeps no body bias, so the bench has no vsb slider; the overlay does sweep it.
  await loadDemoNoVsb(page);
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/demo-half.mostab.csv');
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  await selectTable(page, 'nmos_demo');
  await overlayTable(page, 'nmos_half');
  const p0 = page.locator('.grid .panel').first();
  await expect.poll(() => curves(p0)).toContain('nmos_half');
  await expect(
    p0.locator('.pwarn', { hasText: 'nmos_half: vsb is not pinned on this chart' }),
  ).toBeVisible();
});

test('dashboard: editing, tables, tabs, degeneracy, persistence', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  // The device with one bias axis: "one shared bias slider" below is a statement about a table
  // that has only vds left to pin.
  await loadDemoNoVsb(page);

  // Canonical preset: four gm/ID charts, every one with X = gm_id and family = L.
  await expect(page.locator('.grid .panel')).toHaveCount(4);
  await expect(page.locator('.grid canvas')).toHaveCount(4);
  const p0 = page.locator('.grid .panel').first();
  await expect(p0.locator('.qpick').first()).toHaveAttribute('data-value', 'id_w'); // first canonical Y
  await expect(p0.locator('.qpick').nth(1)).toHaveAttribute('data-value', 'gm_id'); // the X picker reads gm_id

  // One shared bias field (vds): vgs is the sweep, l is every panel's family. Setting it
  // re-slices every panel with no error (fT / ID-W are vds-sensitive, gm/ID is not).
  await expect(page.locator('[data-viewbar] [data-bias]')).toHaveCount(1);
  await expect(page.locator('[data-viewbar] [data-bias]')).toHaveAttribute('data-bias', 'vds');
  await setBias(page, 'vds', '1.0');
  await expect(page.locator('.grid canvas')).toHaveCount(4);
  await expect(page.locator('.grid .perr')).toHaveCount(0);

  // Table view of a panel: the resampled curves as a numeric grid (X column + one column
  // per L), no canvas. Toggling reuses the same derived data.
  await p0.getByRole('button', { name: 'table', exact: true }).click();
  await expect(p0.locator('table')).toBeVisible();
  await expect(p0.locator('canvas')).toHaveCount(0);
  await expect(p0.locator('thead th').first()).toHaveText('gm/ID'); // subscripted label
  await expect(p0.locator('thead th')).toHaveCount(5); // gm/ID + four L curves

  // Degeneracy guard: gm/ID is ~constant along a vds sweep, so switching the sweep to vds
  // flags every panel instead of drawing a collapsed smear.
  await page.locator('.viewbar .axis select').selectOption('vds');
  await expect(page.locator('.grid .perr').first()).toContainText(/does not vary|monoton/i);
  // A panel that says nothing is drawn shows no chart from before.
  const flagged = page.locator('.grid .panel').filter({ has: page.locator('.perr') });
  await expect(flagged.first().locator('canvas')).toHaveCount(0);
  await page.locator('.viewbar .axis select').selectOption('vgs'); // restore

  // Tabs: add an empty tab (charts gone, hint shown), switch back (charts return; p0 is a
  // table now, so three canvases).
  await (await dashMenu(page)).locator('.tab.add').click();
  await expect(page.locator('.empty')).toBeVisible();
  await expect(page.locator('.grid canvas')).toHaveCount(0);
  await (await dashMenu(page)).locator('.tab').first().click();
  await expect(page.locator('.grid canvas')).toHaveCount(3);
  await page.screenshot({ path: `${SCREENS}/dashboard.png`, fullPage: true });

  // Persistence: the customized LAYOUT survives a reload — the device restores from
  // local storage and the saved layout restores against it: p0 = table.
  await page.reload();
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(page.locator('.grid .panel').first().locator('table')).toBeVisible();

  // A corrupt saved layout falls back to the canonical preset rather than crashing.
  await page.evaluate(() => localStorage.setItem('gmid.dash.v4', '{not valid json'));
  await page.reload();
  await loadDemoNoVsb(page);
  await expect(page.locator('.grid .panel')).toHaveCount(4);
  await expect(page.locator('.grid canvas')).toHaveCount(4);

  expect(errors).toEqual([]);
});

test('settings: a forced theme overrides the OS scheme, keeping text and background in sync', async ({
  page,
}) => {
  // Simulate an OS in dark mode — the regression was forced-light showing white-on-white here
  // (the page background followed the forced scheme but the text colour did not).
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await loadDemo(page);
  await openSettings(page, 'appearance');

  // Mean luminance of the document root's resolved text + background colours.
  const root = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      const lum = (c: string) =>
        (c.match(/\d+(\.\d+)?/g) ?? ['0', '0', '0']).slice(0, 3).reduce((a, b) => a + +b, 0) / 3;
      return { fg: lum(s.color), bg: lum(s.backgroundColor) };
    });

  // Count dark vs light *drawn* pixels in the chart canvas's bottom tick-label gutter (below the
  // plot, so the coloured curves don't reach it). This catches the lag bug where the canvas ticks
  // kept the previous scheme's colour and rendered invisibly (e.g. white-on-white in light theme).
  const ticks = () =>
    page.evaluate(() => {
      const c = document.querySelector('.grid .panel canvas') as HTMLCanvasElement;
      const ctx = c.getContext('2d')!;
      const band = ctx.getImageData(
        0,
        Math.floor(c.height * 0.9),
        c.width,
        Math.max(1, Math.floor(c.height * 0.1)),
      );
      let dark = 0;
      let light = 0;
      for (let i = 0; i < band.data.length; i += 4) {
        if (band.data[i + 3] < 50) continue; // skip transparent (the canvas shows the themed bg)
        const lum = (band.data[i] + band.data[i + 1] + band.data[i + 2]) / 3;
        if (lum < 110) dark++;
        else if (lum > 160) light++;
      }
      return { dark, light };
    });

  // Forced light: a genuinely light background with darker text, despite the dark OS, AND the
  // canvas tick labels drawn dark (visible on the light plot — the reported bug was white-on-white).
  await page.locator('[data-theme-choice="light"]').click();
  await expect.poll(async () => (await root()).bg).toBeGreaterThan(170);
  expect((await root()).bg).toBeGreaterThan((await root()).fg);
  await expect.poll(async () => (await ticks()).dark).toBeGreaterThan(0);
  await page.screenshot({ path: `${SCREENS}/settings-light-on-dark-os.png`, fullPage: true });

  // Forced dark: a genuinely dark background with lighter text, AND the tick labels drawn light.
  await page.locator('[data-theme-choice="dark"]').click();
  await expect.poll(async () => (await root()).bg).toBeLessThan(90);
  expect((await root()).bg).toBeLessThan((await root()).fg);
  await expect.poll(async () => (await ticks()).light).toBeGreaterThan(0);
});

test('theme: the colour tokens follow the system preference and an explicit choice', async ({
  page,
}) => {
  const token = (name: string) =>
    page.evaluate(
      (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(),
      name,
    );
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  // Auto follows the system: dark ground, no theme attribute.
  await expect.poll(() => token('--bg')).toBe('#16181b');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();

  await openSettings(page, 'appearance');
  // An explicit light choice wins over a dark system, and dark over a light one.
  await page.locator('[data-theme-choice="light"]').click();
  await expect.poll(() => token('--bg')).toBe('#f3f6fa');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('[data-theme-choice="dark"]').click();
  await expect.poll(() => token('--bg')).toBe('#16181b');
  // Back to auto: the light system applies again and the attribute is gone.
  await page.locator('[data-theme-choice="auto"]').click();
  await expect.poll(() => token('--bg')).toBe('#f3f6fa');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();
});

test('settings: theme toggle and font sliders apply, rebuild the chart, and persist', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  await expect(page.locator('.grid canvas').first()).toBeVisible();

  // Open Settings at Appearance.
  await openSettings(page, 'appearance');

  // Dark theme forces color-scheme on the document root; the canvas chart still renders.
  await page.locator('[data-theme-choice="dark"]').click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.colorScheme))
    .toBe('dark');
  await expect(page.locator('.grid canvas').first()).toBeVisible();

  // UI zoom (the root size) and text size (a content-only multiplier) are independent knobs:
  // bumping each updates its own custom property. UI zoom commits on release; both stay applied.
  await setSlider(
    page.locator('[data-settings] .row', { hasText: 'UI zoom' }).locator('input'),
    '20',
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim(),
      ),
    )
    .toBe('20px');
  await setSlider(
    page.locator('[data-settings] .row', { hasText: 'Text size' }).locator('input'),
    '1.4',
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--text-scale').trim(),
      ),
    )
    .toBe('1.4');

  // Bumping the tick (axis-label) font goes through the chart-rebuild path without error.
  await setSlider(
    page.locator('[data-settings] .row', { hasText: 'Axis labels' }).locator('input'),
    '18',
  );
  await expect(page.locator('.grid canvas').first()).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/settings-dark.png`, fullPage: true });

  // All of it persists across a reload.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.colorScheme))
    .toBe('dark');
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim(),
      ),
    )
    .toBe('20px');

  expect(errors).toEqual([]);
});

test('settings: the panel opens on-screen even when the toolbar wraps', async ({ page }) => {
  // A narrow viewport forces the header to wrap onto several lines — the case where the ⚙
  // used to slide to the left and its right-anchored popover opened off the left edge.
  await page.setViewportSize({ width: 480, height: 820 });
  await page.goto('/');
  await loadDemo(page);

  const pop = await openSettings(page, 'appearance');

  const box = await pop.boundingBox();
  const vw = page.viewportSize()!.width;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0); // not clipped off the left
  expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 1); // nor off the right
});

test('axis scale: titles toggle linear⇄log, defaults apply, derived equation renders', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);

  // Panel 0 is I_D/W vs gm/ID: id_w defaults to a log Y (decade-spanning FOM), gm/ID to linear X.
  const p0 = page.locator('.grid .panel').first();
  await expect(p0.locator('.ylabel .logtag')).toBeVisible();
  await expect(p0.locator('.xlabel .logtag')).toHaveCount(0);

  // The picker menu renders each derived quantity's definition (id_w → I_D/W) — the whole point
  // of the custom dropdown, since a native <select> can't show subscripts or fractions.
  const yPick = p0.locator('.qpick').first();
  await yPick.locator('.qtrigger').click();
  await expect(yPick.locator('.qopt[data-value="id_w"] .qeq')).toBeVisible();
  await page.keyboard.press('Escape');

  // Clicking the Y title flips it to linear and rebuilds the chart (canvas stays up, no error).
  await p0.locator('.ylabel .axlabel').click();
  await expect(p0.locator('.ylabel .logtag')).toHaveCount(0);
  await expect(p0.locator('canvas')).toBeVisible();

  // Clicking the X title flips it to log — this is the path that used to crash on tiny magnitudes.
  await p0.locator('.xlabel .axlabel').click();
  await expect(p0.locator('.xlabel .logtag')).toBeVisible();
  await expect(p0.locator('canvas')).toBeVisible();

  expect(errors).toEqual([]);
});

test('axis scale: a log request on non-positive data renders linear and drops the log tag', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();

  // Force Y to an expression that is negative across the whole sweep (no log-safe samples).
  await pickQuantity(p0.locator('.qpick').first(), '__custom__');
  await typeExpression(expressionField(p0, 'Y'), '0-id');
  await expect(p0.locator('canvas')).toBeVisible();

  // Request a log Y: the chart can't log non-positive data, so it must render linear AND the axis
  // must not claim "log" — the effective scale, not the request, drives the tag.
  await p0.locator('.ylabel .axlabel').click();
  await expect(p0.locator('.ylabel .logtag')).toHaveCount(0);
  await expect(p0.locator('canvas')).toBeVisible();
  // And the note line says why, rather than only the axis title's hover.
  await expect(p0.locator('[data-scale-note]')).toHaveText(
    /^! Y is drawn on a linear scale: \d+ values are zero or negative$/,
  );

  expect(errors).toEqual([]);
});

test('persistence: loaded devices survive a reload and can be forgotten', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/sample.mostab.csv');
  await confirmImport(page);
  await expect(deviceOptions(page)).toHaveCount(2);
  // Both tables are written to the browser's store before the reload asks for them back.
  await storedTables(page, 2);

  // Reload: both tables come back from local storage, no re-import needed.
  await page.reload();
  await expect(deviceOptions(page)).toHaveCount(2);
  await expect(page.locator('[data-device]')).toContainText('nch_lvt'); // the active device is restored too

  // Re-importing an already-loaded table refreshes it instead of duplicating a chip.
  await loadDemo(page);
  await expect(deviceOptions(page)).toHaveCount(2);

  // Losing the registry sidecar (blocked/cleared localStorage) must NOT read as an
  // intentionally empty bench: the stored tables still restore, nothing is deleted.
  await page.evaluate(() => localStorage.removeItem('gmid.tables'));
  await page.reload();
  await expect(deviceOptions(page)).toHaveCount(2);

  // A structurally corrupt registry (a list of non-uids) is equally non-authoritative:
  // it must not be trusted to delete stored tables.
  await page.evaluate(() => localStorage.setItem('gmid.tables', '{"order":[null]}'));
  await page.reload();
  await expect(deviceOptions(page)).toHaveCount(2);

  // clear all → back to the empty boot state, and a reload stays empty.
  const dlg = await openSettings(page, 'stored');
  await dlg.locator('[data-clear-tables]').click();
  await page.locator('[data-settings-close]').click();
  await expect(page.locator('.welcome')).toBeVisible();
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(deviceOptions(page)).toHaveCount(0);
});

test('dashboard: a family or sweep the active device lacks is kept, drawn without it, and said', async ({
  page,
}) => {
  await page.goto('/');
  await loadDemo(page);
  const p0 = page.locator('.grid .panel').first();
  await expect(p0.locator('select.fam')).toHaveValue('l');
  // An edit makes the canonical panel the user's own, so a device swap keeps it.
  await p0.locator('button[title="switch chart / table"]').click();
  await p0.locator('button[title="switch chart / table"]').click();
  // Sweep the drain voltage, which the demo device sweeps.
  const sweepSel = page.locator('label.axis', { hasText: 'sweep' }).locator('select');
  await sweepSel.selectOption('vds');

  // A device with neither a length nor a drain-voltage sweep: the panel draws one curve and the
  // bench sweeps vgs, each saying so, and neither choice is erased.
  await page.locator('.load input[type=file]').setInputFiles('e2e/fixtures/single-l.mostab.csv');
  await confirmImport(page);
  await expect(page.locator('[data-device]')).toContainText('nch_singleL');
  await expect(page.locator('[data-family-note]')).toHaveCount(1);
  await expect(page.locator('[data-family-note]')).toContainText(
    'family l: this device does not sweep it, so one curve is drawn',
  );
  await expect(page.locator('[data-sweep-note]')).toContainText(
    'vds is not swept by this device — vgs is used',
  );

  // Back on the demo device both come back as they were.
  await selectTable(page, 'nmos_demo');
  await expect(page.locator('[data-device]')).toContainText('nmos_demo');
  await expect(page.locator('[data-family-note]')).toHaveCount(0);
  await expect(page.locator('[data-sweep-note]')).toHaveCount(0);
  await expect(sweepSel).toHaveValue('vds');
  await expect(page.locator('.grid .panel').last().locator('select.fam')).toHaveValue('l');
});
