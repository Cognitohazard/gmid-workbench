# Updating a sheet or a script for the current format

This page tells you what to change in a sheet file or a Node script that was written for an earlier format. [docs/sheet-format.md](sheet-format.md) specifies the current format. [Scripting the core](../README.md#scripting-the-core) shows how to run the core from Node. The examples on this page use `refs`, an index of the sheet library that `buildSheetRefIndex` makes.

## Add the wiring to a sheet without a format version

The engine still reads a sheet that has no `formatVersion`. It refuses each transistor in that sheet until the sheet names the nodes of the transistor. It also refuses each solved param that has no range. When you run the sheet, the result lists each missing item first, before anything that depends on it.

The core can draft the wiring from the givens of the sheet. Treat the draft as a starting point that you correct. Only a diode connection is certain. The core infers each other connection from two terminals that the sheet writes at the same voltage. If the sheet includes other sheets by reference, resolve it first, so that the draft covers the children too.

```js
import {
  applyWiringProposal,
  formatWiringProposal,
  proposeWiring,
  resolvedSheet,
} from './dist/index.js';

const tree = resolvedSheet(oldSheet, refs).doc; // oldSheet is the sheet that you update
const proposal = proposeWiring(tree);
console.log(formatWiringProposal(proposal)); // each node marked certain, inferred or unknown
const copy = applyWiringProposal(tree, proposal); // format version 2; the input is untouched
```

The copy holds each child inline. To keep a child in its own file, write the `doc` of each block back to the file that its `ref` names.

## What a sheet must state

**Give each solved param a range.** The engine searches each `solveFor`, `designConstraint` and `hold` param between its `min` and `max`. It never uses the stored value as a starting point. A node voltage or a device length can leave out the range, because the wiring or the table gives one. Any other solved param, such as a current or a ratio, needs a range. The engine names each param that has none in one message, and `solve.unknowns` lists them.

**Write the sheet in format version 2.** Set `"formatVersion": 2`, and give the wiring in `nodes`, `levels`, `elements` and `ports`. Each sized device names its nodes. A sheet that is not a circuit declares `"nodes": "none"`. The engine reads no gate `wiring` key on a block, in any format.

**Map the ports of each child that has wiring.** A parent that includes such a child maps each port of the child through the block's `ports`. Use an empty map for a child with no ports.

**Say what sets the gate of a device in a corner check.** A device can have a gate voltage and a current but no width. In a corner check, the engine keeps its width and current, unless a `hold` balances its current. Validation gives the warning `sheet-ideal-current` when the sheet does not say which, except for a diode connection.

**Check the outputs that you read from a library sheet.** The library draws bias references and cascode bias branches as child sheets. It also has no `provides` entries that nothing reads. If your sheet reads an output of a library sheet by reference, check that the name exists.

## What a script reads

**A solved node voltage is searched where the wiring allows.** The engine searches the author's range first. Then it searches the range that the wiring gives the node. If it finds no sign change in either range, a range end is `no-answer`. This result does not prove that no solution exists.

**A table column that the namespace does not name reaches the sheet.** The sheet reads it by its own name. If that name is already in use on the sheet, the sheet reads it as `table__<column>`, and the result gives a warning.

**Derived figures follow the current formulas.** The thermal-noise floor includes the body effect. The formulas for cascode output resistance, margins, noise and capacitance agree with simulation. Sizing and operating points do not depend on these formulas, but figures derived from them can differ from an earlier run.

**A block with failed inputs is not evaluated.** If an override of a block does not resolve, the block reports no sizing and no checks. A finding that follows from a withheld block carries the path of that block as `cause`. An info line `sheet-follow-on` comes first in the list. A finding that validation and evaluation give in the same words appears once.

**A failed search leaves no number.** Read `withheld` to find each solved param that a failed search did not find. Each such param, and each value that reads it, is missing from `values`. A script that reads one from `values` gets `undefined`. A check that reads one is `na`, and the report of a block does the same for its own search. The engine still searches each param that does not depend on the failure, and it evaluates everything that the failure does not touch.

**A device read beyond its table is not sized.** Suppose a sheet asks a table for a bias, a length, a gate voltage, a gm/ID or a current outside the table. The device is then not sized, and the point has no answer. Read `outside` on `SizingReport` and `SizeResult`. It is a list of records `{ device, quantity, asked, held: [lo, hi] }`. Call `outsideIn` to collect these records. A range end, the compliance point of a process condition, a sweep sample and a sensitivity entry carry the same records as `outside`. In a corner check, a device that needs a gate voltage outside its table to carry its current is `no-answer`.

**Read a lookup result through `values`.** `lookup`, `lookupByQuantity` and `lookupByGmId` return `{ values, at, clamped, warnings }`. Read `r.values.gm_id`, because `r.gm_id` is `undefined`. Name each swept axis of the table in the point, in lower case, for example `l`. A missing axis or an axis name in capitals gives a `LookupError`. A coordinate outside the table is read at the edge, and `clamped` and `warnings` report it.

**Load a sheet file with `sanitizeSheet` from the core.** It brings earlier key names up to date. It names a check that has no id `check-<n>` by default.
