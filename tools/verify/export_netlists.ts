// Evaluate every library sheet with its example design on the sky130 tt 27 °C tables and write its
// sized netlist (src/sheet/spice.ts) as JSON, one file per sheet, for gen_decks.py to turn into
// ngspice decks. From the repository root:
//
//     npx vite-node tools/verify/export_netlists.ts [filter...] [--set address=number...]
//
// `--set` changes a number of the example design by its address, for example `--set in.gm_id=12`.
// The tables are the ones tools/gen_gmid.py writes to data/pdk/sky130/. Each transistor reads the nfet
// or the pfet table, by its channel type. The sheets in sheets/examples/ are left out, because each of
// them shows one step of the format.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importMostab } from '../../src/import';
import { runSheet, sheetFile, sizedNetlist, type DeviceResolver } from '../../src/sheet';
import type { DeviceTable } from '../../src/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHEETS = join(ROOT, 'sheets');
const SKY = join(ROOT, 'data', 'pdk', 'sky130');
const OUT = join(ROOT, 'tools', 'verify', 'generated', 'netlists');
const EXAMPLE = '.example.json';
const CORNER = { corner: 'tt', temp: 27 };
const MODELS = { n: 'sky130_fd_pr__nfet_01v8', p: 'sky130_fd_pr__pfet_01v8' } as const;

const only: string[] = [];
const numbers: Record<string, number> = {};
const args = process.argv.slice(2).filter((a) => a !== '--');
while (args.length) {
  const arg = args.shift()!;
  if (arg !== '--set') {
    only.push(arg);
    continue;
  }
  const [address, value] = (args.shift() ?? '').split('=');
  if (!address || !value || !Number.isFinite(Number(value)))
    throw new Error('--set takes an address and a number, such as in.gm_id=12');
  numbers[address] = Number(value);
}

const json = (path: string) => JSON.parse(readFileSync(join(SHEETS, path), 'utf8')) as unknown;
const paths = readdirSync(SHEETS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((g) =>
    readdirSync(join(SHEETS, g.name))
      .filter((f) => f.endsWith('.json') && !f.endsWith(EXAMPLE))
      .sort()
      .map((f) => `${g.name}/${f.replace(/\.json$/, '')}`),
  );
const LIBRARY = new Map(
  paths.map((path) => [path, json(`${path}.json`) as sheetFile.FileSheet] as const),
);

function load(model: string): DeviceTable {
  const file = join(SKY, `${model}__${CORNER.corner}__${CORNER.temp}C.mostab.csv`);
  const r = importMostab(readFileSync(file, 'utf8'));
  if (!r.ok) throw new Error(`${file} did not import`);
  return r.dataset.tables[0];
}
const tables: Readonly<Record<string, DeviceTable>> = { n: load(MODELS.n), p: load(MODELS.p) };
const resolve: DeviceResolver = Object.assign((name: string) => tables[name], {
  byPolarity: (channel: 'n' | 'p') => [channel],
});

mkdirSync(OUT, { recursive: true });
let written = 0;
for (const path of paths) {
  if (path.startsWith('examples/') || (only.length && !only.some((o) => path.includes(o)))) continue;
  const design = json(`${path}${EXAMPLE}`) as sheetFile.FileDesign;
  const values = { ...design.values, ...numbers };
  const { lines, findings } = sheetFile.openSheet({ ...design, values }, LIBRARY);
  if (!lines || findings.length)
    throw new Error(`${path}: ${findings.map((f) => f.message).join(' ')}`);
  const net = sizedNetlist(lines, runSheet(lines, tables.n, resolve));
  const out = { sheet: path, condition: `sky130 ${CORNER.corner} ${CORNER.temp} C`, models: MODELS, ...net };
  writeFileSync(join(OUT, `${path.replace('/', '__')}.json`), JSON.stringify(out, null, 2) + '\n');
  written++;
  console.log(
    `${path.padEnd(44)} ${net.circuit ? 'circuit' : 'not a circuit'}  verdict=${net.verdict}  ` +
      `devices=${net.devices.length}  wiring=${net.wiring?.state ?? '-'}  errors=${net.errors.length}`,
  );
}
console.log(`${written} sized netlists in ${relative(ROOT, OUT)}`);
