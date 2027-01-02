# Evaluation of a design sheet

This page follows one evaluation of a design sheet from start to end. It is for an analog designer who knows gm/ID design. The example is the five-transistor OTA of the library, in `sheets/otas/five-transistor-ota.json`, with the design in `sheets/otas/five-transistor-ota.example.json`. [The sheet file](sheet-format.md) gives the full rules, and each section links to its part.

The numbers come from the tables of a synthetic device, so your process gives other ones. The offset of this device is larger than the example design allows. So `vos_target` is 30 mV here, and not 10 mV.

## Inputs

An evaluation reads the device tables, the sheet and the design.

**The tables.** A simulator writes them once for each process, corner and temperature. A table holds the DC behaviour of one transistor across a grid of L, V_GS, V_DS and V_SB. It always holds I_D and gm, and it usually holds gds, the capacitances and the noise too. Between two stored points, the tool reads a table along a smooth curve. Device behaviour comes from these tables and from no other source.

**The sheet.** It holds the circuit and the equations, but no numbers of a design. The sheet of the OTA has these parts:

- The transistors, with one line for each. `in` and `inr` are the input pair, `ldr` and `ld` are the mirror load, and `tail` is the tail source. Each line names the four nodes of the transistor and says how it is sized.
- The [block](terms.md#block) `bias` from the library. It is a diode-connected transistor `ref` that carries the current `I_tail`. `tail` has the same gate node, length and width, so the two form a current mirror.
- The voltages that a source holds. `vdd` is at `VDD`, and the input `vinp` is at the common mode `CM_dc`.
- Two statements that must hold. `V(out)` is `V_out_dc`, because the feedback around the OTA holds the output there. The current of `in` is `tail.id*(1 + mir_err)/2`, and that defines the current error of the mirror, `mir_err`.
- Equations, such as `Av = gm_pair*Rout` and `GBW = Av*p_out`. In an equation, `in.gm` is the gm of the transistor `in`.
- Requirements, such as `Av >= Av_target`. A [critical](terms.md#critical-check) requirement decides the verdict, and an [advisory](terms.md#advisory-requirement) one does not. The tool adds the physical limits of each transistor, for example that it works in saturation.

**The design.** It holds the numbers. Some are targets and conditions of the application, such as `VDD` at 1.8 V and `GBW_target` at 8 MHz. The others are [choices](terms.md#choice) of the designer. Here these are `I_tail` at 20 µA, a gm/ID for `in`, `ldr` and `bias.ref`, and three lengths. One sheet can have many designs.

The process corners and temperatures are in neither file. They come from the tables that you load, so a design works with any set of corners.

## The check before the calculation

Before it calculates anything, the tool checks that the sheet and the design describe exactly one design. You can do this check by counting. The OTA has six transistors with `bias.ref`, and each one takes two statements. The supply, the input source and the current source in `bias` take one each. The node `vinn` takes one, because only a gate connects to it. That makes 16 statements:

- six lengths, of which the design types three and shares each one between two transistors
- three typed gm/ID and three widths that are copied from another transistor
- the values `VDD`, `CM_dc` and `I_tail`
- the required voltage of `out`, which sets `vinn`

The statement on the current of `in` adds one more, and `mir_err` is the one unknown that it adds.

The tool does this check on the structure, without the numbers. It pairs each statement with the one unknown that it sets. This is a maximum matching, found with the Hopcroft–Karp algorithm. The Dulmage–Mendelsohn decomposition then shows where there are too many statements and where there are too few. Tarjan's algorithm finds the unknowns that depend on one another, and it gives the order of the calculation.

If you leave out the value of `L_in`, the tool withholds everything that reads it, and it says `L_in is left to set. Give it a value.`

If you also type the width of `in`, there is one statement too many. The result then lists the statements that you can choose from to remove one. In both cases the verdict is undetermined. [The check before the calculation](sheet-format.md#the-check-before-the-calculation) lists the problems.

The tool also compares the units of each equation, and a difference is a warning. [Units](sheet-format.md#units-unit) gives the rules.

## The order of the calculation

The tool calculates each quantity after everything that it reads. The order of the entries in the file changes nothing. On the OTA, the order is as follows:

1. **The bias.** `bias.ref` has a current, a length and a gm/ID. Its table gives a width of 1.17 µm and a V_GS of 0.605 V. That is the voltage of the node `vbn`, and `tail` copies the width.
2. **The mirror load.** `ldr` is diode-connected, so its gm/ID and its length give its V_GS of 0.544 V. The node `mir` is therefore at 1.256 V. `ld` has the same V_GS and width, but its V_DS is 0.9 V. The table then gives the ratio of the two currents, 1.058.
3. **The tail node.** The voltage `V(tail)` has no formula, so the tool searches for it. The next section describes the search. The result is 0.457 V.
4. **The currents.** At that voltage, `tail` carries 19.3 µA and not 20 µA, because its V_DS is lower than the one of `bias.ref`. Kirchhoff's current law and the ratio of the mirror divide this current. `in` carries 9.93 µA and `inr` carries 9.39 µA, so `mir_err` is 0.028.
5. **The widths.** `in` has its current, its length and its gm/ID, and its table gives a width of 4.88 µm. `inr` copies it. `ldr` and `ld` are 1.80 µm wide.
6. **The other input.** The V_GS of `in` puts `vinn` at 1.106 V. That is 5.9 mV above `vinp`, which is the systematic offset.
7. **The equations and the requirements.** The gain is 58.5, the GBW is 12.5 MHz and the largest offset is 18.7 mV.

The OTA has no part without a current. In a track-and-hold, the closed switch has only a capacitor behind it, so no current flows and `V(out)` equals `V(in)`. Before the calculation, the tool goes through the connections once and finds each resistor and each transistor of this kind. It then reads such a switch from its table at a V_DS of 0 V. If you type its on-resistance, the table gives its width there. If the gate voltage turns a switch off, nothing gives `V(out)`, and the tool asks you for it. [Switches](sheet-format.md#switches) gives the rules.

[How a node gets its voltage](sheet-format.md#how-a-node-gets-its-voltage) and [How a device gets its current](sheet-format.md#how-a-device-gets-its-current) give the rules.

At the end, the tool adds up the currents at each node and reads every required statement again. If a statement does not hold at the values that were found, the verdict is undetermined.

## The search for a node voltage

The voltage of the tail node depends on itself. It sets the V_DS of `tail`, and so the current that the pair has to carry. It also sets the V_GS, V_DS and V_SB of `inr`, and so the current that `inr` can carry. This current must equal the part of the tail current that `inr` gets.

The tool finds the voltage by narrowing its range. Over a part of the range, the tables give the smallest and the largest value of each current, and how fast it changes. The tool removes each part in which the two currents can't balance, and it divides what is left. It ends when only the solutions are left. Then it calculates the sheet at each solution, and the currents must balance there to 1e-6.

The circuit gives the range of the search. The tail node is between `gnd` and `out`, so the search covers 0 V to 0.9 V. You type no range for it. If you do, the tool searches your range first, and that chooses between several solutions. [The range a node voltage is searched in](sheet-format.md#the-range-a-node-voltage-is-searched-in) gives the rules.

A search can end in three ways:

- **It finds the value.** One solution is left, or several. The tool then has all of them.
- **It proves that no value exists.** Nothing is left, also with the [error of the tables](#error-of-a-table-read). The design then has no operating point. Sometimes a part is left, but a transistor is outside its stated region in all of it. The design is then non-compliant, because the circuit can still settle there.
- **It finds nothing and proves nothing.** The verdict is undetermined, and the result gives the reason. For example, a part of the range can ask a transistor for a voltage beyond its table.

Known currents alone can also prove that the design has no operating point. For example, you type 20 µA for one side of a pair and 10 µA for its tail source. The other side would then need −10 µA, and no search is necessary.

A length or a gm/ID is searched over its table. A current, a ratio or a resistance is searched over the range that you give. [Other searches](sheet-format.md#other-searches) gives the rules.

Two values can meet the same target, for example a small and a large width that give the same bandwidth. The tool then calculates the sheet with each of them, at every corner that you check. Among those that pass everywhere, it takes the one with the smallest supply current times gate area. A note names the other one. The sheet fails only if each of them fails. [Several values that meet a target](sheet-format.md#several-values-that-meet-a-target) gives the rules.

## Values that depend on each other

On the OTA, one voltage is enough at the design point, because the gm/ID of the load fixes the ratio of the mirror. In other circuits, several unknown values depend on one another, for example two node voltages and the width of a transistor. The tool then finds them together, with the same steps as one voltage.

It starts with a range for each value. A node voltage has the range that the circuit gives, and a width goes from 1 nm to 1 m if you type no range. Over these ranges, the tool writes each relation as a straight line, with the most that the relation can differ from it. The tables give both. A relation is, for example, that the currents at a node add up to zero, or that `M2.gm` is the value that you typed. The tool then repeats these steps:

1. It removes each part of a range in which a relation can't hold.
2. It adds up all the lines. The sum can show that the relations contradict one another in these ranges. If not, it shows a place to try a solution.
3. If a wide range is left, it cuts the range in two, and goes on with both halves.

The lines get closer to the tables as the ranges get narrower. At 200 mV a line says little, and at 50 mV it is good to 1 or 2 %. What is left at the end is every solution within the ranges and the tables, so no start decides which one the tool finds. If nothing is left, also with the [error of the tables](#error-of-a-table-read), the design has no operating point. If only that error leaves something, the verdict is borderline.

The tool stops after a fixed number of readings of the tables. If it has no answer then, the verdict is undetermined, and this never proves that the design has no operating point.

A designer separates such values with a simplification, for example with no channel-length modulation. If a design declares one, the tool also solves the simplified circuit and reports it apart. If the search for all values together stops without an answer, the tool searches for the values in turn, from the solution of the simplified circuit. If the tool finds no operating point of the full circuit and has no proof, a proof on the simplified circuit makes the verdict no operating point. The result says so. [A declared simplification](sheet-format.md#a-declared-simplification-simplifications) gives the rules.

**Known sizes.** At a corner or at an end of the operating range, all widths and lengths are known, so only the node voltages are left to find. On the OTA, these are `V(tail)` and `V(mir)`. The tool finds them with the same steps. Each one starts with the full range that the sources allow. The relations are the balances of the currents at the nodes, and the tables give the smallest and the largest current of each transistor over a part of the ranges. If these currents can't add up to zero at a node, the tool removes that part. What is left at the end is every operating point.

A latch can have three. The tool then shows the only one at which every transistor is in its region and every critical requirement holds, and it lists the others. If several pass, the verdict is undetermined until a requirement chooses one. If the tool found the sizes, it lists the other points of these sizes too. A point then passes only if each value that you typed holds there. [Several operating points](sheet-format.md#several-operating-points) gives the rules.

## Advantages over a starting guess

A circuit simulator and many solvers start from a guess and improve it. A search that narrows a range has these advantages:

- **Convergence.** A solver such as the Newton–Raphson method follows the local slope. A kink in the data or a device that leaves saturation can make it jump, cycle or stall. The limits of a table over a range hold with a kink too, so the search only divides that range further.
- **Proof.** A solver that fails cannot tell a bad guess from a circuit with no solution. If each part of the range is removed, this proves that none exists.
- **Corners and processes.** A guess that works at the typical corner can fail at a slow one. The range of a node voltage comes from the circuit, so you change nothing.
- **Repeatability.** The sheet, the design and the tables alone decide the result. Each value of a sweep is calculated from them, and never from the result at the value before.
- **Wrong operating points.** A solver can report the zero-current state of a self-biased reference without a warning. Here, each transistor that is not diode-connected must be in the region that the sheet states. That is saturation by default.

The point on proof holds for a node voltage and for values that depend on each other. If a gm/ID, a current, a ratio or a resistance depends on no other unknown, the tool searches for it in another way. That search needs a balance that changes sign, and without one the verdict is undetermined. A length is tried at each stored one, which proves nothing about the lengths between them.

## Verdicts

Each requirement is satisfied, fails, or gives no number because a value that it reads is missing. All critical requirements of the OTA are satisfied at the design point.

The tool then keeps every W and L, and it calculates the circuit again at other conditions. The OTA has an operating range for its input common mode, from `CM_lo` at 1 V to `CM_hi` at 1.35 V. At these two ends, `V(tail)` is 0.381 V and 0.646 V. The tool checks every requirement there, and all critical ones are satisfied. One advisory requirement fails at 1.35 V, because the pair has less than 0.1 V of headroom. The result names it, and the design is still compliant at the typical corner.

You can also select corners. This design passes at the slow corner at −40 °C. At the fast corner at 125 °C and a common mode of 1.35 V, `in` leaves saturation. Its V_DS is 189 mV and its V_DSAT is 203 mV. The verdict over the three corners is therefore non-compliant, and the result names the corner, the range end and the transistor.

The verdict of the design follows the worst point. A design without an operating point at the design point reads so. If it has none only at a corner, it is non-compliant, because the circuit works at the design point. A verdict is about these values, so other values can still meet the targets. [Verdicts](sheet-format.md#verdicts) gives the meaning of each one.

## Design choices and sweeps

An evaluation never changes a choice. Separate calculations try other values of one, and only when you ask for it:

- **A [sweep](terms.md#sweep)** calculates a complete design at each value of a choice.
- **The [feasible range](terms.md#feasible-range) of a choice** is how far it can go before a critical requirement fails. The tail current of this design can go down to 12.9 µA. Below that, the GBW is too low at the common mode of 1 V. At the other side, it can go to 200 µA, the end of its typed range.
- **[Works over](terms.md#works-over)** is how far a value from outside the circuit can go with every W and L fixed. This OTA works with a supply from 1.35 V to 2.53 V. Below that, `inr` leaves saturation, and above it, the offset is too large.
- **A length found from the requirements** is the shortest or the longest stored length at which every critical requirement holds. For `L_ld`, the shortest one is 0.5 µm, because the offset is too large at the next stored length, 0.18 µm.

These calculations try some values in the range and not all of them. So they can miss a short stretch where a requirement fails. [Sweeps](sheet-format.md#sweeps) and [A length found from the requirements](sheet-format.md#a-length-found-from-the-requirements) give the rules.

## Warnings when a table lacks a column

Each derived quantity has one definition, in `src/namespace.ts`. Some definitions read a column that a table may not have. The tool then uses the next-best form, called a [fallback](terms.md#fallback), and the result says so. For example, the input-referred thermal noise reads the stored drain noise `sth`. Without `sth`, the tool uses γ = 1.0. The warning names the quantity, the missing column and the form that was used.

## Error of a table read

A transistor usually sits between the stored points of its table, so each number can be off by a small amount. The tool estimates this [table error](terms.md#table-error) from the table alone. The estimate never changes a number. The gain of 58.5 has an error of 7.2 here. Most of it comes from `ldr` and `ld`, because their length of 0.7 µm lies between the stored 0.5 µm and 1 µm.

The error can change a verdict. With an offset limit of 18.6 mV, the calculated 18.7 mV misses by 0.1 mV. The error of the offset is 5.3 mV, so the table cannot tell this miss from a pass. The verdict is then borderline, and the result says what to simulate. A requirement that passes by less than its error still passes, and the app marks it. [Table error](sheet-format.md#table-error) gives the method.

Some tables give one gm/ID at several gate voltages. The tool then calculates the sheet with each of these transistors, and the goal of the sheet decides between those that pass at every checked point. A row under the transistor shows the other one. Near the largest gm/ID of a table, gm/ID hardly sets the width. The warning there tells how much the width changes for 1 % more gm/ID.
