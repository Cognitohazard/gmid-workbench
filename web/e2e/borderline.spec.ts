// A requirement that misses by less than the error of the table: the verdict, its line and its row, the
// wait for the error, one error for each number, and the line on a phone (docs/ui.md, "The table error").
//
// The length of M1 lies between two stored lengths, so the gain of 23.69 dB has a table error of a few
// percent.

import { test, expect, type Locator } from '@playwright/test';
import { whole, table, N, P, type Opened } from './circuit';
import { open } from './helpers';

const badge = ({ panel }: Opened) => panel.locator('[data-feasibility]');

test.beforeEach(({}, testInfo) => testInfo.setTimeout(90_000));

const LIMITS = [
  { limit: '10', verdict: 'compliant', word: '✓ compliant', mark: '✓', line: /^Compliant/ },
  {
    limit: '23.75',
    verdict: 'borderline',
    word: '◐ borderline',
    mark: '◐',
    line: /^Borderline\sat\stt\s*◐\sAv\s23\.69\sdB\s±\s[\d.]+\sdB\s\/\s23\.75\sdB\s−1\s%\s*simulate\sM1\sat\sL\s=\s300\snm\sto\sfind\sout$/,
  },
  {
    limit: '30',
    verdict: 'non-compliant',
    word: '✗ non-compliant',
    mark: '✗',
    line: /^Non-compliant\sat\stt\s*✗\sAv\s23\.69\sdB/,
  },
];

test('borderline: one gain at three limits has three verdicts, and no word changes by itself', async ({
  page,
}) => {
  const sheet = await open(page, whole(), [table(N), table(P)]);
  const { panel, line, row, type } = sheet;
  await type('L of M1', '300n');
  await expect(badge(sheet)).toHaveText('✓ compliant');

  // Every word that the badge shows, in order.
  await badge(sheet).evaluate((el) => {
    const head = el.closest('.shead')!;
    const seen: string[] = [];
    let last = el.getAttribute('data-verdict');
    Object.assign(window, { seen });
    new MutationObserver(() => {
      const word = head.querySelector('[data-feasibility]')?.getAttribute('data-verdict') ?? null;
      if (word && word !== last) seen.push(word);
      last = word;
    }).observe(head, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen.splice(0));

  for (const { limit, verdict, word, mark, line: text } of LIMITS) {
    await type('Av', limit);
    await expect(badge(sheet)).toHaveText(word, { timeout: 20_000 });
    await expect(badge(sheet)).toHaveAttribute('data-verdict', verdict);
    await expect(line).toHaveText(text, { useInnerText: true });
    await expect(row('checks.1')).toContainText(mark);
    // Between two verdicts, the badge can say that the next one is on its way.
    const final = (await seen()).filter((w) => !['updating', 'calculating'].includes(w));
    expect(final).toEqual(verdict === 'compliant' ? [] : [verdict]);
  }

  // While the error is calculated, the numbers stand and the verdict waits.
  await type('Av', '23.75');
  await expect(badge(sheet)).toHaveText('— calculating');
  await expect(badge(sheet)).toHaveAttribute('aria-busy', 'true');
  await expect(line).toHaveText(
    /^Calculating\sat\stt\s*✗\sAv\s23\.69\sdB\s\/\s23\.75\sdB\s−1\s%$/,
    {
      useInnerText: true,
    },
  );
  await expect(panel).toContainText('calculating table error');
  await expect(badge(sheet)).toHaveText('◐ borderline', { timeout: 20_000 });
  await expect(badge(sheet)).toHaveAttribute('aria-busy', 'false');
});

test('borderline: a value that misses its typed range by less than the table error says what to simulate', async ({
  page,
}) => {
  const range = { max: 12.3 };
  const params = whole().params.map((p) =>
    p.name === 'gm_id_M1' ? { ...p, value: 'find', range } : p,
  );
  const sheet = await open(page, whole({ params, required: { 'M1.gm': 1.2e-4 } }));
  const { panel, line, field, type } = sheet;
  // At a stored length, the table shows the miss.
  await expect(badge(sheet)).toHaveText('✗ non-compliant', { timeout: 20_000 });
  const miss = String.raw`gm of M1 = 120\sµS needs gm/ID of M1 = 12\.\d\s/V, but its range ends at 12\.3\s/V\.`;
  await expect(line).toHaveText(
    new RegExp(String.raw`^\s*Non-compliant at tt: ${miss}\s*(why.*)?$`),
  );
  await type('L of M1', '300n');
  await expect(badge(sheet)).toHaveText('◐ borderline', { timeout: 20_000 });
  await expect(line).toHaveText(
    new RegExp(
      String.raw`^\s*Borderline at tt: ${miss}\s*Simulate M1 at L = 300\snm to find out\.`,
    ),
  );
  await expect(panel).toContainText(/its table error is [\d.]+\s%/);
  await expect(field('gm/ID of M1')).toHaveValue(/^12\.6/);
});

test('borderline: a value has one error in the line, in its row and in its equation', async ({
  page,
}) => {
  const sheet = await open(page, whole(), [table(N), table(P)]);
  const { panel, design, line, row, type } = sheet;
  await type('L of M1', '300n');
  await type('Av', '23.75');
  await expect(badge(sheet)).toHaveText('◐ borderline', { timeout: 20_000 });

  const errorIn = async (of: Locator): Promise<string> =>
    (await of.innerText()).replace(/\u00a0/g, ' ').match(/± ?([\d.]+)/)?.[1] ?? 'none';
  const inLine = await errorIn(line);
  const inRow = await errorIn(row('checks.1'));
  expect(inLine).toMatch(/^[\d.]+$/);
  expect(inRow).toBe(inLine);
  // The equation has the gain as a ratio, so its error is in percent: 5 % is 0.42 dB.
  const share = Number(await errorIn(row('equations.2')));
  expect(20 * Math.log10(1 + share / 100)).toBeCloseTo(Number(inLine), 1);
  await expect(row('checks.1')).toContainText(
    /margin −1\s% is within its table error of [\d.]+\s%/,
  );

  // The reason names the estimate that stands beside the number. The one of a number that no requirement
  // compares is another one.
  const reasonOf = async (id: string): Promise<Locator> => {
    await row(id)
      .getByRole('button', { name: /^table error of/ })
      .first()
      .click();
    return panel.locator('[data-table-error-reason]');
  };
  await expect(await reasonOf('checks.1')).toContainText(
    'reads the table between its points in several ways and adds the largest change along each axis.',
  );

  // On a phone the line breaks at a dot, and nothing scrolls sideways.
  await page.setViewportSize({ width: 400, height: 900 });
  await expect(line).toBeVisible();
  const wide = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(wide).toBeLessThanOrEqual(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await expect(design).toBeVisible();
});
