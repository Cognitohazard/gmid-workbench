# The mostab CSV interchange format

`mostab` is the flat-file interchange format the gm/ID Workbench reads (and its tools
write): one plain CSV per transistor characterization table, holding DC operating-point
sweeps on a dense rectangular grid. It is simulator-agnostic — any tool that can dump a
DC sweep as CSV can produce it. This document specifies the format precisely enough to
write an exporter without reading the Workbench source.

## Scope: one file, one table

One file describes **one table**: one device with one finger width, at one process corner, at one
temperature. Each (corner, temperature) condition is a separate file, and so is each finger width of
one condition. The viewer
groups files by `pdk`, device name, and polarity into one **device** —
one entry selectable by (corner, temp) condition — so those three
headers are the device's identity, and files that should read as one device
across corners should agree on them. A file that declares no `pdk` (or no
`polarity`) joins the sole declared device of the same name, so
re-exporting one corner with newly stamped headers does not split it from the
others; it stays a device of its own only when several declared candidates would
make the join a guess. Two unrelated devices that happen to share a name are
therefore kept apart by declaring a distinct `pdk` in **both** — declaring it
in one file alone joins the other to it. A useful naming
convention (used by the bundled datasets, not required by the parser) is
`<device>__<corner>__<temp>C.mostab.csv`.

## Several finger widths

The width of one finger changes the current for each micrometre, the gate voltage and gm/g_ds. So each
finger width that you want to draw needs files of its own, at the same conditions as the others. They
have the same `pdk`, `device` and `polarity`, and differ in `# W:`. If the characterized transistor has
several fingers, give the width of one in `# finger_width:`. The app then groups the files as one
device. Two finger widths that differ by less than 0.1 % count as one.

The app reads each table as it is and makes up nothing between two finger widths. The device menu of
the Viewer has an entry for each of them, such as `nch · 1 µm finger` and `nch · 4 µm finger`. Files
of different finger widths can sweep different voltages and lengths.

## File container

- **Encoding:** UTF-8 text. A leading byte-order mark is tolerated and stripped.
- **Line endings:** `\n`, `\r\n`, or `\r`. Blank lines are ignored anywhere.
- **Comment/metadata lines:** any line whose first non-whitespace character is `#`.
- **Header row:** the first non-comment, non-blank line.
- **Data rows:** every following non-comment, non-blank line.
- **Delimiter:** auto-detected from the header row among comma, semicolon, and tab
  (the candidate occurring most often wins). Use a comma; never quote cells or embed
  the delimiter in a value.

## Metadata lines

Metadata lines have the form `# key: value` (whitespace around key and value is
trimmed; keys are matched case-insensitively; a line with an empty value is ignored).
They conventionally form a block at the top of the file, though the parser accepts
them anywhere.

Keys the importer interprets:

| Key | Meaning | Type / unit | Default if absent |
|-|-|-|-|
| `device` | Device name (table identity) | string | filename stem, else `dev0` |
| `corner` | Process corner (table identity) | string | `tt` |
| `temp` (alias `temperature`) | Simulation temperature | number, °C | 27 |
| `pdk` | Process/technology namespace (device identity) | string | undeclared |
| `W` (alias `width`) | Characterization channel width, of all fingers together | number, m | — |
| `finger_width` | Width of one finger of the characterized transistor. It selects the transistors that read the table, see [Several finger widths](#several-finger-widths) | number above 0, m | `W`, so the transistor counts as one finger |
| `polarity` (alias `type`) | Declared channel type; see [Sign conventions](#units-and-sign-conventions) | `n`/`nmos`/`nch`/`nfet`/`nmosfet` or `p`/`pmos`/`pch`/`pfet`/`pmosfet` | undeclared |
| `min_width` | The smallest channel width that the design rules let this device be drawn at. The app checks each transistor sized on the table against it (see [The smallest width](sheet-format.md#the-smallest-width-min_width)) | number above 0, m | no width is checked, and the result says so |
| `simulator` | Producing simulator, free-form | string | — |
| `date` | Export date, free-form | string | — |
| `AVT` | Pelgrom threshold-mismatch coefficient of a matched pair, σ(ΔV_th)·√(W·L) | number, V·m | — |
| `ABETA` | Pelgrom current-factor coefficient of a matched pair, σ(Δβ/β)·√(W·L) | number, m | — |
| `FCO` | 1/f (flicker) noise corner frequency | number, Hz | — |
| `EF` | Slope of the flicker noise along frequency: `S(f) = sfl/f^EF` | number above 0 | 1, and each result that reads the slope says so |
| `netlist-device` | How the process writes this transistor in a netlist, see [Lines for a netlist](#lines-for-a-netlist) | one transistor line | the form of the process in `pdk` if that is sky130 or gf180mcu, else a generic `M` card |
| `netlist-models` | The line that loads the models at the corner of this table, see [Lines for a netlist](#lines-for-a-netlist) | one `.lib` or `.include` line | the library of the process in `pdk` if that is sky130 or gf180mcu, else no models, and the netlist says so |

Polarity is honored **only** from this explicit declaration — it is never inferred
from the device name or sniffed from data signs. An unrecognized polarity value
declares no polarity.

**Filled-in identity is recorded.** A file that leaves out `device`, `corner` or `temp`
is read with the default in the table above, and the importer records which of the
three it filled in. Everything downstream says so: QA reports each as information
(rules `no-device`, `no-corner`, `no-temp`); a condition label marks the field
(`tt@27 °C (assumed)`); every sizing on the table carries a note naming the corner it is
read as and the 27 °C its kT — the thermal noise, the γ read back from `sth`, kT/C — was
taken at; and a table whose corner or temperature was filled in is never picked as a
device's nominal condition while a declared condition of that device is loaded (the
devices strip names the table it set aside). A device name passed by the caller (or a
corner) counts as declared; one taken from the file name does not, and a file name ending
in `.mostab.csv` loses that whole double extension.

**Unreadable values are kept.** A recognized key whose value cannot be read — a number
written with a unit or a suffix (`# temp: 27C`, `# W: 1u`, `# AVT: 5m`), a polarity word
not in the list above — is not applied, but it is not dropped either: it is kept
verbatim like an unrecognized key, and QA reports it (rule `unreadable-header`) with the
header, its value, what it should hold and what goes unread. An unreadable `temp`, `W` or
`polarity` is a warning: the table is then read at 27 °C, cannot be sized from, or has an
unknown sign convention — no device is sized from a table whose `polarity` line could not
be read. The others are information. Where another line of the file gave the same field a
value, nothing goes unread and the finding is information. Numbers are plain SI values:
`1e-6`, not `1u`.

### Lines for a netlist

The tool writes a sized design as a netlist for ngspice, HSPICE or Spectre. It has the form of a
transistor and the models line for sky130 and gf180mcu in ngspice. A table of any other process can state
both in two lines:

```
# netlist-device: X1 d g s b nch_lvt_mac l=30n w=1u nf=1 multi=1
# netlist-models: .lib '/pdk/models/top.l' tt
```

The lines are in SPICE, so they serve ngspice and HSPICE. For Spectre, and for a table without these lines,
you paste lines of a netlist that runs when you export a design. The export reads those by the same rules,
and the browser keeps them, so a table needs no change.

**The transistor line** is one transistor as the process writes it. Copy it from a netlist of your
schematic editor. Its numbers are only an example, and the netlist has the sizes of the design in their
place. The tool reads these facts from the line:

- The first letter. `X` calls a subcircuit, and `M` is a transistor of the simulator itself.
- The model name. It can differ from `# device:`.
- Four nodes, in the order drain, gate, source, body.
- The parameters `l` and `w`, and `nf` or `ng` for the fingers if the line has one. Letter case has no
  effect. The netlist writes one finger.
- The parameter that counts copies in parallel, `m` or `multi`. If the line has both, or none, the netlist
  uses `m`.
- The unit of the sizes. A number with a suffix or an exponent, such as `30n` or `3e-8`, is in metres. A
  number without them is in metres or in microns, whichever puts it inside the lengths of the table.
  The netlist then writes bare microns, or microns with the suffix `u` for a process in metres.

The netlist leaves out every other parameter, such as `sa` or `nrd`, because the layout sets it. A comment
in the netlist names them.

**The models line** loads the models at the corner of this table. Each table file is for one corner, so
each has its own line. The netlist has the line as it stands in the table, and it writes a line that
several tables share only once. If your process needs more than one line, put them in a file and include
that file. The line holds a path on your computer, so remove it before you share the table.

A table that has these lines uses them, also when its `# pdk:` is sky130 or gf180mcu. If only some tables
of a design have them, each transistor is written as its own table says, and a comment names the
transistors whose table has no line. QA warns about a line that cannot be read, with the reason (rule
`unreadable-header`), and the netlist is written without that line.

When the tool reads a netlist, it finds the table by the model name in the transistor line too. For that
model, it reads the sizes in the unit of the line, and the copies from its parameter.

**Strict-superset rule:** any other `# key: value` line (for example `# mostab: 0.1`,
`# license: …`, `# source: …`) is preserved verbatim through import, under its
original-case key. Nothing is dropped. The bundled tools stamp `# mostab: 0.1` as a
format-version marker; the importer preserves it but does not interpret it.

## Header row and column names

Column names are trimmed, lower-cased, and mapped through an alias table, so `VGS`,
`vgs`, and ` Vgs ` are the same column. Two columns that map to the same canonical
key make the file ambiguous and the import is rejected.

Alias map (source header → canonical key):

| Source header | Canonical key | Note |
|-|-|-|
| `ids`, `i_d`, `id` | `id` | |
| `length`, `lch`, `l` | `l` | |
| `width`, `w` | `w` | |
| `gout`, `go`, `gds` | `gds` | |
| `gm` | `gm` | |
| `gmbs`, `gmb` | `gmb` | |
| `cgg`, `cgs`, `cgd`, `cgb` | themselves | |
| `cdd`, `cdg`, `cds`, `cdb` | themselves | |
| `css`, `csg`, `csd`, `csb` | themselves | |
| `cbb`, `cbg`, `cbd`, `cbs` | themselves | |
| `cjd`, `capbd` | `cjd` | drain junction capacitance |
| `cjs`, `capbs` | `cjs` | source junction capacitance |
| `qg`, `qd`, `qs`, `qb` | themselves | |
| `dgm`, `d2gm` | themselves | |
| `vt`, `vt0`, `vth` | `vth` | |
| `vdssat`, `vdsat` | `vdsat` | |
| `vgs`, `vds`, `vsb` | themselves | |
| `vbs` | `vsb` | values negated: `vsb = -vbs` |
| `sth`, `sfl`, `gamma`, `ef`, `igd`, `igs` | themselves | |

`cdd` and `css` are the drain's and source's total self-capacitances, not the cross terms
`cdb` and `csb`; earlier versions of the importer read them as `cdb` and `csb`, so a table
imported then and kept by the app holds a self-capacitance under a cross term's name, and the
file should be imported again. `cbd` and `cbs` are the body's transcapacitances, as BSIM
reports them, not the junction capacitances: an exporter whose `cbd` means the drain junction
should write it as `cjd`.

**Unknown columns pass through.** The table above is meant to name every standard quantity a
characterization carries; it is not a filter. Any header not in it becomes a numeric quantity
under its lower-cased name — available to charts, the expression engine, lookup, sizing and
design sheets — so nothing in a file is lost. Unlike a named quantity, such a column is not
rescaled when a device is sized (it is reported at the characterization width), not folded for
a signed PMOS export, and not checked, because nothing says how it scales or what sign it
takes. The importer
lists such columns as an information finding (`passthrough-columns`), so a quantity this
exporter spells differently shows up instead of going unscaled. Its cells must still be
numeric. A column named like an expression constant (`k`, `q`, `pi`, `eps`) or like a scalar
the sizing writes beside its quantities (`w0`, `ceiling`, `feasible`) is read as
`table__<name>` everywhere — charts, lookup, sizing and design sheets — so it never replaces
the engine's meaning of the name (a column called `k` would otherwise stand in for Boltzmann's
constant in the noise figures); the finding names each such column with the name it got. A column named like a derived quantity (`ft`, `gm_id`, …) is kept too, but it is not a
pass-through column: lookup and sizing compute that name from its definition, and QA flags the
stored copy (`derived-shadow`).

## Columns

### Axis columns

Columns named `l`, `vds`, `vsb`, `vgs` are sweep axes. At least one must be present;
`vgs` is required (below). Together they define an N-dimensional rectangular grid:
the unique sorted values of each axis, with **exactly one data row per grid point**.
Row order in the file does not matter — each row is placed by its axis coordinates —
but the grid must be complete: missing points, duplicate points, or ragged sweeps
(e.g. a different vgs range per length) are rejected. An axis's values need not be
evenly spaced: the bundled open-PDK tables step `vds` by 25 mV from 0 to 0.3 V, where
the drain current bends into saturation, and by their coarser step above that.

### Value columns

| Column | Unit | Status |
|-|-|-|
| `vgs` | V | **required** (axis) |
| `id` | A | **required** |
| `gm` | S | **required** |
| `l`, `vds`, `vsb` | m, V, V | optional axes — each one decides what the file can be used for; see [What each use needs](#what-each-use-needs) |
| `gds` | S | recommended (intrinsic gain, ro) |
| `cgg` | F | recommended (fT): total gate capacitance, see [Capacitances](#capacitances) |
| `cgs`, `cgd`, `cgb` | F | optional: gate transcapacitances, each a total |
| `cdd`, `css`, `cbb` | F | optional: total drain, source and body self-capacitances |
| `cdg`, `cds`, `cdb`, `csg`, `csd`, `csb`, `cbg`, `cbd`, `cbs` | F | optional: the remaining transcapacitances |
| `cjd`, `cjs` | F | optional: drain and source junction capacitances, the part of `cdd` and `css` that depends on the layout |
| `qg`, `qd`, `qs`, `qb` | C | optional: terminal charges |
| `vth`, `vdsat` | V | optional |
| `gmb` | S | optional: body transconductance; the body effect, and the second half of the channel's noise conductance `gm + gmb` |
| `dgm`, `d2gm` | S/V, S/V² | optional: the slope of `gm` along the magnitude of `vgs`, and the slope of that slope. A table without them gives both from `id` and `gm`, see [The slopes of gm](sheet-format.md#the-slopes-of-gm-dgm-d2gm) |
| `sth` | A²/Hz | optional: drain thermal-noise current PSD; where present, the thermal-noise figures are read from it |
| `sfl` | A²/Hz | optional: drain flicker-noise current PSD at 1 Hz |
| `gamma` | 1 | optional: thermal-noise factor γ against `gm + gmb`; read as stored, ahead of the γ that `sth` gives |
| `ef` | 1 | optional: slope of the flicker noise along frequency, for a model where it changes with bias; read ahead of the `# EF:` line |
| `igd`, `igs` | A | optional gate leakage |
| `w` | m | optional (usually `# W:` metadata instead) |

The bundled open-PDK tables carry `sth` and `sfl` at every grid point (the sky130 5 V
nfet's carry `sfl` alone; see `data/pdk/PROVENANCE.md`): `tools/gen_gmid.py` runs a
noise analysis at 1 Hz at each point, so `sfl` is taken at exactly 1 Hz, and it is 0
where no drain current flows (`vds = 0`).

#### Capacitances

Each capacitance column holds the total that a small-signal analysis of the device uses. For the
gate, this is the channel part plus the overlap capacitance at the edges of the gate. For the drain
and the source, the junction to the body is also included.

| Column | Meaning | Sum of the outputs of BSIM4 in ngspice |
| --- | --- | --- |
| `cgg` | total gate capacitance | `cgg + cgso + cgdo + cgbo` |
| `cgs`, `cgd` | total capacitance between the gate and the source, or the gate and the drain | `cgs - cgso`, `cgd - cgdo` |
| `cdd`, `css` | total capacitance at the drain, or at the source | `cdd + cgdo + capbd`, `css + cgso + capbs` |
| `cjd`, `cjs` | junction part of `cdd`, or of `css` | `capbd`, `capbs` |

The names on the right are easy to mistake for the columns on the left. BSIM4 prints only the
channel part under the names `cgg`, `cgs`, `cgd`, `cdd` and `css`, and other simulators do the same
in their operating-point output. An exporter must therefore add the overlap itself. In ngspice, the
overlap outputs `cgso`, `cgdo` and `cgbo` exist from version 44. BSIM4 writes `cgs` and `cgd` as
negative numbers, so the overlap is subtracted from them.

The error is large when the overlap is missing, because fT is `gm/(2π·cgg)`. In a short device, the
overlap can be a third of the total or more, so fT reads high.

QA finds a table that holds only the channel part. It reads `cgd` at the smallest `vgs` and the
largest `vds`, where the channel does not reach the drain. The channel part is almost 0 there, and
the overlap is not. Below 0.002 fF for each micron of width, QA warns (rule
`channel-capacitance`). Each result that reads `cgg`, `cgs`, `cgd` or a quantity derived from them
then says that the capacitance reads low. A table with no `cgd` column, no `# W:` line or no `vds`
sweep cannot show this, so QA reports as information that it did not check.

QA does not check `cdd` and `css`. A table from another exporter can hold only a part of the total
there, and the app cannot tell.

The junction part follows from the layout: the area and the edges of the drain and the source. The
bundled tables draw one finger with a drain and a source of its own, each as short as one row of
contacts permits. Two lines of the header state this drawing. `# drain_length:` is the length from
the gate to the end of the drain, and `# finger_width:` is the width of the finger, both in metres.
The two short edges of the drain add a fixed amount to the junction, so `cdd` is proportional to
the width only for devices built from fingers of that width. For another layout, take `cjd` out of
`cdd` and add the junction capacitance of your drain.

#### Noise

The flicker noise at a frequency `f` is `sfl/f^EF`, and it equals the thermal noise at the corner
`fco = (sfl/sth)^(1/EF)`. EF is one number for each device in the BSIM4 models of the bundled
tables, from 0.84 to 1.2, so it is a header line. On a table that gives no slope, `ef` is 1. Each
result that reads `ef` or `fco` there says so.

The channel's thermal noise is `Sid = 4kTγ·(gm + gmb)`: in saturation its noise conductance is
`gm + gmb`, not `gm` alone. The thermal-noise figures a design sheet reads are defined from it:

| Quantity | Definition | Without `gmb` |
| --- | --- | --- |
| `gamma` | `sth/(4*k*T*(gm+gmb))`; `1.0` without `sth` | `sth/(4*k*T*gm)` |
| `svth_m` | `4*k*T*gamma*(gm+gmb)/gm^2` | `4*k*T*gamma/gm` |
| `vnth_m` | `sqrt(4*k*T*gamma*(gm+gmb))/gm` | `sqrt(4*k*T*gamma/gm)` |

They follow `sth` where a table carries it: γ is read back from it at the table's own
temperature, so `vnth_m` equals the measured `sqrt(sth)/gm` (and `svth_m` the measured
`sth/gm^2`). A stored `gamma` column is read as it stands instead, against `gm + gmb` like the γ
`sth` gives: a column built against `gm` alone reads high by `1 + gmb/gm` on a table with `gmb`,
and QA compares the column with `sth` where both are stored. A table with neither falls
back to γ = 1.0, an estimate that understates a device that runs hotter (sky130's NMOS sits near
1.6 at gm/ID 12 in simulation, 1.95 against `gm` alone). The app shows which a table gives in the
device's details, and each sized device reports it.

`gmb` is what separates the body effect out of the noise. A table without it is read by the
forms in the last column, and every result says so: the sizing's notes, the sheet's sizing report
and the panel's noise line name the quantity, the missing column and the form used. On a table
that stores `sth` the two lesser forms cancel and the figures are still its own noise, though γ
then carries the body factor `1 + gmb/gm`; on one that does not, the thermal floor reads low by
that factor in power, and a stored `gamma` column gives the right floor only if it was built
against `gm` alone. A ratio `gmb/gm` of 0.2 to 0.4 is typical.

### Data cells

Every cell must parse as a finite number: decimal or scientific notation (`1.5e-07`).
Empty cells, `NaN`, `inf`, text, and rows with the wrong cell count all reject the
import — corruption is refused, not silently zeroed.

## What each use needs

A file is accepted with `vgs`, `id` and `gm` alone. What it can then be used for depends on
which sweeps it carries. A **sweep** is an axis column with two or more values. An axis
column that holds one value on every row is not a sweep: it records the one point the table
was taken at.

| Use | What the file needs |
|-|-|
| Plotting | Nothing more. Every accepted file plots, whatever it lacks. |
| Sizing one device | An `l` column, because a device is sized at a length, and the characterization width (`# W:`). |
| A design sheet, for every device it sizes | Drain-voltage data: a `vds` sweep, or a `vds` column holding the one value the device states. |
| A design sheet that connects a device as a diode (`diode: true`) | A `vds` sweep. |
| A design sheet that puts a device's source above its body (`vsb` other than 0) | Body-bias data: a `vsb` sweep, or a `vsb` column holding the one value the device states. |

A design sheet sizes a device only from a table that can answer for every bias the device's
givens state. Where the table cannot, that device is **refused** — it is not sized, and the sheet
says why — so the sheet is not evaluated on that table. It is never sized on the table as it
stands with a warning beside the numbers: those numbers would belong to a different
operating point than the one the sheet states. A sheet that does not use the missing sweep
still runs on the same table.

Every device on a design sheet states its drain voltage — a `vds`, or a diode connection,
which fixes the drain at the gate — so a design sheet always needs drain-voltage data. A
device whose givens state neither is not sized, whatever the file holds, and the sheet says
what to state.

The rule, for each of `vds`, `vsb` and the length that a device's givens state:

- **The file sweeps the axis.** The table is read at the stated value. A value outside the
  swept range is read at the nearest swept value, with a warning.
- **The file has the column with a single value.** That value is where the table was taken.
  A device given exactly that value is sized there; a device given any other value is
  refused. A device that states no `vsb` means `vsb = 0`: on a file taken at another body
  bias its sizing fails until the sheet states `vsb`.
- **The file has no `vsb` column.** It is taken to have been characterized with the source
  tied to the body, `vsb = 0`. A device given `vsb = 0` is sized from it; a device given any
  other body bias is refused.
- **The file has no `vds` column.** Nothing says what drain voltage it was taken at, and
  there is no default. A device given a `vds` is refused, and every device on a sheet states
  its drain voltage, so no design sheet sizes a device from it. It still plots, and one
  device can still be sized from it on its own.
- **A diode-connected device** is read where `vds = vgs`, which needs a `vds` sweep. It is
  refused on a file with no `vds` column and on one with a single `vds` value.
- **The file has no `l` column.** No device can be sized from it; it plots.

When a file is loaded, the importer's QA pass says which of these applies to it: a
`no-vds-sweep`, `no-vsb-sweep` or `no-l-sweep` finding, reported as information rather than
as a warning, because such a file is valid data. None is raised on a file that has the
sweep.

## Units and sign conventions

All values are **SI units**: volts, amperes, siemens, farads, meters, A²/Hz.
Temperature metadata is in °C. Do not export in mV, µA, or fF.

- **Body bias:** the canonical column is `vsb` (source-body voltage), with
  `vsb = -vbs`. A `vbs` column is accepted and negated on import.
- **NMOS:** all-positive quantities in the normal convention; declare
  `# polarity: n` (recommended, not required).
- **PMOS:** exports may be **signed** (negative `vgs`/`vds` sweep values, negative
  `id`/`gm`). Declare `# polarity: p`. On import, value columns are then folded to
  magnitudes with the polarity recorded, specifically:
  - folded to |·|: `id`, `gm`, `gds`, `gmb`, the self-capacitances `cgg`, `cdd`, `css`,
    `cbb`, the junction capacitances `cjd`, `cjs`, and non-axis voltage columns
    (`vth`, `vdsat`);
  - **not** folded: the swept axis columns (`vgs`, `vds`, `vsb`, `l`), which stay
    signed as exported;
  - **not** folded: the transcapacitances (`cgs`, `cgd`, `cgb` and the other `c<i><j>`
    with i ≠ j), which are legitimately signed under the ∂Qi/∂Vj convention; the
    terminal charges `qg`, `qd`, `qs`, `qb`, whose sign is information (a gate charge
    crosses zero near flat band); and passthrough columns.

  A signed PMOS table **without** a `# polarity: p` declaration is imported as-is and
  flagged by QA warnings; it is never guessed at and silently repaired. Exporting
  PMOS data already as magnitudes (with `# polarity: p`) is equally valid.

## Grid quality expectations

`gm` and `gds` are derivatives, so table quality is dominated by sweep quality. The
importer's QA pass warns (it never edits data) when:

- the `vgs` step exceeds **10 mV** anywhere — keep the vgs step at or below 10 mV
  (the bundled open-PDK tables use 8 mV);
- gm/ID exceeds the physical weak-inversion ceiling ≈ 1/U_T (temperature-scaled from
  ~38.7 S/A at 27 °C) — usually a unit error. On a file with no readable `temp` the
  ceiling is the 27 °C one; the finding then names the colder characterization at which the
  value would be physical and is a warning rather than an error, so declare `temp`;
- the drain current is negative over most of the table while no polarity is declared (or
  the `polarity` line could not be read) — a signed p-channel export read as magnitudes
  (rule `id-sign`);
- |vgs| exceeds 100 V — the axis is probably in mV, not V;
- the stored `gm` disagrees grossly with a finite difference of `id` along `vgs`;
- `id` is non-monotonic in `vgs`, or `gamma` is outside a plausible range;
- the slope of the flicker noise, from `ef` or `# EF:`, is outside 0.5 to 2 (rule `ef-range`);
- `cgg`, `cgs` and `cgd` hold only the channel part of the gate capacitance (rule
  `channel-capacitance`, see [Capacitances](#capacitances));
- gm/ID has a dent of more than 3 % (rule `gm-id-dent`). Against the drain current, both on log
  scales, gm/ID of a real transistor only bends downward, so the device model may be wrong at the
  dent. The check reads the stored points at each length, at the middle `vds` and at the `vsb`
  nearest 0. It covers gm/ID above 4 S/A and `id`·L/W above 1 nA. The depth of the dent does not
  tell how wrong the model is, and noise in measured data can also cause a dent;
- `gds` does not fall at any step of `vds` at a length (rule `gds-never-falls`, as information).
  In a real transistor it falls, so the column is probably wrong, or it comes from a simple model
  with a constant `gds`;
- the `gds` stored at `vds` = 0 does not fit the current at the next `vds` (rule `gds-at-zero`). The
  current starts at 0 there with the slope `gds`, so at the next `vds` it is at most `gds` times that
  voltage. The tool then reads the whole table below that `vds` without `gds`, and a current there is
  less exact. The finding names the first stored point that does not fit;
- the stored `sth` gives a noise factor γ outside [0.01, 100] at the table's full-drive point
  (the shortest length, the largest |`vgs`| and |`vds`|, `vsb` = 0) — a unit error, since real
  devices span about 0.2 to 10 there (rule `noise-factor`). γ is the `gamma` definition above,
  `sth/(4kT·(gm + gmb))`, or `sth/(4kT·gm)` on a table without `gmb`, and the warning names which.
  It is read at that one point only: in triode, where gm collapses and the channel noise does not,
  the factor runs far outside any band on good data;
- a stored `gamma` column and the γ the stored `sth` gives sit more than a factor of 1.5 apart at
  that same point (rule `gamma-vs-sth`): the column wins, so the noise figures follow it rather
  than `sth`;
- `gmb` is negative anywhere (rule `gmb-sign`): it adds to `gm` in the thermal floor, which a
  negative one lowers;
- a standard column is exactly 0 at every point that carries drain current (rule
  `zero-column`): an exporter writes 0 for a quantity its model does not provide, and the warning
  names the column and the quantities that read it — a `cgg` of 0 makes `ft` infinite everywhere.
  Zeros where no current flows are data (flicker noise is 0 at `id` = 0) and are not counted; the
  noise PSDs and a stored `gamma` are judged by their own checks.

A check that reads a column the file does not carry is not run, and says so as information
(rule `not-checked`, naming the column): without `gds`, whether `gds` falls along `vds`
is not checked, and the same where `vds` holds a single value. A skipped check is
never reported as a passed one.

## Table files

A table can also be a file with the extension `.gmid`. Such a file holds each header line and each
number of the CSV in about an eighth of the size. It also says where the numbers of each column at
each length are. A program can therefore open it without reading the numbers, and then read only those
that a calculation needs. The CSV stays the format for the exchange of tables, because any simulator
can write it.

`npm run build` in the root of the repository writes the command `dist/table.mjs`, which runs with
Node 20 or later:

```sh
node dist/table.mjs pack nch__tt__27C.mostab.csv   # writes nch__tt__27C.gmid
node dist/table.mjs csv nch__tt__27C.gmid          # writes the CSV again
```

`pack` compares every number of the new file with the CSV before it gives the file its name, and it
leaves the CSV where it is. The CSV that `csv` writes has the same header lines and the same numbers.
Its rows are in the order `l`, `vds`, `vsb`, `vgs`, where `vgs` changes from row to row. The values of
a signed PMOS export come back as magnitudes.

The rest of this section describes the file, for a program that reads it without this repository. The
file has three pieces, which follow each other without a gap. Each binary number in it has its lowest
byte first.

**The first line** is text of 48 bytes, for example `gm/ID Workbench table 1 1624 b1c5b242`. Spaces
and a `\n` fill it up. After the name come the version of the form, the size of the header in bytes,
and the checksum of the header in hexadecimal digits.

**The header** is JSON in UTF-8. Spaces at its end fill it up to a multiple of 8 bytes, and they count
in its size. A number that JSON cannot write is a text, such as `"Infinity"` or `"-0"`. A reader passes
over a field that it does not know.

| Field | Content |
|-|-|
| `lines` | The comment lines of the CSV, and then its header row |
| `csv` | The size of the CSV in bytes, and a checksum of its ends. Together they tell whether a CSV beside the file is the one that the file was made from. |
| `axes` | The name and the values of each axis, in the order `l`, `vds`, `vsb`, `vgs`. The values of the last axis change from number to number. |
| `columns` | The canonical key of each column in the block |
| `starts` | Where each part starts in the block, and the end of the last part, in bytes |
| `sums` | The checksum of each part |
| `hash` | A hash of the axes and of every number, by which a saved design finds its table |
| `formerHash` | The hash that the tool used before, for designs that were saved then |
| `facts` | What the tool has to know of all numbers of a length, such as the range of its gm/ID |
| `findings` | What the QA pass found in the numbers, with the version of its checks |

`csv`, `formerHash`, `facts` and `findings` can be absent. The tool finds the last two again where they
are absent or come from another version of its rules.

**The block** holds the numbers. Each column has one part for each length. The parts of the first
column come first, in the order of the lengths. A table without an `l` column has one part for each
column. A part starts with two whole numbers of 32 bits, the form of the part and the count `n` of the
values that it holds in full. In form 1, the values in full are floating-point numbers of 32 bits, and
in forms 2 and 3 they have 64 bits. These arrays follow:

1. the `n` values in full
2. a checksum for each row, in 32 bits. A row is one sweep of the last axis.
3. in forms 1 and 2, the place among the values in full at which each row starts, and the end of the
   last row, as whole numbers of 32 bits
4. in forms 1 and 2, one signed byte for each value of the part

Zeros fill the part up to a multiple of 8 bytes.

**The numbers of a row** are in full in form 3. In forms 1 and 2, a byte of -128 marks a value in full.
In form 1, that value is the number of six digits nearest to the 32-bit number. Each other value comes
from a curve through the values in full of its row:

1. If the values in full all have the same sign and none is 0, take the natural logarithm of their
   magnitudes. Otherwise take the values themselves.
2. Draw the cubic spline through them along the last axis. Its slope at each end is that of the
   parabola through the three points nearest to the end. Two points give a straight line.
3. If the curve runs on logarithms, take the exponential of it, with the sign of the values in full.
4. Round the magnitude of the result to six significant digits, and add the byte in units of the sixth
   digit. A result that rounds up to the next power of ten keeps the unit that it had before.

The number of the CSV is the 64-bit number nearest to that decimal number. Logarithms and
exponentials can differ in their last bit from one computer to another. A value that such a difference
could change is therefore in full.

**The checksums** have 32 bits. Start with `h` = 0x811c9dc5. For each word `w` of 32 bits, replace `h` by
(`h` xor `w`) · 0x01000193 modulo 2³², and then by `h` xor (`h` >> 15). The checksum of a row runs over
its numbers as 64-bit numbers, and those of a part and of the header run over all their bytes.
`csv.ends` runs over 131072 bytes, the first 65536 bytes of the CSV and then its last 65536 bytes. Of a
smaller CSV, each half is the whole CSV and then zeros.

**The hash** has 64 bits, written in 16 hexadecimal digits. Its lower half is calculated as the
checksums are. Its upper half starts with 0x5bf03635 and multiplies by 0x5bd1e995. Both run over each
axis and then over each column of the block. For each of these they take the text `name:count`, one step for
each character, and then the numbers in 64 bits.

A reader refuses a file with a higher version than it knows. It also compares the checksum of the
header, and the size of the file with the end of the last part. When it reads a part, it compares the
checksum of the part. Any difference means that the file is damaged or not complete.

## Example

A complete, valid file (grid: 2 lengths × 1 vds × 3 vgs = 6 rows):

```
# mostab: 0.1
# device: nch_1v8
# corner: tt
# temp: 27
# W: 1e-06
# polarity: n
# simulator: ngspice-47
L,VDS,VGS,ID,GM,GDS,CGG
1e-07,0.9,0.400,1.53e-06,2.81e-05,1.92e-06,9.13e-16
1e-07,0.9,0.405,1.67e-06,3.02e-05,2.01e-06,9.17e-16
1e-07,0.9,0.410,1.82e-06,3.24e-05,2.10e-06,9.21e-16
2e-07,0.9,0.400,7.61e-07,1.42e-05,4.80e-07,1.71e-15
2e-07,0.9,0.405,8.32e-07,1.53e-05,5.01e-07,1.72e-15
2e-07,0.9,0.410,9.08e-07,1.64e-05,5.24e-07,1.73e-15
```

(A real export sweeps vgs over the full operating range, not 3 points; the truncated
sweep above is only to keep the example short.)

This file has a `VDS` column with one value and no `VSB` column, so it was taken at
`vds = 0.9` and is read as `vsb = 0`. It plots, and a design sheet can size a device from it
when the device's givens state `vds = 0.9` and `vsb = 0` (or no body bias). A device given
any other drain voltage, a diode-connected device, or a device whose source sits above its
body needs a file that sweeps `vds` or `vsb` — see
[What each use needs](#what-each-use-needs).

## Writing an exporter: checklist

1. Sweep DC operating points over a rectangular `L × VDS × VSB × VGS` grid, one
   simulation grid per (device, corner, temperature). A subset of those axes is accepted,
   and each axis left out narrows what the file can be used for — see
   [What each use needs](#what-each-use-needs).
2. Emit UTF-8 CSV: `# key: value` metadata block, one header row, one data row per
   grid point. Comma delimiter, no quoting, no blank cells.
3. Include at least `vgs`, `id`, `gm`; add `gds` and `cgg` if at all possible, and
   any further quantities you have — unknown columns are carried through. Write each
   capacitance as a total, with the overlap (see [Capacitances](#capacitances)).
4. Use SI units everywhere; `vsb = -vbs`. Six significant digits are enough. The tool keeps
   every digit that you write, but a column with longer numbers takes about four times the memory.
5. Stamp `# device:`, `# corner:`, `# temp:`, `# W:`, `# simulator:`, and — for PMOS
   especially — `# polarity:`.
6. Keep the vgs step at or below 10 mV, and make sure every axis combination is
   present exactly once (no per-length range trimming).
7. Feel free to add provenance metadata (`# source:`, `# license:`, `# date:`) — it
   is preserved through import.

Reference implementations: the reader is `src/parse/index.ts` + `src/import/index.ts`
(canonicalization and QA in `src/qa/`); the writer is `tools/mostab_io.py`, used by
`tools/gen_gmid.py` (ngspice generation recipe).
