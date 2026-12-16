# How the engine works

This page follows one evaluation of a design sheet from start to end. It is for an analog designer who knows gm/ID design. The running example is the five-transistor OTA in `sheets/otas/five-transistor-ota.json`, and the names in code font are its real names. [docs/sheet-format.md](sheet-format.md) gives the full rules, and each section below links to the part that it summarizes.

## What goes in

An evaluation reads two kinds of input. The first kind is the device tables. A simulator writes them once for each process, corner and temperature. Each table holds `id`, `gm`, `gds`, the capacitances and the noise of one transistor. It holds them across a grid of L, `vgs`, `vds` and `vsb`. The engine reads device behaviour from these tables and from no other source.

The second kind is the sheet. The OTA sheet holds these parts:

- Parameters. A spec, such as `VDD`, `CL`, `Av_target` and `GBW_target`, is a value that the application sets. A design choice, such as `I_tail`, `gm_id_in`, `L_in` and `L_ld`, is a value that you choose.
- Blocks. Each transistor is a block. The blocks are the tail device `tail`, the input pair `in` and `inr`, and the mirror load `ldr` and `ld`. A bias reference is included from the library by reference as `bias`. Each block states two sizing inputs and a length, for example a current and a gm/ID for `in`.
- Equations, such as `CM_in = V_tail + (in__vgs + inr__vgs)/2`, `Av = gm_pair*Rout` and `GBW = Av*p_out`. A name such as `in__vgs` is the `vgs` of block `in`, read from its table.
- Checks, such as `Av >= Av_target` and `vos <= vos_target`. A spec check or a physical check is a hard requirement. An advisory check is reported, but it does not change the verdict.
- The netlist. The sheet names the nodes of each transistor, holds `vdd` at `VDD` and `out` at `V_out_dc`, and draws the load capacitor between `out` and ground.
- The operating range. The OTA claims an input common-mode range from `CM_lo` to `CM_hi`, so the design is also checked at those two ends.

The process corners and temperatures are not in the sheet. They come from the tables that you load, so one sheet file works on any set of corners. A sheet can also declare a simplification, such as no channel-length modulation. The OTA declares none.

## The check before evaluation

Most relations on a sheet are explicit. Each one sets one unknown from values that are already known. An equation sets its value from the values that it reads. A device quantity comes from its table, at the bias point that its block states. These relations run forward, in an order that the sheet fixes.

A few unknowns cannot be written that way, because they depend on themselves through the tables. On the OTA, `V_tail` is the voltage of the tail node. The input common mode is `V_tail` plus the `vgs` of the pair. The table gives that `vgs` at the `vsb` of the pair, and `vsb` is `V_tail` itself, because of the body effect. No explicit formula gives `V_tail`. The sheet therefore marks `V_tail` as solved, and it states the relation `CM_in = CM_dc` that `V_tail` must satisfy. The sheet format calls this a design constraint. The OTA has a second solved value, `mir_err`, the share of the tail current that the output side carries. Its relation is Kirchhoff's current law at the output node: `in__id = ld__id`.

Before the engine evaluates anything, it reads the structure of the sheet, with no numbers. It pairs each relation with the one unknown that the relation sets. It then finds the parts of the sheet with too many relations for their unknowns, and the parts with too few. It groups the solved values that depend on each other. It then orders the groups, so that each group comes after the groups that it reads. The methods are standard. The pairing is a maximum matching, found with the Hopcroft–Karp algorithm. The split into over-determined, under-determined and well-determined parts is the Dulmage–Mendelsohn decomposition. The ordered groups are the strongly connected components that Tarjan's algorithm finds.

The analysis reads a device one quantity at a time, not as a whole. Take a transistor sized by its gm/ID. Its `vgs` depends on its gm/ID, its length and its bias, but not on its current or its width. On the OTA, this finding is what puts `V_tail` and `mir_err` in one group of two. Each one reads the other through the currents that the tail node lets through.

The check also finds a name that nothing defines and equations that define each other in a loop. It also finds a node voltage that the sheet states twice. If it finds a problem, the engine withholds every value that the problem touches, and every value that reads one of them. It still evaluates and shows everything else. The verdict is then undetermined, and the result names the problem and its fix. [The structure gate](sheet-format.md#the-structure-gate) lists each problem.

## Evaluation in order

One evaluation of the sheet runs in a fixed order. It gives each parameter its value and evaluates the blocks in document order. It then sizes each device from its table. Last, it evaluates the equations in document order and then the checks. A block can read only the blocks before it, so this order never loops.

A solved value is found around this forward evaluation. The engine gives the solved value a trial value, runs the whole evaluation, and reads its relation. It repeats this as a bracketed search, which narrows an interval that contains the root. The search never starts from a guess. It starts from the two ends of a range, so the same inputs always give the same root.

The range comes from one of two places. If the solved value is a node voltage, the netlist gives it a physical range. On the OTA, the tail node lies between ground and the nodes above it, so its search covers that span. For any other solved value, such as a current, a ratio or a resistance, you give the range. It is the `min` and `max` of the parameter. A length can leave out its range, because its table gives one.

If you type a range for a node voltage, the engine searches your range first. This picks the root that you intend when there are several. If your range holds no root, the search continues across the whole range that the netlist allows. A root found outside your range is used, and the result says where it landed. [The range a node voltage is searched in](sheet-format.md#the-range-a-node-voltage-is-searched-in) gives the rules.

A search can end in three ways, and each one says something different:

- The relation changes sign across the range. A root exists there, and the search closes on it to one part in a million of the range. This is the normal case.
- The relation keeps one sign across the whole physical range of a node voltage. The engine also shows that the relation moves one way across that range. Then no root exists, and the search reports "no solution (proved)". The engine shows the direction by following the relation back to the unknown, rule by rule. It uses the direction of each expression and checks in the table that each device quantity moves one way.
- The relation keeps one sign, but the engine cannot show that it moves one way, or the range is one that you typed. Then the search found no root and proved nothing. The result is undetermined, and it gives the reason.

After the last search, the engine reads every relation again, at the values where the searches landed. If one no longer holds, the order of the searches missed a dependency. The value is then not found, and the verdict is undetermined, never feasible.

When the evaluation is complete, the engine checks it against the netlist. It sums the currents at each node and compares the voltages around each loop. This check reads the finished design and never changes it.

## Values that depend on each other

Two solved values that depend on each other are found as one pair, with a search inside a search. On the OTA, `V_tail` is the outer member, because the engine puts a node voltage outside. At each trial value of `V_tail`, a second bracketed search finds `mir_err`. The engine then reads the relation of `V_tail` at the point where `mir_err` landed. If that order finds nothing, the engine searches the pair once more with the roles swapped.

A pair can prove that no solution exists, but only when both members have a physical range. The engine reads the outer relation at the four corners of the two ranges. It must show that the relation moves one way with the inner member solved. On the OTA, `mir_err` is a ratio with no physical range, so a failure of this pair is never a proof. [A pair found by a search inside a search](sheet-format.md#a-pair-found-by-a-search-inside-a-search) shows the message that the OTA then gives.

Three or more solved values that depend on each other are settled by sweeps. Each sweep searches every member in turn, with the others at their current values, and every member starts at the middle of its range. The number of sweeps is fixed before the solve starts, six by default. A group that still moves after the last sweep is reported as not settled. A group that does not settle never proves that no design exists. For example, the tail node, the output split and the cascode node of the cascode-compensated two-stage OTA form one group of three.

A sheet can declare a simplification that a designer makes by hand, such as no channel-length modulation. The engine then also solves the sheet on that simplified circuit, and it reports that result apart. It then solves the full circuit, and each search of a group starts from the simplified values where they are valid. The verdict is always about the full circuit. A proof on the simplified circuit does not decide the verdict. If a group does not settle, the result names each simplification that would separate it, but the engine applies none. [A declared simplification](sheet-format.md#a-declared-simplification-simplifications) gives the details.

## Design choices and sweeps

Each transistor has two degrees of freedom after the netlist and the tables. You set each one as a typed value, a tie to another device, or an equation. On the OTA, `gm_id_in`, `L_in` and the tail current set the input pair, and the pair's width follows from the table.

The engine never solves for a design choice. A routine outside the engine can explore one, but only when you ask for it. A sweep gives the choice a trial value, and the engine evaluates one complete design at each value. The topology picker searches choice values in the same way. Every sample is solved from its stated ranges alone, and never from the answer at the sample next to it. A root that the previous sample found therefore cannot steer the next one. [Sweeps](sheet-format.md#sweeps) describes the one-choice and two-choice sweeps.

## Checks and verdicts

Each check gives one of three answers. It holds, it fails, or it cannot be evaluated because a value that it reads is missing. The checks combine by three-valued logic into one of four verdicts, by the first of these rules that applies:

1. A search proved that no solution exists. The verdict is infeasible.
2. A hard requirement fails. The verdict is non-compliant, whatever else is still unknown.
3. Every device is sized, every search landed and every hard requirement holds. The verdict is feasible.
4. Anything else is undetermined, and the result lists each item that failed and why.

An advisory check that fails is shown as failed, but it does not change the verdict. Sometimes a run holds a solved value at a given value instead of searching for it. The verdict is then undetermined, because the point evaluated is not a solution of the sheet.

The engine then checks the same design at each other condition. It sizes the OTA once, at the nominal corner. It then holds every W and L fixed. At each other loaded corner and temperature, and at each end of the operating range, it finds the bias point again. On the OTA, the range ends set `CM_dc` to `CM_lo` and then to `CM_hi`, and the searches for `V_tail` and `mir_err` run again. Each of these points gets its own verdict by the same rules. The four verdicts of a held design are compliant, non-compliant, no operating point and undetermined. The result gives the worst-case margin of each spec and the point where it occurs. A failure at one corner never changes the feasibility verdict at the nominal corner. [Two questions: feasibility, and compliance](sheet-format.md#two-questions-feasibility-and-compliance) gives the rules.

## Warnings when a table lacks a column

Each derived quantity has one definition, in `src/namespace.ts`. Some definitions read a column that a table may not have. The definition then names the next-best form, and the result says that the engine used it. For example, the input-referred thermal noise reads the stored drain noise `sth` when the table has it. Without `sth`, it uses γ = 1.0. Without `gmb`, it leaves out the body-effect term. A table that states no temperature is read at 27 °C. The device report, the sheet result and the panel all name the quantity, the missing column and the form used.

## What is not built yet

Two features are not built yet. One is a design choice given as a range with a preferred end, where the engine shows the window that all requirements allow. The other is a search of the open choices for the best value of a target, with a proved upper limit on that value.
