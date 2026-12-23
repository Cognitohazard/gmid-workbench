# How the engine works

This page follows one evaluation of a design sheet from start to end. It is for an analog designer who knows gm/ID design. The running example is the five-transistor OTA in `sheets/otas/five-transistor-ota.json`, and the names in code font are its real names. [docs/sheet-format.md](sheet-format.md) gives the full rules, and each section below links to the part that it summarizes.

## What goes in

An evaluation reads two kinds of input. The first kind is the device tables. A simulator writes them once for each process, corner and temperature. Each table holds the DC behaviour of one transistor across a grid of L, `vgs`, `vds` and `vsb`. It always holds `id` and `gm`, and it usually holds `gds`, the capacitances and the noise too. Between two stored points, the engine reads a table along a smooth curve. The engine reads device behaviour from these tables and from no other source.

The second kind is the sheet. The OTA sheet holds these parts:

- Parameters. A [spec parameter](terms.md#spec-parameter), such as `VDD`, `CL`, `Av_target` and `GBW_target`, is a value that the application sets. A [choice](terms.md#choice), such as `I_tail`, `gm_id_in`, `L_in` and `L_ld`, is a value that you choose.
- Blocks. A [block](terms.md#block) is a building block, a smaller sheet inside this one. On the OTA, each transistor is a block. The tail device is `tail`, the input pair is `in` and `inr`, and the mirror load is `ldr` and `ld`. The bias reference `bias` comes from the library. It is a diode-connected transistor that carries `I_tail`, and `tail` copies its width and its gate voltage, so the two form a current mirror.
- Device sizing inputs. Each transistor block states its length and two more quantities that size it. For example, `in` states its current and its gm/ID, and its width then follows from the table.
- Equations, such as `CM_in = V_tail + (in__vgs + inr__vgs)/2`, `Av = gm_pair*Rout` and `GBW = Av*p_out`. A name such as `in__vgs` is the `vgs` of block `in`, read from its table.
- Checks, such as `Av >= Av_target` and `vos <= vos_target`. A [requirement](terms.md#requirement) or a [physical check](terms.md#physical-check) is a [hard check](terms.md#hard-check), so the design must satisfy it. An [advisory check](terms.md#advisory-check) is reported, but it does not change the verdict. The engine adds one physical check for each transistor, which must operate in saturation. A sheet can state triode for a transistor, or no region at all.
- The netlist, which is also called the [wiring](terms.md#wiring). The sheet names the nodes of each transistor. It states two [imposed voltages](terms.md#imposed-voltage), `VDD` at the node `vdd` and `V_out_dc` at the node `out`. It has one component, the load capacitor between `out` and ground.
- The operating range, which the sheet gives as [operating axes](terms.md#operating-axes). The OTA has one axis, its input common mode from `CM_lo` to `CM_hi`, so the design is also checked at those two ends.

The process corners and temperatures are not in the sheet. They come from the tables that you load, so one sheet file works on any set of corners. A sheet can also declare a [simplification](terms.md#simplification), such as no channel-length modulation. The OTA declares none.

## The check before evaluation

Most relations on a sheet are explicit. Each one sets one unknown from values that are already known. An equation sets its value from the values that it reads. A device quantity comes from its table, at the bias point that its block states.

A few unknowns have no explicit formula. On the OTA, `V_tail` is the voltage of the tail node. The spec gives the input common mode `CM_dc`, and the common mode is `V_tail` plus the `vgs` of the pair. The table gives that `vgs` at the bias point of the pair. That bias point depends on `V_tail` itself, because `V_tail` sets the `vsb` of the pair and also its `vds`. So `V_tail` is on both sides of its equation. The sheet marks `V_tail` as [solved](terms.md#solved-parameter), and it states the relation `CM_in = CM_dc` that `V_tail` must satisfy. The sheet format calls this a [design constraint](terms.md#design-constraint).

The OTA has a second solved value, `mir_err`. It is the fractional imbalance of the tail current between the two sides of the pair, so `in` carries `tail__id*(1 + mir_err)/2`. Its relation is Kirchhoff's current law at the output node, `in__id = ld__id`.

Before the engine evaluates anything, it reads the structure of the sheet, with no numbers. It pairs each relation with the one unknown that the relation sets. It then finds the parts of the sheet with too many relations for their unknowns, and the parts with too few. It groups the solved values that depend on each other. It then orders the groups, so that each group comes after the groups that it reads.

These are standard methods. The pairing is a maximum matching, found with the Hopcroft–Karp algorithm. The split into over-determined, under-determined and well-determined parts is the Dulmage–Mendelsohn decomposition. The ordered groups are the strongly connected components that Tarjan's algorithm finds.

The analysis reads a device one quantity at a time, not as a whole. Take a transistor sized by its gm/ID. Its `vgs` depends on its gm/ID, its length and its bias, but not on its current or its width. This finer reading keeps apart two unknowns that only appear to depend on each other. On the OTA, `V_tail` and `mir_err` still form one group of two. `V_tail` sets the drain voltages of the pair, and through channel-length modulation these change the currents that `mir_err` must balance.

The check also finds a name that nothing defines and equations that define each other in a loop. It also finds a node voltage that the sheet states twice. If it finds a problem, the engine [withholds](terms.md#withheld) every value that the problem touches, and every value that reads one of them. It still evaluates and shows everything else. The verdict is then undetermined, and the result names the problem and its fix. [The structure gate](sheet-format.md#the-structure-gate) lists each problem.

## Evaluation in order

One evaluation of the sheet runs in a fixed order. It gives each parameter its value, and it evaluates the blocks in document order. Each block sizes its own transistor from its table as it is evaluated. Then the sheet evaluates its equations in document order, and last its checks. A block can read only the blocks before it, so this order never loops.

The engine finds each solved value with a bracketed search around this evaluation. It gives the solved value a trial value, runs the whole evaluation, and reads the relation. It repeats this and narrows an interval that contains the root. The search never starts from a guess, because a guess is not a design decision. It says nothing about the circuit, but it can change the result. The search starts from the two ends of a range, so the same sheet always gives the same root.

The range comes from one of two places. If the solved value is a node voltage, the netlist gives it a [physical range](terms.md#physical-range). The tail node lies between ground and the nodes above it. When a neighbour is itself a solved node, its range bounds this one, so the engine reads the ranges again until none widens. It does this at most 2n + 3 times for the n solved values of the top sheet. For any other solved value, such as a current, a ratio or a resistance, you give the [search range](terms.md#search-range). It is the `min` and `max` of the parameter. A length can leave out its range, because its table gives one.

If you type a range for a node voltage, the engine searches your range first. This picks the root that you intend when there are several. The OTA types 0.15 V to 0.8 V for `V_tail`. If your range holds no root, the search continues across the whole range that the netlist allows. A root found outside your range is used, and the result says where it landed. [The range a node voltage is searched in](sheet-format.md#the-range-a-node-voltage-is-searched-in) gives the rules.

At an end of the range, the relation can give no number, for example because a transistor has no headroom there. The engine then halves its way in from that end, and it stops as soon as the relation changes sign between two points. [An end that gives no number](sheet-format.md#an-end-that-gives-no-number) gives the rules.

A search can end in three ways, and each one says something different:

- The relation changes sign across the range. A root exists there, and the search closes on it. This is the normal case. If the relation jumps inside the bracket, or a stretch of it cannot be evaluated, the result says so instead.
- The relation keeps one sign across the whole physical range of a node voltage. The engine also shows that the relation moves one way across that range. Then no root exists, and the search reports "no solution (proved)". To show the direction, the engine follows the relation back to the unknown, rule by rule. It uses the direction of each expression, and it checks in the table that each device quantity moves one way.
- The relation keeps one sign, but the engine cannot show that it moves one way, or the range is one that you typed. Then the search found no root and proved nothing. The result is undetermined, and it gives the reason.

## Values that depend on each other

The engine finds two solved values that depend on each other as one pair, with a search inside a search. On the OTA, `V_tail` is the outer member, because a node voltage goes outside. At each trial value of `V_tail`, a second bracketed search finds `mir_err`. The engine then reads the relation of `V_tail` at the point where `mir_err` landed. If that order finds nothing, the engine searches the pair once more with the roles swapped.

A pair can prove that no solution exists only when both members have a physical range. On the OTA, `mir_err` is a ratio with no physical range, so a failure of this pair is never a proof. [A pair found by a search inside a search](sheet-format.md#a-pair-found-by-a-search-inside-a-search) gives the conditions, and the message that the OTA then gives.

The engine settles three or more solved values that depend on each other with sweeps. Each sweep searches every member in turn, with the others at their current values. Every member starts at the middle of its range, or at the solution of the [simplified circuit](terms.md#simplified-circuit) when the sheet declares a simplification. It never starts at a stored value. The number of sweeps is fixed before the solve starts, six by default. A group that settles is checked as one simultaneous answer. If the group still moves after the last sweep, the result says that it did not settle, and the verdict is undetermined. A group that does not settle never proves that no design exists. Where a group has more than one solution, the start decides which one the engine finds. For example, the tail node, the output split and the cascode node of the cascode-compensated two-stage OTA form one group of three.

A sheet can declare a simplification that a designer makes by hand, such as no channel-length modulation. The engine then also solves the sheet on that simplified circuit, and it reports that result apart. On the OTA, this simplification would split the pair into two single searches, because the drain voltages no longer change the currents. The engine then solves the full circuit. In a group, it holds the other members at their simplified values while it searches each one, and each search still brackets its own range. The verdict is always about the full circuit, and a proof on the simplified circuit does not decide it. If a group does not settle, the result names each simplification that would separate it, but the engine applies none. [A declared simplification](sheet-format.md#a-declared-simplification-simplifications) gives the details.

After the last search, the engine reads every relation again, at the values where the searches landed. If one no longer holds, the order of the searches missed a dependency. The value is then not found, and the verdict is undetermined, never feasible.

Last, the engine checks the finished design against the netlist. It sums the currents at each node and compares the voltages around each loop. This check reads the design and never changes it.

## Checks and verdicts

Each check gives one of three answers. It is satisfied, it fails, or it cannot be evaluated because a value that it reads is missing. The checks combine by three-valued logic into one of four [verdicts](terms.md#verdict). The engine applies these rules in order, and the first rule that applies gives the verdict:

1. A script gave a value to a solved parameter, so the engine did not search for it. The result calls this an [imposed value](terms.md#imposed-value). The verdict is undetermined even when a hard check fails, because the values are not at a design that the engine solved.
2. A search proved that no solution exists, and that search was not a member of a group. The verdict is infeasible.
3. A hard check fails. The verdict is non-compliant, whatever else is still unknown.
4. Every device is sized, every search landed and every hard check is satisfied. The verdict is feasible.
5. In any other case, the verdict is undetermined. The result lists each item that failed and why.

The result shows an advisory check that fails, but that check does not change the verdict.

The engine then checks the same hardware at each other condition. It sizes the OTA once, at the nominal corner. The result is a [sized design](terms.md#sized-design), with every W and L fixed. A [corner check](terms.md#corner-check) finds its bias point again at each other loaded corner and temperature, and at each end of the operating range. On the OTA, the range ends set `CM_dc` to `CM_lo` and then to `CM_hi`, and the searches for `V_tail` and `mir_err` run again.

Each corner check gives its own verdict by the same rules. The four verdicts of a corner check are compliant, non-compliant, no operating point and undetermined. The result gives the worst-case margin of each spec and the point where it occurs. A failure at one corner never changes the feasibility verdict at the nominal corner. [Two questions: feasibility, and compliance](sheet-format.md#two-questions-feasibility-and-compliance) gives the rules.

## Design choices and sweeps

After the netlist and the tables, each transistor has two [degrees of freedom](terms.md#degrees-of-freedom). On the OTA, these are the two sizing quantities of each block. You set each degree of freedom with a typed value, a tie to another device or an equation. For example, `inr` takes the width of `in`, so the pair matches.

The engine never solves for a design choice. A routine outside the engine can explore one, but only when you ask for it. A [sweep](terms.md#sweep) gives the choice a trial value, and the engine evaluates one complete design at each value. The topology picker, which searches the library for an amplifier that meets a spec that you type, varies choices in the same way. Each sample is solved from its stated ranges alone, and never from the answer at the sample next to it. So a root that one sample found cannot steer the next one. [Sweeps](sheet-format.md#sweeps) describes the sweeps.

The requirements of a sheet often limit a channel length on both sides. On the OTA, the gain needs a long enough load, and the saturation of the input pair needs a short enough one. You can give such a length to a search outside the engine, and say if you prefer the shortest or the longest. The search tries the lengths that the tables store, one after the other from the end that you prefer. It stops at the first length at which every hard check passes at every selected corner. Then it closes in between that length and the last one that failed. The result names the requirement that sets the length. It never claims that no shorter length passes, because a requirement can pass, fail and pass again along the length. If you give several lengths to the search, it finds them one after the other, in your order. [A length found from the requirements](sheet-format.md#a-length-found-from-the-requirements-prefer) gives the rules.

## Warnings when a table lacks a column

Each derived quantity has one definition, in `src/namespace.ts`. Some definitions read a column that a table may not have. The definition then names the next-best form, called a [fallback](terms.md#fallback), and the result says that the engine used it. For example, the input-referred thermal noise reads the stored drain noise `sth` when the table has it. Without `sth`, the engine uses γ = 1.0. Without `gmb`, it leaves out the body-effect term. If a table states no temperature, the engine reads it at 27 °C. The sizing report of the device and the warnings of the sheet name the quantity, the missing column and the form used.

## Error of a table read

A transistor usually sits between the stored points of its table, so each number can be off by a small amount. The engine estimates this amount from the table alone, and it is called the [table error](terms.md#table-error). The app shows it beside a number where it is above 1 %. The estimate does not cover the node voltages and the delivered currents, and the app says so there. A check also has the mark when its margin is smaller than its error, because the table cannot decide such a check. The estimate never changes a number or a verdict. [Table error](sheet-format.md#table-error) gives the method.

Some tables give one gm/ID at several gate voltages. The engine then takes the gate voltage nearest strong inversion, and the transistor carries a warning.
