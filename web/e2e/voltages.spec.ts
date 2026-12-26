import { test, expect, type Locator, type Page } from '@playwright/test';
import { inPanel, OTA, type Opened } from './circuit';
import { confirmImport, loadDemo, loadSheetFile, openAddMenu } from './helpers';

// The branches of a sheet from the supply to ground, drawn to scale, and the choices that move the headroom
// of the transistor that was clicked.

const SCREENS = 'e2e/__screens__';
const TABLES = ['demo-coarse.mostab.csv', 'pmos-demo-coarse.mostab.csv'];
const COMPLETE = { ...OTA, imposed: { ...OTA.imposed, vinn: 'V_vinp' } };

interface InVoltages extends Opened {
  picture: Locator;
  box: (name: string) => Locator;
  /** The names of the boxes, in the order of the Tab key. */
  boxes: () => Promise<string[]>;
  /** The fifth cell of a box, which has its headroom. */
  headroom: (name: string) => Locator;
}

async function openVoltages(page: Page, sheet: { title: string }): Promise<InVoltages> {
  await page.goto('/');
  await page
    .locator('.load input[type=file]')
    .setInputFiles(TABLES.map((name) => `e2e/fixtures/${name}`));
  await confirmImport(page);
  await loadSheetFile(page, sheet);
  const opened = inPanel(page);
  const { design } = opened;
  await expect(opened.row('transistors.0')).toBeVisible();
  await design.getByRole('button', { name: 'Voltages', exact: true }).click();
  const picture = design.locator('[data-voltages-picture]');
  const box = (name: string): Locator => picture.locator(`[data-box="${name}"]`);
  await expect(picture.locator('[data-box]').first()).toBeVisible();
  return {
    ...opened,
    picture,
    box,
    boxes: () =>
      picture
        .locator('[data-box]')
        .evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset.box!)),
    headroom: (name) => box(name).getByRole('cell').nth(4),
  };
}
const heightOf = async (box: Locator): Promise<number> => (await box.boundingBox())!.height;

test('each branch is a column to scale, and a click shows what moves a headroom', async ({
  page,
}) => {
  const { design, row, box, boxes, headroom } = await openVoltages(page, {
    ...COMPLETE,
    params: COMPLETE.params.map((p) =>
      ['VDD', 'V_vinp'].includes(p.name) ? { ...p, owner: 'choice' } : p,
    ),
  });
  await expect(headroom('M5')).toHaveText(/^\d+\smV$/);
  expect(await boxes()).toEqual(['M3', 'M1', 'M5', 'M4', 'M2', 'IB', 'M6']);
  // The two branches of the pair have the same height, and the tail stands under both.
  const whole = await heightOf(box('M5'));
  const [left, right] = await Promise.all(
    [
      ['M3', 'M1'],
      ['M4', 'M2'],
    ].map(async (names) => {
      const heights = await Promise.all(names.map((name) => heightOf(box(name))));
      return heights.reduce((a, b) => a + b, whole);
    }),
  );
  expect(left).toBeCloseTo(right, 0);
  expect((await box('M5').boundingBox())!.width).toBeGreaterThan(
    1.8 * (await box('M1').boundingBox())!.width,
  );
  await expect(row('transistors.0')).toBeHidden();

  // The head line has the headroom of the box.
  const least = design.locator('[data-voltages-least]');
  const name = (await least.getByRole('button').textContent())!;
  await expect(least).toContainText((await headroom(name).textContent())!);
  await least.getByRole('button').click();
  await expect(design.locator('[data-moves]')).toHaveAttribute('data-moves', name);

  // Three choices of each group show at first, those with the largest change before the others. The lengths
  // come last, each with the length that it rises to.
  await box('M1').getByRole('button').click();
  const choices = design.locator('[data-moves="M1"] [data-move]');
  const lengths = choices.filter({ has: page.locator('.effect', { hasText: 'at' }) });
  await expect(choices).toHaveCount(5);
  await expect(lengths).toHaveCount(2);
  await design.locator('[data-moves="M1"]').getByRole('button', { name: '1 more' }).click();
  await expect(choices).toHaveCount(6);
  await expect(lengths).toHaveCount(2);
  const texts = await choices.locator('.effect').allInnerTexts();
  const firstLength = texts.findIndex((text) => text.startsWith('at'));
  expect(firstLength).toBeGreaterThan(0);
  for (const group of [texts.slice(0, firstLength), texts.slice(firstLength)]) {
    const changes = group.map((text) => {
      expect(text).toMatch(
        group[0] === texts[0] ? /^[+−][\d.]+\smV$/ : /^at [\d.]+\s[nµ]m\s[+−][\d.]+\smV$/,
      );
      return parseFloat(/[+−]([\d.]+)/.exec(text)![1]);
    });
    expect(changes).toEqual(changes.toSorted((x, y) => y - x));
  }

  await box('M5').getByRole('button').click();
  const moves = design.locator('[data-moves="M5"]');
  await expect(moves.locator('[data-move]').first()).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/voltages.png` });

  // A field here is the field of the row, with the same undo.
  const before = (await headroom('M5').textContent())!;
  const gate = moves.getByLabel('gm/ID of M6', { exact: true });
  const change = moves.locator('[data-move="M6.gm_id"] .effect');
  const wasChange = (await change.textContent())!;
  const said = await moves.evaluateHandle((el) => {
    const texts = new Set<string>();
    new MutationObserver(() => texts.add((el as HTMLElement).innerText)).observe(el, {
      ...{ childList: true, characterData: true, attributes: true, subtree: true },
    });
    return texts;
  });
  await gate.fill('14');
  await gate.press('Enter');
  await expect(headroom('M5')).not.toHaveText(before);
  await expect(change).not.toHaveText(wasChange);
  await expect(design.locator('.outdated')).toHaveCount(0);
  // Until the new changes are there, the old ones stay, and nothing says that there will be none.
  const saidTexts = await said.evaluate((all) => [...all]);
  expect(saidTexts.length).toBeGreaterThan(0);
  expect(saidTexts.filter((text) => text.includes('not calculated'))).toEqual([]);
  await expect(headroom('M5')).toHaveText(/^\d+\smV$/);
  await design.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(headroom('M5')).toHaveText(before);
  await expect(gate).toHaveValue('10');
});

test('a node without a voltage hatches its branch, and a click says why', async ({ page }) => {
  const { design, line, field, picture, box } = await openVoltages(page, OTA);
  const hatched = picture.locator('.box.unknown');
  await expect(hatched.first()).toBeVisible();
  await expect(box('M6')).toHaveClass(/diode/);
  await hatched.first().getByRole('button').click();
  await expect(design.getByRole('status')).toContainText('waits for V(vinn)');
  // A link to a field that is not in the picture shows the rows.
  await line.getByRole('button', { name: 'V(vinn)' }).click();
  await expect(field('V(vinn)')).toBeFocused();
  await expect(picture).toHaveCount(0);
});

test('Tab goes from transistor to transistor in a branch, and then to the next branch', async ({
  page,
}) => {
  const { design, box, headroom } = await openVoltages(page, COMPLETE);
  await expect(headroom('M5')).toHaveText(/mV$/);
  await box('M1').getByRole('button').focus();
  for (const next of ['M5', 'M4', 'M2']) {
    await page.keyboard.press('Tab');
    await expect(box(next).getByRole('button')).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(design.locator('[data-moves="M2"]')).toBeVisible();
});

test('on a phone the bias branches stand below, and only the picture scrolls sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 900 });
  const { design, picture, headroom } = await openVoltages(page, {
    ...COMPLETE,
    // Four more branches of the signal path are too wide for a phone.
    ports: [...COMPLETE.ports, 'q1', 'q2', 'q3', 'q4'],
    imposed: { ...COMPLETE.imposed, q1: 0.9, q2: 0.9, q3: 0.9, q4: 0.9 },
    transistors: [
      ...COMPLETE.transistors,
      ...[1, 2, 3, 4].map((i) => ({
        ...COMPLETE.transistors[5],
        ...{ name: `MQ${i}`, d: `q${i}`, W: 'M6.W' },
      })),
    ],
  });
  await expect(headroom('M5')).toHaveText(/mV$/);
  await expect(design.getByRole('button', { name: 'Canvas', exact: true })).toHaveCount(0);
  await expect(picture.getByRole('table')).toHaveCount(2);
  await expect(picture.getByRole('table', { name: 'Bias branches' })).toBeVisible();
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  expect(widths[0]).toBeLessThanOrEqual(widths[1]);
  const scroll = picture.locator('.scroll').first();
  expect(await scroll.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  // The scale stays in view.
  const axis = scroll.locator('.axis');
  const from = (await axis.boundingBox())!.x;
  await scroll.evaluate((e) => e.scrollTo({ left: 200 }));
  expect((await axis.boundingBox())!.x).toBeCloseTo(from, 0);
  await design.getByRole('button', { name: 'Rows', exact: true }).click();
  await expect(picture).toHaveCount(0);
});

test('a sheet without parts says where to start', async ({ page }) => {
  await page.goto('/');
  await loadDemo(page);
  await (await openAddMenu(page)).locator('[data-new="empty"]').click();
  const { design } = inPanel(page);
  await design.getByRole('button', { name: 'Voltages', exact: true }).click();
  await expect(design.locator('[data-voltages-empty]')).toBeVisible();
});
