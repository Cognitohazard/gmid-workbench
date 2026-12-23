# gm/ID Workbench

> **Work in progress.** This page describes the complete tool, and parts of it are still being built. The sheet format and the scripting interface still change between versions.

gm/ID Workbench calculates an analog design from hand-analysis equations and simulated transistor characterization tables. Each change to the design gives new sizes and results in one click.

Much of analog design can already be done with hand equations. They fall short only because simple hand models of a transistor do not match modern processes. Here, each equation stays in its general form, with quantities such as gm, gds and capacitance. The tables give the values of these quantities at each operating point, and the designer decides what each equation includes.

**Fast iteration.** Much of the design time goes to a manual loop of calculating sizes, running a simulation, waiting for it and nudging a size. Here, the designer writes the calculation once, as equations. One click then sizes the whole circuit again for a new spec, gm/ID, supply voltage or process. A finished design is therefore a starting point for the next one. Simulation is only the final confirmation.

**Accuracy close to simulation.** The tables hold the gm, gds, capacitance and noise that the simulator calculates for each transistor. An equation therefore uses the same numbers as a simulation. On sky130, a folded-cascode OTA with 16 transistors agrees with ngspice [within 0.5 %](tools/verify/README.md) in gain, bandwidth and thermal noise.

**Sizes calculated from the targets.** The calculation follows a hand analysis. For example, the gain-bandwidth product sets gm, gm and gm/ID set the current, and the table gives the width. The tool does not try random sizes and keep the best one, as many optimizers do. A check first confirms that the targets and choices fully determine the design, so each size traces back to a decision of the designer. A design can contain smaller designs, which makes a library of analog blocks possible.

The same equations and tables make four more features possible:

- **Proved performance limits.** The tool proves from the equations a limit that no design in the accepted ranges can exceed. For a target beyond the limit, it gives the smallest change of a spec that makes a design possible. It also shows what each target costs, such as the gate area that more gain needs.
- **Feasible range of each open choice.** A target can come before the choices. The tool shows the range that is left for each open choice, and each new choice narrows the others.
- **Design across corners.** The same W and L meet every spec across process, temperature and supply.
- **Blocks chosen like transistors.** A block, such as a cascode pair, is characterized once for each process and then sized like a single device.

## Calculation method

**General equations.** A sheet holds the equations and the choices of a design. The intrinsic gain of a transistor stays `gm/gds`, with no hand model such as λ·ID in place of `gds`. Both quantities come from the table at the `vds` and `vsb` that the transistor has in the circuit. The usual gm/ID charts assume one value for each of these voltages. A read between two stored points of the table adds a small error, which the tool estimates. The designer can leave out a term on purpose, because the tool evaluates exactly what the sheet says.

**Degrees of freedom.** Kirchhoff's laws and the device tables leave the designer at least two free choices for each transistor, such as its gm/ID and its length. A value, an equation or a named search can set each one. Before the calculation, the tool proves from the structure of the sheet that each is set exactly once. If a part of the sheet has a problem, everything that depends on it is withheld. The result names the problem and its fix.

**From targets to sizes.** Suppose an amplifier needs a gain-bandwidth product of 10 MHz into a 2 pF load. The equation `gm = 2*pi*GBW*CL` gives a gm of 126 µS. At a gm/ID of 12 S/A, the transistor carries 10.5 µA. The table gives the current density at that gm/ID and length, and the width follows. A larger design is a longer chain of the same steps.

**Operating point.** The circuit sets some of its voltages by itself. For example, the tail node of a differential pair settles at the voltage where the pair carries the whole tail current. While the other nodes stay at their voltages, the current into a node rises or falls steadily with the voltage of that node. So no more than one voltage balances the currents, and it lies between the voltages of the neighbouring nodes. The tool runs a bracketed search between those two bounds, so it needs no starting guess. A guess causes these problems:

- **Convergence.** A solver that starts from a guess, such as the Newton-Raphson method in SPICE, follows the local slope. A kink in the table data or a device that leaves saturation can make it jump, cycle or stall. A bracketed search needs only a continuous relation and a sign change between the bounds.
- **Proof.** A failed solve cannot tell a bad guess from a circuit with no solution. A bracketed search finds the root, proves from a monotonic relation that none exists, or gives the reason why the result is undetermined.
- **Corners and processes.** A guess that works at the typical corner can fail at a slow corner, at a supply limit or in another process. The bracket of a node voltage comes from the circuit, and the bracket of a length comes from the table. Neither needs a change. For a current, a ratio or a resistance, the designer gives the range.
- **Traceability.** A guess is not a design decision, but it can change the result. Here, the sheet and the tables alone decide the result.
- **Repeatability.** A solver that starts from its previous answer can give different results in a sweep up and a sweep down. Here, each sample is solved from the sheet alone.
- **Wrong operating points.** A solver can report the zero-current state of a self-biased reference with no warning. Here, each device must stay in saturation, unless the sheet states a different region. A node voltage is accepted only between its neighbouring nodes, and the range typed in the sheet is searched first.

The last two effects are minor. They remain here only where a circuit has two valid states, such as a latch.

The points on convergence and proof hold for one unknown, or for two that depend on each other. Three or more unknowns that depend on one another are found by repeated searches, one at a time. The searches start from a declared simplified circuit, or from the middle of each range. If they do not settle, the verdict is undetermined. If there is more than one solution, the start decides which one is found.

[docs/how-it-works.md](docs/how-it-works.md) follows one evaluation from start to end. [docs/sheet-format.md](docs/sheet-format.md) gives the full rules of the evaluation.

## Design workflow

**Targets and open choices.** A sheet can state a target, such as a gain, while a length or a gm/ID is still open. An open choice can have a preferred end, for example the shortest length. The tool then picks the value nearest to that end that meets every critical requirement, and it names the requirement that sets the value.

**Performance limits.** Each circuit has limits that no choice of sizes can exceed. The tool proves a limit from the equations of the sheet and the tables, and the result names the range that sets it. The designer can also name a goal, such as the smallest total area. The result then gives the best design found beside the proved limit.

**Verdicts.** The designer marks each target as critical or advisory, and a physical limit such as saturation is always critical. A missed advisory target is named beside the verdict and does not change it. Each evaluation ends in one of five verdicts:

- Feasible means that a design was found and that it meets each critical requirement.
- Non-compliant means that a critical requirement fails.
- Infeasible means that a proof excludes every design.
- Borderline means that a miss is smaller than the error of the table, so the table cannot tell it from a pass.
- Undetermined means that no design was found and that no proof excludes one. The result gives the reason.

**Iteration.** The tool evaluates the whole design again after each change, and the same sheet and tables always give the same design. A sweep of one choice or a map of two shows where the design is feasible. A sensitivity table shows which choice moves the tightest spec most.

**Design across corners.** One set of sizes has to meet the specs at each loaded process corner and temperature, and at each end of the operating range. The result gives the worst-case margin of each spec and the corner where it occurs. It shows how far each choice can move before a spec fails at a corner. It also gives the one-sigma spread of each result from random mismatch.

**Reusable blocks.** A differential pair and a current mirror are blocks of an op amp, and the op amp is a block of a larger design. The table of a characterized block is calculated from the tables of its transistors, with no new simulation. The sizes inside the block stay visible.

**Final simulation.** The SPICE export writes the sized design as a netlist, so a simulator can confirm it.

## Features

- The library has 45 sheets, from current mirrors and bias circuits to OTAs and multistage amplifiers.
- A sheet holds each transistor as one line, as in SPICE. The tool takes the voltages and the current of the transistor from the wiring.
- The process switch moves the open design to the tables of another process in one click.
- The picker searches the library for an amplifier topology that meets a given specification.
- The sizer reads a transistor at an operating point, or sizes it from two requirements, such as gm and gm/ID.
- The viewer plots gm/ID design charts from the tables of any simulator, with any derived quantity or typed expression.
- The headroom of each transistor in saturation shows in millivolts, with its worst value over the corners.
- The input range gives the lowest and the highest input common-mode voltage that keep every transistor in saturation. It names the transistor that sets each end.
- The noise and matching figures give thermal and flicker noise and Pelgrom mismatch on the sized geometry.
- The netlist comparison lists where a sheet and a schematic differ in connections, device types, mirror ratios or exchanged inputs.
- The unit check names each expression whose units do not agree, such as a pole in S that is declared in Hz.
- The importer checks the quality of each table, and it shows each problem as a warning.
- The table error beside a result estimates how far the number can be off because a device sits between two points of the table.
- A Node script calls the same core as the app, so engineers and code agents get the same results and the same verdict.
- The app is one HTML file that runs offline in the browser. Characterization data under a non-disclosure agreement stays on the user's machine.

## Quick start

You need Node 20 or later. Build the app from the repository root:

```sh
npm ci
cd web
npm ci
npm run build      # writes web/dist/index.html, with everything inline
```

Open `web/dist/index.html` in a browser. The file also works on another machine, because it needs no server and no network.

**The app starts with no tables.** Drag mostab CSV files onto the app, or use **Load tables**. Load one file for each device, corner and temperature. There are three ways to make tables:

- Generate them from the sky130 or gf180mcu open PDK with `tools/gen_gmid.py` (see [Tables from an open PDK](#tables-from-an-open-pdk)).
- Convert a medwatt or mosplot `.npz` file with `tools/medwatt2mostab.py` (see [Converting a medwatt or mosplot file](#converting-a-medwatt-or-mosplot-file)).
- Write an exporter for your own simulator from [docs/mostab-format.md](docs/mostab-format.md).

**Then open a view.** The app has four views. **Viewer** plots the tables. **Sizer** sizes one transistor from two requirements. **Sheets** opens a design sheet from the library or from a file. **Picker** searches the library for a topology that meets a given specification.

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

**A table is characterized at one width**, which its `# W:` line states. Sizing scales the table per micrometre of width, so it does not capture width effects such as model bins and narrow-width threshold shifts. On sky130, one finger 26 times as wide as the characterized device conducts up to 1.87 times the predicted current in moderate inversion. As 26 fingers of the characterized width, the same device agrees with the table within 0.2 %. Build a sized width as copies in parallel of the characterization width. The sizer and the SPICE export write W as m copies of W/m. Here, m is W divided by the characterization width, rounded to a whole number and at least 1. [tools/verify/README.md](tools/verify/README.md) has the simulation cross-checks.

**Thermal noise is read from the table where the table stores it.** The tables that `gen_gmid.py` writes store each device's drain noise. With them, the five-transistor OTA of the library reads 24.3 nV/√Hz, as in simulation. A table without stored noise gets γ = 1.0, which understates a device that is noisier. For example, the sky130 NMOS has an effective γ of about 1.6 at a gm/ID of 12. Each result says which form it used. Flicker noise can dominate far above the audio band, so treat thermal noise from the tables as a floor.

## SPICE export

The **SPICE netlist…** button of a sheet writes the evaluated design as an ngspice netlist. The export writes a netlist only when the evaluation found a design, and it states the verdict in the header. For any other result, it gives the reason. When each table declares sky130 or gf180mcu in its `# pdk:` header, the netlist loads that process's models at the corner and temperature of the design. Otherwise, it writes generic `M` cards. The netlist holds the sized devices and the components and sources that the sheet draws. It adds a loop for each node whose voltage is set by feedback outside the sheet. It runs an operating point and an AC sweep, and prints the results. [Simulating the wiring](docs/sheet-format.md#simulating-the-wiring) gives the details.

## Scripting the core

The core package, `@gmid/mostab-core`, is a pure TypeScript library with no DOM. A Node script can import tables, size devices, run design sheets and write netlists with it, and it gets the same results as the app. Build it once from the repository root:

```sh
npm ci
npm run build      # writes dist/index.js and its type declarations
```

Plain Node 20 or later can then import `dist/index.js`. Save the examples below as `example.mjs` in the repository root, and run `node example.mjs`. From another directory, import `dist/index.js` by its path. They read two tables, `nch_1v8__tt__27C.mostab.csv` and `pch_1v8__tt__27C.mostab.csv`, so use your own file names. The package entry, `@gmid/mostab-core`, is the TypeScript source for a bundler, and plain Node cannot load it. Build again after you change a file under `src/`.

**Run a sheet on one table.** `runSheet` returns the verdict, the values and the checks. `sweepSheet` evaluates the sheet across the range of one choice, which shows where the design is feasible.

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
  // The nodes of the device, the node voltage that the sheet imposes, and the node left open for
  // the circuit that drives the gate. A sheet that is not a circuit declares `nodes: 'none'`.
  // The drain voltage and the imposed voltage read the same param, so the sheet states it once.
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
// stay swept.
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

**Read a SPICE netlist.** `readSpice` reads the SPICE that ngspice runs and xschem writes. `spiceCircuit` then opens one circuit of the file as a list of transistors, elements, nodes and sizes.

```js
import { readSpice, spiceCircuit } from './dist/index.js';

const file = readSpice(readFileSync('amp.spice', 'utf8'));
console.log(file.circuits); // each circuit with its ports and its number of transistors
const amp = spiceCircuit(file, file.proposed); // the circuit that no other circuit calls
for (const t of amp.transistors) console.log(t.name, t.nodes, t.W?.value, t.L?.value);
console.log(amp.unread, amp.questions, amp.notes);
```

`spiceCircuit` opens each subcircuit that the file defines, so a transistor inside a call has a name such as `X1.XM3`. It calculates the parameters, and it gives sizes in metres. `W` and `L` are the sizes of one copy, and `W` is the total of all fingers. The number of fingers and the number of parallel copies stand beside them.

Each component of the file is in the result, or its line is in `unread` with the reason. When `unread` has a line, `complete` is false. A size that depends on a parameter without a value has a text and no value, and a note names the missing parameters. The reader opens no other file, so paste the parameters or the subcircuits that an `.include` line names. It does not read `.if` blocks, the Spectre and CDL formats, or the digital and behavioural `A` devices of ngspice.

The reader knows the transistors of sky130 and gf180mcu by their model names. A transistor of another process can give up to three questions. They ask for the channel type, the unit of `L` and `W`, and whether `W` is the width of one finger. To answer them, pass what is known of a model as the third argument:

```js
const known = (model) => (model === 'nch' ? { polarity: 'n', unit: 1, width: 'one-finger' } : undefined);
spiceCircuit(file, file.proposed, known);
```

**Compare a sheet with a netlist.** `compareNetlist` matches the transistors of a sheet with those of a circuit by channel type and connections. It takes the sheet, the circuit of the evaluated sheet and the circuit of the netlist. This example uses `sheet` and `table` of the first example, `sizedNetlist` of the library example and `amp` of the reader example:

```js
import { compareNetlist, comparisonOutcome, differenceTexts, lineText } from './dist/index.js';

const net = sizedNetlist(sheet, runSheet(sheet, table));
// The table of each device, by name, so that another device in the netlist shows as a difference.
const compared = compareNetlist(sheet, net, amp, { table: () => table.id.device });
console.log(comparisonOutcome(compared, 'amp.spice').text);
for (const d of differenceTexts(compared, sheet)) console.log(lineText(d.head)); // one sentence each
```

Each difference also has `row`, with three short cells for what differs, the sheet and the netlist. An example is `gate of ld`, `node mir` and `node ib`.

For a sheet that includes others by reference, pass `resolvedSheet(sheet, refs).doc` in place of `sheet`. The fourth argument of `compareNetlist` takes the parts and the ports that you pair yourself: `{ parts: [['tail', 'XM1']], ports: [['vinp', 'plus']] }`. A node of the netlist is given by its key, which is its name in lower case.

The comparison also compares each device by name. `table` gives the name of the table that a transistor of the sheet is sized on, and the netlist gives the name of the model. Two transistors of sky130 or gf180mcu are told apart by their names. When the names of another process differ, the pair is in `deviceTypes` without `same`, because a foundry can give one device several names. You answer it with `{ devices: [['nch_lvt', 'nch_lvt_mac', true]] }`.

In a script, a block's `device` is any key that your resolver knows. The app reads only the forms that it writes. A sheet that you open in the app must use those forms. [Naming a block's device](docs/sheet-format.md#naming-a-blocks-device) describes them. A formatted value joins a number to its unit with a no-break space (U+00A0), and the JavaScript regex class `\s` matches it.

[docs/sheet-format.md](docs/sheet-format.md) specifies the sheet format. [docs/sheet-format-updates.md](docs/sheet-format-updates.md) tells you how to update a sheet or a script that was written for an earlier format.

## Stored data and privacy

The app makes no network request after the page loads, and it collects no telemetry. The tables never leave the browser.

**The app keeps the bench in the browser.** It stores loaded tables in IndexedDB, so a reload restores them. The ⚙ button opens **Stored data**, which lists each stored table with its size and import date. There, you choose if new tables are kept after a reload or held for this session only. You can also change this for each table. **Delete** removes one table, **Remove every table** removes all of them, and **Delete everything stored** also removes the layout, the imported sheets and the settings. Sometimes the save of a table does not finish before the page closes. The app then says so after the reload, and asks you to load the file again. On a shared machine, delete the stored data before you leave.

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
- [docs/sheet-format.md](docs/sheet-format.md) specifies design sheets and the rules of their evaluation.
- [docs/mostab-format.md](docs/mostab-format.md) specifies the table format and how to write an exporter.
- [tools/verify/README.md](tools/verify/README.md) compares the library sheets with ngspice simulations.

## License

The application and the library are licensed under the [GNU General Public License v3.0](LICENSE).

The tables that `tools/gen_gmid.py` generates are derived data. They are simulated DC sweeps of the PDK models, not the model files. They are distributed under Apache-2.0, the license of both source PDKs, as [data/pdk/PROVENANCE.md](data/pdk/PROVENANCE.md) and `data/pdk/Apache-2.0.txt` describe. They are simulated, not measured, so they do not replace foundry characterization data.
