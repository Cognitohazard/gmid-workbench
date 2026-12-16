# gm/ID Workbench

> **Work in progress.** The sheet format and the scripting interface still change between versions.

With gm/ID Workbench, you design an analog circuit with your own hand-analysis equations, and the engine evaluates them on simulated transistor tables. The design is then as accurate as the simulation and as easy to explain as hand analysis.

Because no simulator runs in the loop, a change to a spec, a design choice or the process sizes the whole design again. For example, load the tables of two processes, such as sky130 and gf180mcu, and open a design. One click on the other process in the header sizes the design again on that process's tables. The result gives the worst-case margin of each spec across the loaded corners. The first switch to a process with several devices of one channel type asks once which device to use. On the synthetic demo device in Node, one evaluation of the five-transistor OTA takes about 0.5 s. One evaluation of the folded-cascode OTA takes about 1.5 s.

## The design workflow

**Hand analysis and simulation each have a limit.** Hand analysis gives insight, because each result is an equation that shows its causes. Its square-law and similar device models do not describe modern short-channel transistors well. A simulator is accurate, but each iteration is slow, and it shows numbers without their reasons. gm/ID design reads device behaviour from simulated tables, so it keeps the accuracy of the simulator and the insight of equations.

**You write the design as your own equations.** The equations read device quantities, such as gm/ID, `fT`, `gds` and the capacitances, that the tables give at each operating point. No device model stands between your equations and the data, so each quantity is as accurate as the simulator that made the tables. You decide what each equation includes, because you know the constraints of your circuit. You can leave out a term on purpose, and the engine evaluates exactly what you wrote.

**The design loop needs no simulator.** A simulator writes the tables once for each process. After that, a design is a forward evaluation of explicit equations and table lookups. It needs no simultaneous solve of the circuit. When you change a value, the engine evaluates the whole design again. For the library sheets, this takes from a few milliseconds to about a second.

**The engine finds a bias point that depends on itself with a bracketed search.** Some node voltages depend on themselves through the tables. An example is the tail node of a differential pair. `V_tail` equals the input common mode `V_cm` less the `vgs` of the input pair. The table gives that `vgs` at the bias point of the pair, and that bias point depends on `V_tail` for two reasons. The first is the body effect, because the `vsb` of the pair is `V_tail` itself. The second is the drain voltage of the pair, because its `vds` is the drain voltage less `V_tail`. `V_tail` is then on both sides of its equation, and no explicit formula gives it. The sheet marks such a value as solved and states the relation that it must satisfy.

A solver that starts from a guess follows the local slope of the relation, so it can jump, cycle or stall. Table data makes this worse, because interpolation puts kinks in the slopes. A device that leaves saturation also changes its slope sharply. A bracketed search needs only a continuous relation and a sign change between two bounds, for example ground and `V_cm` for `V_tail`. Once it has a bracket, it closes on the root. If the relation jumps or cannot be evaluated inside the bracket, the result says so.

A failed solve from a guess also cannot tell "no solution" from "bad guess". A bracketed search always ends in one of three ways. It finds the root. Or it proves that no root exists, because the relation is monotonic across the range. Or it reports undetermined, with the reason. That is why the engine can report a design as infeasible.

A guess must also lie close enough to the solution for the solver to converge. How close depends on the process and the corner, because the threshold voltage, the supply and the device curves all change. A guess that works on one process or corner can therefore fail on another. A design that converges at the typical corner can fail at a slow corner or at a supply limit. The engine's bracket for a node voltage comes from the voltages of its neighbouring nodes. Its bracket for a length comes from the lengths in the table. These brackets need no change when you move the design to another process or check another corner.

For a current, a ratio or a resistance, you give the range. The search works on a linear scale, and it stops when the interval is a millionth of the range. A wider range therefore costs no more steps, but it resolves small values more coarsely. Keep a range for a current within a few decades, so the low end is still resolved well.

A guess is not a design decision. It says nothing about the circuit, but it can change the result. A proof that the sheet is fully determined would then mean little, and a number could not be traced to your decisions. In this engine, every start comes from the sheet. A set of three or more linked unknowns starts from the solution of the simplified circuit, or from the middle of each range.

Two further effects of a guess are minor:

- A different guess, or a start from the previous answer, can give a different operating point. Suppose a tool starts from the previous answer. It can give one point when you raise a bias current to a value, and another when you lower it to that value. A sweep up and a sweep down can then disagree, and so can the app and a script. The engine solves each evaluation and each sweep sample from the sheet alone.
- A solver can report a wrong operating point with no warning. A check of the operating point catches most wrong points, such as the zero-current state of a self-biased current reference. A sheet can require each device to stay in saturation, and the library sheets require it on nearly every device. A check cannot find the right point after it rejects a wrong one. The engine therefore accepts a node voltage only between its neighbouring nodes, and it searches your typed range first.

These minor effects remain only where a circuit has two valid states, such as a latch.

**The engine checks that the design is fully determined before it evaluates it.** It proves this from the structure of the sheet, so each number traces back to a design decision. Each degree of freedom must be set exactly once, by a value, a relation or a named search. If a part of the sheet has a problem, the engine withholds everything that depends on it. The result then names the problem and its fix.

**Each verdict says exactly what the engine showed.** Feasible means that the engine found a design that meets each requirement. Non-compliant means that a requirement fails. Infeasible means that the engine proved that no design exists. Undetermined means that the engine found no design and did not prove that none exists, and the result gives the reason.

**The engine sizes at the nominal corner and verifies the fixed sizes at the other corners.** It verifies the same W and L at each process corner and temperature that you load. It also verifies them at each end of the operating range, such as the supply limits or the input common-mode range. At each point, the engine finds the operating point again. The result gives the worst-case margin of each spec and the corner where it occurs.

**Designs are hierarchical.** A sheet can include other sheets as building blocks, so you can build a library of analog blocks and reuse it. For example, a differential pair and a current mirror are building blocks of an op amp. The op amp is in turn a building block of a larger design. A design moves to a new spec when you change its values, and to a new process when it reads that process's tables. A simulator only confirms the final design, and the SPICE export writes its netlist.

**Engineers and code agents use the same engine.** The app and a Node script call the same core, so they give the same answer for the same sheet.

**Your data stays on your machine.** Characterization data is often under a non-disclosure agreement. The app runs fully in the browser and makes no network request after the page loads. It ships as one self-contained HTML file that you can open offline, or put on any static web server.

Two features are not built yet. One is a choice given as a range with a preferred end, with the window that all requirements allow. The other is a search of the open choices for the best value of a target, with a proved upper limit on that value. [docs/engine.md](docs/engine.md) follows one evaluation from start to end. [docs/sheet-format.md](docs/sheet-format.md) gives the full rules of the engine.

## What the app does

- The viewer plots gm/ID design charts from the tables of any simulator, with any derived quantity or your own expression.
- The sizer reads a device at an operating point, and sizes a transistor from any two requirements at a length you choose.
- The sheet panel evaluates a design sheet, and a sweep of one choice shows where the design is feasible.
- The picker searches the library of 45 sheets for an amplifier topology that meets a specification that you type.
- The SPICE export writes a sized design as a netlist that ngspice runs as written.
- The noise and matching figures give thermal and flicker noise and Pelgrom mismatch on the sized geometry.
- The importer checks the quality of each table, and it shows each problem as a warning.

## Quick start

You need Node 20 or later. Build the app from the repository root:

```sh
npm ci
cd web
npm ci
npm run build      # writes web/dist/index.html, with everything inline
```

Open `web/dist/index.html` in a browser. You can copy the file to another machine, because it needs no server and no network.

**The app starts empty, so you load your own tables.** Drag mostab CSV files onto the app, or use **Load tables**. Load one file for each device, corner and temperature. You can make tables in three ways:

- Generate them from the sky130 or gf180mcu open PDK with `tools/gen_gmid.py` (see [Tables from an open PDK](#tables-from-an-open-pdk)).
- Convert a medwatt or mosplot `.npz` file with `tools/medwatt2mostab.py` (see [Converting a medwatt or mosplot file](#converting-a-medwatt-or-mosplot-file)).
- Write an exporter for your own simulator from [docs/mostab-format.md](docs/mostab-format.md).

**Then open a view.** The app has four views. **Viewer** plots the tables. **Sizer** sizes one transistor from two requirements. **Sheets** opens a design sheet from the library or from a file. **Picker** searches the library for a topology that meets your specification.

## Loading data

A mostab file is a UTF-8 CSV file with a block of `# key: value` metadata lines before the header. The required columns are `vgs`, `id` and `gm`. All other columns are optional, for example the axes `l`, `vds` and `vsb`, `gds`, the capacitances and the noise densities. The importer keeps each column that it does not know, with its name in lower case.

**The importer checks each table and repairs nothing.** gm and gds are derivatives, so they are very sensitive to the quality of the sweep. The importer checks the grid, the `vgs` step, monotonicity, units and signs, and it shows each problem as a warning. A PMOS table can have signed values. The importer changes the value columns to magnitudes, records the polarity, and keeps the signs of the swept axes.

**A design sheet needs a table that covers the bias that it asks for.** Each device on a sheet states its drain voltage, so a sheet needs a `vds` sweep, or a table taken at that exact voltage. A source above the body needs a `vsb` sweep. A table with no `vds` column still plots and sizes a single device. [What each use needs](docs/mostab-format.md#what-each-use-needs) gives the full list.

### Converting a medwatt or mosplot file

`tools/medwatt2mostab.py` converts a medwatt or mosplot `.npz` lookup table to mostab CSV, with one file for each transistor model:

```sh
uv run --with numpy python3 tools/medwatt2mostab.py --trust-pickle table.npz -o out/
```

The conversion runs outside the browser only. A `.npz` file of this kind holds a pickled Python dict, and Python can run arbitrary code when it loads one. The converter therefore refuses to run without `--trust-pickle`. Give that flag only for a file that you made or trust.

The converter writes a corner and a temperature only when the file states them, or when you give them (`--corner ss --temp -40`). If neither is stated, the app reads the table as `tt` at 27 °C and says so wherever it uses the table. A stated temperature above 200 is read as kelvin and converted. A temperature that is not a number is written as stated, and the app reports it. The converter keeps each other single value from `device_parameters` as a `# key: value` line. It names on the console each entry that it cannot keep. The converter has a self-test:

```sh
uv run --with numpy python3 tools/test_medwatt2mostab.py
```

### Tables from an open PDK

`tools/gen_gmid.py` generates tables from the SkyWater sky130 and GlobalFoundries gf180mcu open PDKs. It needs only Python, ngspice and a copy of the PDK. It runs plain `ngspice -b` and writes 11 devices at 3 process corners and 3 temperatures, which is 99 tables:

```sh
PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py sky130 --out data/pdk
PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py gf180  --out data/pdk
```

The tables are large, and the script makes them again. The repository therefore does not include them. [data/pdk/PROVENANCE.md](data/pdk/PROVENANCE.md) gives the PDK builds, the device list and the grid of each table.

### Model limits

**A table is characterized at one width**, which its `# W:` line states. Sizing scales the table per micrometre of width, so it does not capture width effects such as model bins and narrow-width threshold shifts. On sky130, one finger 26 times as wide as the characterized device conducts up to 1.87 times the predicted current in moderate inversion. As 26 fingers of the characterized width, the same device agrees with the table within 0.2 %. Build a sized width as fingers of the characterization width, and the sizer gives the number of fingers. The SPICE export writes each device as one finger of its full width. For the closest match, change each device to fingers. [tools/verify/README.md](tools/verify/README.md) has the simulation cross-checks.

**Thermal noise is read from the table where the table stores it.** The tables that `gen_gmid.py` writes store each device's drain noise. With them, the five-transistor OTA reads 28.39 nV/√Hz against 28.24 nV/√Hz in simulation. A table without stored noise gets γ = 1.0, which understates a device that is noisier. For example, the sky130 NMOS in that OTA has an effective γ of about 1.6. Each result says which form it used. Flicker noise can dominate far above the audio band, so treat thermal noise from the tables as a floor.

## SPICE export

The **SPICE netlist…** button of a sheet writes the evaluated design as an ngspice netlist. The export writes a netlist only for a design that the engine found, and it states the verdict in the header. For any other result, it gives the engine's reason. When each table declares sky130 or gf180mcu in its `# pdk:` header, the netlist loads that process's models at the corner and temperature of the design. Otherwise, it writes generic `M` cards. The netlist holds the sized devices and the components and sources that the sheet draws. It adds a loop for each node that feedback outside the sheet holds. It runs an operating point and an AC sweep, and prints the results. [Simulating the wiring](docs/sheet-format.md#simulating-the-wiring) gives the details.

## Scripting the core

The core package, `@gmid/mostab-core`, is a pure TypeScript library with no DOM. A Node script can import tables, size devices, run design sheets and write netlists with it, and it gets the same results as the app. Build it once from the repository root:

```sh
npm ci
npm run build      # writes dist/index.js and its type declarations
```

Plain Node 20 or later can then import `dist/index.js`. Save the examples below as `example.mjs` in the repository root, and run `node example.mjs`. From another directory, import `dist/index.js` by its path. They read two tables, `nch_1v8__tt__27C.mostab.csv` and `pch_1v8__tt__27C.mostab.csv`, so use your own file names. The package entry, `@gmid/mostab-core`, is the TypeScript source for a bundler, and plain Node cannot load it. Build again after you change a file under `src/`.

**Run a sheet on one table.** `runSheet` returns the verdict, the values and the checks. `sweepSheet` evaluates the sheet across the range of one choice, so you see where the design is feasible.

```js
import { importMostab, runSheet, sweepSheet } from './dist/index.js';
import { readFileSync } from 'node:fs';

const res = importMostab(readFileSync('nch_1v8__tt__27C.mostab.csv', 'utf8'));
if (!res.ok) throw new Error(res.errors.map((e) => e.message).join('; '));

// res.dataset.tables is DeviceTable[]; res.dataset.warnings holds the QA findings.
const table = res.dataset.tables[0];

const sheet = {
  formatVersion: 2,
  title: 'Single NMOS gm/ID sizing',
  polarity: 'n',
  params: [
    { name: 'GBW_target', value: 10e6, unit: 'Hz', role: 'spec' },
    { name: 'CL', value: 2e-12, unit: 'F', role: 'spec' },
    { name: 'gm_id', value: 12, min: 6, max: 18, unit: '1/V', role: 'choice' },
    { name: 'L', value: 0.5e-6, unit: 'm', role: 'choice' },
    { name: 'V_out', value: 0.9, unit: 'V', role: 'spec', class: 'independent' },
  ],
  givens: { L: 'L', gm: '2*pi*GBW_target*CL', gm_id: 'gm_id', vds: 'V_out' },
  // The nodes of the device, the node voltage that the sheet holds, and the node left open for
  // the circuit that drives the gate. A sheet that is not a circuit declares `nodes: 'none'`.
  // The drain voltage and the held node read the same param, so the sheet states it once.
  nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
  levels: { out: 'V_out' },
  ports: ['in'],
  equations: [{ name: 'GBW', expr: 'gm/(2*pi*(cgg + CL))', unit: 'Hz' }],
  checks: [{ id: 'inversion', kind: 'physical', lhs: 'gm_id', op: '<=', rhs: 'ceiling' }],
};

const out = runSheet(sheet, table);
// feasible, non-compliant, infeasible or undetermined, with the failed items that it rests on.
console.log(out.verdict.verdict, out.values.W, out.checks);

// The gm_id choice across its range [min, max].
const sweep = sweepSheet(sheet, 'gm_id', table);
```

**Read a table at a point.** `lookup` returns the quantities, the coordinate that it read on each axis, and a list of the axes that it clamped. The point must name each swept axis by the table's own lower-case name (`l`, `vgs`, `vds`, `vsb`), and `table.grid.axes` lists them. A key that names no axis, or a swept axis that is missing, gives a `LookupError`. A coordinate outside the table is read at the nearest edge, and the result reports it.

```js
import { fixTable, lookup, lookupByGmId } from './dist/index.js';

const r = lookup(table, { l: 0.5e-6, vgs: 0.7, vds: 0.9, vsb: 0 });
console.log(r.values.gm_id, r.values.ft); // the quantities, by name
console.log(r.at); // the coordinate that each axis was read at
console.log(r.clamped, r.warnings); // [] and [] unless a coordinate was off the table

// The vgs that gives gm/ID = 12 at L = 0.5 µm. Fix the other axes first, so that only vgs and l
// stay swept. fixTable does not check its input: it ignores a key that names no axis and reads a
// value off the table at the edge, so give it the table's axis names and values in range.
const atBias = fixTable(table, { vds: 0.9, vsb: 0 });
const op = lookupByGmId(atBias, 12, 0.5e-6);
console.log(op.values.vgs, op.clamped);
```

**Run a library sheet that includes other sheets.** A child by reference names a library path in its `ref`, so you pass an index of the library as the fourth argument. `sanitizeSheet` loads a sheet file the way the app does. It brings earlier key names up to date and lists in its third argument each piece that it could not keep. The resolver, the third argument, maps a block's `device` to a table. Its `byPolarity` lists the loaded devices of each channel type, so a PMOS block that names no device is bound to the one PMOS table. `flattenSheetDoc` writes a copy with every reference inline. `withOverrides` sets a param by its path, for example `bias.L_ref` for a param of the child `bias`, and never changes the child's own file.

```js
import { buildSheetRefIndex, sanitizeSheet, sizedNetlist, spiceText, withOverrides } from './dist/index.js';
import { readdirSync } from 'node:fs';

const lost = []; // each piece of a sheet file that the loader could not keep
const library = readdirSync('sheets').flatMap((group) =>
  readdirSync(`sheets/${group}`).map((file) => ({
    path: `${group}/${file.replace(/\.json$/, '')}`,
    doc: sanitizeSheet(JSON.parse(readFileSync(`sheets/${group}/${file}`, 'utf8')), 0, lost),
  })),
);
const refs = buildSheetRefIndex(library);
const ota = library.find((e) => e.path === 'otas/five-transistor-ota').doc;

const pres = importMostab(readFileSync('pch_1v8__tt__27C.mostab.csv', 'utf8'));
if (!pres.ok) throw new Error(pres.errors.map((e) => e.message).join('; '));
const pmos = pres.dataset.tables[0];
const tables = [table, pmos];
const byName = new Map(tables.map((t) => [t.id.device, t]));
const resolve = Object.assign((key) => byName.get(key), {
  byPolarity: (p) => tables.filter((t) => t.meta.polarity?.device === p).map((t) => t.id.device),
});

const base = runSheet(ota, table, resolve, refs);
console.log(base.verdict.verdict, base.values.vos);

// The input pair and the mirror at three lengths: a longer device has less random offset.
for (const L of [0.5e-6, 1e-6, 2e-6]) {
  const r = runSheet(withOverrides(ota, { L_in: L, L_ld: L }, refs), table, resolve, refs);
  console.log(L, r.verdict.verdict, r.values.vos);
}

// The sized design as an ngspice netlist.
console.log(spiceText(sizedNetlist(ota, base)));
```

In a script, a block's `device` is any key that your resolver knows. The app reads only the forms that it writes. A sheet that you open in the app must use those forms. [Naming a block's device](docs/sheet-format.md#naming-a-blocks-device) describes them. A formatted value joins a number to its unit with a no-break space (U+00A0), and the JavaScript regex class `\s` matches it.

[docs/sheet-format.md](docs/sheet-format.md) specifies the sheet format. [docs/sheet-format-updates.md](docs/sheet-format-updates.md) tells you how to update a sheet or a script that was written for an earlier format.

## Stored data and privacy

The app makes no network request after the page loads, and it collects no telemetry. Your tables never leave the browser.

**The app keeps your bench in the browser.** It stores loaded tables in IndexedDB, so a reload restores them. The ⚙ button opens **Stored data**, which lists each stored table with its size and import date. There, you choose if new tables are kept after a reload or held for this session only. You can also change this for each table. **Delete** removes one table, **Remove every table** removes all of them, and **Delete everything stored** also removes the layout, the imported sheets and the settings. Sometimes the save of a table does not finish before the page closes. The app then says so after the reload, and asks you to load the file again. On a shared machine, delete the stored data before you leave.

## Development

The repository has two packages. `@gmid/mostab-core`, in `src/` at the root, holds all the numerics in pure TypeScript. `gmid-web`, in `web/`, is the Svelte 5 and uPlot interface, and it uses the core through `file:..`.

Core, from the repository root:

```sh
npm ci
npm test           # Vitest: the numeric and golden tests
npm run typecheck  # tsc --noEmit
npm run lint       # ESLint
npm run format:check
npm run build      # dist/index.js for plain Node
```

Web, from `web/`, after `npm ci` at the root:

```sh
npm ci
npm run dev        # Vite dev server
npm run check      # svelte-check
npx playwright install chromium   # once, for the browser tests
npm run test:e2e   # Playwright; it starts the dev server
npm run build      # the offline build, web/dist/index.html
```

## Contributing

- [CONTRIBUTING.md](CONTRIBUTING.md) gives the checks and the review that bring a change to `main`.
- [docs/sheet-format.md](docs/sheet-format.md) specifies design sheets and the rules of the engine.
- [docs/mostab-format.md](docs/mostab-format.md) specifies the table format and how to write an exporter.
- [tools/verify/README.md](tools/verify/README.md) compares the library sheets with ngspice simulations.

## License

The application and the library are licensed under the [GNU General Public License v3.0](LICENSE).

The tables that `tools/gen_gmid.py` generates are derived data. They are simulated DC sweeps of the PDK models, not the model files. They are distributed under Apache-2.0, the license of both source PDKs, as [data/pdk/PROVENANCE.md](data/pdk/PROVENANCE.md) and `data/pdk/Apache-2.0.txt` describe. They are simulated, not measured, so they do not replace foundry characterization data.
