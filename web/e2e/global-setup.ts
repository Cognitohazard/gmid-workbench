import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
// The synthetic EKV oracle is an internal test fixture (not in the public barrel), so import it
// by deep path. importMostab comes from the public surface.
import {
  generateDemoDevice,
  offAtZeroVds,
  scaleQuantities,
  signedMirrorDemo,
  toMostabCsv,
  withColumns,
} from '../../src/demo/index';
import { importMostab, numbersOf, tableFileOf, type DeviceTable } from '../../src/index';
import { foldedDemo } from '../../src/lookup/fold.fixtures';

// The app boots empty, so the e2e suite loads the demo device from a file. We regenerate it here
// (rather than commit a multi-megabyte blob) so the fixture always tracks the oracle.
//
// The grid is the one the core library tests use (src/sheet/library.fixtures.ts): vds from 0 to
// 1.2 V and vsb from 0 to 0.9 V, both in 0.05 V steps. On that grid a library sheet opened in the
// app gives the same numbers the core tests pin, so the screenshots the suite takes agree with
// them. A coarser body-bias sweep is not enough for that: a node the engine solves (the 5T OTA's
// tail node, for one) falls between two slices, and the interpolated result moves the sizing off
// the engine's own numbers. The drain range starts at 0 because a library sheet can put a device
// below 0.3 V at an end of its operating range (the 5T OTA's input pair at the top of its
// common-mode range). Both ranges reach past every body bias and drain-source voltage a library
// sheet asks for at its defaults or at an end of its operating range. The
// vsb = 0 slice is the table without the axis, to the last bit, and the bench seeds a body-bias
// slider at its first value, so every chart assertion written against the three-axis device
// (4 lengths, 25 vds values, gm/ID ceiling, etc.) sees the same curves.
const VDS = { min: 0, max: 1.2, step: 0.05 };
const VSB = { min: 0, max: 0.9, step: 0.05 };

// The same device on a coarser grid, for the tests that never read a number to four digits: the
// ambiguity and naming tests, and the tests that load an edited copy of the device, of its ss
// corner or of its PMOS mirror (a header dropped, added or changed), the margin-chart test that
// needs a sweep with spans the engine cannot calculate, and the process-switch tables. The fine-grid table is over 50 MB, which
// Playwright will not hand the page from memory, and the coarse one is a sixth of its size. A
// test loads its tables all from one grid: two conditions of one device on different grids are
// flagged by QA, which is not what these tests are about.
const COARSE = { vds: { min: 0.3, max: 1.2, step: 0.05 }, vsb: { min: 0, max: 0.9, step: 0.3 } };

// The same device with few bias steps, for the tests of the table error: most numbers that it gives
// between two of its steps are off by more than 1 %, and on the grids above few are.
const FEW_STEPS = { vds: { min: 0, max: 1.2, step: 0.3 }, vsb: { min: 0, max: 0.9, step: 0.45 } };

/** The demo device with the capacitances of its drain. Its cgd is large enough at the lowest gate voltage
 *  that QA reads its gate capacitance as the total. */
const demoDevice = (opts: Parameters<typeof generateDemoDevice>[0]): DeviceTable =>
  generateDemoDevice({ ...opts, drainCapacitances: true });

export default function globalSetup(): void {
  const demo = demoDevice({ vds: VDS, vsb: VSB });
  writeFixture(demo, 'demo.mostab.csv');
  const coarse = demoDevice(COARSE);
  writeFixture(coarse, 'demo-coarse.mostab.csv');
  writeFixture(demoDevice(FEW_STEPS), 'demo-few-steps.mostab.csv');
  // The same device characterized body-grounded only: three axes, so the bench shows ONE bias
  // slider. For the chart tests whose subject is that slider row, and for the sheet test about
  // a table that lacks a sweep: a sheet with every source at its body runs on it, and one that
  // lifts a source is refused.
  writeFixture(demoDevice({ vds: VDS }), 'demo-no-vsb.mostab.csv');
  // A SECOND device a sheet can really be sized on, for the tests about choosing between loaded
  // devices: another name, both bias sweeps (both in coarse 0.3 V steps — those tests check
  // which device a block reads, not the numbers to four digits, the bias points they use fall
  // on these nodes, and the coarse grid keeps the file small), and half the current per
  // unit width at every gate voltage. A block pointed at it therefore sizes to twice the width
  // it has on the demo device, so the choice shows in the block's own numbers. The body
  // transconductance and the thermal noise halve with gm, so the stored noise still gives the
  // stored γ and the table passes its own QA.
  const half = scaleQuantities(
    demoDevice({
      vds: { min: 0.3, max: 1.2, step: 0.3 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    }),
    { id: 0.5, gm: 0.5, gmb: 0.5, sth: 0.5 },
  );
  writeFixture({ ...half, id: { ...half.id, device: 'nmos_half' } }, 'demo-half.mostab.csv');
  // The same device with one gm/ID at several gate voltages, for the tests of what the Sizer and the
  // charts say there.
  const folded = foldedDemo(0.3, { vds: { min: 0.3, max: 1.2, step: 0.3 } });
  writeFixture(
    { ...folded, id: { ...folded.id, device: 'nmos_folded' } },
    'demo-folded.mostab.csv',
  );
  // The same device at six lengths (body-grounded, vds in coarse steps), for the viewer's series
  // rules: four lengths to a chart, so the fifth and sixth open a second chart.
  const six = demoDevice({
    lengths: [180e-9, 250e-9, 350e-9, 500e-9, 1e-6, 2e-6],
    vds: { min: 0.3, max: 1.2, step: 0.3 },
  });
  writeFixture({ ...six, id: { ...six.id, device: 'nmos_six' } }, 'demo-six-l.mostab.csv');
  // The same device at thirteen lengths, spaced as a characterized process has them, at tt and at
  // ss: too many to draw at once, so each length has a button, and the colour scale shows them all.
  const many = demoDevice({
    lengths: [0.15, 0.165, 0.18, 0.22, 0.25, 0.28, 0.4, 0.5, 0.56, 0.7, 1, 1.4, 2].map(
      (l) => l * 1e-6,
    ),
    vds: { min: 0.3, max: 1.2, step: 0.3 },
  });
  const manyL = (t: DeviceTable): DeviceTable => ({ ...t, id: { ...t.id, device: 'nmos_many' } });
  writeFixture(manyL(many), 'demo-many-l.mostab.csv');
  writeFixture(manyL(cornerCondition(many, 'ss', -40, { gds: 2 })), 'demo-many-l-ss.mostab.csv');
  // The same device at 39 lengths, each at most 1.1 times the one before, at tt and at ss: the row of
  // length switches folds.
  const dense = demoDevice({
    lengths: [
      0.15, 0.165, 0.18, 0.19, 0.2, 0.22, 0.24, 0.25, 0.27, 0.28, 0.3, 0.32, 0.35, 0.38, 0.4, 0.44,
      0.48, 0.5, 0.55, 0.56, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.1, 1.2, 1.3, 1.4, 1.5,
      1.6, 1.7, 1.8, 1.9, 2,
    ].map((l) => l * 1e-6),
    vds: { min: 0.3, max: 1.2, step: 0.3 },
  });
  const denseL = (t: DeviceTable): DeviceTable => ({ ...t, id: { ...t.id, device: 'nmos_dense' } });
  writeFixture(denseL(dense), 'demo-dense-l.mostab.csv');
  writeFixture(denseL(cornerCondition(dense, 'ss', -40, { gds: 2 })), 'demo-dense-l-ss.mostab.csv');
  // The same device with 25 drain voltages from 0 V, where it carries no current and has no gm/ID.
  const off = offAtZeroVds(demoDevice({ vds: VDS }));
  writeFixture({ ...off, id: { ...off.id, device: 'nmos_off' } }, 'demo-off-at-0.mostab.csv');
  // The same oracle recast as a signed-convention PMOS table (negative vgs/vds axes),
  // for the cross-polarity overlay test.
  writeFixture(signedMirrorDemo(demo), 'pmos-demo.mostab.csv');
  // The same on the coarse grid, for the tests that load an edited copy of it.
  writeFixture(signedMirrorDemo(coarse), 'pmos-demo-coarse.mostab.csv');
  // A second characterization CONDITION of the same device: same headers apart from corner and
  // temperature, so it groups into one device, with the output conductance doubled — the
  // intrinsic gain therefore halves, which is what makes a per-condition verdict differ from
  // the nominal one instead of merely being labelled differently.
  writeFixture(cornerCondition(demo, 'ss', -40, { gds: 2 }), 'demo-ss.mostab.csv');
  // A p-channel device with the demo's own numbers, at tt and at ss: a library sheet's p-channel
  // blocks are bound to it (the one p-channel device loaded) and size on the same numbers the
  // demo gives, for the tests that read a sheet's verdict rather than a p-channel device.
  const twin = (t: DeviceTable): DeviceTable => ({
    ...t,
    id: { ...t.id, device: 'pmos_twin' },
    meta: { ...t.meta, polarity: { device: 'p', signedInput: false } },
  });
  writeFixture(twin(demo), 'pmos-twin.mostab.csv');
  writeFixture(twin(cornerCondition(demo, 'ss', -40, { gds: 2 })), 'pmos-twin-ss.mostab.csv');
  writeFixture(twin(coarse), 'pmos-twin-coarse.mostab.csv');
  // The same corner on the coarse grid, for the tests that load edited copies of it.
  writeFixture(cornerCondition(coarse, 'ss', -40, { gds: 2 }), 'demo-ss-coarse.mostab.csv');
  // A SECOND table claiming the condition demo.mostab.csv already claims, with different data:
  // one device, one condition, two characterizations of it — the ambiguity nothing may project
  // from until the bench removes one.
  writeFixture(cornerCondition(coarse, 'tt', 27, { gds: 1.5 }), 'demo-tt-alt.mostab.csv');
  // The same pair as a device of its own name, so a sheet can bind a block to it while the sheet's
  // own device is another.
  const twice = (t: DeviceTable): DeviceTable => ({ ...t, id: { ...t.id, device: 'nmos_twice' } });
  writeFixture(twice(coarse), 'twice-a.mostab.csv');
  writeFixture(twice(cornerCondition(coarse, 'tt', 27, { gds: 1.5 })), 'twice-b.mostab.csv');
  // And one table of it at ss, which nothing else claims: a condition to designate nominal.
  writeFixture(twice(cornerCondition(coarse, 'ss', -40, { gds: 2 })), 'twice-ss.mostab.csv');
  // A device whose NAME begins with the discriminator a `family:` binding uses. Its table uid then
  // begins with that word too, which is exactly the string a binding resolver that tested the
  // prefix first would swallow — so a document naming this table by uid must still resolve.
  writeFixture(
    { ...coarse, id: { ...coarse.id, device: 'family:demo' } },
    'legacy-family-name.mostab.csv',
  );
  // A table QA finds nothing in, on the coarse grid: the demo device with its output conductance raised at the first
  // drain voltage, so it falls as the device leaves triode, at every length.
  writeFixture(
    { ...leavingTriode(coarse), id: { ...coarse.id, device: 'nmos_clean' } },
    'demo-clean.mostab.csv',
  );
  // The demo device with a cgd that is almost zero where the channel is off, so its gate capacitance
  // is the channel part alone.
  writeFixture(
    {
      ...withColumns(coarse, { cgd: 1e-14 * (coarse.meta.W as number) }),
      id: { ...coarse.id, device: 'nmos_channel' },
    },
    'demo-channel-cgg.mostab.csv',
  );
  // Three processes for the process switch, every table from the same oracle. demo_a holds
  // nmos_demo at tt and ss and a signed pmos_demo at tt. demo_b holds the same two device names at
  // tt at half the current per unit width, and a second NMOS, nmos_demo_hv, so moving an NMOS
  // there is a choice. demo_c holds one NMOS characterized only from 1 µm to 4 µm and no PMOS: a
  // design typed at 500 nm reads outside its tables, and a PMOS block has nothing to move to.
  // proc-c-pmos is demo_c's PMOS, kept apart: a test loads it to fill the hole the switch left.
  // They are on the coarse grid: these tests check what the switch says, not the numbers.
  const halfB = scaleQuantities(coarse, { id: 0.5, gm: 0.5, gmb: 0.5, sth: 0.5 });
  const named = (t: DeviceTable, device: string): DeviceTable => ({
    ...t,
    id: { ...t.id, device },
  });
  writeFixture(coarse, 'proc-a-nmos.mostab.csv', 'demo_a');
  writeFixture(
    cornerCondition(coarse, 'ss', -40, { gds: 2 }),
    'proc-a-nmos-ss.mostab.csv',
    'demo_a',
  );
  writeFixture(named(signedMirrorDemo(coarse), 'pmos_demo'), 'proc-a-pmos.mostab.csv', 'demo_a');
  // A second p-channel device in demo_a, for a choice between two.
  writeFixture(
    named(signedMirrorDemo(coarse), 'pmos_demo_lvt'),
    'proc-a-pmos-lvt.mostab.csv',
    'demo_a',
  );
  writeFixture(halfB, 'proc-b-nmos.mostab.csv', 'demo_b');
  writeFixture(named(coarse, 'nmos_demo_hv'), 'proc-b-nmos-hv.mostab.csv', 'demo_b');
  writeFixture(named(signedMirrorDemo(halfB), 'pmos_demo'), 'proc-b-pmos.mostab.csv', 'demo_b');
  writeFixture(
    named(
      demoDevice({
        lengths: [1e-6, 2e-6, 4e-6],
        ...COARSE,
      }),
      'nmos_c',
    ),
    'proc-c-nmos.mostab.csv',
    'demo_c',
  );
  writeFixture(named(signedMirrorDemo(coarse), 'pmos_demo'), 'proc-c-pmos.mostab.csv', 'demo_c');
  // demo_d names its corners differently: nmos_demo at typical 27 °C and slow −40 °C, and
  // pmos_demo at typical 27 °C only. A switch from demo_a asks which corner matches tt and ss.
  writeFixture(cornerCondition(coarse, 'typical', 27, {}), 'proc-d-nmos.mostab.csv', 'demo_d');
  writeFixture(
    cornerCondition(coarse, 'slow', -40, { gds: 2 }),
    'proc-d-nmos-slow.mostab.csv',
    'demo_d',
  );
  writeFixture(
    named(signedMirrorDemo(cornerCondition(coarse, 'typical', 27, {})), 'pmos_demo'),
    'proc-d-pmos.mostab.csv',
    'demo_d',
  );
}

/** One corner of a device: the same table under another condition, with named quantity columns
 *  scaled by the fixture helper the core suite uses for the same purpose. */
function cornerCondition(
  t: DeviceTable,
  corner: string,
  temp: number,
  scale: Record<string, number>,
): DeviceTable {
  const scaled = scaleQuantities(t, scale);
  return { ...scaled, id: { device: scaled.id.device, condition: { corner, temp } } };
}

/** `t` with its gds three times higher at the first vds point than the table says. */
function leavingTriode(t: DeviceTable): DeviceTable {
  const d = t.grid.axes.findIndex((a) => a.name === 'vds');
  const gds = numbersOf(t.grid.quantities.get('gds')!);
  const stride = t.grid.shape.slice(d + 1).reduce((a, b) => a * b, 1);
  const out = Float64Array.from(gds, (v, i) =>
    Math.floor(i / stride) % t.grid.shape[d] === 0 ? 3 * v : v,
  );
  const quantities = new Map(t.grid.quantities);
  quantities.set('gds', out);
  return { ...t, grid: { ...t.grid, quantities } };
}

/** Write `t` as a CSV and as a table file, declaring the process namespace `pdk` when one is given. A test
 *  loads the table file, because the app opens it in a small part of the time that a CSV takes. A test
 *  that is about the CSV or that changes its text loads the CSV. */
function writeFixture(t: DeviceTable, filename: string, pdk?: string): void {
  const plain = toMostabCsv(t);
  const csv = new TextEncoder().encode(pdk ? plain.replace('\n', `\n# pdk: ${pdk}\n`) : plain);

  // Fail loud if our serialization ever drifts from what the importer accepts.
  const res = importMostab(csv, { filename });
  if (!res.ok)
    throw new Error(`${filename} fixture failed to import: ` + JSON.stringify(res.errors));

  writeIfChanged(filename, csv);
  writeIfChanged(
    filename.replace('.mostab.csv', '.gmid'),
    Buffer.concat([...tableFileOf(res.dataset.tables[0])]),
  );
}

function writeIfChanged(filename: string, content: Uint8Array): void {
  // test:e2e runs from web/, so process.cwd() is the web package root.
  const file = path.join(process.cwd(), `e2e/fixtures/${filename}`);
  // Another run in the same checkout may be loading this file into a page right now, and the
  // browser refuses to read a chosen file that changed on disk after it was chosen ("the
  // requested file could not be read"). The tables are generated deterministically, so a file
  // that already holds this content is left untouched; one that differs is replaced in one step,
  // by a rename, so a reader never sees it half written.
  if (existsSync(file) && readFileSync(file).equals(content)) {
    console.log(`[global-setup] e2e/fixtures/${filename} is current`);
    return;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, content);
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  console.log(`[global-setup] wrote e2e/fixtures/${filename}`);
}
