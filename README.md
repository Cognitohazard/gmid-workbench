# gm/ID Workbench

> **Work in progress.** This page describes the complete tool, and parts of it are still being built. The sheet format and the scripting interface still change between versions.

gm/ID Workbench calculates an analog design from hand-analysis equations and simulated transistor characterization tables. Each change to the design gives new sizes and results in one click.

Much of analog design can already be done with hand equations. They fall short only because simple hand models of a transistor do not match modern processes. Here, each equation keeps quantities such as gm, gds and capacitance. For example, the gain of one transistor stays gm/gds, with no formula for gds. The tables give the value of each quantity at the operating point, and the designer decides what each equation includes.

## Features

**Fast iteration.** By hand, each change of a spec starts the same loop again. The designer calculates sizes, runs a simulation, waits, nudges a size and repeats, often for days. Here, the designer writes the calculation once, as a sheet of equations, and each later change takes one click. For example, one plot can compare the circuit at 20 lengths and 20 gm/ID values of the input pair. Each of its 400 points is a complete circuit with its own sizes and results. By hand, each point would need its own calculation and simulation.

**Hand analysis that agrees with simulation.** The tool uses the gm/ID method with lookup tables. A simulator characterizes each type of transistor once, across its length, VGS, VDS and VSB. The table stores the gm, gds, capacitance and noise at each point. The equations read these values instead of a square-law model, so a hand analysis uses nearly the same numbers as the simulator. Each transistor is read at the VDS and VSB that it has in the circuit. On sky130 at the typical corner and 27 °C, a folded-cascode OTA with 16 transistors agrees with ngspice [within 0.5 %](tools/verify/README.md) in gain, bandwidth and thermal noise.

**Sizes calculated from the specs.** Most automatic sizing tools try many sizes in a simulator and keep the best ones, and the result does not show why they are right. Here, the sizes come from the steps of a hand analysis. For example, a bandwidth of 10 MHz into 2 pF needs a gm of 126 µS. At a gm/ID of 12 S/A, this gm needs 10.5 µA, and the table gives the width for that current. If a result is not good enough, the designer can follow the steps back to the cause.

**Feasible range of each parameter.** A simulation shows if a design passes, but not how much room is left. Here, the tool shows how far each length, gm/ID and current can move before a spec fails, and which spec fails first. For example, the current mirror and the folding current sources of the folded-cascode OTA have a length of 1 µm. It can go down to 0.94 µm, and below that the offset is too large.

**Proof that a spec is out of reach.** When a design misses a spec again and again, the designer cannot tell if better sizes exist. Here, the tool can prove from the equations and the tables that no sizes reach the spec. The circuit or the spec then has to change. The tool gives the smallest change of that spec that is enough while the other specs stay fixed. For a spec that is possible, it shows the cost, for example the extra current and gate area for a higher bandwidth.

**Design across corners.** A design that is sized at the typical corner often fails at the slow corner and 125 °C. A change that fixes one corner can break another. Here, the designer selects the process corners, temperatures and supply voltages. The tool looks for one set of W and L that meets every spec at all of them. It also shows the worst corner of each spec. For example, the folded-cascode OTA has a gain-bandwidth product of 11.4 MHz at the typical corner. At the slow corner and 125 °C it has 9.3 MHz, which is still above the target of 8 MHz.

**Reuse in a new process or a larger circuit.** The calculation behind a design often stays in a notebook, so a new process means a new start. Here, the sheet keeps the equations, and a design keeps the numbers that the designer chose for it. With the tables of the new process, the same sheet and design give the new sizes. A finished circuit, such as an OTA, can also be a block of a larger circuit. The repository has 45 example circuits, and each designer can build a library of their own.

The app also plots gm/ID charts, sizes a single transistor and searches a library for an amplifier that meets a spec. It shows how many millivolts each transistor has left before it leaves saturation. It exports the sized circuit as a netlist for ngspice, HSPICE or Spectre, for the final simulation. The app is one HTML file that needs no network, so data under a non-disclosure agreement stays on the designer's machine. A Node script gives the same results as the app.

[docs/how-it-works.md](docs/how-it-works.md) explains how the tool calculates a design. [docs/sheet-format.md](docs/sheet-format.md) explains how to write a sheet and a design.

## Quick start

You need Node 20 or later. Build the app from the repository root:

```sh
npm ci
cd web
npm ci
npm run build      # writes web/dist/index.html, with everything inline
```

Open `web/dist/index.html` in a browser. The file also works on another machine, because it needs no server and no network.

**The app starts with no tables.** Drag mostab CSV files or a folder onto the app, or use **Load tables**. You need one file for each device, corner and temperature. There are two ways to make tables:

- Generate them from the sky130 or gf180mcu open PDK with `tools/gen_gmid.py` (see [Tables from an open PDK](#tables-from-an-open-pdk)).
- Write an exporter for your own simulator from [docs/mostab-format.md](docs/mostab-format.md).

**Then open a view.** The app has three views. **Viewer** works out one transistor from any five values that you type, and plots its table with the transistor on each chart. It also shows a transistor of an open sheet at the voltages of the design, and there you can move the transistor along its curve. **Sheets** opens a circuit from your own SPICE netlist, from the library or from a file. A library sheet has the circuit, the equations and the requirements, and no numbers. Type your own, or press **Use the example's numbers**. The Export menu saves your design together with its sheet, or the sheet alone for someone else's design. **Picker** searches the library for a topology that meets a given specification.

## Loading data

A mostab file is a UTF-8 CSV file with a block of `# key: value` metadata lines before the header. The required columns are `vgs`, `id` and `gm`. All other columns are optional, for example the axes `l`, `vds` and `vsb`, `gds`, the capacitances and the noise densities. The importer keeps each column that it does not know, with its name in lower case.

**The importer checks each table and repairs nothing.** gm and gds are derivatives, so they are very sensitive to the quality of the sweep. The importer checks the grid, the `vgs` step, monotonicity, units and signs, and it shows each problem as a warning. A PMOS table can have signed values. The importer changes the value columns to magnitudes, records the polarity, and keeps the signs of the swept axes.

**A design sheet needs a table that covers the bias that it asks for.** The circuit gives each device its own drain-source voltage. A sheet therefore needs a `vds` sweep, or a table taken at that exact voltage. A source above the body needs a `vsb` sweep. A table with no `vds` column still plots and sizes a single device. [What each use needs](docs/mostab-format.md#what-each-use-needs) gives the full list.

### Table files

A table can also be a `.gmid` file, which holds the same numbers in about an eighth of the size of the CSV. The app opens it at once and later reads only the parts that a sheet or a chart uses. The script below writes one beside each CSV, when Node is installed and you ran `npm run build` before. For the CSV of another simulator, the import screen can save it, and so can [a command](docs/mostab-format.md#table-files).

Keep the `.gmid` files of a process in one folder, and open the folder with **Load tables**. Chrome finds the folder again after a reload, and it can ask you to allow that. Firefox and Safari can't do this, so you choose the files again there.

### Tables from an open PDK

`tools/gen_gmid.py` generates tables from the SkyWater sky130 and GlobalFoundries gf180mcu open PDKs. It needs only Python, ngspice 47 and a copy of the PDK. It runs plain `ngspice -b` and writes 11 devices at 3 process corners and 3 temperatures, which is 99 tables:

```sh
PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py sky130 --out data/pdk
PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py gf180  --out data/pdk
```

**To add one length to finished tables,** give the length in µm and a part of the names of the tables. The script adds the rows of that length, and the rest of each file stays as it is. For the PMOS below, at 9 conditions, that takes about 10 minutes:

```sh
PDK_ROOT=/path/to/pdks python3 tools/gen_gmid.py sky130 --out data/pdk \
    --only sky130_fd_pr__pfet_01v8__ --add-length 1.04
```

One table must hold data from one simulator and one build of the PDK. So the script first simulates the stored length on each side again, and it leaves the table as it is if a value changed. A full run writes each table again without the length that you added. Add it to the list in the script if every run should store it.

**To store more or fewer lengths in a full run,** set the widest step from one length to the next. The script lists 5 to 15 lengths for each device and adds round lengths between them. By default, each length is at most 1.1 times the one before it, for example 0.5, 0.55 and 0.6 µm. The tool finds only stored lengths, so a wide step can make a transistor longer than the design needs. The time and the size of a run grow with the number of lengths. The 11 devices have 323 lengths by default, 183 with `--length-step 1.2`, and 104 with `--length-step 2`, which stores only the listed ones. The tool does not need a fixed step between the lengths.

The tables are large, and the script makes them again. The repository therefore does not include them. [data/pdk/PROVENANCE.md](data/pdk/PROVENANCE.md) gives the PDK builds, the device list and the grid of each table.

### Model limits

**A table is characterized at one width**, which its `# W:` line states. Sizing scales the table per micrometre of width, so it does not capture width effects such as model bins and narrow-width threshold shifts. On sky130, one finger 26 times as wide as the characterized device conducts up to 1.87 times the predicted current in moderate inversion. As 26 fingers of the characterized width, the same device agrees with the table within 0.2 %. Build a sized width as copies in parallel of the characterization width. The Viewer and the netlist export write W as m copies of W/m. Here, m is W divided by the characterization width, rounded to a whole number and at least 1. In the export, transistors that match, such as the two sides of a mirror, get copies of one width, as nearly as their widths allow. Copies of different widths would put the ratio of their currents off. To draw wider or narrower fingers, load [tables of each finger width](docs/mostab-format.md#several-finger-widths). A table can also state the smallest width that the process draws, in its `# min_width:` line. Then m is never so large that a copy is below that width, and a design with a narrower transistor is non-compliant. [tools/verify/README.md](tools/verify/README.md) has the simulation cross-checks.

**Thermal noise is read from the table where the table stores it.** The tables that `gen_gmid.py` writes store each device's drain noise. With them, the five-transistor OTA of the library, with the numbers of its example, reads 24.3 nV/√Hz, as in simulation. A table without stored noise gets γ = 1.0, which understates a device that is noisier. For example, the sky130 NMOS has an effective γ of about 1.6 at a gm/ID of 12 and a length of 0.5 µm. Each result says which form it used. Flicker noise can dominate far above the audio band, so treat thermal noise from the tables as a floor.

## Netlist export

**Netlist…** in the Export menu of a sheet writes the evaluated design as a netlist for ngspice, HSPICE or Spectre. The export writes a netlist only when the evaluation found a design, and it states the verdict in the header. For any other result, it gives the reason. The netlist holds the sized devices and the components and sources that the sheet draws. It adds a loop for each node whose voltage is set by feedback outside the sheet. It runs an operating point and an AC sweep. [Simulating the wiring](docs/sheet-format.md#simulating-the-wiring) gives the details.

**The models of your process.** For sky130 and gf180mcu in ngspice, the netlist loads the models of the process that the tables name in their `# pdk:` header, at the corner and temperature of the design. For any other process or simulator, paste three lines from a netlist that runs: one NMOS, one PMOS and the line that loads the models. You can also paste the whole netlist. The export then writes each transistor as your lines do, with the sizes of the design. Your browser keeps the lines for each process and simulator, and you can delete them in Settings. The header of a table can also hold the lines for ngspice and HSPICE ([Lines for a netlist](docs/mostab-format.md#lines-for-a-netlist)). Without any lines, each transistor has the name of its table, and no models are loaded.

**What was tested.** The ngspice netlists of the library run in ngspice. The HSPICE and Spectre netlists have not been run in those simulators.

## Schematic of a netlist

A command draws the schematic of a SPICE or CDL netlist as an SVG picture. For example, a program or a code assistant that works on a netlist can use it to show a person the circuit. Build it once from the repository root:

```sh
npm ci
npm run build      # writes dist/draw.mjs, among other files
node dist/draw.mjs amp.spice amp.svg
```

`dist/draw.mjs` is one file. It runs with Node 20 or later on any machine, and it needs no network, no sizes and no process. The order of the lines in the netlist does not change the picture.

The command prints a report as JSON:

| Field | Content |
|---|---|
| `circuit` | The circuit in the picture |
| `circuits` | Each circuit of the netlist, with its ports, its number of transistors and the circuits that it calls |
| `untyped` | The transistor models whose channel type nothing states. A clear name, such as `nch_lvt`, gives a guess, and the picture uses it. A transistor of any other model has no arrow. |
| `notes` | What the picture shows in another way than a line of the netlist |
| `unread` | The lines that the picture leaves out, each with the reason |
| `faults` | Where the picture differs from the netlist. The command reads each picture back into its connections and compares them, so this list is empty. |

- `--circuit ota` draws the circuit `ota`. Without it, the command takes the circuit with the most transistors that no other circuit calls.
- `--nmos modn` and `--pmos modp` give the channel type of a model. You can repeat them. A `.model` line in the netlist wins over them.
- `--sizes` writes the size that the netlist gives a part under its name. A transistor shows W/L in µm and the number of copies in parallel, for example `5/0.5 ×4`. W is the width of one copy with all its fingers. A resistor, a capacitor or a source shows its value, for example `100k`. Where the netlist does not determine a number, its expression stands there.
- `--no-symmetry` lets the matched transistors of an amplifier stand off its axis where that makes the lines shorter. Without the option, they stand on both sides of the input pair.
- `--no-gate-lines` keeps every line off the transistors. Without the option, one straight line joins the gates of a row and runs through the transistors between them.
- `--line-jumps` draws a small arc where a line crosses another one that it does not join. Without the option, the two lines cross straight, and only a dot marks a connection.

Equal parts in parallel are one part with their number under its name, for example `×8` for the large side of a bandgap. They have one model, one size and the same nodes. Boxes stay apart. The report names them under `notes`, and a browser shows their names while the pointer is on the part.

A call of a subcircuit that the netlist does not define is a bipolar transistor where its name has `npn` or `pnp`, for example `sky130_fd_pr__pnp_05v5_W3p40L3p40`. Its nodes are read as collector, base, emitter and substrate, and a line under `notes` says so. For another order, name the ports in the netlist with `c`, `b`, `e` and `s`, for example `.subckt mypnp e b c` and `.ends`. Any other such call is a box. A circuit of more than 30 transistors would be too wide to read, so each call in it is a box too. The text of such a box is the name of a circuit in the netlist, and `--circuit` draws that circuit.

Of a CDL netlist, the command reads the subcircuits, their parts and their calls. It skips the lines that start with `*.`, so a global node needs a `.GLOBAL` line or a name that ends with `!`. It cannot read a call that names its ports with `$PINS`, and the report lists such a call under `unread`.

The exit code is 0 where the picture was drawn. It is 1 where nothing was drawn or `faults` has an entry, and 2 for a mistake in the arguments. The reason goes to the standard error output.

## Scripting the core

The core package, `@gmid/mostab-core`, is a pure TypeScript library with no DOM. A Node script can import tables, size devices, run design sheets and write netlists with it, and it gets the same results as the app. Build it once from the repository root:

```sh
npm ci
npm run build      # writes dist/index.js and its type declarations, among other files
```

Plain Node 20 or later can then import `dist/index.js`. Save the examples below as `example.mjs` in the repository root, and run `node example.mjs`. From another directory, import `dist/index.js` by its path. They read two tables, `nch_1v8__tt__27C.mostab.csv` and `pch_1v8__tt__27C.mostab.csv`, so use your own file names. The package entry, `@gmid/mostab-core`, is the TypeScript source for a bundler, and plain Node cannot load it. Build again after you change a file under `src/`.

**Run a design on one table.** A sheet holds the circuit, the equations and the requirements. A design holds the numbers for one sheet, in SI units. Each number stands under the name of a value, or under its place in the circuit, such as `M1.gm_id` or `V(out)`. `sheetFile.readSheet` puts the two together, and `findings` says what it could not read. `runSheet` returns the verdict, the values and the checks. `sheetFile.numberAt` reads one number of the result by its name in the sheet. `sweepSheet` evaluates the design across the range of one choice, which shows where it is compliant.

```js
import { importMostab, runSheet, sheetFile, sweepSheet } from './dist/index.js';
import { readFileSync } from 'node:fs';

const res = importMostab(readFileSync('nch_1v8__tt__27C.mostab.csv', 'utf8'));
if (!res.ok) throw new Error(res.errors.map((e) => e.message).join('; '));

// res.dataset.tables is DeviceTable[]; res.dataset.warnings holds the QA findings.
const table = res.dataset.tables[0];

const sheet = {
  formatVersion: 3,
  title: 'Common-source stage',
  params: [
    { name: 'GBW_target', owner: 'spec', unit: 'Hz' },
    { name: 'CL', owner: 'spec', unit: 'F' },
  ],
  // The transistor with its nodes. Its gm is an equation, so the design does not type it.
  transistors: [
    { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', gm: '2*pi*GBW_target*CL' },
  ],
  // A source holds each of these nodes. The design gives the voltage at `out`, and the tool finds the
  // one at `in`.
  imposed: { out: null, in: 'find' },
  // The node that a circuit around this one can connect to.
  ports: ['in'],
  equations: [{ name: 'GBW', expr: 'M1.gm/(2*pi*(M1.cgg + CL))', unit: 'Hz' }],
  checks: [{ id: 'headroom', kind: 'critical', lhs: 'M1.vstar', op: '>=' }],
};
const design = {
  formatVersion: 3,
  title: '10 MHz into 2 pF',
  sheet: 'Common-source stage',
  values: {
    GBW_target: 10e6,
    CL: 2e-12,
    'M1.L': 0.5e-6,
    'M1.gm_id': { value: 12, range: { min: 6, max: 18 } },
    'V(out)': 0.9,
  },
  requirements: { headroom: 0.1 },
};
const { lines, findings } = sheetFile.readSheet(sheet, design);
if (!lines) throw new Error(findings.map((f) => f.message).join('; '));

const out = runSheet(lines, table);
// The verdict over every point that is checked: compliant, borderline, non-compliant, no-operating-point
// or undetermined, with the failed items that it rests on. `out.designPoint` is the design point alone.
console.log(out.verdict.verdict, sheetFile.numberAt(out, 'M1.W'), sheetFile.numberAt(out, 'GBW'));

// gm/ID of M1 across its range, and the values at which the design is compliant.
const sweep = sweepSheet(lines, 'M1.gm_id', table);
console.log(sweep.x.filter((_, i) => sweep.verdicts[i] === 'compliant'));
```

**Read a table at a point.** `lookup` returns the quantities, the coordinate that it read on each axis, and a list of the axes that it clamped. The point must name each swept axis by the table's own lower-case name (`l`, `vgs`, `vds`, `vsb`), and `table.grid.axes` lists them. A key that names no axis, or a swept axis that is missing, gives a `LookupError`. A coordinate outside the table is read at the nearest edge, and the result reports it.

```js
import { fixTable, lookup, sizeDevice } from './dist/index.js';

const r = lookup(table, { l: 0.5e-6, vgs: 0.7, vds: 0.9, vsb: 0 });
console.log(r.values.gm_id, r.values.ft); // the quantities, by name
console.log(r.at); // the coordinate that each axis was read at
console.log(r.clamped, r.warnings); // [] and [] unless a coordinate was off the table

// The transistor with gm/ID = 12 and 20 µA at L = 0.5 µm. Fix the other axes first, so that only vgs
// and l stay swept.
const atBias = fixTable(table, { vds: 0.9, vsb: 0 });
const m1 = sizeDevice({ table: atBias, L: 0.5e-6, gm_id: 12, id: 20e-6 });
console.log(m1.W, m1.vgs, m1.gm);
```

`sizeDevice` takes a length and any two quantities of the table, such as `ro` with `id`. If several transistors have both, it gives the one with the smallest current times width. `others` then lists the gate voltage of each other one, and `near` takes the one at that voltage.

**Run a sheet of the library.** The folder `sheets/` has each sheet of the library, and beside it the design with the numbers of its example, such as `five-transistor-ota.example.json`. `sheetFile.openSheet` opens a sheet, a design, or a file that holds both, as the app does. It also converts a sheet of an earlier format, and `report` then says what it changed. Its second argument is the library. There it finds the sheet that the design names, and the sheet of each block.

The third argument of `runSheet` gives the table of each device by its name. Its `byPolarity` lists the loaded devices of each channel type, so a PMOS transistor whose design names no table takes the one PMOS table.

```js
import { sizedNetlist, spiceText } from './dist/index.js';
import { readdirSync } from 'node:fs';

const library = new Map();
for (const group of readdirSync('sheets'))
  for (const file of readdirSync(`sheets/${group}`))
    library.set(
      `${group}/${file.replace(/\.json$/, '')}`,
      JSON.parse(readFileSync(`sheets/${group}/${file}`, 'utf8')),
    );
const example = library.get('otas/five-transistor-ota.example');

const pres = importMostab(readFileSync('pch_1v8__tt__27C.mostab.csv', 'utf8'));
if (!pres.ok) throw new Error(pres.errors.map((e) => e.message).join('; '));
const tables = [table, pres.dataset.tables[0]];
const byName = new Map(tables.map((t) => [t.id.device, t]));
const resolve = Object.assign((key) => byName.get(key), {
  byPolarity: (p) => tables.filter((t) => t.meta.polarity?.device === p).map((t) => t.id.device),
});

// The input pair and the mirror at three lengths: a longer device has less random offset.
for (const L of [0.5e-6, 1e-6, 2e-6]) {
  const values = { ...example.values, L_in: L, L_ld: L };
  const ota = sheetFile.openSheet({ ...example, values }, library);
  const r = runSheet(ota.lines, table, resolve);
  console.log(L, r.verdict.verdict, sheetFile.numberAt(r, 'vos'));
}

// The sized design as an ngspice netlist. { simulator: 'spectre' } writes it for Spectre, and 'hspice' for HSPICE.
const ota = sheetFile.openSheet(example, library);
console.log(spiceText(sizedNetlist(ota.lines, runSheet(ota.lines, table, resolve))));
```

**Read a SPICE netlist.** `readSpice` reads the SPICE that ngspice runs and xschem writes, and CDL as in [Schematic of a netlist](#schematic-of-a-netlist). `spiceCircuit` then opens one circuit of the file as a list of transistors, elements, nodes and sizes.

```js
import { readSpice, spiceCircuit } from './dist/index.js';

const file = readSpice(readFileSync('amp.spice', 'utf8'));
console.log(file.circuits); // each circuit with its ports and its number of transistors
const amp = spiceCircuit(file, file.proposed); // the circuit that no other circuit calls
for (const t of amp.transistors) console.log(t.name, t.nodes, t.W?.value, t.L?.value);
console.log(amp.unread, amp.questions, amp.notes);
```

`spiceCircuit` opens each subcircuit that the file defines, so a transistor inside a call has a name such as `X1.XM3`. It calculates the parameters, and it gives sizes in metres. `W` and `L` are the sizes of one copy, and `W` is the total of all fingers. The number of fingers and the number of parallel copies stand beside them.

Each component of the file is in the result, or its line is in `unread` with the reason. When `unread` has a line, `complete` is false. A size that depends on a parameter without a value has a text and no value, and a note names the missing parameters. The reader opens no other file, so paste the parameters or the subcircuits that an `.include` line names. It does not read `.if` blocks, the Spectre format, or the digital and behavioural `A` devices of ngspice.

The reader knows the transistors of sky130 and gf180mcu by their model names. A transistor of another process can give up to three questions. They ask for the channel type, the unit of `L` and `W`, and whether `W` is the width of one finger. To answer them, pass what is known of a model as the third argument:

```js
const known = (model) => (model === 'nch' ? { polarity: 'n', unit: 1, width: 'one-finger' } : undefined);
spiceCircuit(file, file.proposed, known);
```

**Draw a circuit.** `circuitFromNetlist` reads one circuit of a netlist as a plain list of parts and ports. `drawCircuit` finds the places of the parts and the lines between them, and `svgOf` gives the schematic as an SVG picture. The [README of the drawing](drawing/README.md) describes the parts, the places and the lines. To draw a netlist without a script of your own, use the command in [Schematic of a netlist](#schematic-of-a-netlist).

**Compare a sheet with a netlist.** `compareNetlist` matches the transistors of a sheet with those of a circuit by channel type and connections. It takes the sheet as `readSheet` gives it, the circuit of the evaluated design and the circuit of the netlist. This example uses `lines`, `out` and `table` of the first example, `sizedNetlist` of the library example and `amp` of the reader example:

```js
import { compareNetlist, comparisonOutcome, differenceTexts, lineText } from './dist/index.js';

const net = sizedNetlist(lines, out);
// The table of each device, by name, so that another device in the netlist shows as a difference.
const compared = compareNetlist(lines, net, amp, { table: () => table.id.device });
console.log(comparisonOutcome(compared, 'amp.spice').text);
for (const d of differenceTexts(compared, lines)) console.log(lineText(d.head)); // one sentence each
```

Each difference also has `row`, with three short cells for what differs, the sheet and the netlist. An example is `gate of ld`, `node mir` and `node ib`.

The fourth argument of `compareNetlist` takes the parts and the ports that you pair yourself: `{ parts: [['tail', 'XM1']], ports: [['vinp', 'plus']] }`. A node of the netlist is given by its key, which is its name in lower case.

The comparison also compares each device by name. `table` gives the name of the table that a transistor of the sheet is sized on, and the netlist gives the name of the model. Two transistors of sky130 or gf180mcu are told apart by their names. When the names of another process differ, the pair is in `deviceTypes` without `same`, because a foundry can give one device several names. You answer it with `{ devices: [['nch_lvt', 'nch_lvt_mac', true]] }`. `fingerDifferences` lists the transistors whose finger width in the netlist is more than 20 % off that of the sheet. A transistor with the same number of fingers has only another `W`, so it is not in this list.

In a script, a name in the `tables` of a design is any key that your resolver knows. A design that you open in the app names each table as the app writes it. [The tables of a design](docs/sheet-format.md#the-tables-of-a-design) describes these names. A formatted value joins a number to its unit with a no-break space (U+00A0), and the JavaScript regex class `\s` matches it.

[docs/sheet-format.md](docs/sheet-format.md) specifies the sheet format. [docs/sheet-format-updates.md](docs/sheet-format-updates.md) tells you how to update a sheet or a script that was written for an earlier format.

## Stored data and privacy

The app makes no network request after the page loads, and it collects no telemetry. The tables never leave your computer.

**Chrome itself reports files that a page saves.** When you save a `.gmid` file from the app, Chrome sends its name, its size and a checksum to Google Safe Browsing. It also sends the address of the page, which contains your folder names when you opened the app from a file. The content of the table is not sent. To avoid the report, turn Safe Browsing off, or make the file with [the command](docs/mostab-format.md#table-files). This was tested with Chrome 159, and other browsers were not tested.

**The app reads `.gmid` files where they are.** The browser stores no copy of them, but it can store the place of their folder. Tables from CSV files are stored in IndexedDB, at most 1 GB together, so a reload restores them. The ⚙ button opens **Stored data**, which lists each stored table with its size and import date. There, you choose if new tables are kept after a reload or held for this session only. You can also change this for each table. **Delete** removes one table, **Remove every table** removes all of them, and **Delete everything stored** also removes the layout, the imported sheets and the settings. Sometimes the save of a table does not finish before the page closes. The app then says so after the reload, and asks you to load the file again. On a shared machine, delete the stored data before you leave.

## Development

The repository has three packages. `@gmid/mostab-core`, in `src/` at the root, holds all the numerics in pure TypeScript. `@gmid/circuit-drawing`, in `drawing/`, draws the schematic of a circuit from its connections, and other programs can use it by itself. The command that draws a netlist and the one that makes [table files](docs/mostab-format.md#table-files) are in `cli/` at the root. `gmid-web`, in `web/`, is the Svelte 5 and uPlot interface, and it uses the core through `file:..`.

Core, from the repository root:

```sh
npm ci
npm test           # Vitest: the numeric and golden tests
npm run typecheck  # tsc --noEmit
npm run lint       # ESLint
npm run format:check
npm run build      # dist/index.js and the commands draw.mjs and table.mjs, for plain Node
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
