# Updating a sheet or a script for the current format

This page tells you what to change in a sheet file or a Node script that was written for an earlier format. [docs/sheet-format.md](sheet-format.md) specifies the current format. [Scripting the core](../README.md#scripting-the-core) shows how to run the core from Node.

## Add the wiring to a sheet without a format version

The tool still reads a sheet that has no `formatVersion`. It refuses each transistor in that sheet until the sheet names the nodes of the transistor. It also refuses each solved param that has no range. When you run the sheet, the result lists each missing item first, before anything that depends on it.

To update the sheet, add `"formatVersion": 2` and write the nodes of each transistor. The `nodes` of a sheet or of a block name them, and `levels` gives each node voltage that you impose. A node that only one terminal names needs a voltage in `levels` or a place in `ports`. [Wiring](sheet-format.md#wiring-nodes-levels) describes these keys. No function of the core drafts the wiring, so a script cannot call `proposeWiring`, `applyWiringProposal` or `formatWiringProposal`.

## Required statements in a sheet

**Give each solved param a range.** The tool searches each `solveFor`, `designConstraint` and `hold` param between its `min` and `max`. It never uses the stored value as a starting point. A voltage, a device length or a gm/ID can leave out the range, because the wiring or the table gives one. Any other solved param, such as a current or a ratio, needs a range. The tool names each param that has none in one message, and `solve.unknowns` lists them.

**Write the sheet in format version 2.** Set `"formatVersion": 2`, and give the wiring in `nodes`, `levels`, `elements` and `ports`. Each sized device names its nodes. A sheet that is not a circuit declares `"nodes": "none"`. The tool reads no gate `wiring` key on a block, in any format.

**Map the ports of each child that has wiring.** A parent that includes such a child maps each port of the child through the block's `ports`. Use an empty map for a child with no ports.

**Say what sets the gate of a device in a corner check.** A device can have a gate voltage and a current but no width. In a corner check, the tool keeps its width and current, unless a `hold` balances its current. Validation gives the warning `sheet-ideal-current` when the sheet does not say which, except for a diode connection.

**Give the slope of the flicker noise to a noise over a band.** `noise_rms`, and `integratedNoise` of the core, take the slope as their fifth argument. In a sheet, a call of `noise_rms` with four arguments gives no number, and the message says what to add. In a script, a call of `integratedNoise` with four arguments throws an error. Add the `ef` of the device whose corner the call reads, for example `M1__ef`.

**Check the outputs that you read from a library sheet.** The library draws bias references and cascode bias branches as child sheets. It also has no `provides` entries that nothing reads. If your sheet reads an output of a library sheet by reference, check that the name exists.

## Results in a script

**A result has one verdict.** Read `verdict.verdict` of a result, where an earlier script reads `feasible`, `complies` or `point`. It is `feasible`, `non-compliant`, `infeasible` or `undetermined`. A script that tests `feasible` for true now tests `verdict.verdict === 'feasible'`. A sheet with a mistyped name in an equation, or with a voltage classed `assumed`, reads `undetermined`. The screen shows the same word, except for a sheet that validation refuses. The screen shows `not calculated` for that sheet, and `runSheet` still gives a verdict. The other results change as follows:

- The verdict follows the worst point that is checked, and `verdict.decidedBy` lists the points that decide it. Read `designPoint` for the design point alone.
- A range end and a point of a condition run have `verdict` in place of `state`. Read `compliant` for `complies`, `non-compliant` for `does-not-comply`, and `undetermined` for `no-answer`. A fourth word, `no-operating-point`, means that the tool proved that there is none. A point that was not calculated has no `verdict`. This field also replaces the function `pointState`.
- A block has `verdict` in place of `feasible` and `sizedVerdict`. It is the verdict of the block at that point, in the words of one point. Read `compliant` there for `feasible`, and `no-operating-point` for `infeasible`. `blockOver` gives the verdict of the block over every point, in the words of a design.
- A run that checks a sized design at another condition has a verdict in the words of one point too. Read `compliant` there for `feasible`.
- A sweep has `verdicts` in place of `feasible`, and `complete` in place of `stands`. One sample of it has `verdict` and `complete`. Where it has no samples, `none` gives the reason. Its two ends can come from the option `ends`.
- `choiceMap` replaces `sweepSheet2`. It gives the edges of the part where every critical requirement passes, in place of a verdict for each cell of a grid.
- `stopLines` gives the text of a sample without a design, with its fix, in place of `stopFix`.
- `aggregateConditionRuns` gives `verdict` in place of `feasibility`, over every point of every condition. It gives `checkedPoints` in place of `compliance`, and that count includes the design point.
- A sized netlist (`sizedNetlist`) has `verdict` in place of `feasible`.
- `verdict.missed` lists the advisory requirements that fail. `verdict.notCalculated` lists the advisory requirements that give no number.

**A solved node voltage is searched where the wiring allows.** The tool searches the author's range first. Then it searches the range that the wiring gives the node. If it finds no sign change in either range, the verdict of a range end is `undetermined`. This result does not prove that no solution exists.

**A table column that the namespace does not name reaches the sheet.** The sheet reads it by its own name. If that name is already in use on the sheet, the sheet reads it as `table__<column>`, and the result gives a warning.

**Derived figures follow the current formulas.** The thermal-noise floor includes the body effect. The formulas for cascode output resistance, margins, noise and capacitance agree with simulation. Sizing and operating points do not depend on these formulas, but figures derived from them can differ from an earlier run.

**A device of a circuit is calculated at the voltages of its nodes.** Its `vds`, `vsb` and `vgs` are differences of node voltages, and `bias` in its sizing report holds them. The sizes follow the nodes. If a voltage in the givens does not agree with the nodes, the wiring check reports the difference. If the givens state no `vsb`, the nodes give it, and `assumed` does not list `vsb`. Read `bias`, `vgs` and `id` of `sizing` where an earlier script reads `terminals` or the type `DevicePoint`. Give `runCaveats` the result alone.

**A block with failed inputs is not evaluated.** If an override of a block does not resolve, the block reports no sizing and no checks. The exception is a voltage of a device that its nodes give. A finding that follows from a withheld block carries the path of that block as `cause`. An info line `sheet-follow-on` comes first in the list. A finding that validation and evaluation give in the same words appears once.

**A failed search leaves no number.** Read `withheld` to find each solved param that a failed search did not find. Each such param, and each value that reads it, is missing from `values`. A script that reads one from `values` gets `undefined`. A check that reads one is `na`, and the report of a block does the same for its own search. The tool still searches each param that does not depend on the failure, and it evaluates everything that the failure does not touch.

**A device read beyond its table is not sized.** Suppose a sheet asks a table for a bias, a length, a gate voltage, a gm/ID or a current outside the table. The device is then not sized, and the verdict of the point is `undetermined`. It is `non-compliant` only when a critical requirement that does not read the device fails. Read `outside` on `SizingReport` and `SizeResult`. It is a list of records `{ device, quantity, asked, held: [lo, hi] }`. Call `outsideIn` to collect these records. A range end, the compliance point of a process condition, a sweep sample and a sensitivity entry carry the same records as `outside`. In a corner check, the point is also `undetermined` when a device needs a gate voltage outside its table to carry its current.

**Give `widthCopies` the widths of matched transistors as a list.** It returns the number of copies of each one, so that their copies are as equal in width as possible. The second argument is the finger width of the table. For one transistor, write `widthCopies([W], Wf)[0]` in place of `widthCopies(W, W0)`. A sizing report and a transistor of a sized netlist have this finger width as `Wf`, in place of `W0`.

**Give `solvedValuesIn` the result alone.** Call `solvedValuesIn(result)` in place of `solvedValuesIn(doc, result)`. A result lists each value that the tool found, so the function needs no sheet. The list also holds each node voltage that the tool searched for.

**Read a lookup result through `values`.** `lookup`, `lookupByQuantity` and `lookupByGmId` return `{ values, at, clamped, warnings }`. Read `r.values.gm_id`, because `r.gm_id` is `undefined`. Name each swept axis of the table in the point, in lower case, for example `l`. A missing axis or an axis name in capitals gives a `LookupError`. A coordinate outside the table is read at the edge, and `clamped` and `warnings` report it.

**A transistor is named by its path.** `typedAxisReads(doc)` lists the typed values that a transistor reads from its table. The `path` of an entry holds the names from the top sheet down to the transistor, such as `['bias', 'ref']`. An earlier script reads the index of each block there.

**A table of a device can be without its values.** The tables of a device that `groupDevices` gives, in `conditions`, have the type `AnyTable`, because the core also takes a table that says only its identity, header and axes (`headerOf`). A TypeScript script that reads a column of such a table takes it through `valuesOf`, for example `valuesOf(device.conditions[0])`. A JavaScript script that gives whole tables works as before.

**A device can have tables of several finger widths.** `groupDevices` puts them in one device, so two tables at one condition can both be right. Give `tableAt(device, key, width)` and `canProjectAt(device, key, width)` the finger width in metres as the third argument. Give `undefined` where the tables have one finger width. `nominal` of a device is a condition and not a table, so read its table with `tableAt(device, device.nominal, width)`. A resolver that you write gets the finger width as its second argument. Give `projectingResolver` the device of the sheet as its third argument, so that a transistor can read another finger width of that device than the sheet does. `fingerWidthOf(table)` gives the finger width of a table.

**Functions that say what a value depends on have new names.** Call `typedVoltages(doc)` in place of `dcInputs(doc)`. It lists the voltages classed `assumed` and the voltages with no class, each with every transistor that they feed. Call `exprProvenance(doc, level, expr)` in place of `exprRoots`. Its `cycles` list only the loops that no search closes, so an entry has no `closed`. Read the field `solvedReads` of `devicePropertySensitivities` in place of the function `solvedReads`. Call `namesOf(expr)` in place of `identifiersOf` and `expressionReads`.

**Load a sheet file with `sanitizeSheet` from the core.** It brings earlier key names up to date. It names a check that has no id `check-<n>` by default.
