# Evaluation of a design sheet

This page follows one evaluation of a design sheet from start to end. It is for an analog designer who knows gm/ID design. The running example is the five-transistor OTA in `sheets/otas/five-transistor-ota.json`, and the names in code font are its real names. [docs/sheet-format.md](sheet-format.md) gives the full rules, and each section below links to the part that it summarizes.

## Inputs

An evaluation reads two kinds of input. The first kind is the device tables. A simulator writes them once for each process, corner and temperature. Each table holds the DC behaviour of one transistor across a grid of L, `vgs`, `vds` and `vsb`. It always holds `id` and `gm`, and it usually holds `gds`, the capacitances and the noise too. Between two stored points, a table is read along a smooth curve. Device behaviour comes from these tables and from no other source.

The second kind is the sheet. The OTA sheet holds these parts:

- Parameters. A [spec parameter](terms.md#spec-parameter), such as `VDD`, `CL`, `Av_target` and `GBW_target`, is a value that the application sets. A [choice](terms.md#choice), such as `I_tail`, `gm_id_in`, `L_in` and `L_ld`, is a value that the designer chooses.
- Blocks. A [block](terms.md#block) is a building block, a smaller sheet inside this one. On the OTA, each transistor is a block. The tail device is `tail`, the input pair is `in` and `inr`, and the mirror load is `ldr` and `ld`. The bias reference `bias` comes from the library. It is a diode-connected transistor that carries `I_tail`, and `tail` copies its width and its gate voltage, so the two form a current mirror.
- Device sizing inputs. Each transistor block states its length and two more quantities that size it. For example, `in` states its current and its gm/ID, and its width then follows from the table.
- Equations, such as `CM_in = V_tail + (in__vgs + inr__vgs)/2`, `Av = gm_pair*Rout` and `GBW = Av*p_out`. A name such as `in__vgs` is the `vgs` of block `in`, read from its table.
- Checks, such as `Av >= Av_target` and `vos_max <= vos_target`. A [requirement](terms.md#requirement) is a target of the application, and the designer marks it as critical or [advisory](terms.md#advisory-requirement). A [physical check](terms.md#physical-check) is a limit that must hold for the design to be possible. Critical requirements and physical checks are the [critical checks](terms.md#critical-check), and they decide the verdict. An advisory requirement never does. The tool adds up to two physical checks for each transistor. The first one requires that the transistor operates in saturation. A sheet can state triode for a transistor, or no region at all. A diode-connected transistor has no such check, because its drain is its gate. The second one requires that the transistor is wide enough for the process to draw. It applies where the table states the [smallest width](terms.md#smallest-width), in every region and also to a diode-connected transistor.
- The netlist, which is also called the [wiring](terms.md#wiring). The sheet names the nodes of each transistor. It states two [imposed voltages](terms.md#imposed-voltage), `VDD` at the node `vdd` and `V_out_dc` at the node `out`. It has one component, the load capacitor between `out` and ground.
- The operating range, which the sheet gives as [operating axes](terms.md#operating-axes). The OTA has one axis, its input common mode from `CM_lo` to `CM_hi`, so the design is also checked at those two ends.

The process corners and temperatures are not in the sheet. They come from the loaded tables, so one sheet file works on any set of corners. A sheet can also declare a [simplification](terms.md#simplification), such as no channel-length modulation. The OTA declares none.

## The check before evaluation

Most relations on a sheet are explicit. Each one sets one unknown from values that are already known. An equation sets its value from the values that it reads. A device quantity comes from its table, at the bias point that its block states.

A few unknowns have no explicit formula. On the OTA, `V_tail` is the voltage of the tail node. The spec gives the input common mode `CM_dc`, and the common mode is `V_tail` plus the `vgs` of the pair. The table gives that `vgs` at the bias point of the pair. That bias point depends on `V_tail` itself, because `V_tail` sets the `vsb` of the pair and also its `vds`. So `V_tail` is on both sides of its equation. The sheet marks `V_tail` as [solved](terms.md#solved-parameter), and it states the relation `CM_in = CM_dc` that `V_tail` must satisfy. The sheet format calls this a [design constraint](terms.md#design-constraint).

The OTA has a second solved value, `mir_err`. It is the fractional imbalance of the tail current between the two sides of the pair, so `in` carries `tail__id*(1 + mir_err)/2`. Its relation is `in__id = ld__id`, which says that the ideal source at `out` carries no current.

Before the tool evaluates anything, it reads the structure of the sheet, with no numbers. It pairs each relation with the one unknown that the relation sets. It then finds the parts of the sheet with too many relations for their unknowns, and the parts with too few. It groups the solved values that depend on each other. It then orders the groups, so that each group comes after the groups that it reads.

These are standard methods. The pairing is a maximum matching, found with the Hopcroft–Karp algorithm. The split into over-determined, under-determined and well-determined parts is the Dulmage–Mendelsohn decomposition. The ordered groups are the strongly connected components that Tarjan's algorithm finds.

The analysis reads a device one quantity at a time, not as a whole. Take a transistor sized by its gm/ID. Its `vgs` depends on its gm/ID, its length and its bias, but not on its current or its width. This finer reading keeps apart two unknowns that only appear to depend on each other. On the OTA, the loads `ld` and `ldr` divide the tail current, and their bias points do not depend on `V_tail`. So `mir_err` does not depend on `V_tail`, and `V_tail` is searched alone. In a corner check the widths are fixed, so the `vgs` of the pair depends on its current. `V_tail` and `mir_err` then form one group of two.

The check also finds a name that nothing defines and equations that define each other in a loop. It also finds a name that is declared twice, and a node voltage that the sheet states twice. If it finds a problem, the tool [withholds](terms.md#withheld) every value that the problem touches, and every value that reads one of them. It still evaluates and shows everything else. The verdict is then undetermined, unless a critical check that the problem does not touch fails. The result names the problem and its fix. [The structure gate](sheet-format.md#the-structure-gate) lists each problem.

The tool also compares the units of each expression. For example, an equation for a pole in S that is declared in Hz gives a warning. The warning changes no value and no verdict. [Units](sheet-format.md#units-unit) gives the rules.

## Evaluation in order

The tool calculates each quantity after everything that it reads. A quantity is a parameter, an equation or a quantity of a transistor, on the sheet or in one of its blocks. The order of the entries in the file changes no result. For example, `GBW` reads `Av`, so `Av` comes first wherever the file lists it. The checks come last.

Each node of the netlist has one voltage, and each transistor is read from its table at the voltages of its nodes. On the OTA, the sheet imposes the voltage of `out`, and `V_tail` gives the voltage of the tail node. The `vds` of `in` is the difference between the two. The gate-source voltage of `ldr` puts the node `mir` below `vdd`, and that gives the `vds` of `inr`. [How a node gets its voltage](sheet-format.md#how-a-node-gets-its-voltage) gives the rules.

Kirchhoff's current law gives each current that the other currents of a node decide. The matched widths decide how a current divides. On the OTA, `ld` and `ldr` have one width, so their currents have the ratio of their current densities. The table gives these at the bias point of each one. So `in` gets its part of the tail current. The tail node then gives `inr` the rest, and the node `mir` gives `ldr` the current of `inr`. The sheet also states the currents of `in`, `inr` and `ldr`. These statements repeat the law, so the tool only compares them with it. [How a device gets its current](sheet-format.md#how-a-device-gets-its-current) gives the rules.

The tool finds each solved value with a bracketed search around this evaluation. It gives the solved value a trial value, calculates again everything that depends on it, and reads the relation. It repeats this and narrows an interval that contains the root. The search never starts from a guess, because a guess is not a design decision. It says nothing about the circuit, but it can change the result. The search starts from the two ends of a range, so the same sheet always gives the same root.

Some solved values need no search. If nothing in the relation depends on the solved value, the relation says what the value equals, and the tool calculates it. A solved value can also have a relation that only repeats Kirchhoff's current law. The tool then calculates the value from the current that the sheet states with it. On the OTA, `mir_err` follows in this way from the current of `in`.

Where several solved values depend on each other, the tool calculates a value that stands alone on one side of its relation from the others. For example, the output of an LDO follows from its divider, as in `V_out = 1.67*(V_x + in__vgs)`. The tool then calculates `V_out` at each trial value of `V_x`. Where two such values read each other, the tool searches both.

The range of a search comes from one of two places. If the solved value is a node voltage, the netlist gives it a [physical range](terms.md#physical-range). The tail node lies between ground and the nodes above it. When a neighbour is itself a solved node, its range bounds this one, so the tool reads the ranges again until none widens. It does this at most 2n + 3 times for the n solved values of the top sheet. For any other solved value, such as a current, a ratio or a resistance, the designer gives the [search range](terms.md#search-range). It is the `min` and `max` of the parameter. A length can leave out its range, because its table gives one.

If the sheet has a typed range for a node voltage, that range is searched first. This picks the intended root when there are several. The OTA types 0.15 V to 0.8 V for `V_tail`. If the typed range holds no root, the search continues across the whole range that the netlist allows. A root found outside the typed range is used, and the result says where it landed. The range that the netlist allows can hold several roots. The tool first looks for the one where each transistor is in the region that the sheet states. If there is none, it takes the lowest of the others that it finds. A node voltage therefore needs no typed range. [The range a node voltage is searched in](sheet-format.md#the-range-a-node-voltage-is-searched-in) gives the rules.

At an end of the range, the relation can give no number, for example because a transistor has no headroom there. The search then halves its way in from that end, and it stops as soon as the relation changes sign between two points. [An end that gives no number](sheet-format.md#an-end-that-gives-no-number) gives the rules.

A search can end in three ways, and each one says something different:

- The relation changes sign across the range. A root exists there, and the search closes on it. This is the normal case. If the relation jumps inside the bracket, or a stretch of it cannot be evaluated, the result says so instead.
- The search finds no root across the whole physical range of a node voltage, and the tool shows that none exists. The search then reports "no solution (proved)". To show this, the tool divides the range into parts. For each part it calculates the least and the greatest value of the relation, and of its slope. A part holds no root where the relation stays on one side of zero, or where it moves one way and has the same sign at both ends. A part where a transistor is outside its stated region holds no design either. In a corner check the sizes are fixed, and the tool then shows from Kirchhoff's current law at all nodes together that the relation moves one way.
- The search finds no root, but the tool cannot show that none exists, or the range is a typed one. Then the search proved nothing. The result is undetermined, and it gives the reason. For example, a part of the range can ask a transistor for voltages beyond its table. Another example is an ideal current source from the tail node to ground. It can take that node below ground, where the tool does not search.

## Values that depend on each other

Two solved values that depend on each other are found as one pair, with a search inside a search. An example is `V_tail` and `mir_err` in a corner check of the OTA. There, `V_tail` is the outer member, because a node voltage goes outside. At each trial value of `V_tail`, a second bracketed search finds `mir_err`. The relation of `V_tail` is then read at the point where `mir_err` landed. If that order finds nothing, the pair is searched once more with the roles swapped.

A pair can prove that no solution exists only when both members have a physical range. A ratio has none, so a pair with a ratio such as `mir_err` is never a proof. In a corner check, this holds for every pair. [A pair found by a search inside a search](sheet-format.md#a-pair-found-by-a-search-inside-a-search) gives the conditions.

Three or more solved values that depend on each other are settled with sweeps. Each sweep searches every member in turn, with the others at their current values. Every member starts at the middle of its range. A sheet can declare a simplification, and the members then start at the solution of the [simplified circuit](terms.md#simplified-circuit). This needs a solution at which the full circuit can be calculated. No member starts at a stored value. The number of sweeps has a limit, which is 20 by default. A group that settles is checked as one simultaneous answer. If the group still moves after the last sweep, the result says that it did not settle, and the verdict is undetermined. The result is the same if the moves grow until a member has no root beside the others. A group that does not settle never proves that no design exists. Where a group has more than one solution, the start decides which one is found. For example, in a corner check of the cascode-compensated two-stage OTA, the tail node, the output split and the two cascode nodes form one group of four.

A sheet can declare a simplification that a designer makes by hand, such as no channel-length modulation. The tool then also solves the sheet on that simplified circuit, and it reports that result apart. This simplification can separate a group, because the drain voltages no longer change the currents. For example, a resistor from a cascode node of the telescopic OTA to ground takes a current that is no fixed part of the tail current. The tail node and the two cascode nodes on that side then form one group. On the simplified circuit, each of the three has a search of its own. The tool then solves the full circuit. In a group, each search still brackets its own range. The verdict is always about the full circuit, and a proof on the simplified circuit does not decide it. If a group does not settle, the result names each simplification that would separate it, but the tool applies none. [A declared simplification](sheet-format.md#a-declared-simplification-simplifications) gives the details.

After the last search, the tool reads every relation again, at the values where the searches landed. If one no longer holds, the order of the searches missed a dependency. The value is then not found, and the verdict is undetermined, never feasible.

Last, the tool checks the finished design against the netlist. It sums the currents at each node. It compares each current that repeats Kirchhoff's current law with the current that the law gives. It also compares each voltage that the sheet states with the voltages of its two nodes. This check reads the design and never changes it. A difference is a warning, and it changes no verdict. If all currents at a node flow into it, or all flow out of it, no value can balance the node. The verdict is then undetermined, and the result names the node.

## Problems of a starting guess

A circuit simulator and many solvers start from a guess and improve it. A bracketed search avoids these problems of a guess:

- **Convergence.** A solver that starts from a guess, such as the Newton-Raphson method in SPICE, follows the local slope. A kink in the table data or a device that leaves saturation can make it jump, cycle or stall. A bracketed search needs only a continuous relation and a sign change between the bounds.
- **Proof.** A failed solve cannot tell a bad guess from a circuit with no solution. A bracketed search finds the root, proves that none exists, or gives the reason why the result is undetermined.
- **Corners and processes.** A guess that works at the typical corner can fail at a slow corner, at a supply limit or in another process. The bracket of a node voltage comes from the circuit, and the bracket of a length comes from the table. Neither needs a change. For a current, a ratio or a resistance, the designer gives the range.
- **Traceability.** A guess is not a design decision, but it can change the result. Here, the sheet and the tables alone decide the result.
- **Repeatability.** A solver that starts from its previous answer can give different results in a sweep up and a sweep down. Here, each sample is solved from the sheet alone.
- **Wrong operating points.** A solver can report the zero-current state of a self-biased reference with no warning. Here, each transistor that is not diode-connected must stay in saturation, unless the sheet states a different region. A node voltage is accepted only between its neighbouring nodes, and the range typed in the sheet is searched first.

The last two effects are minor. They remain here only where a circuit has two valid states, such as a latch.

The points on convergence and proof hold for one unknown, or for two that depend on each other. Three or more unknowns that depend on one another are settled with sweeps, so the start can decide which solution is found.

## Checks and verdicts

Each check gives one of three answers. It is satisfied, it fails, or it cannot be evaluated because a value that it reads is missing. At the design point, the checks combine by three-valued logic into one of four [verdicts](terms.md#verdict). These rules apply in order, and the first rule that applies gives the verdict:

1. A script gave a value to a solved parameter, so no search ran for it. The result calls this an [imposed value](terms.md#imposed-value). The verdict is undetermined even when a critical check fails, because the values are not at a solved design.
2. A line of the sheet has a mistake, for example an equation reads a name that nothing defines, or the currents at a node do not balance. The verdict is undetermined even when a critical check fails, because the values are not those of the design in the sheet.
3. A search proved that no solution exists, and that search was not a member of a group. The verdict is infeasible. It is also infeasible where the known currents alone show that a value cannot be in its range. For example, one side of a differential pair needs 20 µA, and the range of the tail current ends at 10 µA. The verdict is the same where the tail current is typed at 10 µA, because the other side would then need −10 µA.
4. A critical check fails. The verdict is non-compliant, whatever else is still unknown.
5. Every device is sized, every search landed in the range that the designer accepts and every critical check is satisfied. The verdict is feasible, if each corner passes too.
6. In any other case, the verdict is undetermined. The result lists each item that failed and why.

The result names each advisory requirement that fails or that gives no number, beside the verdict.

The tool then checks the same hardware at each other condition. It sizes the OTA once, at the nominal corner. The result is a [sized design](terms.md#sized-design), with every W and L fixed. A [corner check](terms.md#corner-check) finds its bias point again at each other loaded corner and temperature, and at each end of the operating range. On the OTA, the range ends set `CM_dc` to `CM_lo` and then to `CM_hi`, and the searches for `V_tail` and `mir_err` run again. Every check is evaluated again at both ends, not only the saturation of the transistors. The gain can fall below its target while every transistor is still saturated.

The result also gives the [input range](terms.md#input-range) of the sized OTA. It is the lowest and the highest input common-mode voltage that keep every transistor in saturation. Each end names the transistor that sets it. The input range is a result and not a check, so it does not change the verdict. [Input range](sheet-format.md#input-range) gives the method.

Each corner check gives its own verdict by the same rules. The four verdicts of a corner check are compliant, non-compliant, no operating point and undetermined. The result gives the worst-case margin of each spec and the point where it occurs.

The verdict of the sheet follows the worst point: the design point, each end of the operating range, and each condition that the designer selects. If a critical check fails at one corner, the sheet is non-compliant, and the result names the corner. The sheet is also non-compliant when the sized design has no operating point at a corner. It is not infeasible then, because a design with other sizes can have an operating point there. If a corner has no answer and nothing fails, the sheet is undetermined. The sheet is feasible only when every point passes. [Two questions: feasibility, and compliance](sheet-format.md#two-questions-feasibility-and-compliance) gives the rules.

## Design choices and sweeps

After the netlist and the tables, a circuit has two [degrees of freedom](terms.md#degrees-of-freedom) for each transistor. On the OTA, these are the two sizing quantities of each block. Each degree of freedom is set by a typed value, a tie to another device or an equation. For example, `inr` takes the width of `in`, so the pair matches.

The spec sets the scale of the OTA, so no search looks for a width. For a given `CL`, the gain-bandwidth product `GBW` sets the `gm` of the pair. The slew rate `SR` sets the smallest tail current, so the gm/ID of the pair can be at most `4*pi*GBW/SR`. The noise target limits the `gm` of the load relative to the `gm` of the pair. The current and the gm/ID then give each width from the table.

An evaluation never solves for a design choice. A separate routine can explore one, but only when the designer asks for it. A [sweep](terms.md#sweep) gives the choice a trial value, and one complete design is evaluated at each value. The topology picker, which searches the library for an amplifier that meets a typed spec, varies choices in the same way. Each sample is solved from its stated ranges alone, and never from the answer at the sample next to it. So a root that one sample found cannot steer the next one. [Sweeps](sheet-format.md#sweeps) describes the sweeps.

The requirements of a sheet often limit a channel length on both sides. On the OTA, the gain needs a long enough load, and the saturation of the input pair needs a short enough one. A separate search can find such a length, and the designer says if the shortest or the longest is preferred. The search tries the lengths that the tables store, one after the other from the preferred end. It stops at the first length at which every critical check passes at every selected corner. Then it closes in between that length and the last one that failed. The result names the requirement that sets the length. It never claims that no shorter length passes, because a requirement can pass, fail and pass again along the length. If the search gets several lengths, it finds them one after the other, in the order that the designer gives. [A length found from the requirements](sheet-format.md#a-length-found-from-the-requirements-prefer) gives the rules.

The same search finds the [feasible range](terms.md#feasible-range) of a design choice. It starts at the present value and goes to both sides, until a critical requirement fails. For example, the tail current of an amplifier can go down to 23.2 µA, and below that the bandwidth fails. The result names the requirement that sets each end. The search tries some values in the range and not all, so it can miss a short stretch where a requirement fails. [The feasible range of a choice](sheet-format.md#the-feasible-range-of-a-choice) gives the rules.

In a sheet with a circuit, the same search finds how far each value from [outside the circuit](terms.md#outside-the-circuit) can go. It moves one supply, input, bias current or load, and every W and L stays fixed. For example, the 5T OTA with a supply of 1.8 V works down to 1.783 V, and below that the gain fails. The result names the requirement that sets each end. [Works over](terms.md#works-over) gives the rules.

## Warnings when a table lacks a column

Each derived quantity has one definition, in `src/namespace.ts`. Some definitions read a column that a table may not have. The definition then names the next-best form, called a [fallback](terms.md#fallback), and the result says that it was used. For example, the input-referred thermal noise reads the stored drain noise `sth` when the table has it. Without `sth`, the tool uses γ = 1.0. Without `gmb`, it leaves out the body-effect term. If a table states no temperature, the tool reads it at 27 °C. The sizing report of the device and the warnings of the sheet name the quantity, the missing column and the form used.

## Error of a table read

A transistor usually sits between the stored points of its table, so each number can be off by a small amount. The tool estimates this amount from the table alone, and it is called the [table error](terms.md#table-error). The app shows it beside a number where it is above 1 %. The estimate does not cover the node voltages and the delivered currents, and the app says so there. A check also has the mark when its margin is smaller than its error, because the table cannot decide such a check. The estimate never changes a number or a verdict. [Table error](sheet-format.md#table-error) gives the method.

Some tables give one gm/ID at several gate voltages. The tool then takes the gate voltage nearest strong inversion, and the transistor carries a warning. Near the largest gm/ID of a table, gm/ID hardly sets the width. The transistor then carries a warning that tells how much the width changes for 1 % more gm/ID.
