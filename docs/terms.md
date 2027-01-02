# Terms

This page gives the meaning of each term that gm/ID Workbench uses with a meaning of its own. The
standard terms of analog design, for example gm/ID, saturation and KCL, keep their usual meaning and
are not listed. A term that has a narrower meaning in this project is listed.

Each entry gives the meaning first. Where they differ from the term, it then gives the word on the
screen and the key in the sheet file. The last sentence links to the section that explains the term
in depth. Some terms are architecture rules, so `CLAUDE.md` defines them. Their entries link to
that definition and do not repeat it.

## Address

An address names a place in a sheet, so that a design can give it a number. Examples are `M1.gm_id`,
`V(out)`, `CL.value` and `bias.ref.L`. A script reads a result by its address too. See
[Addresses](sheet-format.md#addresses).

## Advisory requirement

An advisory requirement is a [requirement](#requirement) that decides nothing. If it fails, the
verdict of the design stays as it is, and the result names the missed target beside it. On the
screen, its box under `critical` has no tick. The sheet and the design write the kind `advisory`.
See [Check kinds](sheet-format.md#check-kinds).

## Amber

Amber is the status of a `>=` or `<=` requirement that holds by less than the near-miss margin,
which is 5 % by default. A margin of any requirement that snaps to zero also reads amber. See
[Margin and status](sheet-format.md#margin-and-status).

## Axis column

An axis column is a column of a table that holds a swept coordinate. The axis columns are `l`,
`vds`, `vsb` and `vgs`, and they keep their signs on a signed PMOS export. See
[Axis columns](mostab-format.md#axis-columns).

## Base condition

The base condition is the condition where the tool sizes the design. By default it is the nominal
condition of the device. The screen calls it the sizing condition, and a corner sized there reads
`sized here`. The selection key is `base` in `CornerSelection`. See
[Process corners and temperatures](sheet-format.md#process-corners-and-temperatures).

## Bench

The bench is the set of tables and settings that the app holds in one browser. It includes the
loaded tables, the nominal condition and the corner selection. Neither a sheet nor a design names a
corner, so one design runs on benches with different corners. See
[Process corners and temperatures](sheet-format.md#process-corners-and-temperatures).

## Bias branch

A bias branch is a branch from the supply to ground that only sets gate voltages, such as the
reference side of a current mirror. The view `Voltages` shows the bias branches after those of the
signal path. See
[The voltages of a sheet with a circuit](ui.md#the-voltages-of-a-sheet-with-a-circuit).

## Block

A block is a part of a sheet that is a sheet itself, such as a bias circuit. The sheet around it
connects its ports, and reads its values with a dot, as in `amp.Rout`. The sheet file writes it as
one entry of `blocks`, and it holds a copy of the sheet of each block in `sheets`. See
[Blocks](sheet-format.md#blocks-blocks-sheets).

## Borderline

Borderline is a [verdict](#verdict) of a design. The design misses by less than the
[table error](#table-error), so the table cannot tell a miss from a pass. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. The result
names what to simulate, for example `simulate: M1 at L = 300 nm`. See
[Verdicts](sheet-format.md#verdicts).

## Canvas

The canvas is the drawing of the circuit of a sheet in its Design tab. The app makes it from the
connections, and a click on a part opens the row of that part. The switch `Rows | Canvas | Voltages`
shows it in place of the rows. See
[The canvas of a sheet with a circuit](ui.md#the-canvas-of-a-sheet-with-a-circuit).

## Cause

A cause is the reason that an item failed. The causes form a closed list, and each has a key in the
data and a short name. The screen shows the short name as the heading of the item. See
[Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Characterization width

The characterization width is the width at which the simulator took the table. The tool scales each
extensive quantity from this width to the sized width. Expressions read it as `w0`. See
[The width contract](sheet-format.md#the-width-contract).

## Check

A check is a comparison that a design must satisfy, with a signed margin. It is a critical
requirement, an advisory requirement or a physical limit. The screen says requirement for the first
two. The sheet file writes it as one entry of `checks`. See
[Requirements](sheet-format.md#requirements-checks).

## Choice

A choice is a value that the designer sets to reach the targets, for example a bias current, a gm/ID
or a length. A choice of one transistor has its field in the row of that transistor. One that
several parts share has a name in the sheet, with `"owner": "choice"`. See
[Values](sheet-format.md#values-params).

## Compliant

Compliant is a [verdict](#verdict) of a design. Every critical requirement holds. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Condition

A condition is a set of named values that a table declares, for example a process corner and a
temperature. Two tables are at the same condition only when they have the same names and the same
values. The screen writes a condition as `ss · −40 °C`. See
[Process corners and temperatures](sheet-format.md#process-corners-and-temperatures).

## Conducts both ways

A transistor that conducts both ways can pass a current from its drain to its source and back, such as a
switch at a sampling capacitor. The tool then calculates both directions, and a current against the
drawing has a minus sign. The sheet file writes `bidirectional` on the transistor. It goes with the
[region](#region) triode, or with no required region. See
[A transistor that conducts both ways](sheet-format.md#a-transistor-that-conducts-both-ways-bidirectional).

## Corner

A corner is a condition, alone or at one point of the operating range. The tool checks the sized
design at each corner. See
[Process corners and temperatures](sheet-format.md#process-corners-and-temperatures).

## Corner check

A corner check calculates the sized design at a corner. The widths, the lengths and the values of
the components stay fixed, and only the operating point settles again. It gives a
[verdict](#verdict), and the verdict of the design follows the worst one. See
[What stays fixed at another condition](sheet-format.md#what-stays-fixed-at-another-condition).

## Corner selection

The corner selection names the conditions and the operating ranges that count on a bench. It also
names the base condition. The corner run, the sweep, the map and the sensitivity view read the same
selection. The screen control is `Check at`, and the code type is `CornerSelection`. See
[Process corners and temperatures](sheet-format.md#process-corners-and-temperatures).

## Critical check

A critical check decides the verdict. If it fails, the design is non-compliant, or
[borderline](#borderline) where it fails by less than the table error. If it gives no number, the
design is undetermined, unless a different critical check fails. A [requirement](#requirement) is
critical when the designer marks it so. A [physical check](#physical-check) is always critical. The
code names the two together in `isHardCheck`. See [Check kinds](sheet-format.md#check-kinds).

## Degrees of freedom

The degrees of design freedom are defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Derived quantity

A derived quantity is a figure of merit that the tool calculates from the raw columns of a table,
for example `ft` or `vstar`. Each one has exactly one definition, in `src/namespace.ts`. See
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these).

## Design

A design is the set of numbers for one sheet: the targets, the supply, the load, each typed length,
gm/ID, width and current, and the values that the tool finds. Its file names its sheet. One sheet can
have several designs. A changed equation or tie goes into the open design only, and the others keep the
sheet that they had. See [The design](sheet-format.md#the-design) and
[The designs of a sheet](ui.md#the-designs-of-a-sheet).

## Design point

The design point is the point where the tool sizes the design, at the numbers of the design and at
the base condition. See [Verdicts](sheet-format.md#verdicts).

## Device

A device is the group of tables that share a process namespace, a device name and a polarity. It
holds one table for each condition. A design names the device of a transistor in `tables`, as
`family:` followed by that identity. See
[Scope: one file, one table](mostab-format.md#scope-one-file-one-table) and
[The tables of a design](sheet-format.md#the-tables-of-a-design).

## Diode connection

A diode connection puts the gate of a transistor on its drain node. The tool then reads the table
where `vds` equals `vgs`. No key says so in a circuit, because the nodes do. A transistor without
nodes writes `"diode": true`. See [Transistors](sheet-format.md#transistors-transistors).

## Example

The example of a library sheet is a design that comes with it. A library sheet opens without
numbers, and the button `Use the example's numbers` fills them in. The file of the example stands
beside the sheet, with the ending `.example.json`.

## Fallback

A fallback is a lesser form of a definition that the tool uses when a table lacks a column. The
result names the quantity, the missing column and the form used. Each sized device lists them in
`fallbacks`. See [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these).

## Feasible

Feasible is a verdict of a topology. It means that the circuit can meet its targets with some values.
The word for a design with its values is [compliant](#compliant). The tool says so when one design was
compliant, and each choice that may change was in its range. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Feasible range

The feasible range of a choice is every value of it at which all critical requirements hold, while
the other choices stay as they are. It covers every checked condition and both ends of the operating
range. Each end names the requirement that fails beyond it. The function is `feasibleRange`. See
[The feasible range of a choice](sheet-format.md#the-feasible-range-of-a-choice).

## Find

`find` in the field of a value means that the tool finds the value, and you don't choose it. A
requirement, a typed voltage or the goal of the design then sets it. The design writes it at the
address of the value, as in `"M1.gm_id": "find"`. See
[The Design tab of a sheet with a circuit](ui.md#the-design-tab-of-a-sheet-with-a-circuit).

## Finger width

The finger width is the width of one finger of a transistor. A transistor is drawn as a number of
equal fingers, so its width is the finger width times that number. Each finger width has tables of
its own. The file writes `Wf` for the whole sheet or design, or on one transistor. The number of
fingers is `nf` there, and you can give it in place of the width `W`. See
[The finger width](sheet-format.md#the-finger-width).

## Found length

A found length is a channel length that the tool searches from the requirements of the sheet. It is
always a length that the table of the transistor stores. You leave it open with `find`. The design
can write `goal` with `min` or `max`, for the shortest or the longest length that passes. If none passes,
it can be a length that misses by less than the [table error](#table-error). See
[A length found from the requirements](sheet-format.md#a-length-found-from-the-requirements).

## Full circuit

The full circuit is the circuit as the sheet states it. Each verdict, check and reported number is
about the full circuit. See
[A declared simplification](sheet-format.md#a-declared-simplification-simplifications).

## Goal

The goal decides between several designs of one sheet that are compliant at every checked point. By default, it is the
smallest supply current times gate area. The file writes `goal`, and `"none"` switches it off. See
[Several values that meet a target](sheet-format.md#several-values-that-meet-a-target).

## Headroom

The headroom of a transistor is its drain-source voltage less its V_DSAT. It is positive in
saturation. The tool gives it for each transistor that a sheet requires to be in saturation. A
diode-connected transistor has none, because its drain is its gate, unless the sheet writes its
region. The screen shows it in millivolts, and a script reads it with `headroomOf`. See
[The least headroom](sheet-format.md#the-least-headroom-headroom).

## Held choice

A held choice keeps its number while the other choices may take each value of their ranges. The question
about a [topology](#topology) then covers only the values around it. On the screen, its tick under
`may change` is off, and its row says `stays`. The key in the design is `held`. See
[Choices that keep their number](sheet-format.md#choices-that-keep-their-number-held).

## Ideal bias

An ideal bias is a gate voltage that stays at its value of the design point in a corner check, as if
a bias line that never moves drives the gate. A real bias circuit would move with the condition, so
each corner check warns once for each such gate (`sheet-ideal-bias`). See
[What stays fixed at another condition](sheet-format.md#what-stays-fixed-at-another-condition).

## Imposed voltage

An imposed voltage is the voltage of a node that a source outside the circuit holds, for example a
supply or an input. The source takes any current, so Kirchhoff's current law says nothing there. The
sheet lists the node in `imposed`, and the design gives the number. See
[Voltages that a source holds](sheet-format.md#voltages-that-a-source-holds-imposed).

## Infeasible

Infeasible is a verdict of a topology. It means that no values of its choices can meet the targets.
A design that fails with its values is [non-compliant](#non-compliant) or has
[no operating point](#no-operating-point). The tool never says infeasible yet, because this needs a
proof over all the values. It is
defined in [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Item

An item is one entry of the result of a calculation. It is the sheet, a value, a transistor, a
search, a part that is not supported or a requirement. A value is a number of the design or an
equation, and a search is one value that the tool finds. A requirement item is any check, of any
kind. Its status is `ok`, `failed` or `withheld`. See
[Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Kept design

A kept design is a copy of a design, to compare a later design with it. The button `Keep` adds one to
the designs of the sheet, and its name is its time, as in `kept 14:20`. See
[Two designs side by side](ui.md#two-designs-side-by-side).

## Left to set

A value is left to set while its field is empty and the design needs it. The same holds for a
missing statement about a transistor, such as its gm/ID. The row under the title counts them as
`left to set`. A script gets them as `left` from `countStatements`. See
[The Design tab of a sheet with a circuit](ui.md#the-design-tab-of-a-sheet-with-a-circuit).

## Library

The library is the set of sheets that the app ships, together with each sheet that you saved or
loaded. A block names a library sheet in `ref`, such as `otas/five-transistor-ota`. The menu of a
new sheet lists your own sheets under `My library`. See
[Blocks](sheet-format.md#blocks-blocks-sheets).

## Margin

The margin of a requirement is the distance from a side to its limit, positive when the requirement
holds. The relative margin divides it by the limit. The screen shows a signed percentage, and it
shows millivolts for the saturation of a transistor. See
[Margin and status](sheet-format.md#margin-and-status).

## Netlist comparison

The app matches the parts of a sheet with the parts of a SPICE netlist by type and connections, and
lists what differs. The result never changes the verdict of the sheet. The screen calls the action
`a netlist…`, in the list of `Compare`. See
[The comparison with a netlist](ui.md#the-comparison-with-a-netlist).

## Newer version

A newer version of a sheet is its form after a change of an equation, a tie or a name in one of its designs. The
other designs keep the earlier version until you update them. The mark `newer version` stands at the title of
such a design. See [A newer version of the sheet](ui.md#a-newer-version-of-the-sheet).

## No operating point

No operating point is a [verdict](#verdict) of a design. The tool proved that no voltages and currents
fit the values. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. Four causes
give it: `no-solution` and `no-point` with a proof, `impossible`, and `fails` for an ideal current
source below 0 V. If the proof needs a voltage or a current that the sheet requires, or a transistor in
its [region](#region), the design is [non-compliant](#non-compliant). See
[Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Nominal condition

The nominal condition is the condition that the bench designates as nominal. Sheets size there by
default. Until you designate one, the app picks the tt condition nearest 27 °C. It picks none when
two are equally near. It holds for the tables of every finger width of the device. The screen marks
the nominal condition with a star. See [Header chips](ui.md#header-chips).

## Non-compliant

Non-compliant is a [verdict](#verdict) of a design. The circuit does not do what you asked. It is
defined in [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.
A critical check fails or a found value is outside its [typed range](#typed-range), in both cases by
more than the [table error](#table-error). It is also the verdict where the tool proved one of three
things. The circuit cannot give a required voltage or current, no operating point has every transistor
in its [region](#region), or the design has no operating point at a corner only.

## Operating point

The operating point and the scale of a design are defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. In a table,
a length and an operating point give the current density. Each quantity of a transistor that does not
depend on its width states its operating point, for example `gm_id`, `ft`, `gm_gds`, `vstar` or `vgs`. See
[The statements that size a transistor](sheet-format.md#the-statements-that-size-a-transistor).

A circuit with fixed sizes can have several operating points, for example a latch. The row under the title then says
how many more there are, and the result lists them in `operatingPoints`. The words `the circuit leaves this operating
point` mean that the smallest disturbance grows there (`leavesPoint`). See
[Several operating points](sheet-format.md#several-operating-points).

## Operating range

The operating range is the range over which a design must work, for example of a supply. A corner
check calculates the sized design at each end. It is a statement about the application, so it does
not move with the process. The file writes `operatingRange`, and the screen shows it as
`must work over`. See [The operating range](sheet-format.md#the-operating-range).

## Outside the circuit

What stands outside the circuit is the supply, the inputs, the bias currents, the loads and every
other part of the test bench. The application gives these values, so the design doesn't choose them.
The sheet file has a voltage of this kind in `imposed`, and writes `"testbench": true` for a
component. The two inputs of a differential pair are tied where the entry of one names the other, as
in `"inn": "V(inp)"`. See
[The Design tab of a sheet with a circuit](ui.md#the-design-tab-of-a-sheet-with-a-circuit).

## Pass-through column

A pass-through column is a table column that the importer does not recognize. It stays a numeric
quantity with a lower-case name and is not scaled to the sized width. A name that collides reads as
`table__<name>`. See [The width contract](sheet-format.md#the-width-contract).

## Physical check

A physical check is a critical check that must hold for the design to be physically possible, for
example a saturation margin, or at least 0 V across an ideal current source. The tool adds it, and
the sheet doesn't write it. The screen shows it in the group Physical limits. See
[Check kinds](sheet-format.md#check-kinds).

## Physical range

The physical range of a node voltage that the tool finds is the interval that the circuit allows it,
between the nodes around it. See
[The range a node voltage is searched in](sheet-format.md#the-range-a-node-voltage-is-searched-in).

## Polarity

The polarity of a table or a transistor is its channel type, n or p. A table gets its polarity only
from its `# polarity:` line, which can also be written `# type:`. A transistor of a sheet writes
`type`. See [Transistors](sheet-format.md#transistors-transistors).

## Port

A port is a node of a sheet that another sheet can connect when it uses the first one as a block.
The sheet lists it in `ports`, and the block maps each port to a node of the sheet around it. See
[Ports](sheet-format.md#ports-ports).

## Port contract

A port contract is the set of small-signal quantities that a library sheet gives for a neighbouring
stage. Each quantity has a reserved name, such as `Rout` or `cgg_in`, and `provides` lists it. See
[Port contracts](sheet-format.md#port-contracts).

## Provides

The `provides` list of a sheet names the values that the sheet around it can read, such as
`amp.Rout` for the block `amp`. See
[Values that a block gives](sheet-format.md#values-that-a-block-gives-provides).

## Range end

A range end is one end of the operating range, or a combination of the ends of several. A
requirement at a range end has a name such as `V(vdd)=hi@gain`. See
[The operating range](sheet-format.md#the-operating-range).

## Read beyond the table

A read beyond the table asks a device for a point that its table does not hold. The transistor is
not sized, and the verdict of the point is undetermined unless a critical requirement fails. The
screen heading is `outside the table`, and the cause key is `outside-table`. See
[A read beyond the table](sheet-format.md#a-read-beyond-the-table).

## Region

The region of a transistor is the region of operation that it must stay in, saturation or triode.
Saturation is the default. The sheet file writes `region` on the transistor for triode, or for no
requirement. The tool tests the region with a physical check whose id is `region`. See
[The region](sheet-format.md#the-region-region).

## Required statement

A required statement is an equation that the design must reach exactly, such as the output voltage
that feedback holds. It takes one decision away from the designer. The sheet file writes it in
`required`. A number that the design types at an inner node is one too. See
[Statements that must hold](sheet-format.md#statements-that-must-hold-required).

## Requirement

A requirement is a check that states a target of the application, for example a limit on the noise.
Its limit is a number of the design. The sheet says how each requirement starts, critical or
advisory, and the design can change it. The screen has a box for that in the row of the requirement,
and under its field in the Picker. The file writes the kind `critical` or `advisory`. As an item, a
requirement is any check (see [Item](#item)). See
[Requirements](sheet-format.md#requirements-checks).

## Room

Room is how far two choices of a design can move at the same time, in any combination, before a
critical requirement fails. The scripting value is a ratio. A ratio of 1.15 means that each value
can go up by 15 % and down by 13 %, and the screen writes the smaller one, `±13 %`. A length counts
up to the last one in the table that passes. See
[The map of two choices](sheet-format.md#the-map-of-two-choices).

## Scale

The scale of a design is defined, with the operating point, in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. Each quantity
of a transistor that depends on its width states its scale, for example `W`, `id`, `gm` or `ro`. See
[The statements that size a transistor](sheet-format.md#the-statements-that-size-a-transistor).

## Second placement

A second placement is another transistor with the sizes and the table of the first one, at its own
node voltages. A block can have one too. The sheet file writes the name of the first one in
`placed`. See [A second placement](sheet-format.md#a-second-placement-placed).

## Sheet

A sheet is a template for a circuit. It holds the connections, the equations, the ties and the
requirements, and no typed numbers. One sheet can have many designs. See
[Sheets, designs and files](sheet-format.md#sheets-designs-and-files).

## Sheet without a circuit

A sheet without a circuit has no node. Each transistor states its own voltages, so the sheet cannot
prove that no design exists. See
[A sheet without a circuit](sheet-format.md#a-sheet-without-a-circuit).

## Signed table

A signed table is a PMOS export with negative `vgs` and `vds` sweeps. When the file declares
`# polarity: p`, the importer makes most value columns magnitudes and keeps the signs of the axis
columns. Without that line, the importer changes nothing and QA flags the signs. See
[Units and sign conventions](mostab-format.md#units-and-sign-conventions).

## Simplification

A simplification is a change to the circuit that a designer makes by hand. The designer declares it,
and the tool never applies one by itself. The one simplification is `no-channel-length-modulation`.
The screen calls it `Drain effects ignored`, with the detail `V_DS held at V_GS`, or the typed
voltage, as in `V_DS held at 0.9 V`. These words come from `SIMPLIFICATION_LABEL` in
`src/sheet/describe.ts`. The design writes `simplifications`. See
[A declared simplification](sheet-format.md#a-declared-simplification-simplifications).

## Simplified circuit

The simplified circuit is the full circuit read under the simplifications that the designer
declares. The tool solves it a second time, and the screen marks its values with ≈. If the tool finds no
operating point of the full circuit and has no proof, a proof on the simplified circuit gives the
verdict [no operating point](#no-operating-point). See
[A declared simplification](sheet-format.md#a-declared-simplification-simplifications).

## Sized design

A sized design is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. It is a
design with its widths, its lengths and the values of its components fixed. A corner check
calculates it at another condition. See
[What stays fixed at another condition](sheet-format.md#what-stays-fixed-at-another-condition).

## Smallest width

The smallest width is the narrowest channel that the design rules of a process let a device be drawn
at, for example 420 nm. The table file writes it as `min_width`, and the tool checks each sized
transistor against it. The screen calls the check `smallest width`, and its id is `min-width`. See
[The smallest width](sheet-format.md#the-smallest-width-min_width).

## Spec

A spec is a value that the application gives, for example a supply, a load capacitance or a target.
A sheet names it where an equation reads it, with `"owner": "spec"`. The design gives the number.
See [Values](sheet-format.md#values-params).

## Strategy

A strategy is defined in [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in
`CLAUDE.md`.

## Structure gate

The structure gate is the check that a sheet and its design describe exactly one design, before
anything is calculated. Each unknown needs one statement that sets it, or one search that finds it.
The screen counts what is missing as [left to set](#left-to-set). See
[The check before the calculation](sheet-format.md#the-check-before-the-calculation).

## Supply

A supply is a node that delivers the current of a circuit, or takes it back below ground. The sheet names its
supplies in `supplies`. They limit each input voltage that the tool finds, and the goal counts their
current. See [The supplies](sheet-format.md#the-supplies-supplies) and
[The limit of an input](sheet-format.md#the-limit-of-an-input).

## Sweep

In a table, a sweep is an axis column with two or more values. In a sheet, a sweep calculates the
design across the range of one value. Each sample has the verdict of the design with that number. See
[Sweeps](sheet-format.md#sweeps).

## Table

A table is one characterization of one device at one condition, from one mostab file. It holds only
the raw outputs of the simulator on a complete grid. See
[Scope: one file, one table](mostab-format.md#scope-one-file-one-table).

## Table error

The table error of a number is an estimate of how far the number can be off because a device is read
between the stored points of its table. The real error can be smaller or larger. A number has a mark
when its table error is over 1 %, and a check also when its margin is smaller than the table error
of that margin. On the screen the mark follows the number, for example `58.49 dB ± 0.1 dB`. The
function is `tableErrors`. See [Table error](sheet-format.md#table-error).

## Table range

The table range is the set of values that the table of a device holds on each axis. The tool never
sizes a transistor outside it. See
[A read beyond the table](sheet-format.md#a-read-beyond-the-table).

## Tie

A tie gives a quantity the value of another one, for example the same length for a matched pair. It
belongs to the sheet, so every design of the sheet has it. A number in the field of a tied quantity
unties it. See
[Numbers in the sheet and in the design](sheet-format.md#numbers-in-the-sheet-and-in-the-design).

## To correct

A value to correct is a value that you typed and that lies outside the table of a transistor that
reads it, for example a length of 0.5 m. The row under the title counts these values as
`to correct`, and the message at each field gives the range of the table. A script reads them from
`typedOutside`. In a sheet with a circuit, a mistake in the file and a statement that is one too
many also count. See [A read beyond the table](sheet-format.md#a-read-beyond-the-table).

## Typed range

A typed range holds the values that you accept for a choice or a node voltage that the tool finds.
The tool searches it first. A value outside it makes the design [non-compliant](#non-compliant), and
the result names the end that it misses. The design writes it as `range`, with `min` and `max`. See
[The range a node voltage is searched in](sheet-format.md#the-range-a-node-voltage-is-searched-in).

## Topology

A topology is the circuit of a sheet without the numbers of a design. The side `This topology` of the
sheet panel asks if some values in the ranges of the choices meet every critical target. The verdict
is [feasible](#feasible), [borderline](#borderline), [infeasible](#infeasible) or
[undetermined](#undetermined).

## Undetermined

Undetermined is a [verdict](#verdict) of a design. The tool found no answer and proved nothing. A
point that the tool did not calculate also leaves the design undetermined. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Value column

A value column is a column of a table that holds a measured quantity at each grid point, for example
`id` or `gm`. See [Value columns](mostab-format.md#value-columns).

## Verdict

A verdict is the label of the result of a design, over all points or at one point where it is
checked. The points are the design point, each end of the operating range and each condition that you
check at. The five words are defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. The type is
`DesignVerdict` in `src/sheet/states.ts`. See [Verdicts](sheet-format.md#verdicts) and
[The checks and the verdict](ui.md#the-checks-and-the-verdict).

## Voltages

The view `Voltages` shows each branch of a circuit from the supply to ground as a column drawn to
scale. Each transistor has its V_DSAT and its headroom in it. See
[The voltages of a sheet with a circuit](ui.md#the-voltages-of-a-sheet-with-a-circuit).

## Withheld

A withheld item depends on an item that failed, so the tool does not calculate it. It names the
failed items, nearest first. The screen shows it as `not calculated`, and the status key is
`withheld`. See [Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Works over

The range over which a design works, for one value from [outside the circuit](#outside-the-circuit),
is every number of it at which all critical requirements hold. W and L of each transistor stay as
they are, and so do the other values. It covers every checked condition and both ends of each other
operating range. Each end names the requirement that fails beyond it. The screen says
`works over, with these sizes`. The function is `worksOver`. See
[How far a value from outside can go](ui.md#how-far-a-value-from-outside-can-go).
