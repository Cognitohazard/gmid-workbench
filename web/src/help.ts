// Plain-language help text for the UI: what a quantity is and why it matters, and what each
// control does. Presentation only — it lives in the web layer (not the pure core) and is keyed
// by the same canonical quantity keys as labels.ts / namespace.ts. Surfaced via <Help> (a small
// "?" with a native title tooltip), so any key missing here simply shows no icon.

import { VERDICT_WORDS, type Settings } from '@gmid/mostab-core';

/** Design + measured quantities, keyed by canonical quantity key. */
export const QUANTITY_HELP: Readonly<Record<string, string>> = {
  // the gm/ID design axis and its first-order trade-offs
  gm_id:
    'Transconductance efficiency gm/I_D (1/V) — the gm/ID design axis. High = weak inversion (efficient, low overdrive); low = strong inversion (fast).',
  id_w: 'Current density I_D/W (A/m). Read width for a target current at a chosen gm/ID.',
  ft: 'Transit frequency f_T = gm/(2π·C_gg) (Hz) — intrinsic speed. Falls as you trade for efficiency.',
  gm_gds: 'Intrinsic gain gm/g_ds (V/V) — self-gain of one transistor. Rises with channel length.',
  av0: 'Intrinsic gain A_v0 = gm/g_ds (V/V) — same as gm/g_ds.',
  ro: 'Output resistance r_o = 1/g_ds (Ω).',
  vstar:
    'V* = 2·I_D/gm = 2/(gm/ID) (V) — an overdrive-like efficiency metric. Small V* = efficient. L-independent, so family curves coincide — one visible curve is correct, not a plot fault.',
  ft_eff: '(gm/ID)·f_T (Hz/V) — a combined efficiency-and-speed figure of merit.',
  av0_ft: 'Gain·f_T (Hz) — a combined gain-and-bandwidth figure of merit.',
  gm_cgd: 'gm/C_gd (rad/s).',
  cgd_cgg: 'C_gd/C_gg — the feedback-capacitance fraction.',
  gmb_gm: 'Body-effect ratio g_mb/gm.',
  // input-referred noise (measured from stored PSDs, and the γ-model keys, which read the
  // table's own γ where it stores thermal noise)
  vnth: 'Input-referred thermal-noise density √S_id/gm (V/√Hz), from the stored drain-noise PSD (measured).',
  vnth_m:
    'Input-referred thermal-noise density √(4kTγ·(gm + g_mb))/gm (V/√Hz): the channel’s noise conductance is gm + g_mb in saturation. Always available; falls as 1/√gm. γ is read from the table’s stored drain noise where it has one, so this equals the measured v_n,th there; from the table’s own gamma column where it stores one, ahead of the drain noise; and is 1.0 (an estimate) where it has neither. On a table without a g_mb column it is √(4kTγ/gm), and the result says so.',
  vnfl: 'Input-referred 1/f (flicker) noise density at 1\u00a0Hz (V/√Hz), from the stored flicker PSD (measured).',
  svth: 'Input-referred thermal-noise PSD S_id/gm² (V²/Hz), measured.',
  svth_m:
    'Input-referred thermal-noise PSD 4kTγ·(gm + g_mb)/gm² (V²/Hz), with γ from the table’s own gamma column or its stored drain noise where it has either, and 1.0 where it has neither. On a table without a g_mb column it is 4kTγ/gm, and the result says so.',
  gamma:
    'Thermal-noise factor γ = S_th/(4kT·(gm + g_mb)), read from the stored drain-noise PSD at the table’s temperature. On a table without a g_mb column it is S_th/(4kT·gm), which carries the body-effect factor 1 + g_mb/gm; where the table stores no thermal noise it is the 1.0 default. Either way the result says so.',
  svfl: 'Input-referred 1/f noise PSD at 1\u00a0Hz (V²/Hz), measured.',
  // base quantities
  vgs: 'Gate-source voltage (V) — the usual sweep axis.',
  vds: 'Drain-source voltage (V).',
  vsb: 'Source-body voltage (V); vsb = -vbs.',
  id: 'Drain current (A).',
  gm: 'Transconductance ∂I_D/∂V_GS (S).',
  dgm: 'Slope of gm along V_GS, ∂gm/∂V_GS (S/V), at a fixed length, V_DS and V_SB. It sets the second harmonic of one transistor: HD2 = A/4 · |dgm|/gm for a peak of A at the gate.',
  d2gm: 'Slope of dgm along V_GS, ∂²gm/∂V_GS² (S/V²), at a fixed length, V_DS and V_SB. It sets the third harmonic of one transistor: HD3 = A²/24 · |d2gm|/gm for a peak of A at the gate.',
  gds: 'Output conductance ∂I_D/∂V_DS (S).',
  gmb: 'Body transconductance ∂I_D/∂V_BS (S).',
  vth: 'Threshold voltage (V).',
  vdsat: 'Saturation voltage (V).',
  l: 'Channel length (m) — the usual family axis. Longer L = more gain, less speed.',
  w: 'Channel width (m).',
  cgg: 'Total gate capacitance (F), with the overlap capacitance.',
  cgs: 'Gate-source capacitance (F), with the overlap at the source edge of the gate.',
  cgd: 'Gate-drain capacitance (F), with the overlap at the drain edge of the gate.',
  cdd: 'Total drain capacitance (F): the channel, the overlap and the drain junction. The junction is that of the drain area the table was made with.',
  css: 'Total source capacitance (F): the channel, the overlap and the source junction. The junction is that of the source area the table was made with.',
  cjd: 'Junction capacitance from drain to body (F), a part of C_dd.',
  cjs: 'Junction capacitance from source to body (F), a part of C_ss.',
  ef: 'Slope of the flicker noise along frequency: S(f) = S(1\u00a0Hz)/f^EF. Where the table gives none it is 1, and the result says so.',
};

/** Controls and workflow concepts, keyed by an arbitrary control id. */
export const CONTROL_HELP: Readonly<Record<string, string>> = {
  viewer:
    'The curves of a device table, with the operating point and the size of one transistor on them.',
  viewedTransistor:
    'A transistor of an open sheet, on the curves of its table. The voltages and the size are from the sheet. Without one, the Viewer shows a device of the bench.',
  sweep:
    'The bias axis every curve runs along; the panel X is computed from it. gm/ID work sweeps V_GS.',
  family: 'The axis fanned into one curve per value (e.g. L). (none) draws a single curve.',
  bias: 'The bias of the transistor. Every chart is drawn at it, except a chart with one curve for each of its values.',
  overlay:
    'Draw other loaded tables on every chart alongside the one the bench reads (dashed) — compare corners, or NMOS vs PMOS, on shared gm/ID axes.',
  template: 'Add a panel pre-set to a canonical plot — no expression typing.',
  // where a loaded table lives: stored in this browser, or held for this session only
  newTables:
    'Whether newly imported device tables are kept after a reload (a copy stored in this browser) or used for this session only (never written to browser storage). Each table can be switched later in the list below.',
  storedTable:
    'Stored in this browser, so a reload restores it. Untick to use it for this session only: the stored copy is deleted now, and the table is gone after a reload.',
  sessionTable:
    'Session only: held in memory and never written to browser storage — it will be gone after a reload. Tick to keep it after a reload, which stores a copy in this browser.',
  // characterized devices: one logical device characterized at several (corner, temperature)
  // conditions
  deviceConditions:
    'One device, characterized at several conditions. Tables group by process namespace (# pdk:), device name and declared polarity — all read from the files, never assigned here. A grouping you disagree with is corrected in the data: add # pdk: to the exports and re-import.',
  cornerOverlay:
    'Draw every other condition of this device alongside the one the bench reads, so the corner spread shows on every chart at once.',
  nominal:
    'The condition this bench means by “nominal”, starred on its chip. Sheets evaluate there by default and the topology picker always searches there. Marked as chosen by the rule when the tt-at-27\u00a0°C rule picked it and nothing has been designated — designate it to pin that choice, so a later import cannot move it; clear a designation to hand the choice back to the rule.',
  cornerSelection:
    'Which corners every sheet on this bench is asked about — one selection, shared by the corner run, the sweep, the map and the range of each choice, so they never disagree about what a corner is. A corner is a condition, alone or at one point of the sheet’s operating range. Every run fixes ONE condition and evaluates the whole composition there — the primary device and every named block — because a verdict assembled from a fast input pair and a slow tail describes a chip that does not exist. sizing condition only = the condition the design is sized at; chosen conditions = the ones you tick (a condition no longer loaded stays listed, and is answered as not evaluated); all conditions = every condition loaded for this device. With several it is one design: sized at one condition and checked, unchanged, at the others. Untick an operating axis to keep its parameter at its design value at every corner, or a named end to leave it out.',
  cornerBase:
    'Where the design is sized — the nominal condition unless you pick another. At every other condition the selection asks about, that same hardware is checked — widths, lengths, currents and gate biases fixed, the operating point re-settled — and the panel reports whether it still complies there.',
  cornerAxes:
    'An operating axis: the design is asked at both of its ends. Untick it to keep the parameter at its design value at every corner — two of four axes give 4 corners in place of 16.',
  cornerEnds: 'A named range end of this sheet. Untick it to leave it out of the corners asked.',
  sweepRange:
    'Also check each design along the sweep at every corner of the operating range the selection counts. Off by default: it multiplies the evaluations by one plus the number of corners. With it off, the chart says those quantities stay at their design values.',
  rangeEditor:
    'The operating range: each axis is a parameter the design must work across, with its low and high end kept as you type them (a number or an expression over the sheet). Every combination of the axis ends is a corner, in the order the axes read each other; a named end sets several parameters at once.',
  cornerDesign:
    'One design, asked about at every condition. “sized here” is the run that chose the widths — the nominal condition, or the only one asked about. “sized at tt” (or wherever it was sized) is that same hardware at another condition: its widths, lengths, currents and gate biases fixed, only the operating point re-settled. A corner is never allowed to re-size the design, because only one chip gets built.',
  compliance: `The engine sizes the design once. It then keeps the widths, lengths, currents and gate voltages, and checks that design at each corner. A corner is one condition with either the design values or one combination of the ends of the operating range. A ${VERDICT_WORDS.compliant} corner meets every critical requirement and every physical limit. A ${VERDICT_WORDS['non-compliant']} corner fails at least one, whatever else is unknown there, or has ${VERDICT_WORDS['no-operating-point']}, or can't hold a required voltage. At a ${VERDICT_WORDS.borderline} corner the worst miss is smaller than the error of the table, so the table can't tell. At an ${VERDICT_WORDS.undetermined} corner the engine has no answer, for example because a search found no solution. A corner that is ${VERDICT_WORDS['not-calculated']} was not run, for example because no table is loaded at its condition. The worst check is read only at corners where the engine calculated every value.`,
  operatingPoint:
    'Every quantity the device’s table gives at the point where it was sized, for the whole device at its width: currents, small-signal conductances, capacitances, the derived figures of merit and the noise densities. Shown for the design where it is sized; a condition that checks the design elsewhere reads its devices at other points.',
  deliveredCurrent:
    'The current delivered into the circuit at each node with an imposed voltage, by the source that imposes it: the sum of every device and source current that meets the node, with its sign turned. Positive where current leaves the source, as at a supply; negative where it returns, as at ground. An output with an imposed voltage and one device on it is listed too: the sheet does not say which imposed voltages are supplies, so the currents are listed, not added up. An imposed node where currents both arrive and leave is not listed.',
  wireLevels:
    'The voltage of every node the wiring check reached, and how it was found: an imposed voltage, or the gate, drain and body voltages of the devices it was reached through, starting from ground or from an imposed voltage. A node that neither of them reaches is listed as not determined.',
  searchRange:
    'Where the engine looked for this solved value, and why there: the range its node can take, between the nodes on either side of it; the lengths or the gm/ID that the device’s table holds; for a voltage that no node limits, 0 V to the largest V_DS in the tables; or the range you gave. Your range is searched first where you gave one; a value found outside it is marked.',
  sweepPlot:
    'What the sweep draws. “margins” draws every check’s margin against the swept value. A named result (one of the sheet’s equations, a value it solves for, or a value one of its blocks provides) is drawn against it. The curve has a gap where the result has no value. The sentences under the chart give the reason. A result that the reason does not touch keeps its value there.',
  wiringState: `This checks that the run's voltages close around every loop and its currents balance at every node. “wiring clean” has nothing to report, and the findings behind “3 wiring findings” are listed below. “wiring partly checked” means that it found nothing, but it could not compare the placements of a device. The notes on the Details tab name the device and the reason. “wiring not checked” means the run had no sized design to check.`,
  sheet:
    'Load a design sheet — a small example or a curated library topology — with variables, author equations, and pass/fail checks with margins, sized on the active device.',
  assumptions:
    'Voltages this design was sized under rather than solved for: the ones the sheet marks “assumed” — an internal stack node, a guessed gate-source drop — that feed at least one device’s sizing. The sheet’s own components determine each of them, but the sheet types a value for now instead of deriving it. The verdict holds only while those typed values are right, so they are listed with it. A voltage nothing on the sheet determines — a supply, an input voltage, an output held by a feedback loop outside the sheet, a voltage across a device whose surroundings are not on the sheet — is one you state, and is not listed here.',
  holdValues:
    'What this design keeps fixed in a corner check, at a range end or another condition. For a node under a transistor’s gate (a cascode’s source, a pair’s tail) it is the gate voltage that puts the node where the sheet states it, and the node is re-solved under it. For a current the design point types (an inverter’s bias), it is the balance of the two currents it sets, zero here, and the current is re-solved to keep it. A gate fixed this way stands in for a bias line that never moves, where a real bias branch would move it with the corner, so every such run says its figures are approximate there (the ≈ on a range-end chip or on the row of a condition checked with hardware sized elsewhere).',
  feasBadge: `The verdict of the sheet follows the worst point that is checked: the design point, each corner of the operating range, and each condition that you check at. The sheet is ${VERDICT_WORDS.feasible} where every critical requirement and every physical limit holds at all of them. It is ${VERDICT_WORDS['non-compliant']} where one fails at any point, or where the sized design has ${VERDICT_WORDS['no-operating-point']} at a corner or can't hold a required voltage there. It is ${VERDICT_WORDS.borderline} where the worst miss is smaller than the error of the table, so the table can't tell. It is ${VERDICT_WORDS.undetermined} where nothing fails and the tool has no answer at some point.`,
  analysisUndetermined: `The verdict is ${VERDICT_WORDS.undetermined}, so no design stands to measure here. The lines under the verdict say why, and what to change.`,
  voltages:
    'Each column is a branch from the supply to ground, drawn to scale. A box is a transistor from its source to its drain. The filled part is its V_DSAT, and the open part is its headroom. The branches that only set gate voltages come last. Click a transistor to see the choices that move its headroom.',
  findRanges:
    'Finds, for each choice, the values at which every critical requirement holds while the other choices stay as they are.',
  findReach:
    'Finds, for each value from outside the circuit, how far it can go with the present sizes while every critical requirement holds. The other values stay as they are.',
  decisionsView:
    'How each result of the sheet moves with each choice you made. Each cell is the percent change of the result for a 1\u00a0% larger choice, from evaluations of the whole design sized and solved again, so it is what the circuit as the sheet describes it does. A result that is zero at the design has no percent change, and its cell is empty with the reason under the pointer.',
  propertiesView:
    'Which property of which transistor each formula leans on, and how hard. Each cell is the percent change of a result when one small-signal property of one device is 1\u00a0% larger and everything else is kept as it is: the sizing, every voltage and current, every solved value. It reads the formulas only. A real change of a property also moves the operating point, and that is not in these numbers. A solved value, and a requirement on voltages or regions, is not shown as a row: no property moves it here, and a 0 would say the hardware does not care. One sizing placed twice moves in both places together.',
  evaluating:
    'This sheet is evaluated in the background, so the page stays responsive while it runs. The numbers on screen are the last finished answer and update when the next one arrives; an edit made in the meantime cancels the run it makes out of date.',
  sheetSweep: `This sweeps one value across its range and plots each requirement's margin at one condition. The sentence under the chart says where the sheet is ${VERDICT_WORDS.feasible}, or where the hardware sized at another condition is ${VERDICT_WORDS.compliant}. While the box for the corners is off, each design is calculated at its design values only, and the sentence says so.`,
  sheetSweep2:
    'This adds a second value and maps where every critical requirement passes when the two values move together. The other choices stay as they are.',
  drawMap:
    'This calculates the map from complete designs. It can take several minutes with many conditions, and you can stop it.',
  mapAt:
    'The map checks each design at the same conditions and the same ends of the operating range as the verdict. A click opens “Check at”, where you change them.',
  mapColour: `This colours the ${VERDICT_WORDS.feasible} part by one result of the sheet, or by the total gate area. The colour is read between the calculated designs.`,
  mapRoom:
    'How far both choices can move at the same time before a requirement fails. A length counts up to the last one in the table that passes.',
  mapSmallest: 'The design with the smallest gate area that was found on the map.',
  simplification:
    'Declare a simplification on the whole sheet: drain effects ignored. Each transistor it covers that is not diode-connected is read with its drain held at its own gate voltage, or at the drain voltage typed, which removes channel-length modulation and DIBL. One typed voltage holds both channel types, so on a sheet with both a block’s own declaration often suits better. The sheet is then also solved on that simplified circuit, and the full circuit’s searches start from the values found there; the design is still solved on the full circuit, and the simplified circuit is reported apart, below the checks. A declaration on a block covers that block and the blocks below it, and the nearest declaration wins.',
  blockSimplification:
    'Declare a simplification on this block: it covers the block and the blocks below it, and is nearer than the sheet’s. The typed form holds each covered drain at the voltage typed, in the sign its table keeps, so it belongs on a block of one channel type. Left to inherit, the block is covered by the declaration above it, if any.',
  blockDevice:
    'Size this block against a specific loaded device — load the other table first (Load tables in the header; loaded tables accumulate, and the Viewer row’s Device select lists every device), then pick it here (e.g. the PMOS table for a mirror load). Left unset, a block inherits its parent’s device: the active device for a block on the sheet itself, the enclosing block’s for one nested inside another. A block inside a referenced sheet belongs to that sheet and cannot be rebound here — detach the reference to make it local.',
  // design-sheet vocabulary (check kinds, statuses, composition, bias, param roles)
  checkKind: `A box with a tick marks a critical requirement. If it fails, the design is ${VERDICT_WORDS['non-compliant']}, or ${VERDICT_WORDS.borderline} where it fails by less than the error of the table. Without the tick the requirement is advisory. A missed one is named beside the verdict and never decides it. A physical limit has no box, because it always decides.`,
  withinTableError:
    'The check holds, but its margin is smaller than the estimated table error of the margin. The table is too coarse at this point to decide the check.',
  amber:
    'The check holds but by less than the near-miss margin (5\u00a0% unless the solver settings say otherwise) — a near-miss worth a look. A spec set by its own givens snaps to amber instead of coin-flipping pass/fail on rounding.',
  checkNa: `A side of this check has no number, so the check is ${VERDICT_WORDS['not-calculated']}. It never counts as a pass. A critical requirement with no number leaves the verdict ${VERDICT_WORDS.undetermined}, unless a different one fails. An advisory requirement with no number decides nothing.`,
  provide:
    'Names this block exposes to a parent sheet. The parent reads each as child__name and writes its own math over it — scalar composition, no circuit solving.',
  copyResults:
    'Copy every computed value of this sheet (and its children, child__-prefixed) as name/value text — the numbers, where the ⤓ json export is the recipe. Comment lines (#) above them carry the verdict and the condition it was asked at, and everything the numbers rest on that the sheet did not state: noise estimated or read by a lesser form, a corner or temperature filled in, a bias left at its default, an assumed input, a coordinate read at the edge of the table, and every warning.',
  refBlock:
    'This block is included by reference from the sheet library — its internals live on the referenced sheet and track its edits (unless the document also embeds a pinned copy, which then wins). Param overrides still apply; detach to make a local editable copy.',
  detachRef:
    'Replace the reference with an embedded copy of the resolved sheet. Locally editable from then on, but edits to the library sheet no longer flow in.',
  exportSheet:
    'Download this sheet as JSON, exactly as authored — references stay references (share it alongside the sheets it refers to).',
  restoreAccept:
    'Evaluate the sheet as this build could restore it, without the pieces it could not read. That makes the restored sheet your document: the stored one is replaced, as by any edit. Export the stored copy first to keep it.',
  restoreHeld:
    'The stored sheet could not be restored whole, so its evaluated numbers are not offered for copying or flattening while the stored copy is kept. Edit the sheet to make the restored copy your document.',
  exportStored:
    'Download the sheet exactly as it was stored, including the pieces this build could not read.',
  netlistCompare:
    'Compare the circuit of this sheet with the netlist of a schematic. It finds each transistor by its type and connections, and lists every place where the two differ. A schematic can hold older sizes, so only the ratios of mirrors and matched pairs count. It says nothing about whether an equation is right.',
  exportSpice:
    'Write the design as a netlist for ngspice, HSPICE or Spectre from the run on screen: every sized transistor with its width and length on the sheet’s nodes, the resistors, capacitors and sources as drawn, and a source for each node voltage the sheet holds and each port. Written only for a design the engine found, with its verdict in the header; a simulator confirms it.',
  exportFlat:
    'Download a flattened copy: every referenced block inlined. Self-contained and frozen — later edits to the library sheets it referenced no longer change it.',
  userSheets:
    'Sheets you imported (.json). They join the picker and the reference library: a sheet can name one as user/<name> (or its bare name) in a `ref`. Kept across reloads. A stored sheet this build cannot read whole is listed with what it could not read, kept as it was stored, and neither offered nor resolved by reference until it is imported again.',
  givensBias:
    'The operating point (vds/vsb, signed) this block is sized at. gds shifts ~4–5× across vds, so each device states its own; body bias (vsb) defaults to 0. Edit to override. Clearing the body bias reverts it to 0; the drain bias cannot be left empty.',
  givensAssumed:
    'A coordinate marked ? was not declared by this block — the engine filled it in. That is right for a common-source device or a rail-referenced mirror, and wrong for a differential pair, cascode or source follower, where the source floats above the bulk. Declare vsb in the givens if this device is one of those.',
  givensBeyond: `This bias lies beyond the device's table, so the device is not sized. Everything that reads the device is ${VERDICT_WORDS['not-calculated']}. Set a value the table holds, or load a table that reaches it.`,
  beyondTable: `The design asks this device for a point its table does not hold, so the device is not sized. Everything that reads it is ${VERDICT_WORDS['not-calculated']}, and the verdict is ${VERDICT_WORDS.undetermined}, not ${VERDICT_WORDS['non-compliant']}. The numbers show what was asked and what the table holds.`,
  givensNeeds:
    'This block must state this bias but hasn’t, so sizing fails closed. A drain bias (vds) has no default on any table: every sized device states one, or declares a diode connection. A body bias (vsb) left out means 0, and the table was not taken there. Set a value here; the table has to sweep that bias, or have been taken at exactly that value.',
  lengthChoice:
    'Who sets this length. typed = you type it. shortest or longest = the app finds the length nearest that end at which every critical requirement passes, and finds it again after each edit.',
  foundLength:
    'This length is found from the requirements of the sheet, so it takes no typing. To type it, choose “typed” in the list beside it.',
  solvedParam:
    'The tool finds this value, so you cannot type it or sweep it. It stands for a result of the sheet, for example in a bias loop. Where that result does not depend on this value, the tool calculates it. Otherwise it searches between the minimum and the maximum until the two agree.',
  constrainedParam:
    'The tool finds this value, so you cannot type it or sweep it. At this value the constraint of the parameter holds. For example, the tail voltage puts the input common mode at CM_dc. Where the constraint gives the value directly, the tool calculates it. Otherwise it searches between the minimum and the maximum first. For a node voltage, it then searches the rest of the range that the node can take. To move this value, change the other side of the constraint.',
  constraintNotMet:
    'The engine found no value for this parameter, so none is shown. The lines under the verdict say why, and what to change.',
  operatingRange: `Each chip checks this fixed design at one corner of the operating range: a corner of its axes, or a named end. A ${VERDICT_WORDS.compliant} corner meets every critical requirement and every physical limit. A ${VERDICT_WORDS['non-compliant']} corner fails one, and the chip names it. At a ${VERDICT_WORDS.borderline} corner the miss is smaller than the error of the table. At an ${VERDICT_WORDS.undetermined} corner the engine has no answer, and a corner that is ${VERDICT_WORDS['not-calculated']} was not run. The chip says why.`,
  paramRole:
    'spec = the requirement (supply, load, targets) an adopter retargets freely; choice = the author’s decisions (gm/ID, L, bias current) tuned to meet it.',
  foundGroup:
    'Nobody types these values. The tool finds each one, for example the voltage of the tail node. Where a search found the value, the line under it gives the range that was searched.',
  exampleSpec:
    'The specification this sheet opens with — supply, load and the targets it is checked against. Each target is a plausible number for a circuit of this class, chosen so the example evaluates; it is not a requirement of the circuit or of any application. Replace every one with your design’s own before reading a verdict as yours.',
  worstAt: `This is where the requirement comes closest to failing, or fails worst, over every corner measured. Only corners where the engine calculated every value are read.`,
  sweepAt:
    'The condition the chart is drawn at. At the sizing condition, the design is re-sized for each value of the choice. At another condition, the design is sized at the sizing condition for each value of the choice and then checked here unchanged — widths, lengths, currents and gate biases fixed — so the curves are that design’s margins here.',
  solverSettings:
    'The tolerances and caps every sheet evaluation and the topology picker run under. Each starts at the value the engine was built and tested with; a changed one is kept in this browser only, marked here and on every sheet panel, and can be reset alone or with the rest. Clearing the bench resets them too.',
  pickerBudget:
    'Each sheet the topology picker searches gets a bounded search: this much wall clock or this many evaluations, whichever runs out first. On a small table the evaluations bind; on a full PDK table, the clock. A changed value is kept in this browser only.',
  solverNonDefault:
    'At least one solver setting differs from its default, so these numbers can differ from the same sheet evaluated with the defaults. Settings (the ⚙ in the header), under Solver, lists which.',
  custom: 'Type any expression over the device quantities and constants (e.g. gm/(2*pi*cgg)).',
  bind: 'Enter exactly two of gm/ID, f_T, gm/g_ds, I_D, gm, W; everything else — including the geometry — is solved at this L.',
  bindPoint:
    'Where on the curve the device sits, which is your choice. Each of these is width-independent, so any ONE of them pins the operating point (and the other two follow) without saying how big the device is. Enter the spec you actually have: f_T for a speed target, gm/g_ds for a gain target, gm/ID to work the efficiency axis directly. If the target is out of reach at this L, the lengths that do reach it are listed.',
  bindSize:
    'How big the device is, which follows from your targets. For example, GBW and the load capacitance give gm, and the slew rate gives the current. Pick ONE to scale the operating point above into a real device — or two of these on their own, which pins the operating point between them (gm and I_D fix gm/ID; W with either fixes a current or transconductance density).',
  noise: 'Input-referred noise at the sized gm: thermal density and the total RMS over the band.',
  noiseSource:
    'Where the thermal-noise figures come from: “measured” reads γ from the drain noise the table stores (sth), “γ from the table” from its own gamma column, and “estimated” uses γ = 1.0 because it stores neither — which can be well under the real noise of a short-channel NMOS (about 60\u00a0% of the power for sky130’s at gm/ID 12). The channel’s noise is 4kTγ·(gm + gmb). “No gmb column” names the figures that had to leave the body-effect term out: still the table’s own noise where γ is measured, since γ then carries the term, but low by the factor 1 + gmb/gm in power where γ is the estimate; a stored gamma column is right there only if it was built against gm alone. “At 27\u00a0°C (assumed)” means the table declares no temperature (# temp:), so kT is taken at the 27\u00a0°C default. Hover a sheet’s noise line for each fallback in full.',
  passthrough:
    'Columns the table carries that the format has no name for, which the sheet reads under their own names — or as table__<name> where the sheet already uses the name (a param, an equation, a block’s value, a constant such as k), so the sheet’s meaning stands and the column stays readable. Each is read as characterized — at the characterization width w0, not rescaled to the sized width W, because nothing says how it scales. Where one is per unit of width, scale it yourself with W/w0.',
  fco: 'Flicker (1/f) noise corner frequency f_co (Hz). Read from the table where it stores flicker and thermal drain noise (the frequency where the two are equal at the sized point, so it follows the operating point), else from the device’s # FCO: header, else a generic 1\u00a0MHz that is not this device’s — the line under the field says which. A value typed here replaces it until the device changes.',
  band: 'Integration band [f_lo, f_hi] (Hz) for the total RMS input-referred noise.',
  matching:
    'Pelgrom mismatch budget on the sized geometry: σ(V_th) of one device, the offset of a matched pair, and σ(I)/I of one device.',
  // topology picker (design-type search)
  picker:
    'Which design-type to start from. Type the spec you have — supply, load, gain, bandwidth, slew, noise, offset, common-mode range — and every amplifier and buffer sheet in the library is searched against it on the active device: does it close, at what quiescent current, with which settings of its choices, and what binds it. A screening instrument, not an optimizer — it finds starting points that close and names their costs; the design still happens in the sheet. The search moves the choices at the design point. Its last step checks the design at each corner of its operating range too, and lowers the current as far as the design still passes at all of them. Other process conditions are checked on the sheet that you open. Each field is optional: an empty box means "not my requirement", and the sheet keeps its own default.',
  pickerCritical: `With the tick, a design that misses this target is ${VERDICT_WORDS['non-compliant']}. Without it, the target is advisory. The design can then be ${VERDICT_WORDS.feasible}, and its row names the miss.`,
  pickerMargin:
    'The worst margin of a critical requirement or a physical limit at the point reported — how much room the design has left where it is tightest, or how far it is from closing. A margin quoted on a sheet that did not close belongs to the last point the search reached, not to the design: it moves when the budget moves, so read the cause beside it before chasing the number.',
  pickerCaveats:
    'What this result rests on that the spec did not state, from the evaluation that produced it: a device whose noise is the γ = 1.0 estimate or a form without the body-effect term, a table read at a corner or a temperature it did not declare, a bias left at its default where the wiring does not set it, a DC input the sheet assumes, or an operating point read at the edge of the table instead of where it was asked. Open the sheet to see each where it applies.',
  pickerSearch: `How the search went: closed (it found a ${VERDICT_WORDS.feasible} design), ran out of time or of evaluations (it reached a limit with choices still untried), did not close (it found none from this starting point), or not searched (the sheet could not be searched here). A search that found no design does not show that none exists. A search that closed can also run out before it found the lowest current that passes, so a lower current may then pass too. The chip above it is the verdict on the design where the search stopped.`,
  pickerVerdict: `The verdict on the design where the search stopped, not on the design type as a whole. A ${VERDICT_WORDS.feasible} design passes at its design point and at each corner of its operating range, at the condition named on the button. A search that did not close was not shown to be impossible: an ${VERDICT_WORDS.infeasible} point here proves only that no design exists at those values.`,
  pickerCoverage:
    'How many of the fields you typed this sheet actually has a parameter for and treats as a requirement you set. A sheet that consumed two of your ten is answering a smaller question than one that consumed ten, so the two are not comparable and are never ranked against each other. Hover for what was dropped and why — including a field whose name matches but whose unit does not (a noise density is not an integrated RMS), and one the sheet chooses for itself rather than taking from you.',
  copies:
    'The table is characterized at one width, and sizing scales it by width. A single wide device does not scale that way: it can be off by tens of percent in moderate inversion. Build the width as this many copies in parallel, each the sized W divided by the count, so the total is the sized W. The count is the sized W over the table width, rounded, and never so large that a copy is below the smallest width of the table. Each copy then differs a little from the table width, by the percentage shown. The netlist export writes the same copies, except that transistors that match share one width of copy.',
  avth: 'Pelgrom V_th matching coefficient A_Vth (mV·µm) of a matched pair: σ(ΔV_th) ≈ A_Vth/√(W·L). One device has 1/√2 of that. If your PDK gives the spread of one device, multiply it by √2. Read from the device\u2019s # AVT: header when it has one; otherwise a generic placeholder, said beside the field — replace it with your PDK\u2019s measured value.',
  abeta:
    'Pelgrom current-factor matching coefficient A_β (%·µm) of a matched pair: σ(Δβ/β) ≈ A_β/√(W·L). One device has 1/√2 of that. If your PDK gives the spread of one device, multiply it by √2. Read from the device\u2019s # ABETA: header when it has one; otherwise a generic placeholder, said beside the field — replace it with your PDK\u2019s measured value.',
};

/** The solver settings page: each setting's name, the unit its value is in (none for a count or a
 *  plain fraction), and what it decides, in one sentence. Keyed by the core's Settings fields. */
export const SOLVER_HELP: Readonly<
  Record<keyof Settings, { label: string; unit: string; text: string }>
> = {
  solveTolRel: {
    label: 'solve tolerance',
    unit: '',
    text: 'How close a solved value must land to its answer, as a fraction of the answer. It is never more than this fraction of the stated min–max range. Where the range reaches zero, as a node voltage usually does, it is this fraction of the range.',
  },
  solveSweeps: {
    label: 'rounds for linked unknowns',
    unit: '',
    text: 'How many rounds of one-at-a-time searches a group of three or more solved values that depend on each other gets before the sheet reports that they did not settle. A pair is found by a search inside a search, which takes no rounds.',
  },
  solveEvaluations: {
    label: 'evaluation budget',
    unit: '',
    text: 'How many evaluations one design, with all of its blocks, may spend on its searches before it stops and says the budget ran out.',
  },
  inwardSteps: {
    label: 'steps in from a range edge',
    unit: '',
    text: 'The most times a search halves its way in from an end of its range where nothing can be evaluated, looking for the nearest point that can. It stops sooner, once that point is placed to within the search tolerance.',
  },
  kclTolRel: {
    label: 'current-balance tolerance',
    unit: '',
    text: 'How large the currents meeting at a node may fail to add up to zero, as a fraction of the largest of them, before the wiring check reports it. A stated drain current may differ from the one that its node gives by the same fraction.',
  },
  closureTol: {
    label: 'loop-closure tolerance',
    unit: 'V',
    text: 'How far apart two statements of one voltage may be — around a wiring loop, or between two placements of one device — before the wiring check reports that they disagree.',
  },
  nearMiss: {
    label: 'near-miss margin',
    unit: '',
    text: 'A check that passes by less than this fraction of its limit is marked as a near miss (amber).',
  },
};

/** The title of a verdict that only a proof gives. */
export const VERDICT_TITLE = {
  infeasible: 'The engine proved that no design exists.',
  'no-operating-point': `The hardware sized at another condition has ${VERDICT_WORDS['no-operating-point']} at this condition.`,
} as const;

/** What the panel says before the engine has given a verdict for the sheet. */
export const NOT_YET = 'The engine has not calculated this sheet yet.';

/** What the panel says under a run that did not complete, above the values it calculated. */
export const PARTIAL_VALUES = `The run is not complete. Some values below are ${VERDICT_WORDS['not-calculated']}.`;

/** The topology picker's per-sheet search bounds, as Settings shows them beside the solver's. */
export const PICKER_BUDGET_HELP: Readonly<
  Record<'msBudget' | 'evalBudget', { label: string; unit: string; text: string; floor: number }>
> = {
  msBudget: {
    label: 'picker time per sheet',
    unit: 'ms',
    text: 'The wall clock the topology picker allows each sheet before its search stops and says so.',
    floor: 10,
  },
  evalBudget: {
    label: 'picker evaluations per sheet',
    unit: '',
    text: 'The sheet evaluations the topology picker allows each sheet: the bound that stops a search first on a small table.',
    floor: 1,
  },
};
