# The sheet file

A sheet file describes a circuit, the decisions about its devices and the equations that a designer writes for it. A design holds the numbers for one sheet. This page tells you how to write both, and what the tool does with each key.

Write a transistor as one line with its four nodes. The nodes give the transistor its voltages, and Kirchhoff's current law gives it its current where the other currents at a node are known. You type only what you decide, such as a length and a gm/ID. The tool calculates the widths, the voltages and the results from the device tables.

These pages hold what this page does not repeat:

- [Evaluation of a design sheet](how-it-works.md) follows one calculation from start to end.
- [Terms](terms.md) gives the meaning of each term.
- [The mostab format](mostab-format.md) describes the device tables.
- [Updating a sheet or a script](sheet-format-updates.md) tells you what to change in earlier files and scripts.

## A complete example

This sheet is a common-source stage. An n-channel transistor drives the load, and a p-channel transistor is its current source.

```json
{
  "formatVersion": 3,
  "title": "Common-source stage",
  "params": [
    { "name": "CL", "label": "load capacitance", "owner": "spec", "unit": "F" },
    { "name": "I_D", "label": "drain current", "owner": "choice", "unit": "A" }
  ],
  "ports": ["in"],
  "imposed": { "vdd": null, "vb": "find" },
  "supplies": ["vdd"],
  "required": { "V(out)": null },
  "feedback": { "out": "in" },
  "transistors": [
    { "name": "M1", "type": "n", "d": "out", "g": "in", "s": "gnd", "b": "gnd", "id": "I_D" },
    { "name": "M2", "type": "p", "d": "out", "g": "vb", "s": "vdd", "b": "vdd" }
  ],
  "elements": [{ "name": "CL", "kind": "C", "between": ["out", "gnd"], "value": "CL" }],
  "equations": [
    { "name": "Av", "label": "gain", "expr": "M1.gm/(M1.gds + M2.gds)", "unit": "V/V" },
    { "name": "GBW", "expr": "M1.gm/(2*pi*C(out))", "unit": "Hz" }
  ],
  "checks": [
    { "id": "gain", "kind": "critical", "lhs": "Av", "op": ">=" },
    { "id": "GBW", "kind": "critical", "lhs": "GBW", "op": ">=" }
  ]
}
```

The sheet has no numbers. It says these things:

- `params` names two values. The load comes from outside the design, and the designer chooses the drain current.
- `imposed` lists the nodes that a source holds. The design gives the voltage of `vdd`, and the tool finds the gate voltage `vb`.
- `supplies` says that `vdd` is the supply. The gate voltage that the tool finds must then be from 0 V to `V(vdd)`.
- `required` states that `out` must be at a voltage that the design gives.
- `feedback` states that a loop outside the sheet holds `out` there and drives the input `in`. Without it, nothing holds `out` at another corner or supply.
- `M1` carries `I_D`. `M2` states no current, because Kirchhoff's current law at `out` gives it the current of `M1`.
- `C(out)` is the capacitance of the node `out`. It is the load plus what the two drains add.

This design gives the numbers. Its keys under `values` are addresses in the sheet, such as `M1.L` for the length of `M1`.

```json
{
  "formatVersion": 3,
  "title": "20 MHz into 1 pF",
  "sheet": "Common-source stage",
  "values": {
    "CL": 1e-12,
    "I_D": { "value": 1e-5, "range": { "min": 2e-6, "max": 1e-4 } },
    "V(vdd)": 1.8,
    "V(out)": 0.9,
    "M1.L": 5e-7,
    "M1.gm_id": 15,
    "M2.L": 5e-7,
    "M2.gm_id": 12
  },
  "requirements": { "gain": 20, "GBW": 2e7 }
}
```

On one set of synthetic tables, this design is compliant. `M1` is 1.49 µm wide and `M2` is 0.76 µm wide. The gate of `M1` is at 517 mV, the gain is 25.5 and the GBW is 23.7 MHz. Tables of another process give other numbers.

A sheet can have many designs. A second design for this sheet can type `M1.W` in place of `M1.gm_id`, and the sheet stays the same.

In the app, load the file that holds the sheet and the design. In a script, `sheetFile.readSheet` reads the two, and `runSheet` calculates them. [Scripting the core](../README.md#scripting-the-core) has a full program.

## Sheets, designs and files

All numbers are in SI units, so a length of 0.5 µm is `5e-7`. Each file is JSON and starts with `"formatVersion": 3`. A file holds one of these:

| File | Keys that tell it apart | Content |
|---|---|---|
| Sheet | neither `sheet`, `values` nor `designs` | the circuit, the equations and the requirements |
| Design | `sheet` | the numbers for the sheet that `sheet` names |
| Sheet with its design | `sheets` and `designs` | one or more sheets and one design |

The third kind has a list of sheets with their names, and a list of designs:

```json
{
  "formatVersion": 3,
  "sheets": [
    {
      "name": "Divider",
      "sheet": {
        "formatVersion": 3,
        "title": "Divider",
        "imposed": { "in": null },
        "elements": [
          { "name": "R1", "kind": "R", "between": ["in", "mid"] },
          { "name": "R2", "kind": "R", "between": ["mid", "gnd"] }
        ]
      }
    }
  ],
  "designs": [
    {
      "formatVersion": 3,
      "title": "half of 1.8 V",
      "sheet": "Divider",
      "values": { "V(in)": 1.8, "R1.value": 10000, "R2.value": 10000 }
    }
  ]
}
```

`sheet` in the design is the `name` in the list. The tool opens a file with one design. It refuses a file with several and says to keep one of them. A design alone opens only where its sheet is in the library, such as `"sheet": "otas/five-transistor-ota"`.

The tool names each key that it can't read, and each key that is written twice. An entry with a mistake is left out, and everything that does not depend on it is still calculated.

### Names

A name has letters, digits and underscores. It does not start with a digit, and it has no two underscores in a row. The words `find`, `and`, `or` and `not` can't be names. For `x-y`, the tool says that a dash is not allowed and proposes `x_y`.

Transistors, components and blocks share one set of names, so a transistor and a block can't both be `bias`. Two values can't have one name either. A value and a component can share a name, as `CL` does in the example. An expression then reads the value.

The node `gnd` is ground, at 0 V. Every other node exists because a part, `imposed` or `ports` names it.

### Numbers in the sheet and in the design

A number that a designer decides stands in the design. The sheet leaves its place open, and it holds the ties and the equations. These are the ways to leave a place open:

- Leave out the key, such as `L` of a transistor, `value` of a component or a param, and `rhs` of a requirement.
- Write `null` for a node in `imposed` and for a statement in `required`.

Write `find` in the sheet only for a value that every design leaves to the tool. A design can't give a number there. The message is then `The sheet lets the tool find V(vb). The design's value for it is not used.`

Some other parts belong to the design too. They are `simplifications`, `goal`, `headroom` with a number, the `range` of a typed choice, and a number as an end of an `operatingRange`.

If a sheet has a design, a number or a part that belongs to the design is an error. The message is `I_D is a number, and this sheet has a design. Move it to the design.` Two kinds of number stay in the sheet. One is a constant inside an expression that reads a name, such as `0.5*VDD`. An expression without a name, such as `2*0.9`, counts as a number. The other is a limit of 0, because a comparison with 0 has no limit that you choose.

A sheet that you use without a design can hold its numbers itself, for example `"L": 5e-7` on a transistor. When the tool opens such a file, it moves the numbers to a first design.

A place that has no number anywhere is left to set. The result then lists it, for example `gm/ID of M2 is left to set. Give it a value.`

## Values (`params`)

`params` lists the values that have a name of their own. Name a value when an equation reads it, or when several devices share it. A number that only one device uses needs no name, because the design gives it by its address.

| Key | Meaning |
|---|---|
| `name` | the name that expressions read (needed) |
| `label` | a few words for the screen |
| `owner` | `spec` for a value from outside the design, `choice` for a decision of the designer (needed) |
| `value` | a number, or `find` for a choice that the tool finds. The design gives it otherwise. |
| `unit`, `displayUnit` | the unit of the value, and the unit on the screen, such as `dB` |
| `range` | only for a choice: the values that the designer accepts, as the numbers `min` and `max` |
| `operatingRange` | only for a spec: the lowest and the highest value at which the design must work |
| `note` | an explanation for the reader of the sheet |

**A spec** is a value such as a supply, a load or a target. Its `value` can also be an expression that reads parts of the [test bench](#the-test-bench-testbench). A sheet that uses this one as a block then sets the value in place of the expression.

**The operating range of a spec** has an end `min` and an end `max`. Each end is a number, or an expression that reads typed values of `params`, such as `"VDD - 0.45"`. An end that you leave out is the value itself. [The operating range](#the-operating-range) says how the tool checks the ends.

**A choice** has a typed number or `find`. Its range holds the values that you accept. The tool searches a value to `find` in that range first. A range can have one end for a node voltage, a gm/ID and a length. The circuit or the table gives the other end. A width, a current, a ratio and a resistance need both ends. The tool warns you about a typed number outside its range, and it still uses the number.

Give each value a [unit](#units-unit). The tool then compares the units of the expressions that read it.

## Nodes

Each node has one voltage above ground. An expression reads it as `V(out)`. In the design, `V(out)` is also the address of a voltage that the sheet leaves open.

### Voltages that a source holds (`imposed`)

`imposed` lists each node that a voltage source outside the circuit holds. The source gives or takes any current, so Kirchhoff's current law says nothing at this node. The value of an entry is one of these:

| Value | Meaning |
|---|---|
| `null` | the design gives the voltage |
| an expression, such as `"VDD"` or `"V(vdd)/2"` | the expression gives the voltage |
| `"find"` | the tool finds the voltage at which the other statements hold |

A bias gate is a typical node to `find`. The design types the gm/ID of the transistor, and the tool finds the gate voltage for it. A held node can take the voltage of another held node, as in `"inn": "V(inp)"`.

A node inside a circuit, such as the tail of a pair, is not in `imposed`. Its voltage follows from the transistors around it.

The design can say which voltages you accept at a node to `find`. [The limit of an input](#the-limit-of-an-input) tells how.

To calculate a circuit at one moment of a slow or stepped waveform, hold the moving node at its voltage of that moment. For example, `"out": "V(in) + 0.05"` holds the output of a track-and-hold 50 mV above its input, while its capacitor still settles.

### The supplies (`supplies`)

`supplies` lists the nodes of the sheet that supply the circuit. Ground needs no entry:

```json
{ "supplies": ["vdd", "vss"] }
```

| Value | Meaning |
|---|---|
| a list of nodes | these nodes supply the circuit |
| `[]` | the circuit has no supply, for example one transistor whose drain is held |
| not written | the sheet does not say it |

The tool uses the names in three places:

- An input voltage that the tool finds must lie between the lowest and the highest of ground and the supplies. [The limit of an input](#the-limit-of-an-input) gives the rule.
- A current source of the [test bench](#the-test-bench-testbench) stands for a load. The node that it loads must lie between the supplies too. If the sheet does not name them, nothing limits this node.
- The [goal](#several-values-that-meet-a-target) counts the current that the supplies deliver. Without names, it takes the nodes that look like supplies in the wiring.

A block can name its supply port. The node of the outer sheet at that port is then a supply too, so the outer sheet needs no entry for it. `[]` in the sheet of a block says nothing about the outer sheet.

### Statements that must hold (`required`)

`required` states what the design must reach exactly. Each key is an expression, and its value is what the key must equal:

```json
{
  "required": {
    "V(out)": null,
    "in.id": "tail.id/2",
    "V(casc)": "V(tail) + 0.2"
  }
}
```

`null` means that the design gives the number. A `null` without a number in the design states nothing.

`V(out)` is different in `required` and in `imposed`. In `imposed`, a source holds the node and supplies the current. In `required`, no source is there, so the currents at `out` must balance at the voltage that you state. Use `required` for the output of an amplifier that feedback holds.

Each statement here takes one decision away from the designer. For example, `in.id` equal to `tail.id/2` fixes a current, so the design can't also type that current. The result lists each statement with the value that it reached.

If you type every size, the circuit exists without these statements. They are then what you ask of it. If no operating point has the voltages and the currents that you require, the design is non-compliant, and the result names the ones that the circuit can't give. For example, a tail transistor that is 5 µm wide can't carry 10 mA. If the circuit misses such a value by less than the [table error](#table-error), the design is borderline. If the circuit has no operating point without them either, the verdict is no operating point. A size can also follow from a required value, such as a width from a required current. No circuit exists without that value, so the verdict is then no operating point too.

### A loop outside the sheet (`feedback`)

An amplifier is often used inside a loop that keeps its output at a voltage by its input. `feedback` states this. The key is the node that the loop holds, and the value is the node that the loop drives:

```json
{ "feedback": { "out": "inn" } }
```

The required voltage of `out` then holds at each checked point, not only where the design is sized. At a corner, the tool finds the voltage of `inn` that brings `out` there. Without `feedback`, the gate that set the voltage of `out` stays, and `out` goes where the currents balance.

The driven node must be one of the [ports](#ports-ports).

### Ports (`ports`)

`ports` lists the nodes that another sheet can connect when it uses this one as a [block](#blocks-blocks-sheets). A gate that nothing in the sheet drives is a port too. To calculate the sheet by itself, that gate also needs an entry in `imposed` or in `feedback`. Without one, its voltage is left to set.

A node with only one terminal is usually a spelling mistake. So the tool gives an error for it, unless the node is a port or `imposed` holds it.

### How a node gets its voltage

The tool gives each node its voltage in one of these ways:

- The node is ground, or a source holds it.
- `required` states it, or `feedback` drives it.
- It follows from another node. The gate-source voltage of a transistor connects its gate and its source, and a resistor or a voltage source connects its two ends.
- No current flows into it, so it has the voltage of the node behind its switch or its resistor. [Switches](#switches) gives the rule.
- The transistors at the node and Kirchhoff's current law decide it together. An example is the tail node of a differential pair. The tool then [searches](#searches) for the voltage.

`vds`, `vsb` and `vgs` of a transistor are the differences between the voltages of its nodes. They have signs, so they are negative for a p-channel transistor in normal use. You state none of them in a circuit.

### How a device gets its current

The current of a transistor is known where the sheet or the design states it. It also follows from the sizes and the node voltages, or from Kirchhoff's current law. In the example, `M1` states `I_D`, and `M2` gets the same current because the two are alone at `out`.

A capacitor carries no DC current. A resistor carries the current that its voltage gives, and a current source carries its value.

Two transistors with one width that share their gate and source nodes carry currents in the ratio of their current densities. The table gives the density of each at its own drain voltage. So a mirror of two equal widths copies a current with the error that a real mirror has.

If every current at a node flows in, or every current flows out, no value can balance the node. The result names the node, and the verdict is undetermined. The tool also adds up the currents at each node of the finished design. It gives the warning `sheet-nodes` where they differ by more than 0.1 %.

### Switches

Set `"region": "triode"` on a switch. Give it a length, and a width or its on-resistance `ro`. In a track-and-hold, the switch is closed, and only a capacitor and gates are at its output. Nothing there can bring a current, so `V(out)` equals `V(in)`, and you state no voltage for it.

The tool applies this rule to each transistor and each resistor. It carries no current if nothing behind it can bring one, and then its two ends have one voltage. Two switches in series, a transmission gate, a switch with a resistor and a switch in a block all follow the rule. If you hold the output with an entry in `imposed`, your voltage counts, and a current can flow.

The table gives the values of a closed switch at `V_DS = 0`:

- `ro` is the on-resistance. `gds` and the capacitances come from the table too.
- `id` and `gm` are 0.
- gm/ID, V* and the noise that follows from a current have no value. If an equation reads one of them, the result says that the transistor carries no current.
- The size follows from `W`, or from a quantity that needs no current, such as `ro`, `gds` or `cgg`. A `gm` or a gm/ID needs a current, so the result asks for `W` instead.
- If the gate voltage is to `find`, two of these quantities give it, for example `W` and `ro`.

A transistor that has to be in saturation needs a current. If nothing brings one, the design is non-compliant, and the result asks you to connect a load.

**A switch that is off.** The on-resistance at `V_DS = 0` decides whether a switch is off. It must be more than 10,000 times the least one that the table has at the same length and body voltage. A switch with a stated current is never off. Three things change with a switch that is off:

- If only such switches reach a node, the node holds its charge. The circuit then gives it no voltage, so the voltage is left to set. Give it an entry in `imposed`.
- The switch has no requirement on its region.
- Its voltage can have either sign. So it does not matter which end you call the drain, and the switch sets no limit on the voltage of a node.

**A switch whose current turns round.** A closed switch at a sampling capacitor can carry a current in both directions. Mark it with [`"bidirectional": true`](#a-transistor-that-conducts-both-ways-bidirectional).

Inside its table, a switch that is off keeps the leakage current that the table gives. Below the lowest V_GS of its table, the tool continues the on-resistance at half the slope between the last two stored points. It does this only where the table ends in weak inversion. A switch that is off there counts as an open circuit, so its current and its capacitances have no value.

The tool also calculates the largest leakage from drain to source that such a switch can have. If this leakage could move a node by more than 1 mV, the warning `sheet-leakage` names the switch and the node. Where several switches leak into one node, the warning gives what they do together. The warning also says down to which V_GS the tables have to go. The leakage from the drain into the body is not included, because the tables do not have it. Where the gate is far below the source, this leakage can be the larger one.

With `"region": "none"`, a transistor is off only below the V_GS of its table. At the end of the table, it must then have more than 1 GΩ and less than 1 pA.

## Transistors (`transistors`)

Each transistor is one entry:

| Key | Meaning |
|---|---|
| `name` | the name that expressions and addresses read (needed) |
| `label`, `note` | words for the reader |
| `type` | `n` or `p` (needed) |
| `d`, `g`, `s`, `b` | the nodes of the drain, the gate, the source and the body |
| `region` | `saturation`, `triode` or `none`. It is saturation where you leave it out. |
| `bidirectional` | `true` for a transistor that can [conduct both ways](#a-transistor-that-conducts-both-ways-bidirectional) |
| `L` | the channel length |
| `W`, `nf` | the total width, or the number of fingers in place of it |
| `Wf` | the width of one finger |
| `gm_id`, `id`, `gm`, `vgs`, `gm_gds`, `ro`, `ft`, `vstar` and each other quantity of the table | what the transistor must have. [Two of them](#the-statements-that-size-a-transistor) set it on its table. |
| `testbench` | `true` for a transistor that belongs to the [test bench](#the-test-bench-testbench) |
| `headroom` | the [least headroom](#the-least-headroom-headroom) of this transistor |
| `simplifications` | a [simplification](#a-declared-simplification-simplifications) for this transistor |
| `placed` | the name of another transistor, for a [second placement](#a-second-placement-placed) |

Each quantity takes an expression. The expression ties the transistor to something else in the sheet. For example, `"W": "2*M1.W"` makes a width twice that of `M1`, and `"L": "L_in"` takes a length that two devices share. A quantity that you leave out has its number in the design, or the tool calculates it.

A transistor with its gate and its drain on one node is diode-connected. No key says so.

A transistor with its drain and its source on one node is a MOS capacitor. Give it `"region": "none"`, a length and a width. It carries no current, and [`C(x)`](#the-capacitance-of-a-node-cx) counts its gate capacitance.

### The statements that size a transistor

Five values fix a transistor on its table: the length, V_DS, V_SB and two more. In a circuit, the nodes give V_DS and V_SB. So a length and any two quantities of the table size a transistor:

- `gm` with `gm_id` gives the current and then the width.
- `id` with `W` gives the current density, and the table gives the gate voltage.
- `id` with `ro` gives the gate voltage at which the table has this output resistance, and then the width.

In a circuit, the current often follows from a node, so you state one quantity or none. At least one of the two must depend on the width, because `gm_id` with `ft` says nothing of the size. The threshold voltage `vth` is not one of the two, because it is the same at each gate voltage. It can give a length or a body voltage that is left to find. A quantity that follows from others counts once: `gm`, `id` and `gm_id` are two statements, and so are `gm`, `gds` and `gm_gds`.

If no transistor of the table has both values, the result says how far the table goes. For example, `gds of transistor M1 is 1 µS. At L = 500 nm and this gm the table has at least 1.68 µS, at gm/ID 29.7.`

These statements can stand anywhere in the circuit, because its connections pass them on. A transistor of a mirror needs no operating point, since it has the gate voltage and the source of its partner. `M1.gm` in [`required`](#statements-that-must-hold-required) means the same as `gm` on the line of `M1`.

A transistor can state more than two quantities, if something else is left to find. The tool then finds, for example, the drain voltage at which all of them hold. A gm/ID hardly changes with V_DS and V_SB. It therefore gives one of them only where a source has the value `find` and sets the voltage of the drain, the body or the source.

If the sheet and the design state more than the circuit can take, the result names the statements of which one is too many. [The check before the calculation](#the-check-before-the-calculation) shows how to count them.

### Several transistors with the same values

A quantity can have one value at several gate voltages. For example, on sky130 a transistor with a length of 500 nm, 200 µA and an output resistance of 50 kΩ is 1.3 µm or 23 µm wide. The tool calculates the sheet with each of them. The goal of the sheet decides between those that pass at every checked point, as with [several values that meet a target](#several-values-that-meet-a-target).

`sizing.others` of the [transistor in the result](#a-transistor-in-the-result) lists the other ones. To take one of them, limit a quantity that tells them apart. One end is enough:

```json
{ "values": { "M1.ro": 5e4, "M1.gm_id": { "range": { "min": 4 } } } }
```

### The finger width

A process gives slightly different currents per micron to a narrow finger and to a wide one. A table is made with one finger width, and `Wf` says which one a transistor uses.

Write `Wf` on a transistor, or once for the whole sheet or design. It can be a number above 0, the name of a choice, or the finger width of another transistor, such as `"M1.Wf"`. The tool takes the first one of these that is there:

1. the finger width of the transistor itself
2. the finger width of the transistor that it matches
3. the finger width of the nearest sheet around it

`M2` matches `M1` if both are on one device and the width of `M2` reads the width of `M1` and of no other transistor, such as `2*M1.W`. If `M2` states no width, its operating point counts in the same way, such as `M1.gm_id`. So you write the finger width of a matched pair or of a mirror once.

If only one finger width is loaded for a device, you can leave out `Wf`. If tables of several finger widths are loaded, the tool needs `Wf`. It reads only the table of that width, and never one of a near width.

`nf` states the number of fingers in place of `W`, so the width is `nf` times `Wf`. The tool gives a warning for a transistor that is narrower than one finger. It also gives one for matched transistors with different finger widths.

### The region (`region`)

The tool adds one critical requirement to each transistor. It compares `abs(vds)` with `vdsat` from the table:

| `region` | Requirement |
|---|---|
| `saturation` | `abs(vds) >= vdsat` |
| `triode` | `abs(vds) <= vdsat` |
| `none` | no requirement |

The id of the requirement is `region`, and the result names it with the transistor, as in `M1.region`. A diode-connected transistor has this requirement only if you write its region. [A switch that is off](#switches) has none. If the table has no `vdsat`, the requirement gives no answer.

A search for a node voltage also uses the region. If two voltages balance the currents, the tool takes the one at which each transistor is in its region.

### A transistor that conducts both ways (`bidirectional`)

A table holds the current from the drain to the source only. So the tool takes the current of an NMOS transistor from `d` to `s`, and that of a PMOS transistor from `s` to `d`. The current of a switch can turn round, for example when the input of a sampler falls below the voltage on its capacitor. Mark such a switch in the sheet:

```json
{ "name": "M1", "type": "n", "d": "in", "g": "ck", "s": "out", "b": "gnd", "region": "triode", "bidirectional": true }
```

A MOSFET is symmetric. Where the current flows against the drawing, the tool reads the table with the drain and the source exchanged. So both drawings of the transistor give the same node voltages and the same verdict.

In the result, the values keep the terminals of your drawing:

- `id` is negative where the current flows against the drawing, and `vds` then has the other sign too. So a current that you state can be negative.
- `vgs` goes from the gate to `s`, and `vsb` from `s` to the body.
- `gm`, gm/ID, `gds`, V* and `vdsat` are positive in both directions. They are the ones of the end that acts as the source.
- The capacitances belong to `s` and `d` as you drew them. For a current against the drawing, `cgd` comes from the column `cgs` of the table. If the table has no such column, the result names it.

The mark has three limits:

- **The region.** A current turns round at `V_DS = 0`, and the transistor is in triode there. So the mark needs `"region": "triode"` or `"region": "none"`. With `none`, a switch can start in saturation, for example while it charges a capacitor. A mark with a required saturation is a mistake.
- **The gate.** A transistor with its gate on its drain or on its source conducts one way only, so the mark is a mistake there.
- **The body.** With the body on one end, the V_SB is below 0 V when the other end acts as the source. Most tables start at 0 V, and then the transistor is not sized in that direction. The result says which V_SB it needs.

The mark takes a limit away. A transistor without it keeps the voltage of its drain above that of its source, and a search for a node voltage uses this. With the mark, only the other parts at the node limit the search. A proof of no operating point then covers both directions.

A [second placement](#a-second-placement-placed) has the region of the first one and a mark of its own.

If a current turns round inside an [operating range](#the-operating-range), a transistor without the mark has no design at one end. The result then names the transistor and the value where its current turns, for example 500 mV of `V(in)`.

### The smallest width (`min_width`)

A process can't draw a transistor below some width. If the header of the table has `min_width`, the tool adds the critical requirement `min-width`. It fails where `W` is below that width. If the header has none, the result lists the table in `widthsNotChecked`. [The mostab format](mostab-format.md) describes the header.

### A second placement (`placed`)

Two transistors that must be one size can state the size once. The second entry then names the first one in `placed`:

```json
{ "name": "M3", "type": "p", "d": "x", "g": "vb", "s": "vdd", "b": "vdd", "placed": "M2" }
```

`M3` has the length, the width and the table of `M2`, and it has its own voltages and current. It takes only `name`, `label`, `type`, its nodes, `testbench` and `note` beside `placed`. Its type is that of `M2`. A design gives the sizes to `M2`, and it says so if you give one to `M3`.

For a mirror with a ratio, write an own entry with `"W": "4*M2.W"` and the length of `M2`.

### A sheet without a circuit

A sheet can size one transistor, or compare two, without a circuit around them. Leave out the four nodes. State `vds` and `vsb` on the transistor, and `"diode": true` or `vgs` where they apply:

```json
{
  "formatVersion": 3,
  "title": "One transistor at 0.9 V",
  "transistors": [
    { "name": "M1", "type": "n", "L": 5e-7, "id": 1e-5, "gm_id": 15, "vds": 0.9, "vsb": 0 }
  ],
  "equations": [{ "name": "Av", "expr": "M1.gm/M1.gds" }]
}
```

A sheet can also have equations and no transistor. Then it calculates the equations and compares the requirements.

## Components (`elements`)

A component is a resistor, a capacitor or an ideal source between two nodes:

| Key | Meaning |
|---|---|
| `name` | the name (needed) |
| `kind` | `R`, `C`, `I` or `V` (needed) |
| `between` | a list of the two nodes (needed) |
| `value` | a number or an expression. The design gives it otherwise, at `CL.value`. |
| `testbench` | `true` for a part of the [test bench](#the-test-bench-testbench) |
| `label`, `note` | words for the reader |

The order of the two nodes matters for a source. The current of `I` flows through the source from the first node to the second one. The voltage of `V` is that of the first node above the second one. So `["tail", "gnd"]` is a tail current source that takes current out of `tail`.

A number that the sheet writes for a resistance is above zero, and a capacitance is zero or more. A design can give a resistance of 0 Ω, and so can an expression over typed values. The tool then reads the resistor as a wire. A resistance below zero is an error. An expression reads the value of a component by its name, as in `1/(2*pi*R1*CL)`. If a value in `params` has the same name, the expression reads that one.

A capacitor has no effect on the DC voltages. [`C(x)`](#the-capacitance-of-a-node-cx) counts it.

### The voltage across a current source

An ideal current source works only with 0 V or more across it, in the direction of its current. The tool adds this as a critical requirement for each source. Its id is `voltage across` and the name of the source.

If a point needs less than 0 V there, the design has no operating point at it. A typical case is a tail source with an input common mode below the gate-source voltage of the pair.

An ideal source is only the lower limit of a real one. A real tail transistor needs its `vdsat` too, so replace the source before you trust the input range.

### Parts that are not supported

An imported netlist can have a part that no table describes, such as a bipolar transistor. Such a part has `"kind": "unsupported"`, and `nodes` in place of `between`:

```json
{ "name": "Q1", "kind": "unsupported", "nodes": { "c": "vdd", "b": "ref", "e": "gnd" }, "model": "npn" }
```

The tool does not calculate anything that depends on this part, and it names the part as the reason. Everything else is calculated.

### The test bench (`testbench`)

A block needs its surroundings before you can calculate it alone, such as a load or a bias current. Mark these parts with `"testbench": true`. A transistor, a component and a block can have the mark.

The mark changes nothing while you calculate the sheet itself. Where another sheet uses it as a block, the marked parts are left out, because the sheet around it has the real ones. The tool also leaves out each equation and requirement that reads such a part, and `feedback`.

## Equations (`equations`)

An equation has a `name` and an `expr`, and it can have a `label`, a `unit` and a `note`:

```json
{ "name": "Rout", "expr": "M1.ro || M2.ro", "unit": "ohm", "note": "both drains load the output" }
```

The order of the equations does not matter. An equation can read values, other equations, node voltages, components, quantities of transistors and outputs of blocks. An equation gives its name a value, and it does not set anything in the circuit.

The tool calculates each expression in the direction in which you write it. If an equation reads a name that nothing defines, it has no value, and the result names the missing one. The other equations are still calculated.

### The expression language

| Write | Meaning |
|---|---|
| `+`, `-`, `*`, `/`, `^` | arithmetic. `-a^2` is `-(a^2)`. |
| `a \|\| b` | two resistances in parallel. Put brackets around it beside another operator. |
| `<`, `<=`, `>`, `>=`, `==`, `!=` | comparisons |
| `and`, `or`, `not` | logic |
| `c ? a : b` | `a` where `c` is true, and `b` otherwise |
| `f`, `p`, `n`, `u`, `m`, `k`, `M`, `G` after a number | prefixes, as in `10u` or `2.2k`. `meg` is the same as `M`. |

An expression has no units in it, so write `10u` and not `10uA`. A prefix on a number beside a letter can be read in two ways, and the tool then refuses the expression. An example is `4k*T`, where `k` is also the Boltzmann constant. Write `4*k*T` or `4000*T`.

These functions take one or more arguments: `sqrt`, `exp`, `abs`, `sign`, `ln`, `log10`, `dB`, `atan`, `deg`, `min`, `max` and `par`. `dB(x)` is 20 times the logarithm of a ratio. `par` puts several resistances in parallel. The tool refuses `log`, because it can mean `ln` or `log10`.

These constants are known: `pi`, the Boltzmann constant `k`, the elementary charge `q`, the temperature `T` in kelvin, and the thermal voltage `UT`. A value of the sheet with one of these names replaces the constant, and the tool warns you.

### Quantities of a transistor

An expression reads a quantity with a dot, such as `M1.gm`, `M1.W` or `bias.ref.vgs`. The [definitions of the quantities](../src/namespace.ts) list each one with its unit and its formula. `M1.id` is positive for both types, except where the current flows [against the drawing](#a-transistor-that-conducts-both-ways-bidirectional). `M1.vds`, `M1.vsb` and `M1.vgs` keep their signs, so write `abs(M2.vgs)` for a p-channel transistor.

A column of the table that has no definition there can be read too, by its name in lower case.

If the table has no column that a quantity needs, the tool uses the next-best formula and says so. The warning names the quantity, the missing column and the formula. If no formula is left, the quantity has no value, and the result names the column.

### The slopes of gm (`dgm`, `d2gm`)

`M1.dgm` is the slope of gm against V_GS in S/V. `M1.d2gm` is the slope of that slope, in S/V². They tell how much distortion a transistor adds. For a sine of amplitude `A` at the gate, these formulas hold at a constant drain voltage:

- The second harmonic is `A/4*M1.dgm/M1.gm`.
- The third harmonic is `A^2/24*abs(M1.d2gm)/M1.gm`.
- The third harmonic of a differential pair is `A^2/96*abs(M1.d2gm/M1.gm - 3*(M1.dgm/M1.gm)^2)`.

For the pair, `A` is the amplitude of the differential input. A column `dgm` or `d2gm` in the table is used as it is. Otherwise, the tool calculates the slopes from gm/ID at points 25 mV on each side. It gives no value near the end of the V_GS sweep. It warns you where the V_GS step of the table is above 50 mV.

### The capacitance of a node (`C(x)`)

`C(out)` is the capacitance at the node `out` in farads, with every other node at AC ground. The tool adds these parts from the connections:

- `cgg` of each transistor with its gate on the node, `cdd` for a drain, and `css` for a source
- each capacitor of the sheet with one end on the node

For a diode-connected transistor, the part is `cgg + cdd - cgd - cdg`. The result lists each part under `calculated`.

The Miller effect depends on a gain, so you write it. The input of a common-source stage with the gain `Av` is `C(in) + Av*abs(M1.cgd)`. A simulator can write `cgd` as a negative number, so take its magnitude. The capacitance of a well to the substrate is not in the tables, so add it where it matters.

If a table has no `cdg` or `csg`, the tool takes `cgd` or `cgs` in its place and warns you. If it has no `cgg`, `cdd` or `css` that a part needs, `C(x)` has no value and the result names the column. `C(x)` can't stand in `imposed`.

### Noise and body effect

`M1.svth_m` is the thermal noise density at the gate, in V²/Hz, and `M1.vnth_m` is its square root. Read these two in an equation, because they use the best data that the table has. That is the stored noise current `sth`, then a column `gamma`, and then a noise factor of 1.0. The result says which one it used, as `measured`, `column` or `estimated`.

The body transconductance `gmb` is data of the table. An equation that reads `M1.gmb` has no value where the table has no such column.

### Functions for noise and mismatch

| Function | Result |
|---|---|
| `noise_rms(sth, fc, fLo, fHi, ef)` | the noise over a band, from a thermal density, its corner frequency `fc` and the slope `ef` of the flicker noise |
| `pelgrom_vos(avt, abeta, W, L, gm_id)` | the standard deviation of the input offset of a matched pair, in volts |
| `pelgrom_irel(avt, abeta, W, L, gm_id)` | the standard deviation of the relative current error of a matched pair |

`avt` is in V·m and `abeta` is in m, both for a matched pair. If your process gives them for a single transistor, multiply them by the square root of 2. The tables hold no mismatch data, so type the two as specs.

### Units (`unit`)

The tool compares the unit that you state for a value or an equation with the units in its expression. If they differ, it gives the warning `sheet-units`. The warning changes no value and no verdict.

Write a unit with its usual symbols, such as `A`, `V`, `S`, `ohm`, `F`, `Hz`, `m`, `V/us` or `V/sqrt(Hz)`. The number `1` is the unit of a ratio, and `V/V` is the same. A prefix counts, so `V/us` is not `V/s`. `S`, `A/V` and `1/ohm` are the same unit, and so are `Hz` and `1/s`. A phase in `rad` and a value in `dB` are pure numbers. The tool also warns you where a requirement compares a value in dB with a ratio.

A value without a unit is not compared, and neither is an expression that reads it. The result lists these under `unitsNotChecked`.

`displayUnit` only changes how the screen shows a number. A gain with the unit `V/V` and the display unit `dB` stays a ratio in every expression.

### The width contract

A table holds one width, and the tool scales it. Currents, transconductances and capacitances are proportional to the width. The noise densities follow from that. Ratios such as gm/ID and voltages such as V_DSAT do not depend on the width.

A column that the tool does not know can't be scaled, so it keeps the value at the width of the table. The [`sizing`](#a-transistor-in-the-result) of the transistor lists it under `passthrough`.

## Requirements (`checks`)

A requirement compares two sides:

| Key | Meaning |
|---|---|
| `id` | the name of the requirement. Each id is there once. (needed) |
| `kind` | `critical` or `advisory` (needed) |
| `lhs` | the expression that must meet the limit (needed) |
| `op` | `>=`, `<=` or `==` (needed) |
| `rhs` | the limit. The design gives it otherwise. |
| `tolPct` | the tolerance of `==`, in percent of the limit. Without it, the tolerance is 0.1 %. The design can give another one. |
| `displayUnit` | the unit of the limit on the screen |
| `label`, `justification`, `note` | words for the reader |

The limit can be a number in the design, or an expression such as `"GBW_target"`. Write the name of a spec as the limit where an equation also reads the target. The app can search the library for a circuit that meets your targets. It reads a requirement there where the right side holds only specs or a number of the design.

Compare a result with its target, and not the value that you typed to reach it. Suppose that `gm` follows from the GBW target and the load. Then `M1.gm/(2*pi*CL)` equals the target by definition. Compare `M1.gm/(2*pi*C(out))`, because it includes what the transistors add at the output.

### Check kinds

A **critical** requirement decides the verdict. An **advisory** one is shown when it fails, and it never changes the verdict. The design can change the kind for itself.

The tool adds requirements that every design needs, and they are critical. They are `region`, `min-width` and `voltage across` a current source. The result lists the first two under their transistor.

### Margin and status

The margin of a requirement is the distance to its limit, and it is positive where the requirement holds. The relative margin is the margin divided by the size of the limit. Each requirement has one status:

| Status | Meaning |
|---|---|
| `pass` | the requirement holds |
| `amber` | it holds with a relative margin below 5 % |
| `fail` | it does not hold |
| `na` | one of the two sides has no value |

A difference below 0.001 % of the larger side counts as a margin of 0. The status is then `amber`, because rounding alone can put a result on either side of its limit.

A requirement with `==` holds where the left side differs from the limit by at most `tolPct` percent of the limit. For example, `gain == 50` with `"tolPct": 2` holds from 49 to 51. Such a requirement has two limits, 49 and 51, and its margin is the distance to the nearer one. Its status is never `amber` because of a small margin. A percentage of 0 is 0, so a limit of 0 has no tolerance. `above` of the result says how far the left side is above the limit, as a part of the limit, and it is negative below it.

### The least headroom (`headroom`)

`headroom` asks each transistor in saturation for more drain-source voltage than its `vdsat`:

```json
{ "headroom": { "M2": { "min": 0.1, "kind": "critical" } } }
```

In a design, `headroom` is one entry for the whole design, or one for each address as here. In the sheet, it stands on the sheet or on one transistor, and `min` can be an expression there. The requirement has the name `least headroom of M2`. It compares `abs(vds) - vdsat` with `min`.

## Blocks (`blocks`, `sheets`)

A sheet can use another sheet as a part. This one uses a bias circuit as the block `bias`, and it mirrors its current:

```json
{
  "formatVersion": 3,
  "title": "Mirror-loaded stage",
  "params": [
    { "name": "I_D", "label": "drain current", "owner": "choice", "unit": "A" },
    { "name": "L_p", "label": "mirror length", "owner": "choice", "unit": "m" }
  ],
  "ports": ["in"],
  "imposed": { "vdd": null },
  "required": { "V(out)": null },
  "feedback": { "out": "in" },
  "blocks": [
    {
      "name": "bias",
      "ref": "PMOS bias",
      "ports": { "vdd": "vdd", "vb": "vb" },
      "params": { "I_ref": "I_D", "ref.L": "L_p" }
    }
  ],
  "transistors": [
    { "name": "M1", "type": "n", "d": "out", "g": "in", "s": "gnd", "b": "gnd" },
    { "name": "M2", "type": "p", "d": "out", "g": "vb", "s": "vdd", "b": "vdd", "L": "L_p", "W": "bias.ref.W" }
  ],
  "elements": [{ "name": "CL", "kind": "C", "between": ["out", "gnd"] }],
  "equations": [
    { "name": "Rout", "expr": "M1.ro || M2.ro", "unit": "ohm" },
    { "name": "Av", "expr": "M1.gm*Rout", "unit": "V/V" }
  ],
  "checks": [{ "id": "gain", "kind": "critical", "lhs": "Av", "op": ">=" }],
  "provides": ["Rout", "M1.gm"],
  "sheets": [
    {
      "name": "PMOS bias",
      "sheet": {
        "formatVersion": 3,
        "title": "PMOS bias",
        "params": [{ "name": "I_ref", "owner": "spec", "unit": "A" }],
        "ports": ["vdd", "vb"],
        "imposed": { "vdd": null },
        "transistors": [{ "name": "ref", "type": "p", "d": "vb", "g": "vb", "s": "vdd", "b": "vdd" }],
        "elements": [{ "name": "Iref", "kind": "I", "between": ["vb", "gnd"], "value": "I_ref" }]
      }
    }
  ]
}
```

A block has these keys:

| Key | Meaning |
|---|---|
| `name` | the name of the block in this sheet (needed) |
| `ref` | the name of its sheet, as `sheets` has it (needed) |
| `ports` | each port of the block, with the node of this sheet that it joins |
| `params` | what this sheet sets inside the block |
| `simplifications` | [simplifications](#a-declared-simplification-simplifications) for the whole block |
| `testbench`, `label`, `note` | as on a transistor |

**The sheets of the blocks** are in the list `sheets`, so a file holds the whole design. Each entry has the `name` that `ref` gives, and the `sheet`. It can have a `libraryVersion`, which says from which version of the library it came. A sheet of a block has its own `sheets` for its own blocks. Two blocks can therefore use two versions of one sheet. A change in the library does not change your file. Blocks can stand inside blocks, at most 8 deep.

**Each port must be in `ports`.** Write `null` for a port that stays open. The connected node has one voltage and one current law, across the edge of the block. The sheet around the block therefore replaces a voltage that the block imposes at a port.

**`params` ties the inside of the block to this sheet.** A key is a value of the block, such as `I_ref`. It can also be an address in the block, such as `ref.L`. A number for the block stands in the design, at `bias.ref.gm_id`. If neither gives a value that the block needs, that value is left to set.

A block brings its critical requirements with it, so one that fails decides the verdict of the whole design. The keys `feedback` and `goal` of a block's sheet do not count there. A node in its [`supplies`](#the-supplies-supplies) is a supply of the whole design.

### Values that a block gives (`provides`)

A sheet reads values of a block with a dot, such as `amp.Rout`. `provides` lists the equations and the quantities that the sheet around may read, for example `["Rout", "M1.gm"]`. The length and the width of each transistor in a block can always be read. The voltage of a node that joins a port is a voltage of the outer sheet.

### A second copy of a block (`placed`)

`placed` on a block names another block of this sheet. The copy has the same sizes at its own node voltages:

```json
{ "name": "bias_2", "placed": "bias", "ports": { "vdd": "vdd", "vb": "vb_2" } }
```

It takes only `name`, `label`, `placed`, `ports`, `testbench` and `note`.

### Port contracts

The library uses fixed names for what a stage shows at its ports, so that a sheet around can check its own loading:

| Name | Meaning |
|---|---|
| `Rout` | the small-signal resistance at the output |
| `Rin` | the small-signal resistance at an input that is not a gate |
| `cgg_in` | the capacitance at the input |
| `Ron` | the resistance of a switch that is on |
| `I_q` | the supply current |

`cgg_in` and `I_q` are estimates, so no critical requirement reads them. A stage does not say how well it drives an unknown load. The sheet that connects two stages compares them, for example `amp.Rout` of the first one with the input of the second one.

## A declared simplification (`simplifications`)

A designer often calculates a circuit first without channel-length modulation. You can declare this, and the tool then also solves that simplified circuit:

```json
{ "simplifications": ["no-channel-length-modulation"] }
```

The name `no-channel-length-modulation` is the only one. The current of a transistor then does not change with its drain voltage. To say at which V_DS the table is read, write `{ "name": "no-channel-length-modulation", "vds": 0.4 }`. The value is a size, and the tool gives it the sign of the transistor.

The key stands in the design, for all transistors or by the address of a transistor or a block. In a sheet, it stands on the sheet, a transistor or a block, with an expression for `vds`.

The simplification helps where several unknown values depend on one another. The full circuit is always solved too, and the result reports the two apart. If the tool can't find the values of the full circuit [together](#values-that-are-found-together), it searches for them in turn, from the solution of the simplified circuit. The verdict is about the full circuit wherever the tool finds its operating point or proves that it has none. Otherwise, a proof on the simplified circuit makes the verdict `no-operating-point`, and the result says so.

If the tool can't find values that depend on one another, the result names a simplification that would separate them. The tool never applies one that you did not declare.

## Other keys of a sheet

- `title` names the sheet (needed), and `description` explains it. A formula between dollar signs in a description or a note is shown as mathematics, for example `$g_m/I_D$`.
- `metadata` holds what a program keeps with the file, such as the places of parts on a drawing. No result reads it, and the tool keeps keys that it does not know.
- `goal` decides between several designs that meet every target. See [Several values that meet a target](#several-values-that-meet-a-target).

## The design

A design holds the numbers of a designer for one sheet:

| Key | Content |
|---|---|
| `title` | the name of the design (needed) |
| `sheet` | the name of its sheet (needed) |
| `values` | a number for each address that the sheet leaves open |
| `requirements` | limits, and changes of a requirement |
| `tables` | the device whose table each transistor reads |
| `Wf` | the [finger width](#the-finger-width) of every transistor that states none |
| `headroom` | the [least headroom](#the-least-headroom-headroom) |
| `simplifications` | the [simplifications](#a-declared-simplification-simplifications) |
| `goal` | `none`, or `min` or `max` with [a length that the tool finds](#a-length-found-from-the-requirements). It decides between [several values that meet a target](#several-values-that-meet-a-target) |
| `found` | the length that the tool found, which the tool writes |
| `metadata` | what a program keeps with the design, such as the ends of a slider |

### Addresses

An address names a place in the sheet:

| Address | Place |
|---|---|
| `I_D` | a value in `params` |
| `V(out)` | the voltage of a node |
| `M1.gm_id` | a quantity of a transistor |
| `CL.value` | the value of a component |
| `bias.I_ref`, `bias.ref.L`, `a.b.V(x)` | something inside a block, or inside a block of a block |

The order of the entries does not matter.

### The entries of `values`

An entry is a number, the word `find`, or an object with these keys:

| Key | Meaning |
|---|---|
| `value` | the number, or `find` for a choice or the voltage of a node |
| `range` | the values that you accept for a choice, as the numbers `min` and `max`. One of the two is enough for a length, a voltage or a quantity that the tool reads from a table. |
| `operatingRange` | the ends at which a value from outside must also work, as `min` and `max` |
| `held` | `true` for a choice that keeps its number when the tool looks at [other values](#choices-that-keep-their-number-held) |
| `note` | an explanation |

What an entry does depends on the place:

- At a value in `params` or at a node in `imposed`, it gives the number.
- At a quantity of a transistor, it states that quantity, as if it stood on the transistor.
- At any other node, the voltage must have this value, as in [`required`](#statements-that-must-hold-required). The same holds for an equation, such as `"Av": 40`.

A supply and an input have an `operatingRange`, because the application sets them. A length, a gm/ID and a current that you choose have a `range`. A quantity of a transistor can have a `range` and no number, where the rest of the sheet sets it. The range is then a limit on the value that the tool finds.

A design can also type one quantity and let the tool find another one for it. This design types the `gm` of `M1`, and the tool finds the gm/ID:

```json
{
  "values": {
    "M1.gm": 1.5e-4,
    "M1.gm_id": { "value": "find", "range": { "min": 5, "max": 20 } }
  }
}
```

The tool then searches gm/ID between 5 and 20 for a `gm` of 150 µS at the current that the sheet states.

These mistakes have a message each:

- The sheet has nothing at the address. The tool warns you and does not use the number.
- The sheet already sets the place, for example by `"W": "bias.ref.W"`. The message is `The sheet sets the width of M2 by bias.ref.W. The design's value for it is not used.`
- The address is the voltage of a port of a block. The sheet around the block sets that voltage.

### Choices that keep their number (`held`)

The side `This topology` of a sheet asks what the circuit can do with other values of the choices, each in its `range`. A choice with `"held": true` keeps its number there. For example, this design lets the current of `I_tail` change, and the length of the input pair stays at 500 nm:

```json
{
  "values": {
    "I_tail": { "value": 2e-5, "range": { "min": 1e-6, "max": 1e-4 } },
    "L_in": { "value": 5e-7, "held": true }
  }
}
```

The result of the design is the same with and without the key. If you clear the number, the key and the range wait for the next one. A value on `find` has no number to keep, so the tool warns you about the key there and does not use it.

### The entries of `requirements`

The key is the id of the requirement, with the block before it for one in a block, as in `amp.gain`. An entry is one of these:

| Entry | Meaning |
|---|---|
| a number | the limit, where the sheet leaves out `rhs` |
| `"critical"` or `"advisory"` | the kind in this design, in place of the one in the sheet |
| `"none"` | the requirement does not apply to this design |
| `{ "limit": 20, "kind": "advisory" }` | a limit and a kind |
| `{ "limit": 50, "tolPct": 2 }` | a limit and the tolerance of `==`, in percent. Each of the two can stand alone. |

The tolerance of the design replaces the one of the sheet, so two designs of one sheet can differ in it. A requirement with `>=` or `<=` has no tolerance, and the tool then warns you that it does not use the key. A tolerance that is not a number of 0 or more is a mistake, and the requirement then has no outcome.

### The tables of a design

`tables` says which device each transistor reads. It belongs to the design, so the same sheet works in any process:

```json
{
  "tables": {
    "M1": "family:[\"sky130a\",\"nch\",\"n\"]",
    "bias.ref": "family:[\"sky130a\",\"pch\",\"p\"]"
  }
}
```

The app writes the name of a device in this form. The three parts are the process from the header `# pdk:`, the device name from `# device:`, and the type. The first two are in lower case, and the process is `""` where the header has none. Select the device in the app, and you do not have to write this text. In a script, a name is whatever your resolver function takes.

A transistor without an entry reads the active device, if it has the same type. For the other type, the tool takes the only device of that type which is loaded for the same process. The result then has the note `sheet-polarity-bound`. If none is loaded, or several, the result asks you for a table.

Only a transistor has a table. Give each transistor of a block its own entry. A second placement reads the table of the first one.

Neither the sheet nor the design names a process corner or a temperature. You select these in the app or in the script, from the tables that are loaded.

## The check before the calculation

Before it calculates anything, the tool checks that the sheet and the design describe exactly one design. Each unknown needs one statement that sets it, or one search that finds it.

You can count the statements of a circuit yourself. A circuit needs this many:

- two for each transistor
- one for each resistor and each ideal source, for its value
- one for each node that only gates connect to. A node in `imposed` counts once, as a source.
- one for each current that enters through a port
- one for each node that only [switches that are off](#switches) reach
- one for each value in `params` that the tool finds

Then count the places that have a statement. These are each quantity stated on a transistor, each value of a resistor or a source, each voltage in `imposed`, and each entry of `required`. It does not matter if the sheet or the design gives the number. A number for a node voltage or an equation in the design counts like an entry of `required`.

- A name does not count by itself. If two transistors read `L_p`, that fixes two lengths, so it counts twice.
- `find` is not a statement.
- A second placement counts as two, because it has the length and the width of the first one.
- A capacitor needs none, but its value must be there where a result reads it.

The first example needs seven: four for the two transistors, and one each for `vdd`, `vb` and `in`. It has two lengths, two gm/ID, the current `I_D`, and the voltages of `out` and `vdd`. The [example with the block `bias`](#blocks-blocks-sheets) needs nine: six for three transistors, and one each for `vdd`, the reference current and `in`. It has three lengths, two gm/ID, the width that `M2` copies, the reference current, and the voltages of `vdd` and `out`. The two lengths that read `L_p` count as two.

The tool reports these problems:

- A place is left to set.
- There is one statement too many. The result names a group of statements, and you remove one of them.
- A name is not defined, or it is there twice.
- Two equations define each other in a loop.
- A node has only one terminal.
- A `gm` or a gm/ID is stated for a transistor that carries no current.

The tool withholds everything that a problem touches, and it still calculates the rest. The result says what each missing value waits for. The verdict is undetermined, unless a requirement that the problem does not touch fails.

## Searches

Some values have no formula. An example is the tail node of a pair, because its voltage sets the bias of the transistors whose currents must balance there. The tool starts with a range for such a value and removes each part in which the balance can't be zero, until only the solutions are left. Several values that depend on one another are [found together](#values-that-are-found-together). The tool starts from ranges and never from a guess, except where you [declare a simplification](#a-declared-simplification-simplifications). The same sheet and the same design always give the same result.

### The range a node voltage is searched in

The nodes around it limit a node voltage. A transistor or a resistor does not take a node above the highest or below the lowest of its neighbours. The tail node of an n-channel pair is therefore between ground and the drains above it. A current source can take a node further, so the range then ends at the supplies. It ends at a voltage source on top of a supply if this gives a higher voltage. The tool gets this range from the circuit, so you type none.

Two kinds of source can take a node further still:

- In a sheet that names no supply, a current source of the test bench can pull a node past every other one. An example is the reference current of a mirror that you check alone. This node is searched as far as the largest V_DS in the tables.
- A voltage source between two nodes can take both past the supplies. The search ends at the supplies all the same. If the equations of the circuit give a voltage past them, this voltage stands.

To say which voltages you accept, give the node a range in the design:

```json
{ "values": { "V(tail)": { "value": "find", "range": { "min": 0.1, "max": 0.6 } } } }
```

That range is then searched first, and the range of the circuit after it. A voltage outside your range is still shown, and the design is then non-compliant. If it misses your range by less than the [table error](#table-error), the design is borderline.

The search lists every solution in the range. If it finds none, also with the [table error](#table-error), the design has no operating point. If a voltage is left only with a transistor outside its stated region, the design is non-compliant. If the table error leaves a voltage possible, the design is borderline. In all other cases, the verdict is undetermined.

### The limit of an input

An input is a node whose voltage something outside the circuit gives, such as the gate of an input pair or a bias. No current flows into a gate, so nothing in the circuit limits its voltage. The limit is what you state:

- **The supplies.** If the sheet names its [supplies](#the-supplies-supplies), an input that the tool finds must lie between the lowest and the highest of them and ground.
- **A range.** A range that the design types for the input takes the place of the supplies. An end that you leave out still comes from them. A bootstrapped switch, for example, needs a gate above the supply:

```json
{ "values": { "V(clk)": { "value": "find", "range": { "max": 2.7 } } } }
```

The tool searches the limit first, and then as far as the tables go. So it also shows a voltage outside the limit. For example, a cascode transistor needs a V_GS of 1 V, and its source is at 0.3 V. The gate then needs 1.3 V, and the supply is 1.2 V. The verdict depends on what the tool knows:

| What the tool found | Verdict |
|---|---|
| The voltage lies outside the limit, and no voltage inside fits. | `non-compliant` |
| The same, but with the [table error](#table-error), the sizes that were found can have a voltage inside. | `borderline` |
| The voltage lies outside, and the tool can't rule out one inside. | `undetermined` |
| No voltage is found, and it is proved that none inside the limit fits. | `non-compliant` |

The table error counts for the sizes that the sheet shows, because it can't change a transistor that you build. For example, a transistor with a gm/ID of 15 gets a W of 8.13 µm and needs 0.714 V. The limit is 0.708 V, and the table error is 4.1 mV. A W of 8.97 µm meets the limit, but that is another design, so the verdict is `non-compliant`. It is the same whether the sheet leaves W out or has it as a value to find.

If you type a W beside a quantity such as gm/gds, the same sizes can meet that quantity at two gate voltages. The error can then allow a voltage inside the limit that is far from the one that was found. The verdict is `borderline` there too.

An input can follow from another value that the tool finds, such as V_GS + V(x) for the gate of a cascode. If V(x) can have a second solution, the gate can have a second voltage too. The verdict is then undetermined, unless the tool calculated the sheet at each solution or shows that no gate voltage inside the limit fits. If you type a range for V(x), only the solutions inside that range count.

The limit follows the supply. At a corner with 1.08 V at `vdd`, an input can go up to 1.08 V. It counts at every point that is checked, and a typed range of an input does too.

A sheet that does not name its supplies sets no limit. An input that lies above every typed voltage, or below every one, then has `beyondTyped` in the result, and the app asks which node is the supply. A voltage that you type yourself has no limit either, because it is your statement.

In the result, `inputs` lists each input that was found:

| Field | Content |
|---|---|
| `name`, `node` | its name in the values, and its node |
| `volts` | its voltage |
| `limit` | the ends `min` and `max`, each with its `volts`. `supply` names the node that gives the end, and a typed end has none. |
| `missed` | the end that the voltage is past, `min` or `max` |
| `beyondTyped` | `max` above every typed voltage and `min` below every one, in a sheet that does not name its supplies |
| `equation` | the sum of voltages that gives it, such as `M2.vgs + V(x)` |

`nearestInLimit` gives the typed values that bring a missed input inside its limit. Each one does it by itself, and there are at most two for each input:

```js
for (const { name, by } of nearestInLimit(lines, device, key, deviceOf))
  for (const { typed, value } of by) console.log(name, typed, value);
// V(cas) M2.W 0.0000025
```

The design was calculated with exactly this `value`. The input is then inside its limit at the condition `key` and at each end of the operating range, and the design misses nothing that it did not miss before. For more conditions, give the runs of all of them as `{ runs }`, and the value then holds at each one. Where the design types no width for that transistor, `W` is its new width. An input that no single value brings inside is not in the list.

### Other searches

- A gm/ID is searched over the values in its table. If you type a range, it is searched first, and it sets the verdict in the same way as the range of a node voltage.
- A length is always one that the table stores, because the numbers between two stored lengths are estimates. At each stored length, the tool calculates what the target reads, as if you had typed this length. The length meets the target if the two sides of the equation differ by at most 0.1 %. A gate voltage counts by the current that it gives, so it may differ by 0.1 % divided by gm/ID, for example 67 µV at 15 per volt. A typed range works as for a gm/ID.
- A voltage that no node limits, such as a supply, is searched from 0 V to the largest V_DS in the tables.
- A current, a ratio or a resistance has no such limit. Give it a `range`, because the tool refuses to search it without one.

Except for a length, the tool closes in on such a value from two ends between which the balance changes sign. A value that depends on others to find is [found together](#values-that-are-found-together) with them.

An exact target often falls between two stored lengths. For example, a gm/gds of exactly 60 can need 265 nm, while the table stores 260 nm and 270 nm. The verdict is then undetermined, and the reason is `A found L comes in steps, so M1.gm_gds can't be exactly 60.` Write a critical requirement in place of the exact number, such as `M1.gm_gds >= 60` or `M1.gm_gds <= 60`. The tool then finds [the shortest length that meets it](#a-length-found-from-the-requirements).

### Points inside a typed range

A current, for example, can meet a target twice inside your range. The two ends can then show no change of sign, so the tool also reads 15 points between them. It searches each part in which the balance changes sign, from the low end up. If the 15 points show nothing, the result is undetermined, because a solution can lie between two of them.

### Several values that meet a target

A search can end at more than one value. For example, a loaded stage can have one gain at two currents. A transistor that loads its own output can reach one bandwidth with a small and with a large width.

The search of a node voltage lists every solution, and so does the search of values that are [found together](#values-that-are-found-together). A length is tried at each stored one. For another value, the tool reads the balance at 17 points of its range. It also reads close to where the balance stops having a number, and where the balance comes near zero and turns away. The tool then calculates the whole sheet for each combination of values, up to 8 beside the first one.

The tool judges each combination by itself, at the design point, at each end of the operating range and at each corner that you select. The design is a combination that is [compliant](#verdicts) at all of these points. For example, a transistor that is in saturation at `tt` can lose it at `ss`. The tool then takes another transistor that stays in saturation at both. If several combinations are compliant, the goal of the sheet decides:

| `goal` | The tool takes |
|---|---|
| not written | the design with the smallest supply current times gate area |
| `"none"` | the lowest value |

The supply current is everything that the supplies deliver in the circuit as drawn, so it includes the reference branch of a mirror. An equation of the sheet that adds up currents does not change it. The supplies are the nodes in [`supplies`](#the-supplies-supplies). Without a supply, the current into `gnd` counts. Without any current, the gate area alone counts. If two designs cost the same, the tool takes the lowest value. A goal with `min` or `max` chooses [a length](#a-length-found-from-the-requirements). The table then holds at each length.

A circuit can leave its operating point [by itself](#several-operating-points), for example a latch at its balanced point. The tool takes a design with such a point only where no other design is compliant. To take it all the same, add requirements that only this design meets, for example `V(a)` between 0.4 V and 0.6 V.

If no combination is compliant, the first of these rules that tells two of them apart decides:

1. The tool takes the one with the better verdict over all checked points. Borderline comes first, then undetermined, and then non-compliant.
2. It takes the one with the better verdict at the design point.
3. It takes the one that misses fewer regions, current sources and typed ranges at the design point.
4. It takes the one that comes closer to what it misses there, and then the one that misses fewer requirements.

So a design is non-compliant only if each combination fails. If more than 9 combinations fit, and each of the 9 that the tool calculates fails, the verdict is undetermined, because another one can pass. The cause is then `not-all-designs`, and its `choose` names a transistor that fits more than once. A typed range for the gm/ID of this transistor leaves fewer combinations.

In two cases, a combination that fits can be missing, and the result does not say so. Two solutions that lie between two of the 17 points stay unseen. Where the search starts from [a declared simplification](#a-declared-simplification-simplifications), the tool finds only one solution.

A note names each other value, for example `27.2 µA meets P1 too. Narrow the range to take it.` If the value would not do, the note gives the reason, for example `2.77 µA meets Pq too, but the tool finds no V(o) there.` If the value fails only at another checked point, the note names that point in place of `there`, for example `at ss, −40 °C`. If there are more than 8 other combinations, a note says that 8 of them were compared.

The goal chooses only between different sizes. A circuit with one set of sizes can also have [several operating points](#several-operating-points), and the goal does not choose between them. Sizes with which the circuit can be at two operating points that both pass are taken only where no other sizes pass. At a corner, or at an end of an operating range, the sizes stay as they are.

### An end that gives no number

At the end of the range of a current, a ratio or a resistance, a transistor can be outside its table. The search then halves its way in from that end, at most 50 times. It stops where the balance has a number and changes sign.

### Values that are found together

Several values can depend on one another. For example, you type `M2.gm` in place of the gm/ID of a cascode transistor. Its width then depends on the voltages at its source and drain, and these voltages depend on its width. The tool finds all these values together:

1. Each value starts with a range. That is your typed range, or the range that the circuit gives a node voltage. An input starts with its [limit](#the-limit-of-an-input). A width without a typed range goes from 1 nm to 1 m.
2. The tool writes each relation between the values as a straight line over these ranges, with the most that the relation can differ from the line. The tables and the equations give both.
3. It removes each part of a range in which a relation can't hold. It adds up all the lines to find a contradiction, or a place to try a solution. Where a wide range is left, it cuts it in two and goes on with both halves.

The result is every solution within the ranges. If there are several, the tool chooses between them [by the goal of the sheet](#several-values-that-meet-a-target).

If no solution is left in your typed ranges, the tool searches the full ranges. If nothing is left there, also with the [table error](#table-error), the design has no operating point. If only that error leaves something, the verdict is borderline. It is undetermined if a transistor then has a V_DS below the first stored one, because the table does not show its error there. The reason names the range of each width that was open.

A solution can also need a transistor outside its table. The tool then counts it as possible, with a gm/ID of at most *q*/*kT*, which is 38.7 per volt at 27 °C. If a gm/ID in the table is larger than that, the tool sets no limit. If only such a transistor leaves a solution, the verdict is undetermined. The reason names the voltage that the table does not hold.

Two more things can leave a solution where the tool did not search. If only gates are at a node, no current keeps it between the supplies, so its voltage can lie past them. A transistor can also [conduct against its drawing](#a-transistor-that-conducts-both-ways-bidirectional). The verdict is then undetermined, and the reason names the node or the transistor.

**A length with an exact target.** The target can depend on some of these values too. The tool then finds them at each stored length, and it takes the lengths [at which the target holds](#other-searches). If there are none, the verdict is undetermined, because a length that the table does not store can be a solution. Two open lengths need a target each. If each target depends on both lengths, the verdict is undetermined, and you type one of the two.

In three cases, the search can stop without an answer. The verdict is then undetermined, and this never proves that the design has no operating point.

- The tool stops after 400,000 readings of the tables. A typed range for a width that is open makes the search shorter.
- An equation uses a function that the tool can't follow over a range. The reason names it.
- The sheet can't be calculated at a solution, for example because a transistor is outside its table there.

The tool can also stop after it found a design and before it tried every value. If that design meets everything, it stands. If it misses something, the verdict is undetermined, because another design can meet it.

If the design declares a [simplification](#a-declared-simplification-simplifications), the tool then searches for the values in turn, for at most 20 rounds. It starts at the solution of the simplified circuit. The start can decide which solution the tool finds.

### Node voltages that follow from known sizes

At a corner or at the end of an operating range, all sizes are known. The tool then finds the node voltages together. Each one starts with the full range between the supplies. The tool removes each part of a range in which the currents at a node can't balance. Where nothing more can be removed, it halves the widest range and goes on with both halves. It starts from no guess, and the order of the voltages does not change the result.

What is left is every operating point within these limits. If nothing is left, also with the table error, the design has no operating point there. If one point is left, the tool takes it. If several are left, [the sheet chooses one](#several-operating-points). If a transistor is outside its table at each of them, the verdict is undetermined, and the reason names the transistor.

In four cases, the tool can't show that it found every operating point. A note then says that another one is possible.

- A transistor can be outside its table. For example, V_SB ends at 0.9 V, and a source node can reach 1.1 V. The tool can't try the part above 0.9 V.
- The tool stops after 400,000 readings of the limits of a current. It then uses the points that it found.
- The current of a table jumps over zero, for example because of noise. The currents then balance at no voltage there.
- KCL does not give the voltages. An example is a tail transistor that gets its gate voltage from a required `M5.gm`. A voltage source whose value is a formula of a node voltage is another example. The tool then searches for the voltages one after another.

If each point that the tool found misses a requirement or a typed range, another operating point can satisfy it. The verdict is then undetermined. This is also the verdict if the circuit can leave the only point that the tool found. The sheet keeps the numbers of that point. A requirement that does not depend on these voltages fails at every point, so it decides the verdict.

### Several operating points

With known sizes, a latch or a Schmitt trigger can have several operating points. If the tool finds a size, for example from a typed gm/ID, it looks for the other points of the same sizes too. It calculates the sheet at each one. A point passes if each critical requirement holds there and each transistor is in its region.

At the design point, each value that you type must hold there too. That is a gm/ID, a current, a ratio, a range or a node voltage. It says which operating point you mean. At a corner these values move, so only the requirements and the regions count there.

| Points that pass | Result |
|---|---|
| one | The sheet shows this point. If another one misses by less than the [table error](#table-error), the verdict is borderline. |
| two or more | The verdict is undetermined. Add a requirement on one of the voltages to choose a point. If you typed the sizes, no voltage is shown. If the tool found them, the sheet shows the point at which it found them. |
| none | The sheet shows the point with the best verdict, so a borderline one comes before one that fails. Between equal ones, it shows the point that misses the least. The tool first compares the number of transistors outside their region, and then the largest miss of a requirement. If the tool found the sizes, the sheet shows the point at which it found them. |

If the sheet could not be calculated at a point that could pass, the verdict is undetermined too. The tool compares 32 points at most.

For example, a latch has two transistors of 1 µm and two loads of 50 kΩ at 1.2 V. In a synthetic device, `V(a)` can be 27 mV, 576 mV or 1.2 V. Both transistors are in saturation only at 576 mV, so the sheet shows this point. With `"region": "none"` on both, all three points pass. A requirement that `V(a)` is at least 1 V then chooses the last one.

The choice is made again at each corner and at each end of the operating range. In a script, `operatingPoints` lists the points if there are several. `points` gives the `nodes`, the `supplyCurrent` and the `misses` of each one, and `shown` is the place of the one that the sheet shows.

At the balanced point of a latch, the smallest disturbance grows, so a real circuit leaves it. The sheet still shows its numbers, because its gm sets how fast the latch decides. The result then has `leavesPoint: true`. Without that mark, nothing is proved, because a circuit can leave a point in other ways too. A sheet with [`feedback`](#a-loop-outside-the-sheet-feedback) never has the mark.

### A node voltage that follows from other values

A node voltage can follow directly, for example as `V(vdd)` minus the gate-source voltage of a cascode. If it lands outside the range that the circuit allows, the design has no operating point. The result gives the numbers, for example `V(x) = −21.1 mV, but node x can take only 0 V to 0.6 V`.

### Solver settings

A script can change the limits of the calculation with the option `settings`. The app has a page for them.

| Setting | Default | Meaning |
|---|---|---|
| `solveTolRel` | 1e-6 | how close a search comes to its value, and the two sides of its equation to each other, as a fraction |
| `solveSweeps` | 20 | the most rounds from the solution of a simplified circuit until the values that depend on one another are known, and the most after that until each equation holds |
| `solveEvaluations` | 10 000 | the most calculations for all searches of one run |
| `inwardSteps` | 50 | the most halvings from an end that gives no number |
| `kclTolRel` | 1e-3 | how far the currents at a node may miss balance, as a fraction |
| `nearMiss` | 0.05 | the relative margin below which a requirement is `amber` |

### A length found from the requirements

The tool can find one length that meets every critical requirement. Mark the length with `find`, and say with `goal` which one you prefer:

```json
{
  "values": { "M1.L": "find" },
  "goal": { "max": "M1.L" }
}
```

`max` takes the longest length that passes, and `min` takes the shortest. Without a goal, the tool takes the shortest. The length can also be a value in `params` that several transistors share, such as `L_in`.

The tool tries the lengths that the tables store, from the preferred end. It returns the first one at which every critical requirement holds at every checked point. This includes a requirement with `==`, which holds within its tolerance. The result names the requirement that sets the length. It never returns a length between two stored ones, because the table has no data there. It can name one that is worth a simulation.

If no length passes, a length can still miss by less than the [table error](#table-error). The tool then takes the one with the smallest miss, and the design is borderline. `misses` of the result names what misses there, and `compared` has the numbers. The miss is a percentage of the limit. A limit of 0 has no percentage, so there each miss counts as a part of its table error. A requirement that the length does not move is left to the verdict. `open` lists the lengths at which the design has no answer, because nothing is known about them.

This search runs only when you ask for it. Until then, everything that reads the length is not calculated. In a script, `findLength` runs the search, and `withFindResult` gives the lines with the length in them:

```js
const search = findLength(lines, device, device.keys, deviceOf);
const sized = runSheet(withFindResult(lines, search), table, resolve);
```

Only one length can be open. With two, the result asks you to type one of them.

## Verdicts

A verdict is about the design with the values that it has. It does not say if other values can meet the same targets. The first line that applies gives the verdict at one point:

| Verdict | Meaning |
|---|---|
| `no-operating-point` | The tool proved that no voltages and currents fit the values. For example, the supply is 0.6 V, and a diode-connected transistor and its current source need more. This holds whatever the sheet requires. |
| `non-compliant` | The circuit does not do what you asked. A critical requirement fails, the circuit can't give a required voltage or current, no operating point has every transistor in its region, or a value that was found is outside the range that you typed for it. Where [several combinations of values](#several-values-that-meet-a-target) fit, each of them fails. An input voltage that was found is outside its [limit](#the-limit-of-an-input). |
| `undetermined` | The tool found no answer and proved nothing. |
| `borderline` | What fails misses by less than the [table error](#table-error), or [another operating point](#several-operating-points) does. |
| `compliant` | Every critical requirement holds. |

The points are the design point, each end of the operating range, and each corner that you select. The verdict of the design has the same words, and the first line that applies gives it:

1. The design has no operating point at the design point: `no-operating-point`.
2. A point is non-compliant, or the design has no operating point at another point: `non-compliant`.
3. A point is undetermined or not calculated: `undetermined`.
4. A point is borderline: `borderline`.
5. Every point is compliant: `compliant`.

A corner with its range ends follows the same lines, with the corner itself in place of the design point.

A point that waits for another one has no verdict, and the screen shows `not calculated`. If a line of the sheet has a mistake, or the currents at a node can't balance, the values are not those of a design. The verdict is then undetermined even where a requirement fails.

### Items, statuses and causes

The result lists every value, transistor, search, requirement and part under `items`. Each item is `ok`, `failed` or `withheld`. A withheld item waits for a failed one, and it names that one. A failed item has one of these causes:

| Cause | Meaning |
|---|---|
| `not-read` | The entry has a mistake. |
| `not-supported` | The part has no table. |
| `not-determined` | A statement is missing, or there is one too many. |
| `outside-table` | A transistor is asked for a point that its table does not hold. |
| `exchanged` | The current of a transistor flows against the direction that its `d` and `s` draw. `from` and `to` name the two nodes. |
| `cannot-evaluate` | An expression gives no number. |
| `no-solution` | It is proved that no value exists. |
| `no-crossing` | No value was found, and nothing is proved. |
| `none-in-range` | No value exists in the range that you typed. |
| `no-point` | No operating point is left. `held` lists the required voltages and currents without which the circuit can have one. |
| `several-points` | The circuit has several operating points, and nothing chooses one. |
| `not-all-designs` | More [combinations of values](#several-values-that-meet-a-target) fit than the tool calculates, and each one that it calculated fails. `tried` is how many that are. |
| `did-not-settle` | Values that depend on one another still move after the last round. |
| `limit` | The search stopped at one of its limits, or it could not follow an equation. |
| `outside-range` | The value is outside your range, or an input voltage is outside [the supplies](#the-limit-of-an-input). `supply` then names the node that it is past. `value` gives the value that was found. Where none was found, `proved` gives the smallest or the largest value that the known currents allow. |
| `impossible` | The circuit can't take the value. For example, a node would be above the supply, or a drain current would be negative. |
| `fails` | A requirement does not hold. |

A finding of the verdict that has numbers gives each one as a field, with its name:

```js
for (const { text } of findingsOf(result.verdict, result.items))
  for (const { name = [], value } of text.brief ? fieldsOf(text.brief) : [])
    console.log(lineText(name), lineText(value));
// V(cas) 0.984 V
// limit, vdd 0.9 V
```

`difference` and `error` of a field say how far the value is from its limit, and how large the [table error](#table-error) is. `briefLine` gives the same finding as one line of text.

### A read beyond the table

The tool does not extend a table. If a transistor needs a length, a voltage, a gm/ID or a current that its table does not hold, it is not sized. The result names the quantity, the value and the range of the table, and everything that reads the transistor is withheld. The verdict is undetermined, unless another critical requirement fails.

A typing mistake is often the reason. For a length of 0.5 m, the result asks if you meant 0.5 µm.

You can type a length between two stored ones. The table has no data there, so the tool reads the curve between them. The values are then estimates, and a note in `warnings` names the transistors and the two stored lengths.

A table with only one V_SB is used at that value. A transistor with another V_SB is then outside the table.

### Drain and source swapped

A MOSFET conducts both ways, and a table holds only one of them. So the tool looks for a current from `d` to `s` in an NMOS transistor, and from `s` to `d` in a PMOS transistor. The circuit often shows which way a current flows, because it flows away from the highest supply and toward ground. If it flows against the drawing, the transistor is not sized, and the result says to swap its drain and source. An example is a source follower with `d` at `out` and `s` at `vdd`. The verdict is undetermined, because the same circuit can work with the other drawing. If the current of a switch can flow in both directions, [mark it](#a-transistor-that-conducts-both-ways-bidirectional) instead.

If you type the current of that transistor, you also state its direction. The circuit can't pass it that way, so the verdict is no operating point.

Sometimes nothing shows the direction, for example at a switch between two inputs. If the tool finds no value there, it proves nothing, and the result names the transistor. With the mark `bidirectional`, the tool tries both directions.

## The operating range

A design must often work over a range of a supply or of an input voltage. Give the ends as an `operatingRange`, on a spec of the sheet or at an address of the design:

```json
{ "values": { "V(vdd)": { "value": 1.8, "operatingRange": { "min": 1.62, "max": 1.98 } } } }
```

The tool sizes the design at `value`. It then keeps every width and length, and it calculates the operating point again at each end. Every requirement is checked there. With two operating ranges, the tool checks all four corners of the two.

Each end has a name in the result, such as `V(vdd)=lo`, or `V(vdd)=lo,CM=hi` with two ranges. A requirement that fails there is listed as `V(vdd)=hi@gain`.

Only the ends are checked, not the values between them. A [sweep](#sweeps) shows those. If a block has an operating range of its own, the sheet around it does not check that one. Give the range to the value of the outer sheet.

### What stays fixed at another condition

At a corner or a range end, these things stay as the design point gave them:

- each width, length and finger width
- each resistor, capacitor and current source inside the circuit, also one whose value an equation calculates from a load or a supply

The node voltages and the currents follow from them. The gm/ID that you typed only sized the transistor, so it changes too. A [typed range](#values-params) says nothing at another condition, unless it is the range of [an input](#the-limit-of-an-input).

A gate that no transistor drives follows the way in which you give its voltage:

| Voltage of the gate | At another condition |
|---|---|
| a number | It stays. The current of the transistor changes with the process and the supply. |
| an expression | It is calculated again, so `V(vdd) - 1` moves with the supply. |
| `find` | It moves so that its transistor keeps its current. A bias circuit with a constant reference current does this. |
| driven by [`feedback`](#a-loop-outside-the-sheet-feedback) | It moves so that the loop keeps its node at the required voltage. |

If no `feedback` holds a required voltage, the gate that set it stays, and the voltage moves. The result then says so, and [`tableErrors`](#values-that-small-errors-move-far) says if only output resistances hold the node.

### Process corners and temperatures

Each device table declares its condition, such as the corner `tt` at 27 °C. You select the conditions in the app, or give them to `runConditions`. The design is sized once, at the base condition. The other conditions get the same sizes with their own tables. If a device has no table at a condition, the tool does not calculate that condition.

An end of an operating range that is an expression is calculated once, at the base condition. The application gives it, so it does not change with the process.

## Table error

A transistor is usually read between the points that its table stores. The curve between them is not exact. The tool estimates this error by leaving out a stored point and reading it back from its neighbours. It then calculates the design on tables that are shifted by this error, and the change of a result is its table error.

The error along each axis adds to the others. Transistors with the same length and the same table are shifted together, so errors that cancel in a matched pair cancel here too. The errors at two lengths are not alike, so they add. A stored point has no error, so a stored length removes the largest part of it. It is an estimate from the table alone, so the real error can be larger or smaller. The app marks a number whose error is above 1 %, or above 0.086 dB for a value in dB.

A critical requirement that misses by less than its table error makes the verdict `borderline`. Take a gain of 23.69 dB with a limit of 23.75 dB and a table error of 0.44 dB. The table can't tell this miss from a pass. The result says what to simulate, for example one transistor at its length. A found value that misses its typed range by less than its table error is borderline too.

A circuit can have [several operating points](#several-operating-points), of which one passes. If another one misses by less than its table error, the table can't tell whether that one passes too. With two that pass, the verdict is undetermined. The sheet keeps the numbers of the point that passes, and the verdict is borderline. For example, `V(b)` of a latch must be at least 73 mV. It is 1.2 V in one state, and 72 mV with an error of 30 mV in the other. A requirement that `V(b)` is above `V(a)` chooses the first state, and the verdict is then compliant. A value that you typed counts in the same way. For example, a width follows from a typed gm/ID of 12, and the gm/ID is 11.98 in the other state, with an error of 1.5.

A requirement that fails takes a wider estimate between two stored lengths, and so does a proof. A real device can change its behaviour between two lengths, and the stored curves do not show it. So the error of the same number can be larger where its requirement fails.

A proof that the design has no operating point must also hold with the table error. The error is not the same everywhere in the range of the searched value. So the miss has to be larger than the error at each value that the proof reads. The error of a proof adds the errors of transistors at two voltages too, because nothing shows that they cancel. If the error is not known, the proof does not count, and the verdict is undetermined. If the stored tables allow no operating point, but tables within this error do, the design is borderline. An axis with only two stored points has no estimate, and `gaps` in the result of `tableErrors` names it.

A design that just misses a required voltage has no operating point, so its requirements have no numbers. The tool then looks for the nearest voltage that the circuit gives, and calculates the critical requirements there. If one of them clearly fails, the design is non-compliant. For example, you require 0.25 V at `V(out)`, and the circuit gives it only down to 0.28 V. A gm of 142 µS there misses a limit of 155 µS. Its table error keeps `V(out)` and finds the input again. The table error can also move the end of `V(out)` below 0.25 V, and 0.25 V then lies inside of it. So the tool also reads the gm at several voltages above 0.28 V. The farthest one is at least as far away as 0.25 V, and each next one is 4 times closer to 0.28 V, because a transistor can turn off there. The miss has to be larger than its table error and the largest change of the gm together. In the cause of the item, `data.at` names the voltage, and `nearest` is its value. The check itself stays without a number, because the design does not have this gm. A requirement can also have a number at the required voltage, for example the gm of a transistor whose drain is `V(out)`. No operating point has that number, so the tool judges it in the same way. An input that a loop or a search sets stays inside [its limit](#the-limit-of-an-input). Where a nearer voltage would need an input beyond it, `inputs` beside `nearest` names this end. The other requirements are not calculated beside a required current, or beside two values that are missed together.

## Values that small errors move far

A design can meet every requirement while a small error in one current or in one typed number moves it far. `tableErrors` reports such values beside the table errors. They change no verdict.

### A node that only output resistances hold

Take a common-source stage with a current source as its load. You require `V(out)` to be 0.9 V, and the tool finds the gate voltage that gives it. Only the output resistances of the two transistors hold this node. On sky130, 1 % more current in one of them moves `V(out)` by 52 mV. Such a node needs a feedback loop, which you state in [`feedback`](#a-loop-outside-the-sheet-feedback).

The tool takes the drain current of each transistor 1 % larger, one after the other. The sizes stay, and so does each gate voltage that no transistor and no loop drives. The small-signal circuit at zero frequency then gives how far each node moves. A node is reported if it moves by more than 10 mV and more than half of this follows from output conductances. If one cause moves several nodes, only one of them is reported.

In a telescopic OTA, a cascode transistor leaves saturation long before the error reaches 1 %. The tool then reports this transistor and the error that takes it there, for example 0.2 %. It also reports this error for every other transistor that moves the node.

At another condition, the tool reports each required voltage that has moved by more than 10 mV for the same reason.

### Typed values that fix a design only weakly

Two typed values can say almost the same thing. In a current mirror, the ratio of the widths and the ratio of the currents are almost equal. Only the output conductances make up for the difference. If you type the ratio and both currents, 1 % of one of them can move the gate voltage by 100 mV. It is better to type the gate voltage in place of one of the three.

The tool takes each typed number 1 % larger, one after the other, and follows the design along the slopes of its relations. It reports a node of the sheet that moves by more than 50 mV, or an open width that changes by more than 1.5 times. The nodes and the widths inside a block are not reported. A typed voltage counts only if a node moves more than twice as far as this voltage does. Near the largest gm/ID of a table, gm/ID alone hardly sets the width. The transistor then has a warning of its own, and its width is not reported here.

The typed numbers are those of the design. In a sheet that has its numbers in place, only the entries of `params` count as typed.

### These values in a script

The result of `tableErrors` at a point has these keys:

| Key | Where it stands | Meaning |
|---|---|---|
| `held.nodes` | the design point | how far each transistor moves each node, and the share of the output conductances |
| `held.loose` | the design point | the nodes that only output resistances hold |
| `weak` | the design point | the values that the typed numbers fix only weakly, each with the numbers that move it |
| `moved` | another condition or a range end | the required voltages that have moved, with both voltages |

`looseText` gives the sentence for a loose node, and `weakText` the one for a weak value. In a script, `sheetFile.setFeedback` states a loop, and `sheetFile.typeInPlace` types a value in place of another one.

## Sweeps

A sweep gives one value several numbers and calculates a complete design at each. Every device is sized again each time. In a script, `sweepSheet` takes the address of the value:

```js
const s = sweepSheet(lines, 'M1.gm_id', table, 41, resolve, { ends: { min: 8, max: 20 } });
s.x; // the numbers of gm/ID
s.verdicts; // the verdict at each one
```

The ends come from `ends`. Without `ends`, they are the range that you typed for the value. If there are no samples, `none` says why:

| `none` | Meaning |
|---|---|
| `no-value` | No number is typed at this address. |
| `found` | The tool finds this value, so nobody sets it. |
| `no-ends` | Neither `ends` nor a typed range gives the two ends. |

If the sheet has an operating range, the verdicts are those of the design point alone, and `leavesOutEnds` says so. Write `range: 'checked'` to check the range ends at each sample too.

Each sample has the verdict of the finished design with that number. A sample that misses by less than its [table error](#table-error) is therefore borderline. On the library sheets, this comparison takes about a quarter more time. Write `trial: true` to leave it out. Such a sample then reads non-compliant.

`sampleReason(s, i)` says why the sample `i` fails or has no design:

```js
const { reason, lines } = sampleReason(s, 0);
reason && lineText(reason); // 'No V(tail) balances the currents of in, inr, ld and ldr.'
lines.map(lineText); // the numbers of this sample, and the hint
```

`reason` has no number, so samples next to each other can share it. It names the corner where only a corner fails. A sample that passes has no `reason`.

`gapReason(s, i, on)` says why a curve has no value at the sample `i`, as a clause. `on` is the entry of this sample in the `on` list of the curve. `isProved` says whether the tool proves that no value fits the circuit and the stated regions. It is false where the miss is within the error of the table, or where the proof is about the simplified circuit.

A sweep does not say between which values the design passes. [The feasible range](#the-feasible-range-of-a-choice) gives that.

A search can end at [several values](#several-values-that-meet-a-target), and to look for them takes time. So a sweep looks for them first at samples that are about a tenth of its range apart, and at the sample with the value of the design itself. Between two of these samples with one solution each, it calculates only the first one, and it looks for others where this one misses a target. If a second solution exists only between them, the sweep does not compare it where the first one passes or reads undetermined. It then does not show a second solution that the goal prefers.

A sweep has a curve for each equation, each found value and each node voltage. Each transistor of the sheet has curves of `gm_id`, `W`, `id`, `vgs` and `vds`. Each other quantity that an equation or a requirement reads has one too. For a curve of `M1.cgg`, add an equation that reads it.

`sweepAtCondition` does the same at another corner. It can size each sample at a base condition and check the same sizes at the corner. `decidedAt` lists the corners at which several combinations of values are judged. Without it, only the corner that the sweep draws counts.

### The feasible range of a choice

The feasible range of a choice is every value at which all critical requirements hold, while the other choices stay as they are. `feasibleRange` starts at the present value and goes to both sides until a requirement fails. For example, a current can go from 8.42 µA to 100 µA. Below 8.42 µA the GBW fails, and 100 µA is the end of the typed range.

The values that are searched come from the typed `range`. A length and a gm/ID can also take theirs from the table. A current without a range has no feasible range. `withEnds` gives a value the ends to search between, also a target. `sheetFile.sweepEnds` reads the ones that a design stores in `metadata.sweeps`.

The search checks every corner and range end that you select. It ends a length at a stored length, and any other choice to four digits. It tries some values in between and not all, so it can miss a short part where a requirement fails.

`near` has values beyond the range that miss by about the [table error](#table-error). Each has its `share`, which is the largest miss as a part of that error. It is 0 at the limit. Below 1, the design with this value is borderline. The list goes on to a share of 2, and a straight line between two values gives the rest. For example, a gm/ID passes from 11.13 on. It is borderline from 9.09, where the share is 1. For a length, `near` has only the lengths of the tables that are borderline.

### The map of two choices

`choiceMap` shows where every critical requirement holds when two choices move together. Each row is one value of the first choice, with each part of the second one that passes. The map also names the design that the [goal of the sheet](#several-values-that-meet-a-target) prefers, in `best`, and the one that stays farthest from every limit, in `roomiest`. There is no `best` with `"goal": "none"`, or where the goal names a length of the map. Both choices take their values as in the feasible range. The rows and the ends of their parts have `near` too.

### The range of a value from outside

`worksOver` tells how far one supply, input, bias current or load can go while every width and length stays fixed. For example, a stage for 1.8 V works from 1.1 V up. Below that, its current source leaves saturation. The value needs no typed range. Give the runs of `runConditions` as `{ runs }`, and it takes the sizes from them.

### Sensitivities

`sheetSensitivities` calculates the design with each choice 1 % larger and 1 % smaller, and reports how much each result and each requirement changes. The two sides are apart, in `more` and `less`, because they can differ. For example, 1 % more of a node voltage raises a gain by 0.86 %, and 1 % less lowers it by 1.33 %. On each side, `changePct` is the change in percent, and `delta` is the change of the result or of the margin in SI units.

With the option `nextLengths`, a length goes to the next longer and the next shorter one that the tables store. The function `nextLengths` finds these lengths for a condition. `more.to` and `less.to` of a choice give the value on that side. Where there is none, they give the reason as `range`, `table` or `apart`.

`checks` has each requirement at the design point. The option `points` names a condition or an end of the operating range for a requirement, and `pointChecks` has its change there. The function `checkPoints` makes this option from the worst point of each requirement. The sizes at such a point are those of the changed design.

`devicePropertySensitivities` makes one property of one transistor 1 % larger, such as its `gds`, and tells which equation depends on it. It keeps the operating point as it is.

`sheetReason` tells why a result, or the left side of a requirement, moves with a choice on one `side`. You name them as the file does, for example `M1.gm_id`. Its `parts` are the quantities that the result follows from through the equations, such as `in.gds`. For each part, `moves` is how much of the change of the result comes from it. Two parts can act on each other, for example two factors of a product. Each then has one half of what only both together do. `causes` tells which of the gm/ID, V_DS, V_SB, length and current of the transistor moves the part. Where the result moves only with several transistors together, such as with the smaller of two equal currents, `of` of one part names them all. A part that moves the result by less than a tenth of the largest part is not listed. `causes` is absent where the table does not tell, for example for a node voltage, and it is empty where the choice itself moves the part. `rest` is what the listed parts leave of the change. `sheetReason` gives nothing where `sheetSensitivities` has no number, and the entry there says why.

[Two transistors can fit the values that you type](#several-values-that-meet-a-target), and a run gives one of them. Give these three functions its `result` as the option `design`, and their numbers are about that transistor. Without this option, they calculate the sheet first.

## Results in a script

`sheetFile.openSheet` takes the text or the data of any file and a library, and `sheetFile.readSheet` takes a sheet and its design. Both give `lines`, which every function that calculates a sheet takes. They also give `findings`, with a message and a place for each mistake.

```js
const { lines, findings } = sheetFile.readSheet(sheet, design);
const result = runSheet(lines, table, resolve);
result.verdict.verdict; // 'compliant'
sheetFile.numberAt(result, 'M1.W'); // 1.49e-6
sheetFile.numberAt(result, 'V(in)'); // 0.517
sheetFile.numberAt(result, 'gain:limit'); // 20
```

`table` is the active device. `resolve` gives the table for each name in `tables`, and [Scripting the core](../README.md#scripting-the-core) shows one. Read a number with `numberAt`, because it takes the names and the addresses of the file. It gives `undefined` for a number that was not calculated.

| Field of a result | Content |
|---|---|
| `verdict` | the verdict over every checked point, in `verdict.verdict` |
| `verdict.failed`, `verdict.decidedBy` | the items that fail, and the points that decide the verdict |
| `verdict.missed`, `verdict.notCalculated` | the advisory requirements that fail, and those without a number |
| `designPoint` | the verdict of the design point alone |
| `rangeEnds` | each end of the operating range, with its `name` and its `verdict` |
| `checks` | each requirement with its two sides, its margin and its status |
| `transistors` | [the numbers and the status of each transistor](#a-transistor-in-the-result) of the sheet |
| `blocks` | a report for each block, with its own `verdict`, `checks`, `items`, `transistors` and `blocks` |
| `inputs` | [each input voltage that was found](#the-limit-of-an-input), with its limit |
| `items` | [every item with its status and its cause](#items-statuses-and-causes) |
| `operatingPoints`, `leavesPoint` | [the operating points of a circuit that has several](#several-operating-points) |
| `calculated` | [how each number was calculated](#the-calculation-of-a-number) |
| `required` | each statement that must hold, with the value that it reached. `isReached` says whether the design has the [required value](#a-required-value-in-the-result). |
| `warnings` | each message, with its rule and its place. A [length between two stored ones](#a-read-beyond-the-table) has the rule `sheet-length-between`. |

`verdictReason` gives the reason of a verdict in sentences, also for a requirement that fails inside a block:

```js
for (const line of verdictReason(result.verdict, result.items)) console.log(lineText(line));
// gain in block X1 fails.
// gm_gds of transistor M1 is 24.3 V/V, and gain in block X1 requires at least 100 V/V.
```

### A transistor in the result

`transistors` has one entry for each transistor of the sheet, in the order of the file. This example prints the status and three numbers of each one:

```js
for (const { name, status, values } of result.transistors)
  console.log(name, status, values.W, values.gm, values.vgs);
// M1 ok 0.00000149 0.000126 0.517
console.log(result.transistors[0].checks.map(({ id, status }) => [id, status]));
// [ [ 'region', 'pass' ] ]
```

| Field of a transistor | Content |
|---|---|
| `name` | its name in the sheet. The report of a block has the transistors of that block. |
| `status` | `ok` where it was calculated, else `failed` or `withheld`. Its [item](#items-statuses-and-causes) says why. |
| `values` | every number of the transistor in SI units, by the name that an expression reads after `M1.`, such as `gm_id` |
| `checks` | the requirement on its region, and the one on its smallest width where the table gives one |
| `sizing` | what the numbers rest on, such as the source of the noise in `noise`, the lesser forms in `fallbacks` and the [reads beyond the table](#a-read-beyond-the-table) in `outside`. `others` has the [other transistors with the same values](#several-transistors-with-the-same-values). |
| `calculated` | [how each number was calculated](#the-calculation-of-a-number), with the option `operatingPoint` |

A transistor has no verdict, because a verdict is about a sheet. A transistor without a size has in `values` only the numbers that are known.

### A required value in the result

`isReached` is true where the search found the value, or where the two sides are within 0.1 %. At another condition the sizes stay. A statement that gave a size does not have to hold there, so its `isReached` can be false.

### The calculation of a number

With the option `operatingPoint`, `calculated` says how each number of the design was calculated. Each entry has the `name` and the `value` of the number, a `kind`, and the `parts` with their own numbers:

```js
const result = runSheet(lines, table, resolve, { operatingPoint: true });
result.calculated.find((c) => c.name === 'GBW');
// { name: 'GBW', unit: 'Hz', value: 2.38e7, kind: 'expression', equation: 'M1.gm/(2*pi*C(out))',
//   parts: [{ name: 'M1.gm', unit: 'S', value: 1.5e-4 }, { name: 'C(out)', unit: 'F', value: 1e-12 }] }
```

| `kind` | How the number was calculated |
|---|---|
| `expression` | by an `equation` of the sheet or the design. An entry of `required` is solved for the number. |
| `law` | by an `equation` that follows from the connections. `law` is `KCL`, `KVL`, `equal-halves` or `no-current`, and `node` names the node of the currents. A part that carries no current, such as a closed switch at a capacitor, gives `no-current`. |
| `size` | by the relation between a current, a width and the current density, such as `M1.id/M1.id_w` |
| `search` | by a search for the value at which the two `sides` are equal |
| `table` | as a read of the table at the point in `read.at`. A quantity that no column holds, such as f_T, also has its definition as the `equation`, by the names of the table. Its `parts` are the numbers of the table that went into it, for the width of the transistor. For gm/ID and I_D/W they are for the width of the table, in `read.width`. |
| `sum` | as the sum of the capacitances on a node |
| `margin` | as the distance from the limit of a requirement |

The numbers of a transistor stand in `calculated` of its entry in `transistors`, and those of a block in `calculated` of its report in `blocks`. A requirement in `checks` has its own `calculated`, with the `value` of its left side and its `margin`. A result at another condition, or at an end of an operating range, has only those of its requirements and the capacitances `C(x)`. A number that you typed has no entry. If the current of a transistor flows [against the drawing](#a-transistor-that-conducts-both-ways-bidirectional), the entry of its current and of each read of its table has the two nodes in `flows`. Without the option, `calculated` has only the capacitances `C(x)` that the sheet reads.

### Several corners

`runConditions` calculates the design at several corners, and `cornerTable` puts them in one table. `resultAt` gives all numbers at one of them:

```js
const [device] = groupDevices(tables);
const runs = runConditions(lines, device, device.keys, deviceOf, device.nominal);
aggregateConditionRuns(runs).verdict.verdict; // over all corners
const { rows } = cornerTable(runs);
rows[0].cells[0]; // { key, rangeEnd, verdict, check, fails }
const slow = resultAt(lines, device, { key: device.keys[1], rangeEnd: 'V(vdd)=lo' }, deviceOf, device.nominal);
sheetFile.numberAt(slow, 'GBW');
```

`deviceOf` gives the device with all its corners for a name in `tables`. `feasibleRange`, `choiceMap`, `worksOver` and `sweepAtCondition` take the address of a value, such as `M1.gm_id` or `V(vdd)`.

`sheetFile.writeSheet` and `sheetFile.writeDesign` give the text of a file, with the keys in the order of this page.

## Simulating the wiring

The sized design can be written as a netlist, so that you can confirm it in a simulator:

```js
const net = sizedNetlist(lines, result);
console.log(spiceText(net, { simulator: 'ngspice', lines: () => tableLines(table) }));
```

`simulator` is `'ngspice'`, `'hspice'` or `'spectre'`. `lines` gives the lines that a process needs for its models, from the header of the table. [Lines for a netlist](mostab-format.md#lines-for-a-netlist) describes them. The ngspice netlists of the library run in ngspice. The HSPICE and Spectre netlists have not been run in those simulators.

The netlist has these parts:

- **Transistors.** Each one is `m` equal copies in parallel, and each copy is one finger. The width of a copy is near the finger width of the table, because the table scales by width in this way. Matched transistors get copies of one width where their ratio allows it.
- **Models.** For the open processes sky130 and gf180mcu, the netlist loads the models at the corner of the design. The file paths start at `PDK_ROOT`, which ngspice finds through its `sourcepath`.
- **Sources.** Each node in `imposed` has a voltage source, and so has each port that the circuit does not drive.
- **Loops.** Each entry in `feedback` becomes a loop with a gain of 1000. A 1 TH inductor and a 1 TF capacitor open it at AC, so you see the open-loop gain. `.nodeset` lines start the run at the voltages of the sheet.
- **Analyses.** There is an operating point, and an AC sweep from 1 Hz to 10 GHz where a port has an AC source.
- **Comments.** The header has the verdict and the corner. A part that is not supported is a comment, because the netlist leaves it out.
