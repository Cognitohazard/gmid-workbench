import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';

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

/** One transistor with its drain at the voltage `out`, and a current of 10 µA. The tables of the tests end
 *  at 1.2 V, so a drain at 3 V leaves the design undetermined, with a reason that no field gives. */
export const stage = (title: string, out: number) => ({
  ...{ formatVersion: 3, title },
  params: [{ name: 'V_half', owner: 'spec', value: out / 2, unit: 'V' }],
  ports: ['in', 'out'],
  imposed: { in: 'find', out: '2*V_half' },
  transistors: [
    {
      ...{ name: 'M1', type: 'n', L: 5e-7, gm_id: 10, id: 1e-5 },
      ...{ d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
    },
  ],
});

const designOf = (panel: Locator): Locator => panel.locator('[data-file-design]');

/** The field of a value in the Design tab, by the name that it has for a screen reader, for example
 *  `gm/ID of M1` or `CL`. */
export const valueField = (panel: Locator, name: string) =>
  designOf(panel).getByLabel(name, { exact: true });

/** Types a value into its field in the Design tab and leaves the field. */
export async function typeValue(panel: Locator, name: string, text: string) {
  const field = valueField(panel, name);
  await field.fill(text);
  await field.press('Enter');
  await field.blur();
}

/** The row of a part in the Design tab, by the start of its line, for example the transistor `M1`. */
export const partRow = (panel: Locator, name: string) =>
  designOf(panel)
    .locator('.row')
    .filter({
      has: panel.page().locator('.name', { hasText: new RegExp(`^${name}$`) }),
    });

/** The row of a transistor in the Design tab. A node can have the same name. */
export const transistorRow = (panel: Locator, name: string) =>
  partRow(panel, name).and(panel.page().locator('[data-row^="transistors."]'));

/** The row of a requirement in the Design tab, by its name. Its first cell says `met` or `not met`. */
export const requirement = (panel: Locator, name: string) =>
  designOf(panel)
    .locator('.requirement')
    .filter({
      has: panel.page().locator('.name', { hasText: new RegExp(`^${name}$`) }),
    });

/** The fields of the row under the title as text, `name: value | name: value`. A value without a name stands alone. */
export const rowText = (row: Locator): Promise<string> =>
  row.locator('.cell').evaluateAll((cells) =>
    cells
      .map((cell) => {
        const [name, value] = ['dt', 'dd'].map((part) =>
          (cell.querySelector(part)!.textContent ?? '').replace(/\s+/g, ' ').trim(),
        );
        return cell.classList.contains('bare') ? value : `${name}: ${value}`;
      })
      .join(' | '),
  );

/** Waits until the row under the title has these fields. */
export const says = (row: Locator, fields: string | RegExp) => {
  const text = expect.poll(() => rowText(row));
  return typeof fields === 'string' ? text.toContain(fields) : text.toMatch(fields);
};

/** The outcome that the row of a requirement shows. */
export const outcome = (row: Locator) => row.locator('.g');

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
  const design = designOf(panel);
  return {
    panel,
    design,
    line: panel.locator('[data-verdict-sentence]'),
    row: (id) => design.locator(`[data-row="${id}"]`),
    field: (name) => valueField(panel, name),
    type: (name, text) => typeValue(panel, name, text),
  };
};

const FIXTURES = 'e2e/fixtures';
/** The tables of an n-channel and a p-channel device, by the names of their files. */
export const N = 'demo-coarse';
export const P = 'pmos-demo-coarse';

/** A table to load: its table file, or its CSV with a change to the text. */
export const table = (name: string, change?: (text: string) => string) => {
  if (!change)
    return {
      name: `${name}.gmid`,
      mimeType: 'application/octet-stream',
      buffer: readFileSync(`${FIXTURES}/${name}.gmid`),
    };
  const csv = `${name}.mostab.csv`;
  return {
    name: csv,
    mimeType: 'text/csv',
    buffer: Buffer.from(change(readFileSync(`${FIXTURES}/${csv}`, 'utf8'))),
  };
};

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

/** A table without one of its columns. */
export const withoutColumn = (column: string) => (text: string) => {
  let at = -1;
  return text
    .split('\n')
    .map((line) => {
      if (!line || line.startsWith('#')) return line;
      const cells = line.split(',');
      if (at < 0) at = cells.indexOf(column);
      return cells.filter((_, i) => i !== at).join(',');
    })
    .join('\n');
};

/** A table with other values in one column. */
export const changed = (column: string, change: (value: number) => number) => (text: string) => {
  let at = -1;
  return text
    .split('\n')
    .map((line) => {
      if (!line || line.startsWith('#')) return line;
      const cells = line.split(',');
      if (at < 0) at = cells.indexOf(column);
      else cells[at] = String(change(Number(cells[at])));
      return cells.join(',');
    })
    .join('\n');
};

/** The table at another condition, with 1.5 times the output conductance. */
export const slow = (text: string): string =>
  changed(
    'GDS',
    (gds) => 1.5 * gds,
  )(text)
    .replace(/^# corner.*$/m, '# corner: ss')
    .replace(/^# temp.*$/m, '# temp: -40');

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
