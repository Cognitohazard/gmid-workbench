# Updating a sheet or a script for the current format

This page tells you how to bring a sheet or a Node script from an earlier format to the current one. [The sheet file](sheet-format.md) describes the current format. [Scripting the core](../README.md#scripting-the-core) shows a script that uses it.

## Open an earlier sheet

You do not have to rewrite a sheet by hand. Load the file in the app, or give it to `sheetFile.openSheet` in a script. The tool converts it to a sheet and a design with the numbers. The file on your disk stays as it is. An export writes the current format.

The app also converts the sheets that it keeps in the browser. It keeps a copy of each earlier one, and you can delete that copy.

After a conversion, the app lists what changed. In a script, the same list is in `report`:

| Field | Content |
|---|---|
| `removed` | statements that the circuit makes unnecessary, such as a `vds` that the nodes give |
| `toSet` | places that need a decision from you, each with a reason in `why` |
| `renamed` | names that the format does not allow, with their new names. A node `net-1` becomes `net_1`. |

```js
const { lines, pair, report, findings } = sheetFile.openSheet(readFileSync('old.json', 'utf8'), library, examples);
if (!pair) throw new Error(findings.map((f) => f.message).join('; '));
console.log(report?.toSet);
writeFileSync('new.json', sheetFile.writeProject(sheetFile.projectOf(pair)));
```

`library` is a `Map` from a name such as `mirrors-bias/simple-mirror` to a sheet. The tool takes the sheets of the blocks from there and puts a copy into the file. `examples` gives the example design for such a name, or `undefined`. An earlier sheet can leave a number to the library sheet of its block, and the tool then takes it from that design. Without `examples`, such a number is left to set.

If a part of an earlier sheet is damaged and the verdict can depend on that part, the tool does not open the sheet. The result then has no `pair` and no `lines`. `findings` says what is lost, and `report` still lists the changes.

## Decide what the conversion leaves open

Look at these five cases after a conversion:

- **Two or more lengths that the tool finds.** The tool can find one length. The result asks you to type each other one.
- **An end of the operating range that moved several values together.** The tool does not check such an end, and the report names it. Give each value its own `operatingRange`. The tool then checks every combination of the ends.
- **A block from the library.** The file holds a copy of its sheet. A later change of the library does not reach that copy.
- **A current, a ratio or a resistance that the tool finds.** It needs a `range`. The report names each one that has none.
- **The supply.** An earlier sheet does not say which node is its supply. Without the name, the tool sets no limit to an input voltage that it finds. Name the node in [`supplies`](sheet-format.md#the-supplies-supplies), for example `"supplies": ["vdd"]`.

A typed voltage or current that disagreed with the circuit also changes a result. The current format takes the voltages from the nodes and the currents from Kirchhoff's current law. The report gives both statements.

## The keys of a sheet

| Earlier key | Current form |
|---|---|
| `polarity`, and the sheet's own transistor in `givens` | an entry in [`transistors`](sheet-format.md#transistors-transistors) with its `type` |
| `nodes`, and a block with one transistor | the nodes `d`, `g`, `s` and `b` of the transistor |
| `vds`, `vsb` and `vgs` in `givens` | nothing in a circuit, because the nodes give them |
| `levels` | [`imposed`](sheet-format.md#voltages-that-a-source-holds-imposed) for a node that a source holds, and [`required`](sheet-format.md#statements-that-must-hold-required) for any other node |
| `solveFor`, `designConstraint` | `"value": "find"`, with the relation in `required`. A node voltage inside the circuit needs no entry. |
| `hold` | nothing. The tool finds the voltage from the nodes. |
| `prefer`, `findOrder` | [`goal`](sheet-format.md#a-length-found-from-the-requirements) with `min` or `max` |
| `role`, `class` | `owner`, which is `spec` or `choice` |
| `min` and `max` of a value | `range` for a choice. The ends of a slider stand in `metadata.sweeps`. |
| `convention` | nothing |
| `operatingRange` and `operatingAxes` of a sheet | [`operatingRange`](sheet-format.md#the-operating-range) of a value |
| `analyses` | nothing, because the netlist has the analyses |
| `doc` in a block | `ref`, with the sheet in [`sheets`](sheet-format.md#blocks-blocks-sheets) |
| `device`, `devices` and `channel` of a block | [`tables`](sheet-format.md#the-tables-of-a-design) of the design, and the `type` of the transistor |
| the kinds `physical` and `spec` of a requirement | `critical` |
| `M1__gm` in an expression | `M1.gm` |
| a number of the designer in the sheet | an entry in [`values`](sheet-format.md#the-entries-of-values) of the design |

## Functions of a script

Open each sheet with `sheetFile.openSheet`, or with `sheetFile.readSheet` where you hold the sheet and its design. Give the `lines` that they return to every other function:

| Earlier call | Current call |
|---|---|
| `sanitizeSheet(data)` | `sheetFile.openSheet(data, library)` |
| `buildSheetRefIndex`, `resolveSheetRefs`, `flattenSheetDoc` | nothing, because a file holds the sheets of its blocks |
| `runSheet(sheet, table, resolve, refs, options)` | `runSheet(lines, table, resolve, options)` |
| `runConditions(sheet, device, keys, deviceOf, refs, base)` | `runConditions(lines, device, keys, deviceOf, base)` |
| `withOverrides(sheet, { L_in: 1e-6 })` | a design with another number in `values`, read again |
| `boundForRun(sheet, device, deviceOf)` | `boundForRun(lines, device, deviceOf).doc` |
| `inputRanges(sheet, device, key, deviceOf)` | `worksOver('CM', lines, device, keys, deviceOf)` |
| `result.values.M1__W` | `sheetFile.numberAt(result, 'M1.W')` |
| `limitText(input)`, with `inputs` of `tableErrors` | [`nearestInLimit(lines, device, key, deviceOf)`](sheet-format.md#the-limit-of-an-input), which gives the typed values as numbers |
| `movedText(node, where)` | `node`, `from` and `to` of each entry in `moved` of `tableErrors` |

The argument `refs` and the option `refs` are gone from every function. This loop changes a length and calculates the design again:

```js
for (const L of [0.5e-6, 1e-6, 2e-6]) {
  const values = { ...design.values, 'M1.L': L };
  const { lines } = sheetFile.readSheet(sheet, { ...design, values });
  console.log(L, runSheet(lines, table, resolve).verdict.verdict);
}
```

**Read a number by its name in the file.** `values` of a result has internal names for some numbers, so use `sheetFile.numberAt`. It takes `GBW`, `M1.W`, `V(out)`, `bias.ref.vgs` and `gain:limit`.

**Give a sweep its ends.** `sweepSheet` and `sweepAtCondition` take them in the option `ends`, or from the typed `range` of the value. Without ends, the sweep has no samples, and `none` says why.

**Name what a sweep has to keep.** `sweepSheet` and `choiceMap` keep the equations, the found values and the node voltages. They also keep five values of each transistor, and each quantity that an equation or a requirement reads. For another quantity, such as `M1.cgg`, add an equation that reads it.

## Results in a script

**A result has one verdict.** Read `verdict.verdict` where an earlier script reads `feasible`, `complies` or `point`. It is `compliant`, `borderline`, `non-compliant`, `no-operating-point` or `undetermined`. No result reads `feasible` or `infeasible`. [Verdicts](sheet-format.md#verdicts) gives the meaning of each word. `verdict.decidedBy` lists the points that decide it.

**Each point has a verdict in the same words.** Read `designPoint` for the design point, and `verdict` of a range end or of a point of a condition run. This field replaces `state` and the function `pointState`. A point that was not calculated has no `verdict`.

**A value outside its typed range makes the design `non-compliant`.** The cause `outside-range` gives the value that was found. A value that the circuit can't take has the cause `impossible`.

**A block has a verdict at one point.** Its `verdict` replaces `feasible` and `sizedVerdict`. `blockOver` gives the verdict of the block over every point.

**The other results use the same words:**

- A sweep has `verdicts` in place of `feasible`, and `complete` in place of `stands`. `stopLines` gives the text for a sample without a design. `leavesOutEnds` says that the ends of the operating range were not checked.
- A sweep has no `windows`. Use `feasibleRange` for the values at which every critical requirement holds.
- A sample of a sweep reads `borderline` where the finished design does. The option `trial` leaves this comparison out.
- `findLength` can give a length with `misses`. No length passes then, and this one misses by less than the table error.
- `choiceMap` replaces `sweepSheet2`. It gives the edges of the part where every critical requirement holds. `best` is the design that the goal of the sheet prefers. It replaces `smallest`, which had the smallest gate area.
- `aggregateConditionRuns` has `verdict` in place of `feasibility`, and `checkedPoints` in place of `compliance`. `checkedPoints` counts the points under the word of each verdict, `not-calculated` and `total`.
- A sized netlist has `verdict` in place of `feasible`. Each of its transistors has one set of nodes in `on`, in place of the list `placements`.

**A value that was not found has no number.** A script reads `undefined` for it and for everything that depends on it. A requirement that reads it is `na`. The items of the result say what each one waits for.

**A requirement with `==` has a tolerance of 0.1 % where the file states no `tolPct`.** The two sides had to agree to 0.001 % before, so a design that missed such a requirement can now meet it. State a `tolPct` for another tolerance.

**A transistor outside its table is not sized.** `outside` in its `sizing` lists each record as `{ device, quantity, asked, held }`. `outsideIn` collects these records from a result.

**Read a transistor in `transistors`.** A result and the report of each block list their transistors there, and `blocks` has only blocks. [A transistor in the result](sheet-format.md#a-transistor-in-the-result) describes an entry.

| Earlier script | Now |
|---|---|
| `blocks`, for a transistor | `transistors` |
| `provides` and `point` of a transistor | `values`, with `W` and `L` in place of `w` and `l` |
| `W`, `L`, `Wf`, `vgs`, `id` and `bias` in `sizing`, and `terminals` | `values`, such as `values.W` and `values.vds` |
| the `verdict` of a transistor | its `status`, and the requirement on its region in `checks` |
| the items of `kind` `sheet` and `device` for a transistor | one item of `kind` `transistor`, with the name of the transistor |
| `givens` in the `device` or the `location` of a message | the path of the transistor, such as `M1` or `bias.M3` |

**`solvedValuesIn` takes the result alone,** because a result lists each value that the tool found.

**A part of `C(x)` has its name in `name`.** This field of an entry in `calculated` replaces `of`. The list can hold other numbers too, so look for the `kind` `sum`.

## Tables and lookups in a script

**Read a lookup through `values`.** `lookup` returns `{ values, at, clamped, warnings }`, so write `r.values.gm_id`. Name each swept axis in lower case. A missing axis gives a `LookupError`. A coordinate outside the table is read at the edge, and `clamped` and `warnings` say so.

**A device can have tables of several finger widths.** `tableAt(device, key, width)` and `canProjectAt(device, key, width)` take the finger width in metres, or `undefined` where there is one. `nominal` of a device is a condition, so read its table with `tableAt(device, device.nominal, width)`. A resolver that you write gets the finger width as its second argument. `projectingResolver` takes the device of the sheet as its third argument.

**A table of a device can be without its values.** The tables in `conditions` of a device have the type `AnyTable`. A TypeScript script reads a column through `valuesOf`, for example `valuesOf(device.conditions[0])`.

**Give `widthCopies` a list.** It takes the widths of matched transistors and the finger width, and it returns the copies of each one. For one transistor, write `widthCopies([W], Wf)[0]`. The finger width of a transistor in a result is `values.Wf`, where an earlier script reads `W0`.

**Give `noise_rms` and `integratedNoise` five arguments.** The fifth one is the slope of the flicker noise, for example `M1.ef`.

**Size a transistor from any two quantities.** `sizeDevice({ table, L, gm_id: 12, id: 20e-6 })` takes every quantity of the table in this way, such as `ro` or `gm_gds`. It replaces `lookupByGmId` and `lookupByQuantity`, because `vgs` and each other number of the transistor stand in its result. Where several transistors have both values, `others` lists the gate voltages of the other ones, and `near` takes one of them.

**Give `sizeDevice` the new number of a property in `property`.** It takes `{ key, value }`, for example `{ key: 'gds', value: 2e-6 }`, in place of `perturb` with a factor. `evaluateSheet` does not take `perturb`. `devicePropertySensitivities` gives how each result moves with each property.

**The tool finds each value that a sheet leaves to it.** `evaluateSheet` does not take `imposed`, and a result, a block and a verdict have no list `imposed`. To set such a value yourself, type it in the sheet or the design, and take out the statement that gives it.

**A change with a choice has two sides.** Each result and each requirement of `sheetSensitivities` has `more` and `less`, each with `delta` and `changePct`. Read `more.changePct` where an earlier script reads `relPerPct` or `changePct`, and `more.delta` where it reads `deltaPlus`. `dMarginPerUnit` and `next` are not there, and `more.to` gives the next length. `nextLengths` gives both neighbours of each length, and `sheetReason` takes the `side`. A device property is only made larger, and its change is in `changePct`.

**These functions have other names:**

| Earlier name | Current name |
|---|---|
| `identifiersOf`, `expressionReads` | `namesOf` |
| `findLengths`, `searchLengths`, `openLengths` | `findLength`, `searchLength`, `openLength`. The result of `findLength` has one `length` in place of the list `lengths`. |
| `analyzeStructure` | `circuitGraph` |
| the function `solvedReads` | the field `solvedReads` of `devicePropertySensitivities` |
