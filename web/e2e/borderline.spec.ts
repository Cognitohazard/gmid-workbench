// A requirement that misses by less than the error of the table: the verdict, its line and its row, the
// wait for the error, one error for each number, and the line on a phone (docs/ui.md, "The table error").
//
// The length of M1 lies between two stored lengths, so the gain of 23.69 dB has a table error of a few
// percent.

import { test, expect, type Locator } from '@playwright/test';
import { whole, table, N, P, type Opened } from './circuit';
import { open } from './helpers';

const badge = ({ panel }: Opened) => panel.locator('[data-feasibility]');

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

  // Each verdict that differs from the one before it, in order. Between two of them, the badge can say that the
  // next one is on its way, and on a slow machine it says so before the same verdict too.
  await badge(sheet).evaluate((el) => {
    const head = el.closest('.sides')!;
    const seen: string[] = [];
    let last = el.getAttribute('data-verdict');
    Object.assign(window, { seen });
    new MutationObserver(() => {
      const word = head.querySelector('[data-feasibility]')?.getAttribute('data-verdict') ?? null;
      if (!word || word === last || word === 'updating' || word === 'calculating') return;
      seen.push(word);
      last = word;
    }).observe(head, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen.splice(0));

  for (const { limit, verdict, word, mark, line: text } of LIMITS) {
    await type('Av', limit);
    await expect(badge(sheet)).toHaveText(word);
    await expect(badge(sheet)).toHaveAttribute('data-verdict', verdict);
    await expect(line).toHaveText(text, { useInnerText: true });
    await expect(row('checks.1')).toContainText(mark);
    expect(await seen()).toEqual(verdict === 'compliant' ? [] : [verdict]);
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
  await expect(badge(sheet)).toHaveText('◐ borderline');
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
  await expect(badge(sheet)).toHaveText('✗ non-compliant');
  const miss = String.raw`gm of M1 = 120\sµS needs gm/ID of M1 = 12\.\d\s/V, but its range ends at 12\.3\s/V\.`;
  await expect(line).toHaveText(
    new RegExp(String.raw`^\s*Non-compliant at tt: ${miss}\s*(why.*)?$`),
  );
  await type('L of M1', '300n');
  await expect(badge(sheet)).toHaveText('◐ borderline');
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
  await expect(badge(sheet)).toHaveText('◐ borderline');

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

// M1 takes the gate of M2 up to the supply, and M2 then takes V(out) down to 337 mV. With the error between two
// stored lengths, it can be 330 mV.
test('borderline: a requirement that clearly fails beside a voltage that is just missed decides', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const transistor = (name: string, d: string, g: string, sizes: object) => ({
    ...{ name, type: 'n', d, g, s: 'gnd', b: 'gnd', region: 'none' },
    ...sizes,
  });
  const sheet = await open(
    page,
    {
      ...{ formatVersion: 3, title: 'Two stages', imposed: { vdd: 1, in: 'find' } },
      transistors: [
        transistor('M1', 'x', 'in', { L: 5e-7, W: 5e-6 }),
        transistor('M2', 'out', 'x', { L: 3e-7, W: 2e-6 }),
      ],
      elements: [
        { name: 'R1', kind: 'R', between: ['vdd', 'x'], value: 1e4 },
        { name: 'R2', kind: 'R', between: ['vdd', 'out'], value: 1e3 },
      ],
      required: { 'V(out)': 0.33 },
      equations: [{ name: 'gm1', expr: 'M1.gm', unit: 'S' }],
      checks: [{ id: 'gm1', label: 'gm1', kind: 'critical', lhs: 'gm1', op: '>=', rhs: 1e-15 }],
    },
    [table(N)],
  );
  const { panel, design, line, row, type } = sheet;
  await expect(badge(sheet)).toHaveText('◐ borderline');
  await expect(line).toHaveText(
    /^Borderline\sat\stt\s*◐\sno\soperating\spoint\sfound\swith\sV\(out\)\s=\s0\.33\sV,\sbut\sthe\stable\serror\sallows\sone/,
    { useInnerText: true },
  );
  await expect(row('checks.0')).toContainText('?');
  await expect(row('checks.0')).not.toContainText('V(out)');

  await type('gm1', '1m');
  await expect(badge(sheet)).toHaveText('✗ non-compliant');
  const miss = String.raw`✗\sgm1\s[\d.]+\s[a-zµ]?S\s/\s1\smS\s−100\s%\sat\sV\(out\)\s=\s0\.337\sV`;
  await expect(line).toHaveText(new RegExp(String.raw`^Non-compliant\sat\stt\s*${miss}`), {
    useInnerText: true,
  });
  // The number stands only at the requirement, with the voltage beside it.
  await expect(row('checks.0').locator('[data-beside]')).toHaveText('at V(out) = 0.337 V');
  await expect(row('equations.0')).not.toContainText(/\dS|\d\s[a-zµ]?S/);
  await expect(panel.locator('[data-warnings]')).toHaveCount(0);
  await expect(design).not.toContainText('table error not calculated');

  await panel.locator('.sexpmenu summary').click();
  await panel.locator('[data-copy-results]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\u00a0/g, ' ')).toMatch(/^# not met: gm1 .* at V\(out\) = 0\.337 V$/m);
  expect(copied).not.toMatch(/^gm1\t/m);
});
