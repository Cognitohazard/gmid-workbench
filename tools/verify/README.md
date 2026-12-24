# Simulation cross-checks for table-driven sizing

Three kinds of ngspice check live here. The first two are against the shipped sky130 gm/ID tables
(`data/pdk/sky130/`, characterized at W = 1 µm) and the compact models they were simulated from.
The third needs only the models:

- **The library re-verified from its wiring** (below): every library sheet that is a circuit is
  evaluated on the tables, its wiring is written out as an ngspice deck with nothing driven but
  what the sheet leaves to the outside, and the sheet's figures are compared with the
  simulation. Run it after changing a sheet, the sizing or the wiring check.
- **Reference decks** (further down): a handful of hand-written decks for one device and for the
  five-transistor OTA, which measure what the tables and one sheet can and cannot be trusted for.
- **Capacitances against AC** (at the end): the sums that the table generator stores, compared with
  an AC analysis of each device.

A library-wide check run in July 2026 drove every bias gate from an ideal voltage source at the
value the sheet computed. That checks each transistor against its table at the sheet's own
operating point, and nothing more: it cannot catch a circuit that cannot bias itself, and it
passed sheets whose bias was later found to be impossible. It is withdrawn as verification of the
sheets; the re-verification below replaces it. Its decks are not in the repository.

## Re-verifying the library from its wiring

From the repository root, with the sky130 tables generated (`tools/gen_gmid.py`) and the PDK
fetched into `.pdk/`:

    npx vite-node tools/verify/export_netlists.ts
    python3 tools/verify/gen_decks.py
    python3 tools/verify/reverify.py

Each step takes an optional list of name fragments to work on fewer sheets (with one, `reverify.py`
prints its lines and leaves `results.json` and `report.md` as they were). Everything the steps
write goes under `tools/verify/generated/`, which is derived from the sheets and is not committed:

- `netlists/<group>__<sheet>.json`: the **sized netlist** of each sheet, from `sizedNetlist` in
  `src/sheet/spice.ts`. The sheet is evaluated at its defaults on the sky130 tt 27 °C tables, every
  block whose sheet states polarity p on the pfet table and every other on the nfet table, every
  param declared `"convention": "axis-sign"` set to −1 (the pfet table is exported signed). The
  JSON lists every sized device (block path, polarity, W, L, the four wires of each placement, the
  operating point it was sized at, the quantities it exposes), every element with its value, every
  held level, the top sheet's ports with the level its wiring derives, every wire with the level
  the wiring check reports, the top sheet's params, its equations and solved params by name and
  value, and the wiring check's state, residuals and current sums. Wires are named as the wiring
  check names them: a child that wires itself joins its parent through its port map, and every
  other wire of it is spelt `block__wire`.
- `decks/<group>__<sheet>.cir` and `.json`: the ngspice deck, and how each wire was driven.
- `decks/<group>__<sheet>.log`, `results.json`, `report.md`: ngspice's output, every comparison,
  and one table per sheet.

### How a deck is written

A deck's circuit is the sheet's wiring and nothing else; what drives it, and what the analyses
add, follow these conventions (`gen_decks.py` states the same in its header, and needs no Python
package beyond the standard library):

- **Models.** sky130A tt from `.pdk/sky130A/libs.tech/ngspice/corners/tt.spice`, with
  `.param mc_mm_switch=0` and `mc_pr_switch=0`; run from the repository root.
- **Devices.** One subcircuit instance per placement, on the four wires the sheet names, body
  included. Each is the characterization device of its table (`W=1 nf=1`, microns as the model
  takes them) at the sized length, with `m` equal to the sized width in microns: the tables' own
  per-µm scaling, which keeps the comparison about the sheet's arithmetic (the reference decks'
  findings below say what a single wide finger does instead). A device whose sheet states
  polarity p is a `sky130_fd_pr__pfet_01v8`.
- **Elements** are written as the sheet draws them: `between: [from, to]` is SPICE's `n+ n-` for
  an `I` (current from→to inside the source), a `V` (V(from) − V(to) = value), an `R` and a `C`.
- **What the sheet leaves to the outside.** `gnd` is node 0. A supply wire (`vdd`, `vsup`) is an
  ideal source at its held level, else the level the wiring derives, else the sheet's `VDD`, else
  1.8 V. An input wire (`in`, `vin`, `vinp`/`vinn`) is an ideal source at the sheet's level. The
  signal of a pair is a difference, split evenly between the two inputs.
- **Held outputs.** Where the sheet holds an output at which currents arrive and leave (an n drain
  and a p drain) and an input is a free port, a **servo** holds it: an ideal integrator compares the
  output with its level and moves the input. Where the sheet holds one input of a pair, that input
  stays at its level and the servo moves the other one, as in the five-transistor OTA's reference
  decks. An input cannot move an output whose devices all have their far ends on held wires, so a
  current hold keeps that output. Every other held wire a drain or source touches, and a port whose
  current only a parent carries (a lone drain or diode on it), is kept at its level by a **current
  hold**: an ideal integrator that injects whatever current that takes. Both loops cross unity near
  10 µHz, so they are open for the `.ac` and `.noise` analyses. The current a hold injects is
  compared with what the sheet's wiring check says an ideal source supplies there.
- **Partly pinned.** A wire only gates touch that the sheet holds or leaves as a port, other than
  an input, has no generator on the sheet: it is an ideal source at the sheet's own level, and the
  sheet is reported as partly pinned on that wire. So is a port kept by a current hold, other than
  an output. A held wire other than an output that a current hold keeps is reported as held
  inside: the sheet's levels say the application holds it, by a circuit the sheet does not draw.
- **Load resistances the figures assume and the wiring does not draw.** The load and compensation
  capacitors and the nulling resistors are elements of the sheets. The assumed load resistance that
  some figures read (`gds_load_est`, `R_load`, `R_L`) is not. `gen_decks.py` adds it from its
  `UNDRAWN` table, in series with 1 F, so that it is ac-only. It is noiseless (`noisy=0`), so it adds
  nothing the sheet's noise figure leaves out.
- **Analyses.** `.op`; `.ac` from the input (differential for a pair) to the output (differential
  for a pair) with the servo and holds open; `.noise` to the same output, referred to the same
  source; a second `.ac` that injects 1 A at the output (differentially for a pair) with the input
  at ac ground.

Three sheets also get a **diagnostic variant**, a second deck in which a partly pinned piece is
replaced by the loop the application closes around it, to say what level the circuit needs where
the sheet pins it: both fully differential OTAs with an ideal common-mode loop on `vbp` holding
the mean of their outputs (`[cmfb]`), and the gain-boosted OTA with ideal booster amplifiers, of
the gain the sheet reads (`boost__av0`), driving the cascode gates from the nodes the sheet holds
(`[boosters]`).

### What is compared, and how close counts as agreeing

| Figure | Simulated as | Band |
| ------ | ------------ | ---- |
| Each placement's drain current | the instance's `id` at the operating point | 5 % |
| Each wire level the sheet derives or solves | the node voltage (a wire the deck drives is not compared) | 10 mV |
| An input a servo moves | the node voltage, against the level the sheet derives for it | 10 mV |
| `vos_sys` | the input difference the servo settles at | 10 % or 0.5 mV |
| The current a held wire's source supplies | a current hold's injected current, a held supply's current | 5 % of the largest current on the wire |
| `Av` | the low-frequency gain magnitude (1 Hz) | 10 % |
| `Acm` | the gain from the common mode of the inputs to one output (1 Hz) | 10 % |
| `GBW` | the low-frequency gain times the −3 dB frequency | 10 % |
| `PM` | 180° less the phase lost from 1 Hz to the unity-gain crossing | 5° |
| `vn_in` | the thermal part of the input-referred density at 1 kHz: the total less every device's flicker term | 10 % |
| `Rout` | the impedance at the output at 1 Hz (per side, for a pair) | 10 % |

Why these bands:

- **Currents, 5 %.** At a table point the model and the table agree to 0.1 %. Between points the
  sheet reads a smooth curve through the stored points. The largest difference in the last run is
  1.8 %, where a pinned gate magnifies a small error. 5 % admits that, and nothing a wiring or
  sizing mistake would produce.
- **Voltages, 10 mV.** The tolerance the sheet's own wiring check closes loops to (the
  loop-closure tolerance in "What the check reports" of docs/sheet-format.md): the resolution its
  bias plans are written to. The largest difference in the last run is 1.5 mV, at the same pinned
  gate. Every other voltage is within 0.3 mV.
- **Gain and output resistance, 10 %.** Each rests on output conductances, a derivative that a table
  resolves less well than the current. 10 % admits an interpolation error, and not a term missing
  from a formula (the body effect is 15 to 25 % of a cascode's transconductance here).
- **Bandwidth and noise, 10 %**, as the earlier check used: each is a transconductance
  against a capacitance (several sheets add a drain-capacitance estimate of their own)
  or against the table's own noise column.
- **Phase margin, 5°.** A 10 % error in a non-dominant pole at or above the unity-gain frequency
  moves the margin by about 3°; a pole or zero the formula leaves out moves it by more.
- **Systematic offset, 10 % or 0.5 mV.** It is a difference of two gate-source voltages, so a
  small error in each of them is a large part of the difference.

### What the last run established

ngspice-42; sky130A as built by open_pdks `c6d73a35`; tt corner, 27 °C; every sheet at its
defaults (no range end, no other corner). All 45 library sheets produced a deck and converged. 451
of the 453 figures compared are within their band, and 44 sheets have every figure within band. Half
of the figures compared as a ratio agree within 0.01 %, and nine in ten agree within 0.4 %.

The switched-capacitor settling sheet draws its input device and three capacitors. Its feedback
factor `beta` reads the gate capacitance of that device. A deck of the device alone holds it at the
sheet's defaults: L = 0.5 µm, W = 87.51 µm, gm/ID 12 and 0.9 V of drain voltage. Its simulated gm is
5.404 mS, against 5.405 mS on the sheet. Its gate capacitance is 274.9 fF on the sheet and in
simulation, where it is the gate current at 100 kHz over 2π times the frequency and the voltage. So
the solved `beta` of 0.18018 holds for the simulated device. The sheet's settling figures are not
simulated.

The hand-written reference decks below hold the five-transistor OTA at half-micron sizes, smaller
than its defaults. The deck generated at those sizes agrees with them to 0.06 % (tail current 18.065
µA, offset 4.762 mV against their 4.765, gain 53.61, unity-gain frequency 8.32 MHz, thermal noise
28.46 nV/√Hz; those decks round the widths to five figures), which is the check that the generator
writes the circuit those decks were written for.

| Sheet | Within band | Partly pinned | Held inside | Out of band |
| ----- | ----------- | ------------- | ----------- | ----------- |
| `applications/gm-c-filter-pole` | 6/6 | — | — | — |
| `applications/ldo-pass-device-error-amp` | 2/2 | vg | — | — |
| `applications/preamp-latch-comparator` | 7/7 | — | — | — |
| `applications/sc-settling-to-ota-spec` | 2/2 | x | — | — |
| `applications/strongarm-comparator` | 5/5 | — | p, q | — |
| `applications/track-and-hold-budget` | 2/2 | ck | — | — |
| `mirrors-bias/beta-multiplier-bias` | 8/8 | — | — | — |
| `mirrors-bias/cascode-current-mirror` | 10/10 | — | — | — |
| `mirrors-bias/degenerated-current-mirror` | 7/7 | — | — | — |
| `mirrors-bias/matched-mirror-bank` | 4/4 | — | — | — |
| `mirrors-bias/nmos-bias-reference` | 2/2 | — | — | — |
| `mirrors-bias/nmos-cascode-bias` | 4/4 | — | — | — |
| `mirrors-bias/nmos-mirror-output` | 2/2 | vb | — | — |
| `mirrors-bias/pmos-bias-diode` | 2/2 | vb | — | — |
| `mirrors-bias/pmos-bias-reference` | 2/2 | — | — | — |
| `mirrors-bias/pmos-cascode-bias` | 4/4 | — | — | — |
| `mirrors-bias/simple-mirror` | 5/5 | — | — | — |
| `mirrors-bias/wide-swing-cascode-mirror` | 12/12 | — | — | — |
| `mirrors-bias/widlar-current-source` | 6/6 | — | — | — |
| `multistage/class-ab-output-monticelli` | 5/5 | gn, gp | — | — |
| `multistage/fd-telescopic-ota` | 30/30 | vbp | — | — |
| `multistage/fd-two-stage-ota` | 23/23 | vbp | — | — |
| `multistage/flipped-voltage-follower` | 6/6 | — | — | — |
| `multistage/rail-to-rail-input-stage` | 11/11 | — | fn1, fn2, fp1, fp2 | — |
| `multistage/stage2-current-source-load` | 2/2 | vb | — | — |
| `multistage/super-source-follower` | 6/6 | — | — | — |
| `multistage/two-stage-cascode-comp-ota` | 23/23 | vcas | — | — |
| `multistage/two-stage-miller-ota` | 20/20 | — | — | — |
| `otas/current-mirror-ota` | 23/23 | — | — | — |
| `otas/degenerated-differential-pair` | 15/15 | — | — | — |
| `otas/differential-pair-tail` | 14/14 | — | — | — |
| `otas/five-transistor-ota` | 17/17 | — | — | — |
| `otas/folded-cascode-ota` | 33/33 | — | — | — |
| `otas/gain-boosted-cascode-ota` | 29/31 | bi, vgn, vgp | a, b, bo | — |
| `otas/inverter-based-ota` | 8/8 | — | — | — |
| `otas/telescopic-cascode-ota` | 30/30 | — | — | — |
| `stages/cascode-cs-amp` | 12/12 | vbp | — | — |
| `stages/cmos-inverter-amp` | 8/8 | — | — | — |
| `stages/common-gate` | 7/7 | vg | — | — |
| `stages/cs-amp-current-source-load` | 8/8 | vbp | — | — |
| `stages/cs-amp-diode-load` | 8/8 | — | — | — |
| `stages/cs-amp-resistive-load` | 7/7 | — | — | — |
| `stages/sampling-switch` | 2/2 | ck | — | — |
| `stages/source-degenerated-cs-amp` | 6/6 | — | — | — |
| `stages/source-follower` | 6/6 | — | — | — |

The variants are not counted in the totals, and every figure of each of them is within band.

One sheet has figures outside a band, the gain-boosted cascode OTA. Its `Av` is 1.36·10⁵ on the
sheet and 2016 simulated, and its `Rout` is 1.11 GΩ against 16.9 MΩ. The booster amplifiers are not
drawn: the cascode gates are ports (`vgn`, `vgp`), so the deck pins them and the simulation is of
the unboosted cascode. With ideal boosters of the sheet's gain in their place (`[boosters]`), `Av`
agrees within 0.7 % and `Rout` within 0.4 %.

Within band but worth knowing:

- **Gain, output resistance, bandwidth and noise agree within 0.8 % on every sheet**, with ideal
  boosters in the gain-boosted OTA. On the folded-cascode OTA, the simulated gain is 0.3 % above the
  sheet, and `GBW` and the thermal noise are 0.1 % below it. A sheet takes off the part of the signal
  current that returns through an output conductance before it reaches the output, at a cascode's
  source or at a mirror's diode node. Most of the difference left in `GBW` is the drain capacitance of the output devices,
  which adds to the load in simulation and which those sheets leave out.
- **`GBW` is the low-frequency gain times the −3 dB frequency, on the sheet and in simulation.** The
  frequency where the gain reaches 1 also depends on the second pole and on any zero. On the
  two-stage OTA with cascode compensation the gain reaches 1 at 6.39 MHz, above its `GBW` of
  5.51 MHz, because the compensation makes a left-half-plane zero.
- **The fully differential two-stage OTA cannot hold its operating point with its common-mode gate
  pinned.** Its first-stage outputs are high-impedance nodes, set by the balance between the pair and
  a load whose gate (`vbp`) is pinned at the sheet's number. A small error in that level moves those
  nodes by 1.5 mV, and the second stage's current by 1.8 %. With an ideal common-mode loop on `vbp`
  (`[cmfb]`) those currents and voltages agree to the digits shown, and `vbp` settles within 0.1 mV
  of the sheet's value.
- **Two levels the sheets solve leave a current source almost no headroom or none, and the
  simulation agrees with both.** The cascode current mirror's reference stack needs 1.792 V under a
  1.8 V supply, so 8 mV is left for its reference current source. The fully differential telescopic
  OTA's PMOS cascode bias puts its gate wire `vcp` at −52 mV, so its current sink would sit below
  ground (its own `cbp.stack-fits` check fails). An ideal current element goes there; a transistor
  would not.
- **The source-degenerated common-source stage's `vn_in`** counts the degeneration
  resistor's noise as `4·k·T·R_s`, where the degenerated differential pair counts it with the factor
  ((gm + gmb)/gm)² that the body effect gives it.
- **Each partly pinned wire is a bias the sheet leaves to the application**: the load gate `vbp`
  of the two common-source stages with a current-source load, the common-mode gate `vbp` of both
  fully differential OTAs, the gain-boosted OTA's cascode gates and booster input, the class-AB
  stage's two output gates, the cascode-compensated OTA's cascode gate `vcas`, the common-gate
  stage's gate `vg`, the regulator's pass gate `vg`, the settling sheet's input gate `x`, the clock
  `ck` of the two sampling-switch sheets, and `vb` on three building blocks whose parents supply it
  (the PMOS bias diode, the NMOS mirror output, the second-stage current-source load).

## Reference decks

Small hand-written decks that close the loop between the tables and the models for one device and
for the five-transistor OTA of `sheets/otas/five-transistor-ota.json`. Run them after touching the
lookup or sizing math, after regenerating the tables, or after changing that sheet. From the
repository root:

    ngspice -b tools/verify/ota_op.cir

Each deck prints a short labelled list of numbers and writes no files. The header comment of each
deck states what the tables or the sheet predict for those numbers.

Each deck `.include`s the sky130A tt corner file from the PDK the table generator uses,
fetched into the repository's `.pdk/` directory
(`.pdk/sky130A/libs.tech/ngspice/corners/tt.spice`). ngspice resolves the path from the
directory it is started in, so run the decks from the repository root
(`ngspice -b tools/verify/ota_op.cir`). If your PDK lives elsewhere, edit the `.include`
line near the top of each deck. No `.spiceinit` is needed. The noise decks also print
`Source conductance reset to 1.0e3 mho` and `Drain conductance reset to 1.0e3 mho`
warnings; that is expected with these models.

### Decks

- `nfet_width_op.cir` — one nfet_01v8 at a table point sized from two requirements
  (gm = 1 mS at gm/ID = 15, with L = 0.5 µm and VDS = 0.9 V, gives W = 25.77 µm at
  VGS = 718.4 mV), with that width realized three ways: as 25.77 parallel copies of the
  1 µm device, as 26 fingers, and as one wide finger. Prints the operating point of
  each, then sweeps the gate to show how far the fingered and single-finger devices
  depart from the copies.
- `ota_op.cir` / `ota_ac.cir` / `ota_noise.cir` — the five-transistor OTA of
  `sheets/otas/five-transistor-ota.json` at half-micron sizes: gm/ID 12 for the input pair and
  8 for the load, and 0.5 µm for every length. The sheet's own defaults are larger devices,
  because its offset target needs them. The circuit is an ideal 20 µA into a
  diode-connected bias reference, the tail device on that reference's gate, the input
  pair, and a PMOS mirror load (diode side and output side), with CL = 2 pF and
  VDD = 1.8 V. The three decks share one circuit and differ only in the analysis:
  operating point, differential gain and bandwidth, input-referred noise.
- `cs_n_noise.cir` / `cs_p_noise.cir` — one nfet and one pfet held at the bias points
  of the OTA's input pair and mirror load, with no load and no surrounding circuit.
  They give each device's own noise density, which separates what the device model
  contributes from what the OTA topology contributes.

### How the OTA decks follow the sheet

The decks carry numbers copied from one evaluation of the sheet, so they have to be
re-derived when the tables change. Evaluate the sheet at `gm_id_in` 12, `gm_id_ld` 8 and
`L_in` and `L_ld` 0.5 µm with `runSheet` ("Scripting the core" in the repository README
shows how) on the `sky130_fd_pr__nfet_01v8` tt 27 °C table, with the `ldr` and `ld`
blocks read from the `sky130_fd_pr__pfet_01v8` tt 27 °C table (give both blocks a
`device` key and pass a resolver that maps it to that table) and the `ld_sign` parameter
set to −1, because that table is exported signed. Then copy from the result's values:

- `bias__W`, `in__W`, `ldr__W` (in µm) to the `m=` of XMB/XMT, XM1/XM2 and XM3/XM4 in
  all three OTA decks, with `CM_dc` on VCM, `V_out_dc` on VREF and `I_tail` on IB. The
  sheet draws the pair as two blocks, `in` (XM2, drain on the output) and `inr` (XM1,
  drain on the load's diode node); `inr` copies the width of `in`, so one number serves
  both;
- `in__W` to the `m=` of `cs_n_noise.cir`, with `in__vgs`, `V_out_dc − V_tail` and
  `V_tail` on its VG, VD and VB (VB is negative: the body sits below the source);
- `ldr__W` to the `m=` of `cs_p_noise.cir`, with `ldr__vgs` on both its VG and VD;
- the values each deck quotes in its header comment.

Two choices in the OTA decks go beyond what the sheet states:

- **Widths are multiples of the 1 µm device.** The sized widths (2.5043, 1.7299 and
  2.5751 µm) are not whole numbers of microns, so each device is the 1 µm single-finger
  device the tables were made from with a fractional multiplier `m`. That is the
  tables' own per-µm scaling rather than a layout, and it keeps the comparison about
  the sheet's arithmetic. What a layout does instead is measured below.
- **A servo holds the output.** Nothing inside a 5T OTA fixes its output level, and the
  sheet assumes the feedback around the amplifier holds it at `V_out_dc`. The
  non-inverting input stays at `CM_dc`. An ideal integrator compares the output with
  `V_out_dc` and moves the inverting input. At DC the output therefore sits at
  `V_out_dc` exactly and the integrator's output is the input offset that takes; the loop's unity-gain frequency is about 10 µHz, so it is open for the `.ac`
  and `.noise` analyses.

### What the reference decks established

ngspice-42; sky130A as built by open_pdks `c6d73a35` (the version directory that
`.pdk/sky130A` points to is named after it); tt corner, 27 °C.

#### The sheet against the simulated OTA

The sheet here is evaluated at the sizes of the decks. It draws the OTA at rest, the state the servo
puts the decks in: the output held at `V_out_dc`, the non-inverting input at `CM_dc`, and the
inverting input below it by the offset that takes. The two pair devices are one width. The mirror's current error `mir_err` splits the tail current between
them. The output-side device carries `(1 + mir_err)/2` of it, and the diode-side device the rest.
The sheet solves `mir_err` from Kirchhoff's current law at the output. The systematic offset
`vos_sys` is the difference of the two devices' gate-source voltages. So every row below is compared
directly, in one state, with nothing forced:

| Quantity                                           | Sheet              | Simulated          | Difference      |
| -------------------------------------------------- | ------------------ | ------------------ | --------------- |
| Tail current (`tail__id`, also `I_q`)              | 18.065 µA          | 18.065 µA          | 0.00 %          |
| … as a share of the programmed 20 µA               | 90.3 %             | 90.3 %             |                 |
| Tail node (`V_tail`)                               | 267.54 mV          | 267.54 mV          | 0.00 mV         |
| Bias reference VGS, shared with the tail           | 810.53 mV          | 810.54 mV          | +0.01 mV        |
| Bias reference gm/ID / tail gm/ID                  | 10.00 / 9.92       | 10.00 / 9.93       | 0.0 %           |
| Mirror current error (`mir_err`)                   | −0.800 %           | −0.801 %           | −0.001 points   |
| … in amperes (`I_mir_err`), the pair's imbalance   | −144.5 nA          | −144.7 nA          | +0.1 %          |
| Pair current, output side (`in__id`), also `ld`'s  | 8.960 µA           | 8.960 µA           | 0.00 %          |
| Pair current, diode side (`inr__id`), also `ldr`'s | 9.105 µA           | 9.105 µA           | 0.00 %          |
| Pair VGS, output side / diode side                 | 827.70 / 832.46 mV | 827.70 / 832.47 mV | 0.00 / 0.00 mV  |
| Input offset that holds `V_out_dc` (`vos_sys`)     | 4.761 mV           | 4.765 mV           | +0.1 %          |
| Pair gm, output side / diode side                  | 107.52 / 107.07 µS | 107.46 / 107.03 µS | −0.1 % / 0.0 %  |
| Pair gm/ID, output side / diode side               | 12.00 / 11.76      | 11.99 / 11.76      | 0.0 % / 0.0 %   |
| Load mirror's current gain (`Ai`)                  | 0.9519             | 0.9519             | 0.0 %           |
| Pair transconductance into the output (`gm_pair`)  | 104.72 µS          | 104.67 µS          | 0.0 %           |
| Load VGS, both sides (`ldr__vgs`)                  | −1132.16 mV        | −1132.17 mV        | −0.01 mV        |
| Load gm/ID, diode side / output side               | 8.00 / 8.01        | 8.00 / 8.01        | 0.0 %           |
| Output gds, pair / load (`in__gds`, `ld__gds`)     | 1.3130 / 0.6702 µS | 1.3117 / 0.6703 µS | −0.1 % / 0.0 %  |
| Low-frequency gain (`Av`)                          | 53.66              | 53.61              | −0.1 %          |
| Output pole (`p_out`), the −3 dB frequency         | 155.31 kHz         | 155.22 kHz         | −0.1 %          |
| Unity-gain frequency (`GBW`)                       | 8.334 MHz          | 8.319 MHz          | −0.2 %          |
| Phase margin (`PM`)                                | 90.76°             | 90.70°             | −0.1°           |
| Input-referred thermal noise density (`vn_in`)     | 28.43 nV/√Hz       | 28.46 nV/√Hz       | +0.1 %          |

Slew rate was not simulated; the sheet computes it as `tail__id/CL`, so it follows the
tail current. The sheet puts the mirror pole `p_mir` at 777.2 MHz and its zero `z_mir` at
twice that. The decks do not measure them by themselves. They measure only the phase that the
loop loses at the unity-gain frequency, which includes them.

Every current agrees within 0.01 %, every voltage and the offset within 0.01 mV, and every gm, gm/ID
and output conductance within 0.1 %. The gain, the output pole and the thermal noise agree within
0.1 %, the unity-gain frequency within 0.2 % and the phase margin within 0.1°. The generated deck
measures 512 kΩ at the output, as the sheet's `Rout` states. The mirror's current gain and the
transconductance in the simulated column come from the equations of the sheet with the simulated gm
and gds. The thermal-noise row is read from the noise the tables store for each device, which is the
simulator's own:

- **The thermal-noise figure agrees because it is the simulator's noise.** The simulated
  thermal floor is 28.46 nV/√Hz, flat from 1 Hz to beyond 10 MHz. It is read at 1 kHz as
  the total less every device's flicker term, because the total itself is
  flicker-dominated there. The reference decks show why a γ = 1 estimate, which is what a
  table without stored noise gets, would not: at the output-side pair device's bias point
  the nfet's own density is 17.34 nV/√Hz, an effective γ of 1.95 against gm alone (1.63
  against the channel's noise conductance gm + gmb), where the table's stored noise reads
  17.33; at the load's bias point the pfet's is 15.10 nV/√Hz against the table's 15.10, γ 1.00
  (0.81). With γ = 1 for both, the body effect counted, the row would read 25.0 nV/√Hz, 12 %
  low; with the body effect left out as well, 22.7 nV/√Hz, 20 % low.
  Neither γ is a constant: moving VG in the reference decks takes the nfet from 1.4 at
  gm/ID 22 to 1.9 at gm/ID 6–12, and the pfet from 0.5 at gm/ID 17 to 1.0 at gm/ID 4–8.
  This is consistent with the two models' thermal-noise parameters (`tnoimod = 1` in both;
  `rnoia` is 0.94 for the nfet and 0.69 for the pfet).

#### Findings

- **The tail delivers less than it is programmed to, as the sheet says.** The tail
  device shares the bias reference's gate, but its drain sits at 0.27 V where the
  reference's sits at its 0.81 V diode drop, so it delivers 18.07 µA of the programmed
  20 µA. The sheet predicts the same to 0.01 %. The tables step the drain voltage by
  25 mV up to 0.3 V, so the tail's drain falls between two close nodes, and the sheet
  reads its output conductance as 7.78 µS, against 7.77 µS in simulation. Nothing on the
  sheet reads that conductance. The tail and the bias reference together add 0.07 % to
  the input-referred thermal noise power, so the sheet is right to leave them out of
  `vn_in`.
- **The tail current does not split in half, and the sheet's split is the simulated
  one.** At rest the mirror returns less than its diode side carries. The difference is
  0.801 % of the tail current in simulation and 0.800 % on the sheet (`mir_err`). In amperes
  it is 144.7 nA and 144.5 nA (`I_mir_err`). The mirror's output side sits 0.23 V further
  from the supply than its diode side, so it conducts less. The pair's two currents differ
  by the same amount. The diode-side device carries the larger current at a drain
  0.23 V lower, and needs 4.76 mV more gate-source voltage for it, in simulation and on the
  sheet. That is the input offset the servo applies.
- **The phase margin is the output pole and the mirror doublet.** At the unity-gain frequency the
  simulated loop has lost 89.30° of phase. The output pole accounts for 88.93° of it. That is the
  arctangent of the simulated unity-gain frequency over the simulated −3 dB frequency. So 0.37° is
  left for the mirror node and everything else. The sheet's `PM` counts the output pole as
  `atan(GBW/p_out)`, 88.93°, and the mirror doublet as 0.31°. The margin is above 90° because the
  DC gain is finite, so the output pole lags less than 90° at crossover.
- **Interpolation is exact at the characterization width.** At the `nfet_width_op.cir`
  point the 1 µm device, scaled by its multiplier, matches the table lookup to 0.03 %
  on id, gm and gds. The pfet at the load's bias point matches to 0.02 % on id and gm. The pair's
  0.27 V of body bias falls between the 0 V and 0.3 V points of the table. At the sheet's exact
  coordinates the model gives 8.960 µA, the current that the table reads, and gm is within 0.1 %.
  `cs_n_noise.cir` prints both.
- **Width scaling is the dominant sizing error.** A single-finger W = 25.77 µm device
  conducts 1.82× the current the W = 1 µm table predicts at the deck's operating point
  (gm 1.71×), and up to 1.87× across a gate sweep — worst in moderate inversion, at
  gm/ID 18.5 — falling to 0.99× at VGS = 1.8 V. Realized as 26 fingers of 0.991 µm the
  same width tracks the table to 0.2 % on id and 0.1 % on gm, and stays within 0.25 %
  of the copies across the sweep. **Realize table-derived W as m copies in parallel of
  W/m**, where m is W over the characterization width, rounded to a whole number and at
  least 1. The Sizer and the netlist export write this form (`m=` on each card). At a whole
  multiple it is the characterized device itself, and it needs no simulator option. A
  multi-finger instance (`nf` above 1) tracks the table as well, but needs
  `.option wnflag=1` (as the deck sets) or the `ngbehavior=hsa` compatibility mode:
  ngspice-42 otherwise picks the model bin from the total width and stops with
  `u0 … is not positive`. At a width that is not a whole multiple, each copy is a little
  wider or narrower than the table width. On sky130 at L = 0.15 µm that costs up to
  2.4 % of drain current below threshold, at 7.3 µm.
- **A current-biased circuit absorbs most of what is left.** Replacing the fractional
  multipliers in the OTA decks with whole fingers nearest 1 µm (`W=2.5043 nf=3`,
  `W=1.7299 nf=2`, `W=2.5751 nf=3`, plus `.option wnflag=1`) leaves every current, gm,
  the gain and the unity-gain frequency within 0.4 % of what the decks print as
  shipped; the gate voltages move by up to 9 mV and the input offset by 0.21 mV, to
  4.55 mV. As single fingers (`nf=1`) the same widths move further: a tail current of
  18.43 µA (+2.0 %), an output-side pair gm of 111.5 µS (+3.8 %) at gm/ID 12.2, a gain
  of 58.6 (+9.3 %), a unity-gain frequency of 8.62 MHz (+3.6 %) and an offset of
  5.22 mV.
- **The 5T OTA meets its gain and bandwidth specs in simulation.** Gain is 53.6 against
  a target of 15, and the unity-gain frequency is 8.32 MHz against a target of 8 MHz.
  2π × 8.319 MHz × 2 pF is 104.5 µS of effective transconductance. The simulated pair
  devices have 107.46 and 107.03 µS. The mirror passes on the diode side's half of the signal with a
  gain of 0.952, which is 71.79 µS over the 75.42 µS at its diode node. The node carries the diode
  device's gm of 72.84 µS and two output conductances, 0.58 µS of the diode device and 1.99 µS of
  the pair device. The two halves then give 104.67 µS, 0.1 % above the effective figure. The
  sheet's `gm_pair` is 104.72 µS, and its `GBW` is 0.2 % above the simulated unity-gain frequency.
  The devices add only about 1 fF to the 2 pF load.
- **Input-referred noise is two-sided.** The two pair devices contribute 17.26 and
  17.40 nV/√Hz of thermal noise at the input, and the two load devices 10.00 and
  10.43 nV/√Hz. All four together give 1.40× the density of one pair device and one
  load device, a factor of 2 in power, which is why the sheet's `vn_in` adds up all
  four. The same 1.40× holds in the flicker band: 1.39 µV/√Hz at 1 kHz against
  1.00 µV/√Hz composed from the two reference decks.
- **Flicker dominates in-band.** In the OTA the flicker part falls to the thermal floor
  only at 10 MHz, above the 8.3 MHz unity-gain frequency. The total input-referred
  density is 1.39 µV/√Hz at 1 kHz, 200 nV/√Hz at 100 kHz and still 30.5 nV/√Hz at
  100 MHz. Alone, the nfet's flicker corner is 14.5 MHz and the pfet's 0.51 MHz at
  these gate areas. Treat table-derived noise as a floor, not a budget.

## Capacitances against AC

The table generator adds up each total capacitance from the operating-point outputs of BSIM4.
`cap_ac.py` computes the same totals from an AC analysis at 1 MHz. It does so for every device of
both PDKs, at the shortest and the longest length, at 20 bias points and two body biases:

    PDK_ROOT=/path/to/pdks python3 tools/verify/cap_ac.py --ngspice /path/to/ngspice

It takes a few seconds and prints the largest difference of each column as a part of `cgg`. It
fails if a gate column differs by more than 0.01 %, or a drain or source column by more than 0.1 %.
With ngspice-47, the largest differences are 0.006 % and 0.08 %.
