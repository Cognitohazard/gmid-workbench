# The design-sheet format

A **design sheet** is a small, declarative document that sizes one transistor (or a
composition of several) against loaded characterization tables and checks author-written
constraints. It is the workbench's authoring layer on top of bind-any-2 sizing: you state
the spec and the design choices as named scalars, give the quantities the device is sized
from, write intermediate equations, and declare pass/fail checks with margins.

A sheet is evaluated, never *solved*. It reads the device lookup tables and a few physical
constants, evaluates the expressions you wrote, and compares the results. There is no nodal
solver — the engine never solves the node set simultaneously — and the only operating-point
solving is what the designer names: the sizing from the givens, and a one-unknown search for each
param the sheet declares solved. This document specifies the model
precisely enough to author a sheet by hand or generate one from code — see also [Scripting the
core](../README.md#scripting-the-core).

## Two questions: feasibility, and compliance

A sheet answers two questions, and keeping them apart is what makes its verdicts readable.

- **Feasibility** — *can this design TYPE meet the spec at all?* A type-level question, so the
  evaluation is free to re-derive the design: move a choice and every device re-sizes around it.
  The sheet's own run, the sweeps and the topology picker's search all work this way.
- **Compliance** — *does the ONE design that run produced still work everywhere it is promised
  to?* An instance-level question, so nothing is rebuilt: each device is held at the geometry
  the run sized it to and only the bias re-settles. It is asked at **points**: the design's own
  operating point (the centre) and each end of the range the sheet claims (its
  [operating range](#the-operating-range-operatingrange)), at every process condition selected.

Rebuilding is the whole point of the first question and the whole error of the second. The
instance a compliance point is about is simply whatever the current settings produce — never a
frozen reference design: turn a choice and a different instance is held, and each sample of a
sweep holds its own sample's design.

**The sheet has one verdict, and it follows the worst point that is checked.** `verdict.verdict` in
the result of a run is about the design point and each end of the operating range. Over several
conditions, `aggregateConditionRuns` gives the verdict over every point of every condition. The first
line that applies decides (`sheetVerdictOf` in `src/sheet/states.ts`):

| verdict of the sheet | meaning |
|-|-|
| `infeasible` | The engine proved, where the design is sized, that no design exists. |
| `non-compliant` | A critical requirement fails at a point, or the engine proved that the sized design has no operating point at a checked point. |
| `undetermined` | A point is undetermined, or the engine did not calculate it. |
| `borderline` | A point is borderline. |
| `feasible` | Each critical requirement is satisfied at every point. |

A sized design with no operating point at a corner makes the sheet non-compliant and not infeasible.
Only these sizes were checked there, and a design with other sizes can have an operating point.
`verdict.decidedBy` lists the points that decide the verdict, and it is empty for a feasible sheet. In
`verdict.failed`, an item that is read at a range end has the name of that end in `end`.

**Each point has its own verdict too, and the screen and a script read it from the same field.** The
verdict of the design point is `designPoint` in the result of a run. Each range end in `rangeEnds` has
its own `verdict`, and so has each point of a condition run (`points`). A point has one of these
words:

| verdict of a point | meaning |
|-|-|
| `compliant` | Each critical requirement is satisfied there. |
| `non-compliant` | A critical requirement fails there by more than the [error of the table](#table-error), or the engine proved that the circuit cannot hold a [required voltage](#node-voltages-that-follow-from-known-sizes) there. |
| `borderline` | Everything that fails there misses by less than the error of the table, so the table cannot tell a miss from a pass. The result names what to simulate (see [A verdict within the table error](#a-verdict-within-the-table-error)). |
| `no-operating-point` | The engine proved that the design has no operating point there. |
| `undetermined` | The engine did not find the answer and proved nothing. For example, a search found no crossing or did not settle (see [The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)), a device was asked for a point that its table does not hold (see [A read beyond the table](#a-read-beyond-the-table)), or an expression gives no number. |
| no verdict | The engine did not calculate this point. The screen writes `not calculated`. |

For example, take a design that meets each requirement where it is sized and misses one at one end of
its range. That end is non-compliant, the design point is compliant, and the sheet is non-compliant.

A run that checks a sized design at another condition has its `verdict` in the words of one point,
because those sizes are the only ones that it checks. A block has `verdict` too, in the same words.
`blockOver` in `src/corners/index.ts` gives the verdict of one block over every point, by the rule of
the sheet. The samples of a sweep have their words in `verdicts` (see [Sweeps](#sweeps)).

The app evaluates a sheet with `runConditions`, so a script that calls it gets the words of the
screen. That function evaluates nothing for a sheet that validation refuses, so there is no verdict,
and the screen writes `not calculated`. `runSheet` evaluates what the problem does not touch. Its
verdict for that sheet is undetermined where a line has a mistake. With another problem, a critical
requirement that fails or a proof that no design exists still decides.

**Undetermined marks the point that has the problem, and not calculated marks each point that waits
for it.** For example, take a sheet with four range ends in which a device rests on a voltage classed
`assumed`. The design point is undetermined, because the sheet does not determine the design. The
four range ends are not calculated, because there is no design to check there. Neither word is a
pass or a failure, so the count of the points keeps them apart. An example is `Complies at 5 of 9
corners · 2 undetermined · 1 not calculated`, where the ninth corner is non-compliant.

**A verdict also names what does not decide it.** `verdict.missed` lists the advisory requirements
that fail, and `verdict.notCalculated` lists those that give no number. Each is listed once, at the
design point or at the first range end where it fails. A script reads both lists there (see [Items, statuses and causes](#items-statuses-and-causes)).

**Process corners add points; they do not add a third question.** The same sheet can be
evaluated at any condition its device tables are loaded for. Which conditions to evaluate is a
property of the viewer's bench (which tables are loaded, which one is designated nominal), **never
of this document**: nothing corner-related appears in the sheet JSON, and a sheet file is portable
across benches with different corner sets.

**Conditions.** Each table declares its [condition](terms.md#condition). The default names are
`corner` and `temp`, and you can add a name on the import screen, for example a supply voltage. The
engine trims each name and each text value and changes it to lower case, so `TT` and `tt` are one
corner (`conditionKeyOf` in `src/condition.ts`). Two tables are at the same condition only when they
have the same names and the same value under each name (`sameCondition`). So a table that has no
value for a name never matches a table that has one. At a condition, each device of the sheet reads
only its own table at that condition. If a device has no table there, the engine does not run the
condition. No table of a different condition takes its place (`preflightCondition` in
`src/corners/index.ts`).

**One selection sets the [corners](terms.md#corner) of a [bench](terms.md#bench).** The [corner
selection](terms.md#corner-selection) names the conditions, the operating axes and the named range
ends that count (`CornerSelection` in `src/corners/selection.ts`). It also names the [base
condition](terms.md#base-condition). By default, the base is the nominal condition of the device.
The corner run, the sweep, the map and the feasible ranges read the same selection, so they agree
on the corners. An axis that you leave out keeps its parameter at its design value at every corner.
For example, two of four axes give 4 corners in place of 16. A named range end that you leave out is
not evaluated. A selected condition that no loaded table holds stays in the selection, and the run
reports it as not evaluated. A new bench selects the base condition alone, at every point of the
operating range.

**One design across the conditions.** A set of conditions is asked about one design, not one
design per corner. The design is sized once — at the base condition of the selection, or at
the only condition asked about when the bench designates none.
Every other condition is then asked about that same hardware: the widths and lengths that run
produced, the currents the sheet authors, and the gate biases its nodes under a gate needed, with only
the operating point re-settled on that condition's tables. This is the same fixed-hardware
reading a range end uses (see [What "the same design" means at a range
end](#what-the-same-design-means-at-a-range-end)), applied across corners. A design re-sized at
each corner would report on a different chip each time; one is built. The base condition is
always part of the answer, whether or not it was asked for, because the design is sized there.

The operating range describes the **application** — the input voltages and loads the circuit is
promised to work across — and the application does not move with the silicon. A range end
written as an expression (`VDD - 0.45`) is therefore resolved once, against the base run,
and every condition is asked about that same number.

Three things leave a condition's points without a verdict:

- Several conditions are asked about, and none of the loaded tables is the nominal to size at.
- The run at the nominal condition gave no design, so there is nothing to check elsewhere.
- The design rests on a voltage classed `assumed`. A typed guess that stays fixed while the
  conditions move says nothing about the hardware. This applies to the range ends too, and the
  design point is undetermined.

A point without a verdict leaves the sheet undetermined, unless a requirement fails at a different
point. Nothing shows that the design complies there.

**The table of every corner (`cornerTable`).** It takes what `runConditions` returns, and it gives
the design at every corner as one table:

```js
const runs = runConditions(sheet, device, device.keys, () => undefined, undefined, device.nominal);
const { columns, rows } = cornerTable(runs);
rows[0].cells[0]; // { key, rangeEnd, index, verdict, check, fails }
```

Each row is a condition, in the order of the runs. Each column is a point of the operating range, from
the low end to the high end, with the design point between them. The ends of a second range stand
inside each end of the first one. A named range end comes last.

| Field of a cell | Meaning |
|-|-|
| `key`, `rangeEnd` | The corner: its condition, and the name of its range end. The design point has no `rangeEnd`. |
| `index` | The place of the corner in the `points` of its run. |
| `verdict` | The verdict of the point. It is absent where the engine did not calculate the corner. |
| `check` | One check, with its margin. Where the corner does not comply, it is the critical check that fails worst. Where the corner complies, it is the tightest requirement. |
| `fails` | The number of critical checks that fail at the corner. |

**Every number at one corner (`resultAt`).** A run keeps every value of the sheet at the design point
of each condition. At a range end it keeps only the checks and the values that the engine found.
`resultAt` calculates one corner again, with the sizes of the design, and it gives the full result
there:

```js
const [, slow] = device.keys;
const corner = { key: slow, rangeEnd: 'VDD=lo' };
const there = resultAt(sheet, device, corner, () => undefined, undefined, device.nominal, { runs });
there.values.GBW;
```

The verdict of the corner is `there.designPoint.verdict`, which is the verdict of its cell.

Take the gm/ID of a transistor there from `there.values`, for example `M1__gm_id`. The gm/ID that you
typed sized the transistor at the design point, and it is another one at the corner. `resultAt` gives
nothing where the engine did not calculate the corner, and `pointReason` says why.

## The document model

A sheet is one JSON object (the GUI edits and persists it verbatim). Its fields:

| Field | Type | Meaning |
|-|-|-|
| `title` | string | Display name of the sheet. |
| `description` | string, optional | A few sentences on what the sheet designs, its assumptions, and how to use it — the note a designer inheriting the sheet reads first. Supports inline math in `$…$` (see [Inline math](#inline-math-in-prose)), e.g. `$g_m/I_D$`. |
| `polarity` | `"n"` \| `"p"`, optional | The channel type of the sheet's device. The wiring check reads it for the direction of the device's current and the signs of its terminal voltages, and a block that names no device is compared with the table it inherits (a warning where the table declares the other polarity). Absent on a sheet that sizes a device: read as `n`, said by an information finding (`sheet-polarity`) and in the wiring check's notes; a value that is neither `n` nor `p` is a warning. |
| `params` | array | Named scalar design inputs (see [Parameters](#parameters)). |
| `givens` | object, optional | The bind-any-2 device declaration (see [The givens](#the-givens-givens)). Omit for a sheet that only does author math. |
| `equations` | array | Named intermediate/output expressions, each calculated after what it reads (see [Equations](#equations-equations)). |
| `checks` | array | Named comparisons the design must satisfy (see [Checks](#checks-checks)). |
| `blocks` | array, optional | Child sheets this sheet composes (see [Composition](#composition)). |
| `provides` | array of string, optional | The names this sheet exposes to a parent. Inert to the engine at the top level, but load-bearing there as the sheet's declared interface (see [Port contracts](#port-contracts)). |
| `operatingRange` | array, optional | The ends of the range the sheet claims to work across. A corner check evaluates the sized design at each one. Each end has its own verdict, and the verdict of the sheet follows the worst point (see [The operating range](#the-operating-range-operatingrange)). |
| `operatingAxes` | array, optional | The givens the claim spans, each from a low end to a high end. Every corner of the box they span is one more point the sized design is asked at, ahead of the named ends (see [The operating axes](#the-operating-axes-operatingaxes)). |
| `formatVersion` | `2`, optional | The document format. Absent: the earlier format, still read, though a sized device in it is refused until it is migrated (see [Every sheet names its wiring](#every-sheet-names-its-wiring)). `2`: the format with a netlist — the keys below (see [Wiring](#wiring-nodes-levels)). |
| `nodes` | object, list, or `"none"`, optional | The nodes the sheet's own device sits on, or `"none"` for a sheet that is not a circuit (see [Wiring](#wiring-nodes-levels)). |
| `levels` | object, optional | The nodes the sheet holds, each at the voltage an expression gives it (see [Node voltages the sheet holds](#voltages-the-sheet-imposes-levels)). |
| `elements`, `ports`, `analyses` | optional | Components other than transistors (resistors, capacitors, ideal sources), the nodes a parent may connect, and small-signal analyses: accepted and shape-checked, not yet read (see [Components, ports and analyses](#components-ports-and-analyses)). |
| `findOrder` | array of string, optional | The lengths that the search finds, by name, in the order it finds them. It names each parameter with `prefer` once. Required when two or more parameters carry `prefer` (see [A length found from the requirements](#a-length-found-from-the-requirements-prefer)). |
| `feedback` | object, optional | The nodes with an imposed voltage that a feedback loop outside the sheet holds, each with the port that loop drives (see [Feedback outside the sheet](#feedback-outside-the-sheet-feedback)). Read by the netlist export. |

**The order of the calculation.** The engine calculates each quantity after everything that it reads.
A quantity is a parameter, an equation, or a quantity of a transistor, on the sheet or in one of its
blocks. So the order of the entries in the file changes no result, and neither does the block that
an entry is in. For example, `V_out = VDD - R*id` can set the drain of the device that gives `id`,
if the sheet states `id`. The checks run last. Everything that a check or an equation can reference is
a flat scalar in one shared namespace: parameters, what the blocks provide, the operating point and the
size of the device, derived quantities, and physical constants.

**A transistor has a point and a size.** Its length, its drain and body voltages and one quantity that
does not scale with the width, for example gm/ID, give its operating point. A current, a width or a
gm then gives its size. So the gate-source voltage of a transistor at a stated gm/ID does not wait on
its current. Two quantities that scale with the width give both together.

**A quantity with no number** gives none to what reads it, and to nothing else. Everything that does not
read it keeps its value. The result names the first quantity that failed as the cause.

**Quantities that read each other** have no order, so the engine withholds them, unless a search closes
the loop (see [Closing a bias loop](#closing-a-bias-loop-solvefor)).

## Earlier key names

A file written with the earlier key names — `bind`, `rows`, `rules` with kinds `invariant`,
`requirement`, `guardrail`, `uses`, `provide`, `edges`, `pin` — still loads: the loader rewrites
them to the current ones, and what it keeps and exports carries the current keys only. A file
that writes one key in both spellings is refused, since the loader cannot know which was meant.
That rewrite belongs to the app's loader: a program that calls the core directly passes an older
document through `inCurrentKeys` first, at each level, and the core itself reads the current
keys alone.

A parameter carrying `solveFor` now needs `min` and `max`, the range it is searched in (see
[Closing a bias loop](#closing-a-bias-loop-solvefor)). An older file whose `solveFor` parameter
has neither still loads and is shown as written; nothing is filled in for it, because a range is
a statement about the circuit only its author can make. Validation refuses it, naming the
parameter and what to add — `solved param "vgs_est" needs finite min < max — they are the range
it is searched in, not slider bounds` — and the sheet does not evaluate until the range is there.

## Parameters

Each entry in `params` is a named scalar input:

| Field | Type | Meaning |
|-|-|-|
| `name` | string | The identifier used in expressions. |
| `value` | number | The current value (SI units). |
| `min`, `max` | number, optional | Bound the GUI slider **and** make the parameter sweepable. On a parameter the engine solves (`solveFor`, `designConstraint`, `hold`) they are instead the range it is searched in — required, except on a voltage, on a device's length and on its gm/ID, whose range the engine reads itself (see [A solved parameter with no range](#a-solved-parameter-with-no-range)). |
| `unit` | string, optional | The unit the value is in, as the engine reads it (SI). It is shown beside the value, and [the unit check](#units-unit) reads it. |
| `label` | string, optional | The parameter in the designer's words (`"load capacitance"`, `"gain"`). Shown in place of `name`, which stays the scripting name expressions read and is shown on demand. Display only. |
| `displayUnit` | string, optional | The unit the value is shown and typed in when it is not `unit`: `dB` for a gain in `V/V` (20·log10), a fixed prefix (`mV` for `V`), or a fixed prefix on the denominator (`V/µs` for `V/s`). The engine still reads the value in `unit`. Any other spelling is not a display unit of that quantity, and the value is shown in `unit`. Display only. |
| `role` | `"spec"` \| `"choice"`, optional | Groups the parameter (see below). |
| `prefer` | `"min"` \| `"max"`, optional | Gives this choice to the search: the app finds the length nearest that end at which every critical requirement passes. Only a choice that is the length of a device may carry it (see [A length found from the requirements](#a-length-found-from-the-requirements-prefer)). |
| `range` | object, optional | `{ "min": …, "max": … }`, one end or both: the values of this choice that the designer accepts, all of them. The search for a length and the search for the feasible range stay inside it. Absent: see [The feasible range of a choice](#the-feasible-range-of-a-choice). |
| `found` | object, optional | `{ "value": …, "for": … }`: the length that the search found, and a fingerprint of the inputs it was found for. The app writes it. |
| `note` | string, optional | A one-line intent/derivation annotation for the next designer. Renders inline math in `$…$` (see [Inline math](#inline-math-in-prose)). |
| `solveFor` | string, optional | Makes this parameter solved: it names the value the parameter must agree with, closing a bias loop, and the engine searches the parameter between `min` and `max` until the two agree (see [Closing a bias loop](#closing-a-bias-loop-solvefor)). A solved parameter is not sweepable. |
| `hold` | string, optional | Names the quantity that stays fixed in a corner check, and makes this parameter the one re-solved to keep it there. For a node voltage that hangs under a transistor's gate it is the gate voltage, written as the node plus the device's gate-source voltage (see [A node under a gate](#a-node-under-a-gate-hold)); for a current the design point types, it is the balance of the currents that current sets (see [A current the design point chooses](#a-current-the-design-point-chooses)). The parameter stays an ordinary, sweepable input at the design point. |
| `class` | `"independent"` \| `"assumed"`, optional | What kind of DC sizing input this voltage is. `independent`: nothing on the sheet determines it, so the designer states it (a supply, a ground reference, an input common mode, an applied bias, a characterization probe, an output voltage that a feedback loop outside the sheet holds, a voltage across a device whose surrounding circuit is not on the sheet). `assumed`: the sheet's own circuit determines it, but the sheet types a value for now instead of deriving it (an internal stack node, a guessed gate-source drop). An assumed voltage is not a permanent state: it marks a value the sheet still has to derive, and deriving it removes the assumption. Required on every param with unit exactly `V` that a device's bias axes or givens are built from, anywhere in the tree — including params a range end's `set` expressions name — and the `sheet-dc-inputs` rule refuses one without it. A voltage typed as a literal in an expression is not a param and carries no class. The param that carries a `designConstraint` or `solveFor` is [solved](terms.md#solved-parameter), and one that carries `hold` is classed `hold` (see [Hold](terms.md#hold)); those classes are derived and never written. Assumed inputs that reach a device are listed with the result of a sheet run. |

The `role` separates *what the sheet is for* from *how it gets there*:

- **`spec`** — the requirement the sheet must meet (supply voltage, load capacitance, a
  bandwidth or noise target). An adopter changes these freely to retarget the design.
- **`choice`** — the author's implementation choices (bias current, `gm/ID`, channel length
  `L`). Change these to re-balance the design against the same spec.

An untagged parameter renders ungrouped. Roles are organizational only — they do not change
evaluation.

A parameter with a finite `min`/`max` (where `max > min`) is what a sweep can walk; without
them, the parameter is a fixed scalar. Stored `value`s are SI throughout — the JSON holds
`2e-12` farads. In the GUI, numeric fields **display and accept engineering notation**
(`2p`, `500n`, `20u`, `1meg`, `1.8`) with [the prefixes that an equation
reads](#the-expression-language). The value is normalized on entry, so a field showing `2p` writes
`2e-12` back to the JSON. A malformed entry is rejected and the field restores its last value.

## Inline math in prose

`description` and every `note` render inline math delimited by `$…$` — a deliberate LaTeX
*subset* (no math engine, to keep the offline single-file build lean). Inside the delimiters:
`_x`/`_{…}` subscript, `^x`/`^{…}` superscript, `*` → ·, `\frac{a}{b}` → a/b, `\sqrt{x}` → √(x),
and backslash commands for Greek and comparisons (`\gamma`, `\geq`, `\leq`, `\approx`, `\cdot`,
`\parallel`, …). Prefer `_`, `^`, `*` (no backslash needed); **in JSON a backslash must be
doubled** (`$\\gamma$`, `$\\geq$`). Text outside `$…$` is plain prose. Example:

```json
"description": "Raises the output resistance to about $A_{v0,casc}/g_{ds,in}$, so the load's $g_{ds}$ sets the ceiling."
```

## The givens (`givens`)

The optional `givens` sizes one device by fixing **exactly two** bound quantities at a chosen
length `L`, and inverting the lookup table for the rest. Every field is an **expression
string**, so a bound quantity can be computed from the params:

```json
{ "L": "L", "gm": "2*pi*GBW_target*CL", "gm_id": "gm_id", "vds": "V_ds" }
```

Here `gm` is fixed from the bandwidth spec and `gm/ID` is the design choice; the drain current
follows from `gm = (gm/ID)·ID`, and the width, `VGS`, and every derived figure of merit fall
out of the table. `vds` is not one of the two: it states the drain voltage the device sits at,
which every sized device does (see [The operating point](#the-operating-point-vds-vsb)).

The bindable quantities do two different jobs:

| group | quantities | what it fixes |
|-|-|-|
| operating point | `gm_id`, `ft`, `gm_gds`, `av0`, `vstar`, `vgs` | where on the curve the device sits |
| size | `gm`, `id`, `W` | how big it is |

An **operating-point** quantity fixes `VGS` on the `L` slice by itself and says nothing about
size; a **size** quantity then scales that point into a real device. The first five are ratios
of two per-width quantities, hence width-invariant. Binding `ft` or `gm_gds` is how a sheet
states the spec it actually has — a transit frequency, an intrinsic gain — instead of solving
by hand for the `gm/ID` that meets it.

`vgs` is the sixth, and the degenerate one: it *is* the coordinate the others are inverted to
find, so binding it needs no inversion at all — the table is read forward at the gate voltage
given. Its purpose is structural rather than a target. Two devices whose gates share a node and
whose sources share a node sit at one gate-source voltage, whatever the table, the corner or
the temperature, and

```json
{ "L": "L", "W": "K*ref__W", "vgs": "ref__vgs", "vds": "V_out" }
```

is a current mirror written down exactly. Writing the same mirror as a `gm_id` shared with the
reference is an approximation that holds only while both devices read the same table at the
same bias; it drifts with the drain voltage on real data and breaks outright across a corner,
and it understates the mirror's own systematic error when it does. `vgs` is **signed in the
table's axis convention**, so on a signed PMOS export it is negative — the same convention
`vds` and `vsb` use, and the one place a bound quantity may be zero or negative.

A gate voltage outside the table's swept range is **a read beyond the table**, the same as an
out-of-range `L`, and so is an `ft` or `gm/ID` the inversion cannot reach on the slice: the device
is not sized (see [A read beyond the table](#a-read-beyond-the-table)).

Some tables give one `gm/ID` at several gate voltages. From strong inversion, `gm/ID` rises, falls a
little, and then rises again toward weak inversion. The sky130 `pfet_01v8` does this at short
lengths. A device sized by `gm_id`, by `vstar`, or by `gm` and `id` then sits at the gate voltage
nearest strong inversion. That point carries the most current, so it gives the smallest width.

The device carries a warning in two cases:

- Its `gm/ID` is one that several gate voltages give. The warning lists them and names the one that
  the device sits at. A device sized by any other pair gets this warning too.
- Its `gm/ID` is above the first peak. Only a far smaller current gives that `gm/ID`, so the warning
  says how many times wider the device is than one at the peak.

A fall of 0.5 % or less gives no warning. A `gm/ID` that falls toward the end of the sweep and never
passes its peak again gives none either, because leakage does that in a valid table.

Near the largest `gm/ID` of a table, a small change of `gm/ID` is a large change of the width. A device
sized by `gm_id`, by `vstar`, or by `gm` and `id` carries a warning where 1 % more `gm/ID` makes the
width more than 15 % larger. For example, `At gm/ID 28, 1 % more gm/ID makes W 33 % larger. Set W and
ID instead.` In strong and moderate inversion, 1 % more `gm/ID` makes the width 2 to 7 % larger. The
warning never changes a verdict. A device that carries one of the two warnings about several gate
voltages does not carry this one.

So legal givens are:

- one operating-point quantity + one size quantity — e.g. `ft` + `id`, the classic
  `gm_id` + `id` (the width is sized from the current density), or `W` + `vgs` (a gate tie:
  the width is stated and the gate voltage is imposed).
- two size quantities, which fix the operating point between them: `gm` + `id` fixes
  `gm/ID`, while `W` + `gm` or `W` + `id` inverts the matching characterization-width curve
  at a transconductance or current density (width-first flows: unit devices, mirror ratios,
  layout-constrained sizing).

Two operating-point quantities is an error: they over-determine `VGS` and generally
disagree. Binding fewer or more than two quantities is likewise an authoring error and is
flagged. A target the table cannot reach at that `L` fails closed with the achievable range,
and a target the table cannot compute at all (`ft` on a table with no `cgg` column) says
which column is missing. Expression strings accept engineering-notation literals and the
full expression language (see [The expression language](#the-expression-language)).

Once sized, the operating point is merged into the namespace as flat scalars: `gm`, `gm_id`,
`id`, `W`, `vgs`, `vstar`, `cgg`, the intrinsic gain `av0`, the thermal-noise density `vnth_m`
(read from the table's own noise where it stores it; see
[Body effect and noise-model defaults](#body-effect-and-noise-model-defaults)), the stored noise
PSDs `svth`/`svfl`, the flicker corner `fco`, the slope `ef` of the flicker noise (1, with a
warning, where the table gives none), the gm/ID `ceiling`,
and so on — every base and derived quantity the table supports, reported at the **sized
width** (see [The width contract](#the-width-contract)). Equations and checks read these by name.

### The slopes of gm (`dgm`, `d2gm`)

Two quantities of a transistor tell how its `gm` changes with the gate voltage. A distortion equation
reads them.

| Name | Meaning | Unit |
|-|-|-|
| `dgm` | the slope of `gm` along V_GS, at a fixed length, V_DS and V_SB | S/V |
| `d2gm` | the slope of `dgm` along V_GS | S/V² |

For a small signal with the peak `A` at the gate, or between the two gates of a pair, the harmonics
are:

```text
HD2 = A/4 * M1__dgm/M1__gm                                        one transistor
HD3 = A^2/24 * abs(M1__d2gm)/M1__gm                               one transistor
HD3 = A^2/96 * abs(M1__d2gm/M1__gm - 3*(M1__dgm/M1__gm)^2)        a pair with an ideal tail current
```

These equations hold only the curve of `gm` along V_GS. They leave out the distortion that the body
effect, `gds` and a large output swing add.

A table needs no column for the slopes. At each stored gate voltage, the tool takes gm/ID there and at
the stored gate voltages nearest to 25 mV on each side. A parabola through the three points gives the
slopes. Between the stored points, `dgm/gm` and `d2gm/gm` are read on the same smooth curve as gm/ID.
If a table has a column named `dgm` or `d2gm`, the tool reads that column.

- Too close to an end of the V_GS sweep, there is no stored point on one side. The slopes then have no
  number, and what reads one says which table ends where.
- A V_GS step above 50 mV is too wide for the slopes. The run then gives one warning for that table. It
  names the step and what reads a slope.

The name `gm2` is free for a value or an equation of the sheet, such as the `gm` of a second
transistor. If an expression reads `M1__gm2`, the message names `dgm`.

### The operating point (`vds`, `vsb`)

Sizing inverts `gm/ID` along `vgs`, so every *other* sweep axis of the table must be collapsed
to a single point first. The givens declare that point with a `vds` and an optional `vsb`
expression string:

```json
{ "L": "L", "id": "I_bias", "gm_id": "gm_id", "vds": "0.9", "vsb": "0" }
```

These are **signed to match the table's axis convention** — a PMOS table swept over negative
`vds` takes a negative `vds` declaration.

Declaring the bias matters because it is a real degree of freedom, not a formality. Output
conductance `gds` moves by roughly 4–5× between a low-`vds` cascode point and a mid-supply
point, so an undeclared or wrong bias can silently overstate intrinsic gain by on the order of
13 dB. Declaring `vds`/`vsb` in the givens makes the operating point an authored, persisted,
sweepable part of the design rather than a hidden host-side slice.

On a sheet that names its wiring, a stated `vds`, `vsb` or `vgs` is a statement about two nodes. The
device is calculated at the differences of its node voltages (see
[How a node gets its voltage](#how-a-node-gets-its-voltage)).

If the table has a live axis that neither the givens nor the wiring states, the axis takes its
**namespace default** when the table characterizes that point — `vsb = 0`, source at bulk — and the coordinate is
reported as **assumed**, shown with a `?` beside it in the sizing line. `vds` has no honest
default (it is set by the circuit node, not the device), so **every sized device states its
drain voltage**: as `vds`, or as a diode connection (`diode: true`), which fixes the drain at
the gate. Validation reports givens that state neither, and on any table — one that sweeps
`vds`, one taken at a single drain voltage, one with no `vds` column — leaving it out fails the
sizing with guidance to declare it. A declared value always wins, and a declared value outside
the table's range is a read beyond the table: the device is not sized there.

#### A read beyond the table

A device is never sized on data from somewhere other than the point its sheet asks for. Where the
givens ask a device's table for something beyond what it holds — a `vds` or `vsb` past its sweep, a
length past its lengths, a bound `vgs` past its gate sweep, a diode connection that settles where
the `vds = vgs` diagonal leaves the characterized drain range, or a `gm/ID`, `ft`, current or
transconductance the inverse lookup cannot reach on the slice — the outcome is one and the same,
wherever the device is read:

- **The device is not sized.** Its sizing report has `ok: false` and an `outside` list with one
  record per read: `{ device, quantity, asked, held: [lo, hi] }` — the device (`givens` for the
  sheet's own, the block path for a block's), what was asked (`vds`, `vsb`, `l`, `vgs`, `gm_id`,
  `id`, `gm`, …), the value asked, and the two ends of what the table holds. The run's error is
  generated from the record. A reader decides from the record, never from the message.
- **The values are compared with the table before any search.** A length, a voltage or a `gm/ID`
  that no search changes can already put a device beyond its table. A solved parameter that waits on
  that device is then not searched, because no trial value brings the device back onto its table.
- **The result names the typed value.** `typedOutside(doc, result)` gives each typed value that lies
  outside a table once: the blocks down to the sheet that holds it (`path`), its name (`param`), its
  `quantity` and `value`, the devices that read it (`reads`) and the range that all their tables hold
  (`held`). For a length that lacks only its prefix, `meant` gives the length with it. A length of
  0.5 m gives 0.5 µm, and 500 m gives 500 nm, where the tables hold that length. A voltage has no
  `meant`, because the range of a voltage starts at 0 V and so holds almost any value in millivolts.
- **What reads the device is withheld**, with the device as the cause (`withheld`, a finding's
  `cause`: `givens` for the sheet's own device, the block's path one level up). Everything that does
  not read it is still evaluated and shown.
- **The verdict of the point is undetermined**, with the records' words as its error. It is never a
  pass. It is non-compliant only where a critical requirement that does not read the device fails.
  The same holds at a range end, which
  carries the records as its own `outside`, at a process condition, whose compliance points carry
  them too, and for a device in a corner check whose fixed width would need a gate voltage past either end of
  the swept range to carry its current: the table does not show that the hardware fails there,
  only that it does not reach.
- **In a sweep**, a sample with a read beyond the table carries its records (`outside[i]`); the
  margins that read the device are `null` there, the sample is never part of a passing window, and a
  window that ends at such a sample says so (`belowOutside` / `aboveOutside`) instead of naming a
  failing check. A 2-D sweep marks each cell the same way. The sample's `stops` entry names the
  device as the cause.
- **In a sensitivity**, a probe that reads beyond the table is not used; the entry says so in
  `error` and carries the records in `outside`. Where one side of a central difference is beyond
  the table, the choice is differenced on the other side if both of its probes stay on the table. A
  slope is never computed from a probe read at the table's edge.
- **In a search**, a probe that reads beyond the table has no value. An end of the range that
  does is stepped inward to a point that evaluates (see
  [An end that gives no number](#an-end-that-gives-no-number)). A root found
  on the table is a valid answer; finding no crossing in what is left proves nothing about the
  stretch stepped past, so the search proves nothing (`endsRead: false`), never a failure of the
  design.

A forward `lookup` called directly — a chart, a script reading one point — still reads a coordinate
past the table at its edge and reports that in its own `clamped` and `warnings`: it sizes nothing.

**The table has to carry what the givens use.** A device is sized only from a table that can
answer for every value its givens state: one that sweeps that axis, or one that was taken at
exactly that value. An axis the table does not sweep was taken at one point: the single value
in that column, or `vsb = 0` for a table with no `vsb` column at all (it is read as a
characterization with the source tied to the body). A table with no `vds` column records no
drain voltage, and there is no default. On such an axis:

- a given that states the point the table was taken at is sized there, with nothing said.
  "At" means equal up to float rounding (within 10⁻⁹ V for a bias), so `3.3 - 1.1*3` is a
  source at the body and a microvolt is not;
- a given that states any other value **refuses the device**. So does `diode: true` on a table
  with no `vds` sweep, because the connection is read along the `vds = vgs` diagonal;
- a `vsb` the givens do not state means its default, a source at the body, and is held to the
  same rule. On a table with no `vsb` column, or one taken at `vsb = 0`, the device is sized. On
  a table taken at any other single body bias the sizing fails and asks for `vsb` to be stated
  — so removing a `vsb` line can never turn a refusal into a result;
- a `vds` the givens do not state has no default to fall back on: with neither a `vds` nor
  `diode: true` the device is not sized, here as on a table that sweeps `vds`, and the sizing
  asks for it. So no design sheet sizes a device from a table with no `vds` column — a stated
  `vds` is refused there, and an unstated one is asked for.

`L` follows the same rule on a table taken at a single length. A refusal is a failed sizing,
not a warning beside a result: the device gets no numbers, the sheet does not evaluate on that
table, and the message says which given asks for what, what the table has in place of the
sweep, and what to do — re-export the table with that sweep, or evaluate on a table that has
it. In a composed sheet the message names the block, the other blocks still size, and a sheet
that does not use the missing sweep runs on the same table untouched. What each kind of table
can be used for is set out in the table format:
[What each use needs](mostab-format.md#what-each-use-needs).

**Declare `vsb` whenever the source does not sit at the bulk.** The default is correct for a
common-source device or a rail-referenced mirror, and wrong for every differential pair, cascode
and source follower — where the source floats and body bias is a real, often large, effect. A 5T
OTA's input pair measured **80 mV** of threshold shift against the body-grounded assumption. From
the givens alone the engine cannot tell the cases apart, because they describe a device and not
the nodes around it; it reports what it assumed and leaves the judgement to you. That is
deliberately *not* a warning: about nine in ten of the library's sized devices leave `vsb`
undeclared and are right to, and a warning at that hit rate teaches authors to ignore the channel.
A sheet that names its wiring does say where the body is (see [Wiring](#wiring-nodes-levels)), and
the device is calculated at the voltage between those two nodes. Where the source is above the body
and the givens leave `vsb` at 0, the two do not agree, and the wiring check reports it.

A device whose `vsb` depends on its own `VGS` — an input pair standing on a tail node — is a bias
loop, so close it with a solved parameter (see [Closing a bias loop](#closing-a-bias-loop-solvefor)).

### The region (`region`)

A device must operate in saturation, unless its givens say otherwise. A switch, for example, must
stay in triode:

```json
{ "L": "L", "id": "I_on", "gm_id": "gm_id", "vds": "V_out - V_in", "region": "triode" }
```

`region` is a word, not an expression:

| `region` | What the engine checks |
|-|-|
| absent, or `"saturation"` | `abs(vds) >= vdsat` |
| `"triode"` | `abs(vds) <= vdsat` |
| `"none"` | nothing, because the design works in either region |

The check is one of the device's own results, with the id `region` and the kind `physical`. It is in
the result also when the sheet does not write `region`. Here `vds` is the drain-source voltage that
the device is calculated at, and `vdsat` comes from the table at the operating point of the device. The check
decides the verdict and has a margin, exactly as an authored physical check does. It can be the
binding or the limiting check. A sweep traces it, and the engine tests it again at every range end
and at every condition.

The margin of a saturation check is the [headroom](terms.md#headroom) of the transistor, in volts.
`headroomOf` reads it from a result for each transistor that must be in saturation, blocks included,
with the least headroom first. Each entry gives the headroom at the design point (`here`), and the
least headroom over the design point and the range ends with its place (`worst`). A point counts where
the saturation check has a number, also where a different requirement has none. `without` lists the
points where the headroom is not known. `headroomOfRuns` does the same over several conditions. A
transistor in triode and a diode-connected transistor are not in the list.

Sometimes the check fails, or gives no number, on a sheet that states no region. The result then says
that saturation is the default, and names the key that changes it. So a sheet that omits `region`
never gets a different verdict without the reason.

The check gives no number, and reads `na`, in these cases:

- The table has no `vdsat` column. The verdict is then undetermined, unless a different requirement
  fails. Load a table that has the column, or write `"region": "none"`.
- The device is not sized. This includes a stated `vds` that the table does not hold. It also includes
  a `vds` that points against the table's own `vds` axis. Examples are a negative `vds` on a table
  whose axis holds no negative value, and a positive one on a signed PMOS export. The drain and the
  source are then the other way round, and the table does not characterize that device.

A diode-connected device has no region check, because its drain is its gate. This holds for
`diode: true` and for nodes that put the gate on the drain. Validation refuses `"saturation"` and
`"triode"` on such a device. It also refuses any word that is not in the table above. The id `region`
belongs to the engine wherever it adds the check, so validation refuses an authored check with that
id on the same sheet.

### The voltage across a current source

An ideal current source stands for a circuit that is not drawn yet. Such a circuit takes current from a
node only down to the voltage of the node where the current goes. So a sheet in format version 3 has a
check for each current source in `elements`:

```
V(from) - V(to) >= 0
```

`from` is the node that the current leaves. If the value of the source is negative, the current flows the
other way, and the two nodes change places. The check has the id `voltage across <name>` and the kind
`physical`. A source that needs more than 0 V has a requirement of its own, for example
`V(tail) >= 0.15`.

- **At the design point**, a source below 0 V makes the sheet infeasible, because what the sheet states
  contradicts itself. The reason names the transistors whose V_GS needs the voltage. For example, two
  diode-connected transistors in series need 1.47 V under a supply of 1 V.
- **A miss that is smaller than the error of the tables** makes the sheet borderline. The error is the one of
  [a proof](#the-margin-of-a-proof), so a typed gm/ID keeps its value and the width moves.
- **Where a value is searched for behind the voltage**, the sheet is infeasible only if the engine shows that
  the search has one root. If the search can have a second root, the design is non-compliant.
- **At another condition**, the sizes are fixed, so the design is non-compliant.
- **A source of the test bench** (`"testbench": true`) that has one end at ground or at a typed voltage
  stands for a part outside the circuit, such as a load, which can push current in. Its other node only has
  to stay between the lowest and the highest supply. In a sheet without a supply above ground, a node that
  such a source pulls up has no limit. A supply is a node with the body of a transistor and the drain of
  none of that type.
- **A source with 0 A** has no check. A difference of up to 1 nV counts as 0 V, because that much can
  be left by rounding.
- **A node without a voltage** gives the warning `sheet-source-voltage` in place of the check. An example
  is a supply whose voltage the sheet does not state.

### A node voltage that follows from other values

Some node voltages need no search. For example, the gate of a diode-connected mirror load lies one V_GS below
the supply. In a sheet in format version 3, the engine compares each of them with the range that the circuit
allows the node. A transistor takes its current from its higher node to its lower one, and a current source
needs at least 0 V across it. So each of them keeps the node on one side of the next one, up to a node with a
known voltage.

If the voltage is outside that range at the design point, the sheet is infeasible. For example,
`V(x) = −21.1 mV, but node x can take only 0 V to 0.6 V`. The reason names the transistors whose V_GS gives the
voltage. The miss must be larger than the error of [a proof](#the-margin-of-a-proof). If a value that is
searched for is behind the voltage, the engine must also show that the search has one root.

A voltage in `imposed` has no such range, because an ideal source holds the node. If two imposed voltages would
turn the current of a transistor round, the sheet is infeasible only where that current is known to flow.

### The smallest width (`min_width`)

A process draws no channel below a smallest width. The table of a device states it in the header
`min_width` (see [Metadata](mostab-format.md#metadata-lines)). The engine then adds a check to each
transistor that is sized on that table:

```
W >= W_min
```

`W` is the sized width of the transistor. A wide transistor is drawn as `m` equal copies in parallel,
each near the width that its table was characterized at. `m` is never so large that a copy is below
the smallest width (see [Simulating the wiring](#simulating-the-wiring)). A transistor that is wide
enough can thus always be drawn.

The check has the id `min-width` and the kind `physical`, so a transistor that is too narrow makes the
design non-compliant. A width on the limit passes. The check is on each device, whatever its
`region`, and also on a diode-connected one. A typed `W` is checked like any other. A device with
several placements has one width, so it has one check. Where the device is not sized, the check gives
no number and reads `na`.

The search for a length, the feasible range of a choice and the Picker take it as a requirement like
any other. A low gm/ID needs little width, for example, so the check can set the low end of the
range of a gm/ID.

`widthsOf` gives the check of each transistor, blocks included, with the smallest margin first.

A table without the header gives no check. The result then lists it in `widthsNotChecked`:

```json
{ "tables": ["nch_x"], "all": false }
```

`all` is true where no table of the design states a smallest width. `widthsNotCheckedText` writes the
sentence that the app shows.

The engine reserves the id `min-width` on each sheet that sizes its own device, so validation refuses
an authored check with that id there.

## Equations (`equations`)

Each entry in `equations` is a named author expression — an intermediate `let` or an output —
calculated from the params, the sized operating point, what the blocks provide, the other equations
and constants. An equation can read one that the file lists after it:

```json
{ "name": "GBW", "expr": "gm/(2*pi*Cout)", "unit": "Hz",
  "note": "single-pole GBW into the total output cap" }
```

An equation that cannot resolve (a missing quantity, a parse error) is skipped with a warning —
graceful degradation for an optional figure of merit. An equation that resolves but evaluates to a
non-finite number from finite inputs (a `sqrt` of a negative headroom, a divide by zero) means
the design math itself broke, so the verdict is undetermined, even if no check reads that equation.
There is one exception. If only advisory requirements read the equation, it decides nothing, so it is a
warning, and the verdict lists those requirements in `notCalculated`. An equation that has no number
only because it reads such an equation decides nothing either.

## The expression language

Every expression string — the givens' fields, equations, and both sides of a check — is evaluated by
the same small engine. It works over flat scalars in the sheet's namespace.

**Operators:** `+ - * / ^` (`^` is exponentiation), unary minus, `||` (in parallel), the comparison
operators `> < >= <= == !=`, the logical operators `and`, `or` and `not`, and the `cond ? a : b`
ternary. Comparisons and logic are scalar.

Powers read as in a hand equation. A minus sign applies to the whole power, so `-a^2` is `-(a^2)`.
Stacked powers group from the right, so `2^3^2` is `2^9`, which is 512. An exponent can have a sign,
as in `a^-2`.

**In parallel:** `ro1 || ro2` is the resistance of the two in parallel, and `a || b || c` takes more
than two. It gives the same number as `par(ro1, ro2)`. These rules keep one meaning for each
expression:

- `||` is for resistances only. Capacitances and conductances in parallel add, so the engine refuses
  `C1 || C2` and says to write `C1 + C2`. It reads the kind of a value from its
  [unit](#units-unit), so it cannot refuse a value that states no unit.
- Beside `+`, `-`, `*` or `/`, a parallel value needs brackets, as in `gm*(ro1 || ro2)`. The engine
  refuses `gm*ro1 || ro2`, because a designer can read it in two ways.
- Logic has its own words, as in `Vov > 0.1 and gain > 20`. The engine refuses `&&`, `!`, and `||`
  between two comparisons, and it says which word to write. No param and no equation can have one of
  the three words as its name.

An expression that the engine refuses has no number, and nothing that reads it has one. The engine
evaluates the rest of the sheet, and the result says what to write. Validation refuses the sheet itself
where the expression is a component value, a node voltage, the frequency of an analysis, the drain
voltage of a simplification or an end of a range.

**Numbers with a prefix:** a letter directly after a number is an SI prefix, as in the numeric fields.
So `gm = "2*pi*GBW*2p"` is legal. The prefixes are `f`, `p`, `n`, `u` or `µ`, `m`, `k`, `M` and `G`.
The case counts, so `10m` is 10 milli and `10M` is 10 mega. `meg` in any case also means mega, and `g`
also means giga. There is no prefix for tera, because `T` is the temperature. A number in an equation
has no unit, so write `1.5` and not `1.5V`. A netlist that you import keeps the meaning that SPICE gives
its numbers, where `M` is milli.

A prefix can also be a name in the expression, and the number then has two readings. The engine refuses
it and gives both, so that you write the one that you mean:

- On a sheet with a value `n`, the engine refuses `2n*UT`. Write `2*n*UT` or `2e-9*UT`.
- `k` is the Boltzmann constant, so the engine refuses `4k*T`. Write `4*k*T`, or `4e3*T` for 4000 times
  the temperature. In an expression that reads `T` and `k`, such as `4*k*T*10k`, `10k` is 10 thousand.

**Built-in functions:**

| Function | Value |
| --- | --- |
| `sqrt(x)`, `exp(x)`, `abs(x)`, `sign(x)` | The square root, the exponential, the absolute value and the sign. |
| `ln(x)`, `log10(x)` | The natural logarithm and the logarithm to base 10. The engine refuses `log(x)`, because the name stands for either. |
| `dB(x)` | `20*log10(abs(x))`, for a ratio of two voltages or of two currents, such as a gain. For a ratio of two powers, write `10*log10(x)`. |
| `atan(x)`, `deg(x)` | The arc tangent in radians, and an angle in radians changed to degrees, as in `deg(atan(f/fp))`. |
| `min(a, b, …)`, `max(a, b, …)` | The least and the greatest of the values. |
| `par(a, b, …)` | `1 / Σ(1/xᵢ)`, for resistances in parallel, or for capacitances or conductances in series. |

The argument of `exp`, `atan`, `dB` and `deg` has no unit. [The unit check](#units-unit) warns where it
has one.

**Named constants** (always in scope): `pi`, `k` (Boltzmann), `q` (elementary charge), `T`
(the table's characterization temperature, in kelvin), `UT` (thermal voltage `kT/q`), and
`gamma` (the thermal-noise factor: at a level that sizes a device, that device's own where its
table carries thermal noise, else the default 1.0; see below). A stored or bound name of the same
spelling shadows a constant, so explicit values win. There is one exception: a param with the name of a
quantity that the sizing of the sheet's own device gives (`T`, `gamma`, `vds`, …). The givens of that
device and the values set for a block read the param. The equations, the checks and the relations
read the quantity of the device, on a table that carries it. Where that quantity has no number, they
have none either, unless the given of that quantity is the param itself (`gm: "gm"`). Validation warns
about such a param (`sheet-collision`); rename it. A param or
equation that takes a constant's name (`k`, `T`, `eps`, …) is what every expression of the sheet
reads under that name, and what the engine follows when it works out what reads what; validation
warns about it too, naming the constant it shadows.

### The capacitance of a node (`C(mir)`)

A sheet in format version 3 can read the capacitance of a node. `C(mir)` is a number in farads, beside
`V(mir)` for the voltage of the same node:

```json
{ "name": "p_mir", "expr": "M3.gm/(2*pi*C(mir))", "unit": "Hz" }
```

It is the capacitance of the node with every other node at AC ground. The engine adds up what the
circuit has on the node:

- **Each transistor.** A gate adds `cgg`, a drain adds `cdd` and a source adds `css`, at the size and the
  operating point of that transistor. Where two terminals of one transistor are on the node, the engine
  takes off what lies between them. A diode-connected transistor adds `cgg + cdd - cgd - cdg`.
- **Each capacitor** with one end on the node, such as the load. A capacitor with both ends there adds
  nothing.

The designer writes the Miller effect. `C(in)` holds `cgd` of the input transistor one time, so the input
of a common-source stage has `C(in) + Av*M1.cgd`. To leave out a compensation capacitor that is on the
node, write `C(o1) - Cc`.

A node inside a block has everything that the whole circuit puts there, such as the gates of the next
stage. Where the block is open alone, its test bench is on the node.

An equation, a requirement and a statement of a transistor can read `C(mir)`. The voltage of an imposed
node can't, because it reads typed values only. If `gm` of a transistor reads a node that its own drain is
on, the transistor depends on its own operating point. The engine refuses this in the same way as a sum
that you write by hand.

**Lesser forms.** A table can lack a capacitance between two terminals. The engine then uses another form:

| The table lacks | The engine reads | `C(mir)` then |
| --- | --- | --- |
| `cdg` | `cgd` | is too high where the gate and the drain of one transistor are on the node |
| `csg` | `cgs` | is too low where the gate and the source of one transistor are on the node |
| `cds`, `csd` | zero | leaves them out where the drain and the source of one transistor are on the node |

No table holds the capacitance of a well. So where the body of a transistor is on the node, `C(mir)` leaves
out its well. The item of each equation that reads such a node names the lesser form in `fallbacks`. What
follows from that equation has no mark of its own. The result has one warning for each lesser form of each
table (`sheet-node-capacitance`).

**No number.** The result says why `C(mir)` has no number:

- The sheet has no circuit, or it has no node of that name.
- The node is ground, which has no capacitance of its own.
- A part that is not supported, or that has a mistake in its entry, is on the node.
- A transistor on the node is not calculated.
- A table lacks `cgg`, `cdd`, `css`, `cgd` or `cgs`, and the sum reads that column. A node with gates alone
  needs `cgg` only.

**In a script.** `calculated` in the result lists each value that the engine calculates by itself. Each
entry has its name, its unit, its value and its equation in the names of the whole circuit, such as
`M4.cgg + M3.cgg + M3.cdd - 2*M3.cgd + CL`. `parts` lists what each transistor and each capacitor adds: its
term, its value, its terminals on the node, its table and the lesser forms. If a table lacks a column that
the term reads, `lacks` names it. Each block has a list of its own.

### Body effect and noise-model defaults

Two quantities a sheet reaches for constantly are handled in deliberately different ways, and
the difference is worth stating once.

`gmb` is **data**. It is an optional base quantity like `gds` or `cgg`: present when the table
carries it, absent otherwise. A sheet's own expression that reads it has no fallback: a sheet
that writes `gm + gmb` on a table without a `gmb` column gets a skipped equation and a named
warning, and any critical check reading that equation goes `na`, which leaves the verdict undetermined. That
is on purpose — a `gmb = 0` assumption would make the same sheet compute different physics on
different tables while both looked green, and would show a model zero where the tool promises
data. Wherever the body terminal is not tied to the source, `gmb` belongs in the expression;
write it, and let a table that cannot support the sheet say so. The namespace's thermal-noise
figures read `gmb` too, and they are the one place a fallback is declared, because they have to
resolve on every table: without the column they leave the body-effect term out, and every result
says so (below).

`gamma` is **data where the table has it, and a default where it does not**. It is a named
constant, so it is always in scope. The channel's thermal noise is `Sid = 4*k*T*gamma*(gm+gmb)`:
in saturation its noise conductance is `gm + gmb`, not `gm`. A table that stores its drain
thermal-noise PSD `sth` gives γ at every point, read back through that relation at the table's
own temperature: γ = `sth/(4*k*T*(gm+gmb))`. Every quantity a sized device publishes built on it
then follows the data — `svth_m = 4*k*T*gamma*(gm+gmb)/gm^2`, `vnth_m = sqrt(4*k*T*gamma*(gm+gmb))/gm`,
and an author's own formula written the same way at the level that sizes the device — so on such
a table `vnth_m` equals the measured `vnth = sqrt(sth)/gm` point for point, and the library's
noise rows, which read each device's `vnth_m`, read measured noise without a change to any sheet.
An author's `4*k*T*gamma/gm` leaves the body-effect term out, and reads low by the factor
`1 + gmb/gm` on any table that carries `gmb` (on one without it, γ is itself read against `gm`
alone and the formula is the fallback the γ-model uses there); validation warns about an
expression that reads `gamma` against `gm` with neither `gmb` nor a noise figure
(`sheet-noise-form`). The measured γ is a property of a sized device, so it is in scope
only where one is: an unqualified `gamma` in a parent's row — a level with no device of its own —
is the constant 1.0, and the device's value there is `<block>__gamma`, published by the block. The
current-mirror OTA's `vn_gbw` row wants the input device's own noise, so it reads it by the
block's name, as `in__svth_m*in__gm`: the device's `4*k*T*gamma*(gm+gmb)/gm`. A table that
stores a `gamma` column of its own is read from that column instead, as every stored column wins,
and against `gm + gmb` like the rest: a column built against `gm` alone reads high by
`1 + gmb/gm`, and QA compares it with `sth` where both are stored (`gamma-vs-sth`).
A table with neither gets the default, 1.0. A simulation of sky130 bears the default out for
neither device once the body effect is separated out: at the bias points of the reference decks,
the PMOS load reads 0.81 and the NMOS pair 1.63 (1.00 and 1.95 against `gm` alone; see
[tools/verify](../tools/verify/README.md)). The textbook long-channel value 2/3 describes no table
anyone ships here, and for a noise *floor* an optimistic assumption is the dangerous direction. On
the sky130 tables the generator writes, which carry `sth`, the five-transistor OTA's
input-referred thermal density reads 24.3 nV/√Hz, as simulated, where the 1.0 default reads 22.2
(20.1 with the body effect left out as well).

On a table without `gmb`, γ is read back as `sth/(4*k*T*gm)`, which carries the body factor
`1 + gmb/gm`, and `svth_m` and `vnth_m` are read as `4*k*T*gamma/gm` and `sqrt(4*k*T*gamma/gm)`.
Where the table stores `sth` the two cancel and the figures are still its own noise; where γ is
the default, the floor reads low by `1 + gmb/gm` in power, and a stored `gamma` column gives the
right floor only if it was built against `gm` alone.

Every result says which reading it used. Each sized device's report carries `noise`:
`measured` (γ from `sth`), `column` (the table's own `gamma` column) or `estimated` (the
default), and beside it `fallbacks`: every figure the table made the engine read by a lesser
form, each with the quantity, the missing column, the form used and what that costs — the γ
default among them. The sizing itself (`sizeDevice`) carries the same list, and its sentences in
its warnings. The sheet panel shows the source beside the sizing as "noise: measured" or "noise:
estimated, γ = 1.0", followed by any column a figure fell back for ("noise: measured · no gmb
column: gamma, svth_m, vnth_m"), device by device where they differ, and its tooltip spells each
fallback out. A density computed from the default is an estimate: against measured silicon noise
on comparable topologies, γ = 1.0 closes only about half the gap, so treat it as a lower bound and
set a real target above it.

### Author-callable functions

The trusted noise and mismatch closed-forms are registered as expression functions, so a sheet
calls the one implementation instead of re-typing the formula (re-typed copies drift; calls
cannot):

| Call | Returns |
|-|-|
| `noise_rms(sth, fc, fLo, fHi, ef)` | Total input-referred RMS noise [V] over the band `[fLo, fHi]`, from a white thermal PSD `sth` [V²/Hz] plus a flicker tail with corner `fc` [Hz]. The tail falls as `1/f^ef`, so `fc` and `ef` come from the same device, for example `M1__fco` and `M1__ef`. For a corner that you type as an estimate, an `ef` of 1 is the usual choice. |
| `pelgrom_vos(avt, abeta, W, L, gm_id)` | Pelgrom input offset σ(Vos) [V] of a matched pair at the sized geometry. |
| `pelgrom_irel(avt, abeta, W, L, gm_id)` | Pelgrom current spread σ(ΔI/I) [1] of one device. |

`avt` is the Pelgrom threshold coefficient [V·m] and `abeta` the current-factor coefficient
[m]. Both describe the difference between the two devices of a matched pair, so a pair has
σ(ΔV_th) = `avt`/√(W·L), and one device has 1/√2 of that. Some PDK model files give the spread of
one device instead. Multiply such a value by √2 before you type it. These σ scale as 1/√(W·L), so
pass the **sized** `W` and `L`.

## Checks (`checks`)

Each entry in `checks` is a named comparison `lhs op rhs`, where `lhs` and `rhs` are expression
strings and `op` is `>=`, `<=`, or `==`. The comparison is structured — it is never parsed out
of a string — and each check is evaluated into a **signed margin**: the SI distance to the
bound, positive when the check holds. A relative margin (margin over the bound) lets checks of
different units share one axis on a sweep chart.

| Field | Type | Meaning |
|-|-|-|
| `id` | string | Check identifier (shown in reports and sweeps). |
| `kind` | `"physical"` \| `"spec"` \| `"advisory"` | See below. |
| `lhs`, `rhs` | string | The two expression sides. |
| `op` | `">="` \| `"<="` \| `"=="` | The comparison. |
| `tolPct` | number, optional | Relative tolerance for `==` only (percent of \|rhs\|). |
| `note` | string, optional | The check's physical meaning, for the next designer. |
| `justification` | string, optional | A note that says why a requirement is advisory. |
| `label` | string, optional | The check in the designer's words (`"gain"`, `"input headroom"`). Shown in place of `id`, which stays the scripting name and is shown on demand. Display only. |
| `unit` | string, optional | The unit both sides are in. Needed only where neither side is a parameter or equation that states one; otherwise it is read from that side. The check compares each side with it (see [Units](#units-unit)). |
| `displayUnit` | string, optional | The unit both sides are shown in, when not their own (see the parameter field). Where it is absent, a side that is a parameter with a `displayUnit` lends it: a gain checked against a target shown in dB is shown in dB. Display only. |

### Check kinds

The `kind` of a check says what a miss does to the verdict:

- **`spec`** is a critical requirement of the application, for example an offset target. If it fails,
  the design is non-compliant.
- **`advisory`** is a requirement of the application that decides nothing. If it fails, the verdict
  stays as it is, and the result names the missed target beside it.
- **`physical`** is a limit that must hold for the design to be physically possible, for example
  a saturation margin. It always decides, as a critical requirement does. A block that only sizes one
  transistor needs no `gm_id <= ceiling` check (see [A block of one
  transistor](#a-block-of-one-transistor)).

A **critical check** is a `spec` or a `physical` check. The designer chooses between `spec` and
`advisory` for each requirement, with the `critical` box in its row of the checks table. The box
writes the kind into the open sheet. A requirement belongs to the sheet that states it. So a critical
requirement inside a block also decides the verdict of the parent, and the parent cannot change its
kind.

The Picker also has a `critical` box for each target that you type, and it writes the kind of the
requirement that the target belongs to. It finds that requirement by the name of the parameter, which
stands alone on one side. So write `GBW >= GBW_target`, and not `GBW / GBW_target >= 1`. Give each
target one such requirement.

In a search of the Picker, each other target of the sheet is advisory, because nobody typed it. The
Picker reads a requirement as a target when it is not `physical` and its right side reads only
parameters with the role `spec`, for example `linrange >= linrange_target`. So write the target on
the right. A requirement with a fixed limit, for example `loop_peak <= 1`, keeps its kind and can
reject the design.

If an advisory requirement gives no number, for example because the table lacks a column, it decides
nothing either. The same is true for an equation that only advisory requirements read. A mistake in
the sheet is different. A syntax error in an advisory requirement, or an undefined name in an
equation that it reads, leaves the verdict undetermined until you correct the sheet.

### Status and the amber near-miss band

Each check reports one of four statuses:

| Status | Meaning |
|-|-|
| `pass` | Holds with margin. |
| `amber` | Holds, but by less than 5% relative margin (the near-miss margin, see [Solver settings](#solver-settings)) — a near-miss worth a second look. |
| `fail` | Does not hold (negative margin). |
| `na` | A side could not be computed (an undeclared name, an eval error, or a non-finite value). |

`na` is **never a silent pass**: a critical check that reads `na` leaves the design undetermined,
unless a different critical check fails. The 5% amber band applies to `>=`/`<=`; an `==` check is pass/fail only (its
`tolPct` band already defines the acceptable window, so there is no second near-miss band).

### Zero-margin snap and the fix-then-test pitfall

A margin within a tiny relative distance of zero — 1e-5 of the LARGER operand,
`max(|lhs|, |rhs|)` — snaps to exactly 0, and a snapped margin reads `amber` for EVERY
operator, `==` included: an equality sitting a hair outside its tolerance band must
surface as a near-miss, not silently read full pass. Two mechanisms park a check ON its own boundary
by construction. First, a check that tests the very quantity the givens fixed: bind
`gm = 2*pi*GBW_target*CL` and then write `GBW_target*CL*2*pi <= gm`, and the two sides are
algebraically identical, landing within floating-point rounding of the boundary. Second, a check
evaluated AT a claimed range end: the design constraint's solve lands `CM_in` within its landing
tolerance (at most 10⁻⁶ of its stated range's span, stretched by the relation's slope — microvolts on a
volt-scale node) of the very value `cm-not-below` compares it against. Without the snap either verdict would
coin-flip; with it, both read as a deterministic `amber`. The threshold sits two orders below the
~0.05% the sizer resolves between table points, so a check "failing" by less than the data can
distinguish is read for what it is: sitting on the boundary.

A bound **operating-point** quantity (`gm_id`, `ft`, `gm_gds`, `av0`, `vstar`) reads back as
exactly the value you asked for, so a check restating it behaves the same way. Be aware of what
that number means: the operating point is recovered by inverting a curve sampled at a few points
in each `VGS` step, while the rest of the point is read from the raw columns and re-derived.
Between those points the two routes differ — by up to 0.05% for a ratio on a 10 mV grid — so the
sized device sits that far from the target, well inside the data's own resolution but not at
it exactly. If that margin matters for your design, characterize on a finer `VGS` step.

A bound `vgs` is the exception: it is read back as the coordinate the table was read at, which is
the value you asked for (one outside the swept range is a read beyond the table, and nothing is
sized). There is no inversion residual to repair, because there was no inversion.

The lesson is to **test a derived quantity, not the input the givens fixed.** Binding `gm` from a
target GBW and then checking `GBW >= GBW_target` is a tautology that always reads amber. Instead,
compute the *actual* GBW from the sized device — including the gate capacitance the givens did
not know about — and check that:

```json
{ "name": "Cout", "expr": "cgg + CL" },
{ "name": "GBW",  "expr": "gm/(2*pi*Cout)" }
```

Now the check `GBW >= GBW_target` tells you something: it fails by exactly the amount that the sized
`cgg` loads the output, which the given value hid. The design meets its target when `gm` has a margin
for that load.

## Units (`unit`)

The app reads the unit of each expression on a sheet and compares it with the unit that the
expression must have. If the two differ, the sheet gets a `sheet-units` warning in one line. The
warning changes no value and no verdict. A script gets the same line from `validateSheet` and in the
`warnings` of a result.

| Expression | It must agree with | Example of the warning |
|-|-|-|
| An equation | its own `unit` | `p_out is in S, declared Hz` |
| A sum or a difference in any expression | its other terms | `Cout adds F and S` |
| A check, or a `designConstraint` | the other side, and the `unit` of the check | `gain compares V/V with Hz` |
| A `solveFor` | the `unit` of its parameter | `relation of I_ref is in V, needs A` |
| A given | the unit of the device quantity | `gm_id of in is in S, needs 1/V` |
| A value for a block, a range end or an axis | the `unit` of the parameter that it sets | `vds_t of tail is in A, needs V` |
| A level, a component value, the frequency of an analysis | V, the unit of the component, Hz | `node out is in A, needs V` |

The unit of an expression follows from the units of what it reads. A parameter and an equation have
the `unit` that they state. An equation that states none has the unit of its expression. The app
has the unit of each device quantity and of each physical constant.

Some units differ only in form, and they agree:

- `S`, `A/V` and `1/Ω` are one unit, as are `Hz` and `1/s`.
- Ratios, decibels and angles are pure numbers. So the check does not see a missing 2π between rad/s
  and Hz. A check (`checks`) with decibels on one side and a ratio on the other still gets a warning,
  for example `gain compares dB with a ratio`. A gain of 40 dB is a ratio of 100, and the check compares
  the two numbers as they are. A side that is a typed number, or a parameter that states no unit, gives
  no warning.
- A prefix counts. A value in V does not agree with `mV`. A typed power of ten can convert a prefix,
  so `V_od*1e3` agrees with `V` and with `mV`.
- The device quantities `sfl`, `svfl` and `vnfl` are noise densities at 1 Hz. So `svfl/svth` agrees with
  `Hz`, and it also agrees with a pure number. The same is true for a power of it, such as
  `(svfl/svth)^(1/0.84)`, which is the corner of a noise that falls as 1/f^0.84.

A typed number takes the unit of what it is added to or compared with, so `vdsat + 0.05` is in V. In
a product, a typed number can be a quantity without its unit, for example 300 K in `4*k*300*gm`. If
that can explain a difference, the expression is listed as not checked.

**Not checked.** A parameter without a `unit`, or with a unit that the app cannot read, can leave an
expression open. The result lists each of these expressions in `unitsNotChecked`:

```json
{ "name": "p_out", "path": "", "without": ["CL"] }
```

`name` is the value that the expression gives, and `path` is the block that holds it. `without` lists
the names and the typed numbers whose unit is missing. `unitsNotCheckedText` writes the list as the
one line that the app shows: `CL has no unit · p_out and SR not checked`.

The check compares units only. A wrong sign, a missing term or a wrong factor has the correct unit,
so it gives no warning.

## Feasibility

The verdict of a sheet is feasible only when all of the following hold at the design point, at each
end of the operating range and at each checked condition:

- the declared givens gave a size, and `gm/ID` is at or below the `ceiling` of the data;
- every critical check (`physical` and `spec`) is `pass` or `amber`;
- every composed child is feasible;
- no error was raised, and this includes the errors of validation.

When one of them does not hold, the failed items decide which other verdict the sheet has (see
[Items, statuses and causes](#items-statuses-and-causes)). An advisory requirement never decides it.
A sheet with no givens and no children is feasible whenever its critical checks hold.

## The structure gate

Before a sheet is evaluated, the engine reads its structure, without numbers: every unknown (a
parameter, an equation, a quantity of the device) must be determined by exactly one relation or
found by one search, no relation may be left over, nothing may be defined in terms of itself, and
every name an expression reads must resolve. The analysis is the one that orders the searches
(`analyzeStructure`, `searchOrder`), and the gate reads it at every evaluation: at the design
point, at each range end and other condition (on the sized design in its corner check), and in each block,
where the block is evaluated.

The analysis follows the direction of evaluation. A table is read forward, from the point where the
device is sized, and it is never inverted for a drain voltage. So a relation that is not solved
determines one unknown. An analysis that could solve any relation for any of its names would
accept a loop that no search in the sheet solves.

It reports six problems, each with its fix:

- **a name nothing defines**: a name an equation or a solved relation reads that is no parameter,
  equation or block output of the sheet, no quantity of its device, no column of the table the
  device is sized on, and no constant;
- **a loop of definitions**: equations that are defined in terms of each other, which no forward
  evaluation computes;
- **a relation left over**: more relations pin a set of solved parameters than the set has;
- **a name declared twice**: two entries of the `params` and `equations` lists of one sheet have the
  same `name`. The engine does not choose one of them, so the name and everything that reads it are
  withheld. The finding gives the position of each entry in its list. Validation refuses the sheet
  with the same finding, as an error, so the app does not import the file;
- **a parameter nothing determines**: a solved parameter whose relation does not move with it. The
  analysis reads a device one quantity at a time, so it finds this where validation, which reads a
  device whole, does not: with gm/ID given, a current solved against the gate-source voltage reads
  the device, but the voltage does not move with the current;
- **a node voltage stated twice**: a loop of the wiring (see [What the check reports](#what-the-check-reports))
  whose statements read only values set before anything is solved: typed values, and equations
  and device quantities that read no solved parameter and no parameter classed `assumed` (an
  imposed voltage that reads one is refused as an assumed one, in its own words). Such a loop holds two
  independent decisions about one node, whatever their values, and nothing the engine searches for
  can make them agree. A decision is a typed parameter, or a number written at one place: an
  imposed voltage, a given, a component's value, a parent's override. Each number is a decision of its own, so `0.6`
  imposed as a node voltage and `0.6` given as `vgs` are two, as two typed parameters of one value are; a
  number a parent writes once is one decision wherever the child reads it. A named physical constant (`UT`, `q`, `k`) is no
  decision. A term made only of named constants and numbers (`UT`, `10*UT`, `k*T/q*23`) is a
  constant however it is spelled: its value, to within a relative 1e-12, is one symbol wherever
  it is written, so `23*UT` and `k*T/q*23` cancel, and a number written against it is a decision of
  its own. In a product or a quotient with a parameter (`n*UT`, `n*k*T/q`) a constant is a number,
  and the term a decision through the parameter. `T` and `UT` are the values of the table each
  level is evaluated on, so the same spelling on tables at different temperatures is two values;
  where a level's table is not resolved they are not known, and no loop through them is counted. One decision written
  twice in the same symbols is no loop, since no edit can make it disagree: a diode's gate and
  drain relations, a mirror given its reference's `vgs`, `V_in` both imposed as a node voltage and given
  as `vgs`. Each such loop is counted once, by rank over the relations written as linear forms. A loop that reads a solved parameter, directly or
  through what it determines, may be what that search makes hold, and a relation the count cannot
  read as linear (`abs`, a product of parameters) is not counted; both are left to the wiring
  check, which reads them at the evaluated design. Read at the top of the tree, where the wiring
  check runs, on the design as written (a sized design's givens are the hold's, not the author's,
  so a range end or another condition is not counted again), with each device's signs taken from
  the table it is sized on, and only where
  validation refuses nothing in the netlist: a refused node voltage, a short or a misspelt node is
  reported in its own words, once. The limit: a solved parameter whose relation restates a loop the
  wiring already states (`V_out` solved as `VDD - abs(load__vgs)` beside the diode load that puts
  `out` one gate-source voltage below `vdd`) is the same statement written twice, and is not caught
  before evaluation; the wiring check counts it at the evaluated design.

Validation refuses a solved relation that does not read its parameter at all, in its own words; the
gate does not report that parameter again. A sized design (a range end, another condition) is read
as the engine evaluates it, with its widths and currents fixed, and validation never reads that
document, so a problem only the sized design has (a gm/ID solved against the gate-source voltage,
which no longer moves with it once the current is fixed) is the gate's at that end, and the design
point is unaffected. A parameter a run pins at a given value is a value there, not an unknown.

What a problem touches, and everything that reads it, directly or through other values, is
withheld: not evaluated, and shown as not calculated. Everything else is evaluated and shown as
usual. The verdict is undetermined, and the result names the problem and its fix. A problem that
reaches a parameter the engine searches for leaves the sheet with no design: the searches it
reaches are not run, the sheet's own item carries the problem, and no range end is run. One
confined to equations leaves the design standing: each equation it is about carries the problem,
what reads it is withheld on it, the range ends are run, and a warning (`sheet-structure`) says what
was found. For a name declared twice, the finding is an error.
A node voltage stated twice withholds nothing the evaluation computes: the design is evaluated and
shown, and the wiring check reports both claims of the loop at it. The sheet's own item carries the
problem and the same warning says what was found. The verdict is undetermined, and no range end is
run, since the sheet stands by no design. A block's output that its own gate withholds is withheld in the parent as following from
the block. A script (`runSheet`, `evaluateSheet`) gets the same result as the app. The result
carries the problems the gate found at the sheet's own level as `structure`.

A pass-through column is a quantity of the device: a name the sheet does not define, read where a
device is sized on a table that carries a column of that name, is read from the device's operating
point like any other quantity. It is read under the name the sizing puts the column in scope by:
its own, or `table__<name>` where that name is a constant's, a scalar the sizing writes, or one the
sheet already uses. On a table without the column, the same name is one nothing defines.

A device whose givens read a value that follows from the device itself is on a loop too. That problem
is on the item of the device, and everything else on the loop waits on it. Two problems of the same
kind are refused where they are evaluated, in their own words, and the gate leaves them there: a drain
voltage the givens do not state (the device is not sized, and the report asks for it), and a name a
given or a block's override reads that does not resolve (the device is not sized, or the block is not
evaluated).

## Items, statuses and causes

The result of one evaluation carries a list of [items](terms.md#item) (`items`), and the verdict is
read from that list. The kinds of item are in `ItemKind` in `src/sheet/states.ts`. The sheet is
always the first item, so a sheet that the engine cannot read still has an item for the problem.

Each item has one of three statuses:

- `ok` means that the item has its number, or that the requirement holds.
- `failed` means that the item has exactly one cause, from the closed list below.
- `withheld` means that the item depends on items that failed. It names those items, nearest first,
  and the screen shows it as `not calculated`.

A range end or a checked condition that the engine did not run reads `not run`, with the reason. It has
no item status, because the engine asked it nothing (`NOT_ASKED_NAME` in `src/sheet/describe.ts`).

The causes form a closed list of thirteen (`CAUSES` in `states.ts`). Each cause has a key in the data
and a short name, which is the heading of the item on the screen (`CAUSE_NAMES` in `describe.ts`).
A cause occurs only on the kinds of item that the table gives (`OCCURS_ON`).

| Key | Heading | Items | Meaning |
|-|-|-|-|
| `not-read` | sheet not read | any but part | The engine cannot read the sheet or one entry. Examples are a format that it does not read, a reference that the library does not hold, a field that is not valid and a device with no table. |
| `not-supported` | not supported | part | A part of the circuit has no table and no law here, such as a bipolar transistor of a netlist. Its currents are not known, so each current that only the balance at one of its nodes gives is withheld on it. |
| `not-determined` | design not determined | sheet, value, device, search | The statements do not determine one design, for example a decision is missing or made twice, or the design rests on a value classed `assumed`. A finding of the structure gate or the wiring check also has this cause. So does a length with `prefer` for which no value was found. |
| `outside-table` | outside the table | device | The device is asked for a point that its table does not hold. |
| `cannot-evaluate` | cannot be calculated | any but part | An expression gives no number. For example, it reads a name that nothing defines, has a syntax error, needs a column or a sweep that the table lacks, or gives no finite value. |
| `no-solution` | no solution (proved) | search | The search covered the whole physical range of a node voltage, and the engine showed that no part of it holds a solution. |
| `no-crossing` | no solution found (not proved) | search | The search found no solution, and it did not prove that none exists. |
| `none-in-range` | no solution in the stated range | search | The search read the whole range that the sheet states, or the lengths that the table holds, and found no solution there. |
| `no-point` | no solution found | search | In a circuit with fixed sizes, no values of several node voltages together satisfy Kirchhoff's current law. `direction.shown` in its data says whether this is proved with the error of the tables. `outside` names the transistor that would have to leave its table. See [Node voltages that follow from known sizes](#node-voltages-that-follow-from-known-sizes). |
| `several-points` | several operating points | search | A circuit with fixed sizes has several operating points, and the sheet does not say which one is meant. See [Several operating points](#several-operating-points). |
| `did-not-settle` | did not settle | search | Solved parameters that depend on each other did not settle, for example because they still moved after the fixed number of sweeps. |
| `limit` | did not settle | search | The engine reached its calculation limit, or one search used all the trial values that it may take. |
| `statement-false` | statement is false | search | A `hold` does not hold where the design is sized. It gives no number, or its current balance does not read zero. |
| `outside-range` | outside its range | value, search, device | The value of a choice that the engine finds is outside the values that the designer accepts. Its number stays. `proved` in the data is the bound that the known currents alone put on the value. `node` in the data is for [the voltage of a node](#a-node-voltage-that-follows-from-other-values) that the circuit cannot take. On a device, the values in `typed` contradict each other, because with them `proved` is negative. That is its current in ampere, or its V_DS in volt while its current is known to flow. A sheet in format version 2 never has this cause. |
| `fails` | fails | requirement | A check does not hold. Only a critical check that fails decides the verdict. `tableError` in its data is the error of its margin, where the engine calculated it. |

Two causes share the heading `did not settle`. Their first detail line tells them apart, and the
data keep the two keys, so a script can also tell them apart.

Three causes can make a sheet infeasible where the design is sized. They are `no-solution`, `outside-range`
with `proved` in its data, and `fails` with `currentSource.proved`, for a current source below 0 V. Each of
them can be about the simplified circuit, and `verdict.circuit` then says so
(see [A declared simplification](#a-declared-simplification-simplifications)).
A sheet is non-compliant where a critical check has `fails` at a point with a miss
larger than its `tableError`, or where a search has `no-solution` at a checked point (`verdictOf` and `sheetVerdictOf` in `states.ts`). A sheet
with a mistake in a line is undetermined even where a critical check has `fails`, because the values
are not those of the design in the sheet. An empty value is not a mistake. A search that fails as one member of a set proves
nothing, because the engine kept the other members where they stood.

The verdict also names the advisory requirements that did not decide it, those of blocks included:

- `missed` lists each advisory requirement that fails, with its two sides and its margin in
  `cause.data`. A feasible design can have such a list.
- `notCalculated` lists each advisory requirement that gives no number.

Each list is absent where it would be empty. The verdict of a range end or of a checked condition has
the same two lists. `missedChecks` reads them over several runs, together with the critical checks
that fail. It lists each check once, at the design point if it is missed there, else at the point
where it fails worst. The critical checks come first.

## The width contract

Every quantity the sheet reports describes the **sized** device, not the characterization-width
artifact. When the givens size a device to width `W`, the extensive quantities — `id`, `gm`,
`gds`, the capacitances, the terminal charges, the noise PSDs, `w` — are rescaled from the
characterization width `w0` to `W` (the parallel-composition model: the sized device is `W/w0`
unit devices in parallel), and the derived layer (`av0`, `ft`, `vstar`, input-referred noise, …) is
re-evaluated from those scaled bases. So author math like `gm/(2*pi*cgg)` reads the device you
actually sized.

The one exception: a quantity from an **unknown pass-through column** (a header the importer
did not recognize) is *not* rescaled, because its width law is unknowable — it stays at `w0`.
The characterization width is exposed as `w0`, so if you need to refer such a column to the
sized width you can scale it yourself with `w0/W` (or `W/w0`). Each sized device's report lists
the pass-through columns it read (`passthrough`), so a result says which of its numbers are at
`w0`; the panel shows them beside the noise line.

A pass-through column is read under its lower-cased header, in the sheet's own equations and
checks and in its `provides`, like any quantity of the sized device. It never takes a name the
sheet already uses, and is never overwritten by one: a column named like a param, an equation, a
child's provide, an expression constant (`k`, `q`, `pi`, `eps`) or a scalar the sizing writes
(`w0`, `ceiling`, `feasible`) is read under its **affixed name**, `table__<name>` — the same
double-underscore join a sheet reads a child's quantity by, with the table in the child's place
— and a `sheet-passthrough` warning names it:

    the table's "k" column is read as "table__k": "k" is an expression constant, which keeps its meaning

The sheet's meaning of the name stands, and the column stays readable as `table__k`. A column
whose name collides with nothing keeps its plain name. Constants and the sizing's own scalars
are the engine's names wherever a table is read, so a column named like one of them is
`table__<name>` in a lookup, a sizing report and a chart expression as well; a column named like
a param or an equation is affixed only in the sheet that uses the name. Only where the affixed
name is taken too (a param called `table__k`) is the column left out of scope, and the warning
says so. Each sizing's `passthrough` list, and the panel's "at w0, not scaled" line, give the
names the sheet reads the columns by. A block may not be named `table` (validation refuses it):
its provides would read `table__<name>` too.

## Composition

A sheet composes children through `blocks`. Each child is either a full sheet embedded inline
(`doc`) or a **reference** to a library sheet (`ref` — see [References](#references)), and it
exposes named scalars to the parent through its `provides`.

| Field | Type | Meaning |
|-|-|-|
| `name` | string | The child's handle in the parent (used in the join, below). Must not contain `__`, and may not be `table`: a table column the sheet cannot read under its own name is read as `table__<name>` (see [The width contract](#the-width-contract)). |
| `doc` | object | The embedded child sheet. |
| `ref` | string | A library-sheet id to include by reference (resolved before evaluation). A block needs `doc` or `ref`; carrying **both** is an already-resolved snapshot — the embedded copy wins and the ref remains as provenance. |
| `device` | string, optional | The device the child sizes against; absent ⇒ the child inherits its parent's. What the string must look like depends on who evaluates the sheet — see [Naming a block's device](#naming-a-blocks-device). |
| `params` | object, optional | Overrides of the child's param values, each an expression evaluated in the **parent** scope. |
| `nodes` | object or list, optional | The nodes, in this sheet's namespace, that the child's device sits on (see [Naming the nodes](#naming-the-nodes-nodes)). Format version 2. |
| `ports` | object, optional | How the child's declared ports connect to this sheet's nodes (see [Components, ports and analyses](#components-ports-and-analyses)). Every port a child that states its own wiring declares is mapped here, and the sheet composing such a child states wiring (see [Naming the nodes](#naming-the-nodes-nodes)). Format version 2. |

A child's provided scalars surface in the parent namespace as flat names `name__key` (the
engine has no member access, so `child.key` cannot parse — the join is a `__` separator).
Neither the block `name` nor a provided key may contain `__`, with one exception: a child may
re-export one of *its* children's provides (a name like `s1__Cin`) up the tree, so a deep
quantity can surface at the top. The parent references these joined scalars and writes its own
author math over them. The values that cross a block boundary are scalars; which nodes a child's
device sits on is a separate, checked statement (see [Wiring](#wiring-nodes-levels)). A child
that states its own wiring is connected through its block's `ports` by a sheet that states wiring of its
own; a sheet that states none, or declares `"nodes": "none"`, is refused for composing one.

**What a block can read.** A block is not calculated as a whole. Each quantity in it takes its own place
in the order of the calculation:

- A parent can reference a child's provides anywhere, also in its own `givens` (e.g. a cascode device
  carrying the input pair's `cs__id`).
- A child's param override can reference what any other block provides, whichever of the two the file
  lists first, and a quantity of the parent's own device.

**Fail-closed overrides.** A param override is the parent explicitly supplying a value, so one
that does not resolve to a finite number is an error (it does not fall back to the child's
default — that would size a different design than authored). The items of a child
count in the verdict of the parent, so a parent is feasible only where every child is. The warnings
of a child roll up attributed to its block. Composition is depth-capped at 8.

### A block of one transistor

A block often embeds a small sheet that sizes one transistor and does nothing else. The engine reads
such a block as one transistor of the parent. Each given of the small sheet becomes a statement in the
names of the parent. In this block, the engine reads the current as `I_tail/2` and the drain-source
voltage as `V_out - V_tail`:

```json
{
  "name": "in",
  "doc": {
    "title": "Input device",
    "polarity": "n",
    "params": [
      { "name": "Ix", "value": 1e-5 },
      { "name": "vx", "value": 0.6 }
    ],
    "givens": { "L": "5e-7", "id": "Ix", "gm_id": "12", "vds": "vx" },
    "equations": [],
    "checks": [],
    "provides": ["gm", "vgs"]
  },
  "params": { "Ix": "I_tail/2", "vx": "V_out - V_tail" }
}
```

The result still reports the transistor as the block `in`, and the parent still reads `in__gm`. The
small sheet needs no check that `gm/ID` is at or below `ceiling`. The engine does not size a
transistor above the largest `gm/ID` of its table, and it says so. If the small sheet has this check,
the engine leaves it out of the result.

These blocks stay sheets of their own, and every check in them is reported:

- The small sheet has equations, blocks, other checks or wiring of its own.
- The engine searches for one of its params, picks it from a range or holds it in a corner check.
- One of its givens reads a quantity of its own table or transistor, such as `T`, `UT`, `w` or `gm`.
- The parent does not set one of its params, and that param has no number of its own.

### The finger width

A transistor is drawn as a number of equal fingers, and the tool sizes it on a table of a transistor
with fingers of that width. A device can have tables of several finger widths (see
[Several finger widths](mostab-format.md#several-finger-widths)). The rules are the same for each
transistor:

- Where all the tables of its device have one finger width, the transistor reads those.
- Where there are several, the finger width of the transistor selects one of them. A transistor without
  one is not sized, and the message names the finger widths that are loaded. The same holds for a finger
  width that is not loaded.

The tool never reads the table of a near finger width, and it calculates nothing between two of them.
So a sweep of a finger width takes the loaded ones only, and a finger width has no sensitivity.

Two warnings are about the fingers. The first one is about transistors that are narrower than one
finger of their table, because the table then describes wider transistors. For each table it names
three of them at most and counts the rest. The second one names two transistors that are drawn to match
and have different finger widths. The ratio of their currents is then not the ratio of their widths.

A sheet that you make from a SPICE netlist takes the finger width of the tables that describe the
transistor. For example, `W=8u nf=2` has fingers of 4 µm. The sheet gets the nearest finger width of
the loaded tables, if it is within 20 % of 4 µm. It also gets it if no other number of fingers is
nearer to it: one finger of 1.4 µm is read on tables for 1 µm. In all other cases, the sheet states no
finger width, and a warning names the model with both widths. Without tables, the sheet gets the finger
width of the netlist.

### Naming a block's device

A block's `device` is looked up when the sheet is evaluated, by whoever evaluates it, and the two
places a sheet runs read the string differently.

**From a script**, `runSheet` and the sweeps take a resolver, `(id) => DeviceTable | undefined`,
and the string is whatever key that resolver answers to: `"pmos"`, a file name, anything (see the
README's *Scripting the core*).

**In the app**, the string must name a device that is loaded, in one of two forms:

- **`family:` followed by the device's identity** — what the app writes when you pick a device
  from a block's menu, and the form to write by hand. The identity is a JSON array of the
  table's process namespace, device name and polarity: the `# pdk:` and `# device:` headers
  trimmed and lower-cased (`""` for a table that declares no `pdk`), and `"n"`, `"p"`, or
  `"unknown"` for a table that declares no polarity. It is matched as text, so write it exactly
  as `JSON.stringify` would — no spaces:

  ```json
  { "name": "ld2", "ref": "multistage/stage2-current-source-load",
    "device": "family:[\"sky130a\",\"pch\",\"p\"]" }
  ```

  This names the device at every corner and temperature loaded for it, so the block follows the
  condition the sheet is asked at.
- **A loaded table's own id** — the form documents saved by earlier versions of the app carry.
  It is still read, and shown as *stored by table*, but it includes a hash of the table's
  contents, so it is not something to write by hand.

Any other string — a free key such as `"pmos"` that runs from a script — names nothing the app
knows. A block whose device is not loaded, has no table at the condition the design is sized at, has
two tables that claim that condition, or has tables that do not sweep the same axes, is not
sized. Neither is one without a finger width whose device has tables of several
([The finger width](#the-finger-width)). The engine sizes the rest of the design, withholds that
block and everything that reads it, and says in the verdict which device it is, the blocks sized on it
and the one fix (load its table, remove one of the two tables, or load tables that sweep the same
axes) — the same verdict
`runSheet` gives with the projecting resolver. Where a table is missing, the app leads with the
device to load and the blocks sized on it, and runs the sheet again once that table is loaded. A
condition the design is only checked at is not run at all while one of its devices gives no table
there. The sheet's own device is treated the same way where more than one of its tables claims
the condition the design is sized at, or its tables do not sweep the same axes: the verdict names
the device, says "this sheet is sized on it", and gives the fix. A sheet asked to size at a
condition its own device has no table at is not run. The block's
menu, where it has one (below), shows the binding as *(not loaded)*. Picking a device from the
menu rewrites the binding in the `family:` form.

**A block that declares its channel type.** A block whose sheet states `"polarity": "p"` (or
`"n"`), that names no device, and that would inherit a table of the other type, is not sized on
that table. Where the caller says which devices are loaded — the app does, for the process of the
sheet's own device; a script does by giving its resolver `byPolarity` — the block is bound for the
run to the one loaded device of its type, and the result says so (a `sheet-polarity-bound` note;
in the app, the block's device menu reads "the one p-channel device"). Where none of its type is
loaded the block is withheld and the verdict asks for a table of that type ("Load a p-channel
table."); where several are, it is withheld and the verdict names them ("Bind them to one of:
…"), and the app offers each as a one-click binding. A binding written in the sheet is never
replaced. A caller that does not say which devices are loaded keeps the older behaviour: the
block is sized on the table it inherits, with a warning naming it.

**Which blocks the menu can rebind.** Every block whose entry is part of the open sheet has a
device menu, at any depth, including a block nested inside another embedded block. Left unset, a
block inherits its parent's device: the active device for a block on the sheet itself, the
enclosing block's device for one nested inside another — so rebinding a block moves every
descendant that names no device of its own. Where the inherited table declares a polarity and the
block's sheet states the other one (or states none, and is read as `n`), the result carries a
warning naming the block: it is being sized on the other kind of device until it is bound to one
of its own. A block **inside a by-reference child** belongs to the
library sheet that child points at, like the rest of that sheet's internals, and has no menu: to
rebind it, detach the reference (the referenced block itself can always be rebound, because its
binding is part of the sheet that includes it).

**The tables inside a block of a sheet in format version 3.** The entry of a block can name the table of
any transistor inside it, and the sheet of the block stays unchanged. `device` gives the table of each
transistor that names none. `devices` gives the table of single transistors, by the path from the block to
each one:

```json
{ "name": "bias", "ref": "bias", "device": "nch", "devices": { "ref": "nch_lvt", "X.out": "nch_hv" } }
```

`X.out` is the transistor `out` in the block `X` of this block. A path that ends at a block, such as
`X`, does what `device` does in the entry of that block. Where several entries name a table for one
transistor, the outermost entry wins, and a transistor named by its own path wins over its block. Two blocks
with the same `ref` can have different tables, because each table belongs to the entry that names it. A
part that is a second placement of another one (`placed`) has the table of the first, so the path has
to name the first. A path that leads to nothing is a finding of the sheet.

### References

Instead of embedding a child, a block may point at a sheet in the [library](terms.md#library).
You import a sheet as a `.json` file through the same control as a CSV table. Imported sheets
persist across reloads and appear in the picker under *My library*:

```json
{ "name": "ld2", "ref": "multistage/stage2-current-source-load",
  "params": { "Wx": "K2*bias__W", "vgsx": "bias__vgs", "Lx": "L_tail", "vx": "V_out2" },
  "ports": { "out": "out", "vb": "vbn" } }
```

Here the two-stage Miller OTA composes its second-stage load as a mirror output of its bias
diode: the load takes the reference's width times the ratio `K2` and the reference's
gate-source voltage, its gate port sits on the reference's gate node `vbn`, and the current it
delivers at the output voltage sets the second stage's current.

A sheet's id is its bare filename (no `.json`). That is unambiguous exactly as long as the
name is unique across the library — on a collision, qualify it with its folder
(`multistage/stage2-current-source-load`; imported sheets live under `user/`). Sheets meant to
be shared should use the qualified form, which stays valid no matter what is loaded next to
them. Resolution is **fail-closed**: a ref that matches nothing, a bare name that has become
ambiguous, or a circular reference is an error naming the problem. The block is then not evaluated,
and the verdict of the sheet is undetermined.

References resolve **live**, before every evaluation: edit the library sheet and every design
referencing it re-sizes accordingly. The parent's `params` overrides are the customization
channel — a referenced block's internals belong to the library sheet, so the app shows them
read-only (the *detach* control swaps the reference for an embedded copy when you need local
edits). Two export shapes cover sharing: *as-authored* keeps refs (ship it alongside the
sheets it names), and *flattened* inlines every reference — a self-contained document, frozen
against later library edits, for a signed-off design.

### Signed-table sign parameters

A child that may bind against a **signed-convention PMOS table** (negative vgs/vds axes)
conventionally takes a companion parameter named **`<child>_sign`** (e.g. `ld_sign` for a
child named `ld`): `+1` for an N-style axis, `-1` for a signed-PMOS axis, used by the
child's `vds` override expression. The name is a convention, not an enforced contract —
but the app's sheet panel recognizes exactly this `<child>_sign` pattern and hints when
the bound table's recorded polarity (or a fully non-positive vgs axis) says the sign is
still wrong. A few library sheets instead share one global sign param (e.g. `p_sign`)
across several same-polarity children; those get no per-child hint, so prefer the
per-child form when authoring. In format version 2, mark such a param `"convention": "axis-sign"`:
the wiring check then reads it as the table's axis direction where it multiplies a whole bias
axis, and holds its value to the table each device using it is sized on (see
[What the check reports](#what-the-check-reports)).

### Port contracts

A library sheet declares its interface the way a datasheet does: the small-signal quantities
a neighboring stage would need are ordinary equations with reserved names, and the sheet's
top-level `provides` lists them. There is no schema field and no engine machinery — the
contract is a naming convention plus the declaration.

- **`Rout`** — the output resistance at the sheet's output node, written as the inverse of
  the very denominator the sheet's own gain equation uses, so the output node has exactly one
  definition (a one-stage sheet's `Av` is a transconductance times `Rout`; in a two-stage
  sheet `Rout` is the output stage's node and `Av2` is the equation that reads through it).
- **`Rin`** — the input resistance, only where the input is genuinely low-impedance (a
  common-gate stage). A gate input gets no `Rin`.
- **`cgg_in`** — the capacitance a driver sees, per input terminal, taken as the input
  device's total gate capacitance. An estimate that says so in its note, and which way it
  errs depends on the stage: on an inverting stage the Miller term needs the gate–drain
  fraction these tables do not carry, so the number is a lower bound; where the source
  follows the gate (a follower's bootstrapped input) it is instead an over-estimate. Each
  sheet's note states its direction — and `cgg_in` never appears in a critical check.
- **`Ron`** — a switch's on-resistance, where that is the interface.
- **`I_q`** — the quiescent supply current as the sheet's own equations model the topology, which
  is the datasheet line one design is compared against another by. Estimate-grade like
  `cgg_in`: the note says which branches are counted (and, where the realization could differ
  — a pseudo-differential copy, a common mode that shuts one pair off — which reading it is),
  and it never appears in a check. A sheet whose supply current is the designer's choice rather
  than a consequence publishes that PARAMETER under the name instead of adding an equation; the
  quantity has one definition either way.

Loading expectations follow one rule: **state the claim on a quantity the sheet actually
owns.** A sheet that models its load (a drain resistor, a `gds_load_est`) already folds
loading into its gain arithmetic — the arithmetic is the contract, and no extra check is
added. A buffer whose approximation depends on a load regime writes an advisory requirement on its own
load parameter (the source follower's `R_L >= 10*Rout`; ten-to-one keeps the loaded gain
within about ten percent of intrinsic — a convention, not physics). A sheet that models no
resistive load says so in its `Rout` note ("The gain assumes a capacitive load"). It gets no
load parameter with a very large default, because a check against such a default always passes and
tells the designer nothing. The cross-stage check belongs to the **composing parent**, which is the
only place that sees both sides of a port: the interstage pole `1/(2*pi*s1__Rout*s2__cgg_in)` is one
author-written equation away, and `s2__Rin >= 10*s1__Rout` one advisory requirement.

The `sheet-provide-coverage` warning polices both directions of the contract. Upward, every
`child__key` an expression reads must appear in that child's `provides` — a missing
entry degrades at runtime exactly like absent data, so the validator names the slip
statically, and a prefix naming no child at all is reported as the typo it is. A
reference-only child is skipped (its provides are unknown until resolution, and the
resolved document is validated again). Downward, a `provides` key on any block without its
own `givens` — the top level or an embedded child alike — must name a param or an equation of that
block; a block with `givens` is instead taken at its word, because a sized device publishes every
table quantity including pass-through columns no table-independent check can enumerate.
Re-export keys carry the `__` separator and are ruled on where the parent declares the block
instead.

## Wiring (`nodes`, `levels`)

The givens state each device's own operating point — the drain and body voltages it is sized at
— and nothing about which node each terminal sits on. So a sheet can size two devices on one gate
node at two different gate voltages, write an inverter whose two gate voltages do not add up to
the supply, or let one drawn device stand for two that sit at different drain voltages, with
every check green. A sheet in format version 2 names its wiring: which node each terminal of each
sized device sits on, and which node voltages the sheet holds. The engine then calculates each device
at the voltages of its nodes. After the sizing it checks that everything else the sheet states about
those nodes agrees with them, and that the currents at each node balance.

The wiring is a **netlist of identities**. A node's name says which terminals share it; a node's
voltage is never written beside it. Node voltages are *imposed* (supplies, references, inputs, a bias
the application applies — listed in `levels`) or *derived* from the devices on the node (see
[How a node gets its voltage](#how-a-node-gets-its-voltage)). A solved parameter that is a node voltage
is also searched over the range the wiring puts the node in, where its own `min` and `max` hold no root
the circuit allows (see
[The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)).

### The format version (`formatVersion`)

| `formatVersion` | read as |
|-|-|
| absent | the earlier format. It is read, but it can name no nodes, so a sized device in it is refused with the migration message (see [Every sheet names its wiring](#every-sheet-names-its-wiring)); a diode is `diode: true`; every key of format 2 is refused by name, with the fix — add `"formatVersion": 2`; and `wiring` is not read |
| `2` | the format with a netlist: `nodes`, `levels`, `elements`, `ports`, `analyses`, `feedback`, and a param's `convention` |
| any other value | a format this app does not read. Importing it is refused — the document, or a sheet with a child embedded in that format — with a message naming its version, the versions this app reads, and the block of a child. A copy already stored is kept exactly as it was stored — not rebuilt key by key, which would drop what the newer format added — and opens with that message, not evaluated |

The version belongs to a document. An embedded child states its own, and one that states none is
read in the earlier format — so a library sheet written before the netlist composes into a new
sheet unchanged, its device connected by the `nodes` of the block that composes it.

A key of format version 2 is read only in a document of format version 2. In a document with no
version, where validation refuses it, nothing reads it: its device is not sized as a diode by its
nodes, its `levels` hold nothing, and its wiring check does not run — the report says the document's
wiring keys were not read (`not-evaluated`). A block's `nodes` and `ports` belong to the document
that composes the block, and are read where that document is in format version 2.

A block's `wiring` — the gate and source declaration documents carried before the netlist — is read
by no format. A block that still carries one is refused in either format, by name, with the
migration: the nodes a block's device sits on are its `nodes` in format version 2. A loader that
rebuilds a document keeps a block's `wiring` as stored rather than dropping it, so a restored copy
opens with that message and an import that carries one is refused saying what to write instead.

### Naming the nodes (`nodes`)

A [placement](terms.md#placement) names the four nodes of a device: drain `d`, gate `g`, source `s`
and body `b`.

```json
"nodes": { "d": "out", "g": "in", "s": "gnd", "b": "gnd" }
```

On a sheet that sizes a device, `nodes` names the nodes of that sheet's own device. A child that
does not state its own wiring — a single device, typically — is connected by the block that composes
it, in the parent's namespace; the parent is the one that knows what it connected the child to:

```json
{ "name": "p", "doc": { }, "params": { }, "nodes": { "d": "out", "g": "in", "s": "vdd", "b": "vdd" } }
```

A child that **states its own wiring** — its own `nodes`, `levels`, components, or blocks it
connects — declares the nodes a parent may connect in `ports`, and the parent connects it through
the block's `ports` map, every declared port to one of its own nodes or to `null` for one left
open:

```json
{ "name": "ld2", "ref": "multistage/stage2-current-source-load",
  "params": { "Wx": "K2*bias__W", "vgsx": "bias__vgs", "vx": "V_out2" },
  "ports": { "out": "out", "vb": "vbn" } }
```

The load takes the bias reference's width times the ratio and its gate-source voltage, so it is
a mirror output of that reference, and the current it delivers sets the second stage's current.
The child's wiring then joins the parent's check as one netlist: a mapped port **is** the parent
node it is mapped to, so the child's devices meet the parent's there — the load's gate on the
reference's gate node `vbn` — and every other node of the child is its own, spelt `ld2__w` (a
port mapped to `null` is `ld2__vb`, connected to nothing in the parent). `gnd` is the same node
everywhere. A child's `levels` hold the nodes they name — through the map, a parent's — and a
parent's override of a child param is read where the parent writes it. The child runs no check
of its own; only the top of a tree runs one, and it covers every child that states its own wiring. A block
carries `nodes` or `ports`, never both.

**A sheet that composes a child with its own wiring states wiring itself** and maps every port the
child declares. For a sheet whose only wiring is that connection, an empty map, `{}`, connects a
child that declares no ports. A sheet that states no
wiring — one made only of blocks, with no device, imposed voltages or block wiring of its own — or that
declares `"nodes": "none"` is refused when it composes such a child: the child's ports would be
connected to nothing, and `"none"` would be false of a sheet that contains a circuit. The refusal
names the block and the ports left unmapped:

    block "ld2": the child states wiring and this sheet states none, so the child's wiring would be checked against nothing — a child's wiring is checked as part of its parent's: connect it through the block's ports, mapping its ports "out", "vb" to nodes here (or to null for one left open)

A child composed by reference is judged once the reference is resolved: `runSheet` and the
condition runs validate the resolved document, so the refusal reaches every run, while
validating the unresolved document alone cannot see the child and says nothing about it.

- A node is an identifier — letters, digits and `_`, without the `__` that joins a child's names to
  its block. `gnd` is the reference at 0 V; every other node is an ordinary name.
- **The gate on the drain node is a diode connection.** `g == d` reads the device's table along its
  vds = vgs diagonal before sizing, exactly as `diode: true` does, and adds no constraint of its
  own. A sheet need not say `diode: true` as well; one that does must agree with its nodes, and
  `diode: false` beside `g == d`, `diode: true` beside a gate on another node, and a stated `vds`
  beside `g == d` are each refused.
- **The gate on the source node** holds vgs at 0 — a device that is off. It is a real constraint,
  not a missing one, and is warned about as an accidental short unless the placement says
  `"intent": "off"`.
- **The drain on the source node** makes the device a capacitor from its gate to its other terminals.
  Write `"region": "none"`, a `W`, a `vgs` and `"vds": "0"` in its givens. The drain current is zero
  because of the connection, so the node currents and the proof of one operating point leave the device
  out. The table gives its capacitances at `vds` = 0, at the `vgs` and `vsb` of its nodes. A declared
  simplification does not change how it is read. Without these givens, the connection is a short, and it
  is refused.
- **A node joins two terminals or more**, or has an imposed voltage in `levels`, or is a port. A node one terminal
  names is refused: a misspelt name is the usual cause.
- **A node only gates touch** draws no current and nothing on the sheet sets its voltage — the check
  would read it off one gate's `vgs` and call it clean. It is warned about unless its voltage is imposed or it is a
  port: hold it, make it a port, or connect the device that drives it (a diode, a bias device).

A **list of placements** places one sizing several times — the two halves of a balanced pair
written once. One sizing is one operating point, so a list may not mix diode-connected and other
placements, and after the check every placement must sit at the same gate, drain and body voltage
within 10 mV. A list whose placements sit at different voltages is raised; one with a placement on
a node that has no trusted voltage is recorded as not shown to share a point — the loop that left the
node untrusted is what is raised, and an `info` line says that the placements were not compared. A mirror's
reference and output differ in drain voltage: they are two blocks, tied by `W: "K*ref__W"` and
`vgs: "ref__vgs"`.

A sheet that is not a circuit — an abstract budget, a block-level estimate — says so with
`"nodes": "none"`. It carries no wiring at all: no `levels`, `elements` or `analyses`, and no
block `nodes`.

### Voltages the sheet imposes (`levels`)

```json
"levels": { "vdd": "VDD", "in": "CM_dc", "vbn": "V_a + casc_n__vgs" }
```

An imposed voltage is a node voltage that the designer states. Its expression reads only numbers and
params classed `independent`, and its dependencies cross nothing — no device quantity, no equation,
no solved relation. Each way an imposed voltage can fail that is refused by name:

| the imposed voltage reads | result |
|-|-|
| a number, or params classed `independent` | imposed |
| a param the engine solves (`V_tail` under a design constraint) | refused — what a solve sets is derived |
| a param classed `assumed` | refused — a typed guess held fixed becomes a fact |
| a param with no class | refused — say whether it is independent |
| a param a parent overrides from a device's quantity (`bias: "earlier__vgs"`) | refused — a voltage derived from a device is never imposed, however the path ends |
| an equation | refused |
| the node under a gate a `hold` re-solves (`V_a`) | refused — that node is derived; impose the gate's node instead |
| exactly the `hold` expression of such a node (`V_a + casc_n__vgs`) | imposed: the gate's node, at the ideal bias the hold keeps fixed |

The last row is what `hold` already does (see [A node under a gate](#a-node-under-a-gate-hold)):
in a corner check, the gate is kept at the value its hold expression took at the design
point and the node under it is re-solved. Written as the hold itself, the gate's node has an
ideal bias derived at the design point; the node under it stays derived. It imposes only a gate node of
the device whose `vgs` the hold reads — `"vbn": "V_a + casc_n__vgs"` where `casc_n`'s gate is on
`vbn`, or each gate node of a pair placed twice on the node — and is refused on any other node. A hold that balances two currents imposes no node. `gnd`
is 0 and is not listed.

### How a node gets its voltage

Each node of the netlist has one voltage. The `vds`, `vgs` and `vsb` of each device are differences of
these voltages, and the engine reads the table of the device at them.

Every voltage that the sheet writes is a statement about two nodes. An imposed voltage or a voltage
source holds a node. A `vds`, `vgs` or `vsb` in the givens puts a terminal above or below the source.
Where the givens leave out `vgs`, the statement is the gate-source voltage that the sizing gives. Where
they leave out `vsb`, it is a body at the voltage of its source.

One statement gives each node its voltage, from a node that already has one. The engine takes the
statements in this order, which is the order that a designer uses:

1. ground;
2. an imposed voltage, or a voltage source;
3. Kirchhoff's current law, which [gives a current](#how-a-device-gets-its-current), and Ohm's law, which
   then gives the node at the other end of a resistor;
4. a statement that puts the node at the value of one parameter, such as `V_tail`, where no other node is
   at that parameter;
5. the gate-source voltage that the sizing gives a device, which puts its source below or above its gate;
6. a current that the givens state from values of the sheet;
7. a current that the givens copy from another device;
8. any other voltage that the givens state;
9. a body at the voltage of its source, where the givens state no `vsb`.

Within one step, the engine first takes the statement that reads the fewest quantities. The next rule is
the fewest statements between the node and the imposed one. The names of the nodes and the devices
decide the rest, so the order of the file changes nothing. A statement that needs the node itself gives
it only where no other statement can, as where an imposed voltage reads the width of a device on that
node. The result then says that the values on the loop depend on one another.

A statement that gives no node is left over. The wiring check compares it once with its two nodes. Where
a typed voltage does not agree with them, the sizes are the ones at the node voltages. Where the
gate-source voltage that the sizing gives does not agree, the sizes do not belong to one circuit. The
check says which of the two it found. It also names a device with a statement that gives no number. A
body at the voltage of its source is no statement of the sheet, so the check does not compare it.

Two kinds of device keep the voltages that their givens state. One is a device whose table does not show
which way its voltages run, such as a p-channel device on a table with `vgs` of both signs. The other is
a device of a netlist that validation refuses. On the simplified circuit, a `vds` that a
[declared simplification](#a-declared-simplification-simplifications) types replaces the difference of
the nodes.

### How a device gets its current

The currents into a node add up to zero. Where all currents of a node but one are known, Kirchhoff's
current law gives the last one. The engine uses it for the drain current of each device and for the
current of each resistor, and it reads the netlist for this. It uses the law at each node that no source
holds. An imposed voltage holds its node, because the ideal source there takes any current. At a port
where the devices of the sheet can't both bring and take current, a circuit outside the sheet does, so
the law gives nothing there. It gives nothing either at a port that a
[feedback loop](#feedback-outside-the-sheet-feedback) drives, because the loop takes any current.
A voltage source carries what its two nodes need, so these two nodes balance together.

Widths that the sheet ties together say how a current divides. For example, the load `ld` of the 5T OTA
has the width `ldr__W`. The currents of `ld` and `ldr` then have the ratio of their current densities,
which the table gives at the bias point of each. So the law divides the tail current between the two
halves of the pair, and nothing searches for the split. Two devices with one width and known currents
also have the ratio of these currents between their current densities. This places the second device of
the pair, at any tail current.

The `id` in the givens gives a current only where neither the law nor a width does. Where the law does, the device
carries the current from the law, and the wiring check compares the `id` with it once. For example, a load states `"id": "1.05*in__id"` and shares its
drain node with `in` alone. The load carries the current of `in`, and a warning gives both currents and
the difference of 5 %.

All currents come before the typed voltages in the order of the statements, so a resistor in series with
a device has its voltage drop. For example, you put 1 kΩ between the output and the drain of `in`, and its
`vds` still reads `V_out - V_tail`. The device then sits below the output by the drop. The wiring check
compares the `vds` with that voltage. Sometimes the sheet puts both ends of a resistor at one voltage. The
resistor then gets its current from the law, and the wiring check names it with its voltage drop.

Sometimes only such an `id` reads a solved parameter, and the relation of the parameter states the
balance of a node once more. The relation then holds at every value of the parameter, so there is nothing
to search. The engine calculates the parameter from the `id`, after the current of the device. In the beta multiplier, `m1` states
`mpd__id*(1 + mir_err)`. The gate node gives `m1` the current of the mirror output `mpm`, so `mir_err` is
the error of that current against `mpd__id`.

A device that is placed several times has one current. The tail node of a matched pair then gives each
half its share.

### What the check reports

The statements that give no node are the ones to check, because Kirchhoff's voltage law says that all
statements must agree around every loop. The check reports how far each loop misses. It never solves for
a value that would make a loop close.

- **Blocks and loops.** Each statement left over closes one loop, with the statements that give its two
  nodes. The loop has a [residual](terms.md#residual). Loops that share a statement form a block.
- **Closes, or does not.** A block closes when every residual is within 10 mV (the loop-closure
  tolerance, see [Solver settings](#solver-settings)) — the resolution bias plans are written to.
  Its [closure error](terms.md#closure-error) is the largest misfit of a loop in this canonical
  basis. It is not an uncertainty
  on any node voltage. A path through several loops can add their misfits, so inside a block that
  closes, a voltage read along another path can differ by more than 10 mV; each derived voltage is
  reported
  with the relations it was derived along.
- **Node voltages.** A node with an imposed voltage is always reported at its imposed voltage. Every
  other node is reported with the statements that give its voltage. Where one of them is on a block that
  does not close, the node is [tainted](terms.md#tainted-node) and its report gives no value. A group of nodes that no node with an imposed voltage reaches is a
  [floating](terms.md#floating-node) group.
- **Currents.** At every node a drain or source terminal sits on, the check sums the currents
  flowing into the node — an n device draws its current in at the drain and returns it at the
  source, a p device the other way, and a resistor or source as below — and reports the signed
  sum. At a node nothing holds, a sum past 0.1 % of the largest current there (the current-balance
  tolerance; below it is what a read between table points cannot resolve) is raised.
- **Stated currents.** Where the givens state an `id` that [Kirchhoff's current law gives
  already](#how-a-device-gets-its-current), the check compares the two. The warning names the device and
  the node, and it gives both currents. The limit is the current-balance tolerance, as a fraction of the
  current from the law. For example, a sheet draws one input transistor of a pair, and its `id` states half
  the tail current. The law gives it the whole tail current, because no device draws the other half.
- **A current with nowhere to go.** Sometimes all currents at a node nothing holds flow into it, or all
  flow out of it. No value can balance such a node, so this is an error and the verdict is undetermined.
  The result names the node and its devices. An example is an OTA with the drain of one input transistor
  on the wrong node. Nodes that a resistor or a voltage source joins count as one node here.
- **Currents at an imposed voltage.** At a node with an imposed voltage the sum is what the ideal source that imposes it supplies. Where currents arrive
  and leave — an output the application holds — a sum past 0.1 % is raised as "an ideal source
  supplies X A": the devices do not agree on the current there, and holding the node hides it.
  Where every current flows the same way — a supply rail, ground — the sum is the supply current,
  reported and not raised. A port of the sheet the check runs on is not summed; its other end is
  outside.
- **Constraints, counted by rank.** Each loop is also an equation over params and device
  quantities. An equation that reduces to zero (two relations saying the same thing, as a diode's
  gate and drain relations do, or a mirror given its reference's `vgs`) is an identity and is
  dropped. One that merely holds at this design point is kept and reported as satisfied: it holds
  because something makes it hold — a solve, a tuned value — and may stop. Two counts are reported
  and never merged: **proven**, the rank of the equations that are linear in params and device
  quantities, and **bound**, the rank of them all. "Over-determined by K" is stated only from the
  proven count; where bound exceeds it, the terms the count could not read are named. Each
  constraint is resolved by giving a device on a shared gate node the other's `vgs`, by solving the
  node with a `designConstraint` or `solveFor`, or by keeping it as an explicit check.
- **Signs.** A p device's voltages on a table in N-style convention are magnitudes, and the check
  maps them to physical differences through the device's polarity and the table's axis direction.
  A param that multiplies a whole bias axis to follow the table's convention (`p_sign*(VDD -
  V_out)`) is read as the axis direction only where it is declared `"convention": "axis-sign"`; its
  value must then be exactly +1 or -1, must equal the axis direction of every table a device using
  it is sized on, and must appear in a bias-axis expression. An undeclared param that happens to
  equal 1 is never read as one. A declared selector is held to its table wherever it is read — on a
  sheet that declares `"nodes": "none"` too, and through a block whose device its parent reads. The
  body's direction is read from the table's own vsb axis: where
  it holds no negative value it is a magnitude — the body above the source for a p device, below it
  for an n one — whatever the gate and drain axes do (a signed p export can store vgs and vds
  negative and vsb positive); a vsb axis with negative values follows the gate axis.

Each loop that does not close, each floating group (one that reaches a port is connected outside
and is not raised), each relation the check could not form (a device that did not size), each
current imbalance and each placement list at different voltages is a `sheet-nodes` **warning**. For a
failing loop, the warning gives both voltages that the loop states, the statements that each one was
read along, the difference and the limit. Voltages and currents are quoted with an SI prefix (`397.4 mV`, `10 µA`). A warning never changes feasibility, and nothing is repaired: which of the two statements
is not the circuit is the author's to say. The problems with the netlist itself — a misspelt node,
a short, a node voltage that may not be imposed, a flag the nodes contradict, a selector the table
contradicts, a current with nowhere to go — are errors.

The result carries the check as `nodes`: `state` (`checked-clean`, `checked-with-findings`,
`not-applicable` for `"nodes": "none"`, or `not-evaluated`, below), every derived node voltage with
its path, the tainted and floating nodes, each block that did not close with its residuals, the rank
counts and their constraints, every current sum (at a node with an imposed voltage where every current flows one way, with the current its source
delivers as `delivered`),
and the placement verdicts. A composed child whose
wiring joins its parent's is covered by the parent's report; one that runs its own check (its parent
names no wiring) carries it on its block's report. Each range end's report carries its own run's
check the same way.

**The check runs once, on the settled design, and only where the sizing stood.** Every sheet's
wiring in a composed tree — a child that runs its own check included — is read once the whole tree
has settled, never at a solver's intermediate probe. And the check reads a sized design, so where a
point has none it does not run: a run that did not stand (a solve that did not land, a device that
did not size, a device read beyond its table), or a range end or another process condition whose
corner check read a device beyond its table or did not complete (see [The operating range](#the-operating-range-operatingrange)) —
the same reason a block that did not size is skipped. Its report, and the report of every child in
the tree that would have run its own check, is `not-evaluated`, with no node voltages and no findings:
neither clean nor with findings, and nothing it would have read is reported as a wiring problem. A
design sized under an assumed node voltage was sized: it is checked, although its verdict is
undetermined and no range end is calculated.

### Components, ports and analyses

A component other than a transistor — a resistor, capacitor or ideal source — is listed in
`elements` and sits between two nodes:

```json
"elements": [{ "name": "Iref", "kind": "I", "between": ["vdd", "bias_d"], "value": "I_tail" }]
```

`name` is an identifier, unique in the sheet; `kind` is `R`, `C`, `I` or `V`; `between` is
`[from, to]`; `value` is a number or an expression. One convention covers every kind:

- **Current flows from `between[0]` to `between[1]` inside the component** — it leaves the `from`
  node and arrives at the `to` node. So the source above takes `I_tail` out of the supply and
  delivers it into the diode's drain — the shape a programmed reference current is drawn in, which
  balances the diode's drain current at `bias_d`. A negative value is a current the other way.
- **Voltage is read from `between[0]` to `between[1]`**: a `V` source states V(from) − V(to) =
  value. A floating battery — a level shift between two nodes, neither of them imposed — is a `V`
  source between them, written with `from` on the higher node for a positive value: `"between":
  ["vg_p", "vg_n"], "value": "V_shift"` states that `vg_p` sits `V_shift` above `vg_n`.

How each kind is counted:

| kind | in the check |
|-|-|
| `I` | an ideal current source: its value, signed by the convention above — taken out of the `from` node's sum and added to the `to` node's |
| `V` | a relation like a placement's, V(from) − V(to) = value, in the loops; a loop through it that does not close is reported like any other. Its current is whatever the circuit needs, so the sums at its two nodes are what it supplies: reported, and never raised as an imbalance |
| `R` | its current flows from `from` to `to`. Where [Kirchhoff's current law](#how-a-device-gets-its-current) gives the current, Ohm's law gives the voltage of one end from the other. Elsewhere the current is (V(from) − V(to)) / R, where the check gives both ends a trusted voltage (one derived through blocks that close); otherwise its current is unknown, its nodes are not summed, and a note says so. In series with a capacitor, it carries no current and its two ends have one voltage. R > 0 |
| `C` | nothing at DC. C ≥ 0 |

The value of a resistor or a source, written as an expression, may read params classed `independent`
or `assumed` and equations of them, never a device quantity, a solved relation or an analysis. A
capacitor carries no DC current, so its value changes no node voltage and no current. Its value may
read any param, equation or device quantity of the sheet, such as `CL + in__cgg`. It is refused where
it reads a name that nothing on the sheet defines, or an analysis.

A value that is infinite or not a number, such as `1/k` with `k` = 0, is an error that names the
component. The verdict is then undetermined, because the circuit is not the one that the sheet describes.

A resistor in series with a capacitor carries no DC current either, so its value may read the same
results as the value of a capacitor. A nulling resistor `1/gm2` in series with a compensation
capacitor is an example:

```json
"elements": [
  { "name": "Rz", "kind": "R", "between": ["o1", "z"], "value": "Rz" },
  { "name": "Cc", "kind": "C", "between": ["z", "out"], "value": "Cc" }
]
```

The check reads this from the wiring. One end of the resistor, here `z`, is on a node where every
other component is a capacitor. That node is not a port, has no imposed voltage, and touches no
transistor and no block. Every other resistor follows the rule for resistors and sources.

`ports` are the nodes a parent may connect (see [Naming the nodes](#naming-the-nodes-nodes)): a port
is never reported as floating, and a port of the sheet the check runs on is not summed. `analyses`
(small-signal gain, impedance and noise asked for by name) are accepted and shape-checked, and not
yet evaluated.

### Feedback outside the sheet (`feedback`)

A node whose voltage the sheet imposes may be held there by negative feedback the application closes around the sheet,
not by a source: an amplifier's output drawn at rest. `feedback` says so, mapping each such imposed
node to the port that loop drives:

```json
"levels": { "vdd": "VDD", "out": "V_out_dc" },
"ports": ["vinp", "vinn"],
"feedback": { "out": "vinn" }
```

The 5T OTA's output is held at `V_out_dc` by feedback through `vinn`: when `out` is too high, `vinn`
rises and pulls `out` back. The loop gives the port its voltage, and it also supplies the current of a
resistor that is connected there. The netlist export writes that loop (see
[Simulating the wiring](#simulating-the-wiring)), and drives the remaining port at AC. Each key is
a node listed in `levels`; each value is one of the sheet's `ports`, other than the node itself.
Two entries can name one port only where one requirement reads both nodes. An entry that breaks this is
refused with the sheet's other wiring, so the sheet does not evaluate until it is fixed.

The sheet does not say which way the port has to move. The export finds that from the sized circuit:
with the other loops open, it calculates at DC how far the node goes when the port rises. A rise of
`vinn` lowers `out`, so the loop raises `vinn` when `out` is too high. The gate of the boosted cascode
in a gain-boosted OTA is the opposite case. A port that hardly moves the node can't hold it, so the
export writes no loop and says so. The export reads the `feedback` of the sheet it writes; a block's
own `feedback` describes that block on its own, and the sheet it sits in states the loops around
itself.

### Every sheet names its wiring

A sheet either names the nodes every sized device sits on, or declares `"nodes": "none"`. There is
no third state in which wiring is simply not checked: a sheet that does neither is refused — a
validation error, so it is never evaluated as a design — with the devices it leaves unconnected named.
The same holds a level up: a sheet that composes a child with its own wiring states wiring
itself
and maps the child's ports, and one that states none, or declares `"nodes": "none"`, is refused
with the block and its unmapped ports named (see [Naming the nodes](#naming-the-nodes-nodes)). A
child's wiring is checked only inside its parent's, so without that the child's ports would be
checked against nothing.

**What the earlier format now means.** A document with no format version is still read, but it
cannot name a node, so a sized device in one is refused by this rule until the document is
migrated: the refusal says so. To migrate it, add `"formatVersion": 2` and write the nodes of each
device (see [Naming the nodes](#naming-the-nodes-nodes)). [Updating a sheet or a script for the
current format](sheet-format-updates.md) lists the other changes. A block's earlier `wiring` is not
read in any format. An earlier-format child composed into a
format-version-2 sheet is not refused: the block that composes it names its device's nodes.

### Circuit sheets and equation-only sheets

A sheet either has a netlist or has none. A sheet that names the nodes of each sized device is a
[circuit sheet](terms.md#circuit-sheet). The engine calculates each device at the voltages of its nodes, and it takes
the physical range of a solved node voltage from it. A sheet that declares `"nodes": "none"` is an
[equation-only sheet](terms.md#equation-only-sheet).

An equation-only sheet cannot prove that no design exists. A proof needs the whole range that a
node voltage can take, and only a netlist gives that range. So each search on an equation-only sheet
runs in a range that the sheet states, or across the values that a table holds. If the search finds
no solution, its cause is `none-in-range` or `no-crossing`, and the verdict is undetermined. The
sheet never reads infeasible (`noSolutionCause` in `src/sheet/states.ts`).

A circuit with a moving node can still have a netlist, because the sheet can describe the circuit at
one instant. The sheet holds the moving node in `levels`, at its voltage at that instant. The static
currents at that node do not balance, and the difference is the current that charges the capacitor
there. At a node that the sheet holds, the wiring check warns only where currents both arrive and
leave and do not balance. Switched, clocked and regenerating circuits all have moving nodes. These
sheets are examples:

- `sheets/stages/sampling-switch.json` holds the output 50 mV above the input, near the end of the
  settling.
- `sheets/applications/strongarm-comparator.json` holds the two drains of the input pair one
  integration swing below the supply, at the end of the integration phase.
- `sheets/applications/sc-settling-to-ota-spec.json` holds the output of the amplifier at its
  settled voltage.

An equation-only sheet is for a device in no circuit, for example a check of one transistor at a
typed bias. Each sheet of the library has a netlist.

### Simulating the wiring

A sheet's wiring is a netlist a simulator can run. `sizedNetlist(doc, result)` (in `src/sheet/spice.ts`,
imported from there by a script) reads an evaluated sheet back as a sized netlist: every sized
device with its width, length and channel type on the nodes its placements name, through every
port map, every resistor, capacitor and source at its value, every node voltage the sheet holds, the
top sheet's ports at the voltages its wiring derives, and the sheet's figures by name. It reads the result and nothing else.
`spiceText(netlist, options)` writes that record as a netlist for the option `simulator`, which is
`'ngspice'` by default, `'hspice'` or `'spectre'`. The netlist has:

- a header comment with the condition, and with the verdict of the sheet and where it applies, for
  example `verdict: non-compliant at 1 of 2 conditions`;
- where the table of a device states how its process writes a transistor and loads its models
  ([Lines for a netlist](mostab-format.md#lines-for-a-netlist)), the card and the models of that table.
  A script gives them with the option `lines`, for example `lines: () => tableLines(table)`, and the
  table must be the one at the condition of the design. `processLines(text, simulator, tables)` reads
  the same facts from lines of a netlist that runs, in the language of its simulator;
- for ngspice, where the table of every other sized device declares one process in its `# pdk:` header (`sky130` or
  `gf180mcu`, or a variant such as `sky130B`), that process's model library at the condition's
  corner and the condition's temperature, and each placement as the process calls its devices: an
  `X` subcircuit instance with `L`, `W`, `nf=1` and `m`, in bare microns for sky130 and in
  `u`-suffixed microns for gf180mcu. `src/sheet/processes.json` holds both processes, and the table
  generator reads the same file. The model paths are relative to `PDK_ROOT`, the
  directory the open PDKs are installed in; ngspice reads no environment variable in an include, so it finds them through its
  `sourcepath`, set once in `.spiceinit`: `set sourcepath = ( /path/to/PDK_ROOT )`; gf180mcu's
  sectioned library also needs `set ngbehavior=hsa` there, which the netlist says. For HSPICE and
  Spectre, for a table that declares no process and for a mix of processes, a device without a line
  keeps the generic form, one `M` card with `W` and `L` in micrometres and `m`. The header says why;
- each transistor as `m` copies in parallel, and each copy is one finger. Its width is near the
  finger width of the table ([The finger width](#the-finger-width)). The table scales its values by
  width as such copies do, and a single wide device does not: on sky130 one 10 µm finger carries up
  to 1.8 times the current that the 1 µm table predicts.
  `m` is the sized width over the finger width, rounded to the nearest whole number and at least 1,
  and each copy is the sized width over `m`, so the total is the sized width. Where the table gives
  a smallest width (`min_width`), `m` is never so large that a copy is below it. A header line
  states this rule;
- matched transistors with copies of one width, because two transistors carry currents in the ratio
  of their widths only where their copies are equally wide. Transistors of one model, one length and
  one finger width match when they share a gate node or have the same width. Their `m` are chosen
  together, so the copies are as equal as the sized widths allow, and still near the finger width.
  In a mirror with a whole ratio, such as 1 to 4, the copies are exactly equal. Where the copies of
  matched transistors still differ by more than 1 %, a header line names the transistors and the
  widths of their copies;
- the resistors, capacitors and sources as drawn, and a voltage source for each node with an imposed voltage and each port that the circuit drawn
  does not drive from both sides (an output between two drains is left to the circuit and named in
  a comment);
- a comment for each part that is not supported, with its name and its nodes, because the netlist
  leaves the part out. A part with a mistake in its entry has a comment with its name;
- for each node the sheet's `feedback` names, a loop that holds it at its voltage at DC and opens at
  AC: the port it names sits at its own voltage plus or minus a gain of 1000 times the node's
  departure from its voltage, read through a 1 TH inductor and a 1 TF capacitor. The sign follows from
  the sized circuit, and a comment gives it. Where the result has no gm or no gds of a transistor, the
  loop raises the port when the node is too high, and the comment says that this is assumed. Two
  outputs that name one port have one loop, which holds their mean;
- with a loop, a `.nodeset` line for each node, so that the operating point starts from the voltages
  of the sheet. Without these lines, ngspice can stop at a solution in which a gate is hundreds of
  volts high. With more than one loop, a comment says that all of them are open at AC. The gain is then
  that of the circuit without the help of the other loops;
- where a node with an imposed voltage that the circuit balances names no loop, a comment that the run
  needs one;
- `AC 1` on the one port left to drive, `.op`, and an AC sweep from 1 Hz to 10 GHz. For ngspice, a
  control block runs them, prints the operating point and, with a loop, the gain at 1 Hz and the
  unity-gain frequency at the node it holds, then quits. For HSPICE, two `.meas` lines give the gain
  and that frequency.

These lines are those of SPICE. A Spectre netlist holds the same statements in Spectre's own language:
`simulator lang=spectre` and `global 0`, `include` for the models, the nodes of each part in brackets
before its master (`resistor`, `capacitor`, `inductor`, `isource`, `vsource`, `vcvs`), `mag=1` for the
AC amplitude, `nodeset`, `options`, and one `dc` and one `ac` analysis. A node cannot have the name of a
word that Spectre reserves, such as `save` or `to`. The netlist writes `save` as `save_2`, and a header
line gives both names. `src/sheet/simulators.ts` holds the form of each simulator. The ngspice netlists of
the library run in ngspice. The HSPICE and Spectre netlists have not been run in those simulators.

Each device's operating point can be added as comments. The app's export dialog writes it for a design
the engine found and refuses it, quoting the engine's reason, for one it did not. The tools
in `tools/verify` turn the netlist of every library sheet into an ngspice deck that drives nothing
but the supplies, the inputs and the nodes the sheet leaves to the application, run it, and
compare the sheet's figures with the simulation. The library sheets draw their load and compensation
capacitors and their nulling resistors. The deck writer adds the load resistances that a sheet's
figures assume and its wiring does not draw. "Re-verifying the library from its wiring" in [tools/verify](../tools/verify/README.md)
states the deck conventions, the bands and the last results.

## Closing a bias loop (`solveFor`)

Each value is calculated after what it reads, so values that read each other round a loop need a
search. Before reaching for one, check whether the loop is real. Most in this library were **parameterization artifacts**: the 5T OTA's
famous cycle (the pair's `VGS` sets the tail node it stands on) vanishes entirely when the tail
node is the declared variable, and a spec like the common mode enters through a `designConstraint` instead.
That is how a spec that drives an internal node is solved wherever the node's search range can be
stated as fixed numbers, as a tail node's can. A node that hangs under a gate whose bias the sheet
does not provide is stated at the design point and re-solved in every corner check, with a
`hold` (below). No sheet in the library types a voltage that its own circuit determines; a sheet of
your own that still does labels it `assumed`, and it is listed with each result.

`solveFor` remains for the loops that survive reparameterization: a quantity defined in terms of
the device's *own* answer. One live example is the Widlar source's output current — the
degeneration resistor's drop is set by the current that flows through it, and that current is only
known once the output device is sized at the gate-source voltage the drop leaves it:

```json
{ "name": "I_out", "value": 5e-06, "min": 1e-06, "max": 2e-05, "unit": "A", "role": "choice",
  "solveFor": "delta_vgs/R_s",
  "note": "the output current: the current at which the gate-source step from the reference to the output device equals the drop that current develops across R_s" }
```

The target is any expression over names resolvable in this sheet's namespace once its body has run
— an equation, a child's provided scalar, the sheet's own sized operating point, or an expression of
them (as here, `delta_vgs/R_s`, the current the degeneration drop implies). (The wide-swing mirror used to be the example here, solving its reference
node for the reference device's own `vdsat` plus a margin; it now draws the cascode bias branch as a
child sheet and solves the node under it with a `designConstraint`, which is the shape every
cascode gate in the library has taken.) The source follower is a second live example: its drain-source voltage is
`VDD - V_in + vgs_est`, and `vgs_est` solves for the device's own `vgs`. It does not put a design
constraint on its output node instead, because that node's valid range moves with the supply and a
search range is fixed numbers that cannot follow it, while a gate-source voltage stays between the
threshold region and the supply. (The 5T OTA and the two-stage OTAs state the share of the tail current their
input pair's output-side transistor carries as a design constraint rather than a solved
parameter: the current law at the output node, the output-side transistor's current equal to
the load's.) The cascode current mirror solves the node between its output
device and the cascode above it, as a multiple of the reference device's gate-source voltage
(`k_x` solves for `k_casc`), so the two devices in series carry one current. The wide-swing
mirror solves its output-branch node the same way, as a fraction of the cascode bias (`k_x`
solves for `k_casc`), so the output device and its cascode carry one current; and the degenerated
mirror solves its output device's source as a multiple of the reference leg's drop `I_in*R_s`
(`k_s` solves for `k_src`), so the output current and the drop it makes across its resistor
agree.

**A solved parameter that needs no search.** Sometimes nothing that `solveFor` reads depends on the
parameter. The relation then says what the parameter equals, so the engine calculates it. The
current-mirror OTA is an example. A PMOS mirror output device has its drain on the node of an NMOS
diode, and `V_nmir` solves for the gate-source voltage of that diode, `nmir__vgs`. The diode is sized
at a stated gm/ID, so its gate-source voltage reads neither its current nor `V_nmir`. The same goes for
a design constraint with the parameter alone on one side. Several such parameters can read each other. The
engine then searches the fewest of them, and it calculates the others. In a corner check the widths are fixed, so
the gate-source voltage reads the current, and the engine searches for `V_nmir`. A calculated value is
held to these ranges:

| the calculated value lies | result |
|-|-|
| inside `min` to `max` | the value |
| outside them, in the range that the wiring gives the node, or where the wiring gives none | the value, with a note that it lies outside the author's range |
| outside the range that the wiring gives the node | the parameter is not found, what reads it is withheld, and the verdict is undetermined. The message gives the value and the range that the node can take |

Any other solved parameter is found the way a design constraint is (see
[Entering from a spec](#entering-from-a-spec-designconstraint)): the engine searches it between
`min` and `max` until `param − solveFor` reads zero. They are the range searched, not slider
bounds, and they are required unless the parameter is a voltage, or a device's length or gm/ID
(see [A solved parameter with no range](#a-solved-parameter-with-no-range)). State the range the answer is physically bound to lie in — a share
between 0 and 1, a node between its neighbours, a gate-source voltage between the threshold region
and the supply — and say so in the note. Where the parameter is a node voltage, the wiring
reads that range itself: `min` and `max` are searched first, and the wiring's range after them
where they hold no root the circuit allows (see
[The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)). `value` is what the panel shows before a run and nothing
more: the search starts from the range alone, so no stored value reaches the answer, and a sheet
gives the same number whatever value it was saved with. Because the parameter is solved rather than
set, the GUI shows it read-only, reporting where it landed — and there is no companion advisory
check to retune, because there is no estimate left to drift.

**Without `solveFor` the estimate is whatever the author last typed**, and nothing forces it to
agree with the design. That is not a small error: an early revision of the library's 5T OTA
shipped with a default that placed the input pair's drain 6 mV above its `vdsat`, so the sheet
evaluated `gds` on a device in triode and reported a gain of **1.8 against a target of 15**. In a
new sheet, prefer (in this order): a node parameterization that never creates the loop, a `designConstraint`
when a spec must drive an internal node whose search range can be stated as fixed numbers, and
`solveFor` for a genuinely self-referential quantity — including a loop like the source
follower's, where the node a design constraint would solve has a range that moves with the supply.

### What it does and does not guarantee

A `solveFor` parameter is held to every rule of the search a design constraint uses — its three
outcomes, its messages, and what it does at an end of the range where the relation does not
evaluate (see [Entering from a spec](#entering-from-a-spec-designconstraint)). The rules that are
its own:

| situation | result |
|-|-|
| the named target does not resolve to a finite number at either end of the range or at its middle | undetermined, `sheet-solve` error: the relation gives no number at any point the engine tried, and what gives none there |
| `min`/`max` inverted, or missing where the parameter is no voltage, and no device's length or gm/ID | validation error — the range is required (see [A solved parameter with no range](#a-solved-parameter-with-no-range)), and evaluation fails closed in the same words |
| a param solves for itself by name | validation error (the relation reads zero everywhere, and hides the loop) |
| a param solves for itself through an equation, or its relation reads the same everywhere | undetermined, `sheet-solve` error: the difference between the two sides is the same at both ends of the range and at its middle, so no value of the param is singled out |
| the parameter also carries `designConstraint` | validation error — one relation per parameter |

The search's tolerance has no absolute floor, because the core is SI throughout. A solved
parameter is as likely to be a capacitance near `1e-15` as a voltage near 1, so the tolerance
scales with the parameter. Where the range stays clear of zero, the tolerance is 10⁻⁶ of the
root's own value, and never more than 10⁻⁶ of the span of the range. A current searched from
1 nA to 1 mA thus resolves a root at 5 nA to about 5 fA. A range that reaches zero has no
smallest magnitude to measure against, so its tolerance is 10⁻⁶ of its span wherever the root
lies. That range is usually a node voltage, and a microvolt resolves it. A relation also reads
within its tolerance when it is within its own floating-point rounding of zero, 4 units in the
last place of its larger side. So a parameter that is a small term beside a much larger one, such
as 5 fA added to 2 mA, resolves only as finely as that rounding allows. The tolerance applies to
each relation, so in a pair a small value that reads a large one carries the large one's error.

### Scope: a few named loops, not a circuit solver

The architecture finds every unknown by a one-unknown search inside a range the author states —
and, for a node voltage, inside the range the wiring puts that node in, after the author's (see
[The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)) — and never solves a node set. What keeps that boundary is the search rule itself, not a count of
solved parameters. Two parameters that read each other are found by a search inside a search: at
each trial value of one, a bracketed search finds the other (see
[A pair found by a search inside a search](#a-pair-found-by-a-search-inside-a-search)). Three or
more that read each other are settled only by repeating their searches a fixed number of times
(20 sweeps by default, below), and a set still moving after them is reported, not iterated
further. All the searches of a sheet and its blocks share one budget, 10 000 evaluations by default,
because a search inside a search multiplies the cost. One evaluation calculates the sheet and all its
blocks at one trial value, and calculates again only what depends on that value. A solve that uses up the budget says so, and says that it was not shown to be
unsolvable.

### Solver settings

The tolerances and caps the engine evaluates under are one `Settings` value, and every public
evaluation takes it as an option — `evaluateSheet(doc, table, resolver, { settings })`,
`runSheet(…, refs, { settings })`, `sweepSheet`, `choiceMap`, `runCondition`, `runConditions`,
`sweepAtCondition`, `sheetSensitivities` (`opts.settings`) and `pickTopology` (`opts.settings`).
Nothing reads a global: an evaluation given no settings uses `DEFAULT_SETTINGS`, the values every
golden is pinned at, and one given values outside their limits (`SETTINGS_LIMITS`) uses the nearest
value inside them (`settingsFrom`). In the app they are set on the solver settings page reached from
the header, kept in the browser's local storage, and reset there one at a time or all at once; a
sheet panel marks its header whenever any differs from its default.

| setting | default | limits | what it decides |
|-|-|-|-|
| `solveTolRel` | `1e-6` | `1e-12`–`1e-2` | How close a solved parameter must land to its root, as a fraction of the root's value. It is never more than this fraction of the span of the range. Where the range reaches zero, it is this fraction of the span wherever the root lies. |
| `solveSweeps` | `20` | `1`–`40` | How many sweeps a set of three or more solved parameters that read each other gets before the solve reports that they did not settle. A pair is found by a search inside a search and takes no sweeps. For example, the cascode-compensated two-stage OTA's tail node, output split and cascode node form one set, which settles in two sweeps on the demo device. |
| `solveEvaluations` | `10000` | `100`–`1000000` | How many evaluations one composed tree may spend on its searches before it stops and says the budget ran out. |
| `inwardSteps` | `50` | `0`–`100` | The most times a search halves its way in from an end of its range where the relation does not evaluate. It stops sooner where the relation changes sign, usually after one or two halvings. Otherwise it stops once the point found is within the search's tolerance there: about twenty halvings at the default, and about forty for a point near the low end of a range of six decades. |
| `kclTolRel` | `1e-3` | `0`–`1` | How large a node's current sum may be, as a fraction of the largest current there, before the wiring check raises it. A stated `id` may differ from the current that Kirchhoff's current law gives by the same fraction. |
| `closureTol` | `0.01` V | `0`–`1` V | How far apart two statements of one voltage may be — around a loop, or between two placements of one sizing — before the wiring check says they disagree. |
| `nearMiss` | `0.05` | `0`–`1` | The relative margin below which a passing check reads `amber`. |

The sweep cap is a cap stated before the solve starts, never "until it converges", so raising it
cannot turn the bounded repetition into iterating a coupled set until something gives; that is why
its limit is small.

### Consequences for checks and sweeps

A `*-consistent` advisory requirement comparing an estimate against its target becomes an **assertion** —
it should now always pass, and a trip means the solve did not land. Keeping it is cheap
confirmation; it is no longer something to retune by hand.

A solved parameter is **not sweepable**: it is no longer a free variable, so the sweep pickers and
both sweep engines exclude it however its `min`/`max` are written. Sweeping other params still
works, and each sample closes its own loop — which is what makes a composed sweep quantitatively
trustworthy, since one slider value cannot be correct across a whole plane.

Every sample is solved **independently**, from its stated ranges alone; a sample is never started
from its neighbour's answer. That optimisation is tempting and wrong: a relation with more than one
root in its range would land wherever the neighbour led it, so the sweep would be hysteretic, and a
cell could report a different verdict than the same parameters evaluated on their own. The honest
version costs real time: a 41-point common-mode sweep of the library's 5T OTA, which finds two
solved parameters that depend on each other by a search inside a search and asks both range ends
at every sample, takes about
13 s on the demo table, run synchronously. Each declared bias axis adds a table slice per
evaluation, so much of that is the cost of not assuming.

## Entering from a spec (`designConstraint`)

`solveFor` closes a loop the author could not avoid. `designConstraint` is the opposite move: the sheet is
already loop-free because its bias variable is an internal node the tables are indexed by — and
the designer still gets to type the external quantity the application hands them.

```json
{ "name": "V_tail", "value": 0.4, "min": 0.15, "max": 0.8, "role": "choice",
  "designConstraint": { "lhs": "CM_in", "rhs": "CM_dc" },
  "note": "the tail node, chosen so the produced common mode equals CM_dc" }
```

The engine chooses the parameter so that `lhs == rhs`, by a **one-unknown search between `min` and
`max`** — for a solved parameter they are the range searched first, not slider bounds; where it is
a node voltage and they hold no root the circuit allows, the range the wiring puts its node in is
searched after them (see [The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)). The search is
Brent's method: bisection, with secant and inverse-quadratic steps taken only while they stay
inside the bracket and shrink it faster than halving would. The root stays enclosed from the first
probe to the last, so the search needs no contraction, cannot overshoot, and owes nothing to a
starting guess. Its honesty conditions are stated instead: `lhs − rhs` must change sign across the
range — or read within its tolerance of zero at an end, which is then the root — and must actually
reach zero at the root.

#### An end that gives no number

The relation can give no number at an end of the range. For example, a device has no headroom there,
or its table holds no value for it. The design then has no operating point at that end, but the
search has not failed. The search halves its way in from that end toward a point that evaluates.
Where both ends give no number, it starts from the middle of the range and halves toward each end in
turn.

The search stops halving as soon as the relation changes sign between two points that evaluate. A
root lies between those two points, so the search closes in on it from there. In a tail node's range,
for example, this usually takes one or two halvings.

If the relation does not change sign, the halving goes on to the edge of what evaluates. It places
that edge to within the search's tolerance (see [Solver settings](#solver-settings); `inwardSteps`
caps the count). The search then reads what is left of the range.

The first sign change can also be a jump, or a gap where the relation gives no number. The search
then runs again from the exact edges, so a jump or a gap near one end does not decide the result for
the whole range.

This is silent when the search finds a root. Only a search that fails reports the range that it read
and, where an end moved, why. For example, it says "Below 0.23 V, the constraint of V_tail gives no
number."

A sign change shows that an odd number of roots lie between two points, and never shows how many. The
search returns one of them, and no result says that it is the only one. With an even number of roots
in the range, the relation has the same sign at both ends of what evaluates. The search then finds a
root only if a halving lands between two of them, or if it reads
[points inside a typed range](#points-inside-a-typed-range). The root that it returns depends only on
the range and the relation. To choose between several roots, type a range that holds only the one you want.

A point inside the bracket can also give no number. For example, it moves a solved parameter of a
block, and the search for that parameter finds nothing in a band of values. A sign change across the
bracket is evidence of a root, so the search steps round that point. It halves from the point toward
each end of the bracket in turn, and goes on in a half that still changes sign. When neither half
does, the two points that it found still bracket the crossing, and halving can have stepped over a
stretch that evaluates. The search then looks between them once more. If a later probe falls inside
the same stretch and neither half changes sign again, the crossing is out of reach. The result is
then that the solve did not settle, never that no solution exists. It names the stretch where the
points that the search tried give no number.

#### Points inside a typed range

The circuit limits a node voltage, and the currents there move one way. A current, a ratio or a resistance
has no such reason behind its range, so its relation can cross zero twice inside it. For example, the power
in a transistor with a load resistor rises with the current and then falls. So two currents can give one power.

Where the two ends of a typed range show no root, or the search closes on a jump, the search reads the
relation at 15 more points. They divide the range into 16 parts, in equal ratios where the range is above
zero and in equal steps otherwise. The search then closes on a root in each part where the relation changes
sign, from the low end up. It passes over a point that gives no number. A length, a gm/ID or a voltage that
is [searched over the values of a table](#a-solved-parameter-with-no-range) is searched in the same way.

The answer is the lowest root at which two things hold. Each transistor is in the region that its line
states, and each other solved value that follows is in its own typed range. If there is no such root, the
answer is the lowest one. [Which root is the design](#which-root-is-the-design) says what else counts. A
`sheet-other-value` note with the severity info names the others, for
example "27.2 µA meets P1 too. Narrow the range to take it."

Where no part has a sign change, the result is undetermined. The points show nothing about the values between
them, and a relation can touch zero there without crossing it. The message says how many values were read
and which of them is closest.

These searches read only the two ends of a typed range, because each point would take a whole search:

- a search that runs at each trial value of another one, and a search that has another one inside it
- a member of a set that is settled by sweeps
- every search of a corner check

#### Which root is the design

Only the finished calculation shows whether a critical requirement holds, or whether a value that is found
later keeps to its typed range. So there is one more check after the design point is calculated. It runs where
a critical requirement fails, a found value misses its typed range, or a transistor is outside its region.

1. Each search is read at the ends of the 16 parts of its range, with every other value where it was found. This
   includes the search of a node voltage, whose range comes from the circuit. A search inside another one, a pair
   and a set that is settled by sweeps are left out.
2. For each other part with a sign change, the whole sheet is calculated once more with that search in that part.
   One search is changed at a time. With more than eight such parts, the first solution stays.
3. The design is the first solution at which everything holds, and the one found first comes before the others. If
   there is none, it is the first one with each transistor in its region, each value in its typed range and at
   least 0 V across each current source. If there is none either, the first solution stays.

A solution at which something more has no number is not taken. An advisory requirement does not count. The
requirements are read without the error of the table, so a sweep takes the same root as the sheet.

The `sheet-other-value` note says why a root was passed over, for example "20 µA meets Rin too, but noise is
5.2 nV there, and its limit is 5 nV." This check moves no value to make a requirement hold, because each of these
values meets the relation of its search. A corner check keeps the sizes, so it never makes this choice. Nor does a
step of a sensitivity, which stays at the root of the design.

A corner check finds some values again, such as the error of a mirror. It first searches one part of the range on
each side of the value that the design has, so it finds the same root there.

### Holding a width, solving the length

A design constraint's unknown need not be a voltage. A diode that makes a cascode gate voltage is
often drawn at a width the layout fixes, carrying a branch current the sheet sets, and has to drop a
set voltage: the free variable is its length. Make the length the solved param, and the width the
relation:

```json
{ "name": "L_MB5", "value": 2e-6, "min": 0.18e-6, "max": 20e-6, "unit": "m", "role": "choice",
  "designConstraint": { "lhs": "MB5__W", "rhs": "W_diode" },
  "note": "the length at which the diode, carrying I_cbias at the drop V_B3_set, is W_diode wide" }
```

with the diode's block sized from its current and drop — `"params": { "L": "L_MB5", "I": "I_cbias",
"V": "V_B3_set" }` into givens `{ "L": "L", "id": "I", "vgs": "V", "diode": true }` — and `W` among
its `provides`. On the sheet that sizes the diode itself the relation reads its own `W`. At a fixed
current and drop the width the table asks for grows with the length, so the search has one crossing
to find; a length between two characterized lengths is read on a smooth curve through the characterized lengths.
Change `V_B3_set` and the length is found again, with the width where the layout put it. `min` and
`max` may be left out: a length is searched over the lengths its table holds (see
[A solved parameter with no range](#a-solved-parameter-with-no-range)). Either way, a drop that needs
a length past the longest finds no solution, and says so with the relation read at both ends — not a
width that has quietly drifted from `W_diode`.

### A length found from the requirements (`prefer`)

The requirements of a sheet often limit a length on both sides. In the 5T OTA, the gain needs a load
length that is long enough, and the saturation of the input pair needs one that is short enough. You
can give such a length to the search. State which end you prefer, and the search finds the length:

```json
{ "name": "L_ld", "value": 500e-9, "min": 180e-9, "max": 2e-6, "unit": "m", "role": "choice",
  "prefer": "min" }
```

`min` prefers the shortest length, and `max` the longest. The parameter must have the role `choice`
and be the length of one or more devices of the sheet or of its blocks. `value` stays the length
that you typed, and `min` and `max` stay the ends of the slider. They do not limit the search.

The search is outside the engine (`src/find/`). It types a trial length, and the engine evaluates one
complete design with it. These rules hold:

- **The lengths.** The search tries the lengths that the tables store, one after the other from the
  preferred end. It returns the first one that passes. It never returns a length between two stored ones,
  because the tables have no data there. Every table that reads the length has to store it, at every
  selected condition. A length that follows from it, such as `2*L_in`, has to be stored too. Where this
  leaves out lengths of the range, the result says which transistor is the reason (`range.leftOut`).
- **A length that is worth a simulation.** A length between the found one and the next stored one could
  pass too. The result then names it in `between`, apart from the found length. `between.simulate` holds
  every length to simulate for it, for example 310 nm for the input pair and 620 nm for a tail with the
  length `2*L_in`. Each requirement that fails at the next length has a margin there and a margin at the
  found length. A straight line through the two, over the logarithm of the length, says where the
  requirement could just hold. The strictest one gives the length. It is named only where it is at least
  5 % away from the found one. Where no stored length passes, `between` can name a length between two of
  them in the same way.
- **What passes.** Each critical requirement with one limit must pass at each checked point. The points
  are the design point and the ends of the operating range, at each selected condition. The design is
  sized at the base condition and held at the others. An advisory requirement and an equality (`==`) do
  not limit the length. A length at which the design has no answer does not pass, and the search
  goes on.
- **A requirement that the length cannot move.** A requirement that fails with the same margin at
  each length does not stop the search. The verdict reports it.
- **Two lengths or more.** The search finds each length once, in the order of `findOrder`. While it
  finds one, each later length is at its typed `value`, and each earlier one is at the length found
  for it. It does not go back to an earlier length.

The search steps through the stored lengths because a requirement does not always move one way with
the length. On a measured table, the gain can pass, fail and pass again. So the result says that the
length passes, and that a requirement fails at the next length of the table. It never says that the
length is the shortest or the longest possible, because nobody simulated the lengths between.

If no stored length passes, the parameter has no value. Everything that reads it is withheld, and the
verdict is undetermined. The item of the parameter has the cause `not-determined`. The result of the
search names the two requirements that conflict, or the one that fails at every length. Where the tables
have no length to try, it says which table lacks them, or which lengths lie next to the typed range.

The found length is stored as `found`, and every evaluation reads it: a sweep, the Picker, the
feasible range of another choice and a parent sheet. None of them runs the search again, so each keeps the length
that was found for the sheet as it is. A sweep of the length itself, an override, or a parent that sets
it types a value in its place. In `found`,
`for` stands for all the inputs of the search: the sheet without its words, the content of the tables,
the conditions and the solver settings. When an input changes, the stored length is out of date, and
the app finds it again. The engine does not compare the two, so a script does that itself.

A script calls the search and stores what it found:

```js
const result = findLengths(doc, device, keys, deviceOf, refs, base);
const next = withFindResult(doc, result);
```

`result.lengths` has one entry for each length, with the length, what limits it, and the lengths that
were tried. `searchLengths` gives the same result and can then calculate what each requirement allows
on the other side (`reasons`), which takes about as long again. `foundIsCurrent(doc, foundFor(…))`
says whether the stored lengths belong to their inputs. `foundLines` writes the result in sentences.

### The feasible range of a choice

A [feasible range](terms.md#feasible-range) says how far one choice can move before a critical
requirement fails. For example, the tail current of an amplifier can go from 23.2 µA to 200 µA. The
bandwidth fails below 23.2 µA, and 200 µA is the end of the values that are searched. The search for a
length also finds this range, and these rules hold:

- **The values.** The range of the choice gives them, from the first of these that applies. An end that
  one of them does not give comes from the next.
  1. The range that the designer accepts (`range`).
  2. What the tables hold, for the length or the gm/ID of a transistor.
  3. The range that a sweep of the choice walks (`min` and `max`), for any other choice.

  A choice that none of them gives a range has no feasible range.
- **An end.** The search starts at the present value and goes to both sides. Where a requirement fails,
  it closes in on the value where that requirement just holds. The complete design is then checked at
  that value, at every checked point. When a different requirement fails there, the search goes on from
  that one. A length ends at a stored length, and any other choice to four digits. A typed length between
  two stored ones counts too.
- **What passes.** A value passes only where the verdict at every checked point is feasible or compliant.
  So every critical requirement counts, also an equality (`==`) and a requirement that this choice does
  not move. A found length leaves those two to the verdict instead.
- **Where the verdict is undetermined.** The value does not pass, although every requirement can pass
  there. For example, an equation that no requirement reads has a mistake. The result then has no range,
  and it names the mistake.
- **Where the present value fails.** The result is the feasible range nearest to it.
- **Where no value passes.** The result names the two requirements whose limits cross, or the one that
  fails at every value tried. Neither is a proof that no value exists, because the search tries only
  some of the values.
- **Other choices.** They stay as they are, and so does every found length.

Between the two ends the search tries some values and not all. So a requirement can fail in a short
stretch inside the range, and the search can miss it. It tries the lengths that the tables hold, and
gm/ID in equal steps of at most 1.5 S/A. It tries any other range in eight steps. These steps are equal
ratios for a current, and for a range of a decade or more, where the range starts above zero.

```js
const range = feasibleRange('I_tail', doc, device, keys, deviceOf, refs, base);
console.log(feasibleText(range, doc.params.find((p) => p.name === 'I_tail'))); // 23.2 to 200 µA
```

`range.ends` holds the lower and the upper end. Each has the last value that passes (`at`) and the
requirement that fails beyond it, with the checked point where it fails first (`by`). An end with no
`by` is the end of the values that were searched. `range.none` says why there are no ends, and
`range.searched` gives the values that were searched and what set each end of them.
`searchedRanges` gives only that, for every choice of the sheet.

### The map of two choices

The map of two choices says where every critical requirement passes when both choices move and the others
stay as they are. For example, L of the input pair can be 1, 1.4 or 2 µm. At 1 µm the load needs an L of
500 nm or more, and at 1.4 µm an L of 400 nm is enough. `choiceMap` calculates it, and these rules hold:

- **What is checked.** Each design is checked at every condition and at every end of the operating range
  that the call names, as `runConditions` checks them. It passes on the same terms as a value of a
  feasible range.
- **The values.** Each choice is searched over the same values as its feasible range. What the tables hold
  for one choice is read with the other one in the middle of its range, so the typed value of one never
  moves the range of the other.
- **A row.** A row is one value of the first choice, with every stretch of the second one that passes.
  Each end of a stretch is the last value at which the complete design was checked and passes. It names the
  requirement that fails one step beyond it. With one length on the map, each row is one stored length, on
  whichever side the length stands. `rowsOf` says which choice the rows are values of.
- **More rows.** Where a stretch does not go on in the next row, rows are added between the two, until they
  are 1 % apart. More rows follow on both sides of the smallest gate area. The rows of a length are the
  stored lengths and no others.
- **The row through your design.** Without a length on the map, the last row goes through the design on the
  sheet, unless it is on a row already or outside the values of the map. An edge is not calculated between
  two rows, so this row says on which side of an edge the design is. The other rows do not depend on the
  typed values of the two choices. More rows follow beside this one only where it has another stretch or
  the smallest gate area. With a length on the map, the length that you typed is a row or an end of a
  stretch like a stored one, so the feasible part takes it in where the design passes.
- **Designs.** The map names the design on the sheet, the one with the smallest gate area that was found,
  and the one with the most [room](terms.md#room). The last two have a stored length. The gate area is the
  sum of W times L over every placed transistor. A design where a transistor has no size has no gate area.

```js
const map = choiceMap(['L_in', 'L_ld'], doc, device, keys, deviceOf, refs, base);
for (const { at, pieces } of map.rows)
  for (const { ends: [lo, hi] } of pieces) console.log(at, lo.at, lo.by?.id, hi.at, hi.by?.id);
console.log(map.smallest?.x, map.smallest?.y, map.smallest?.area);
```

Between two rows, the feasible part is read from the rows and is not calculated. The same holds between two
stored lengths, so the app marks the designs at the stored ones. Along a row, the search can miss a short
stretch, as for the feasible range. An edge therefore never proves that no design exists beyond it. `pairs` holds every design that was calculated, with the gate area and the named results of the
sheet. `onRow` receives the map so far, first with no rows and then after each row.

### Three ranges

Three ranges bound a value that a sheet reads. They are the [search range](terms.md#search-range),
the [physical range](terms.md#physical-range) and the [table range](terms.md#table-range). For
example, a table range of lengths can be from 0.18 µm to 2 µm.

The result names the range that each search used, as `author`, `wiring` or `table` (`from` in
`SolveRange`). The engine never sizes a device on data outside its table range, as
[A read beyond the table](#a-read-beyond-the-table) describes.

### The range a node voltage is searched in

A solved parameter that is a node voltage — a tail node, a cascode's source, a diode's node — may
be searched over the range the wiring puts that node in, where the wiring can read one. Its
`min` and `max` are searched first, as written; where they hold no root the circuit allows — none at
all, or only one outside the wiring's range — the search runs over the whole wiring range. The parameter is a node voltage when the wiring states that node's voltage,
along some path of relations from `gnd` or a node with an imposed voltage, as exactly the parameter: the input pair's
source whose body bias is `V_tail` on a grounded body, a diode's drain whose drain-source voltage
from the supply is `VDD - V_nmir`. The relations are the wiring check's own (a device's gate, drain
and body voltage above its source, an imposed voltage, a voltage source), read from the netlist
and the givens before anything is evaluated; a p device's voltages take their direction from the
table it is sized on.

**The nodes around it.** Every device conducts in the direction its polarity declares — an n
device's drain at or above its source, a p device's source at or above its drain — so the node sits
above the source of an n device whose drain is on it and the drain of a p device whose source is on
it, and below the drain of an n device whose source is on it and the source of a p device whose
drain is on it. Its range runs from the highest of the nodes below it to the lowest of those above.
A gate, a body, a resistor, a capacitor and a source bound nothing. A bound has to be one the node
cannot cross wherever
the design is asked about — at the design point, at a range end, at another process condition — so
each neighbour is placed only by what holds it there:

1. a voltage the wiring states through parameters the sheet does not solve — `gnd` at 0, an imposed
   node at its voltage, a node one relation from those whose relation reads only such parameters (at the
   design point, the drain of the pair under a cascode whose source node `V_a` is a plain input) —
   at its value at the point asked about, a range end's settings included. An expression such as `V_ref + dV`
   counts with its value at that point, unless it depends on a value that is searched for;
2. an ideal bias: a gate kept at a hold's value in a corner check (`"vbn": "V_a + casc_n__vgs"`): the value
   the run holds it at;
3. a node whose voltage is another solved parameter: the outer end of where that parameter can
   land — its own range, with the wiring's range included where it has one (its `min` side for a
   node below, its `max` side for one above);
4. otherwise it cannot be placed: its voltage is set by a device and moves with the operating point —
   a diode's node moves with the supply, the process and the temperature — and the wiring walk reads
   it only once the design is solved. Where the design point placed it says nothing about where it
   sits at another point.

Rule 3 reads ranges that are being derived together, so they are read in rounds: every parameter
starts at its author's range, each round derives every wiring range from the current ones and widens
each parameter's to cover its wiring range, and the rounds stop when nothing widens. A parameter with no
range of the author's starts with none. Each of its ends is then known from the round in which the nodes on
that side are. Two solved
nodes stacked between the rails end up bounded by the rails, which is what they share. A side is
bounded by the neighbours on it that can be placed — a looser bound than all of them would give, and
still one the node cannot cross. A side with none leaves no range to read, and so does a node placed
below another placed above it. Degenerate cases: a node whose only neighbours are rails is searched
between them at every point (the current-mirror OTA's `V_nmir` in a corner check, between ground and
the supply); a
node between two solved nodes is searched between the outer ends of where they can land; a node
under an ideal bias is solved only in a corner check. A source can hold a node above or below every
other one. So where nothing joins such a node to a node on one side, the wiring gives no range. Its typed range
counts then. Without one, the engine searches [the voltages that the tables hold](#a-solved-parameter-with-no-range).
A solved parameter of a block is searched in the same range as one of the top sheet.

**The author's range is searched first.** `min` and `max` pick which root is meant where there are
several; they do not bound the answer — the region and saturation checks say what the design
requires. A source can hold a node at a voltage to find. The two are then one voltage, and the typed range of the
one is searched for both. Wherever they hold a root inside the wiring's range, the answer is the one they alone
give, to the last digit, so the netlist changes no number there:

| the author's `min`/`max` | searched | `from` |
|-|-|-|
| overlap or touch the wiring's range | the author's range as written; then, where it holds no root or only one outside the wiring's range, the whole wiring range. A root found outside the author's range is used, and the note says where it landed; one outside the wiring's range is dropped | `wiring` |
| lie wholly outside it | nothing: an error names both ranges, the solve fails as declarations that cannot be solved as written (`malformed`), and the verdict is undetermined | — |
| (no wiring range is read) | the author's range | `author` |

The check that the author's range lies outside the wiring's is made by the evaluation, not by
validation, since the wiring's range needs the tables (a p device's direction). The tolerance is a
fraction of the author's span, wherever the root is found.

**The order in the wiring's range.** The wiring's range can hold several roots, and the one that is meant
has each transistor in the region that its line requires. At the design point, the engine searches the whole
range first. It then checks the region of each transistor at the root. If one is outside its region, or if the
search finds nothing, the engine searches the parts of the range where no transistor is shown to be outside
its region. If these hold no root either, it searches the other parts, from the low end up. It takes the lowest
root that it finds, and the region checks fail there. It skips a part where a transistor is beyond its table,
because nothing can be calculated there. A member of a set that is settled by sweeps, a parameter
of a block and a corner check use only the search of the whole range.

**What no crossing means.** A search over the whole wiring range that finds no crossing is a finding
about the design. It proves that no design exists only
where the engine shows that no part of the range holds a root (see
[A search that finds no root](#a-search-that-finds-no-root)). A search can also step in past a stretch at an end
that does not evaluate. Examples are a device read beyond its table, a gap in the data, and a search in a block
that finds nothing. The outcome carries this as `endsRead`. In a corner check, that stretch leaves the verdict
undetermined, and the message says why. At the design point, it does so unless a transistor is outside its
region over the whole stretch.

**The note.** Every result — and every range end's report — carries `ranges`: each solved
parameter's range, `from`, the author's range, the nodes whose voltage it is, the wiring's range with
the node that sets each end, why none was read, and where it landed when that is outside the
author's range. For each parameter that is a node voltage there is a `sheet-range` note in the
warnings, which the panel shows with the range-end notes:

    solved param "V_tail" is searched in the author's range [0.1, 0.45] V, then — where that holds no root the circuit allows — in the range node tail can take, [0, 0.55] V between node gnd below and node ar above — it landed at 0.484094108292 V, outside the author's range [0.1, 0.45] V: min/max pick which root is meant where there are several, and do not bound the answer
    solved param "V_tail" is searched in the author's range [0.1, 0.8] V, then — where that holds no root the circuit allows — in the range node tail can take, [0, 0.9] V between node gnd below and node outn above
    solved param "V_tail" is searched in the author's range [0.1, 0.55] V: no range is read from the wiring for node tail — the nodes above it, mirn (through "in_f") and mirp (through "in"), are set by devices and move with the operating point, so the walk places them only once the design is solved

A parameter that is no node's voltage — a share, a current, a gate-source voltage — has its author's
range by nature, and no note. A failure's message names its range's source the same way, in the
parenthesis after the range.

**The tolerance is in the parameter's terms.** A parameter is settled when it is within its
tolerance of its root: 10⁻⁶ of the root's value, or of the span of its range where that is
smaller or the range reaches zero (see `solveTolRel` in [Solver settings](#solver-settings)).
Where the relation is read again — every member of a set
at the end of a sweep, every solved parameter at the final check — it must read no more than its
slope at the root times that tolerance, which is the same statement converted into the relation's
units by the slope the search read. A tolerance in the relation's own units would be loose exactly
where it matters: an exponential, the way a current behaves below threshold, reads a large number a
hair from its root, so a fraction of its spread across the range lets the parameter sit percent
level off.

Every solve ends in one of **three outcomes**, and each of the two failures is a `sheet-solve`
error that names the parameter:

| outcome | when | the message |
|-|-|-|
| settled and verified | the bracket closed to the parameter's tolerance; the relation at the accepted point — the end of the final bracket where it reads nearer zero — reads within its tolerance by the slope just outside the bracket: on that point's side, and on the other side too where that one is missing or too shallow, the steeper kept, so a kink beside the root is not taken for a step; where one side lies beyond an end of the range, the bracket is halved up to four more times first, which brings a kink's reading within tolerance and leaves a step's at its height; and every solved parameter's relation, read from the evaluation that is returned, is within its tolerance. An end of the range whose relation reads within its tolerance of zero, by the slope there, is the root, so a root on an end is not lost to a rounding error on the wrong side | none |
| no solution found in its range | `lhs − rhs` does not change sign across the searched range or between two of the points read inside a typed one, and neither end reads within its tolerance of zero — none, or an even number, of roots there; the bracket closes on a step — on both sides of it the relation barely moves, so the slope there leaves no room for the step's height (a table edge or a fold); the relation reads the same at both ends and the middle, so it does not appear to depend on the parameter | `No value of V_tail from 0.1 V to 0.55 V makes CM_in equal to CM_dc. …` |
| did not settle | nothing of the range could be evaluated — both ends and the middle fail, which shows nothing about the stretch between them; the sign changes across a stretch inside the bracket where the points tried do not evaluate, even after stepping round it, so the crossing could not be followed; a member of a set of three or more still found nothing when searched again, or the set still moves after 20 sweeps (below); a relation read from the final evaluation is out of tolerance; the shared evaluation budget ran out first (the parameter was not shown to be unsolvable); the probe backstop of 200 per search was hit | `V_tail, out_share, V_casc and V_casco read each other, and the engine could not settle them. The engine searched them in turn 20 times, and they still moved. …` |

The outcome is also on the result as data, beside the message: `solve` on the sheet's result and
on each block's report, for that sheet's own solved parameters — `{ kind: "settled" }`,
`{ kind: "no-solution", unknown, range, from, because, endsRead }` with the stretch actually
searched, where the range came from (`wiring` or `author`, above), what the search showed
(`no-crossing` — no sign change and neither end within tolerance; `step`; `undetermined` — the
relation does not single the parameter out) and whether both ends read the design, or
`{ kind: "not-settled", unknowns, why }`, where `why` is `budget`, `probes`, `unevaluable`,
`member` (one member of a set failed where the others stood), `sweeps`, `no-point` (no values of the set
together satisfy Kirchhoff's current law), `several-points` (the circuit has several operating points, and
the sheet permits more than one), `verification` or `malformed` (the declarations cannot be solved as
written). A `hold` that does not hold where the
design is sized — it does not evaluate, or a current balance does not read zero — is
`{ kind: "declaration-false", param }`: no search failed, the declaration is false there. Each
failure carries its `message`, the same words as the error. `solve` is absent on a run with nothing
to solve, and where a parameter was not searched because it waits on a block that failed: that block
says why. Beside it, `ranges` lists each of the sheet's own solved parameters with the range it was
searched in and where that came from (below).

A failed solve leaves no number for what it did not find. Each solved parameter a failure names,
and everything that reads one of them — directly or through other values — is absent from `values`
and listed in `withheld`, the same record that carries a composed block's withheld outputs: a
parameter a failure names is its own cause, and everything else names the parameter it traces back
to. A device whose givens read one is not sized, a block whose override reads one is not evaluated,
and a check that reads one is `na`, neither pass nor fail. None of these is a finding of its own: a
`sheet-follow-on` line says how many values, requirements and transistors wait on each parameter
that was not found, and the item of each names what it waits on. The same holds inside
a composed block: its report withholds what was not found of its own parameters, and its parent
withholds what it reads from the block, as following from the block.

Which parameters a failure names, by outcome: `no-solution` — the parameter searched;
`not-settled` with `malformed` — the parameters whose declaration cannot be solved as written, or
whose author's range lies outside the wiring's; any other `not-settled` — the parameters it names
(the whole set for `member`, `sweeps` and `no-point`, those that differ between the operating points for
`several-points`, only those read out of tolerance for `verification`).
`declaration-false` names none: no search failed, and every value was found; a `hold` that reads a
parameter not found records no imposed value.

A failure does not stop the solve. Each set of parameters after it in the order the solve takes is
still searched where its relations read nothing not found, and where one does, the set is not
found either, with the parameter it reads as its cause; a parameter found that landed by reading
one not found is not found either. So the parameters found, and what reads only them, keep their
values, and what reads none of the parameters not found is evaluated as it would be without them.
Each failure is its own `sheet-solve` error; `solve` is the last of them.

The verdict of the point follows from the outcome of the search:

| outcome | verdict of the point |
|-|-|
| settled and verified | compliant where every critical check holds |
| no crossing anywhere in the range the wiring gives, and the engine shows that no part of it holds a root | no operating point |
| the same, but the relation misses zero by less than the error of the tables | borderline |
| any other search with no crossing, a step, or a relation that does not single out a value | undetermined, with the message of the search as the error |
| did not settle, which includes a member of a set that found nothing where the others stood | undetermined |

Where the design is sized, no operating point means that no design exists, so the sheet is
infeasible. At a checked point, it makes the sheet non-compliant.

A critical check that fails makes the point non-compliant, also where a search it does not read
failed.

#### A search that finds no root

A range that the wiring gives holds every voltage that the transistors and the resistors of the circuit allow
the node. Only an ideal source can take the node beyond it. A search with no crossing
anywhere in it shows only that the relation has the same sign at the points read. Between them it can still
cross zero and cross back. So the outcome is "no solution found (not proved)" and the verdict is
undetermined, unless the engine shows that no part of the range holds a root.

At the design point, the engine shows this over stretches of the range. For a stretch of the unknown, it
goes through the calculation of the sheet once, in its order. For each quantity it calculates the least and the
greatest value over the stretch, and the least and the greatest slope with the unknown. It takes those of a
device quantity from the cells of its table that the stretch reaches, so they hold between the stored points too.
A stretch holds no design in one of three cases:

- The relation stays on one side of zero.
- The relation only rises or only falls, and it has the same sign at both ends.
- A transistor is outside the region that its line requires, over the whole stretch.

The engine divides a stretch where it can show none of these, and it stops at a smallest size. Where every
stretch holds no design, the outcome is "no solution (proved)".

The proof has these conditions. Where one fails, the result names the first reason:

- Each expression between the unknown and the relation is continuous. A comparison or a condition can jump,
  so it stops the proof.
- Each transistor stays in its table over the stretch, and its gate voltage moves one way with the quantity that
  sizes it. It can pass its table at two ends:
  - V_GS can pass the end where the current is smallest. The engine then takes the current as more than zero and
    at most twice its value at that end. The factor of two covers the error of the table, which is about 25 mV
    of V_GS. This needs a table whose gm/ID at that end is at least half of its peak. A smaller gm/ID can come
    from a leakage current, which does not fall with V_GS.
  - V_SB can pass the largest one of the table where gm/ID is stated. Because of the body effect, the transistor
    then needs a larger V_GS than at the end of the table. The proof uses nothing else of it. The table has to
    hold the gm/ID at its largest V_SB.
- Every unknown that the relation reads from an earlier search is a node voltage that is itself shown to have one
  root in the range that the wiring gives.
- The search is of one unknown or of a pair, in the top sheet. A set of three or more proves nothing.
- The circuit keeps the node inside the range, on each side. A transistor does this, because its current passes
  from its higher node to its lower one. A resistor does it too, unless an ideal source pushes current past it. The
  next node must be kept inside the range in the same way, up to a node with a known voltage. In format
  version 3, an ideal current source keeps a node as a transistor does, because it needs at least 0 V
  [across it](#the-voltage-across-a-current-source). In format version 2, it can take the tail of a pair
  below ground, where the engine does not search. This condition holds in a corner check too.
- The proof holds with the error of the tables. This condition holds in a corner check too. See
  [The margin of a proof](#the-margin-of-a-proof).

In a corner check every width is fixed, so the engine shows this from the whole circuit instead.
Suppose that the relation is off by the same amount at two values of the unknown. The circuit then has
two different sets of node voltages that satisfy the same statements. Between the two sets, each drain
current moves with `vgs`, `vds` and `vsb` by the slopes of its table, and the changes at each node
still add up to zero. The signs of the slopes and the wiring can rule this out, whatever the values of the
slopes are. The relation then only rises or only falls. The engine checks in the table of each device
that its current rises with `vgs` and `vds` and falls with `vsb`. An unknown that the relation reads
from an earlier search has a tolerance, so the relation must keep its sign across that tolerance too.

A range of the author's own may simply be in the wrong place, and a set's member that
found nothing did so where the other members happened to stand, so neither says anything about the
design either. A search with an end that read a device beyond its table, or had a device refused,
— or stepped in past a stretch that does not evaluate — is undetermined whatever the range (see [What no crossing means](#the-range-a-node-voltage-is-searched-in)).
Validation adds:

| situation | result |
|-|-|
| the parameter also carries `solveFor` | validation error — one relation per parameter |
| `designConstraint` missing `lhs` or `rhs` | validation error — a half-written design constraint would freeze the parameter without solving it |
| `designConstraint` carries `held` | validation error — the engine sets that flag on the constraint it generates from a `hold` in a corner check; it is never written |
| the relation does not read the parameter it solves at all | validation error — it cannot single the parameter out |
| `min`/`max` inverted, or missing where the parameter is no voltage, and no device's length or gm/ID | validation error — the range is required (see [A solved parameter with no range](#a-solved-parameter-with-no-range)) |

Messages print the relation as `lhs - (rhs)`, so `Q = A/2 + 0.8` reads `Q - (A/2 + 0.8)`. The
tolerance is **form-invariant**: scaling the relation scales its slope with it, so `lhs: "CM_in",
rhs: "CM_dc"` and `lhs: "CM_in - CM_dc", rhs: "0"` get the same verdict, and a root sitting
exactly at zero is found like any other.

If the relation folds inside the range there may be more than one root; the one found is
determined by the stated range alone, never by history, so repeated evaluations always agree.
A constrained parameter is solved rather than set: the GUI shows it read-only with the value it
landed on, and it is not sweepable — sweep the spec on the other side of the design constraint
instead. The library's 5T OTA is the worked example: the tail node is constrained so the produced
common mode equals `CM_dc`, which makes the common-mode axis a sweep of `CM_dc` with one search
per point.


### A solved parameter with no range

A design is an operating point and a scale. The operating point — every node's voltage, every
device's current density, gm/ID and length — is bounded by physics: the supplies, and the process.
The scale — every current, width, gm, capacitance, mirror ratio and resistance — is the designer's
choice: multiply every width and every current by the same factor and every voltage stays where it
was, so nothing in the circuit says where a current should be. The engine can find where to look
for an operating-point quantity; only the designer can say where to look for the scale.

A solved parameter may therefore state no `min` and `max` where it is one of these things:

- **A node's voltage** — anywhere in the tree, a child sheet's included. It is searched in its
  physical range, between the nodes its devices' channels join it to, read from the wiring of the
  whole tree as in
  [The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in). No crossing
  anywhere there leaves the verdict undetermined, as for any node voltage.
- **A device's length** — a parameter that is exactly a device's `L`, read through every override
  above it. It is searched over the lengths its table holds. The shortest is the process's own
  minimum, so nothing below it can be built; the longest is only as far as the table reaches, so no
  crossing anywhere in the range leaves the verdict undetermined — re-export the table with longer lengths, or state
  `min` and `max` — never the design failing.
- **A device's gm/ID** — a parameter that is exactly a device's `gm_id`, read in the same way. It is
  searched over the values of gm/ID that its table holds, at all its lengths and voltages. Where several
  devices read the parameter, the range is the part that all their tables hold. No crossing there leaves the
  verdict undetermined.
- **A voltage that no node limits** — for example a supply, or a drop between two nodes. A parameter is a
  voltage where its unit is `V`, or where the wiring reads it at a node. It is searched from 0 V to the
  largest `vds` that a table of the circuit holds. The circuit can take a higher voltage, so no crossing there
  proves nothing. State `min` and `max` to search further. Where the nodes around a node leave it no
  room, the engine doesn't search, and the message names the two nodes.

The result's `ranges` says which each was searched in (`from: "wiring"` or `"table"`, with no
`author` range). Where the table gives the range, `quantity` names what it holds: `l`, `gm_id` or `vds`. A
range the author states is used as before, so a sheet that states every range is solved exactly as it was.
Anything else a sheet solves is its scale, and states its range.

Validation refuses a missing range where it can tell before any table is read that none can be
supplied: on a parameter that sets no device's length or gm/ID, on a sheet that states no wiring or
in a unit other than volts. Whether a parameter is a node's voltage, and whether its range can be
read, depends on the tables — which way each p device's voltages run — so it is settled when the
sheet is evaluated, and a parameter whose range cannot be read is refused there with the reason. For
example, it has no unit and is the voltage of no node.

A sheet in format version 3 needs no search for some values to find. Of the current, the gm and the gm/ID of a
transistor, two give the third. So a gm that the sheet requires gives the current at a known gm/ID, and the
gm/ID at a known current. For example, 0.65 mS at 10 /V needs 65 µA, and at 81.25 µA it needs 8 /V. A gm
that the line of the transistor states gives the current too. Such a value needs no range, and a typed range
is compared with it. A transistor with a stated `W` keeps the search.

### Several solved parameters on one sheet

A sheet may solve more than one parameter — design constraints, `solveFor` parameters and, in
a corner check, nodes under a gate alike. The engine reads which other solved parameters of the same
sheet each relation reads, groups the ones that read each other into sets, and solves the sets in
an order where each comes after the ones its relations read. A set of one is one search, with every
earlier set held at the values it landed on. Between sets that read nothing of each other, document
order decides.

The order is the structural analysis's (`analyzeStructure`; the order itself is `searchOrder`), at
the design point and in a corner check alike. It follows what a relation reads one device
quantity at a time, not one device at a time. A device placed by an operating-point selector, such
as gm/ID, has a gate-source voltage that reads the selector, its length and its bias, and not its
current or its width; only a quantity that scales with the width reads those. The telescopic OTA
at its design point is the example. Its output-side NMOS cascode node is constrained so that the
cascode's gate sits on the bias node (`V_a + casc_n__vgs = cbn__V_c`). That cascode is sized by
gm/ID and carries the pair's current, but its gate-source voltage reads only its gm/ID, its length
and the voltages around it, so `V_a` reads no other solved parameter and is searched first, alone;
the PMOS cascode node `V_b` likewise. The two halves of the mirror have one width, so their current
densities give the share of the tail current that the output side carries. The two diode-side cascode
nodes and the tail node, constrained to the common mode, then follow one after the other, each with a
search of its own. In a corner check, every width is fixed and each cascode's gate-source voltage reads
the current it carries. The tail node, `V_b`, the two diode-side cascode nodes and the share then read
each other and settle as one set, and `V_a` comes after them.

A solved parameter whose relation the analysis places in no set (one whose relation does not read
it, which validation refuses) is searched alone, and still ordered by what it reads: it comes after
the parameters it reads and before the ones that read it.

The order of the searches and the order of the calculation come from the same analysis, made with the
columns of the tables that the devices are sized on. After the last search, the engine reads every
relation again at the values found, also where another search failed. A parameter whose relation is
then not within its tolerance is not found, and the verdict is undetermined, never feasible.

#### A pair found by a search inside a search

Two solved parameters that read each other are found as one pair. The engine searches one of them,
the outer member, with the bracketed search of one unknown. At each trial value of the outer
member, it searches for the inner member with its own bracketed search, and then reads the outer
relation where the inner member landed. Of two members in different sheets, the one in the sheet
nearest the top goes outside. In one sheet, a node voltage goes outside, then a parameter in volts,
then the first in the search order, because a designer selects the voltage of one node and
calculates what follows from it. If that order finds nothing and proves nothing, the engine
searches the pair once more with the roles swapped. The inner relation can have a root over part
of the outer range only, and the first probes can all miss it.

A sign change of the outer relation, with the inner member found at both ends, shows that a root
exists. Without one, the pair has no solution only where the engine shows it over stretches of the
outer member, as for one unknown. The inner relation must move one way with the inner member over
each stretch. The two slopes of the inner relation then give the slope of the inner member with the outer
one. That needs a physical range for both members, so a pair whose inner
member is a ratio or a current is never proved. In a corner check, no pair is proved. Where the inner search finds nothing at a trial
value, the outer relation gives no number there, and the finding names that value and the inner
search's cause. That is never read as no solution.

Each search item of a pair found this way carries `nested: { outer, inner }` in its attributes, and
its finding says that the engine found the two by a search inside a search. A pair that fails
fails on its outer member, and the inner member waits on it. The finding also says that the engine
searched for the inner member at each value of the outer one it tried, and that the swapped order found
nothing either. An example of a pair is the tail node and the mirror error of the 5T OTA in a corner
check. The widths are fixed there, so the gate-source voltage of the pair reads its current.

#### A set of three or more, settled by sweeps

A set of three or more parameters that read each other is settled by **sweeps**. An example is the tail
node, the output split and the two cascode nodes of the cascode-compensated two-stage OTA in a corner
check. Each sweep
searches every member in turn, in document order, the others at their current values. The set has
settled when every member's relation, read from the sweep's last evaluation — where every member
sits at the value it landed on — is within its tolerance: each member within its tolerance of
its root, by its slope, given where the others ended up. On the demo device, the
library's sets of three or more settle in two or three sweeps from the middle of each range. A
cascode that is short of saturation makes its set need more. The number of sweeps is a cap stated before the solve starts — 20 by default (`solveSweeps`, see
[Solver settings](#solver-settings)) — never "until it converges": a set still moving after 20
depends on itself too strongly for repeated one-unknown searches, and the solve says so — `did not
settle in 20 sweeps`,
naming the members and the largest move in the last sweep, in its own unit — rather than iterating
further. Where the moves grow from one sweep to the next, a member can also find nothing beside the values
that the others moved to. The set did not settle then either, and a wider range does not help. Every member starts at the middle of its range, never at its stored value, so the answer
does not depend on what the sheet was saved with.

A member that finds nothing inside a set — no root, or nothing that evaluates — found it with the
others wherever they happened to stand. On the first sweep, where members it reads may still sit at
the middle of their ranges, it is put back at the end of that sweep's order and searched again once
others have landed, and again after that while something new has landed since it was last put
back; each putting back needs a new landing, so this ends. So the member a document lists first is
not judged at values only its partners' starting points gave it, and the three-member sets tried
settle at the same answer in any order. A member that still finds nothing
when nothing more can land says nothing about the set either, so it is reported as the set not
settling, with the member's own reason inside the message, never as that member having no
solution. A budget that ran out is never put back: nothing the others do gives it back. Each member is searched with its own relation,
and a relation that reads its parameter only through another member — one the parameter does not
move while the others stand still — cannot be searched at all: pair each parameter with a relation
it moves.

#### Node voltages that follow from known sizes

In format version 3, the engine finds node voltages together where each transistor around them has a known
width and length. This is the case at a second condition, at an end of an operating range, and with typed
widths. An example is the 5T OTA at a slow corner, where V(tail) and V(mir) are not known yet.

Each of these voltages starts with the full range between the lowest and the highest voltage of the sources. A
node that only gates connect to can lie beyond the sources, because no current keeps it between them. An example
is the input of an OTA that a feedback loop moves. Its range is wider at both ends, by the largest voltage in
the tables.

The engine then removes each part of a range in which Kirchhoff's current law cannot hold:

1. It takes a part of one range, for example the upper half of V(tail).
2. It reads the smallest and the largest current of each transistor over this part and over the present ranges of
   the other voltages. The current rises with V_GS and V_DS and falls with V_SB, so two points of the table give
   both.
3. If these currents cannot add up to zero at a node or around a group of nodes, this part holds no operating
   point. The engine removes it.

In the upper half of V(tail), the input pair carries less than the smallest current of the tail source, so this
half goes. The engine repeats the steps until each range is narrow. Where the ranges stop shrinking, it halves
the widest one and goes on with both halves. It starts from no guess, and no order of the voltages changes the
result.

In some tables, the current falls at a few points where it should rise, for example because of noise. The engine
looks for such points in the table first. It takes them into account in the limits of the current.

The engine uses an operating point that it finds in this way under three conditions:

- It tried every part of the ranges. Where several operating points are left,
  [the sheet chooses one](#several-operating-points).
- The relation of each of these voltages also holds in the calculation of the sheet. The two sides differ by
  less than `solveTolRel` times the larger one (see [Solver settings](#solver-settings)). The voltages are known to
  about 4e-14 V. So the two sides can also differ by as much as such a change of the voltages moves them. This is a
  large part of a current where a transistor has almost no drain-source voltage, for example in an inverter whose
  output is at a supply.
- No transistor has a declared simplification.

Past an end of its table, a transistor has only wide limits, so a part of the ranges can stay open. The engine
then looks at the voltages at which each transistor is inside its table. The sheet has numbers only there. If the
engine can try all of these voltages, it uses the operating points that they give. If they give none, the
voltages fail with the cause `no-point`, and the verdict is undetermined. The reason names a transistor that may
have to leave its table, for example "The gate-source voltage of transistor M2 may have to be above 1.8 V, where
its table ends."

Two kinds of voltages keep their own search there, because it can still find a value or give a better reason. The
first is a voltage that is the only unknown of its part of the circuit. The second is a voltage that the sheet
calculates without the one past the end of a table.

If the engine cannot try all of them either, it searches for the voltages one after another. It also does this
where Kirchhoff's current law does not give the voltages. An example is a differential pair whose tail transistor
gets its gate voltage from a required `M5.gm`. Another example is a voltage source whose value is a formula of a
node voltage. The result then has the note `sheet-operating-points`, for example "Not every value of V(tail) and
V(outp) was tried. Another operating point is possible."

The point that the engine finds in this way can miss a critical requirement or a stated region, and another one
could still pass. Voltages that depend on one another then fail with the cause `several-points`, and the verdict
is undetermined. A voltage that is searched alone looks for its other solutions first.

An ideal current source can take a node beyond all the sources. So if no operating point has every node between
the lowest and the highest source, the engine looks again. Each range is then wider at both ends, by the largest
voltage in the tables, and each transistor has to stay inside its table. If exactly one operating point is left,
the sheet has its numbers, and the check of the current source fails. An operating point does not count if it
takes a voltage to find beyond the range that the nodes around it permit. A single voltage then keeps its search,
which gives the answer. Where several voltages have only this operating point, the reason names the voltage that
lies beyond its range, and gives its value there.

If the engine removes every part of the ranges, the circuit has no operating point on these tables. The engine
then takes each group of voltages that depend on one another by itself. A group that has an operating point keeps
it. Where several voltages have none together, all of them fail with the cause `no-point`, and the engine does
not search for them. A single voltage without a solution keeps its search, because that one says how close it
came.

The verdict follows from the same steps with the [error of the tables](#a-circuit-without-an-operating-point):

- If this error does not allow an operating point either, the circuit has none. The sheet is infeasible at the
  design point. At any other point, the sized design has no operating point, so the sheet is non-compliant.
  Where the part without a solution has to hold a required voltage, the engine looks at this part again without
  that voltage. If the part can have an operating point then, the verdict of that point is `non-compliant` and not
  `no-operating-point`.
- If this error allows one, the verdict is borderline.
- If the engine could not compare the two, the verdict is undetermined, and the reason says why.

Where a feedback loop has to hold a voltage, the reason also gives the two voltages that the loop can reach. For
example, no V(inn) gives a V(out) of 400 mV, and V(out) is 453 mV with V(inn) at 1.8 V and 1.8 V with V(inn) at
0 V. The proof covers each V(inn), also one above the supply.

In all other cases, the engine searches for the voltages one after another, as the sections before this one
describe. It does this too for a voltage that waits for a different searched value, for example for a current.

#### Several operating points

A latch, a comparator with a cross-coupled load or a Schmitt trigger can have several operating points with the same
sizes and the same inputs. Kirchhoff's current law holds at each of them. The engine finds all of them and
calculates the sheet at each one. The critical requirements and the regions of the transistors then decide. A
point passes if each of them holds there.

| Points that pass or could pass | Result |
|-|-|
| one | The sheet shows this point, with the verdict that it has there. |
| two or more | The voltages that differ between the points fail with the cause `several-points`, and the verdict is undetermined. A requirement on one of these voltages chooses a point. |
| none | The sheet shows the point that misses the least. |

A point could pass where the sheet could not be calculated at it. If its voltages show that a transistor is outside
its stated region there, it fails. No requirement chooses between points while one of them could not be calculated.

These comparisons find the point that misses the least. Each one is used only where the ones before it give no
difference:

1. The point with the fewest transistors outside their region and the fewest current sources with less than 0 V
   across them.
2. The point whose largest miss is the smallest. The miss of a requirement or a range is the difference of its two
   sides, as a part of the larger one.
3. The point with the fewest misses.
4. The point that takes the most current from the sources.

For example, a latch has to hold both outputs above 0.9 V, and its balanced point is at 0.89 V. This point misses both
requirements by 1 %. Each other point misses only one of them, but by more than 90 %. So the sheet shows the balanced
point, and the verdict is borderline if 1 % is less than the error of the tables.

This example is a latch at 1.2 V, with two transistors of 1 µm and two resistors of 50 kΩ:

```json
"transistors": [
  { "name": "M1", "type": "n", "d": "a", "g": "b", "s": "gnd", "b": "gnd", "L": 5e-7, "W": 1e-6 },
  { "name": "M2", "type": "n", "d": "b", "g": "a", "s": "gnd", "b": "gnd", "L": 5e-7, "W": 1e-6 }
]
```

On the demo device, V(a) can be 27 mV, 576 mV or 1.2 V. Each transistor has to be in saturation where the sheet
states no region, and this is so only at 576 mV. So the sheet shows this point. With `"region": "none"` on both
transistors, all three points pass, and the verdict is undetermined. The requirement `V(a) >= 1` then chooses the
last one.

The points are compared without the error of the tables. The choice is made anew at each condition and at each end
of the operating range. The sheet is calculated at 32 points at most. With more points, the verdict is undetermined.
A run on slightly different tables, for example for the error of the tables, takes the point that is nearest to the
one of the design. If the circuit has another number of points on these tables, that run gives no number.

`operatingPoints` in the result, and in each entry of `rangeEnds`, lists the points. It is absent where the
circuit has only one.

| Field | Meaning |
|-|-|
| `shown` | The place in `points` of the one that the result is calculated at. Absent where the sheet does not choose one. |
| `passing` | `fits` is the number of points that pass. `by` is `region` where a region fails first at each of the others, and `requirement` otherwise. Absent where none passes. |
| `unknown` | The number of points that could pass, because the sheet could not be calculated there. Absent where there is none. |
| `points[].nodes` | The voltage of each node. |
| `points[].supplyCurrent` | The current that all sources deliver together. |
| `points[].misses` | What does not hold at the point. |

##### A point that the circuit leaves

At the balanced point of a latch, the smallest disturbance grows, so a real circuit does not stay there. A
designer still needs the numbers of this point, because its gm sets how fast the latch decides. So the sheet can
read feasible there, and `leavesPoint` in the result is `true`.

The engine reads this from the conductances at the operating point. Row i of their matrix has the current that
leaves node i, and column j has the voltage of node j. The nodes that a source holds are left out, and so is each
voltage that the sheet finds at an input. If the determinant of this matrix is negative, a disturbance grows,
whatever the capacitances are. This takes only that each node has some capacitance to a node with a fixed voltage. A
determinant above zero shows nothing, because a ring oscillator has that too. So the engine never says that a
circuit stays at a point.

A feedback loop outside the sheet can keep a circuit at a point that it would leave without the loop. A sheet with
[`feedback`](#feedback-outside-the-sheet-feedback) gives neither the gain of the loop nor the way that it moves its
port. So `leavesPoint` is absent for such a sheet.

`leavesPoint` is `true` only if the determinant is negative with the error of the tables too. The engine finds the
error of each gm, gmb and gds from the shifted tables, at the node voltages that these tables give. Each
conductance can then be off by its own error, in any combination. If the sign can change, `leavesPoint` is absent.
It is `not-compared` in a result that is not compared with the error of the tables, such as one step of a sweep.

#### Solved parameters of a block

A block is a part of the circuit like any other, so the sheet at the top searches for every solved
parameter, also for those inside its blocks. A block searches for nothing itself. The order of the
searches follows from which parameter reads which, not from the sheet that holds it. A block's
report still carries the values found for its own parameters, and how their searches ended.

Parameters of a sheet and of a block can read each other. At each trial value of the sheet's
parameter, the engine then searches for the block's parameters again. So `P + Q = 1` in the sheet and
`Q = P/2` in the block give `P = 2/3` and `Q = 1/3`. Where the search in the block finds nothing at a
trial value, the block publishes nothing. The relation in the sheet then gives no number at that
value.

### A declared simplification (`simplifications`)

A sheet is always solved and judged on its [full circuit](terms.md#full-circuit). Every verdict,
check and reported number is about it. A sheet may also declare
[simplifications](terms.md#simplification), and is then solved a second time on its [simplified
circuit](terms.md#simplified-circuit). The engine never applies a simplification the sheet does not
declare.

```json
"simplifications": ["no-channel-length-modulation"]
"simplifications": [{ "name": "no-channel-length-modulation", "vds": "VDD / 2" }]
```

Under `no-channel-length-modulation`, each transistor the declaration covers that is not
diode-connected is read at a drain voltage equal to its own gate voltage, the diode diagonal its
table already gives a diode-connected device. This drain voltage needs no input, and it keeps the
transistor in saturation. A diode-connected transistor already sits there, so a mirror copies its
current exactly. The other transistors move a little, because they are also read at this drain
voltage. The object form types the drain voltage instead: an
expression of numbers, constants and typed parameters of the declaring sheet, in the sign
convention of the givens' own `vds`. One typed number reads every covered device at that signed
value, so on a tree that mixes n- and p-channel devices on signed tables, declare the typed form on
each block entry rather than once at the top; validation warns where one typed declaration covers
both channel types. In a sheet file, the number is the size of the V_DS, and each transistor gets the sign of
its type. So one number holds for a whole sheet. An object without `vds` is there the same as the name alone.
A diode-connected transistor is the same on both circuits.
Declared on a sheet, it covers that sheet and every block below it; declared on a block entry, it
covers that block and the blocks below it. The declaration nearest a device is the one it is read
under.

Where a declaration covers a tree that solves something, a run of the sheet does three things:

1. it solves the simplified circuit on an evaluation budget of its own. It searches the sheet's own
   solved parameters one at a time, in the order the structural analysis gives under the
   simplification that covers the sheet (`analyzeStructure` with `assume`). The parameters inside its
   blocks take their places in the same order. Every relation is read again after the
   last search; one that no longer holds means the order missed a dependency, and the simplified
   values are not used (`order-failed`). Where the declarations leave parameters that read each
   other, nothing is searched (`not-separated`), and the report names the simplification that,
   declared on the sheet, would separate them.

   In a sheet file, the wiring says what is searched for, and the simplified circuit has searches of its own. No
   current of it depends on a V_DS. So a voltage that the full circuit searches for can follow without a
   search, such as the output voltage of a stage with a resistive load. Or no current depends on it, such as the
   output voltage of an amplifier without feedback. Such a voltage has no value on the simplified circuit, and
   the report names it under `undetermined`. Each such voltage also leaves one balance of currents that no search
   meets. If the values found do not meet it within `kclTolRel`, the outcome is `not-found`, and
   `unmet` names the balance;
2. it solves the full circuit with the same searches and the same fixed number of repetitions as
   with nothing declared. This is the result. Where the simplified circuit found every solved
   parameter, a group of the sheet's own parameters that read each other is searched one member at
   a time with the others held at their simplified values rather than at the middle of their
   ranges. A value is held only where it lies inside the range the full circuit's wiring allows its
   node with the others at theirs: the simplified circuit does not read a drain, so it can put two
   nodes in an order the full circuit cannot, and both are then held at the middle. Before the
   searches, the full circuit is evaluated once with each member where it would be held; if a
   device cannot be sized there, every member is held at the middle instead, and the report names
   that device and why. Each search still brackets its own range and takes no starting value.
   After any other outcome every member is held at the middle, as it would be with nothing
   declared. On the library sheets without their netlists, on both test devices, the result was the same either way to
   within 4 parts in 10 million, in the same number of repetitions. The report says which start
   each parameter had;
3. where every solved parameter was found on the simplified circuit, and none is `undetermined`, it evaluates the full circuit
   once more with each of them held at those values, and reads each relation of the sheet there:
   what the simplification costs. For a sheet file, the report says it in the terms of the circuit, for example
   "1.04 times as much current enters node src as leaves it".

Steps 1 and 3, and the start of step 2, are reported beside the result, as `simplified` on the sheet result (see
`SimplifiedReport`), and `simplifiedText` gives their sentences. The simplified solve's search and
device items stay in that report and never join the result's own list. The verdict reads them only for a
proof, as described below. A
solution on the simplified circuit says nothing about the full circuit: the five-transistor OTA on
the realistic device at a common mode of 1.6 V has a tail node on the simplified circuit and none
found on the full one. Held runs, range ends and runs that hold solved values solve no simplified
circuit.

Where parameters that read each other do not settle on the full circuit, whether or not anything
is declared, the result names each simplification under which the analysis finds them apart, so
the designer can declare it. The engine applies none.

**A proof on the simplified circuit can decide the verdict.** Sometimes a search of the full circuit finds
nothing and proves nothing, or a transistor is outside its table. The same sheet with drain effects ignored can
still be proved to have no solution. An example is a telescopic OTA whose input voltage is too low for its tail
node. The verdict is then `infeasible`. `verdict.circuit` is `simplified`, and `verdict.failed` holds the search of the simplified
circuit with its proof. The items of the result keep the cause of the full circuit. The text of the verdict
starts with "With drain effects ignored", and it ends with "Drain effects are ignored here. With them, the
tool found no design and no proof."

The full circuit decides wherever it has a design or a proof of its own. A critical requirement that fails
decides too, and so does a borderline result. A mistake in a line, a value left to set, one statement too
many, an imposed value or currents that do not balance leave the verdict undetermined, as they do without
the declaration. A block that declares a simplification follows the same rule.

Validation refuses a name that is not a simplification the engine evaluates (today only
`no-channel-length-modulation`), so a declaration is never silently ignored; a typed drain voltage
that reads anything but numbers, constants and typed parameters; and the bare form over a
transistor whose givens declare it in triode, where the fix is to type the drain voltage. Where a
device's gate voltage lies past the drain voltages its table holds, the bare form cannot read it,
and the simplified circuit's report says so, with the same fix.

## A node under a gate (`hold`)

A cascode's source, a pair's tail, a follower's output: each sits one gate-source voltage below
a gate. Two things can be stated about such a node — where it sits, or where its gate is — and
they are the same single choice. When the sheet provides the gate bias, write a `designConstraint`: the node is
solved so that node plus gate-source voltage equals the bias. When it does not, state the node
and add a `hold`:

```json
{ "name": "V_a", "value": 0.55, "min": 0.46, "max": 0.85, "unit": "V", "role": "choice",
  "hold": "V_a + casc_n__vgs",
  "note": "the input drain and the cascode source" }
```

At the design point nothing is solved. The parameter keeps its value, it can be edited and swept,
and the result reports what the hold expression came to (`holdValues`: here the cascode gate bias the
design needs). In every **corner check**, the sized design at a range end or another
condition, the roles swap: the expression is kept at that value and the node is
re-solved between `min` and `max` — and, where they hold no root the circuit allows, over the range
the wiring puts the node in (see [The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)) —
by the same search a
`designConstraint` uses. That is what the circuit does: a bias line holds the gate, and the node
under it moves with the condition. Without the `hold`, a range end would keep the node and let the
gate voltage drift.

The expression must be a sum of terms in which the parameter appears **exactly once**, on its own
or multiplied by a number: `V_a + casc_n__vgs`, `V_b - abs(casc_p__vgs)`,
`V_mir - V_casc + casc__vgs`. The check is on the shape, with no algebra attempted, so the
parameter's own term is there to read. Any other relation is a `designConstraint`.

| situation | result |
|-|-|
| the parameter appears twice, inside a function, divided, or not at all | validation error — write the relation as a `designConstraint` |
| the parameter also carries `designConstraint`, `solveFor` or `class` | validation error — a parameter takes one of the three, and the class of a node under a gate is derived |
| `min`/`max` inverted, or missing where the parameter is no voltage, and no device's length or gm/ID | validation error — the range is required (see [A solved parameter with no range](#a-solved-parameter-with-no-range)) |
| a range end sets the parameter | validation error — the range end re-solves it, so the override would be discarded |
| a parent passes a value into a node its child holds | warning — the value is used at the design point, but a range end re-solves the node inside the child and the parent's own value does not follow. Hold the node on the parent |
| the expression reads a name nothing on the sheet provides | the design point fails (nothing to hold it at), and validation names the name |
| the hold expression does not evaluate at the design point | undetermined — there is nothing to hold it at |
| at a range end, the expression barely moves across the range | that end is undetermined, "numerically unresolved" — the rest of the expression cancels the node's own term, so no node voltage is singled out |
| at a range end, the node has no solution in the range it searched — the wiring's or the author's — or does not settle | that end is undetermined, with the search's own message |

A `hold` keeps the **design point's** gate voltage. A gate bias that itself moves with the
condition — a replica that tracks the device — is a provided bias: write it as an expression and
constrain the node to it with a `designConstraint`.

Because an ideal bias stands in for a bias line that never moves, every run of the sized design —
each range end, and each process condition other than the one the design is sized at — carries
one `sheet-ideal-bias` warning per gate a `hold` keeps, naming the device, the value and the hold:

    the gate of "casc_n" has an ideal bias at its design-point value, 0.987 V (the hold of "V_a", V_a + casc_n__vgs) — a real bias branch would move it with the corner or condition, so the figures at this point are approximate

The design point carries none, nor does a hold that balances two currents (below), which holds
no gate. A child's ideal bias is reported at its block path. The panel shows the warning on the
range-end chip (⚠, and in its tooltip) and on a checked condition's row.

### A current the design point chooses

A device given its gate voltage, a current and no width says two things the design point cannot
tell apart and a sized design has to: whether its **gate** is the fixed thing — the PMOS of an
inverter, on the NMOS's gate and carrying the NMOS's current — or its **current** is, with the gate
voltage typed as an operating point. In a corner check it is held at its width and that
current, as a current source, unless the sheet declares otherwise. The declaration is a `hold`
that reads the device's current, with the balance as the expression:

```json
{ "name": "I_bias", "value": 20e-6, "min": 2e-6, "max": 200e-6, "unit": "A", "role": "choice",
  "hold": "I_bias - p__id",
  "note": "the bias current, typed at the design point; in a corner check, the current both devices carry" }
```

with `id` among the PMOS block's `provides` (for the sheet's own device the hold reads `id`).
That hold does two things. It declares the PMOS's gate the fixed thing, so in a corner check
the PMOS is held at its width and **its gate voltage**, and its current is read from the table (see
[What "the same design" means at a range end](#what-the-same-design-means-at-a-range-end)). And it
fixes the typed current there: at the design point the balance reads zero by construction (the
PMOS was sized to carry `n__id`) and `I_bias` is an ordinary input; in every corner check the
balance is held at zero and `I_bias` is searched between `min` and `max` — the NMOS, held at its
width with `I_bias` through it, settles its gate voltage, the input voltage, and the PMOS at the
supply less that carries what the table gives, until the two agree. The inverter keeps its supply,
and its current and input voltage follow the condition.

| situation | result |
|-|-|
| a hold that reads a device's current does not read zero at the design point (`2*I_bias - p__id`) | the run fails closed: a current balance must be zero where the design is sized, and the message says what it read |
| in a corner check, the hold param reaches no current but the balanced device's own | validation error — solving it to the balance would move nothing but its own number; give the param to the device it programs |
| a no-width device given a gate voltage and a current that is not a number, and no hold on its sheet reads its `id` (a balance) or its `vgs` (its gate kept on a node) | `sheet-ideal-current` warning: in a corner check the device keeps its typed current as an ideal current source. It names both ways out: a series partner on a shared gate gets a hold that balances the two currents, on the typed current that sets them (`"hold": "<that param> - <device>__id"`); a mirror copy of a reference gets the reference's width and gate voltage (`W`, `vgs`), so its current follows the data |

The warning is raised for blocks, through the parent's overrides, and for the sheet's own device at
the top of a tree; a child's own device is asked about from its parent's block, where the holds
that could settle it are. A current given as a number is a source by statement and draws nothing.
A diode connection — `diode: true`, or its gate on its drain node — is not asked about: its gate is
its own drain, so held at its width and the current fed into it, its gate voltage is read from the
table as the circuit's would follow.

## The operating range (`operatingRange`)

A sheet that claims a RANGE — "this amplifier accepts any input common mode in
`[CM_lo, CM_hi]`" — used to check the claim with linearized advisory requirements, which could only
estimate the ends from the evaluated point. `operatingRange` checks them directly:

```json
"operatingRange": [
  { "name": "cm-lo", "set": { "CM_dc": "CM_lo" } },
  { "name": "cm-hi", "set": { "CM_dc": "CM_hi" } }
]
```

Each range end re-evaluates the WHOLE sheet once more with the named params' values overridden.
A `set` expression reads only numbers, constants and the typed params of the same sheet, because
the designer defines a range end by numbers. An equation, a value that a block provides, a device
quantity and a param that the engine solves, constrains or holds are not typed values. An
expression that reads one of them is a `sheet-range` error, which names it and says to type the
value (`setReads` in `src/sheet/validate.ts`). An expression may read a param that the same end
replaces, and it then reads the value of the design point. So `{ "I_ref": "1.05*I_ref" }` sets a
current 5% above the typed one. A range end is a compliance point, so the run is not free to
build a new design there: every device in the tree is held at the width and length the base run
sized it to, and what re-settles is the bias. That re-settling is the machinery the engine
already has — the solves run again over their full stated ranges, `vds` subtractions re-evaluate
against the moved nodes, each transformed device's `vgs` — or, for a device held on its gate
voltage, its current — comes back out of the lookup at its sized width — with its own children and
its own solver budget. Both tree-key separators are reserved:
check ids, range-end names, AND block names may contain neither `@` nor `.` — every one of them
becomes part of a key in the single map check outcomes share (a range end's check is named
`cm-lo@sr-spec`), and a name carrying a separator could silently shadow another check's
result (validation refuses them).

### The operating axes (`operatingAxes`)

A claim over several givens at once — a supply from 1.62 V to 1.98 V and an input common mode up
to 0.45 V below it — is a box, and its corners are where it is checked. Each axis names one param
and its two ends:

```json
"operatingAxes": [
  { "param": "VDD", "lo": "1.62", "hi": "1.98" },
  { "param": "CM_dc", "lo": "1.0", "hi": "VDD - 0.45" }
]
```

Every corner — each axis at one of its ends, 2ⁿ of them for n axes — is one more range end,
evaluated exactly as a named one is, on the sized design. The corners come first, the first axis
varying slowest, and then the named ends of `operatingRange` in document order; every reader (the
result, the sweeps, the coverage tables, the condition runs) lists them in that order. A corner is
named by the end of each axis it is at, joined by commas (`VDD=lo,CM_dc=hi`); that name is its
`name` in `rangeEnds`, its `rangeEnd` in a compliance point, and the prefix of its check ids
(`VDD=lo,CM_dc=hi@sr-spec`). Its report also carries `corner`: each axis's param, its end, and the
value it took there, in axis order. A named end's name may therefore not contain `=`.

- `lo` and `hi` read only numbers, constants, typed params, and other axes' params. An end that
  reads another axis takes that axis's value at the same corner, so the axes are set in the order
  they read each other, document order breaking ties. Two axes that read each other's params, or
  one that reads its own, have no such order, and validation names both.
- An axis may not move a param the engine solves or holds, nor one that is not a param.
- Where an axis's low end lies above its high end at a corner, that corner claims no range and is
  undetermined; the other corners still run.
- A design value outside its own axis is a warning, not an error: every corner still runs.
- Any validation error in the axes withholds every corner. The design point keeps its own results,
  and the sheet reads as it does for a validation error about one range end (see below).

A sweep reports whether its samples were asked at these points (`range`: `checked` or
`not-checked`); unchecked, each sample is the design point alone. The map of two choices always asks at
them.

**Each range end has its own verdict, and the verdict of the sheet follows the worst of them.**
`verdict.verdict` of the end is one of five words:

- `compliant` — the sized design was calculated there and every critical check holds.
- `non-compliant` — a critical check fails there, or the circuit cannot hold a required voltage. The end's own
  `checks` hold the failing ones.
- `borderline` — what fails there misses by less than the error of the table (see
  [A verdict within the table error](#a-verdict-within-the-table-error)).
- `no-operating-point` — the engine proved that the sized design has no operating point there (see
  [The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)).
- `undetermined` — the engine did not find the answer, and `error` says why:
  - a solve found no solution in the range it searched — the author's or the wiring's (see
    [The range a node voltage is searched in](#the-range-a-node-voltage-is-searched-in)) — or did not settle: no
    tail-node position the search read produces `CM_lo`, or the solved params that read each other
    did not settle. Nothing was measured, so this is not a failure of the
    design; widen the range, or read it as the tool's limit rather than the circuit's;
  - a `set` expression did not resolve to a number;
  - a device was asked for a point its table does not hold: a `vds`, `vsb`, length or supplied
    gate voltage past the table, a diode-connected device whose gate voltage lies past the
    characterized `vds` range, or a device held at its width whose current, or
    transconductance, would need a gate voltage past either end of the swept `vgs` range. The
    device is not sized, the end carries the records in `outside` and their words in `error` (see
    [A read beyond the table](#a-read-beyond-the-table)), the same as at the design's own
    operating point. (Float rounding is not a read beyond the table: a value within 10⁻⁹ of the
    axis span of an end node reads that node.)
  - the table has no sweep for a bias the sized design sits at there, and was not taken at that
    bias — a range end that lifts a source above its body on a table with no `vsb` sweep. The
    device is refused (see [The operating point](#the-operating-point-vds-vsb)), and `error`
    carries the refusal, under the block's name when the device is a block's. A refusal comes
    before anything else that went wrong at that end: with a device missing, a solve that then
    did not land, or another device that then ran out of table, is a consequence and not a
    finding. Where the refused device hangs under a node the engine re-solves, the solver's
    message among that end's `warnings` says a device was not sized there. Where the same thing
    happens at the design's own operating point the base run gives no design, and no end is
    calculated;
  - in a corner check, a device's current density falls below the bottom of the swept `vgs` range: it would
    sit at a gate voltage nobody characterized.

A range end that the engine did not calculate has no `verdict`, and the screen writes `not
calculated`. There are three reasons:

- The base run gave no design to check. The base run has a design when every device, search and
  sheet item is `ok` at every depth (`hasDesign` in `src/sheet/states.ts`). A search that `imposed`
  sets to a given value counts as `ok`, and each range end holds it at that value too. A value with
  no number, or a requirement that fails, leaves the hardware in place, so the ends still run. A
  search that fails found no design, and the result withholds what it did not find (see the solve
  outcomes above). So there is no hardware to hold.
- The design rests on a voltage classed `assumed`, so the base run does not determine the design.
- The entry of the end is not valid, for example its `set` names a value that is not a parameter.

A check FAILURE at the centre does not stop the range ends being run — a design that misses a
spec is still a design, and whether it holds across its claimed range is still a real question.
The verdict of the sheet covers the design point and every end (see [Two questions: feasibility, and
compliance](#two-questions-feasibility-and-compliance)). A script that needs the design point alone
reads `designPoint`.

A validation error about one range end is a problem of the sheet, not an outcome at that end. That
end is not calculated, and its own list carries the finding. The other ends keep their results
(`runSheet` in `src/sheet/index.ts`). The verdict of the sheet then reads undetermined and names
that end, unless a requirement fails or the design is infeasible (`runVerdict` in
`src/sheet/items.ts`). A validation
error about the operating axes applies to every corner in the same way. A validation error about
the sheet as a whole leaves every end not calculated.

What the range ends do and do not establish: they are the **endpoints**, exactly. The interior
follows only where the outcome is monotone toward the ends — true of the saturation mechanisms
that end a CM range, not a theorem about arbitrary checks — so the sweep remains the authority on
the full landscape. Costs and semantics to know:

- Cost is `(1 + range-end count)` full evaluations wherever the sheet is evaluated with its
  range — the sheet's own run, each sample of a checked sweep and each design of a map — except where the base
  run did not stand, which costs one. A 21-point sweep of a sheet with a design constraint goes
  from ~0.6 s to ~1.8 s with two ends. A sweep evaluates the range ends only when you
  give `range: 'checked'`, because the default is `not-checked`. The search of the topology picker
  reads the design point. Its last step, which lowers the current, also asks each end.
- A composed child's `operatingRange` is **not evaluated** (validation warns): in composition the
  parent typically drives the child's spec params, which would make the child's own range
  claim a fiction. Re-declare the claim on the parent if it should be asked there.
- `set` may not target an engine-solved param (`designConstraint`/`solveFor`) — the solve would discard
  the override; validation refuses it.
- The report carries the full story per range end: `verdict` (see above), `set`
  (the NUMERIC point that was asked about — the authored side may be an expression), `checks`
  and `blocks` (path-attributable outcomes), `solved` (where the engine-solved params landed;
  EMPTY whenever `error` is set, so a failed solve's probe is never reported as a landing), `warnings`
  (the run's own diagnostics, verbatim), `error` (present whenever the end's check outcomes are
  not findings about that point: the solver's message, the table's reach, the refusal), and
  `assumedSource` (see the fidelity notes below). An end that was not calculated carries no checks.
- In the 1-D sweep each range end rides as one aggregate curve (legended `complies at cm-lo`):
  the sized design's worst critical-check margin there, per sample, SKIPPING margins that sit exactly
  on zero — the end's own range check is parked there by construction (the snap) and carries no
  headroom information. A sample that is non-compliant at an end is not feasible.
  An end the design measurably fails without leaving a margin draws at the bottom clip; a
  sample whose end was not calculated, or is undetermined, leaves a GAP in the curve, because there
  is no margin to draw and the bottom clip would read as a failure.
- Range-end curves move along EVERY sweep, including a sweep of a param a range end overrides
  (the canonical kit sweeps `CM_dc`, which both ends set). Each sample holds its own sample's
  design, so what the curve traces is how the range-end margin of a changing design varies —
  not a constant redrawn. The caption on the chart says so.

### What "the same design" means at a range end

"Sized hardware" means fixed at the sheet's own level of description, which is worth stating
exactly — an author reading a green chip should know what it is and is not a statement about.

- **The geometry is held numerically, per device.** Givens that name no width — the common
  `(gm/ID, I_D)` form the library is nearly all written in — become `(W, I_D)` for the range-end
  run, at the width and length the base run sized, keeping the authored current expression.
  Givens that already name a width are left exactly as authored, which is what makes a gate tie
  survive: a `vgs` bound to another block's gate voltage re-reads that block's newly settled
  voltage at the end, so the two devices stay on one node. Width-first givens whose partner is
  an operating-point TARGET instead hold a ratio rather than a node, and reproduce the tie
  only under a drain-voltage move. Givens that name a gate voltage and no width, where a `hold`
  on their sheet balances the device's current, become `(W, vgs)`: the gate-voltage expression is
  kept, whatever it was paired with (a current, a transconductance) goes, and the current is read
  from the table at the sized width (see
  [A current the design point chooses](#a-current-the-design-point-chooses)); undeclared, a gate
  voltage is an operating-point spec like a gm/ID, and the device is held at `(W, I_D)`. Givens
  that name neither a width nor a current, and no balanced gate, have both held numerically, and
  the run lists those blocks in `assumedSource` — the sheet never said where their current comes
  from, so holding it is an ideal-source assumption, and the fix is to author the current.
- **A node under a gate is re-solved, and the gate keeps an ideal bias.** A parameter that carries
  `hold` is not kept at its design-point value: the expression it names — the gate voltage — is,
  and the node is solved again under it (see [A node under a gate](#a-node-under-a-gate-hold)).
  A node typed as a plain parameter is kept as typed, which holds the node and lets the gate
  voltage drift.
- **The geometry is exact; the small-signal numbers read off it are not.** Rewritten givens
  re-read `gm` from the table at the sized width instead of honouring the ratio the author
  wrote, so a range-end `gm` — and every quantity derived from it — sits an interpolation
  residual away from the base's, up to about 0.05% on the demo model, even where nothing about the condition
  changed. Read a base-against-end comparison with that floor already under it.
- **The authored current expression IS the hardware model.** `I_f = pcs__id - in__id`
  re-evaluates at the range end, and that difference is the folding node's current law. The one
  exception is a device held on its gate voltage because a hold balances its current: its
  authored current is the design point's, and in a corner check its current is the table's
  at that gate voltage, with the balance fixing the typed current that sets the other side. What a
  typed current does not model is a real source's own output resistance re-settling the current
  as its drain moves: a device handed
  `I_tail` carries exactly `I_tail` wherever its drain goes. A device written as a copy of its
  reference — the reference's width on the reference's gate, as the 5T OTA's tail device is —
  has its current read off the table at the drain voltage it sits at, so that re-settling is in
  the answer, and a device reading its current (`tail__id/2`) follows it (see
  [The author's contract](#the-authors-contract)). Re-settling a network beyond what the
  declared connections determine is out of scope here as everywhere else in this engine, and
  the sheet's authority ends where the lookup table's does. For typed currents, comparison
  against fixed-netlist simulation put the divergence at ~10% at the far ends of the shipped
  range claims, without changing any of their verdicts.
- **A device whose GATE is the fixed thing has to say so.** Bind `(W, vgs)` — or give `vgs`
  beside a current and no width and balance that current with a hold, which is held as
  `(W, vgs)` — and the gate tie holds under any
  move a range end makes — drain, body bias, supply, temperature — because the givens re-read
  the gate voltage the partner settles to there. Written any other way, the device is
  current-driven by assumption at a range end, and two devices sharing a gate node stay at one
  voltage only while the end moves `vds` alone. Validation warns when width-first givens sit
  under a range end that reaches them through any other path — a given gate voltage excepted,
  since that is the tie itself, and a current written as an expression the end reaches, since the
  current then follows what it reads and the table is read at it — and says so differently when
  the end reaches the givens' own
  `W` or `L`, because then the run is sizing a different transistor rather than re-biasing this
  one. Both are advisory. Where a range end changes a device's CURRENT, validation says that
  too, as a note and not a warning: a device given a width and no current, or held on its gate
  voltage by a balance, reads its current from the table, so it carries a different one once the
  end moves its drain or its gate, and so does every device whose current is written as a share
  of it. That is the circuit behaving as drawn;
  the note is there because a claim about the range rests on it. Separately, where a netlist puts
  two devices on one gate node and one source node while each is sized at its own operating point,
  the wiring check reports the loop they leave open — the netlist is never allowed to drive the
  sizing, only to point out that nothing does.
- **Where the transformation rewrites a device's givens, the data-ceiling verdict carries no
  information.** For the same reason its `gm` drifts low, its operating point is read out of the
  table rather than requested, so `gm/ID` is at or below the data ceiling by construction — that
  data-trust signal, one of the things that gates an ordinary sizing, is structurally absent there.
  The run's other diagnostics (a read beyond the table, which leaves the point undetermined) are what
  carry the trust question instead, which is why they ride the report verbatim. Width-first givens keep
  their authored operating-point spec, so the ceiling still gates them at a range end — unless that
  spec is a bound `vgs`, which reads the point out of the table exactly as rewritten givens do and
  is under the ceiling by construction for the same reason. Do not author a ceiling check on a
  gate-tied device; it can only report a pass. A block that only sizes one transistor needs no
  ceiling check at all (see [A block of one transistor](#a-block-of-one-transistor)). A ceiling
  check on a sheet's own device is authored against the `gm/ID` param (`gm_id_in <= ceiling`). At a
  range end that param no longer binds the device, so the check compares the base value with the
  ceiling of the table at that end. Its status there says nothing about the `gm/ID` that the device
  has at that end.

## Table error

A device is usually read between the stored points of its table, along a smooth curve through them.
The curve is not exact there, so each result of a sheet can be off by a small amount. The table error
is an estimate of that amount, made from the table alone. The real error can be smaller or larger.
The table error of a result only adds to it, and it never changes a number. A miss that is smaller than its
error makes the verdict borderline (see [A verdict within the table error](#a-verdict-within-the-table-error)).

### How it is estimated

Take one stored point out of the table and read it back from the points around it. The difference
from the stored value is the miss of that point. The read of a device spans a smaller gap than the
one the missing point leaves, so only a share of the miss counts. The engine then evaluates the sized
design on a table whose curves are all moved by their share. The change of a result is its table
error. The widths and the lengths are held, as in a corner check, so they have no table error.

For a read between two stored points that are `h` apart, at the fraction `t` of the way:

- Each of the two points gives one shift, `miss * (h/w)^q * 4*t*(1 - t)`. Here `w` is the distance
  between the two neighbours of the point that is left out. At a stored point the shift is zero.
- `q` is 2 along `vds`, `vsb` and `vgs`. It is 1 along the length, and in the first and the last
  interval of every axis. The first and the last point of an axis can't be left out.
- Along the length there is a third shift, which replaces the curve with a straight line between the
  two points.
- A curve is drawn on the logarithm of a quantity, and its miss is taken there too. Where the column
  changes sign, both are on the value. `gm` and `gds` are drawn through `gm/id` and `gds/gm`, so
  each of these ratios has a miss of its own.
- Between 0 V and the first stored `vds`, the current has no logarithm. Its curve there starts with the slope
  that the stored `gds` at 0 V gives it, and `gm/id` starts from the slope of the logarithm of that `gds` along
  `vgs`.
- One shift moves every quantity of every device on one table at once. So errors that cancel between
  matched transistors cancel in the estimate.
- On a moved table, the node voltages change a little. The engine first moves all of them together from their
  known values. Where this reaches no solution, it searches the full range.

The table error of a result along one axis is its largest change over the shifts of that axis. The
axes then add, and so do the tables, because the errors of an NMOS table and of a PMOS table need not be
alike. The axis `vgs` counts only where its steps are wider than 40 mV.

### A verdict within the table error

A requirement that fails by less than the table error of its margin makes the point borderline, because
the true value can be on the other side of the limit. Example: a gain of 23.69 dB misses a limit of
23.75 dB, and its table error is 0.44 dB. These rules hold:

- The estimate must not be too small here, because it decides a verdict. So each number that a failing
  requirement compares also takes the four shifts along the length that a [proof](#the-margin-of-a-proof)
  takes. It has this one error everywhere, for example in `values` and in `checks`.
- A miss that is larger than its error decides first. A point that has no answer comes next, and a
  borderline miss after it.
- A requirement that holds by less than its error still holds.
- Where a part of the error is not known, the calculated number decides, so the requirement fails.
- An advisory requirement never changes a verdict.

`runSheet` and `runConditions` give the final verdict. The error of the margin is `tableError` in the data of
the cause `fails`. On the first requirement that fails, `tableError.source.simulate` says what to simulate. It is
one transistor at its length where that length gives most of the error, and `'design'` otherwise.

One point that fails takes up to about 20 more calculations where a length lies between two stored ones, and
fewer at stored lengths. A script that runs many trials sets `trial: true` in the options of the run. The
verdict of each point then follows from the calculated numbers alone. `notCompared: true` on a verdict says
that it can still change. A [sweep](#sweeps) and a map work this way, so their samples never read borderline.

### The margin of a proof

A search that finds no root can prove that no design exists (see
[A search that finds no root](#a-search-that-finds-no-root)). The proof reads the same tables, so their
error can hide a design that just fits. The engine therefore repeats the proof on shifted tables. The proof
counts where both of these are true:

- The proof holds on each shifted table.
- The relation misses zero by more than the error of that miss, at the end of the range where it is closest to
  zero. The error is the largest change of the miss along each axis, and the axes add.

The margin is an estimate and not a bound, so a design that misses by little more than it can still exist. A
stored length settles it.

The engine shifts one table at a time, because the errors of an NMOS table and of a PMOS table need not be
alike. It takes the shifts of each interval that a transistor goes through between the two ends of the range.

Between two stored lengths, a device model can have a kink that no stored point shows. So a proof takes four
more shifts along the length:

- The straight line through the two stored lengths below the interval goes on into it.
- The straight line through the two stored lengths above the interval goes on into it.
- The curve keeps the value of the lower one of the two stored lengths around the read.
- The curve keeps the value of the upper one.

Some reads have no estimate, so a proof that rests on them does not count. One is a read between the two points
of an axis that has no others, except `vsb`. The error between two stored `vsb` is the larger change to the
curve of either one. The other is a read between 0 V and the first stored `vds` after it, at the end of
the range where the relation is closest to zero. That one counts where the step is 30 mV or less and the table
stores a `gds` at 0 V that agrees with its current. The curves then start from this `gds`.

A shifted table can also leave the relation without a number, for example where a transistor is then outside its
table. The proof does not count there either, and the result says that the tool found no value for the error.
A proof that does not count for one of these reasons leaves the verdict undetermined.

Where the relation misses by less than its error, the outcome is "no solution found (not proved)" and the
verdict is borderline. The result says by how much the relation misses. It also names the length to simulate, for example:
"It misses by 50 mV, and the error of the tables there is up to 63 mV. Transistor M1 has an L of 700 nm, between
the stored 500 nm and 1 µm. Simulate M1 at L = 700 nm to find out."

#### A circuit without an operating point

The [node voltages that follow from known sizes](#node-voltages-that-follow-from-known-sizes) have no single
relation whose miss can be compared. So the engine makes the limits of each current wider by the error of its
table, and it removes parts of the ranges once more. Nothing is left where the circuit has no operating point
whatever the error is within these limits.

The error of the current in one cell of the table is the largest change over the shifts of each axis, and the
axes add. A cell lies between two stored points of each axis. Some places need more than that. Leaving out
stored points of twelve real tables showed where:

- The error over a range takes in one cell more on each side.
- A shift along `vds` counts 1.5 times, and twice between 0 V and the first stored `vds`.
- A shift along `vsb` counts with its largest change within 100 mV of `vgs` on each side.
- Between two points of the finer table along `vgs`, the current is read along a straight line. The smallest
  current is lower by what this line can be above an exponential.

The engine does not compare the circuit with this error, and proves nothing, in these cases:

- The table of a transistor has only one `vds`, or only one `vsb` while its body is not on its source.
- A table does not show its error along an axis, as in the section before this one.
- The width of a transistor comes from a table, for example from a typed gm/ID.
- The sheet leaves the voltage of a supply open.
- More than 1,000 parts of the ranges would have to be tried.

### What a script gets (`tableErrors`)

`tableErrors` takes what `runConditions` takes, for one condition. The design is sized at the base
condition and held at the condition asked about:

```js
const [device] = groupDevices([table]);
const [centre] = tableErrors(sheet, device, conditionKeyOf(table.id), () => undefined);
centre.values.GBW; // { error, most }: the error in Hz, and the axis that gives most of it
```

It gives one entry for each point of the run at that condition, in the same order: the centre, then
each range end. The option `points` asks for the `'centre'` or for the `'ends'` alone. The estimate
can take up to fifteen evaluations of the sheet for each point. On the open sky130 tables a library
sheet takes between a few milliseconds and 9 seconds at one condition.

| Field | Meaning |
|-|-|
| `rangeEnd` | The name of the range end. The centre has none. |
| `values` | The table error of each value of the sheet, by name. A value of a block has the path of the block before it, for example `tail.id`. |
| `checks` | The table error of each check: of the left side (`lhs`), of the right side (`rhs`) and of the `margin`. The errors of the two sides can cancel or add, so the margin has its own. |
| `reads` | Each device that is read between two stored points of an axis: `{ device, axis, at, points }`. |
| `gaps` | What the errors at this point leave out, and why (see [No estimate](#no-estimate)). |

One table error is `{ error, most }`. `error` is in the unit of the value. `most` names the axis that
gives most of it, and the shift of that axis. A change within the [zero-margin
snap](#zero-margin-snap-and-the-fix-then-test-pitfall) is rounding noise, and it gives `error: 0`.

`tableErrorDevice` finds the device that causes most of one error. It shifts one device at a time,
and it names the device without which the least of the error remains. That remainder must be less
than half of the error. In a matched pair two large errors can cancel, and it then names none.

`sizingTableErrors` does the same for one transistor that `sizeDevice` sizes, without a sheet. It
holds the two quantities that size the transistor, so the width `W` has a table error there. It takes
the whole table and the voltages of the sizing:

```js
const errors = sizingTableErrors({ table, L: 5e-7, gm_id: 15, id: 20e-6 }, { vds: 0.55, vsb: 0.1 });
errors.values.W; // { error, most }: the error in metres
```

### Which numbers are marked

`tableErrorMarked` and `tableErrorMarks` say which numbers deserve a mark, by two rules:

- A number is marked when its table error is over 1 % of it. For a number in dB, the error is
  compared as the ratio it stands for, and 1 % is 0.086 dB.
- A check is also marked when its margin is smaller than the table error of that margin
  (`within: true`), however small the error is. The table can't decide such a check. Example: a gain
  margin misses its limit by 0.29 % with a table error of 0.38 %.

### No estimate

An error that is left out is never written as zero. `gaps` names each case, with its reason in `why`:

| `why` | Meaning |
|-|-|
| `two-points` | The `axis` of this `table` has two stored points, and the estimate needs three. The errors leave out that axis for these `devices`. |
| `first-step` | These `devices` have a drain-source voltage between 0 and the first stored point (`step`), and the table stores no `gds` at 0 V that agrees with its current. The errors leave out `vds` for them. |
| `no-result` | The sized design gives no result on a table shifted along this `axis`. The errors leave out that axis. |
| `no-answer` | The point is undetermined or not calculated, so there is no number to estimate the error of. |
| `no-design` | The sheet has no sized design. |

## Input range

The input range of a sized design is the lowest and the highest input common-mode voltage at which
every transistor stays in saturation. `inputRanges` calculates it and names the transistor that sets
each end. The range is a result: it changes no number, no check and no verdict.

A sheet has an input range when it solves a node for a typed input voltage. The relation of the solved
node has a typed voltage alone on one side, for example `CM_in = CM_dc`. Its other side reads the
gate-source voltage of a differential pair, or of one of its two transistors. The gates of the pair
sit on two inputs. An input is a node with a port, or a node that `levels` holds at that typed
voltage. A pair with an ideal current source on its source node has no input range, because that
source works at any voltage.

### How it is calculated

The widths, the lengths and the bias are held, as in a corner check. At an end of the range one
transistor has `|V_DS| = V_DSAT`. So that relation takes the place of the one that solves the node,
and the input voltage becomes a result. The same search then finds the node, between ground and the
supply. The range is not swept, so the ends do not depend on a step size.

- The transistors with their channel on the solved node are tried first.
- The saturation checks of the evaluation at an end show whether another transistor is out of
  saturation there. That one limits first, so its own end is found next.
- On some sheets another search of the sheet has no answer while that relation is in place. The end is
  then searched between two input voltages at which the design was already evaluated. The transistor is
  in saturation at one of them and out of it at the other, and each trial evaluates the whole design.
- Only a device whose region is saturation can set an end. A device that the sheet keeps in another
  region cannot.
- An end counts only when the design is also in saturation halfway from there to the typed input
  voltage.
- Where no transistor sets an end, the end is ground or the supply. Where a device is first read past
  the end of its table, the end is the last input voltage before that.

### What a script gets (`inputRanges`)

`inputRanges` takes what `runConditions` takes, for one condition. The design is sized at the base
condition and held at the condition asked about:

```js
const [device] = groupDevices([table]);
const [range] = inputRanges(sheet, device, conditionKeyOf(table.id), () => undefined);
range.low; // { value: 0.958, by: { kind: 'transistor', device: 'tail' } }
range.margin; // 0.042: the smaller distance to the range that the sheet asks for, in volts
```

The list is empty for a sheet with no input common-mode voltage. It has one entry, or one for each
value that the operating range sets beside the input voltage, for example each supply. One entry costs
four to twelve evaluations of the sheet. On the open sky130 tables a library sheet takes between 40
milliseconds and 3 seconds at one condition.

| Field | Meaning |
|-|-|
| `input`, `typed` | The parameter that holds the typed input voltage, and its value. |
| `set` | What the operating range sets beside the input voltage in this entry. |
| `rails` | Ground and the supply, from `levels`. |
| `low`, `high` | The two ends. When `low` is above `high`, no input voltage was found that keeps every transistor in saturation. |
| `asked` | The range of the input voltage that the operating range states. |
| `status` | `pass` when the asked range lies inside the ends, and `fail` when it does not. It is absent when nothing is asked, or when the known ends do not decide it. |
| `margin` | The smaller distance from an end of the asked range to the end on that side. It is negative when the asked range goes past that end. |
| `atLeast` | Set when the margin is taken from the end of a table, so the circuit has at least that much. |

An end with a number says in `by` what sets it:

| `by.kind` | Meaning |
|-|-|
| `transistor` | The `device` leaves saturation beyond the end. |
| `rail` | No transistor does, up to the supply or down to ground. |
| `table` | A device is read past the end of its table beyond this voltage. `outside` names the device, the axis and the values of the table. |

An end without a number says why:

| `why.kind` | Meaning |
|-|-|
| `out` | The `device` is out of saturation at the typed input voltage, and no input voltage was found where it enters saturation. |
| `inside` | The `device` is out of saturation at the input voltage `at`, and the voltage where it leaves saturation was not found. |
| `no-answer` | The design gives no answer there. `stop` lists the items that failed. |

`inputVoltage` reads the sheet only. It gives the name of the input parameter and the ids of the checks
that compare it with an end of the asked range.

## Sweeps

Two views trace a sheet across parameter ranges (both need finitely-bounded slider params):

- **One-parameter sweep** — walk one sweepable param across its `[min, max]` and, at each
  sample, plot every check's relative margin plus the verdict (`verdicts`). This is the classic
  feasibility-region view: wherever every critical check's curve sits at or above zero, the design
  meets its requirements. In a composed sweep, each descendant block's critical checks ride along with
  path-prefixed ids (`cs.headroom`), so the constraint that actually binds is on the chart wherever
  it lives.
- **One-parameter sweep at one condition** — `sweepAtCondition(doc, param, device, key,
  deviceOf, refs?, { base?, points?, settings? })` traces the same curves at one characterization
  condition. Without a `base`, or with `base` the same condition, each sample sizes the design
  there — the numbers `sweepSheet` gives on that condition's tables. With another `base`, each
  sample sizes the design at `base` with the swept parameter at its value and holds it at `key` — widths,
  lengths, currents and gate biases fixed, the operating point re-settled, exactly as a condition
  run holds it — so the curves are the sized design's margins there and its `verdicts` read
  `compliant` where that design complies. The result says which (`design: "sized" | "checked"`).

**The ends of a sweep.** Pass `{ ends: { min, max } }` to `sweepSheet` or `sweepAtCondition` to give
the two values that the sweep moves the parameter between. Without `ends`, they are the `min` and the
`max` of the parameter. A typed value of a sheet in format version 3 has none, so give them for it. A
sweep that has no samples says in `none` why:

| `none` | Meaning |
|-|-|
| `no-value` | The sheet has no parameter with that name. |
| `found` | The tool finds the value, so nobody sets it. |
| `no-ends` | The parameter has no `min` below its `max`, and `ends` gives none. |

**The words in `verdicts` say what was asked.** Give `range: 'checked'`, and each sample has the
verdict of the sheet, over its design point and its range ends. A sheet that declares no operating
range has the same words. Without the range ends, a sample of a sheet that declares some has the
word of its design point, for example `compliant`. The sheet is feasible only where every point
passes, and that sweep did not ask them all. A sweep in a corner check also has the words of a point.

**Where a swept parameter passes.** A one-parameter sweep can also say where along the swept
parameter the design passes, to better than the sample spacing: pass `{ windows: true }` to `sweepSheet` or
`sweepAtCondition` and the result carries `windows`, one per stretch of the range where every critical
check holds at the points that the sweep asks. An edge that lies between two
samples is located by halving the gap between them eight times — a ten-thousandth of the range at
the default 41 samples — and is the last passing value found, so a window never claims a value
that fails. Each edge inside the range names the critical checks that fail just past it (`below`,
`above`). An empty list there means that the engine has no design just past the edge, and
`belowStop` or `aboveStop` holds the cause, for example a device outside its table or a search
that found no solution. A spec written as an inequality is the
author's to place inside its window: `p_2X >= floor` leaves `I_REF` a window whose lower edge is the
current that puts the pole on its floor, and the parameter is set inside it, rounded the way the design
needs. Pinning costs a few evaluations per edge, each at the points of a sample, so a caller that scans many
parameters — the topology picker — leaves it off; the sheet panel asks for it on the parameter it
charts. A
stretch narrower than the sample spacing between two failing samples is not seen. A window covers one
condition. The [feasible range of a choice](#the-feasible-range-of-a-choice) covers every checked
condition and the ends of the operating range, so it can be shorter.

**Why a sample has no design.** For each sample of a sweep, `stops` holds the
failed items that leave it with no design. It is null where the sample has one. `stopClause`
and `stopLines` write an entry as text, for example "the engine found no solution for
V_tail". In a corner check, `unsized` marks a sample whose design has no size at `base`, so the
engine checked nothing at `key`. `failing` lists the critical checks that fail at each sample of a
one-parameter sweep. A check that fails only at a range end has the name of the end before its id,
for example `cm-lo@sr-spec`. The curve of a named result holds the item that each of its gaps waits on in
`on`. `gapGroups` counts the samples of each reason.

A margin says how much room a check has but not which choice moves it, so the core also exports
`sheetSensitivities(doc, table?, resolveDevice?, opts?)`: it re-evaluates the whole sheet a
step either side of each `choice` param and reports, per check, how far that check's margin
moved — the ranking a designer needs to know what to turn next. Each entry also carries
`results`: how each named result moves with that choice — the sheet's equations, its solved
values, and each block's provided values as the parent reads them (`amp__gain`). `relPerPct` on a
result, and on a check for its left side, is the relative change for a 1 % change of the choice: a
pure number, 1 meaning 1 % for 1 %. It is absent, with the reason in `why`, where the result is
zero at the design, the choice is zero, the result is withheld, or a probe did not give it. Every
figure is a difference of full evaluations, so it is as right as the sheet is.

`devicePropertySensitivities(doc, table?, resolveDevice?, opts?)` answers a narrower question:
which small-signal property of which device each formula leans on, and how hard. For each sized
device and each property its table holds (gm, gmb, gds, every capacitance, `sth`, `sfl`), it
takes that one property 1 % larger and smaller with everything else held — the sizing, every
voltage and current, and every solved value, imposed so nothing is searched again — and reads
each named result and each requirement's left side. It reads the sheet's formulas. It does not
size or solve the circuit again, so it is not what the hardware does when a property changes: a
real change of gds moves the operating point, and that is not in these numbers. A cell that is
exactly 0 means that the row does not move with the property. Its formula does not read the property,
or reads it where it has no effect, as the smaller side of a `max()`. Solved values, and requirements that no
property moves (requirements on voltages and regions), are refused as rows, with the reason. A
property the table does not hold is refused as a column, by name. `solvedReads` lists each solved
value whose own relation reads a small-signal property: held here, it would move with that
property in the hardware, so on such a sheet every row is a reading of the formulas alone. One
sizing that a block places several times is one device (`placements`): its property moves in
every placement together.

Two evaluation options carry this, and are open to other uses: `imposed` sets solved params to
given values, by name for the top sheet and by block path below it (`amp.V_x`), so an evaluation
is one pass with no search (`solvedValuesIn(result)` lists every solved value of a result in
that form); `perturb` takes one property of one device, named by its block path, a factor larger.
With both unset, an evaluation is unchanged. A run with imposed values names them (`imposed` on the
result and on each block's report) and carries one `sheet-imposed` warning saying the relations
that solve those values were not checked: its verdict is not to be relied on. A sizing that a
`perturb` reached says so in `perturbed`; a path that names no device, or a property the device
does not hold, moves nothing, and the view refuses that column. A requirement's cell is for its
left side, or for its right side (`side: 'right'`) where only that side moves.

## The author's contract

The engine evaluates what a sheet declares; it never solves a circuit. That division of
labor puts specific responsibilities on the sheet author. They are collected here in one
place, each with the check that catches a violation. The pattern throughout: the author
states the bias plan honestly, and the engine makes a false statement loud — it never
silently repairs one.

1. **Declare the operating point of every device.** Bias axes (`vds`, `vsb`) are expressions
   over named node parameters, stated in the givens (see *The operating point*). The drain
   voltage is always stated, as `vds` or as `diode: true`: a device that states neither is
   reported by validation and is not sized on any table. A `vsb` the author did not declare is
   taken from the namespace default and reported in the sizing's `assumed` list — visible, never
   silently adopted. Backstop: a bias is read where it was declared, or where its default puts
   it, or not at all — on a table that does not sweep that axis and was not taken at that
   value, a declared bias refuses the device with the reason and an undeclared `vsb` fails the
   sizing until it is declared, never sized on the table as it stands. The engine checks that each
   device stays in saturation. Where a device is a switch, or can work in either region, say so with
   `region` in its givens (see *The region*).
2. **Name internal nodes as parameters and write every `vds` as a subtraction of nodes.**
   Node form makes branch sums checkable and inconsistencies expressible. A source sitting
   above the bulk means `vsb` is declared from the same node that sets the source — body
   effect enters through the declared coordinate, not through a corrected formula.
3. **Never bias a child with an estimate of that child's own answer.** A hand-tuned
   parameter standing in for a quantity the sheet itself computes is the retired pattern.
   Backstop: the `sheet-assumption` validation rule flags a parameter that feeds a child's bias
   while a check asserts it equals that child's output. A parameter already classed `assumed`
   is not flagged, unless the child is diode-connected: the sheet has said it types the voltage,
   the check is how the assumption is tested, and the result lists it among its assumptions.
4. **Declare wiring identities instead of copying their consequence.** A diode-connected
   device is `diode: true` — resolved exactly on the table's `vds = vgs` diagonal, which takes
   a table that sweeps `vds` — not a hand-copied drop that goes stale when the operating point
   moves. A device on another device's gate node, sharing its source node, binds `vgs` to that
   block's own gate voltage — not the same inversion level typed into both, which agrees only
   at one table and one bias.
   (`diode: true` and a bound `vgs` are independent and may both appear: the connection chooses
   the diagonal, the bound `vgs` chooses the point on it. A declared `vds` is what the connection
   excludes.) The nodes say it too: a gate on its drain node is a diode connection, and two
   devices on one gate node and one source node that are sized apart leave a loop the wiring check
   measures. Backstop: the wiring check reports that loop's residual.
5. **Close a genuine loop explicitly, or do not close it at all.** `solveFor` is for a
   quantity defined in terms of the device's own answer; `designConstraint` is for a typed specification
   an internal node must produce. A range either states is searched first — a search
   range that picks the intended root, not a requirement (see *The range a node voltage is searched in*) —
   and the note says why (see *Closing a bias loop* and *Entering from a spec*). Backstop: every solve ends in one
   of three named outcomes — settled and verified, no solution in its range, did not settle — and
   only the first is ever reported as a sized design.
6. **A claimed operating range is a claim to check.** Declare `operatingRange` so both ends are
   re-checked on every run — on the design that run produced, with its devices fixed — and say
   in the note that the ends are checked exactly while the sweep owns the interior (see
   *The operating range*). Backstop: an end where the design does not comply makes the sheet
   non-compliant, and its check has the name of the end in its id. A sheet with an end that is
   undetermined or not calculated is never feasible.
7. **Start each target as critical.** Write a target of the application as a `spec` check, so a
   design that misses it never reads feasible. The designer can clear its `critical` box (see
   *Check kinds*). An `==` check carries a tolerance. A critical check whose side cannot compute
   reads `na` and leaves the design undetermined. So a critical check may only use quantities that
   every supported table carries. Model missing data as explicit `*_est` parameters with notes.
8. **Say "estimate" where the sheet estimates.** Label stability, dynamics and each other result
   that needs a simulator to confirm as an estimate in its note. Only noise starts as `advisory`. A
   noise row reads the thermal noise of the table where the table stores it, and the γ = 1.0
   estimate where it does not. A sheet cannot know which table it will meet, so the note of that
   check says why it is advisory, and the result of each run says which reading it used. A kT/C noise
   bound is thermodynamics and not a γ-model estimate, so it starts as `spec`.
9. **Respect polarity by declaration, not sign-fixing.** Signed PMOS tables pair with
   `*_sign` parameters; value columns are magnitudes, axes keep their signs (see
   *Signed-table sign parameters*). Backstop: the panel warns when a sign parameter
   disagrees with the bound table's recorded polarity.
10. **Keep identifiers plain.** `@` and `.` are reserved in check ids, range-end names, and block
    names — they become tree-keyed, range-end-qualified ids in reports. Validation rejects them.
11. **A node parameter's note names its setter.** Every declared node should say who sets
    it: a solve, a derivation from another block's output, a bias network the application
    provides, or a deliberate choice a check tests. Writing the sentence is the point —
    "this node is set by …" has exactly one honest completion, and a node whose setter is a
    device's own gate cannot honestly be typed as a free number. Backstop: the node itself
    carries the check — a node the sheet holds is in `levels`, every other is derived from the
    devices on it, and the wiring check reports wherever two of them disagree past 10 mV. The
    note says which description is authoritative; the check says whether the two still agree, so
    a gate that must sit one `vgs` below a rail, or one gate shared by two devices, no longer
    evaluates without complaint.
12. **A programmed current sets one device.** The current a bias network programs — a reference
    current, a tail current — is the `id` of exactly one device on the sheet. Every other device
    that carries it gets it from the circuit, and its givens say how: a device in the same branch,
    or taking its share at a node, reads that device's current (`tail__id/2`), and a device that
    mirrors it is tied to its gate (`W: K*ref__W, vgs: ref__vgs`) — never the programmed number
    a second time. The reason is what happens when the sized design is checked at
    another condition: every device the number was typed into then carries an ideal current,
    where the circuit would have let all but one of them follow. The library's 5T OTA is the
    worked example — its bias reference alone is programmed, the tail device is that reference's
    width on that reference's gate, the pair's output-side transistor takes its solved share of
    what the tail delivers and its partner is that transistor's width carrying the rest, the
    load's diode side carries what its pair transistor does, and the load mirror's output side
    sits on its diode side's gate. Backstop: the library's vetting suite
    counts, for each parameter in amperes, the devices whose bound current reads it without
    reading another block's output, and fails on any curated sheet where that is more than
    one; `validateSheet` does not check this.

13. **Name the wiring.** Every sized device names the four nodes it sits on — the sheet's own in
    its `nodes`, a child's on the block that composes it — and the sheet holds, in `levels`, only
    the node voltages the designer states: supplies, references, inputs, an applied bias. A sheet that is
    not a circuit says `"nodes": "none"`. A diode connection is the gate on the drain node; two
    devices on a shared gate are on one node, not two nodes typed at one voltage. Backstop: the
    wiring check reports every loop the netlist closes that does not close within 10 mV, with both
    claims, every node no node with an imposed voltage reaches, and every current sum that does not balance (see
    [Wiring](#wiring-nodes-levels)); a sheet that names no wiring and does not say `"none"` is
    refused (see [Every sheet names its wiring](#every-sheet-names-its-wiring)).

## A complete worked example

A single-NMOS sizing sheet: fix `gm` from a bandwidth spec, use `gm/ID` as the efficiency choice,
and let `ID` and `W` fall out of the lookup. The headroom floor is a physical check. The bandwidth
target is a spec check, and it reads the GBW that the sized device gives, not the value that set
`gm`. The noise target is an advisory check, because the number holds thermal noise only:

```json
{
  "formatVersion": 2,
  "title": "Single NMOS gm/ID sizing",
  "description": "Sizes one NMOS for a bandwidth spec: $g_m$ is fixed from GBW into $C_L$, $g_m/I_D$ is the efficiency choice, and $I_D/W$ falls out of the lookup. Change the spec params freely; tune the choice params and watch the headroom/noise trade.",
  "polarity": "n",
  "params": [
    { "name": "GBW_target", "value": 10000000, "unit": "Hz", "role": "spec" },
    { "name": "CL", "value": 2e-12, "unit": "F", "role": "spec", "note": "load capacitance" },
    { "name": "gbw_margin", "value": 0.25, "min": 0, "max": 1, "unit": "1", "role": "choice",
      "note": "over-design factor on gm for parasitics and PVT" },
    { "name": "L", "value": 5e-7, "min": 1.8e-7, "max": 2e-6, "unit": "m", "role": "choice" },
    { "name": "gm_id", "value": 12, "min": 6, "max": 18, "unit": "1/V", "role": "choice",
      "note": "inversion-level choice: high = efficient/slow, low = fast/thirsty" },
    { "name": "vstar_floor", "value": 0.2, "unit": "V", "role": "spec",
      "note": "saturation-headroom budget" },
    { "name": "vn_target", "value": 20e-9, "unit": "V/sqrt(Hz)", "role": "spec" },
    { "name": "V_ds", "value": 0.6, "unit": "V", "role": "spec", "class": "independent",
      "note": "drain bias the sizing slices at; body-grounded, so vsb = 0" }
  ],
  "givens": { "L": "L", "gm": "2*pi*GBW_target*CL*(1 + gbw_margin)", "gm_id": "gm_id", "vds": "V_ds", "vsb": "0" },
  "nodes": { "d": "out", "g": "in", "s": "gnd", "b": "gnd" },
  "levels": { "out": "V_ds" },
  "ports": ["in"],
  "equations": [
    { "name": "Cout", "expr": "cgg + CL", "unit": "F" },
    { "name": "GBW", "expr": "gm/(2*pi*Cout)", "unit": "Hz" },
    { "name": "vn_in", "expr": "vnth_m", "unit": "V/sqrt(Hz)" }
  ],
  "checks": [
    { "id": "feasible-inversion", "kind": "physical", "lhs": "gm_id", "op": "<=", "rhs": "ceiling",
      "note": "gm/ID cannot exceed the weak-inversion ceiling of the data" },
    { "id": "headroom", "kind": "physical", "lhs": "vstar", "op": ">=", "rhs": "vstar_floor" },
    { "id": "gbw-margin", "kind": "spec", "lhs": "GBW", "op": ">=", "rhs": "GBW_target" },
    { "id": "noise-spec", "kind": "advisory", "lhs": "vn_in", "op": "<=", "rhs": "vn_target" }
  ]
}
```

Reading it: `gm` is fixed from the spec and `gm/ID` chosen, so the givens size the device and
surface `vstar`, `cgg`, `ceiling`, and the thermal-noise density `vnth_m`. The givens also fix
the operating point with `vds` (from `V_ds`) and `vsb` (0, body-grounded), so the sizing
slices the table at a stated point instead of borrowing the caller's bias. Stating a drain
voltage means the sheet runs on a table that sweeps `vds`, or was taken at exactly that drain
voltage; `vsb = 0` is also what a table with no `vsb` column is read as. The netlist puts the
drain on node `out`, imposed at `V_ds`, the gate on the input port `in`, and the source and body
on ground, so the wiring check confirms that the drain voltage the sizing read is the voltage the
sheet holds node `out` at. The two physical checks
enforce a physical `gm/ID` ceiling and a saturation-headroom floor. The engine adds a third, `region`,
which checks that the device is in saturation at `V_ds`. Where the table states a smallest width, the
engine adds a fourth, `min-width`. The spec check compares the GBW with the
target. The gate capacitance `cgg` of the sized device loads the output too, so a `gm` of exactly
`2*pi*GBW_target*CL` misses the target. The factor `1 + gbw_margin` makes up for that. The
advisory check compares the thermal noise with its target. It shows a miss and leaves the verdict
alone. Sweeping `gm_id` traces every check's margin and
shows the feasible window between the headroom floor (at high `gm/ID`) and the point where the
device runs out of inversion ceiling. A block that only sizes one transistor needs no
`feasible-inversion` check (see [A block of one transistor](#a-block-of-one-transistor)).

For a composed example — a cascode that stacks a child common-source input device and carries
its provided drain current — and for evaluating any of these sheets from Node, see
[Scripting the core](../README.md#scripting-the-core).
