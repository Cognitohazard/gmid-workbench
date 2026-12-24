import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { confirmImport, loadSheetFile } from './helpers';

// A sheet with its circuit, and its parts in the panel.

const spec = (name: string, value: number, unit: string, displayUnit?: string) => ({
  name,
  owner: 'spec',
  value,
  unit,
  displayUnit,
});
const choice = (name: string, value: number, unit: string) => ({
  name,
  owner: 'choice',
  value,
  unit,
});
const transistor = (name: string, type: 'n' | 'p', nodes: string, sizes: object) => {
  const [d, g, s, b] = nodes.split(' ');
  return { name, type, d, g, s, b, ...sizes };
};

/** A five-transistor OTA with its test bench. The voltage of its second input is not stated. */
export const OTA = {
  formatVersion: 3,
  title: 'OTA with a circuit',
  params: [
    spec('VDD', 1.8, 'V'),
    spec('V_vinp', 1.1, 'V'),
    spec('IB', 1e-5, 'A'),
    spec('CL', 2e-12, 'F'),
    choice('L_M1', 5e-7, 'm'),
    choice('L_M3', 5e-7, 'm'),
    choice('L_M6', 5e-7, 'm'),
    choice('gm_id_M1', 12, '1/V'),
    choice('gm_id_M3', 8, '1/V'),
    choice('gm_id_M6', 10, '1/V'),
    spec('SR_min', 5e6, 'V/s', 'V/µs'),
  ],
  ports: ['vdd', 'out', 'vinp', 'vinn', 'ibias'],
  imposed: { vdd: 'VDD', vinp: 'V_vinp' },
  transistors: [
    transistor('M1', 'n', 'net1 vinp tail gnd', { L: 'L_M1', gm_id: 'gm_id_M1' }),
    transistor('M2', 'n', 'out vinn tail gnd', { L: 'L_M1', W: 'M1.W' }),
    transistor('M3', 'p', 'net1 net1 vdd vdd', { L: 'L_M3', gm_id: 'gm_id_M3' }),
    transistor('M4', 'p', 'out net1 vdd vdd', { L: 'L_M3', W: 'M3.W' }),
    transistor('M6', 'n', 'ibias ibias gnd gnd', { L: 'L_M6', gm_id: 'gm_id_M6' }),
    transistor('M5', 'n', 'tail ibias gnd gnd', { L: 'L_M6', W: '2*M6.W' }),
  ],
  elements: [
    { name: 'IB', kind: 'I', between: ['vdd', 'ibias'], value: 'IB', testbench: true },
    { name: 'CL', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true },
  ],
  equations: [{ name: 'SR', expr: 'M5.id/CL', unit: 'V/s' }],
  checks: [{ id: 'sr', label: 'SR', kind: 'critical', lhs: 'SR', op: '>=', rhs: 'SR_min' }],
};

export interface Opened {
  panel: Locator;
  design: Locator;
  line: Locator;
  row: (id: string) => Locator;
  field: (name: string) => Locator;
  /** Types a text into a field and leaves the field. */
  type: (name: string, text: string) => Promise<void>;
}

export const inPanel = (page: Page): Opened => {
  const panel = page.locator('.sheet').first();
  const design = panel.locator('[data-file-design]');
  const field = (name: string): Locator => design.getByLabel(name, { exact: true });
  return {
    panel,
    design,
    line: panel.locator('[data-verdict-sentence]'),
    row: (id) => design.locator(`[data-row="${id}"]`),
    field,
    async type(name, text) {
      await field(name).fill(text);
      await field(name).press('Enter');
      await field(name).blur();
    },
  };
};

const FIXTURES = 'e2e/fixtures';
/** The tables of an n-channel and a p-channel device. */
export const N = 'demo-coarse.mostab.csv';
export const P = 'pmos-demo-coarse.mostab.csv';

export const table = (name: string, change = (text: string): string => text) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(change(readFileSync(`${FIXTURES}/${name}`, 'utf8'))),
});

/** A table with a column more, which holds one value. */
export const withColumn = (column: string, value: number) => (text: string) => {
  let isHead = true;
  return text
    .split('\n')
    .map((line) => {
      if (!line || line.startsWith('#')) return line;
      const more = isHead ? column : value;
      isHead = false;
      return `${line},${more}`;
    })
    .join('\n');
};

/** The table at another condition, with 1.5 times the output conductance. */
export const slow = (text: string): string => {
  let gds = -1;
  return text
    .split('\n')
    .map((line) => {
      if (line.startsWith('# corner')) return '# corner: ss';
      if (line.startsWith('# temp')) return '# temp: -40';
      if (!line || line.startsWith('#')) return line;
      const cells = line.split(',');
      if (gds < 0) gds = cells.indexOf('GDS');
      else cells[gds] = String(1.5 * Number(cells[gds]));
      return cells.join(',');
    })
    .join('\n');
};

/** The OTA with every value, a gain and a requirement on it. */
export const whole = (over: { gain?: number; [key: string]: unknown } = {}) => {
  const { gain = 10, ...rest } = over;
  const min = { name: 'Av_min', owner: 'spec', value: gain, unit: 'V/V', displayUnit: 'dB' };
  return {
    ...OTA,
    params: [...OTA.params, min],
    imposed: { ...OTA.imposed, vinn: 'V_vinp' },
    equations: [
      ...OTA.equations,
      { name: 'Rout', expr: '1/(M2.gds + M4.gds)', unit: 'ohm' },
      { name: 'Av', expr: 'M1.gm*Rout', unit: 'V/V' },
    ],
    checks: [
      ...OTA.checks,
      { id: 'av', label: 'Av', kind: 'critical', lhs: 'Av', op: '>=', rhs: 'Av_min' },
    ],
    ...rest,
  };
};

/** Opens a sheet on the tables. */
export async function open(
  page: Page,
  sheet: { title: string },
  tables: ReturnType<typeof table>[] = [table(N), table(P)],
): Promise<Opened> {
  await page.goto('/');
  await page.locator('.load input[type=file]').setInputFiles(tables);
  await confirmImport(page);
  await loadSheetFile(page, sheet);
  const opened = inPanel(page);
  await expect(opened.design).toBeVisible();
  return opened;
}
