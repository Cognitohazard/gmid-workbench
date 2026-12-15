# Updating a sheet or a script for the current format

This page is for a sheet file or a Node script that was written for an earlier version of the sheet format or of the core. [docs/sheet-format.md](sheet-format.md) specifies the current format, and [Scripting the core](../README.md#scripting-the-core) shows how to run the core from Node. The examples on this page use `refs`, an index of the sheet library that `buildSheetRefIndex` makes, as the README shows.

## Updating a sheet written for an earlier format

The sheet format is still changing, and a sheet written for an earlier version is updated by its
author: the list below says what each change asks for. A sheet saved before the format carried
wiring (no `formatVersion`) is still read, but a transistor in it is refused until the sheet names
the nodes it sits on, and a solved param with no range is refused until it states one. Running it
lists exactly what is missing, ahead of anything that follows from it.

The core drafts the wiring from the givens — a draft to correct, since the earlier format never
said which node a terminal sits on: only a diode connection is certain, and every other join is
inferred from two terminals written at the same voltage. Resolve a sheet that includes others by
reference first, so the draft covers its children:

```js
import {
  applyWiringProposal,
  formatWiringProposal,
  proposeWiring,
  resolvedSheet,
} from './dist/index.js';

const tree = resolvedSheet(oldSheet, refs).doc;
const proposal = proposeWiring(tree);
console.log(formatWiringProposal(proposal)); // each node marked certain, inferred or unknown
const copy = applyWiringProposal(tree, proposal); // format version 2; the input is untouched
```

The copy holds every child inline; to keep a child in its own file, write each block's `doc` back
to the file its `ref` names.

## Breaking changes for core callers

Since the sheet format reference of October 11 (38029f9), a script that builds or runs sheets
needs to know:

- **A solved param is searched in a range.** Every `solveFor`, `designConstraint` and `hold` param
  is searched between `min` and `max`; the stored value is never read as a starting point. A node's
  voltage or a device's length may leave them out and is searched in the range its wiring or its
  table gives it; any other param — a current, a ratio — without a range is refused, and all such
  params on a sheet are named in one message (`solve.unknowns` lists them).
- **A sheet names its wiring.** Format version 2 (`"formatVersion": 2`) carries `nodes`, `levels`,
  `elements` and `ports`. A sized device names the nodes it sits on, or the sheet declares
  `"nodes": "none"`; a sheet in the earlier format with a sized device is refused. A block's
  earlier gate `wiring` is read by no format.
- **A parent of a child with its own wiring states wiring too.** A sheet that composes a child
  stating its own wiring maps every port the child declares through the block's `ports` (an empty
  map for none).
- **A solved node voltage is searched where its wiring allows.** The author's range first, then
  the range the wiring puts the node in; a solved node voltage with no crossing anywhere there
  makes a range end `no-answer`: finding none is not shown to be no solution.
- **A held design keeps a device's gate only when the sheet says so.** A device given a gate voltage
  and a current and no width is held at its width and current unless a `hold` balances its current;
  validation warns (`sheet-held-current`) where nothing says which, except for a diode connection.
- **Library sheets changed shape.** Bias references and cascode bias branches are drawn as child
  sheets, and `provides` nothing read were dropped: a sheet that includes a library sheet by
  reference and reads one of its outputs should check the name still exists.
- **Table columns reach sheets.** A column the namespace does not name is read by its name; one
  that collides with a name the sheet uses is read as `table__<column>`, with a warning.
- **Derived figures moved.** Body effect counts in the thermal-noise floor, and cascode output
  resistance, margins, noise and capacitance formulas were corrected against simulation. Sizing and
  operating points are unchanged; figures derived from them may differ.
- **A block whose inputs failed is not evaluated.** When a block's override does not resolve, the
  block reports no sizing and no checks instead of a design sized on its own defaults. A finding
  that follows from a block whose outputs were withheld carries that block's path as `cause`, and a
  `sheet-follow-on` info line leads the list. A finding that validation and evaluation state in the
  same words is reported once.
- **A failed search leaves no number.** When a solve fails, the solved params it did not find, and
  everything that reads them, are absent from `values` and listed in `withheld` with the param each
  traces back to; a check that reads one is `na`, and a block's report does the same for its own
  search. A script that read a failed search's last trial value from `values` now reads
  `undefined`. The params that read nothing not found are still searched, and what the failure
  does not touch is evaluated as before.
- **A device read beyond its table is not sized.** Where a sheet asks a device's table for a bias,
  length, gate voltage, or a gm/ID or current it does not hold, the device is not sized and the point
  has no answer — never feasible, never `does-not-comply`. `SizingReport.clamped` and
  `SizeResult.clamped` (axis names) are replaced by `outside`, a list of records
  `{ device, quantity, asked, held: [lo, hi] }`; `clampedIn` is replaced by `outsideIn`, which returns
  those records. A range end, a process condition's compliance point, a sweep sample and a
  sensitivity entry carry the same records as `outside`. A held device whose current would need a gate
  voltage past its table is now `no-answer` where it was `does-not-comply`.
- **A lookup returns what it read and where.** `lookup`, `lookupByQuantity` and `lookupByGmId`
  return `{ values, at, clamped, warnings }` instead of the bare quantities: read `r.values.gm_id`
  where a script read `r.gm_id` (which is now `undefined`). The point must name the table's axes
  exactly (`l`, not `L`) and every swept axis; a script that left `vds` out, or wrote an axis in
  capitals, now gets a `LookupError` instead of a reading at the table's first node. A coordinate
  off the table is still read at the edge, and now `clamped` and `warnings` say so.
- **The loader is in the core.** `sanitizeSheet` moved from the web app to the core; a check with
  no id is named `check-<n>` by default.

