# Terms

This page gives the meaning of each term that gm/ID Workbench uses with a meaning of its own. The
standard terms of analog design, for example gm/ID, saturation and KCL, keep their usual meaning and
are not listed. A term that has a narrower meaning in this project is listed.

Each entry gives the meaning first. Where they differ from the term, it then gives the word on the
screen and the key in the sheet file. The last sentence links to the section that explains the term
in depth. Some terms are architecture rules, so `CLAUDE.md` defines them. Their entries link to
that definition and do not repeat it.

## Advisory requirement

An advisory requirement is a [requirement](#requirement) that decides nothing. If it fails, the
verdict of the design stays as it is, and the result names the missed target beside it. On the
screen, its box under `critical` has no tick. The sheet file writes the check kind `advisory`. See
[Check kinds](sheet-format.md#check-kinds).

## Amber

Amber is the status of a `>=` or `<=` check that holds by less than the near-miss margin, which is
5 % by default. A margin of any check that snaps to zero also reads amber. See
[Status and the amber near-miss band](sheet-format.md#status-and-the-amber-near-miss-band).

## Assumed voltage

An assumed voltage is a sizing voltage that the circuit of the sheet sets, but that the sheet types
as a value for now. A design that an assumed voltage reaches is undetermined, and no other point of
it is calculated. The sheet file writes `"class": "assumed"` on the parameter. See [Parameters](sheet-format.md#parameters).

## Axis column

An axis column is a column of a table that holds a swept coordinate. The axis columns are `l`,
`vds`, `vsb` and `vgs`, and they keep their signs on a signed PMOS export. See
[Axis columns](mostab-format.md#axis-columns).

## Base condition

The base condition is the condition where the engine sizes the design. By default it is the nominal
condition of the device. The screen calls it the sizing condition, and a corner sized there reads
`sized here`. The selection key is `base` in `CornerSelection`. See [Two questions: feasibility, and
compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Bench

The bench is the set of tables and settings that the app holds in one browser. It includes the
loaded tables, the nominal condition and the corner selection. A sheet file holds nothing about
corners, so one sheet runs on benches with different corners. See [Two questions: feasibility, and
compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Bias branch

A bias branch is a branch from the supply to ground that only sets gate voltages, such as the reference side
of a current mirror. The view `Voltages` shows the bias branches after those of the signal path. See
[The voltages of a sheet with a circuit](ui.md#the-voltages-of-a-sheet-with-a-circuit).

## Block

A block is a child sheet that a sheet composes. The child is embedded or is a reference to a
library sheet. The sheet file writes it as one entry of `blocks`, and a parent reads its values as
`name__key`. See [Composition](sheet-format.md#composition).

## Borderline

Borderline is a verdict of a sheet and of one point. The design misses by less than the
[table error](#table-error), so the table cannot tell a miss from a pass. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. The result names
what to simulate, for example `simulate M1 at L = 300 nm to find out`. See
[A verdict within the table error](sheet-format.md#a-verdict-within-the-table-error).

## Canvas

The canvas is the drawing of the circuit of a sheet in its Design tab. The app makes it from the
connections, and a click on a part opens the row of that part. The switch `Rows | Canvas | Voltages` shows it
in place of the rows. See
[The canvas of a sheet with a circuit](ui.md#the-canvas-of-a-sheet-with-a-circuit).

## Cause

A cause is the reason that an item failed. The causes form a closed list of eleven, and each has a
key in the data and a short name. The screen shows the short name as the heading of the item. See
[Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Characterization width

The characterization width is the width at which the simulator took the table. The engine scales
each extensive quantity from this width to the sized width. Sheet expressions read it as `w0`. See
[The width contract](sheet-format.md#the-width-contract).

## Check

A check is a comparison that a design must satisfy, with a signed margin. Its kind is a critical
requirement, an advisory requirement or a physical limit. The sheet file writes it as one entry of `checks`. See
[Checks](sheet-format.md#checks-checks).

## Choice

A choice is a parameter that the author sets to reach the specification, for example a bias current,
a gm/ID or a length. The screen lists it in the group `Choices` of the design column. The sheet file
writes `"role": "choice"`. See [Parameters](sheet-format.md#parameters).

## Circuit sheet

A circuit sheet is a sheet that names the nodes of each sized device, so it has a netlist. The
engine calculates each device at the voltages of its nodes, and takes the physical range of each node
voltage from the netlist. See [Circuit sheets and equation-only
sheets](sheet-format.md#circuit-sheets-and-equation-only-sheets).

## Closure error

The closure error of a block of the netlist is its largest residual. It is not an uncertainty on a
node voltage. A block closes when each residual is within the loop-closure tolerance, which is
10 mV by default. See [What the check reports](sheet-format.md#what-the-check-reports).

## Compliance

Compliance is the answer to the second question about a design. It tells if the one design that the
run sized works at one point where it is checked. The words of a point are defined in [Architecture
rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. The result writes them as
`compliant`, `borderline`, `non-compliant`, `no-operating-point` and `undetermined` (`SizedVerdict`). A
point that the engine did not calculate has no verdict. See [Two questions:
feasibility, and compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Condition

A condition is a set of named values that a table declares, for example a process corner and a
temperature. Two tables are at the same condition only when they have the same names and the same
values. The screen writes a condition as `ss · −40 °C`. See [Two questions: feasibility, and
compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Corner

A corner is a condition, alone or at one point of the operating range. At each corner, the engine
checks the sized design. See [Two questions: feasibility, and
compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Corner check

A corner check evaluates the sized design at a corner. The widths, the lengths and the currents
that the base run sized stay fixed, and only the operating point settles again. Its verdict is
compliant, borderline, non-compliant, no operating point or undetermined, and the verdict of the sheet
follows the worst one. See [What "the same design" means at a range end](sheet-format.md#what-the-same-design-means-at-a-range-end).

## Corner selection

The corner selection names the conditions, the operating axes and the named range ends that count on
a bench. It also names the base condition. The corner run, the sweep, the map and the sensitivity
view read the same selection. The screen control is `Check at`, and the code type is
`CornerSelection`. See [Two questions: feasibility, and
compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Critical check

A critical check decides the verdict. If it fails, the design is non-compliant, or
[borderline](#borderline) where it fails by less than the table error. If it gives no number, the design is undetermined, unless a different critical check fails. A
[requirement](#requirement) is critical when the designer marks it so. A
[physical check](#physical-check) is always critical. The code names the two together in
`isHardCheck`. See [Check kinds](sheet-format.md#check-kinds).

## Decision

In the structure gate, a decision is a typed parameter or a number written at one place. Examples
are an imposed voltage, a given, a value of a component and a value that a parent gives. See [The
structure gate](sheet-format.md#the-structure-gate).

## Degrees of freedom

The degrees of design freedom are defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Derived quantity

A derived quantity is a figure of merit that the expression engine calculates from the raw columns
of a table, for example `ft` or `vstar`. Each one has exactly one definition, in
`src/namespace.ts`. See [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these).

## Design constraint

A design constraint makes a parameter solved, so that the left side of a relation equals its right
side. The engine finds the parameter by a search in one dimension. The sheet file writes
`designConstraint` with `lhs` and `rhs`. See
[Entering from a spec](sheet-format.md#entering-from-a-spec-designconstraint).

## Design point

The design point is the point where the engine sizes the design, at the design values of the
parameters and at the base condition. See
[Two questions: feasibility, and compliance](sheet-format.md#two-questions-feasibility-and-compliance).

## Design sheet

A design sheet is a JSON document that sizes one transistor, or composes several, from the tables.
It holds parameters, equations, checks and, for a circuit, the wiring. The screen calls it a sheet.
See [The design-sheet format](sheet-format.md).

## Device

A device is the group of tables that share a process namespace, a device name and a polarity. It
holds one table for each condition. In the app, a block names a device as `family:` followed by
that identity. See [Scope: one file, one table](mostab-format.md#scope-one-file-one-table).

## Diode connection

A diode connection puts the gate of a device on its drain node. The engine reads the table of the
device where `vds` equals `vgs`. The sheet file writes `diode: true` or puts `g` and `d` on one
node. See [Naming the nodes](sheet-format.md#naming-the-nodes-nodes).

## Equation-only sheet

An equation-only sheet is a sheet with no netlist. Its givens alone state the voltages of each
device. It cannot prove that no design exists. The sheet file writes `"nodes": "none"`. See
[Circuit sheets and equation-only sheets](sheet-format.md#circuit-sheets-and-equation-only-sheets).

## Fallback

A fallback is a lesser form of a definition that the engine uses when a table lacks a column. The
result names the quantity, the missing column and the form used. Each sized device lists them in
`fallbacks`. See [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these).

## Feasibility

Feasibility is the answer to the first question about a design. It tells if the design type can
meet the specification at every point where it is checked. The verdict of the sheet gives the
answer, and the result writes it in `verdict`. See [Feasibility](sheet-format.md#feasibility).

## Feasible

Feasible is one of the five verdicts of a sheet. It is about every point that is checked, and the
word for one point is [compliant](#compliance). It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Finger width

The finger width is the width of one finger of a transistor. A transistor is drawn as a number of equal
fingers, so its width is the finger width times that number. Each finger width has tables of its own.
The sheet file writes `Wf` on the sheet, or on one transistor. The number of fingers is `nf` there, and
you can give it in place of the width `W`. See
[The finger width](sheet-format.md#the-finger-width).

## Floating node

A floating group is a group of nodes that no imposed voltage and no port reaches through the
netlist. Each such group shows one missing statement. The screen lists its nodes as not determined.
See
[What the check reports](sheet-format.md#what-the-check-reports).

## Find

`find` in the field of a value means that the tool finds the value, and you don't choose it. A
requirement, a typed voltage or the goal of the design then sets it. The sheet file writes
`"value": "find"`, or `find` as the voltage of a node. See
[The Design tab of a sheet with a circuit](ui.md#the-design-tab-of-a-sheet-with-a-circuit).

## Found length

A found length is a channel length that the app searches from the requirements of the sheet, at the end
that the designer prefers. It is always a length that the device table stores. The screen offers `shortest` and `longest` beside each length, and the sheet
file writes `"prefer": "min"` or `"prefer": "max"` on the parameter. See
[A length found from the requirements](sheet-format.md#a-length-found-from-the-requirements-prefer).

## Full circuit

The full circuit is the circuit as the sheet states it. Each verdict, check and reported number is
about the full circuit. See
[A declared simplification](sheet-format.md#a-declared-simplification-simplifications).

## Givens

The givens declare the device that a sheet sizes. They fix exactly two quantities at a length and
state the drain voltage, and the engine reads the rest from the table. The screen calls them the
device of this sheet. The sheet file writes `givens`. See
[The givens](sheet-format.md#the-givens-givens).

## Headroom

The headroom of a transistor is its drain-source voltage less its V_DSAT. It is positive in
saturation. The engine gives it for each transistor that a sheet requires to be in saturation. A
diode-connected transistor has none, because its drain is its gate. The screen shows it in
millivolts, and a script reads it with `headroomOf`. See [The
region](sheet-format.md#the-region-region).

## Hold

A hold keeps a quantity fixed in a corner check, and re-solves one parameter to keep it there. At
the design point the parameter is an ordinary input. The sheet file writes `hold` on the parameter.
The result gives the value of each hold expression at the design point as `holdValues`. See [A node
under a gate](sheet-format.md#a-node-under-a-gate-hold).

## Ideal bias

An ideal bias is a gate voltage that a hold keeps at its design-point value in a corner check, as
if a bias line that never moves drives the gate. A real bias branch would move with the condition,
so each corner check warns once for each ideal bias (`sheet-ideal-bias`). See [A node under a
gate](sheet-format.md#a-node-under-a-gate-hold).

## Feasible range

The feasible range of a choice is every value of it at which all critical requirements hold, while
the other choices stay as they are. It covers every checked condition and both ends of the operating
range. Each end names the requirement that fails beyond it. The function is `feasibleRange`. See
[The feasible range of a choice](sheet-format.md#the-feasible-range-of-a-choice).

## Imposed value

An imposed value is a value that a script gives to a solved parameter, so the engine takes it as
given and does not solve for it. The relation that would solve the parameter is not checked, so
the verdict of the run is undetermined. The evaluation option is `imposed`, the result lists the
names under `imposed`, and the warning is `sheet-imposed`. An imposed voltage replaces no solved
value, so it is a different thing. See [Sweeps](sheet-format.md#sweeps).

## Imposed voltage

An imposed voltage is a node voltage that the designer states, for example a supply, a ground
reference or an input common mode. Nothing on the sheet sets it. The sheet file lists the node in
`levels`, and its expression reads only numbers and parameters classed `independent`, or is
exactly the expression that a hold keeps fixed at a gate node. A sizing parameter that carries such
a voltage writes `"class": "independent"`. See [Voltages the sheet
imposes](sheet-format.md#voltages-the-sheet-imposes-levels) and [Parameters](sheet-format.md#parameters).

## Infeasible

Infeasible is one of the five verdicts of a sheet. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. Four
causes make a sheet infeasible where the design is sized: `no-solution`, `no-point` with a proof,
`outside-range` with a proof, and `fails` for an ideal current source below 0 V. At a corner, `no-solution` and
a proved `no-point` mean that these sizes have no operating point there, and the sheet is
[non-compliant](#non-compliant). See
[Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Input range

The input range is the set of input common-mode voltages at which every transistor of a sized design
stays in saturation. The sizes are held. Each end names the transistor that leaves saturation beyond
it. The sheet can ask for a range of its own, which the operating range states, and the margin
compares the two. The function is `inputRanges`. See [Input range](sheet-format.md#input-range).

## Item

An item is one entry of the result of an evaluation. It is the sheet, a value, a device, a search
or a requirement. A value is a parameter or an equation, and a search is one solved parameter. A
requirement item is any check, of any check kind. Its status is `ok`, `failed` or `withheld`. See
[Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Kept design

A kept design is a stored copy of a sheet, to compare a later design with it. It holds the sheet with the
copies of its blocks and the time, and no results. The button `Keep` stores one, and the screen names it
by its time, as in `kept 14:20`. See [Two designs side by side](ui.md#two-designs-side-by-side).

## Left to set

A value is left to set while its field is empty and the design needs it. The same holds for a missing
statement about a transistor, such as its gm/ID. The line under the title counts them as `left to set`.
A script gets them as `left` from `countStatements`. See
[The Design tab of a sheet with a circuit](ui.md#the-design-tab-of-a-sheet-with-a-circuit).

## Library

The library is the set of sheets that the app ships, together with each sheet that you imported. A
block can refer to a library sheet by its id. The sheet menu lists imported sheets under
`My library`.
See [References](sheet-format.md#references).

## Margin

The margin of a check is the signed distance from a side to its bound, positive when the check
holds. The relative margin divides it by the bound. The screen shows a signed percentage, and it shows
millivolts for the saturation of a transistor. See
[Checks](sheet-format.md#checks-checks).

## Netlist comparison

The app matches the parts of a sheet with the parts of a SPICE netlist by type and connections, and
lists what differs. The result never changes the verdict of the sheet. The screen calls the action
`compare with a netlist`, or `a netlist…` in the list of `Compare`. See
[The comparison with a netlist](ui.md#the-comparison-with-a-netlist).

## Nominal condition

The nominal condition is the condition that the bench designates as nominal. Sheets size there by
default. Until you designate one, the app picks the tt condition nearest 27 °C. It picks none when
two are equally near. It holds for the tables of every finger width of the device. The screen marks the
nominal condition with a star. See
[Header chips](ui.md#header-chips).

## Non-compliant

Non-compliant is a verdict of a sheet and of one point. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. A point is
non-compliant where a critical check fails by more than the [table error](#table-error), or where the engine proved
that the sized design cannot hold a required voltage. A sheet is non-compliant where one of its points is, or
where the sized design has no operating point at a corner.

## Operating axes

The operating axes are the parameters that the design must work across, each with a low end and a
high end. Each combination of the ends is a corner. The sheet file writes `operatingAxes`. See
[The operating axes](sheet-format.md#the-operating-axes-operatingaxes).

## Operating point

The operating point and the scale of a design are defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. In the
givens, `gm_id`, `ft`, `gm_gds`, `av0`, `vstar` and `vgs` fix the operating point. See
[The givens](sheet-format.md#the-givens-givens).

A circuit with fixed sizes can have several operating points, for example a latch. The line under the title then says
how many more there are, and the result lists them in `operatingPoints`. The words `the circuit leaves this operating
point` mean that the smallest disturbance grows there (`leavesPoint`). See
[Several operating points](sheet-format.md#several-operating-points).

## Operating range

The operating range is the range that a sheet claims to work across. A corner check evaluates the sized
design at each end. It is a statement about the application, so it does not move with the process.
The sheet file writes `operatingRange`. A sheet with a circuit shows it as `must work over`. See
[The operating range](sheet-format.md#the-operating-range-operatingrange).

## Outside the circuit

What stands outside the circuit is the supply, the inputs, the bias currents, the loads and every other
part of the test bench. The application gives these values, so the design doesn't choose them. The
sheet file has a voltage of this kind in `imposed`, and writes `"testbench": true` for a component. The
two inputs of a differential pair are tied where both entries of `imposed` name one parameter. See
[The Design tab of a sheet with a circuit](ui.md#the-design-tab-of-a-sheet-with-a-circuit).

## Pass-through column

A pass-through column is a table column that the importer does not recognize. It stays a numeric
quantity with a lower-case name and is not scaled to the sized width. A name that collides reads as
`table__<name>`. See [The width contract](sheet-format.md#the-width-contract).

## Physical check

A physical check is a critical check that must hold for the design to be physically possible, for
example a saturation margin, or at least 0 V across an ideal current source. The screen shows it in the
group Physical limits. The sheet file writes the check kind `physical`. See
[Check kinds](sheet-format.md#check-kinds).

## Physical range

The physical range of a solved node voltage is the interval that the circuit allows it, between the
nodes around it. Only a circuit sheet has one. See [Three ranges](sheet-format.md#three-ranges).

## Placement

A placement names the four nodes that one device sits on, which are drain, gate, source and body. A
list of placements places one sizing several times. The sheet file writes it in `nodes`. See
[Naming the nodes](sheet-format.md#naming-the-nodes-nodes).

## Polarity

The polarity of a table or a sheet is its channel type, n or p. A table gets its polarity only from
its `# polarity:` line, which can also be written `# type:`. A sheet writes `polarity`, and the
engine reads a missing one as `n`. See [The document model](sheet-format.md#the-document-model).

## Port

A port is a node of a child sheet that a parent may connect. The child declares it in `ports`, and
the block of the parent maps each port to one of its own nodes. See
[Naming the nodes](sheet-format.md#naming-the-nodes-nodes).

## Port contract

A port contract is the set of small-signal quantities that a library sheet publishes for a
neighbouring stage. Each quantity has a reserved name, such as `Rout` or `cgg_in`, and `provides`
lists it. See [Port contracts](sheet-format.md#port-contracts).

## Provides

The `provides` list of a sheet names the values that it gives to a parent. A parent reads each one
as `block__name`. See [Composition](sheet-format.md#composition).

## Range end

A range end is one end of the operating range, or a named end that sets several parameters at once.
A check at a range end has a name such as `cm-lo@sr-spec`. See
[The operating range](sheet-format.md#the-operating-range-operatingrange).

## Read beyond the table

A read beyond the table asks a device for a point that its table does not hold. The device is not
sized, and the verdict of the point is undetermined unless a critical requirement fails. The screen heading is `outside the table`, and the cause key is
`outside-table`. See [A read beyond the table](sheet-format.md#a-read-beyond-the-table).

## Reference

A reference is a block that points at a library sheet by its id, in place of an embedded copy. It
resolves again before each evaluation. The sheet file writes `ref`. See
[References](sheet-format.md#references).

## Region

The region of a device is the region of operation that it must stay in, saturation or triode.
Saturation is the default. The sheet file writes `region` in the givens for triode, or for no
requirement. The engine tests the region with a physical check whose id is `region`.
See [The region](sheet-format.md#the-region-region).

## Requirement

A requirement is a check that states a target of the application, for example a limit on the noise.
The number is its target. The designer marks each requirement as critical or advisory, with a box in
its row of the group Requirements or under its field in the Picker. The sheet file writes the check
kind `spec` for a critical requirement and `advisory` for an advisory one. As an item kind, a
requirement is any check (see [Item](#item)). See [Check kinds](sheet-format.md#check-kinds).

## Residual

The residual of a loop of the netlist is how far its voltage statements miss, in volts. See
[What the check reports](sheet-format.md#what-the-check-reports).

## Room

Room is how far two choices of a design can move at the same time, in any combination, before a
critical requirement fails. The scripting value is a ratio. A ratio of 1.15 means that each value can go
up by 15 % and down by 13 %, and the screen writes the smaller one, `±13 %`. A length counts up to the
last one in the table that passes. See
[The map of two choices](sheet-format.md#the-map-of-two-choices).

## Scale

The scale of a design is defined, with the operating point, in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. In the
givens, `gm`, `id` and `W` fix the scale. See [The givens](sheet-format.md#the-givens-givens).

## Search range

The search range of a solved parameter is the interval that the author types as its `min` and
`max`. The engine searches it first. It is not a requirement, so a root outside it is reported. See
[Three ranges](sheet-format.md#three-ranges).

## Signed table

A signed table is a PMOS export with negative `vgs` and `vds` sweeps. When the file declares
`# polarity: p`, the importer makes most value columns magnitudes and keeps the signs of the axis
columns. Without that line, the importer changes nothing and QA flags the signs. See
[Units and sign conventions](mostab-format.md#units-and-sign-conventions).

## Simplification

A simplification is a change to the circuit that a designer makes by hand. The sheet declares it,
and the engine never applies one by itself. The one simplification is
`no-channel-length-modulation`. The screen calls it `Drain effects ignored`, with the detail
`V_DS held at V_GS`, or the typed voltage, as in `V_DS held at 0.9 V`. These words come from
`SIMPLIFICATION_LABEL` in `src/sheet/describe.ts`. The sheet file writes `simplifications`. See
[A declared simplification](sheet-format.md#a-declared-simplification-simplifications).

## Simplified circuit

The simplified circuit is the full circuit read under the simplifications that the sheet declares.
The engine solves it a second time, and the screen marks its values with ≈. A proof on it makes a sheet
[infeasible](#infeasible) only where the full circuit has no design and no proof. See
[A declared simplification](sheet-format.md#a-declared-simplification-simplifications).

## Sized design

A sized design is defined in [Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these)
in `CLAUDE.md`. It is the design that the base run sized, with its widths, lengths and currents
fixed. A corner check evaluates it. See [What "the same design" means at a
range end](sheet-format.md#what-the-same-design-means-at-a-range-end).

## Smallest width

The smallest width is the narrowest channel that the design rules of a process let a device be drawn
at, for example 420 nm. The table file writes it as `min_width`, and the engine checks each sized
transistor against it. The screen calls the check `smallest width`, and its id is `min-width`. See
[The smallest width](sheet-format.md#the-smallest-width-min_width).

## Solved parameter

A solved parameter is a parameter that carries `solveFor` or `designConstraint`, so the engine finds its
value. It calculates the value where the relation states it, and searches for it otherwise. A solved parameter cannot be swept. The screen lists it in the group `Found`
of the design column. See
[Closing a bias loop](sheet-format.md#closing-a-bias-loop-solvefor).

## Spec parameter

A spec parameter states what the sheet must meet, for example a supply voltage or a load
capacitance. The screen lists it in the group `Spec` of the design column, or in the group
`Targets` when its name ends in `_target`. The sheet file writes
`"role": "spec"`. See [Parameters](sheet-format.md#parameters).

## Strategy

A strategy is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Structure gate

The structure gate is the check of the structure of a sheet before the engine evaluates it. It
proves that each unknown is set exactly once and that each name resolves. See
[The structure gate](sheet-format.md#the-structure-gate).

## Sweep

In a table, a sweep is an axis column with two or more values. In a sheet, a sweep evaluates the
design across the range of one parameter. The edge of a window that lies between two samples is
located by bisection. See
[Sweeps](sheet-format.md#sweeps).

## Table

A table is one characterization of one device at one condition, from one mostab file. It holds only
the raw outputs of the simulator on a complete grid. See
[Scope: one file, one table](mostab-format.md#scope-one-file-one-table).

## Table error

The table error of a number is an estimate of how far the number can be off because a device is read
between the stored points of its table. The real error can be smaller or larger. A number has a mark
when its table error is over 1 %, and a check also when its margin is smaller than the table error of
that margin. On the screen the mark follows the number, for example `58.49 dB ± 0.1 dB`. The function
is `tableErrors`. See [Table error](sheet-format.md#table-error).

## Table range

The table range is the set of values that the table of a device holds on each axis. The engine never
sizes a device outside it. See [Three ranges](sheet-format.md#three-ranges).

## Tainted node

A tainted node is a node whose voltage follows from a statement on a block of the netlist that does not
close. The report of the wiring check gives no voltage for it. See
[What the check reports](sheet-format.md#what-the-check-reports).

## To correct

A value to correct is a value that you typed and that lies outside the table of a transistor that
reads it, for example a length of 0.5 m. The line under the title counts these values as
`to correct`, and the message at each field gives the range of the table. A script reads them from
`typedOutside`. In a sheet with a circuit, a mistake in the file and a statement that is one too many
also count. See [A read beyond the table](sheet-format.md#a-read-beyond-the-table).

## Undetermined

Undetermined is a verdict of a sheet and of one point. A point that the engine did not calculate
also leaves the sheet undetermined. It is defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`.

## Value column

A value column is a column of a table that holds a measured quantity at each grid point, for
example `id` or `gm`. See [Value columns](mostab-format.md#value-columns).

## Verdict

A verdict is the label of the result of a sheet, or of one point where it is checked. The verdict of
the sheet follows the worst point: the design point, each end of the operating range and each
condition that you check at. The five verdicts of a sheet and the five of a point are defined in
[Architecture rules](../CLAUDE.md#architecture-rules-do-not-break-these) in `CLAUDE.md`. The keys
are `DesignVerdict` and `SizedVerdict` in `src/sheet/states.ts`. See
[The checks and the verdict](ui.md#the-checks-and-the-verdict).

## Voltages

The view `Voltages` shows each branch of a circuit from the supply to ground as a column drawn to scale.
Each transistor has its V_DSAT and its headroom in it. See
[The voltages of a sheet with a circuit](ui.md#the-voltages-of-a-sheet-with-a-circuit).

## Withheld

A withheld item depends on an item that failed, so the engine does not evaluate it. It names the
failed items, nearest first. The screen shows it as `not calculated`, and the status key is
`withheld`. See [Items, statuses and causes](sheet-format.md#items-statuses-and-causes).

## Wiring

The wiring of a sheet is its netlist. It names the node of each device terminal and the node
voltages that the sheet holds. The voltages of each device are differences of its node voltages.
The sheet file writes `nodes` and `levels`, in format version 2. See
[Wiring](sheet-format.md#wiring-nodes-levels).

## Works over

The range over which a design works, for one value from [outside the circuit](#outside-the-circuit), is
every number of it at which all critical requirements hold. W and L of each transistor stay as they are,
and so do the other values. It covers every checked condition and both ends of each other operating range.
Each end names the requirement that fails beyond it. The screen says `works over, with these sizes`. The
function is `worksOver`. See [How far a value from outside can go](ui.md#how-far-a-value-from-outside-can-go).
