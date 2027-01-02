# User interface guide

This guide states the decisions that shape the screens of the web app in `web/`, and the reason for
each decision. Read it before you change what the app shows. If your change makes a new decision,
add the decision here in the same pull request, so the guide stays the complete list.

The design review of a change to the user interface compares its screenshots with this guide and
with the design mock for the change. `CONTRIBUTING.md` gives the steps of that review, and the
widths and themes of the screenshots. Each rule here names the file or the CSS class that carries
it, so you can check the rule against the code.

## What the app shows

The top of the window has three rows, and the selected view fills the space under them. The first
row is the header. It shows the title, the selected process, the Load button and a gear that opens
the settings. It also shows one chip for each loaded device of the selected process, and one chip
for each loaded [condition](terms.md#condition) of the selected device, for example slow-slow at −40
°C. The second row is one line that counts the problems that the data-quality checks found in the
loaded tables. The third row holds the tabs of the views.

The app has three views. The Viewer works out one transistor from any five values that you give, and it
shows the charts of its table beside the fields. It can also show a transistor of an open sheet. The Sheets view shows one design with its
[sheet](terms.md#sheet). The sheet has the circuit, the equations and the requirements, and the
[design](terms.md#design) has the numbers of the designer. The Picker
searches the library of sheets for a circuit that meets your specification.

The sheet panel starts with the verdict of the design. The five verdicts are compliant, borderline,
non-compliant, no operating point and undetermined, and `CLAUDE.md` defines each one. The engine can also
check a sized design, which is a design with fixed sizes, at a different condition. Each point that is
checked gives a verdict in the same words, and the verdict of the design follows
the worst point. Two large tabs, [`This design` and `This topology`](#this-design-and-this-topology),
stand above that verdict. `This design` is about the numbers that you typed, and `This topology` is about
what the circuit can do with other numbers. Under the verdict, four smaller tabs divide
`This design`. The Design tab has the requirements and the equations beside the parts of the circuit, and each row has its result. The Sweep tab holds the margin chart and the
map. The Sensitivity tab shows how far each choice can move, and how the results move with it.
The Details tab holds the values, the node voltages, the operating points and the notes.

## The motivations behind the decisions

Each rule in this guide follows from one of the motivations below. When you meet a case that no rule
covers, decide it from these motivations. Each motivation names its source. Where `CLAUDE.md` has no
rule for it, the motivation is a decision of this guide.

1. **The designer must be able to trust every number on the screen.** A designer sizes real circuits
   from these numbers. A wrong number that looks correct is therefore the worst fault that the app
   can have. This comes from three rules in `CLAUDE.md`. The engine falls back but never silently,
   it withholds what is not determined, and it never repairs data silently. So the screen never
   shows a stored or default number in place of a result. It also marks each place where the engine
   used a lesser form of a definition. An example is a thermal-noise estimate that assumes γ = 1,
   because the table lacks the column that the full definition needs.

2. **A verdict is a claim with an exact meaning.** No operating point means that the engine proved that no
   voltages and currents fit the values. Undetermined means only that the engine found none. A designer acts
   differently on each, so the screen must keep them apart. This comes from the five verdicts in
   `CLAUDE.md`. So each verdict has its own glyph, word and look. For the same reason, the values of
   a simplified circuit never look like the design. A simplified circuit leaves out an effect that
   the designer names, for example channel-length modulation. This comes from the rule in
   `CLAUDE.md` that a result says which circuit each statement is about.

3. **The designer must be able to read the answer at a glance.** The design loop runs from the
   tables with no simulator, so a designer changes a value and reads the result again and again.
   This comes from the opening of `CLAUDE.md`. So each number sits beside the thing that it
   describes. Each row has one main line with its name, its value and its state. A second line can
   give detail in full, and the explanation of a row is one click away.

4. **Nothing is hidden from the designer.** Characterization data is often under a non-disclosure
   agreement, so the designer must see what the app stores. The designer must also see what the app
   cannot do, and why. This comes from two rules in `CLAUDE.md`. The app runs only in the client,
   and it falls back but never silently. So stored data is always visible, and a control that you
   cannot use stays in place with its reason. A missing column says what it costs.

5. **The designer's entries belong to the designer.** The app never changes a value that the
   designer typed. A value that the app guessed never looks like a value that the designer declared.
   This is a decision of this guide. So a process switch leaves typed values alone, and a refused
   entry keeps the old value in force. A value that the importer filled in shows in grey.

6. **The app works offline, from one file.** The offline build is one HTML file that holds
   everything, for machines with no network. This comes from the rule in `CLAUDE.md` that the app
   runs only in the client, with no network after it loads. So the app loads nothing
   while it runs. Its text uses the fonts of the operating system, and the file holds one small font
   for the brackets and roots of equations.

7. **Every designer can read and reach everything.** Some designers cannot tell colours apart. Some
   use only a keyboard, and some use a tablet. This is a decision of this guide. So colour is never
   the only sign of a state, and each reason opens on a click or a key, never only on hover. Each
   screen also works at 400 px wide.

8. **Each text is written for a reader with no context.** A message says what happened and what to
   change, in words that an analog designer knows. This comes from the writing rules in `CLAUDE.md`.

## Principles

These rules apply to every screen.

**Put each number beside the thing that it describes.** A value shows in its own row or field, with
its unit. You then never look for its name in a different place.

**Keep the explanation one click away.** A row has one main line, which holds its name, its value
and its state. A second line can give the detail that you act on, for example the worst condition of
a check. No line cuts its text with an ellipsis. The sentence that explains the row opens from a
`why` button (`Why.svelte`, `.swhy`, `.cwhy`) or from a help mark.

**Show a value or a mark before you write a sentence.** By default, a screen holds labels, values
with their units, limits and marks, because a designer reads these faster than prose. A label can be
a short phrase, such as `gain sets it`. For example, a table error shows as `± 1.1 %` beside its
value, and no sentence says that the value may be wrong. Write a full sentence only for these
things, and keep it short:

- the answer that a chart or a map gives
- the reason why a result is undetermined or not calculated, which opens from `why` in a table cell
- a proof that the design has no operating point, which opens from `why`
- a finding that the designer must fix, with the item, what is wrong with it and the fix
- a question that the designer must answer
- the result of an action, or the reason why a control or an entry is refused

Any other explanation opens on a click or a key. If it changes nothing that the designer does, leave
it out. A warning about the data always keeps a mark on the screen, and so does a lesser form of a
definition. The sentence behind the mark opens the same way.

**Use the status colours only for a state.** Each of the four status colours marks one kind of
state:

- `--ok` marks a compliant design or point.
- `--fail` marks a non-compliant design or point. It also marks an entry that you must correct.
- `--und` marks an undetermined result.
- `--near` marks a value at or past a limit, for example a value outside its own sweep range. It
  also marks a result that used a lesser form of a definition, and a borderline design or point.

No operating point has no status colour, because it is a proof about the whole design and not one
requirement that failed. Its badge and the first word of the row under the title are in ink. Each state also has its own glyph and word (`.g`, `verdict.ts`), so colour
is never the only sign. The chart colours `--s1` to `--s4` and the colormap of the Viewer only tell
lines apart, and they never mark a state.

**Show a simplified circuit as a step toward the design, never as the design.** The engine solves
the simplified circuit apart. If the search on the full circuit gives no answer, it starts again from the
solution of the simplified circuit. The values of the simplified circuit have their own colour (`--sim`,
`--sim-tint`) and no status colour. They never enter a field, a check, a verdict or an export. Only a
proof on the simplified circuit can decide a verdict, and the line then names that circuit (see
[the simplified circuit](#the-simplified-circuit)).

**Say why a value is missing.** If a value depends on a structural problem in the sheet, the engine
does not calculate it. The screen then shows "not calculated" and the reason. It never shows a
stored or default number in that place.

**Use the tokens, never a literal value.** The tokens in `web/src/app.css` are the only source of
colours, type sizes and spacing. A component never writes a literal colour, because the dark theme
and the text contrast exist only in the tokens. Muted text uses the `--muted` and `--faint` colours
and not an opacity, so its contrast is known. This guide names the tokens and does not repeat their
values, so a change to a token needs no change here.

**Hold the contrast that each mark needs.** Text holds a contrast of 4.5:1 against its ground, and
a field edge or a chart mark holds 3:1. Each token holds its ratio against `--bg` in both themes.

The series colours `--s1` to `--s4` also stay apart for a reader with a colour-vision deficiency,
with one exception. In the dark theme, the blue `--s1` and the magenta `--s4` are close for
deuteranopia, at about ΔE 6. This is allowed, because each line also has its own label, and each
series of the Viewer also has its own dash and marker.

## Design language

The app draws every screen with a small set of marks. Each mark has one meaning on every screen, so a
designer who learns a mark once can read it anywhere. Each mark below names the motivation that it
serves. When a new screen needs a look, take it from these marks. If no mark fits, add a mark here
with its meaning, in the same pull request.

1. **The weight of the ink shows how much a value holds.** Full ink is a value that the engine
   calculated or that the designer typed. Muted ink is context, for example a unit, a search range or
   a group heading. Faint italic marks a place where no value exists, and the words "not calculated"
   and the reason stand there (`.v-none`). So a missing value never looks like a small value. This
   serves motivations 1 and 4.

2. **The edge of a box shows who sets the value.** A solid edge with a heavier bottom edge is a
   field that you type into (`.fld`). A value that the engine found sits on the sunk ground with no
   edge, because you cannot type there (`.fld.solved`). A length that the
   [search](#a-length-found-from-the-requirements) found looks the same. A field has the same edge whoever filled in
   its value, so a value that the importer filled in never looks like a value that you declared.
   In the light theme, the ground is a pale grey-blue (`--bg`), and a field stays white
   (`--field`), so a field stands out from the ground. This serves motivation 5.

3. **A dashed line means that a thing is open or does not decide.** An undetermined verdict
   (`.v-open`), a point that the engine did not run, a length that the search has not found yet, the
   line of an advisory requirement on the margin chart and an empty screen with no data all use a
   dashed line. A dashed line never marks a failure, because an open question is not a
   warning. Inside a chart of the Viewer, a dash pattern only tells series apart. This serves
   motivation 2.

4. **Hatching means that no number exists in that place, and dots mark a failure.** The margin chart
   hatches each part that the engine did not calculate, so a gap never looks like a margin. The bar
   of a found length hatches the lengths that the search did not try. The bar of the input range
   hatches the part past the end of a table. The map of two choices hatches the part that is not
   calculated yet. A cross-hatch marks a proof that no operating point exists, and nothing else. Dots in
   the `--fail` colour mark a non-compliant part of the margin chart that no line shows, and the band
   below 0 under the physical limits. [The margin chart](#the-margin-chart) gives the place of each
   mark. This serves motivation 1.

5. **A dotted edge and the ≈ sign mark an approximation.** The values of a simplified circuit have a
   dotted edge in the `--sim` colour, and they are italic and marked ≈. A line that states a lesser
   form of a definition starts with ≈, for example the noise line `≈ estimated, γ = 1.0`
   (`approx.ts`). So does the value of a [node capacitance](#the-design-tab-of-a-sheet-with-a-circuit)
   that reads a lesser form, and the value of an equation that reads that capacitance. Such a value has
   its mark wherever it shows, for example in its equation, in a requirement on it and in the row under
   the title. A dotted underline under a word is a different mark. It means that a click on the
   word explains it. This serves motivations 1 and 2.

6. **Each glyph has one meaning.** ✓ marks a compliant design or point, ◐ a borderline one, ✗ a
   non-compliant one, ⊘ a proof that no operating point exists, ? an undetermined result and — a result that
   the engine did not calculate (`verdict.ts`). ≈ marks an approximation. ! marks a value at or past
   a limit, and a warning, for example of the data-quality checks. A circled i marks a note. A glyph
   always comes with its word, so a glyph is never the only sign. This serves motivations 2 and 7.

7. **Colour adds meaning only through a token with one role.** The four status colours mark a state,
   as "Use the status colours only for a state" says. `--accent` marks only what you can act on and
   the focus, which includes the row that a click on its name brings into view. That row holds
   `--accent-tint` for 1.2 s and then drops it in one step (`.sflash` in `SheetPanel.svelte`). On
   that tint, each status colour in the row keeps the 4.5:1 that text needs. `--sim` marks only
   the simplified circuit. The series colours `--s1` to `--s4` only tell lines apart. A component
   that needs a new role adds a token with that role. This serves motivation 7.

8. **The screen moves only to show that work runs.** A busy line pulses while the engine works
   (`.sbusy`), and nothing else moves. Under the setting for reduced motion, the busy line stays
   still. This serves motivation 3, because motion pulls the eye away from the numbers.

## Numbers and text

The app uses two font families. Words and equations use `--sans`, and each value, unit and scripting
name uses `--mono`. Both fonts come with the operating system. The offline file also holds a font of
4 kB with only the brackets, bars, root and parallel sign of equations, because some computers have
no font whose signs grow. It is a subset of STIX Two Math, and the file holds its licence
(`web/src/fonts/OFL.txt`).

The type scale has six tokens. `--t-title` is for the titles of sheets and screens. `--t-note` is
the smallest size of the scale, at 11.5 px. Only secondary notes use it, for example a search range
or the reason under a disabled control. Rows, labels and buttons use `--t-row`, and values use
`--t-value`. Group headings and the text of chips use `--t-head`, and the row under the title uses
`--t-verdict`. Chart axis titles use `--font-axis-title`. The setting `--font-ui` scales the whole
interface, and `--text-scale` scales only the text of the panels. Spacing uses `--s-0` to `--s-6`,
and fixed heights use the `--h-` tokens.

Each value goes through one formatter, so the same quantity always reads the same way. The formatter
is `formatQuantity` and `formatDisplay` in `src/units/`, and `valueText` and `fieldText` in
`web/src/eng.ts` call it. It obeys these rules:

- A value has four significant figures and an SI prefix on its unit, for example `750 mV` or
  `3.168 MHz`.
- A no-break space (`UNIT_SPACE`) joins a number to its unit, so a line never breaks between `20`
  and `mV`. A field uses an ordinary space, because you type and copy its text. A unit never breaks
  either, also after the slash in `nV/√Hz`.
- A negative number on the screen uses the true minus sign U+2212 (`MINUS`). A netlist or an export
  uses the ASCII hyphen, because a program reads it.
- A pure number has no prefix, so it reads `0.5179` and not `517.9 m`. A prefix with no unit after
  it looks like a unit. A value in `V/V` or `A/A` is a pure number.
- A pure number uses an exponent only below 0.001 or from one million up, for example `2.5e-6`.
- A gain with a display unit reads `23.52 dB`.
- A number in `1/V` reads `9.002 /V` in a sentence or on a chart, and it has no prefix
  (`valueWithUnit` in `labels.ts`). A unit alone reads `1/V`, for example in an axis title. A field
  shows `12 1/V`, because you type and copy its text.
- A field whose label gives the unit shows the number with its prefix only, for example `30 n`. In a
  field, `M` and `meg` mean mega, and `m` means milli.
- On a linear axis, each tick uses the prefix of the largest tick, for example `0.85`, `0.9` and
  `1`. The axis title gives the quantity and the unit. On a log axis, each tick has its own prefix,
  for example `10 m`.
- A relative change has two decimals, a sign and the true minus (`signedRatio` in `labels.ts`). A
  change that rounds to zero reads a faint `0.00` with no sign, so rounding noise never looks like
  an effect.
- A condition reads `ss · −40 °C` (`conditionText` in `src/corners/index.ts`). The stored key keeps
  the spelling of the file, so only the display changes. No-break spaces join the corner, the dot
  and the temperature, and they join the temperature to its unit (`CONDITION_SEP` in
  `src/condition.ts`). A further dimension joins its name to its value the same way, as in
  `vdd 1.8`. A comma and an ordinary space come before that dimension, so a line can break there.
- A name stays on one line with its value. No-break spaces join the name, the equals sign and the
  value, as in `CM_dc = 1.7 V` (`rangeEndNames` in `src/sheet/types.ts`). The name of the design
  point and the line that undoes a click on the map follow the same rule. So does the current
  delivered at a node with an imposed voltage, as in `vdd 38.96 µA`.

**A number has its own field, and it never stands inside a sentence.** The name stands above the number, small and
grey (`FieldRow.svelte`). A designer looks for one number at a time, and a sentence hides it. The row under the title
of a sheet has this form. The list behind `why` is an explanation, so it can have sentences with numbers.

- A name uses `--t-note` in `--muted`, and it is a link where the name leads to a row. A value uses `--mono`.
- A thin line parts two fields. A field that belongs to the one before it, such as `and W`, has no line, and the two
  stay side by side where the row breaks.
- A number that a press types into the design is blue.
- A reason without a number is text, with nothing above it. It stays one field, for example `change one of the two, or
  swap the drain and the source of M2`.
- A value in words has the font of text, for example `simulate: the design`. A value with a number or the name of a
  node uses `--mono`.

In this file, `limit: 0.9 V` stands for a field with the name `limit` above `0.9 V`, and `|` for the line between two
fields.

The screen names a quantity or a check by its label in the words of the designer, with its unit. The
names of table quantities are typeset, for example with a subscript (`qLabel` in `labels.ts`). The
scripting name of a quantity opens on a click, so you can reach it with a keyboard or a touch. Write
headings, group headings, buttons and count chips in sentence case, for example `Load tables`.

### Equations

An equation shows in typeset form, with fraction bars, roots, powers, subscripts and ∥ for parallel
resistances, because a designer reads that form faster than the typed text (`Equation.svelte`,
`mathml.ts`). The equations under Values, the relation of a check, a bias that the sheet states as an
expression, and the definitions in the list of quantities use it. An expression inside a sentence of
the engine shows as typed, because a fraction would push the lines of the sentence apart. These rules
hold:

- The browser draws the equation from MathML, so the app needs no library for it.
- The drawing follows the tree that the engine evaluates. A part that the engine calculates first has
  brackets where the form needs them. For example, `(-a)^2` shows as (−a)², and `-a^2` shows as −a².
- A name has the same symbol in an equation and in a label, because both come from `qLabel`.
- The voltage and the capacitance of a node show as typed, for example `V(mir)` and `C(mir)`. A C with
  a subscript is the symbol of a value named `C_mir`.
- A dot stands between two factors only where they would run together, as in g<sub>m</sub>·Rout.
- Text that is no expression shows as typed, in code font.
- The tooltip gives the equation as typed, and a copy of the selection writes it as typed.

A long equation takes the first of these steps that makes it fit:

1. It takes the line below its name, and it breaks before a plus, a minus or a comparison.
2. The terms under a root and the arguments of a function stand one below the other. The outer level
   goes first.
3. The equation scrolls sideways in its own box, and the page never does.

Under Values, each value stands in a column at the right of the equations. On a wide
screen that column ends at 48 rem, so the value stays near its equation. An equation on a line of its
own can use the whole width.

## Components

### The checks and the verdict

The checks table (`table.ct`) puts its rows in two groups. Requirements are the targets of the
application, in the order of the sheet. Physical limits are conditions that must hold for the design
to be physically possible. The colour of the left edge shows the group. Each row shows its margin as
a signed percentage and as a bar (`.bar`). The bar grows from a zero mark, and it stops at −100 %
and at 100 %.

**A transistor that leaves saturation, or is narrower than its table allows, says so under its own
row.** The line shows the point where the transistor is worst, for example `✗ saturation −59 mV at ff,
125 °C`. A headroom is in millivolts, because a designer budgets a supply in millivolts. A width shows
the value, the [smallest width](terms.md#smallest-width) of the table and the difference, as in
`✗ smallest width 380 nm / 420 nm −9.5 %`. A width is the same at every corner, so this line names no
corner. These rules hold:

- A miss that is smaller than the table error has ◐ in place of ✗, and the error stands behind it.
- A transistor that passes shows nothing. The row under the title has the least
  [headroom](terms.md#headroom), and the Voltages view has that of each transistor.
- A transistor inside a block has its line under the row of the block, with its name, as in
  `✗ saturation of ref −12 mV`.

Every other text that gives the margin of a saturation check also gives it in millivolts
(`checkMarginText` in `src/sheet/quantity.ts`). The margin chart keeps percent, because its curves share
one axis. A corner names what fails there. Where nothing but a width fails, it reads `smallest width of
cbp, the same at every corner` (`cornerMiss` in `Corners.svelte`).

The designer marks each requirement as critical or advisory with the box at the right end of its row,
under the heading `critical`. With a tick, a miss makes the design non-compliant. Without the tick,
the requirement is advisory, so it never decides the verdict. The box writes the kind of the check
into the open sheet ([Check kinds](sheet-format.md#check-kinds)). A row keeps its place when you
click its box. A physical limit and a check that the engine adds have no box, because they always
decide. For a screen reader, the label of the box names the requirement, as in `gain is critical`.

A missed advisory requirement has the ✗, the red margin and the red bar of any miss. Only the row of
a critical requirement or of a physical limit gets the failure tint, because only that miss changes
the verdict.

The main line of a check row has the name, the value and the limit, the margin, the bar and the box.
On a phone-width panel, the box stays at the right end of the name, and the numbers go on a line of
their own. A second line under it gives the relation and the worst condition in full. Text in a check row
never ends in an ellipsis, because a cut relation hides the number that the row checks.

**A requirement with `=` shows how far the value is from its limit,** as in `27 % above` or `0.04 % below`
(`checkMarginText`). It has no sign, because `+` means that a requirement holds and `−` that it fails. So `−27 %` for a
gain above its target would read as too low. A range that holds has the same words in grey. A value that is the
limit itself reads `0 %`. A miss has as many digits as it takes to read larger than its tolerance, so a value just past
± 1 % reads `1.03 % above`.

The badge and the row under the title follow the worst point that is checked: the design point,
each end of the operating range, and each condition that `Check at` selects. The first line of this table that
applies decides:

| What the engine found | Badge | Row |
| --- | --- | --- |
| It is proved that no voltages and currents fit the values where the design is sized. | `⊘ no operating point` | `at tt: No operating point \| V_GS of in: ✗ 630 mV −46 mV \| needs: 676 mV \| at V(tail): 0 V \| raise: V(vinp) or gm/ID of in`. A proof that ignores drain effects [says so](#the-simplified-circuit) |
| A critical requirement fails at a point. | `✗ non-compliant` | `at tt: Non-compliant \| target missed: offset ≤ 10 mV \| calculated: ✗ 12.8 mV −28 % \| worst at: CM_dc = 1.35 V` |
| A value that follows from the others is outside its typed range. | `✗ non-compliant` | `at tt: Non-compliant \| I_D of M5: ✗ 40 µA \| end of its range: 10 µA \| widen its range` |
| An input is beyond a supply. | `✗ non-compliant` | `at tt: Non-compliant \| V(cas): ✗ 1.3 V \| limit, vdd: 1.2 V \| passes with V(x): 0.221 V \| or with W of M2: 2.03 µm` |
| The sized design has no operating point at a corner. | `✗ non-compliant` | `at tt: Non-compliant \| no operating point at: ✗ VG = 0.4 V \| V_GS of M1: 400 mV −204 mV \| needs: 604 mV \| at V(x): 0 V` |
| The circuit cannot give a required voltage. | `✗ non-compliant` | `at tt: Non-compliant \| no V(vinn) gives V(out): ✗ 400 mV \| worst at: VDD = 1.62 V` |
| The circuit cannot give a required current. | `✗ non-compliant` | `at tt: Non-compliant \| no operating point with I_D of M5: ✗ 10 mA` |
| A requirement fails beside a required voltage that is just missed. | `✗ non-compliant` | `at tt: Non-compliant \| target missed: gm1 ≥ 155 µS \| calculated: ✗ 141.5 µS −9 % \| at V(out): 0.28 V` |
| No operating point has every transistor in its region. | `✗ non-compliant` | `at tt: Non-compliant \| in and inr are out of saturation at every V(tail) that meets KCL` |
| A corner has no answer, or was not calculated. | `? undetermined` | `at CM_dc = 0.95 V: Undetermined`, then the reason |
| What fails misses by less than the table error. | `◐ borderline` | `at tt: Borderline \| target missed: Av ≥ 23.75 dB \| calculated: ◐ 23.69 dB −1 % ± 5.2 % \| simulate: M1 at L = 300 nm` |
| Every point passes. | `✓ compliant` | `at tt: Compliant \| tightest target: GBW +3 % \| least headroom: tail 32 mV` |

The badge, the word of the verdict in the row, the header of the netlist export and the header of the
copied results give the same word. A designer can copy a netlist from a sheet that fails only at a
corner, so its header says that it fails.

**A finding is a mark with its values.** A finding with a value and a limit has a glyph, the name, the value, the
limit and the difference. The row under the title shows them as fields. Every other place shows them as one line of
text, for example `✗ gain 22.10 dB / 23.52 dB −15 %`. These places are the rows of the transistors, the table and the
chips of the corners, the copied results and the Picker. Both forms come from one record in `src/sheet/`
(`fieldsOf` and `briefLine`), and a script gets both. In a line, the numbers and the difference never part, because a
value without its limit says nothing.

- One hint can follow, and it says what to change, for example `raise V(vinp) or gm/ID of in`. It names a change only
  where a proof shows the miss and the change makes the miss smaller for certain. At a corner, it names no value
  that the corner sets, and it names the typed gm/ID of a transistor whose width follows from it.
- `why` opens the list that each calculated number has (`FindingWhy.svelte`). The list has one sentence, the equation
  and the numbers in it. It leaves out an equation of which one side is only a number, because the sentence says it.
- A search has a bar below its line, because two numbers can't show the range that the tool searched
  (`SearchedBar.svelte`). Grey is calculated and does not fit, and hatched is not calculated. A dashed line past an
  end stands on the side where a proof shows that a solution would lie, with a label such as `below 0 V`. A screen
  reader hears the sentence of the finding as the name of the bar.
- The same mark stands under the row of the transistor that the finding names, for example
  `✗ V_GS 630 mV / 676 mV −46 mV at V(tail) = 0 V`.
- A finding without a limit is one short text, for example `Only output resistances hold V(out). Add feedback.`

**A warning is a mark in the same form.** It has the glyph `!` and changes no verdict (`warningMarks` in
`src/sheet/warningmarks.ts`). For example, the row of a block reads `! W of ref 597 nm / 1 µm, one finger of its table
· why`.

- The mark stands under the row of each transistor, block or equation that the warning is about. A warning without a
  limit gives its first sentence there, and `why` opens the rest.
- The number of warnings stands at the end of the row under the title, with every verdict, for example `! 3 warnings`
  (`WarningCount.svelte`). So a warning far down in the sheet is not missed. A press opens their list, and each name
  in it leads to its row.
- Some warnings are about no row, such as a table, an operating range or a sheet without connections. They are
  sentences in that list.
- Where the sentence of a warning names what it is about, that name in the sentence is the link. Any other line of the
  list starts with the name.
- A typed value outside its range is a warning with a limit, as in `! I_tail 1.5 µA / 2 µA, the start of its range`.
- A warning is left out where another place gives the same reason (`isTold` in `resultNotes.svelte.ts`). This can be
  the row under the title, a red field, the prompt for a table or the mark ≈ of a value. It is also left out where
  its advice can't help, because typed values alone or the whole circuit prove that there is no operating point.

**The row under the title gives the verdict and its numbers as fields** (`VerdictLine.svelte`). The first field is the
word of the verdict, with the condition where the engine checked the design above it. Each name in the row opens the
row of what it names. `reason` in `verdictWords.svelte.ts` chooses the fields, and nothing else does.

- **A design that misses nothing** shows its tightest target and the least
  [headroom](terms.md#headroom) of a transistor, as `tightest target: GBW +3 % | least headroom: tail 32 mV`. Both are
  the worst over every corner that the panel checked. A sheet with no
  transistor in saturation shows no headroom. The tightest one is never a width that can be drawn,
  because more width than the smallest is no reserve that a designer budgets.
- **A design that misses a requirement** shows that requirement with its limit, and then the number that the design has,
  as `target missed: GBW ≥ 100 MHz | calculated: ✗ 8.484 MHz −92 %`. The target comes first, because the designer
  asked for it. An exact target has its tolerance too, as in `target missed: gain = 50 ± 2 % | calculated: ✗ 53 6 %
  above`. An advisory one has the name `advisory target missed`. One that gives no number has
  a hatch with `not calculated`. The reasons under `why` leave out each missed requirement that has a
  row, because the name already leads to it.
- **A check that holds at the design point and fails at a corner** has the corner in a field of its own,
  for example `worst at: CM_dc = 1.35 V`.
- **Several missed requirements** show the first one and a count, for example `target missed, 1 of 3`. The count opens
  the row of the next one. Critical checks come before advisory ones. Within each kind, a miss at the
  design point comes before a miss at a corner (`missedChecks` in `src/corners/index.ts`).
- **A sheet that is checked at several conditions** counts them above the verdict, as in `at 5 of 5 conditions: Compliant`.
  Each value then has its corner, because the
  corners differ in condition. It stands in the name, as in `tightest target, ff 125 °C`. A width has no corner,
  because it is the same at every one. A design that is sized at one condition and checked at another counts as two conditions.
- **A corner where the sized design has no operating point** has the corner first, and then the miss there as
  fields. The list opens from `why`. A requirement that fails at a different point comes first, because it has a
  number.
- **A value outside its typed range** gives the value and the end that it misses, for example
  `I_D of M5: ✗ 40 µA | end of its range: 10 µA | widen its range | why`. The end shows up to four digits, because the
  designer typed it. The list has what gives the value, as in `ID of M1 = 20 µA needs ID of M5 = 40 µA.`, with the
  equation. Where the typed values only show how large it is at least, it reads `at least 20 µA` and has no hint. If a
  requirement also fails, the row shows the requirement.
- **An input that misses its limit** gets a number that brings it inside, as `passes with W of M2: 2.03 µm`. The
  number is a typed value of the design. With it, the input is inside its limit at every point that is checked, and
  the design misses nothing that it did not miss before. At most two such values follow, each by itself. Where a typed
  gm/ID gives a new width, `and W` follows it. A press types exactly the number that is shown, and Undo takes it back.
  The press removes its own button, so the keyboard focus goes to Undo. In the Viewer, it goes to the `undo` beside
  the row.
  - The verdict doesn't wait for this number. A search that takes more than one second reads `working on: the nearest
    design`.
  - Where no single value brings the input inside, the row says nothing about it.
- **A point where the circuit cannot give a required voltage** gives this voltage with the input that moves, for
  example `no V(vinn) gives V(out): ✗ 400 mV | worst at: ff, 125 °C`. The circuit can have an operating point with a
  different output voltage there, so the table of the corners says `✗ non-compliant` and not
  `⊘ no operating point`. If a part of the circuit has no operating point by itself, such as the bias, the corner
  has none.
- **A hint after such a point** says what else can give an operating point, for example
  `Another supply or V(vinp) may give one.` It names the other input of a differential pair, and in other circuits it
  says `Another supply or input voltage may give one.` A link to `Find how far each can go` follows where the
  sheet has a named value that this search can change. Where no feedback loop has to give the required value, the
  typed sizes can be the limit. The hint then says `Other sizes, another supply or another input voltage may give
  one.`, and the link ends with `looks for such a voltage.`
- **A corner without a result because a feedback loop is missing** has another hint in its place:
  `Only output resistances hold V(out). Add feedback.` It also shows where the corner leaves the verdict
  undetermined. The two hints never stand together. `Add feedback` leads to the field `feedback to` of the node.
- **A required voltage that has moved at the point of the first miss** has fields after the miss, for
  example `V(out) moves to: 1.669 V | Add feedback`. It shows only where output resistances alone hold the
  node, because the loop that is missing is then the reason for the miss. Its link is the same. If the missed
  requirement is on this voltage, only the link follows, because the row has its number already.
- **A typed value outside its table** is counted as `to correct`, for example
  `at tt: Undetermined | to correct, 2: L of in · L of ld`. The count and the names come from the engine
  (`typedOutside`). Each name leads to its field and puts the cursor there. A value that a block holds
  leads to the card of that block, and the cursor stays where it is. More than six values show the first five and `3 more`, which opens
  the rest.
- **A borderline design** shows its miss in the same form, with ◐ in place of the ✗. One hint follows as
  the last field, and it says what settles the verdict, mostly what to simulate (`nearHint`). The hint names one transistor where the length of
  that transistor gives most of the error. In `simulate: the design`, a press opens the
  netlist export. A design without
  sizes gets the point to add to the table instead. A miss at another operating point gets a requirement that chooses
  one of the points (see [several operating points](#several-operating-points)). Where the tool found no
  node voltage or no operating point, the row says so, for example
  `at tt: Borderline | ◐ no V(tail) found | the table error allows one`.
- **A required voltage that is just missed** leaves the design without an operating point, so its numbers are hatched.
  Under `why`, two lines say how far the circuit goes: `The circuit gives V(out) down to 0.28 V. The table error
  allows 0.25 V.` The first line names an input where a nearer voltage would need it beyond a supply, for example `The
  circuit gives V(out) down to 0.28 V with V(inn) up to 1.8 V.` A requirement that clearly fails at 0.28 V makes the
  design non-compliant. Only such a requirement has a number, and `at V(out) = 0.28 V` stands under it. The same words
  follow the miss in the row, in the corner table, in the chip of a corner and in the copied results. The reader then
  never takes the number for one of the design.
- **A verdict that waits for the table error** reads `Calculating`, and the badge reads `— calculating`. The
  numbers, the ✗ and the red margin of the row show at once, because they are calculated. Only a miss that the
  error can still change waits, so a final verdict never changes by itself. A screen reader hears only the final
  one, because the badge is marked busy until then. If the calculation of the error fails, the number decides.
- **A verdict on the screen always belongs to the values on the screen.** After a change, the badge reads
  `updating…` in grey until the design with the new values is calculated, whatever the last verdict was. It keeps
  its width, so the row of the title doesn't move. The count of the corners and the row under the title keep their words
  in grey, and so do the verdicts of the corners below the equations. This starts after 200 ms, so a faster result
  replaces the last one directly. If the calculation stops on an error, the badge reads `— not calculated`, and
  the last verdict doesn't come back.
- **A node without a voltage** gives the miss where the search came closest, with the voltage of the node there. For
  Kirchhoff's current law, the miss is the current into the node beside the current out of it. Where a transistor is
  outside its table at the closest end, the row names that transistor, and the bar shows which part is not
  calculated. A node can have no voltage by itself, such as the gate of a mirror whose diode is too narrow. The line
  is then about that node alone, and says nothing of the output that follows from it. Several voltages that depend on
  one another have no pair of numbers, because the proof says only that no set of them fits. The line then names
  them, for example
  `at tt: No operating point | KCL has no solution for V(x) and V(out) together | why`.
- **A node voltage that only the regions rule out** names the transistors that are out of their region at every voltage
  that meets KCL. It names three at most, and then how many more there are. The row has no number, because the tool reads
  only some of these voltages. The list behind `why` has one of them as an example, with V_DS and V_DSAT of each
  transistor there. Where only several regions together rule out every voltage, the row reads
  `where every transistor is in its region, no V(tail) fits`.
- **A transistor outside its table** gives the value that it needs and the end of the table, for example
  `V_DS of mpm: ? −2.05 V | end of its table: −1.8 V | load a table to V_DS: −2.05 V | why`. The table gives the
  most or the least of a quantity such as I_D at one L and W, for example
  `I_D of M1: ? 1 mA | most in its table at L = 500 nm and this W: 544 µA`. Every such transistor has its mark at
  its row, and the row under the title gives the first one. The mark shows `?`, because a wider table can give a design.
  - The row of a transistor holds the numbers of the design point. So a mark from another corner names that corner, as in
    `? V_DS 1.98 V / 1.8 V, the end of its table, at VDD = 1.98 V`.
  - Where a search ends at the table, the value has no number, because the rest of the range is not calculated. The
    row reads `V_DS of in: ? over 1.8 V | with V(out): below 1.08 V`, and the bar shows that part.
  - The hint names each V_DS, V_SB and V_GS that the table then has to hold. A press on it opens the
    menu `Load tables`. A length can also move into the table, as in `lower L of M1, or load a table to L = 5 µm`. A gm/ID
    above the table has only `lower gm/ID of M1`, because gm/ID is at most _q_/_kT_, 38.7 per volt at 27 °C.
  - A gm/ID or another quantity that no table sweeps can be outside together with a voltage. The hint then names the
    typed quantity, because a table with more voltages leaves this miss. It names a wider transistor only where W is
    typed and the current gives V_GS.
  - No table helps with a V_DS on the other side of 0 V. The hint then names the nodes, as in `change V(a) or V(b)`.
    Where the search is still far from its law at the end of the table, the row gives that miss and no hint.
  - A table without a column for a voltage holds only one value of it, so the row reads `V_SB of M1: ? 0.3 V | only one
    in its table: 0 V | load a table to V_SB: 0.3 V | why`. Where the tool searches for that voltage, the row says
    what stops it, as in `no value found for: V(s) | the table of M1 holds only V_SB: 0 V | load a table with V_SB | why`.
- **Any other undetermined design** has no value to show. The row gives the reason in one sentence, in the words of
  the engine.

The row under the title shows a table error only where it is larger than the margin, because the table then can't
decide the check. The row of the check shows every other mark. The height of the row doesn't change while the numbers
are calculated. On a narrow panel, it breaks between its groups: the verdict, what is missed with its limit, what helps,
and the warnings. A name that is wider than the panel wraps, and a value never parts from its name.

**What only follows from another finding says nothing.** Where the tool finds no voltage for a node, the
values, transistors and requirements that need this voltage have no numbers. Only the node has a reason. Each
missing number is a hatch, and a press on it says what it waits for. A corner that waits for the design point
reads `— not calculated`, because the design point gives the reason. The copied results have no hatch, so one
line names what has no number, for example `# not calculated: V(tail), Gm, M1.W, M1.id`. A transistor or a
block without any number has only its name there.

If a corner is undetermined and nothing fails, the row names the corner and gives its reason. One
open corner leaves the verdict undetermined. For a device that has no table at a condition, the reason
is short, for example `no table of pch there`. Only the first corner shows. The others open from
`why`, so the controls stay close under the verdict.

A device whose sheet states no region has a check that its author did not write. When that check
decides the verdict, `why` says that saturation is the default and how the sheet changes it. The note
of the check row says the same, also when the check passes.

The badge in the tab `This design` (`.vbadge`, `VerdictBadge.svelte`) has one form for one condition and for
several, and it holds only the glyph and the word. The badge in `This topology` is the same one. It gets its look from `verdict.ts`. A design that is not sized at
the nominal condition, or that is checked only at another one, has a stamp after the badge
(`[data-badge-stamp]`), for example `sized at tt, checked at ss · −40 °C`. The six looks differ in
glyph, border and fill, so you can tell them apart without colour:

- `.v-ok` shows ✓ for a compliant design or point, and for a feasible topology.
- `.v-near` shows ◐ on a `--near-tint` ground for a borderline design or point. The glyph is in the mono font,
  because the text font draws it at half its size (`.nearglyph`).
- `.v-fail` shows ✗ for a non-compliant design or point, and for an infeasible topology.
- `.v-proved` shows ⊘ in a ring of ink. It marks a proof that the design has no operating point.
- `.v-open` shows ? with a grey dashed border for an undetermined result, because the result is an
  open question and not a warning.
- `.v-none` shows — for a result that the engine did not calculate, or whose verdict waits for the table error.
- `.v-old` has no glyph and a plain grey border. It reads `updating…` while the verdict of new values is calculated.

### The table error

A device is usually read between two stored points of its table, so a number can be off by a small
amount. A number whose estimated [table error](sheet-format.md#table-error) is over 1 % shows it
(`ErrorMark.svelte`). For example, a gain reads `58.49 dB ± 0.1 dB / 49.54 dB`.

Marks show in the check rows, the values, the transistors, the operating points, the solved
fields, the cards of the blocks, the corners and the fields of the Viewer. There, a number with no mark has an error
of 1 % or less. These places have no marks:

- The estimate does not cover the node voltages and the delivered currents. Their lines say
  `table error not calculated`, and `why` gives the reason. A summary can't hold a `why`, so the one
  for the node voltages is under the open list.
- The charts, the point on a chart, the map, the Sensitivity tab and the simplified circuit never show a
  table error, so a missing mark says nothing there. The same holds for
  [two designs side by side](#two-designs-side-by-side).

A copied result writes the error as text, for example `± 1.1 % table error`.

The mark follows its value and comes before the limit of a check. Its text obeys these rules
(`errortext.ts`):

- The error is in percent of the value. A value in dB has its error in dB.
- An error that is larger than its value is in the unit of the value, for example
  `1.997 fF ± 11 fF`. A percentage says little there, because even the sign of the value is not
  certain. A value of zero follows the same rule.
- It has at most two significant digits, and none past the last digit of the value.
- No-break spaces join the sign, the number and the unit.
- `≈` never marks a table error, because it marks a simplified circuit or a lesser form of a
  definition.

The mark is a button in `--muted` with a dotted underline (`.terr`). It opens its reason in place
under the row (`ErrorReason.svelte`), and `aria-expanded` gives its state. The reason gives the size of
the error, where most of it comes from, and what to add to the table. It names a transistor only when
less than half of the error remains without it. It names none until that calculation ends. The last
line says what the estimate keeps, because that decides which numbers have an error. A sheet keeps
every width, so a typed gm/ID has an error. The Viewer keeps the two values that you type, so the width
has one.

A margin can be smaller than its own table error, so the table can't decide the check. The mark is
then in `--near`, also where the error is under 1 %. The second line of the row says
`margin +0.4 % is within its table error of 1.1 %`. When the row shows the worst corner, the margin
and the error are of that corner, and the line gives the margin once:
`worst +0.2 % at tt, CM_dc = 1 V, within its table error of 0.3 %`. The worst check and the corner
table say it the same way. The margin has enough digits to read as the smaller of the two, so 1.6 % is
not rounded to 2 % beside an error of 1.7 % (`withinTexts`). A requirement with `=` has two limits, so its line gives the
distance to the nearer one, as in `0.3 % outside · table error 0.5 %`. A check that passes this way reads `!`, as
a near miss does, and the verdict stays the same. A check that fails this way reads ◐, and its margin is in
`--near`. Where it is critical, it can make the verdict borderline.

One number never has two errors on the screen. The verdict needs the wider estimate, and the marks have the
narrower one. So each number that a failing requirement compares shows the wider one everywhere: in its row,
in the line, in the row of its equation and in a copied result. Where a part of the estimate gave no result,
the reason says that the error is `at least` so large.

A comparison with the table error takes as long as several designs, so a few places beyond each limit of
[a feasible range](#the-feasible-range-of-each-choice) and of [the map](#the-map) are compared. A straight line
between them gives the other places. The chart of a sweep has no mark for a borderline sample, because the bar under
it shows where they are. The Picker compares nothing, so a design there never reads borderline, and its number
decides. [Two designs side by side](#two-designs-side-by-side) and
[a newer version of the sheet](#a-newer-version-of-the-sheet) compare each requirement that a design misses with
its error, so the verdict there can be borderline.

The marks come after the numbers, because an estimate can take seconds. It runs in the second worker
of the panel, so it never delays a result (`errorHost.svelte.ts`). These rules hold during that time:

- A change of any input removes every mark, every open reason and every line about a margin at once.
  An old mark never stays beside a new number.
- The headings of the checks, the values and the operating points say `calculating table error`.
  Without it, a missing mark would read as a small error. Over several conditions the heading of the
  checks counts them, as in `2 of 5 conditions`.
- The condition on the screen comes first. While you type a number, nothing starts.
- When the calculation fails, the headings say `table error not calculated`, and `why` gives the
  reason.

What the estimate leaves out is a line in the notes of the sheet, and an open reason repeats it. It is
not a data-quality warning, because the table is valid.

The estimate for one transistor takes milliseconds, so the marks in the Viewer come with the result.
Each field has a column beside it for the control that releases it or for its mark. The operating
points also keep room for the marks, so every value stays in its column when they arrive.

### Units that do not agree

If the units of an expression do not agree, the list of the warnings has one line. It names the
entry and the two units, for example `p_out is in S, declared Hz`. It gives no fix, because either
the expression or the declared unit can be wrong. It ends without a full stop, and names have
subscripts, as in the rows. One fault gives one line, so an equation that reads the faulty one gets
none.

A missing unit is not a fault. One line in the notes covers the whole sheet, for example `CL has no
unit · p_out, SR and component CL not checked`. It names at most three entries and then the count of
the others. [Units](sheet-format.md#units-unit) says what the check compares.

### Widths that are not checked

A table that gives no smallest width is not a fault. One line in the notes of the Details tab says so,
and it never repeats for each transistor. Where no table of the design gives one, it reads
`The tables give no smallest width, so no width is checked.` Where only some give none, it names them:
`nch_x gives no smallest width, so its widths are not checked.`

### The sheet panel

The head row holds the list of the sheets, the title, [the list of the designs](#the-designs-of-a-sheet),
the Export menu and Close. The large tabs [`This design` and `This topology`](#this-design-and-this-topology)
come next, each with its verdict. The row under the title of the open one follows, and then the small tabs of
`This design`. All of these stay at the top of the sheet's scroll box, so both verdicts are in view in every
tab, at every width and at any scroll. The prompts for missing tables come under them, above the content of
each tab.

Four small tabs divide `This design`:

- Design holds [the fields of the design](#the-design-tab-of-a-sheet-with-a-circuit), each with its
  result. The requirements come first, because a design starts from what it must meet.
- Sweep holds the sweep control, the margin chart and the map of two choices.
- Sensitivity holds the table of the choices with their feasible ranges. Below it, two closed lists
  hold all the results by choice and the results by device property.
- Details holds the values, the node voltages, the operating point of each device, the notes and the
  description.

Each tab label shows the state of its tab after a dot, for example "Sweep · input CM" or
"Details · 6 notes". So you can see what a hidden tab holds without opening it.

### This design and This topology

A design that misses its targets says nothing about its circuit, because other numbers could meet them. So the
two questions have two large tabs, and each tab has its own verdict (`Sides.svelte`):

- `This design` asks if the numbers that you typed meet the targets. It has the five verdicts of a design. The
  count of compliant corners stands after the badge. It is not there while something is left to set, to correct
  or to choose, because there is no design to count yet.
- `This topology` asks if any numbers in the ranges of the choices do. Its verdict is `✓ feasible`,
  `◐ borderline`, `✗ infeasible` or `? undetermined`, in [the same looks](#the-checks-and-the-verdict).
  `✗ infeasible` needs a proof over all the numbers, so the panel does not show it yet.

A click on a tab changes no number. Only the open one is on the page, so a value has one field at a time. The
arrow keys go from one tab to the other. Each side keeps how far it was scrolled.

**The tab that is open first.** A sheet opens on `This design` as long as a supply, a load or a target is left to
set, or the sheet has no critical requirement yet, for example after an import of a netlist. It opens on
`This topology` where only choices are open, because that is the side that asks about them. `This design` then says
`3 open` in place of a verdict. The tab is chosen when the sheet opens. Typing never
changes it, because the field that you type in would go away. Another design of the same sheet keeps the tab that
is open, and so does a reload.

**The content of `This topology`** (`Topology.svelte`) is two lists below `Check at`. `Targets` has each critical
requirement, because an advisory one decides no verdict. `Choices` has each number that you choose. One that a
name in the sheet gives to several transistors has one row, as in `L of in, inr`. The rows are in the order of the
transistors in the Design tab. The fields are the ones of the Design tab, so a change in one place is there in the
other. A gm/ID has no unit here either. `Undo` stands at the right end of the heading `Choices`, because a range has
no field in the Design tab. The choices get more width than the targets, because each has two fields.

- **The tick under `may change`** lets a choice take each value of its range. Every tick is on at first. Without its
  tick, the choice keeps its number. The row then shows this number in one field, with `stays` behind it, and no
  range. The tick is [stored in the design](sheet-format.md#the-entries-of-values). It stays off while you clear the
  number and type another one. The line counts the empty field as `1 left to set`, because the question needs the
  number.
- **A tick that has to stay** gives the reason under its row on a click. A value on `find` has no number that could
  stay. One choice has to change, because with none the question is that of `This design`.
- **`now`** is the number of the open design. It is no field here, because it belongs to `This design`.
- **A range without an end** is named after the row under the title, as in `· 1 range without an end: I_tail`. The name
  leads to the empty field, which has the look of a field that is left to set. A current, a width, a ratio and a
  resistance need both ends. The table ends a length and a gm/ID, so an empty end there says `table` in grey. The
  supplies end a voltage, so an empty end there names the supply, for example `vdd`. It says `supply` while the
  sheet names none.
- **A range from a high value to a low one** has both fields in red, with the message under the row. The line counts it
  as `1 to correct`, with the name of the row.

**A name in the line** leads to its field on this side. It leads to `This design` where this side has no field for it,
such as a supply.

The number of warnings stands at the end of the line on both sides. The verdict of the topology rests on the open
design, so what is doubtful there is doubtful here.

**The line of `This topology`** (`TopologyLine.svelte`) says which design the verdict rests on. The first line that
applies decides:

| What is known                                                                                                        | Line                                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The open design meets every target, and each choice with a tick is in its range.                                     | `Feasible at tt · this design meets every target`                                          |
| An earlier design did, and its numbers are still in the ranges. A choice without its tick has the same number in it. | `Feasible at tt · an earlier design with 14.1 µA and 80 µm² meets every target`            |
| The sheet has no critical requirement, and the open design is compliant.                                             | `Feasible at tt · the sheet has no target`                                                 |
| The open design is borderline.                                                                                       | `Borderline at tt · this design misses gain by less than the table error`                  |
| Choices are open.                                                                                                    | `Undetermined at tt · 3 choices are open, and no values were tried`                        |
| A choice is outside its range.                                                                                       | `Undetermined at tt · this design meets every target, but I_tail is outside its range`     |
| The open design has no operating point.                                                                              | `Undetermined at tt · this design has no operating point, and other values were not tried` |
| The open design misses a target.                                                                                     | `Undetermined at tt · this design misses gain, and other values were not tried`            |

The line names each critical target that the line of `This design` counts as missed. The one that decides the verdict
stands first. One design that misses is never a reason for `infeasible`.

An earlier design counts after each change of a number, a range or a tick, as long as its own numbers are among the
ones that the question allows. After a change of a target, a condition or a table it counts no more. The page keeps
the last such design until it closes, and the design is in no file.

On a phone, the two tabs share the width of the panel. The count of the corners then stands below the row under the title
of `This design`.

### A sheet and its design

A sheet has no typed numbers, and the numbers of the designer are the design. The panel shows the two
together, and a change goes into the part that it belongs to:

- A number in a field goes into the design. A name, an expression or a connection goes into the sheet. So
  a number in the field of a tied value unties it, because a tie belongs to the sheet.
- The sheet says if a requirement starts as critical or advisory. The box in its row changes that for the
  design alone, so another design of the same sheet keeps its own.
- The table of each transistor belongs to the design, so one sheet fits every process.

**A library sheet opens empty.** No number is then there that you didn't choose. The row under the title
counts what is left to set. `Use the example's numbers` stands beside the count and fills in the design that
the library has for the sheet. The button is there only while the design is empty and an example exists, and
`Undo` takes the numbers out again. A block that you add brings no numbers either.

**A file opens as what it has.** A sheet file opens empty, and a file with a design opens with its numbers. A
file in an earlier format has both in one, so the app takes them apart and opens the two. A sheet that you load
or save stands under `My library`, with its numbers as its example. In `Save to library`, a box says if the
present numbers become the example. It has no tick at first.

The Export menu has an entry for each: `design, with its sheet` and `sheet, without numbers`. The first one
is a single file, so it opens where the library does not have the sheet. The file has the name of the sheet, as in
`5t-ota.json`. The name of the design follows where the sheet has more than one of yours, as in
`5t-ota-kept-14-20.json`. The name of a file keeps the letters and digits of every script (`fileNameOf`).

### The designs of a sheet

One sheet can have several designs, for example one for an ADC buffer and one for a bias loop. The list
beside the title has them, after the word `design` (`DesignPicker.svelte`). One of them is open, and the whole
panel is about that one. A click on another one opens it. The rules about the list are in `designs.ts`.

- **Order.** Your designs come first, in the order in which they were made. Then come `example`, for a sheet
  that has one in its library, and `+ design` below a line.
- **What differs.** The choices in which a design differs from the open one stand at the right of its line, as
  in [the list of `Compare`](#two-designs-side-by-side). A design without numbers says `empty` there.
  While the open design has no numbers, nothing stands there, because every number differs. `older version`
  follows at each design whose sheet [is not the newest version](#a-newer-version-of-the-sheet).
- **Names.** A new design is `design 1`, `design 2` and so on. The line of the open design has `rename` at its
  right. A click on that line, or Enter, turns the button into a text field. Enter keeps the name, and so does
  leaving the field. Escape or an empty text keeps the earlier one. A name that another design has gets a number
  after it, as in `ADC buffer (2)`.
- **`+ design`** opens a design without numbers. It keeps the tables of the transistors, because a new design
  is usually for the same process.
- **`example`** has the numbers of the library, and it never changes. When you change something while it is open,
  the change goes into a new design of yours. A file with the same numbers opens without `example`, because the
  list would have them two times.
- **A changed equation, tie or name** belongs to the sheet. The open design gets it, and the other designs keep
  the sheet that they had, so no result changes without you. The title and the notes are the same for all of them.
- **`Undo`** takes back a change of the open design. Each design has its own changes, so `Undo` never opens
  another design.
- **Another process** moves the tables of the open design only. `Change mapping` and `Switch back` act on that
  design, also while another one is open.

`delete` stands in the panel of `Compare`, where you see what goes. It asks in its place, as in
`Delete ADC buffer?`. Close asks too where two or more designs of yours have numbers, as in
`Close 5T OTA with its 3 designs?`, because no `Undo` brings a closed sheet back. Both questions put the focus on
`Cancel`, and Escape cancels (`AskInPlace.svelte`).

The list of the sheets, at the left of the title, is the same control (`SheetPicker.svelte`). In every list of
this kind, the letters that you type go to the entry that starts with them (`QuantityPicker.svelte`). In a window
of 640 px or less, the two lists of the head row span the panel. What is too long for its line then goes on below
the name.

### A newer version of the sheet

A design keeps the sheet that it had when you change an equation, a tie or a name in another design. When you
open it, the mark `newer version` stands after the list of designs (`DesignVersion.svelte`). A click opens a panel
below the mark, over the views. It shows what differs between the two versions of the sheet
(`VersionPanel.svelte`). Escape closes it, and the cursor returns to the mark.

- **The columns** are `this design` and `newer version`. Below the second one stand the designs that use the newer
  version. It names two of them, then `and 2 more`.
- **The rows** have one heading for each kind of difference, namely equations, connections, blocks, transistors,
  outside the circuit, components, values and requirements. Only what differs has a row. The two forms of a wide equation stand one
  below the other.
- **No result stands in the panel**, because a version of a sheet is another way to calculate the same circuit. One
  line below the rows tells when the verdict changes, as in `With the newer version, bias loop is non-compliant:
A_v`. The two verdicts are those after the comparison with the table error, as on the screen, so a design can
  also be borderline there. Until that is calculated, the line says `calculating bias loop`. The name of the
  requirement closes the panel and leads to its field. Where the newer version gives no answer, the line has the
  reason instead, as in `bias loop is undetermined: Av gives no number.`
- **`Update`** puts the open design on the newer version, with its own numbers. The sheet can set a quantity that
  the design has as a number, or it can have no such part. A line above the buttons then names the number, as in
  `Update takes out L of M5 500 nm.`, and `Undo` brings it back.
- **`Keep own version`** turns the mark into the grey `own version`. Its panel has one button, `Use the newer
version`. The blue mark returns when the sheet changes again.

The example has no mark, because it belongs to the sheet in the library. The rules about the versions are in
`designs.ts` and `newerversion.ts`.

### The Design tab of a sheet with a circuit

A sheet holds its circuit, so its Design tab has one row for each part (`FileDesign.svelte`). The left column has the conditions to check at, the requirements and the
equations, which are [typed as lines](#the-lines-of-a-sheet-with-a-circuit). The right column has
these groups:

- `Transistors` has the length of each transistor, what else sets it, and its W, I_D, V_GS and V_DS.
  Under W stands [the number of fingers](#the-finger-width-of-a-sheet-with-a-circuit), for example
  `9.6 × 1 µm`.
  Transistors that take their sizes from one another stand together, under `matched pair`,
  `current mirror` or the like. The cascodes on a mirror do not set the ratio of its currents, so they
  stand under `cascodes`. Where the connections show no reason, the words are `same size`, or
  `tied widths` where one width is a multiple of another. The column of the names is as wide as the
  longest one, up to 6.5rem, so a name stays on one line. A row says `as M1` in place of a field, also while the length of M1
  is empty or an expression. `untie` gives each of them a length and a size of its own. Where the
  circuit already gives the gm/ID, that size is a width, which is then left to set or follows from the
  rest. A transistor that takes only its length from another one gets its own with a click on `as M1`.
- `set by` opens the list of every quantity that the table of the transistor gives, with a field that shortens it. The
  usual ones come first (`quantities.ts`). A quantity that the sheet gives already is grey, and the list names what
  gives it. The quantity `ro` is `r_o` in saturation and `R_on` in triode.
- The ratio of a mirror is a field in its row, as in `W is 2 × M6`. It takes `find` like any other
  ratio.
- `Outside the circuit` has the supply, the inputs, the bias currents and the loads. The word for each
  one follows from its connections (`outsideWords` in `src/sheet/file/outside.ts`), and you can type
  another. `design point` is the value at which the design is sized, and `must work over` is its
  operating range. `+ range` opens the two fields of that range, and it comes back when both are empty.
  `works over, with these sizes` shows [how far the value can go](#how-far-a-value-from-outside-can-go).
  The two inputs of a pair have one row where one value holds both, for example `vinp and vinn to GND`.
  `untie` gives the second input a value of its own, with the same number. In the row of the second
  input, `tie` gives it the value of the first one, so the two have one row again.
- `Nodes` has the voltage of each node, and `Components` has the parts of the circuit itself.
- `Blocks` has the values that the sheet gives to each block, by the name of the quantity, as in
  `gm/ID of ref`. A value has one field, so the row of a block
  leaves out each one that has its field elsewhere, such as the supply.

Below the equations, the left column can also ignore the drain effects of the transistors and show the
values of [the simplified circuit](#the-simplified-circuit).

The name of a transistor opens [its curves in the Viewer](#a-transistor-of-a-sheet-in-the-viewer). The
`⋯` beside it opens the form with its name, its connections, its region, the direction of its current and its
table. The two are apart, because you look at curves often and change a connection rarely. The name of a node,
a component or a value from outside opens its form. The name of a block opens a form with the table of each transistor in it, for
example `table of ref`. The cursor returns to the button when the form closes. Where a transistor has a
connection or a table left to set, the row under the title leads to its form. Undo takes back each
change of the sheet.

Two fields in the form of a transistor belong together, because a current turns round only in triode:

- `region` has `saturation`, `triode` and `none`. The tooltip of `none` says `works in either region, so none is
required`. A second placement has no such field, because it has the region of the first one.
- `conducts` has `drain to source` and `both ways`. For a p-channel transistor, the first entry is `source to
drain`. A closed row shows no sign of it, but the tooltip of `⋯` says `conducts both ways` after the nodes.
- `both ways` is in the list with every region. If you choose it with `saturation`, the field goes back. A red
  line in the form says `A current turns round only in triode. Set the region of M1 to triode or none first.`
- If you choose `saturation` for a transistor that conducts both ways, the line says `M1 conducts both ways, and
a current turns round only in triode. Set it to one way first.`
- A file can have both. The message then stands under the row and counts as 1 to correct: `M1 conducts both ways,
so it can't be required in saturation.` Its buttons are `require triode` and `remove the mark`. With the
  gate on the drain or on the source, `remove the mark` is the only button.

The note of a transistor, a block, a requirement, an equation or a value shows where you open its row to
change it. The row itself has no sign for it. These rules hold:

- The notes stand in full under the form or the opened line, that of the row before those of its values. In
  the row of a transistor or a block, the note of a value starts with the name of its field, for example
  `L: longer lowers the offset`.
- A value that several rows show has its note in the first of them that has a field for it.
- A name under `Other values` opens its note, and with it the name in the file, for example `n_sigma`.
- The note of a requirement or of such a value is also the tooltip of its name.

The range of a typed choice stands in the same place, above the notes, for example `L from 180 n to 2 µ m`.
A row shows a range only while its field says `find`, because a range at every typed value would crowd the
sheet. In the row of a transistor, a range with one typed end reads `at least 12` or `at most 20`. The words that say what
sets the value stand before it, as in `GBW sets it · at least 12`. A quantity that has no field in the row gets its
name there, as in `gm/ID at least 12`. An empty end sets no limit, so only the table limits the value there. No table limits a current, so
without both ends the Sensitivity tab reads `no range given`. A given value, such as the supply, has `must
work over` in place of a range.

A field has one of three states, and one function decides it for every group (`stateOf` in
`filerows.ts`):

- A typed number or expression stands in a field with an edge.
- An empty field that the design needs has a dashed blue edge. It is left to set.
- `find` leaves the value to the tool. It stands on the sunk ground with no edge, and a typed number
  takes its place. A current, a ratio, a resistance or a capacitance also gets the fields `between …
and …`, which are left to set while they are empty. If something else sets the value, that
  stands under it, for example `P1 sets it`. A supply, a reference and a load take no `find`, because
  the application of the circuit sets them. A bias current takes it, unless it must work over a range. Its list then
  says so.

**Under a found voltage stands the equation that gives it,** for example `V_GS,M2 + V(x)`. It is the equation of its
list, and a press opens that list. Each part of the list says where it is from: `typed`, its own equation, or the
point of the table. A voltage that a requirement or a current balance gives names that, for example `KCL at node out
sets it`. A found current, ratio, size or resistance names what sets it too, for example `P1 sets it`. Nothing
stands under the field before the voltage is calculated.

**The limit of the input** stands in the third column, for example `limit 0 to vdd`. It names the supply and not its
number, because [the limit](sheet-format.md#the-limit-of-an-input) follows the supply at each corner. A press opens
the two fields `between … and …` for a range of this input. An empty field shows the end that counts then, for
example `vdd`. When both are empty, the words come back.

- Where the voltage is outside, `✗` stands before the limit, or `◐` if it misses by less than the table error. If only
  another point misses it, the point stands after the limit, for example `✗ limit 0 to vdd at VDD = 1.08 V`.
- The row under the title then has the voltage, the supply and [a number that brings the input
  inside](#the-checks-and-the-verdict). A press on the name of the voltage opens its sum, as in `V(cas) = V_GS,M2 + V(x)`.
- A sheet that names no supply reads `no limit`. Where a found input then lies above or below every typed voltage, a
  note under its row asks once: `1.296 V is above every typed voltage.` Its buttons are `vdd is the supply`, `no
  supply` and `+ range`. The first one is there only where the wiring suggests a node. The note changes no verdict
  and no count. The load of a test bench has the same note.
- A typed voltage above the supply has the grey words `above the supply vdd` under its field, or `below ground`. It is
  the statement of the designer, so no verdict changes.
- The form of a typed voltage has the field `supply` with `yes` and `no`.

Another transistor can have the same values. It then has a grey row under the one that the tool uses
(`otherfits.ts`, `AlsoFits.svelte`):

- The row starts with `also fits`, and its numbers stand in the columns of the row above. A gm/ID stands under the field
  of the gm/ID, or with its name where another quantity sets the transistor.
- A press on `also fits` opens a list that compares the transistors. Its first line says what they share and why the
  first one is used, as in `Two transistors have a GBW of 2 GHz. The one with the smaller current × area is used.` The
  last line says what lies between them, as in `Between them, the GBW is higher, up to 5.7 GHz.`
- `use this one` types a limit on the gm/ID, or on V_GS where the gm/ID is the same. The limit is a round number near the
  turn between the two. One end is enough, and you can change or clear it.
- Only a transistor with which the design meets every critical requirement, each stated region and each typed range has
  a row.
- If several transistors of the sheet change together, no row can show the other design. The grey line below then says it.

In all other cases, a grey line under the row of a found value, or of a node, says that another value meets the same
target, because the tool takes only one of them:

- It names the target, as `P1 sets it` does, for example `27.2 µA meets P1 too. Narrow the range to take
it.` The balance of the currents at a node reads `With other sizes, 0.7 V meets KCL at node out too.`
- In the row of a node, the line starts with `With other sizes,`, because one circuit can also have several
  operating points, and the row under the title names those. The row of W, I_D or gm/ID does not need it.
- It names three values at most, the nearest to the found one first: `1.5, 2.5, 3.5 and 5 more meet y too. Narrow
  the range to take one of them.` If the tool did not compare them all, it reads `1.5, 2.5, 3.5 and more meet y too.`
- It has no button. The two fields of the range stand in the same row, and the designer says there which
  value is meant. A row without these two fields, such as that of an inner node, has another advice, because
  a requirement decides there: `With other sizes, 0.7 V meets KCL at node out too. Add a requirement on V(out) to
  take it.`
- Only a value that would do in full stands there with this advice. If the one other value takes a transistor
  out of its region, another found value out of its range, or a critical requirement past its limit, the line
  gives that reason and no advice: `33.6 µA meets P1 too, but M1 is not in saturation there.` A requirement
  reads `20 µA meets Rin too, but noise is 5.2 nV there, and its limit is 5 nV.` An ideal current source reads
  `8.83 µA meets P1 too, but the source i2 would need less than 0 V across it there.`
- The line also names what has no number at the other value. It reads `2.77 µA meets Pq too, but the tool finds
  no V(o) there.` or `5.67 µA meets P1 too, but M1 is outside its table there.` If the circuit can be
  at more than one operating point there, the line ends with `but the circuit has several operating points there.`
- A value can do at the design point and fail at another point that is checked. The line then names that point in
  place of `there`, for example `but M1 is not in saturation at ss, −40 °C.` or `at VDD = 1.9 V`. A condition has a
  comma in a sentence, and not a dot.
- The tool compares up to 8 other combinations of values. With more, the notes of the sheet say `More than 8 other
  combinations of the found values meet the targets. 8 of them were compared.` The note is left out where the row under
  the title [counts the designs](#more-designs-than-the-tool-calculates).
- It never says that there is no further value, because the tool reads only some points of the range.
- For a value in a block, the line stands in the notes of the sheet and names the value:
  `Narrow the range of I1 to take it.` A copied result names it at the start of its note.

Another grey line says that a small error moves the value of its row far (`hints.ts`, `HintLine.svelte`). The design
can be compliant all the same, so the line has no mark and no warning colour. These rules hold:

- Under a node that [only output resistances hold](sheet-format.md#a-node-that-only-output-resistances-hold), the
  line reads `1 % of I_D,in moves it ± 52 mV. Add feedback.` If a transistor leaves saturation before the error
  reaches 1 %, it reads `0.2 % of I_D,mir takes casc_n out of saturation. Add feedback.` If one cause moves several
  nodes, only the one that moves furthest has the line.
- Under a node or a W that [typed values fix only weakly](sheet-format.md#typed-values-that-fix-a-design-only-weakly),
  it reads `1 % of I_D,out moves it ± 63 mV. Type V(g) in place of I_D,out, K or I_ref.` It names up to three typed
  values. A straight line does not hold for a large step, so the line then says `by more than 0.1 V`, or
  `more than 2 times` for a W.
- A press on the number opens a list with every transistor or typed value that moves it. The list has the form of the
  list of a calculated number. The dotted underline of the number shows at rest, because the sentence has only one
  number to press.
- `Add feedback` opens the form of the node, with the cursor in `feedback to`. This field lists `nothing` and each
  gate that a loop outside the sheet can drive. The row then says `feedback to in`.
- A press on the name of a typed value leaves that value open and types the value of the row in its place. The cursor
  goes to the new number, and one `Undo` takes both back. A length or a supply has no such press, because the
  designer rarely wants the tool to find it.
- The line is about the design point, so it stays the same when you look at another point.
- The list of every other calculated node voltage ends with how far 1 % of a current moves it, for example
  `1 % of I_D,M1 moves it ± 0.4 mV.` A loop that holds the mean of two outputs leaves their difference free, so
  the sentence is about the difference there.

One length can be left to the requirements. [The search](#a-length-found-from-the-requirements) finds the
shortest length at which they pass, or the longest where the design has the goal `{ "max": "L_in" }`. It
starts by itself, and these rules hold:

- Under the field stands the requirement that sets the length, for example `Av sets it`. A press on these
  words opens [the reason](#a-length-found-from-the-requirements). While the search runs, the line reads
  `6 tried · stop`, and after a stop `out of date · find again`. After a reload it reads `found`, because the
  design holds the length and not its reason.
- A grey line under the row can say that a length between two of the table could pass too, for example
  `A length near 850 nm could pass too. Simulate it to find out.` Nothing is wrong there, so it has no
  warning colour. It has no button, because a simulator makes the table. Where a length of another
  transistor follows from it, the line names that one too: `Simulate it, and 620 nm for tail, to find out.`
- If no length passes, the row under the title names the requirements that conflict, or a length to
  simulate. Its `why` gives the lengths at which each of them passes, and what to change.
- Where the search has no length to try, the line under the field reads `no lengths in the table`, `no
length in common`, `no length in your range` or `no length for tail in the table`. Its `why` says what to
  type or to simulate.
- A length can be left out because the length of another transistor follows from it and is not in the
  table. The texts then say `the next length that was tried` and `at every length that was tried`. One more
  sentence gives the reason: `The search tried only lengths at which L of tail is in its table
too.`
- The numbers are grey until the length is found, with no mark of pass or fail.
- `Undo` takes back what you typed, and passes over what the search found.
- Two open lengths stay open. The row under the title counts them, and `why` says that the tool can find
  only one of them.

Blue means only what is left to set. A field that you opened yourself and that the design can do without
is plain. An empty supply that no result needs says `no result needs it`.

The row under the title counts what is left to set and names it, for example `left to set, 7: gm/ID of
M0, M1`. It also counts what is to correct. With more than seven names it gives the first five, and `3
more` shows the rest. A name leads to its field and puts the cursor there. Enter in a field that was left
to set goes on to the next one of the line, and a field that had a value keeps the cursor.

A list opens under an empty field after a click in it, or on its name in the line. The first line
says that nothing sets the value, or what gives it already. Then come one voltage and one current that
you can type instead, and `find`. An entry writes `find` into the empty field, and the cursor goes to
the field of that entry. Escape takes both back. At a port with a diode-connected transistor and no
source, the list also has `a current into ib`. That entry adds the bias current, with the cursor in its
field. Up, Down and Enter work as in the list of a typed
expression, and a typed character closes the list.

A statement that is one too many has a red field and a message under its row, for example `KCL already
gives V(out).` The message stands at the value that you typed last. One button clears that value, and
a second one gives up another value in its place, such as `find V(vinn)`. The list of what sets a
transistor keeps a quantity that the sheet gives already, with the same reason.

A range is also to correct when it can't be right. The message is `The lowest value is above the
highest.`, or it names a design point that is not in the range, as in `1.8 V is outside this range.`

**A number that no stored length gives exactly is to correct.** An example is a gm/gds of 60 while L is open. The
message under the row is that of the sizing tool in the Viewer, `A found L comes in steps, so gm/gds can't be exactly
60.` (`stepsText`). It has two buttons, `at least 60` and `at most 60`. These rules hold:

- A button takes the number out of its field and adds it under `Requirements` as a critical limit. The search then
  finds [the shortest length](#a-length-found-from-the-requirements) that meets it. One `Undo` takes both back.
- The new row has the name of the field with its transistor, such as `gm/gds of M1`.
- The row under the title names the field and has no `why`, because the message gives the reason.
- A number that has a name in the sheet keeps it, and the limit reads the same name.
- A target that is an expression, such as `2*A_t`, has no message. The row under the title then reads `no value found
  for: L of M1`, and its `why` gives the reason.

**A length that the table doesn't store gives a note and no mistake.** The numbers there are estimates
between two stored lengths, so the designer should know it. The note stands under the row in the warning
colour, for example `300 nm is not in the table, so its values are estimated.` (`lengthnote.ts`). It
doesn't count as `to correct`, and it changes no verdict. These rules hold:

- The note needs only the typed length and the tables, so it is there before the first number.
- Two buttons type the nearest stored lengths, such as `use 180 nm` and `use 500 nm`. Where transistors
  with different tables have the length, each of these tables stores the lengths on the buttons.
- The note stands once, at the field where the length is typed. The Sensitivity tab has it too, under the
  row of the choice, and so has the Viewer of a transistor of the sheet.
- It names the transistors or the conditions where the table of only some of them lacks the length. An
  example is `300 nm is not in the table at ss · −40 °C, so its values are estimated there.` Only the
  conditions that `Check at` selects count.
- A length from an equation has its note as soon as its number is known. No button can change it, so the
  note names the stored lengths instead. A length that the tool finds is always one of the table.
- A length that a block holds itself has its note under the row of the block, without a button.
- A length outside the table has only its red message.

**Each row shows the numbers of the result beside its fields** (`filevalues.ts`). `Transistors` has W, I_D,
V_GS and V_DS, `Nodes` has the voltages, and a requirement has its value and its margin. These rules
hold:

- A value that the tool finds stands on the sunk ground of its field, in place of `find`.
- A number that is not calculated is a hatch. A press on it opens a list with one sentence, which says what it
  waits for, for example `This waits for gm/ID of M1.` A screen reader reads the same words. With more than
  two reasons, it gives the first two and a count, such as `and 2 more`. Where a search finds no solution, it
  names the node, as in `This waits for V(tail).` Where nothing defines a name, it names it, as in `This waits
  for nope.` Where the entry of a part has a mistake, it names the part, as in `This waits for M1.` Without a
  table it says `Not calculated, because transistor M3 has no table.` Where currents only leave a node, it
  says `Not calculated, because the current of M8 and M9 leaves node net9, but nothing brings it there.`
- A required voltage or current that the circuit is proved to miss has the mark `✗` and a hatch, whose
  list says `The circuit cannot give it.` The row of the transistor has the same hatch in place of its I_D. Where only
  another point misses it, the row of the requirement also has `at ss · −40 °C` and `40 µA at the design point`.
- A number of the design has its address as its name, such as `M1.gm_id`. The Sensitivity tab and the Sweep
  tab say `gm/ID of M1`.
- A sentence names a value that the tool found as its row does. If the row of an input shows V(in) and not
  the name `V_b` of the file, the sentence reads `V(out) = 0.4 V needs V(in) = 1.05 V.` A copied result has no
  rows, so it keeps the name of the file.

**A switch and the node behind it say why there is no current.** [Switches](sheet-format.md#switches) gives
the rules of the calculation. These rules hold on the screen:

- In `Nodes`, the voltage of a node that no current flows into has the word `V(in), no current` beside it.
  It is grey and stands where an input has its word. Its tooltip is `No current flows into V(out), so V(out)
  = V(in).` A node behind a resistor without a current has the same word.
- A transistor that has to be in saturation needs a load. Under its row stands in red `M1 carries no current.
  Connect a load to V(out), or set the region of M1 to triode.` The row under the title reads
  `at tt: Non-compliant | M1: ✗ carries no current`.
- A gm or a gm/ID that is typed for a transistor without a current is to correct. The message at the field is
  `M1 carries no current, so gm can't set W. Type W.`
- If a switch is off, the voltage of the node behind it is left to set. Its empty field stands under
  `Outside the circuit`, with a grey line under the row, for example `M1 is off (1.6 TΩ), so V(out) holds its
  charge. Type its voltage.` The line has no resistance where the gate voltage is below the table.
- A switch that is off has a grey `off` under its row. The row of a block says `M1 is off`.
- The row of a switch has a warning if leakage that the calculation leaves out can move a node by more than
  1 mV: `! M1 is off with V_GS below its table, so its leakage is left out.` Its `why` goes on: `It is at most
  483 pA from drain to source and can move V(out) by up to 4.83 mV. The current into the body is not included. Load
  a table with V_GS down to −600 mV.` Several switches that move one node have one warning together, with its mark at
  each of them. It names three of them at most.

**A transistor has a note where its current flows, or may flow, against the drawing** (`directionnotes.ts` in the
core). The note stands under the row in the warning colour, with a button for each correction:

| Case                                                           | Note                                                                      | Buttons                                                    |
| -------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| The current turns round inside an operating range.             | `Its current turns round at V(in) = 500 mV.`                              | `mark as conducting both ways`                             |
| A search found nothing, and it tried only the drawn direction. | `Its current may also flow from out to in, and that was not tried.`       | `mark as conducting both ways`                             |
| The current flows against the drawing.                         | `Its current flows from out to in, and the sheet draws it the other way.` | `swap drain and source` and `mark as conducting both ways` |

These rules hold:

- In the first case, the row under the title and the entry of the corner give the cause, for example
  `at V(in) = 400 mV: Undetermined | the currents of M1 and M2 turn round`. There is no `swap`, because the other
  end of the range would then fail.
- The tool searches for the value where a current turns. If the sheet has no numbers near that value, the note
  names the points on both sides: `Its current turns round between V(in) = 400 mV and 600 mV.` With two
  operating ranges, it names the corner: `Its current flows from out to in at V(in) = 400 mV, V(vdd) = 1.62 V.`
- A button changes one transistor, and one `Undo` takes it back. If the transistor has to be in saturation, the
  button reads `mark as conducting both ways, in triode` and sets both. A second placement has no button then,
  because its region belongs to the first one.
- A transistor in a block has its note under the row of the block, for example `The current of sw.M1 turns round
at V(in) = 500 mV.` It has no button, because the mark belongs to the sheet of the block. The row under the
  title, the entry of the corner and `why` have the same name: `the currents of M2 and sw.M1 turn round`.
- If a note says why a transistor has no size, no warning says it again.
- A typed current with a minus sign needs the mark. Its note is that of the last case, without `swap`.
- A transistor with its gate on its drain or on its source can't have the mark, because it is off in the other
  direction. `swap drain and source` is then the only button.
- A transistor with the mark and its body on one end can need a V_SB below its table. It has no note, because its row
  has the mark `? V_SB −24 mV / 0 V, the start of its table`. The fields of the hint are
  `connect the body of M1 to: another node | or load a table to V_SB: −24 mV`.

**A transistor that conducts both ways keeps the signs of its drawing.** If the current flows against the
drawing, I_D and V_DS have a minus sign for an n-channel transistor. The numbers keep their normal colour,
because nothing is wrong. gm and gm/ID stay positive. On the canvas, the pointer on the transistor says `flows
from out to in`.

**A press on a calculated number opens how it was calculated** (`FileValue.svelte`, `sumlist.ts`). The list
stands just below the number (`SumList.svelte`). W of `M1`, for example, reads:

| W of M1 | | 1.587 µm |
|-|-|-|
| I<sub>D</sub> / (I<sub>D</sub>/W) | | |
| I<sub>D</sub> | KCL at node tail | 10 µA |
| I<sub>D</sub>/W | table at gm/ID 15, L 500 nm, V<sub>DS</sub> 692.6 mV, V<sub>SB</sub> 486.3 mV | 6.3 µA/µm |

These rules hold:

- **The list shows the calculation that gave the number.** Its equation and its parts come
  [with the result](sheet-format.md#the-calculation-of-a-number), and the screen never writes an equation of
  its own. Otherwise a list could show a correct equation that the tool did not use.
- **A new calculated number comes with its list.** These have one now: W, I_D, V_GS and V_DS of a transistor,
  the voltage of a node, the value and the margin of a requirement, the result of an equation, and each number
  of an operating point under `Details`. A number that you typed has none.
- The head has the name and the number as the row shows it. A gain in dB also has its ratio, for example
  `= 30.54`, because the equation reads the ratio.
- Each part has one row with its name and its number. A transistor in the head is not named again in the rows,
  as long as every part belongs to it.
- A sentence below the rows says what the equation does not say: `KCL at node tail sets it.`, `V(out) is the
  voltage where KCL holds.` or `Read from the table of nch at this point.` The list of a read of the table has
  no equation. Its rows are the point of the read. For a closed switch, the sentence is `No current flows into
  V(out).` at the node behind it, and `M1 carries no current.` at its I<sub>D</sub> and gm.
- A quantity that no column of the table holds, such as f_T or r_o, shows its definition as the equation, in the
  form that the tool used. The sentence then gives the point, for example `Its parts are read from the table of
  nch at gm/ID 15, L 500 nm, VDS 692.6 mV, VSB 486.3 mV.` The gm there can differ from that of the row in the
  fourth digit, because the row has gm/ID × I<sub>D</sub>. I<sub>D</sub>/W shows I<sub>D</sub> and W of the
  transistor in the table, because the width of the design follows from it.
- A current density reads in µA/µm, in a list and under `Details`.
- If a current flows against the drawing, a sentence in its list says `The current flows from out to in.` If the
  list shows a read of the table, the sentence goes on with `so the drain and the source are exchanged in the
  table.`
- The list of a requirement is about the point that the row shows, and the head names that point where it is not
  the design on the screen, for example `at ss · −40 °C`. Numbers of two points never stand in one list.
- Only a press opens the list of a number, because the numbers of a row stand close together and the pointer
  crosses many of them. A number has no mark at rest. A dotted underline shows under the pointer and with the
  focus.
- A second press, a press elsewhere and Escape close the list. The focus then stays on the number. Only one
  list is open at a time.
- The Tab key goes to the first number of a row, and the left and right arrow keys go to the others. A sheet
  has many numbers, and the Tab key would otherwise stop at each one.
- The last line of the list of a node is `type a value` where the node takes one. It opens the field.
- The list stays inside the window. Its words wrap, and its numbers do not. Where neither the room below the
  number nor the room above it holds the list, the list takes the larger one and scrolls. So the number stays in
  view.
- ± and its reason stay a press of their own beside the number (`ErrorReason.svelte`), because they say how
  exact the number is and not where it comes from.

**The capacitance of a node in an equation opens the list of its parts.** `C(mir)` has a dotted underline
there (`Equation.svelte`), because nothing else on the screen has its number. These rules hold:

- The focus opens the list, and so does the pointer after 150 ms on the name. So the list stays closed
  while the pointer only crosses the name. It closes when they leave. A click or a tap keeps it open
  until the next press elsewhere, a second press on the name, or Escape. A click on the rest of the
  equation opens the text of the equation.
- The first line has the total, with the words `other nodes at AC ground`. Below it, each transistor on
  the node has its name, its terminals there, its sum and its value, for example `M3`, `gate, drain`,
  C<sub>gg</sub> + C<sub>dd</sub> − C<sub>gd</sub> − C<sub>dg</sub> and `29.70 fF`. A drawn capacitor has
  only its name and its value. The largest part stands first.
- Where a table lacks a column, the sum shows the form that the tool uses instead. ≈ stands before the
  value of that part and before the total. The last line gives the reason, for example `≈ The table has
no Cdg. Cgd stands in its place.`
- ≈ also stands before the value of an equation that reads such a capacitance, so you see it before you
  open the list. A requirement on that equation, or on the capacitance itself, has the mark too. A value
  that only follows from the equation has none.
- The missing column is no warning, because the mark tells it at its place. It counts as one where a
  capacitance has no marked value, for example where only the width of a transistor reads it.
- A capacitance without a number has no underline and no list. The value of its equation is a hatch, and
  the reason names the part or the column.
- A part below 1 fF still reads in femtofarads, for example `0.6102 fF`, because the formatter has no
  smaller prefix.

**The row under the title always says what stops the numbers.** It gives the first of these that the sheet
has, and each name leads to its field or its row:

- What is to correct, and then what is left to set.
- A value to find that nothing sets, for example `at tt: Undetermined | choice open, 1: gm/ID of M3`.
- A table that is missing and each part without a law, for example `at tt: Undetermined | no table for: nch` or
  `at tt: Undetermined | not supported: Q1, Q2, XA`. The name of a table opens the menu `Load tables`.
- A circuit for which no operating point was found, and this is not proved, for example
  `at tt: Undetermined | no operating point found`. Where the circuit has to hold a voltage, the row gives it
  with the input that moves, for example `at ff: Undetermined | no V(vinn) found for V(out): 400 mV`. `found`
  tells that this is no proof.
- A circuit with several operating points, of which the sheet permits more than one, for example
  `at tt: Undetermined | 3 operating points, V(a): 26.9 mV, 576 mV or 1.2 V | choose one with a requirement on: V(a)`.
  [The list of the points](#several-operating-points) opens from the number.
- More designs that fit than the tool calculates, where each one that it calculated misses something. The row
  [counts them](#more-designs-than-the-tool-calculates).
- A search without a result, for example `at tt: Undetermined | no value found for: V(tail)`. The reasons
  open from `why`.

`Check at` stands above the requirements. The table of the conditions, the chips of the corners and the
line on what the result rests on stand below the equations, so the requirements stay at the top of the
tab. These three are hidden while something is left to set, to correct or to choose, because no corner has
a verdict then.

The [table error](#the-table-error) of a number follows it in its row, and its reason opens under the row.
The headings of `Requirements`, `Equations` and `Transistors` tell whether the errors are calculated. The
heading of `Nodes` says `table error not calculated`, because the estimate does not cover the voltages.

A choice of this sheet has no range for a chart. So the Sweep tab takes the range that the Sensitivity tab
looks in.

**The lists of results are short, because a transistor has about 45 quantities.** The curve of a sweep, the
colour of the map and the two closed lists of the Sensitivity tab hold the same results (`namedResults` in
the core). These rules hold:

- The equations stand first. Each value that the tool finds follows, and then the voltage of each node.
- A transistor has the values of its row, which are gm/ID, W, I_D, V_GS and V_DS. It also has each quantity
  that an equation or a requirement reads. An equation such as `x = M1.cgg` brings one more into the lists.
- A block has the equations that it gives to the sheet, and what the sheet reads of the parts inside it.
- A quantity of a transistor reads `gds of M3`, and the axis of its curve reads `gds of M3 (S)`.
- The lists of the sweep and of the map have one group for the nodes, and one for each transistor and each
  block (`ResultOptions.svelte`).

Below a panel width of 64 rem, the groups stand in one column: the requirements, the right column, and
then the equations. In a narrow group, the numbers of a transistor stand under its fields.

### The finger width of a sheet with a circuit

The finger width of a transistor selects its table, as [the sheet format](sheet-format.md#the-finger-width)
tells. The Design tab shows it only where there is something to choose. With tables of one finger width,
only the number of fingers stands under each W.

**With tables of several finger widths, the sheet has one field and a column** (`fingerrows.ts`):

- `finger width` stands in the heading of `Transistors`. It is left to set while it is empty and a transistor
  needs it. Its list has the loaded widths, with the types that have a table, such as `1 µm NMOS, PMOS`.
- The column `finger` shows the finger width that each transistor follows, in grey with a dotted line. A click
  makes it a field for a transistor that differs (`FingerField.svelte`). The field goes when you empty it, and
  the transistor then follows the sheet again.
- A transistor that matches another one, such as M2 of a pair, has nothing in this column, because it takes the
  finger width of its partner.
- A field takes a number, the finger width of another transistor, such as `M1.Wf`, or the name of a choice.
- The field and the column also show with tables of one width, where the sheet states another one. No
  transistor on such a width is calculated, so you need the field to correct it.

**Each problem of a finger width stands at its place:**

- A width without a table makes the field red. The message names the transistors, the widths that are loaded for
  them, and what to do. It stands at the field that gives the width.
- A transistor in a block has no field, because it follows the finger width of the sheet. Its message stands
  under the row of the block and leads to the field of the sheet. Where that field has a message too, the line
  under the title names only the field, because one number corrects both.
- A transistor with a W of less than one finger has the warning `! W 763 nm / 2 µm, one finger of its table`.
- Transistors that are drawn to match, but have different finger widths, each have the warning `! M1 and M2 are drawn
  to match, and their finger widths are 500 nm and 2 µm.`

These places outside the rows have the finger width too:

- On the canvas, the field stands above the drawing.
- Beside the voltages there is no field. The name in the row under the title opens `Rows` with the cursor in it.
- A transistor in the Viewer has the row `finger` under L, with the same field.
- The Picker has the field `finger width` as the last one of the specification, because a library sheet states
  none. The search uses it for each sheet, and `Open` gives it to the design.

**`Use whole fingers` rounds the number of fingers of each transistor.** The link stands in the heading of
`Transistors` while the design has a number to round. It opens a panel over the rows, with the open design beside
the same design in whole fingers (`WholeFingers.svelte`). The panel is the table of
[two designs side by side](#two-designs-side-by-side) with other first rows (`wholerows.ts`):

- The first rows have the fingers of each matched group, now and rounded, as in `M1, M2 9.6 10 +4 %`. Each finger
  width has its own heading. The numbers are those of the exported netlist.
- Whole numbers can miss the ratio of a mirror. A line under its rows then has both ratios, as in
  `ratio 1.37 asked, 4 to 3 fingers give 1.333`.
- A transistor that the design can't round stays as it is, and the reason stands in place of its rounded number.
  The reasons are `W follows from the circuit`, `W is 3*W_unit`, `set in bias` for a transistor in a block, and
  `shares gm_id_casc with casc_p` where one choice sets several transistors.
- The verdict and the results follow. A requirement that fails is red, and the button still works, because the
  designer decides.

Nothing changes while the panel is open. The button `Use whole fingers` writes the numbers into the design, and
the cursor goes to `Undo`, which takes all of them back at once. `set by` then reads `fingers`, and the gm/ID is a
result. `Cancel` and Escape close the panel. The link goes away when nothing is left to round.

### The canvas of a sheet with a circuit

The switch `Rows | Canvas | Voltages` stands above the right column of the
[Design tab](#the-design-tab-of-a-sheet-with-a-circuit). `Canvas` draws the circuit from its
connections, in place of the groups (`Canvas.svelte`). A sheet opens in `Rows`, and the switch keeps its place while
the sheet is open. Below 760 px the switch has no `Canvas`, because the letters of a drawing are too
small there.

**A click on a part or on the name of a node opens its row under the drawing.** There you type its
values. Only this one row stands there, and a transistor brings those that take their sizes from one
another. A part inside a block opens the row of the block. Tab goes from part to part, and Enter
opens the row with the cursor in its first field, or in the first one that is left to set. A link in
the row under the title also opens the row of its field.

**Each transistor shows one number,** and `show` picks it: the headroom, gm/ID, I_D, W, or `off`.
Every choice has the same room, so no part moves when you change it. A transistor that conducts both ways
also has room for a minus sign. A diode-connected transistor
shows no headroom, because it is always in saturation. A component shows its value, and a node with
a name shows its voltage, as in `VOUT 1.503 V`. The canvas calculates nothing, so each number is one
of the result. `/////` stands for a number that is not calculated.

**The colours have the same meaning as in the rows:**

- A blue part has something that is left to set.
- A red part has a value to correct. The pointer on it shows the message of its row.
- An amber transistor has a note about the direction of its current. The pointer on it shows the note.
- A grey part stands outside the circuit, for example a load. It has the word of its row, such as
  `output capacitor`.
- A red number alone tells that the transistor has less headroom than the sheet requires. Without
  that requirement, it has to be at least 0 V. With `off`, the headroom stands there in red.

A bias current is no symbol. It stands as the value of its port, for example `IB 5 µA`, and the port
opens the row of the current. The pointer on a part shows what is left to set, what the number waits
for, or what the headroom has to be.

A bipolar transistor and a diode have their symbols, though the tool does not calculate them. Any
other part is a box with its terminals. Such a part shows no number, and the row that it opens says
`not supported`. A block whose sheet is missing is a box too. A part that names too few nodes can't
be drawn, so a line under the drawing names it and leads to its row.

One component draws every schematic of the app (`Schematic.svelte`), so the canvas and the
[drawing of a netlist](#a-new-sheet) look and scroll alike:

- **The halves of each amplifier stage stand on both sides of its input pair,** because a designer recognizes
  the circuit by this shape. It holds even where a line gets longer. Only a branch that would cost many
  crossings stands beside them, as the output branches of a folded cascode can. A stage is the parts that
  share a direct current, also through a mirror.
- **The gates of two matched transistors are mirror images** in the two halves of a differential circuit.
  They look outwards, or towards each other where that drawing is cleaner. Crossings, names in place of a
  line, corners and the length of the lines all count. Fewer crossings alone can lead an input around its
  transistor. The two transistors of a latch look at each other, because each has its gate on the drain of
  the other one.
- **A part between the two halves lies on its side,** for example a reset switch, or the resistor between two
  sources. A transistor then has its gate below it and its name above it. Its body and its value stand after
  the name. Several such branches lie under one another.
- **One straight line joins the gates of a row** and runs through the transistors between them. The name
  of such a transistor stands above the line and its number below. No dot stands at a gate that the line
  passes. A gate on a supply or a ground keeps a line of its own, so that a transistor connected as a
  diode shows its loop.
- **Two lines that do not join cross straight,** without an arc over the crossing. A dot marks each
  connection, so a crossing without a dot is none.

### The voltages of a sheet with a circuit

`Voltages` in the switch above the right column shows each branch of the circuit from the supply to
ground as a column drawn to scale (`Voltages.svelte`). It answers two questions: how the branches divide the
supply, and which transistor has the least room. Every number is one of the result. The scale is
the same in every branch, and no box is drawn higher than its voltage.

**A box is a transistor from its source to its drain.** The filled part is V_DSAT, and the open part is
the headroom. The number beside the name is the headroom. Other parts look different, so that only the
boxes with a headroom stand out:

- A diode-connected transistor has no fill and no headroom, because it is always in saturation. It
  says what it is for, for example `diode, gate bias of M5`.
- A resistor is a plain box with its voltage. An ideal current source is a line with an arrow, its
  current and its voltage. A capacitor is not drawn, because it carries no direct current.
- A transistor that must be in triode says how far inside it is, for example `triode, 120 mV inside`. It does not
  count for the least headroom.
- A transistor whose current flows against the drawing has its higher node on top too. V_DSAT and the headroom
  are those of the end that acts as the source, so both drawings give the same box. The pointer on it shows V_DS
  with its sign, and `flows from out to in`.
- A transistor below V_DSAT is red, and red dots cover the voltage that is missing. With less headroom
  than the sheet requires, only its number is red.
- A transistor without V_DSAT in its table is an open box with `V_DSAT not in table`.
- A switch that is off is an open box with `off`. It is never red, because its voltage can have either sign.
- A part with unknown currents, such as a part that is not supported and has three terminals, stands in no
  branch. A line under the picture names it.
- Parts at a node whose voltage is not known are one hatched box, between the next two voltages that are known. A
  click on it says what the voltage waits for.

**The branches of the signal path stand first, in the order of the canvas.** The branches that only set gate
voltages come last. A transistor that carries the current of two branches is drawn once, across both, so these
two stand side by side. Where they can't, a thin line leads to the node.

**The names stay readable at any height.** The smallest text has 11.5 px. A box that is too low has its
name and its number beside it, with a thin line to it. The names of two nodes at almost the same voltage move
apart, and a thin line leads from each name to its voltage.

**The line over the picture names the transistor with the least headroom,** for example `least headroom tail
32 mV, 17 mV at 0.95 V`. The second number is the least one of all points that are checked, and it is
left out where it reads the same as the first. A number is red where the transistor has less headroom at that
point than it needs. A point where the headroom of a transistor is not known is named too, as in
`not calculated at 0.95 V`. The row under the title takes its headroom from the same function.

**A click on a transistor shows what moves its headroom.** Each choice stands there as its own field, with the
change under `if it rises 1 %`. The lengths follow under `if L goes to the next length`, and each one names
that length, as in `at 1.4 µm +2.31 mV`. A choice at the high end of its range can't rise, so it has the change for 1 %
less, as in `1 % less −8.00 mV`. In the same way, a length that has no longer one has the change at the next shorter
one. In both groups the largest change comes first. Three choices of each
group show, and `more` shows the others. A choice that moves nothing is left out. The changes are calculated
after the click. After an edit, the old ones stay in grey until the new ones are there. They are hatched where
nothing can be calculated. A number typed there is the same edit as in the row, with the same undo. A link to
a field that is not there goes to `Rows`.

The picture takes the width that it has, up to 9.25 rem for each branch of the signal path. In `Voltages` the
right column of the tab is wider than in the other two views, so a folded cascode OTA fits at 1280 px. Where not
all branches fit, those that only set gate voltages go below, under `Bias branches`, with their own
scale. A picture that is still too wide scrolls sideways in its own frame with the scale in view, as on a
phone.

Tab goes from transistor to transistor down a branch, and then to the next branch. A screen reader reads the
picture as a table with the branch, the transistor, V_DS, V_DSAT and the headroom.

### Several operating points

A circuit with fixed sizes can have several operating points, for example a latch. The sheet shows one of them, and
the row under the title names the others:

`at tt: Compliant | least headroom: M1 263 mV | 2 more operating points, V(outn): 684.8 mV or 1.654 V`

- The row gives the voltage of the node that differs the most. It gives three voltages at most and then `…`.
- `2 more operating points` opens a list under the row. The list is closed at first, because the verdict does not
  depend on it.
- One or two sentences above the list say why the sheet shows this point, for example `The sheet shows the one with
  every transistor in its stated region.` If each point misses something, they are `None of them passes. The
  sheet shows the one that comes closest.`
- The list has one row for each node whose voltage differs by more than 1 mV, with the largest difference first. The
  column `shown` stands first. A row `supply current` follows where that current differs by more than a factor
  of 10, as it does in a bias circuit that can stay off.
- Where the sheet is checked at several conditions, the condition stands in the name, for example `2 more operating
  points, ss, −40 °C, V(outn)`.
  In the table of the conditions, the detail of a row gives the number of the points.

Where a sheet with typed sizes permits more than one point, it shows none of them. The row gives how many there are,
with the voltage at each one, and then `choose one with a requirement on: V(outn)`. If a requirement would not
choose one, the row gives the reason in its place, such as `only one passes`. The list has no column `shown`, and the
sentence above it says what chooses one: `Add a requirement on V(outn) to choose one.` If several nodes differ by the
same amount, the list begins with the node that this sentence names. The reasons under `why` don't repeat this, and
the row has no `why` where nothing else stands there.

Where the tool found the sizes, the sheet shows the point at which it found them. Its numbers stay also where several
points pass, because the sizes are of that point. The sentence above the list is `The sheet shows the one at which the
tool found the sizes.` If only a different point passes, the tool finds the sizes again there, and the sheet shows that
point. If the tool can't find them there, the next sentence names the point: `Only the one at V(a) = 157.9 mV passes.`

Where another point misses by less than its table error, the verdict is borderline. The row gives the miss of that
point with its numbers, and the voltage that names the point:

`at tt: Borderline | target missed: V(b) ≥ 22 mV | calculated: ◐ 17.19 mV −22 % ± 57 % | at another operating point,
V(a): 1.2 V | choose one with a requirement on: V(a)`

- The hint names no simulation, because a simulation can also show that both points pass. The sheet is then
  undetermined. A requirement settles it in each case.
- The row has no count here, because the miss names the point. A press on `another operating point` opens the list.
- With several conditions, the condition has its own field, for example `worst at: ss, −40 °C`.
- The row of the requirement shows ✓, because the numbers in the panel are of the point that passes.

A value that you typed can miss there too, for example a gm/ID that gives a width. The row then has the field `typed` in
place of a limit, and no percentage, because the value can be off to both sides:
`gm/ID of M6: ◐ 11.98 ± 12 % | typed: 12 | at another operating point, V(b): 1.67 V`. The two numbers never read the same, so the
first one gets as many digits as it needs. A typed current reads `drain current of M6`, and a required voltage reads `V(c)`.

A requirement does not choose a point in two cases, and this sentence is then left out. The row gives the reason:

- `3 operating points: 1 could not be calculated`
- `81 operating points: the tool compares at most 32`

If the tool could not try every voltage, the verdict is undetermined in three cases. Each point that it found misses
a requirement or a typed range, the circuit can leave the only point that it found, or the circuit can leave the only
one of several that passes. The error of the tables is not compared for this, so the reason says `can`.

- With one point found, the row says `at tt: Undetermined | another operating point is possible`. The sheet still
  shows the numbers there, with a missed requirement in red.
- With several, it says `at tt: Undetermined | 3 operating points: another one is possible`, and the sheet shows
  none of them. The sentence above the list is `None of them passes.` or `Only the 1st passes, and the circuit can
  leave it.` The point that passes then stands first in the list.
- The reason opens from `why`. It names the voltages that were not tried. If a transistor would be outside its table
  there, it says so: `Another operating point is possible where V_SB of M2 is above 0.9 V, outside its table.`
- Where sizes follow from the values that were not all tried, another solution is another design. The line then says
  `another design is possible`.

**A point that the circuit leaves.** At the balanced point of a latch, the smallest disturbance grows. The sheet still
shows the numbers there, because a designer sizes a latch with them. The row says so in place of the headroom:

`at tt: Compliant | the circuit leaves this operating point | 2 more operating points, V(outn): 684.8 mV or 1.654 V`

- The words stand in the row for each verdict that has numbers, also where only this one point was found. They
  follow a missed requirement. Where the row says that another operating point is possible, the reason under `why`
  says it instead.
- They have no colour, because amber means borderline and red means a miss.
- The sentence `There, any disturbance grows.` follows above the list.
- The screen never says that a circuit stays at a point, because [the
  calculation](sheet-format.md#several-operating-points) cannot show that.

If the tool could not try every voltage, a note under Details says that another operating point is possible. It stands
there if the shown point passes, and the calculation does not show that the circuit leaves it.

### More designs than the tool calculates

Each of several transistors can have two or more sizes that fit its typed values. The tool then calculates nine of the
designs at most ([Several values that meet a target](sheet-format.md#several-values-that-meet-a-target)). If one of them
passes, the sheet shows it. If each one misses something, the verdict is undetermined, because a design that was not
calculated can pass. The row under the title counts the designs:

`at tt: Undetermined | designs that fit: more than 9 | calculated: 9, each one misses | choose one with a range for:
gm/ID of M1`

- The number after `more than` is the number of the calculated designs, because the tool doesn't count the others. With
  one, the row reads `designs that fit: more than 1 | calculated: 1, and it misses`.
- The last field names the first transistor that fits more than once, and it leads to the row of this transistor. It
  names V_GS where the transistors have the same gm/ID. If no such transistor is known, the field is left out.
- The sheet shows the closest one of the calculated designs. Its requirement row has the miss in red, so the row under
  the title doesn't repeat the number.
- A script and the copied results have one text: `More than 9 designs fit the typed values. 9 were calculated, and each
  one misses.`

### How far a value from outside can go

The last column of `Outside the circuit` shows, for each supply, input, bias current and load, the
[range over which the design works](terms.md#works-over) with its present sizes (`WorksOver.svelte`). The
two ends stand above a bar, and the requirement that fails beyond each end stands below it. The bar has the
marks of `BarTrack.svelte`:

- The clear part is what works. It always takes the same part of the bar, so you see how close the design
  point is to each end. Two bars have different scales for this reason.
- A bracket is an end. An end with no bracket goes to the edge of the bar and reads `> 2.7 V` or `< 200 fF`
  in grey, because nothing failed up to there. When you point at it, it says `nothing fails up to 2.7 V`.
- The diamond is the design point. It is open, because you typed the value.
- The thick line is the range in `must work over`. Its part beyond an end is red, and a red ✗ stands before
  the value of that end.

A click on the name of a requirement opens its row, as in the
[feasible range of a choice](#the-feasible-range-of-each-choice). Below an end, `no answer` means that
the tool found no operating point beyond it. A click on it opens the reason. These texts take the place of
the ends:

- `none found` means that no value that was tried works while the other rows stay. Below it stand the
  requirements that fail at every one of these values. They tell you to change another row or a size.
- `none found · ≤ 7.87 µA, ≥ 12.3 µA` gives two ends that cross, and the bar shows the gap between them.
- `no answer` stands below `none found` where no value gives an operating point. A click opens the reason.
- `no range given` means that the value is zero and has no range to work over, so nothing says where to look.

**The ranges start with a click on `Find how far each can go`,** because one range takes seconds. The button
stands in the first row that has no range yet, where the next answer appears. It reads `Stop` while the
search runs, and the ranges that are found stay after a stop. The keyboard focus moves with the button, and
it stays in the last row when the search ends. An edit clears the column and brings the button back. The
verdict checks the range in `must work over` without this button.

In a panel narrower than 40rem, the three parts of a row stand below one another, and each part has the name
of its column.

### A length found from the requirements

You can leave a channel length to a search, with `find` in its field. It tries the lengths of the table from
one end, and it stops at the first one at which every critical requirement passes
([its rules](sheet-format.md#a-length-found-from-the-requirements)). The screen says `find` and `found`,
because the app already has a view called Picker. The rows of the Design tab say
[what sets the length](#the-design-tab-of-a-sheet-with-a-circuit).

A found length on its limit takes no warning colour, because the preferred end puts it there. When a typed
range sets the length, the line under the field reads `your range sets it`. When the table ends first, it
reads `no requirement limits it`. The texts never say that a length is the shortest possible, because one
between two lengths of the table could pass.

**A press on that line opens why the search took this length** (`foundList` in `sumlist.ts`). The field takes
the press on the number itself, because you can type there. The list compares two lengths of the table by the
one requirement that decided:

| L of ldr, the shortest that passes | | 1 µm |
|-|-|-|
| 1 µm | offset 9.211 mV ≤ 10 mV | +8 % |
| 700 nm | offset 10.23 mV ≤ 10 mV | −2 % |

- The first row is the found length, and the second one is the next length toward the shortest, or toward the
  longest where the design asks for that. The numbers are those of the search, so the list starts no
  calculation.
- The name of the requirement leads to its row. Where several conditions are checked, the row also names the one
  that decided.
- Where no requirement limits the length, one row reads `the shortest in the table` or `the end of your range`.
  Where the design has no answer at the next length, that row gives the reason in place of the numbers.

**A found length can be [borderline](terms.md#verdict).** No length passes then, and this one misses by less than
the [table error](terms.md#table-error). The line under the field reads `◐ gain sets it` in amber. Its list
shows the smallest miss, and under it the length with the next smallest one:

| L of in, the smallest miss | | 2 µm |
|-|-|-|
| 2 µm | gain 38.02 dB ± 0.15 dB ≥ 38.1 dB | ◐ −1 % |
| 1.4 µm | gain 36.91 dB ≥ 38.1 dB | −13 % |

The last line reads `No length in your range passes.`, or `in the table` where you typed no range. The circle has
the font of the numbers, because the other font cuts it off.

**The search starts by itself**, because one change must take one click (`lengthSearch.svelte.ts`).
It starts when you finish an edit, and when the tables or the checked conditions change. A new edit cancels
the running search. A design that you open starts no search while its stored length belongs to its inputs.

**While the search runs, no number looks like the answer:**

- The numbers at the earlier length stay on the screen in grey, with no pass or fail mark
  (`.waiting`). The verdict reads `not calculated`.
- The sentence under the head row says what is being found, and at which length the numbers are.
- The netlist export and Copy results refuse, and give that reason.
- `stop`, `find again` and `why` are one button whose word changes, so the keyboard focus stays on it.

After `stop`, the line reads `out of date · find again`. The verdict is then the one at the length on
the screen, and the row under the title has that length, as in `L of M1, out of date: 500 nm | find again`.

**A chart says at which found length it is.** A sweep and a map keep the found length, because a
search at each point takes seconds. An edit finds it again, so the design after the edit can differ
from the chart. A line above the chart gives the length and says so (`[data-kept-lengths]`). A sweep or a map
of the length itself has no such line, because it keeps no length.

**When no length passes, the value reads `none` and the verdict is undetermined.** The row under the title names the
requirements that conflict. Each value that needs the length says `Not calculated, because no L of ld was
found.`

### Corners

In the sheet panel, each [corner](terms.md#corner) of the sheet is checked (`help.ts`). The
operating range has one axis for each parameter that the design must work across, for example a
supply voltage. Each axis has a low end and a high end. At a corner, the design keeps its sizes, and
the engine checks it with the tables and values of that corner.

The chips of the operating range (`.sedge`) show the [design point](terms.md#design-point) and each
end of the operating range. Each chip shows the verdict glyph, the verdict word, a dot and the name
of the point. The count of compliant points includes the design point. It names only the borderline points
and the points without an answer, for example `complies at 7 of 9 corners · 1 borderline`, because the reader
can subtract to find the number that fail. That count is a chip with a neutral outline (`.compb`) and no
status colour, because the chips already show which points fail.

A chip that does not comply gives its reason after the name and a dot, in one line. Where a critical
check fails, the reason is the finding as one line, for example
`slew rate 9.04 V/µs / 50 V/µs −82 %`. For every other corner, it is the first line of `pointReason`
in `src/corners/describe.ts`, so the panel and a script give the same words. Where the engine ran no
corner of a condition, the reason stands once, after the name of the condition (`sharedReason` in
`Corners.svelte`). A corner where a requirement fails is non-compliant, although other values
there are unknown. The chips, the count and the corner table all read the verdict of the point
(`shownAs` in `verdict.ts`).

A corner without a verdict reads `— not calculated`. For example, when a voltage of the sheet is classed
`assumed`, the design point is undetermined and each corner of the operating range is not calculated. The
count then reads `1 undetermined · 4 not calculated`, so the one place that needs a fix stands out.

An advisory requirement never changes the verdict of a corner. If one fails at a corner, the chip
says so after its verdict, as in `✓ compliant · ✗ 1 target missed` (`advisoryFails` in
`Corners.svelte`). Those words are in the `--fail` colour, as the margin in its row is. When the
panel checks several corners, the checks table gives the worst margin of each check across them. A
requirement that fails at any corner then shows the ✗, and its worst margin is red.

The corner table (`.scorntab`) has one row for each condition. It scrolls sideways in its own box
(`.sscroll`). In a narrow panel, each row puts its detail on a second line. The column heads hide
there, so each row names its own axes, as in `✗ 0 of 3 CM_dc corners comply` (`.caxes`). Each
table declares its ARIA roles (`ROLE` in `Corners.svelte`), so a screen reader still reads a
restyled table as a table.

The verdict of a condition has its own cell, so the detail never repeats the verdict word. It is the
worst of the points of that condition (`conditionVerdict` in `src/corners/index.ts`). If the condition has no
operating point itself, the row says so. If only one of its range ends has none, the row is non-compliant. The detail
gives the margin of the requirement that binds. Where no margin was read, it gives the reason. The
detail lines of the reason and its fix open from `why`. A row with nothing more to say has no `why`.
For a circuit without an operating point, the detail has the words of the row under the title, and
`why` holds the whole reason. Where the circuit has several operating points at a condition, their number follows
the margin, for example `saturation of M1 +193 mV · 3 operating points`. Where a requirement is missed at a point that
the sheet does not show, the detail gives that margin, as in `V(b) −22 % at another of 3 operating points`. For a typed
value it gives both numbers, as in `gm/ID of M6 11.98 / typed 12 at another of 3 operating points`.

A block card shows the worst verdict of its own block over every point that is checked (`blockOver` in
`src/corners/index.ts`). It counts only the requirements of that block, so the card that fails shows
where to look. For example, a tail that leaves saturation at one end of the input range reads
`✗ non-compliant` there, and the card of the input pair reads `✓ compliant`. When the point that
decides is not the one on the screen, the reason in the card starts with the name of that point.

The `Check at` control selects the conditions at which the panel checks the design. Its three
options are the sizing condition, the conditions that you choose, and all conditions. It is a
segmented control. If you load only one condition, the other options stay in place but disabled,
with their reason under them.

The chart of one swept choice has a box that also checks each design at each corner of the operating
range. It is off by default, because it multiplies the number of evaluations. Its label gives that
cost before you tick it. With two corners, it reads `3 times the evaluations`. When the box is off,
the chart says that those quantities stay at their design values. The map of two choices has no such
box, because it checks exactly what the verdict checks.

### The margin chart

The margin chart in the sheet panel shows the margin of each check across a sweep. The axis is
linear and fixed from −100 % to 100 %, so one large margin never flattens the others. A line that
leaves this range continues in a narrow strip past a break in the axis. The key then says so, for
example `above 100 %`. The height of the plot follows its width (`PLOT_ASPECT`).

The look of a line comes from its group and its order in the sheet, never from its value
(`checkLineStyles` in `chart.ts`). Critical requirements use `--s1` to `--s4`, and a fifth
one uses ink. Advisory requirements are muted and dashed. The physical limits show as one ink line, which is the
tightest of them at each point. Where that line is below 0, dots in the `--fail` colour fill the
band down to 0. A hover on that line, or the keyboard focus on its entry in the key, draws each
physical limit faintly.

Each line has one label, at its end or inside the plot. The words of a label are ink, and a short
swatch beside them carries the colour and the dash of the line. Some series colours are below the
4.5:1 that text needs, so a label never takes them (`drawEndLabels` in `chart.ts`). A label inside
the plot has a short leader line (`MAX_LEAD`). If the chart is too crowded, the key names the
lines. Leader lines run in lanes above the plot. When room is short, requirements keep their leader
lines first, and the other lines end in a tick mark.

The chart marks each part of the sweep where a design is missing, or fails with no line below 0. One list
(`markedParts` in `sweepwords.ts`) gives the marks and the rows under the chart.

| Verdict | Mark |
|---|---|
| no operating point | a cross-hatch over the whole height |
| non-compliant, with no line below 0 | dots from 0 down, as under the physical limits. Where one result is plotted, the dots have the whole height, because its axis has no limit at 0. |
| not calculated, or beyond the table | a hatch over the whole height |

- A mark has its words at the top. Where a line runs there, they stand at the bottom. A mark that is too
  narrow for them has none, and its row names it.
- A proof holds only at the values where it was made. So its mark goes from the first of these values to the
  last one, and the space up to the next value stays clear. Dots go on to the next value where that one is
  non-compliant too.
- A proof at one value has a mark 6 px wide (`MIN_MARK` in `chart.ts`), so that it shows.
- A requirement on a part of the circuit with its own bias can have a margin where the whole design has no
  operating point or is not calculated. Its line runs across the mark. A name inside a mark keeps its ground.

The bar of [the feasible range](#the-feasible-range-of-each-choice) stands under the axis of the chart, above
the key (`ChoiceRange.svelte`). It tells which values pass, so no sentence does.

- The bar has the width and the scale of the chart, so its bracket stands under the place on the axis that it
  means. A length has a linear scale here, as the chart has.
- One line under it holds the words `Feasible range`, the lower limit, the numbers and the upper limit. With
  several conditions it starts `Feasible range at 9 conditions`, because the chart shows one of them. The borderline
  values stand at its end, for example `◐ 500 nm`.
- The range starts without a click. While it is calculated, the bar is hatched.
- A sweep of a target or of another value from outside has this bar too. Without a typed range, it covers the
  values of the sweep.

Under the key, each marked part has a row, in the order of the axis. A row holds the mark, the verdict, the first and
the last value, and the reason. For example, a five-transistor OTA with a low input reads `no operating point`,
`450 to 650 mV`, `No V(tail) balances the currents of in, inr, ld and ldr.`

- The numbers have the format of the line `Feasible range`.
- The reason is one sentence without a number, because it holds at each value of the row. The core builds it from the
  result (`sampleReason`), so it agrees with the verdict of a single run.
- Two reasons next to each other in one part have two rows and one mark.
- Where only a corner fails, the reason names it, for example `No operating point at VG = 800 mV.` If the sweep moves
  a value of this corner, the reason names its side, for example `at low VG`.
- The marker `why` after a reason opens the numbers, with the hint. They belong to the value of the row that is
  next to a calculated design, and the text starts with that value. There is no marker where nothing more is known.
- On a narrow screen, the reason stands on its own line under the numbers.

One plotted result has no line that shows a miss. So the chart marks its gaps also where the design is missing and a
line of the margin chart is below 0 (`plottedGaps`). A gap has dots where the tool proves that no value fits the circuit
and the stated regions. Elsewhere it has the hatch. A miss within the error of the table proves nothing, and a proof
about a simplified circuit does not prove the full one. The row gives the reason of
the gap (`gapReason` in the core), and not the requirement that fails beside it. For example, an OTA has an input that is
too low for its tail, and the input also misses its own requirement. With the gain plotted, the row reads
`non-compliant`, `450 to 563.8 mV`, `tail is out of saturation at every V(tail) that balances the currents of in, inr, ld
and ldr.`

A gap that no mark covers is one where the design has its sizes, and only this result or a value that it reads has no
number. The caption gives these gaps, with one sentence for each reason. The text behind its `why` starts with the value
that it describes, for example `This is the reason at VD = 1.3 V.`

### The map

The map of two choices shows where every critical requirement passes when two choices move together
(`ChoiceMap.svelte`). The other choices stay as they are. It is in the Sweep tab, and it takes the
place of the margin chart when you pick a second choice.

**It checks what the verdict checks.** It has no setting of its own for conditions. A link beside the
lists says what it checks, for example `at 9 conditions` or `at tt · 27 °C`, and a click opens
`Check at`. On a finished map, the mark of your design is in the feasible part exactly when no critical
requirement fails at a corner that the sheet checks. The last row goes through your design, so this
also holds beside an edge between two other rows. That row belongs to the design that the map was drawn
for. After you change the two values, the mark can stand on the wrong side of such an edge.

**You ask for it.** `Draw map` starts it, because it takes from half a minute to several minutes. The
button then reads `Stop`, the tab reads `running`, and the count of the rows stands beside it. The rows
nearest to your design come first. A change of the two choices themselves keeps the map, because it
holds for each of their values. Any other change clears it, and the button comes back. After `Stop`,
the finished rows stay.

**The feasible part has a fill, and each of its edges is a requirement.**

- The fill is `--map-clear`. The rest has the ground of the page, which means that no design was found
  there. The part that is not calculated yet is hatched. Where more rows can come between two rows, all
  of the space between them is hatched, except the feasible part that goes on.
- An edge has the colour of its requirement. The requirements take `--s1` to `--s4` in the order of the
  sheet, and the physical limits follow. A fifth edge is ink.
- A label on the side that fails says what fails, for example `Gain below 32 dB` or
  `inr leaves saturation`. The colour is therefore never the only sign. With several conditions, the
  label also names the one where the longest part of the edge fails first. A click on the label opens
  the requirement in the Design tab. A label with no free place is left out.
- An edge is a smooth curve through calculated values, and it never goes past them. Between two lengths
  of the table it is straight, because its values are lengths of the table too. When you point at it, it
  gives the requirement, the condition and the end of the operating range there. A click names
  the other requirements that fail one step beyond it.
- The axes follow the bar of the feasible range. A length, a current and a range of a decade or more
  are logarithmic, and gm/ID is linear. The lines of a length axis stand at the lengths of the table.
  Every length has a line, and it has its number where there is room.

**Dots and lines mark the designs at lengths of the table,** because only these lengths were simulated.
The fill between them shows how far the feasible part goes.

- On a map of two lengths, a dot stands at each pair that passes. It has the colour of the text and a
  thin ring of the ground.
- On a map with one length, a thin line goes along each length, inside the feasible part. The other
  choice is searched, so each design on the line has a length of the table.
- A key at the top right names the mark, for example `at lengths in the table`. A map without a length has none
  of these marks.
- The length that you typed can lie between two of the table. The feasible part then takes it in, and it
  gets no dot. A grey line under the designs says `460 nm is not in the table, so your design is
estimated.` The other two designs have only lengths of the table.
- With one length, the rows of the map go along the length, on whichever side of the plot it stands.

**The colour beyond an edge shows how sure the edge is,** by [the rule of a feasible
range](#the-feasible-range-of-each-choice). The marks come after everything else, and the progress then says
`edges, 3 of 9 rows`.

- `--near` fades out from the edge, in true size. The edge line stays, because it is the limit by the best number.
  Between two rows, the width of the fade changes smoothly along the edge.
- On a map of two lengths, each pair that is borderline has a soft spot. The straight edge between the pairs has no
  fade, because only the pairs were simulated.
- The label of a limit stands outside the fade.
- The key says `borderline` where a fade is at least 3 px wide or a spot is drawn.
- A length that the table does not store has a larger table error, so the fade is wider there.

**Three marks name designs, and the table beside the map gives their values.** An open diamond is your design, a filled
diamond is the design that the [goal of the sheet](sheet-format.md#several-values-that-meet-a-target) prefers among
those that were found, and a ring is the most room. The row of the filled diamond reads `smallest current × area`, as
the list at [`also fits`](#the-design-tab-of-a-sheet-with-a-circuit) does, and a column gives the value, for example
`214 µA·µm²`. A press on this number opens the small list of a calculated number with the supply current and the gate
area, because the product alone does not tell which of the two changed. Where no supply current is known, the row reads
`smallest gate area`. There is no filled diamond for a sheet with `"goal": "none"`, and none where the goal names a
length of the map. Room is how far both choices can move at the same time before a requirement fails, for example `±14
%`. It rounds down, and it counts a length only up to the last one of the table that passes. Where your design fails,
its requirement stands there, for example `✗ gain`, or `◐ gain` where it is borderline. `use` writes the two values of a
design into the sheet, and a line under the map offers to undo that.

**Point at a place to read its design.** The label gives the two values at once. After 0.3 s, it adds the
tightest requirement and the gate area of the calculated design, and its value of the result that colours the
map. A requirement that fails has its mark, for example `◐ gain −0.4 %` or `✗ gain −36 %`. A click writes the
two values. On a touch screen, the first tap shows the label with `use`. The arrow keys move the place, Enter
writes it and Escape leaves it. The pointer and the arrow keys go from one length of the table to the next, so a
click writes only these.

**A colour is one result over the feasible part.** You pick the result or the gate area. The fill then
takes the colormap, the edges are ink on a halo of the ground, and a scale gives the smallest and the
largest value. The colour is read between calculated designs, so it is for a look at the trend. The
label at a place gives the calculated value. The colour is logarithmic where the largest value is ten
times the smallest or more, and the scale then says `log`.

**Where no pair passes, the line above the map reads `none found`.** The map then shows the two edges
that cross, so you see which requirements leave no room between them. Each label stands on the side
where its requirement fails. When the same requirement fails at each place, the line says so, for
example `none found · gain fails everywhere`. The screen never says that no design exists.

In a panel narrower than 44 rem, the map is square and as wide as the panel, and the table stands under
it.

### The transistor in the Viewer

The Viewer has two parts (`Viewer.svelte`). The left column holds the fields of one transistor, and the
charts of its table stand at the right. Each part scrolls by itself. The values come from
`fivevalues.ts` and `sizing.svelte.ts`, and `SizingFields.svelte` shows them. The column has these groups:

- `Operating point` holds gm/ID, L and one field for each bias of the table. None of them depends on the width.
- `Size` holds I_D and W.
- `At this point` holds V_GS, V_dsat where the table stores it, gm, f_T, gm/g_ds and I_D/W. `+ quantity` adds a row for
  any other quantity of the table, such as r_o or C_gg. Its list is as wide as the column.
- `Noise and matching` is folded. The closed line gives the thermal noise. The coefficients in it can
  be typed before the transistor has a size.

**Any value can be typed, and five typed values fix the transistor.** L, V_DS and V_SB start with a value, so two more
are left to type. A table without V_SB needs four values. These rules hold:

- A typed value has a white field with a × that releases it. A value that follows from the typed ones is grey as soon as
  they fix it. For example, gm/ID turns grey after gm and I_D. Every other field is empty, with an example such as
  `e.g. 100 µ`.
- The line under W says what is missing, with up to three names that would help, as in `1 left to set · type I_D, W or
  gm`. At least one value has to depend on the width.
- The tool finds one of L, V_DS and V_SB at a time. If more are open, the line says so, because a search in two of them
  takes more than 10 s.
- A gm/ID with a V_GS finds an open V_DS or V_SB. The other transistors with the same values stand under W, as for any
  other found value.
- Under a found V_DS or V_SB, or a W, that the typed values fix only weakly, a grey line says how far 1 % of one of them
  moves it. It is [the line of a sheet](#the-design-tab-of-a-sheet-with-a-circuit), with the same list and the same press
  on a name. Where other transistors with the same values are named, the size has no warning that several widths fit.
- `>= 60` or `<= 60` in a field sets a limit in place of a value. The field then shows the calculated number, with `at
  least 60` under it. With an open L, a limit takes the shortest stored length that meets it.
- The tool finds only a length that the table stores, because only these lengths were simulated. If none of them has a
  typed value exactly, the field says `A found L comes in steps, so gm/gds can't be exactly 60.` The buttons `at least
  60` and `at most 60` make the value a limit.
- Another transistor with the same values stands under W as `also fits`, with the list and the button of
  [the row in a sheet](#the-design-tab-of-a-sheet-with-a-circuit). The line names its W and its gm/ID. Where the gm/ID is
  the same, it names the quantity that `use this one` limits, for example `W 5.958 µm, V_DS 42.58 mV`. The other
  transistor is a grey point on each chart. The one with the smallest current × area is used.
- While L, V_DS or V_SB is open and not found yet, the charts stay at its last value.

**A typed L is any length inside the table.** A length outside it is refused, and the reason names the range
of the table. The typed length stays when you select a device whose table does not reach it. The
transistor is then read at the shortest length of that table, and a line under L says so. A length
between two stored ones has a note, with a button for each of the two. The copied result has the same
sentence as a warning. A bias outside the table is read at the end of the table, and a line under its
field says so.

**Each mark and each note stands at the value that it is about** (`notesAt`). A mark in the label of W
says whether the size can be built from the table. A ✓ is a size inside the table, a ! is a width below
the smallest width of the table or below one finger of it, and a ✗ is a gm/ID above what the table
reaches. The reason of a ! or a ✗ is a line under the field. For example, a line under W says `W of
310 nm is below the smallest width of the table, 420 nm.` A typed value that this length does not
reach turns its field red. The reason under it says what the table has (`outsideText` in `correct.ts`). A gm/ID gets its
range, as in `gm/ID is 40. At this L the table has 1.088 to 29.54.` Any other quantity gets the nearest end, with the
gm/ID where it stands, as in `gm/gds is 200. At this L the table has at most 180, at gm/ID 14.` The next line gives the
lengths that work.

A note about the noise is in the fold, and the closed line then has a !, so the fold hides no warning.

Where the sized width is at least 1.5 table widths, a line gives it as copies in parallel, in the
layout that the netlist export writes for a transistor that no other one has to match: m copies of
W/m, so the total is the sized width (`widthCopies`). A width is never split into copies below the
smallest width of the table. The line also shows how far each copy is from the table width, because
the table describes a device at that width.

**The transistor stands on each chart.** The curve of its length is in the accent colour, 2 px wide,
and drawn over the others. It is drawn also where L lies between two lengths of the table. A circle
marks the point, and its label gives the value that the chart plots. A chart along any X axis shows the
point at its own place. A chart draws the current of the width that the table was made at, so the label
of a quantity that grows with the width names that width, for example `76.7 µA for W 10 µm`. With no
size, the charts show no point.

The charts are held at the length and the bias in the fields. When the charts run along another axis
than V_GS, they are held at the V_GS of the transistor. With no size, a V_GS field stands above them.

Above the row of the fields and the charts is a row with the device selector, the source details and
the Charts menu (`.viewbar` in `App.svelte`). The menu holds what is common to all charts, which is the
axis that they run along (`Sweep`), the tabs and the panels.

### A transistor of a sheet in the Viewer

The Viewer shows any transistor of an open sheet that has its circuit (`sheetviewer.svelte.ts`). A click
on its name in the Design tab opens it, and the list `Transistor` above the charts names the others. With
`none`, the Viewer shows the device that the header selects. Transistors with the same length and nearly
the same gm/ID, such as a pair, are one entry, for example `M1, M2 · 5T OTA`. Its voltages are those of
the first transistor.

**The numbers are those of the sheet.** The table, its condition, V_DS and V_SB come from the result of
the sheet, and the charts are held there. The point then lies on the curve, because both are one read of
the table. The charts of a diode-connected transistor are held at its V_GS, because its drain is there. If a
current flows against the drawing, the fields and the charts have the voltages from the end that acts as the
source. A grey line says `The current flows from out to in, so the drain and the source are exchanged here.` The
name of the table stands beside the list, with its one condition, and with its finger width where the
device has several. The device that the header selects stays as it is, because a change of it would change
the sheets. The row under the title of the sheet stands above the charts too (`VerdictLine.svelte`), so you see what a change does to the requirements.

**Only a choice has a field** (`transistorview.ts`). Each other value is sunk. When you point at it, it
names what sets it, for example `KCL at node tail sets it.` or `The table at gm/ID, L, VDS and VSB sets it.`
A click on it leads there in the sheet. The sentence comes from the same record as
[the list of the number](#the-design-tab-of-a-sheet-with-a-circuit), so the two always name one source. A
length or a width that follows another transistor names that one. The
fields are those of the sheet, so they take the same expressions and give the same messages. A text with a
mistake stays in its field, in red. An equation such as `M3.gm_id` takes the field away, because the value
is then no choice.

**The feasible range of each choice stands under its field, as in the Sensitivity tab.** A click on the
hatched bar starts the search, and the two places share the result. On the charts, a wide band in the
accent colour covers the part of the curve that is feasible for gm/ID. An upright mark through the point
covers the values that the chart gives over the feasible lengths, at the present gm/ID. It is in ink,
because the accent colour belongs to the present length. A key below the charts names the two marks while
they show.

**You can move the point along its curve.** gm/ID moves in steps of 0.1 S/A, and the numbers in the
fields follow. The sheet is calculated when you release the point, so its line and its numbers change
then. The arrow keys move the point by 0.1 S/A, and with Shift by 1 S/A. Escape puts it back. A click on
another curve gives the transistor that length. The pointer is a hand on such a curve, and the line under
the chart says what the click does. Each move is one change of the sheet, and `undo` above the charts takes
it back. Where the change before is the import of the sheet, this `undo` is off, because it would close the
sheet.

A transistor without a size has its fields, and its charts have no point. A note says which voltages the
charts are held at. A transistor without a table has no charts. Its page then leads to `Load tables` and to
its form in the sheet.

The cursor of the keyboard goes with the view. From the name it goes to the list `Transistor`, and `back to
sheet` brings it to the name again. On the canvas, `back to sheet` opens the row of the transistor under the
drawing. Beside the voltages there are no rows, so the switch goes to `Rows`.

The row of the verdict stands on a line of its own under the list and the links. The charts then stay in place when the
verdict changes. On a phone the row stands between the list and the links, and the fields come before the charts.

### Viewer charts

**One row of switches above the charts chooses the other lengths.** The choice is one for all charts of
a tab, and it stays with the tab. The switch of the transistor's own length is on, and it stays on. The
other lengths are thin and grey, because their order and their names tell them apart. A chart holds four
of them at most, and a fifth opens a second chart, which draws the transistor too. When eight are on, one line
says why you cannot turn on another.

**With more than 16 lengths (`PICK_MAX`), the row folds** (`foldrow.svelte.ts`). Closed, it shows only the
lengths that are drawn, the transistor's own among them, and then `+ length`. This opens a switch for each
length, and the row stays open while you choose several. `close` closes it. For example, 39 lengths take
three lines on a wide screen and eight on a phone, and one line when the row is closed. A length that you
hide in the closed row keeps its place until you open the row or change the tab. A second click then brings
it back, and the other switches don't move under the pointer.

A tab opens on four lengths, spread evenly from the shortest to the longest (`openingValues` in
`familyscale.ts`). They are always values that the table stores. They spread by their logarithm,
because a table stores short lengths closer together. For example, a table with 13 lengths from
0.15 µm to 2 µm opens on 0.15, 0.4, 1 and 2 µm.

**The header of a chart has the quantity, its unit and one menu** (`Panel.svelte`). A click on the
quantity opens the list of quantities. A click on the unit changes the scale, and the unit then says
`log`. The unit of the X axis does the same. The menu `•••` holds the title of the chart with the slice
that it is read at, the X axis, the family, the tables to overlay, the exports, the table view and the
removal of the chart.

**What the pointer reads lies over the place below the chart** (`.read` in `Panel.svelte`). It takes no
room of its own, so the curves hold still while you aim at one.

A family is the set of curves that one swept axis gives, for example one curve for each channel
length. A family that is not the length has its own buttons on its chart. Its curves have four places,
and each place has its own colour, dash and marker (`SERIES`, `SLOT_DASH`, `SLOT_MARKER`), so you can
tell the curves apart without colour. A fifth curve opens a second chart. A value keeps its place, and
so its look, while it stays on the screen. With two charts, the buttons are grouped by chart, then come
the values that are off. When eight curves are on, one line says why you cannot turn on another. With more than 16
values the row folds as the row of lengths does, for example with `+ V_DS`. The values that are off then
show only while the row is open.

A value at which X or Y has no number gets no curve, and the others are drawn. For example, a transistor
carries no current at V_DS = 0 V, so it has no gm/ID there. The switch of that value can't be used, and
its reason is `At VDS = 0 V, gm/ID has no value.` A chart never opens on such a value. Where a chart has
no such switches, a note above the curves says it.

A family with more than 8 values also has a button in the menu that says what a click shows. `all curves`
draws every value in one chart on a colour scale, and `pick curves` goes back to the switches. A chart
opens on picked curves, because the colour scale shows a trend and no single value. Only the table that
the bench reads sets the view, so an overlay never changes it. The transistor's own length is drawn over
the colour scale too.

The colour scale is the viridis colormap (`colourOf` in `Panel.svelte`). For lengths it is
logarithmic, so the short lengths do not all take one colour. Its title is then `L, log`, and the bar
also names one stored length near its middle.

The colormap uses only the stretch whose colours hold a contrast of 3:1 against the ground of the
theme (`viridisSpan` in `colormap.ts`). On a light ground, it stops before its light yellow end. On
a dark ground, it starts after its dark purple end. The map uses the same stretch.

The name of a length stands at an end of its curve (`namesAtEnds` in `labelgeom.ts`). It touches the
curve, and every other line is farther away, because the grey curves look alike and only the place of
a name tells which curve it belongs to. The names stand at the end where more of them find such
a place, and the rest at the other end. A name that finds none is not drawn. Where fewer than half of
the other lengths would have a name, the chart names only the length of the transistor. The pointer
names each curve. The name of the transistor's length is bold and in the accent colour, so it can also
stand a short line away from its curve.

The curves of each other family have labels with a swatch, as on the margin chart. Where a chart is too
narrow for names, a key under it names the lines, and the other lengths then have markers.

The menu of each chart lists the tables to overlay. It lists each condition of each loaded
device, and a device with several conditions also has a box for all of them. Each table that you
tick is drawn dashed on every chart, and the table that the bench reads stays solid. The key and
the labels then name the condition or the device of each line. The overlay is drawn for the values
whose switches are on. If a table that you tick has no curve at those values, a note names it. The
colour scale draws only the table that the bench reads, and a note then says that the overlay is hidden.

A chart against gm/ID or V\* draws one value for each X. Where a table gives one gm/ID at several
gate voltages, the curve shows the one nearest strong inversion, and the cursor reads the same point.
It is the point that a transistor is sized at. The curve then drops steeply past the first peak of gm/ID. A note
above the curves names the curves where this happens, and it wraps so that a phone shows all of it.

A chart with a logarithmic X axis draws its curves at equal steps of the logarithm, so a curve over
current covers each of its decades.

### The data-quality line

The second row of the window summarizes the data-quality checks (`.qa.sum` in `App.svelte`). It is
one line, and it opens only on a click or a key, so the views start right under it. The closed line
names the table on the screen in `--mono`, with the full name in its tooltip. It also gives the
counts of the problems. If the line is too short, the device name gets shorter at its start, because
the names of one process differ at their end. The counts never get shorter. The finger width, where
the device has several, stands after the name and never gets shorter either. On a phone the line
leaves out the process, because the header shows it right above. The line then reads
`…_nfet_01v8 · 1 µm finger · tt — 1 warning` (`tableNameParts`).

A clean table reads ✓ and `no warnings`. The closed line gives only the counts. A problem that
repeats at several lengths counts once. The tooltip of the line says how the lengths fold, for
example `1 warning (4 lengths)` or `2 warnings (10 findings across lengths)` (`qaCountParts` in
`qalines.ts`).

Each severity has its own count and word, for example `1 error, 2 warnings, 1 note`. An error shows
✗, a warning shows !, and a note shows a circled i. The three signs line up in one centred column
(the `mark` snippet and `.ic` in `App.svelte`, with the signs from `severityMark` in `qalines.ts`).
At the right end, a few words name the other tables that have problems. The line never wraps. At
600 px and below, those words shorten to the count of other tables and any worse count, as in
`+4 · 1 error` (`.qamore`).

When the line is open, each problem is one sentence, and its tooltip gives the code of its rule.
Each number in a finding has its unit after a no-break space, as everywhere in the app (`validate`
in `src/qa/index.ts`). Examples are `vgs reaches 1.2 kV in magnitude` and `on 100 % of a vgs sweep`.

The open list puts errors first, then warnings, then notes. A problem that repeats at several
lengths is one sentence that lists the lengths (`qaLines` in `qalines.ts`). After the list, a
button for each other table gives its name and its counts. A click on that button selects the
table. The last line gives the number of tables that the checks read.

The source of each table is in a `details` element beside the device selector of the Viewer. It
lists the device, the source and each value of the condition. Where the file gives them, it also
lists the width of the characterization, the simulator, the date, the polarity and each other
metadata field. It always says where the thermal-noise figures come from. It also always gives the
smallest width of the device, or `not given`. A field that the importer
filled in is marked as assumed, with the reason (`assumedMark` in `App.svelte`).

A missing column is not a data-quality problem, so a table with fewer columns can still read clean.
The import screen, the quantity picker, the fields of the Viewer and the chart notes say which quantities the
missing column costs.

A table can lack the overlap capacitance. The data-quality line then gives the full sentence with the
fix. The f_T field of the Viewer, and each chart that reads a gate capacitance or fT, show a short mark. A sheet gives
one warning for each such table and names what reads it. It gives none where nothing reads it.

A table can give no slope of the flicker noise. Each chart that reads `ef` or `fco`, and the noise of
the transistor in the Viewer, then show `≈ flicker slope 1 assumed · none in the table`. The mark is muted and starts with
≈, because the slope is a stand-in and the data is not wrong. A sheet gives one warning, as it does for
the overlap. The data-quality line stays silent, because the table is complete for every other figure.

A table can have a V_GS step above 50 mV, which is too wide for the slopes of gm. Each chart that reads
`dgm` or `d2gm` then shows `≈ g_m′ and g_m″ from a V_GS step of 100 mV`, in the same muted form. A sheet
gives one warning. The screen writes `dgm` as g_m′ and `d2gm` as g_m″. In a field, the designer types
the plain names. If the designer types `gm2` in a chart, the message is `gm2 is not defined. The slope
of gm along V_GS is dgm.` A curve of a slope ends before the two ends of the V_GS sweep on every table,
so the line that counts the points not drawn leaves those points out.

### Header chips

A device chip (`.chip.dev`) is filled and has no border. It names a loaded device, and it does
nothing on a click. A device with tables of several finger widths has one entry for each of them in a
menu, with the finger width in its name, such as `nch · 4 µm finger` (`fingerName`). Its chip in the
header names all of them, such as `nch · 1, 4 µm finger`. The condition chips are those of the finger
width on the screen, so a click on one never changes the finger width. A switch to another process
shows the finger width nearest to the one on the screen.

A condition chip (`.chip.cond`) is a button that selects the condition on the
screen. A star marks the nominal condition, and a ring marks the condition on the screen
(`.chip.cond.on`). The last chip, `…`, opens a menu with two actions. One makes the condition on
the screen the nominal condition, or clears that choice. The other, `Conditions of every table…`,
opens the import screen on every loaded table. The gear shows a dot while the browser stores any
data, also the place of a folder, so stored data is never hidden.

### Fields and buttons

A field for a typed value has a visible border (`.fld`). A changed value has a tint until you save
it (`.changed`). A value that the engine solved sits on the sunk ground with no border, and you
cannot edit it (`.solved`). If the app refuses an entry, the field turns red, and the old value stays
in force. The reason stays under the field until your next entry (`markInvalid` in `eng.ts`).

A typed value that lies outside the table of a transistor has the same red field, and it stays as
typed. The message under it gives the value and the range of the table, for example `L is 0.5 m. The
table has 180 nm to 2 µm.` (`outsideText` in `correct.ts`). A unit that both ends have is written once,
as in `1 to 4 µm`. The message takes the width of the column of its
field, and at 400 px the full width of the row. A length that only lacks its prefix also has a button
with the correction, `use 0.5 µm`. The tool never applies a correction by itself. The message at the
field is the one place that gives this reason. The warnings, `why` and the corner of the design point
leave it out, and a check that waits only on such a value reads `not calculated` with no sentence. The lengths and the voltages of a table are fixed. The range of
gm/ID or V\* follows from the length, and the voltages can narrow it. So its message says `At this L the
table has`, or `At this bias the table has` where the voltages are known. Where the length itself is
outside the table, only the length has a message.

A control that you cannot use stays in its place, with its label, and stays in the tab order
(`disabled.ts`). Its reason shows in one line under it (`.why-disabled`). In a dense row, the reason
opens on a click. Use a segmented control (`.seg`) only when all its options fit in one row and the
designer changes the option often. Give a screen one primary button (`.btn.primary`). Use a quiet
button (`.btn.quiet`) for undo, dismiss and the other secondary actions.

The focus ring shows only for keyboard focus (`:focus-visible` in `app.css`). It is a 2 px line in
`--focus`, 2 px outside the control. In a segmented control, the ring sits inside the button, so the
edge of the group does not show twice.

The description of a sheet and the note of a value show on one line until you open them. A click or
a key opens each one, and each one keeps its own state (the `clamp` snippet in `SheetPanel.svelte`).

A sheet can declare a parameter as an axis-sign selector (`"convention": "axis-sign"`). The value
is the sign of the vgs axis of the table that its devices are sized on, whatever the sheet types.
The field then shows that sign on the sunk ground with no edge, and you cannot type there
(`.fromtable` in `SheetPanel.svelte`). A line under the field names the selector, each table and
its sign (`selectorText` in `src/sheet/types.ts`). If no table of its devices records a direction,
the typed value stands, and the line says why. If its devices are sized on tables of opposite sign,
no one value is right. The field then shows `—`, the line names both tables, and the verdict is
undetermined.

In the Picker, a display unit can change the number that the engine receives. A line under that
field then shows both numbers, for example `gain 32 dB = 39.81 V/V` (`conversionText` in
`pickerSpec.ts`).

### A typed expression

A designer types an expression in one line, and `ExpressionField.svelte` reads it while it is still a
text. The Viewer uses this field for the custom quantity of a chart axis, and the Design tab uses it for
the [lines of a sheet with a circuit](#the-lines-of-a-sheet-with-a-circuit).

A list completes the name at the cursor. It opens at the second letter of a name, or directly after a
dot. Each entry gives the name, its meaning and its unit. The meaning is the label of the quantity in
`src/namespace.ts`, so the list and a chart title use the same words. The first entry is already
chosen. Up and Down move through the list, Enter or Tab takes the chosen name, and a click takes any
name. A function comes with its opening bracket. The list holds only the names that the field can
read, so a quantity whose column is missing from the table is not in it.

Enter, or leaving the field, accepts the line. A line with a mistake is not accepted. The text stays,
a wavy underline marks the mistake, and one short sentence under the controls says what is wrong.
The chart, its title and its axis keep the last accepted expression. Escape closes the list first,
and then it gives the last accepted expression back.

The message has a button for each clear correction, two at most. The app never corrects a line by
itself, because only the designer knows what the line means. These are the messages:

| Typed               | Message                                          | Buttons                 |
| ------------------- | ------------------------------------------------ | ----------------------- |
| `2 gm`              | A \* is missing.                                 | `add it`                |
| `gmm`               | gmm is not defined.                              | `use gm`                |
| `log(av0)`          | log has two meanings.                            | `use log10`, `use ln`   |
| `10K`               | 10K has two meanings.                            | `use 10k`, `use 10`     |
| `4k*T`              | 4k has two meanings.                             | `use 4e3`, `use 4*k`    |
| `1.5V`              | A number has no unit here.                       | `use 1.5`               |
| `gm*ro1 \|\| ro2`   | Put the parallel part in brackets.               | `use gm*(ro1 \|\| ro2)` |
| `cgs \|\| cgd`      | Capacitors in parallel add.                      | `use cgs + cgd`         |
| `gm \|\| gds`       | Conductances in parallel add.                    | `use gm + gds`          |
| `ro \|\| gm`        | \|\| is for resistances only.                    | none                    |
| `sqrt gm`           | Put what sqrt reads in brackets.                 | none                    |
| `4kT`               | A \* is missing.                                 | `add it`                |
| `2,5*gm`            | A decimal has a point.                           | `use 2.5`               |
| `gm**2`             | A power is written ^.                            | `use gm^2`              |
| `3 % 2`             | % can't be used here.                            | none                    |
| `ft`, without `cgg` | ft needs the cgg column, which this table lacks. | none                    |

The name on a button is the nearest name that the field can read (`meantName` in
`src/expr/typing.ts`). A name that differs only in its case, `_` or `.` comes first, then one with a
doubled letter, then one that is one or two letters away. A node with exactly the typed name comes
before all of these, so `VIN` becomes `V(VIN)` beside a source `Vin`. If two names are equally near, the message
has no button. The brackets for `||` are the ones that put resistances in parallel, by the units of
the names. If more than two places for them do, the message has no button.

`add it` puts each missing `*` in, so `4kT` becomes `4*k*T`. `1,000` can be one or a thousand, so its
message has no button. Any sign that the tool doesn't calculate has the message of `%`.

### The lines of a sheet with a circuit

In the [Design tab of a sheet with a circuit](#the-design-tab-of-a-sheet-with-a-circuit), the designer
types each requirement and each equation as one line (`Requirements.svelte`, `Equations.svelte`). The field is the one of a typed
expression, with the same list, keys, messages and buttons (`SheetLine.svelte`). Each list ends in an
empty line, with an example in grey: `gain >= 40 dB` and `gain = M1.gm*Rout`.

**A design can be written from the top down.** A name that nothing defines yet is not a mistake. It gets
an empty line in the equations, under the equation that reads it, and it counts as `left to set`.
After Enter, the cursor goes to the next empty line. So `T0 = beta*A_ea` is followed by `beta`, and then
by `A_ea`. If the new name is nearly one that the sheet has, the empty line has the button `use Rout`.
A name with another first letter or another digit is a different quantity, so it gets no button.

**The file keeps a line with a mistake.** The line counts as `to correct` and stays open as text with
its message. Only the values that read it are hatched. A line that the file can't have stays in its
field with the reason, for example a second equation for `Rout`. Escape, or an empty field that you
leave, gives the old text back.

**One number on an equation line is a value,** such as `CL = 10 pF`. It gets a field under `Other
values`, below the equations. If the name is a component without a value, the number goes into the field
of that component.

**An equation shows typeset, and a click opens its text.** The name that it defines is bold there. If
only that name changes, it changes everywhere in the sheet. If the expression changes too, the line is
another equation, and the old name keeps an empty line while something reads it.

**The sign of a requirement is a list** in front of its limit, in the form of `W ▾` in the row of a transistor
(`QuantityPicker.svelte`). It holds `≥ at least`, `≤ at most` and `= equal, within a tolerance`. The last entry, `edit
the line`, opens the text of the row. A line that gives only a name, such as `Av`, starts with ≥. A screen reader gets
`sign of Av: at least`, so it says which sign is chosen. The name in the row leads to the equation or the field that
gives the result. These rules hold:

- The tool never guesses the sign from the name, because only the designer can tell which quantity must be large.
- The row of a headroom has no list, because a headroom has only a lower limit. A press on its sign opens the text.
- With `=`, a second field takes the tolerance, as in `gain = 50 ± 2 %`. This requirement holds from 49 to 51. The line
  takes the same text, also with `+-` in place of `±`.
- An empty field means 0.1 %, or the tolerance that the sheet states. It shows this number in grey.
- The tolerance is a percentage of the limit as a plain number. So 1 % of 40 dB is 1 % of 100, and not 0.4 dB. A range
  in dB or in volts takes two lines, one with ≥ and one with ≤.
- A percentage of 0 has no size, so the field is off where the limit is 0. The side `This topology` shows the tolerance
  behind the unit of the target, and nothing for a target of 0.
- Another sign takes the tolerance away. One `Undo` brings both back.

**The ± of a target opens which results pass** (`Tolerance.svelte`), because a ± can also be read as an error of the
result. It has a dotted underline. For `gain = 50 ± 2 %`, its box reads:

| tolerance of gain                  | ± 2 % |
| ---------------------------------- | ----- |
| lowest                             | 49    |
| highest                            | 51    |
| A result between these two passes. |       |

These rules hold:

- The box opens as the one of a capacitance in an equation does: after 150 ms under the pointer, with the focus, and on
  a click or a tap, which keep it open. On a phone, a tap is the only way. So the ± is at least 24 px wide and high.
- The two numbers have the unit of the limit. For `Av = 40 dB ± 1 %` they read `39.91 dB` and `40.09 dB`, so you see that
  1 % is not 0.4 dB. They have as many digits as tell them from the limit.
- An empty field has the same box, with the tolerance that counts.
- A limit that is an expression has no number of its own. The box then says `A result within 1 % of 2*M1.ro passes.`
- While the field has a mistake, the ± has no underline and opens nothing, because the text states no tolerance. It is
  plain text beside a limit of 0.
- On the side `This topology`, the underlined text `± 2 %` opens the same box.
- The ± of a table error is another mark. It stands beside the result and is grey, or in the warning colour where the
  error is larger than the margin. A press on it opens its reason under the row. The ± of a tolerance stands beside the
  target, in the colour of the text.

**An exact target is accepted and never suggested.** A length or a number of fingers changes in steps, so a design
almost never has exactly one number. So `Av = 40 dB` is a requirement like any other, and its row has the buttons `at
least 40 dB` and `at most 40 dB` when the design misses it. They stand there only where the miss is larger than the
[table error](#the-table-error), and only while nobody has stated a tolerance. A stated tolerance says
how far the design may be off.

**An empty text and Enter remove a line.** `Undo` brings it back.

**A click on a name puts it into the line that has the cursor.** This holds for the name of a
transistor, a node and a component. After a transistor and its dot, the list opens with the quantities.
Without a cursor in a line, a click on the name of a transistor opens its curves, and a click on one of
the others opens the form of that part.

In the list, each name has its value in the design at the right. Without a value, the place is hatched.
The list offers `headroom` only on a requirement line. These messages occur only in a line of a sheet:

| Typed                                        | Message                                       | Button                    |
| -------------------------------------------- | --------------------------------------------- | ------------------------- |
| `2*M1.gmm`                                   | M1 has no gmm.                                | `use M1.gm`               |
| `M1*2`                                       | M1 needs a quantity, such as M1.ro.           | none                      |
| `2*10 pF`                                    | A unit stands only beside a single number.    | `use 2*10p`               |
| `M9.gm`, and there is no M9                  | M9 is not defined.                            | none, or the nearest name |
| `10 mega`                                    | 10 mega is not a number.                      | none                      |
| `x = 2*x`                                    | x reads itself.                               | none                      |
| `a = b + 1` and `b = 2*a`                    | a and b read each other.                      | none                      |
| `M8 = 3`                                     | M8 is a transistor.                           | none                      |
| `M1.gm = 3`                                  | Type it in the row of M1.                     | none                      |
| `V(out) = 1.5`                               | Type the voltage at the node.                 | none                      |
| `C(out) = 1p`                                | The tool adds up the capacitance of a node.   | none                      |
| `Rout = 2*x`, and Rout has an equation       | Rout is defined already.                      | none                      |
| `CL = 10 pF`, and CL has a value             | CL is 4.7 µF already.                         | `use 10 pF`               |
| `headroom <= 50 mV`                          | Headroom needs a lower limit.                 | `use headroom >= 50 mV`   |
| `M2.headroom >= 0.1`, and M2 is placed as M1 | M2 has the headroom of M1. Write M1.headroom. | `use M1.headroom >= 0.1`  |

A tolerance that is no percentage has a message too, on the line and in its field. For `Av = 40 dB ± 0.5 dB` it is `±
takes a percentage. Write one line with ≥ and one with ≤ for a range in dB.`

**Equations that read each other have one message,** at the first of them. Each of them has the red
field, and `to correct` counts them once. If the loop goes through a transistor, there is no message,
because the calculation can search for the value.

**An expression in a field gets the same check as a line.** This holds for each value of a transistor, a
component, a node and a source, and for the ratio of a mirror. The field is red, and the message stands
under its row with its button. A new name gets its empty line in the equations.

**Units that don't fit give a note and no mistake.** The line `a1 = V(out) + M1.id` keeps its number, and
`V plus A.` stands below it in the warning colour. A field whose expression has another unit gets such a
note too. For `M3.gm/2` as the gm/ID of M3 it is `This gives S, not 1/V.` The note doesn't count as `to
correct`, and it changes no verdict, because the number can still be the one that the designer wants.

**A line can read each column of the table.** After `M1.`, the list also offers a column that only the table
of M1 has, such as `rg`. While M1 has no table, such a name waits for the table and is no mistake.

**A limit is shown with a prefix also where its unit is not known.** So `GBW >= 10M` reads `10 M`. The unit
stands beside it as soon as an equation gives one, for example `Hz` from `GBW = M1.gm/(2*pi*C1)`. The
signs `=>` and `=<` are read as `>=` and `<=`.

**A requirement can hold at the design point and fail at another one.** Its row then shows the value and
the margin of the point where it is worst, and names that point. The value at the design point stands
below in grey. So a cross never stands beside a number that is good. If the requirement holds
everywhere, the row shows the design point, and the smallest margin stands below with its point. The row
of the headroom also names the transistor that has the least, as in `M9 has the least`.

**A requirement can have no number at some of the points,** for example because the table at one condition has
no C_DD. This changes nothing for the other requirements. Each row reads every point where the numbers of
its own requirement are there (`worstPointByCheck` in `src/corners/index.ts`).

- The row says below its value where the number is missing, as in `not calculated at ss · −40 °C`. It names the
  first point and counts the others. Pointing at the text gives them all. Where a condition has the number at none
  of its points, only the name of the condition stands there.
- The mark is then `?` and not ✓, because nothing says that the requirement holds at each point. If it fails at
  one of them, the mark is ✗, because one miss decides.

On a phone, the result and the margin of a requirement stand under its name and its limit. A long
equation has the line below its name, and its value stands under it. A message has a line of its own.

### The feasible range of each choice

The Sensitivity tab answers two questions about each [choice](terms.md#choice). How far can it move
before a requirement fails, and which one? How much does each requirement move with it? One table
answers both (`ChoiceTable.svelte`), with one row for each choice. A row has the value, the
[feasible range](terms.md#feasible-range) and one column for each requirement. The heading `Feasible range`
says below it that the other choices stay fixed, because each range moves one choice alone.

**The range stands between the names of its two limits.** The name on the left sets the lowest value,
and the name on the right sets the highest. The bar (`FeasibleBar.svelte`) takes its marks from `BarTrack.svelte`, as every other bar of a range does:

- The clear part is the feasible range, and the grey part is not feasible. The hatched part was not
  calculated. A length has such a piece between its last value that passes and the next one, which fails.
- A bracket is a limit. An end with no bracket is an end of the values that were searched. When you
  point at it, it reads `end of your range`, `end of the table` or `end of the sweep range`.
- Where no requirement limits a side and the end is one that you typed, `end of your range` stands there as
  a link. It opens the row of the value in the Design tab, with the cursor in the field of that end.
- The diamond is the present value. It is open for a value that you typed and filled for a found
  length.
- A length, a current and a range of a decade or more have a logarithmic scale. gm/ID has a linear
  one, because a designer thinks of it in equal steps. Under the chart of a sweep, the bar takes
  [the scale of the chart](#the-margin-chart).

**The colour beyond a limit shows how sure the limit is.** The limit comes from the best number of the table, and
that number has an error. So `--near` fades out from the bracket to the grey, in true size on the scale of the bar.

- The strength of the colour is 1 − miss / (2 × [table error](terms.md#table-error)). It is full at the limit, half
  where the miss equals the error, and gone at twice the error. It goes to twice the error, because the error is an
  estimate and the real one is larger at some places.
- The colour is only outside the limit, because a design inside passes by its number.
- A length is one of the table, so each borderline length has a soft spot of a fixed size. The hatched pieces stay.
- A second line under the numbers says how far borderline reaches, for example `◐ from 9.09`, `◐ up to 8.522` or
  `◐ 500 nm`. It ends where the miss equals the error, as the verdict does. Where the stretch is shorter than 1 % of
  the bar, the line is left out.
- Where nothing passes, `none found` stays, and the line names what is borderline.
- The diamond is in `--near` where the present design is borderline.

**A limit says where it fails when you point at it,** for example
`swing ≥ 2·swing_target · CM_dc = 950 mV`. A sheet with a circuit shows no names of targets, so there it
says the number, as in `Av ≥ 60`. For a length it also names the next one of the table, as in
`offset ≤ 10 mV · fails at 700 nm`. A click opens the requirement in the Design tab. On a touch screen, the
first tap shows these words, and a tap on them opens the requirement.

**The limit `no answer` opens its reason,** because no requirement ends the range there. It has a dotted
underline. A click, Enter or a tap shows the place and the reason under it, with each sentence on its own
line, and Escape closes them.

**The numbers of the range follow the bar.** They have one unit where both ends share it, for example
`180 to 515 nm`. These texts take their place where there is no range:

- `none found` means that no value that was tried passes. Its limits stand on the sides that they
  allow. The screen never says that no value exists, because the search tries only some of them.
- `none found · ≤ 21.7, ≥ 22.2` gives both limits where they cross, because the gap shows how close
  the choice comes. The bar then has two brackets that face away from each other.
- `no range given` means that nothing says where to look. The sheet format gives
  [the ranges that count](sheet-format.md#the-feasible-range-of-a-choice).
- `not calculated` means that the verdict is undetermined, so no design stands to move. One sentence
  above the table gives the reason.

**The ranges start with a click on `Find how far each can go`,** because one range takes seconds. The button is
`Stop` while they run. They arrive one after the other, and the tab label then says `running`. A
click on one hatched bar finds only that range. An edit of any value clears all the ranges, because
each one depends on all the other choices.

**The columns on the right give the change of each requirement in percent, for 1 % more and for 1 % less.** Their
heading is `If this value rises or falls 1 %`. Each cell has two lines, and a column before the numbers names the
step of each line, `+1 %` and `−1 %`. Both numbers show, because one of them can hide what the other does. On a
cascode, 1 % more of the source node raises the gain by 0.86 %, and 1 % less lowers it by 1.33 %. A mean of the two
stands nowhere. The changes fill when the tab opens. The value of a choice is a field, so you can act on a row where
you read it (`ValueField.svelte`). After an edit the old changes stay in grey until the new ones are there. Where a
line has no number, a `why` marker opens the reason in place (`Why.svelte`).

**The lengths have rows of their own below the others, under `If L goes to the next length in the table`.** A length
1 % above a stored one was never simulated, so a change there would come from the curve between the stored lengths.
The changes at the next longer and the next shorter stored length are ones that you can select. The column of the
steps names the two lengths, and every table that reads the choice stores them. These changes are much larger than
those for 1 %, so they have one digit after the point and the others have two. The two groups share the columns, and
a sheet that has choices of one kind only has one group.

Where a choice has no value on a side, words stand in place of the step and run over the empty cells of the line.
There is no `why` marker then:

- `longest in the table` and `shortest in the table` mean that a table has no length beyond this one.
- `end of your range` means that the step goes beyond the range that you typed.
- `longest shared length` and `shortest shared length` mean that the tables of the transistors that share it have no
  length beyond this one in common.

**Each requirement is read at its worst point,** which is a condition or an end of the operating range. It is the point
that the row of the requirement names in the Design tab. Both numbers are read there, also where a step makes another
point worse. With several conditions, the condition stands under the name of the requirement, for example
`ss −40 °C`. A name can take two lines there. The line below the heading then says `each result at its worst corner
changes by, in %`. A requirement that fails has its mark before its name. When you point at the head of a column, it
also names the end of the range, for example `gain · ss −40 °C, VDD = 1.62 V`.

**One requirement orders the rows of each group** by the larger of its two changes, the largest first. At first it is
the one that the row under the title names. A click on a head orders the rows by that column. When the design fails
and all the ranges are known, the choices that have a range come first in their group, because each of them can
repair the design alone. The choices whose limits cross follow.

**The left and right arrow keys go along one line, and the up and down keys go between the lines.** A screen reader
hears the side with each number, as in `gain −1.33 % for 1 % less of cascode source node`.

**A press on a change opens the list of what moves the result** (`reasonlist.ts`), because the change alone does not
say it. The list opens and closes like that of a calculated number, and its parts come
[from the core](sheet-format.md#sensitivities). These rules hold:

- Every change has a list, also those under `All 12 results`. In the column that orders the rows, the changes have a
  dotted underline at rest, so that you see that they open. In the other columns it shows under the pointer and with
  the focus.
- The list is about one of the two numbers. Its head has the result, the choice with its step and the change, for
  example `gain`, `cascode source node, 1 % lower` and `−1.33 %`. For a length the step is `700 nm to 560 nm`. The head
  also names the point where that is not the design point, as in `at ss −40 °C, VDD = 1.62 V`.
- A sentence gives the reason where one of these three forms fits (`changes.ts`). Without one, the rows stand alone.
  - One small part of a sum: `L of ld moves only gds of ld, which is 18 % of the sum in Rout.`
  - Two parts against each other: `A higher gm of in, inr raises the gain, but a higher gds of in lowers it almost as
    much.` It names two rows of the list, the larger effect first. The reader can check each word in the row.
  - One large part of a sum: `gds of in falls 18.2 %, and it is 82 % of the sum in Rout.`
- The equations below it are those of the sheet in which the listed parts stand. Equations taller than 14rem scroll in
  their own box, so the rows below them stay on the screen.
- Each part has one row, the largest effect first. The row says how much the part changes. The last column is the part
  of the change of the result that comes from this quantity. A term of a sum also has its share of the sum.
- What changed a part is its own gm/ID, its L, its I<sub>D</sub> or a voltage. A single cause stands in grey in the row
  of the part, as in `gm of in, inr from their ID`. It reads `mostly from` where it leaves a rest. Several causes have
  indented rows, and so has a cause that gives less than it leaves. A voltage and a length have their two values, for
  example `from its VDS, 540 to 538 mV`.
- A part has a row from a tenth of the largest effect. `the rest` holds the others and what only three or more parts do
  together, so the rows add up to the change in the head. No row reads 0.00 % for the result, because it would say
  nothing. The exception is a larger term of a sum, whose share says why the result moves so little.
- A voltage changes in mV or µV, as in `−35.2 µV`. Its percent would follow from the node that it is measured to, and it
  would read 0.00 % for a change that moves an offset.
- Transistors that match share a row. Where their changes differ only in the last digit, the row leaves that digit out.
- While the parts are calculated, the head stands above hatched lines.
- A result without an equation shows its two values. Where every row would read zero, the list says `Nothing in the gain
  moves with it.` It says `No part alone moves the gain by 0.01 %.` where the gain moves with all of them together.
- Two quantities that move the result only together share a row, for example the two currents of which the smaller one
  gives the slew rate.
- An edit closes the list, because its number is then of an earlier design.

In a panel narrower than 44rem, each choice has three lines. The first has the name, the value and the two changes of
one requirement with their steps, the second has the bar, and the third has the range between its two limits. A list in
the head selects the requirement, and the words beside it name it with its condition, as in `the offset at ss −40 °C
changes by, in %`. A wider table that does not fit scrolls sideways in its own box, so the page never scrolls sideways.

Two lists below the table are closed until you open them:

- `All 12 results` gives the two changes of every result of the sheet with each choice (`DecisionsView.svelte`).
  Each choice has two columns, and the columns have the same two groups. A result has no worst condition, so it is
  read where the design is sized. With several conditions, the heading says so, as in `each result at tt, 27 °C
  changes by, in %`. The list evaluates the whole design again for each step. It names each result by its label, or by
  its symbol if it has no label.
- `Device properties` makes each small-signal property of each device 1 % larger and holds the design
  (`PropertiesView.svelte`). It reads only the formulas. One group of rows holds the results, and the
  other holds the requirements and checks. If two rows read alike, each one names its role in words.
  It is calculated when you open it.

### The Picker

The Picker has one primary button, which names its count and its condition, for example
`Search 24 sheets at tt` (`Picker.svelte`). Until you designate a nominal condition, the button is
disabled and gives that reason. A line beside it gives the bounds of each search, for example
`each sheet: 1500 ms or 200 evaluations, from Settings`. A button on that line opens those settings.

A sheet that is not searched has its reason above the list. Sheets with the same reason share one
line, which names them, or says `No circuit is searched.` where it is all of them.

Under each target that you type, a `critical` box says if the search must reach it. A target starts
as critical, and the input noise starts as advisory. The box replaces the kind that the library sheet
states for that requirement. An empty field has no box. The supply, the load and the input range have
no box either, because they are conditions and not targets. The search works towards each critical
target.

A target of a sheet that you do not type is advisory. Its value is an example of the library, so it
never rejects a design. For example, the degenerated pair asks for a linear range of 0.25 V, and the
Picker has no field for a linear range. The same holds for a field that you leave empty. A physical
limit, such as saturation, always rejects. A requirement with a fixed limit, such as a loop gain that
stays below 1, keeps the kind that the sheet states. `Open` passes all of these kinds to the new
sheet, so that the sheet gives the verdict of the row (`markTargets` in `src/picker/index.ts`). The
library sheet keeps its own.

The search lowers the current of a design only where you typed a critical target. Without one,
nothing says how low the current can go, so the search leaves it.

A design in the results is compliant only where it also passes at each end of its operating range, at
the condition that the button names. The search moves the choices at the design point, because a
trial that also asks two ends takes three times as long. The last step asks the ends, and it lowers the current as
far as the design still passes at all of them. Where the design fails at an end, that step first
raises the current, as long as that makes the worst miss smaller (`leastCurrent` in
`src/picker/index.ts`). A margin or a miss that is read at an
end names it, for example `tightest: gain at CM_dc = 1.35 V`.

The search moves the length of a transistor only to one that its table stores, because the table holds nothing between
two lengths. Where one length sets several transistors, each of their tables has to store it (`lengthsTried` in
`src/find/places.ts`).

By default, the results put the best margin first. Compliant designs come first, then non-compliant
designs, each group in order of margin. Undetermined designs and those with no operating point follow in order of title,
because they have no margin that describes the design (`rankCandidates` in `src/picker/index.ts`).
You can also sort by current. Compliant designs then come first, and each group is in order of
quiescent current. In both orders, a compliant design that misses an advisory target that you typed
ranks below the designs that reach each typed target. A design that has no number for such a target
ranks there too, because nothing shows that it reaches the target. A missed target that you did not
type does not change the order. A sheet that reads fewer than two of your fields, or none
when you give one, answers a different question. So it goes in a separate table, and it is not
ranked.

A field of the form matches a parameter of a sheet only when the name and the unit both agree. One
name can carry two quantities, for example a noise density and an integrated noise voltage. The
quiescent current reads as a bound, with `≤`, when a current that the search can move sits at the
lowest value the sheet allows. That value limits the search, so the circuit may need less.

The offset target holds at the number of sigmas in the field after it. While that field is empty, it
shows `3` in grey, because each library sheet starts at three sigmas (`unset` in `pickerSpec.ts`).

The line under each verdict says how the search ended. A search that reached one of its limits reads
"search ran out of time" or "search ran out of evaluations", because it left choices untried. The
verdict above it belongs to the point that the search reached. A search that found a compliant design
and reached the limit in the last step reads "search closed; out of time before the lowest current".

In the row of a compliant design, the column "What limits it" has up to three parts, in this order:

1. The advisory target that you typed and that the design misses, for example
   `✗ GBW 6.694 MHz / 100 MHz, advisory`. If it misses more than one, the row names the worst and adds
   a count such as `2 more`, which lists them all when you click it. A target with no number reads
   `noise not calculated, advisory`.
2. The tightest critical requirement, for example `tightest: GBW`. It is muted when it follows a
   missed target.
3. The count of the library targets that the design misses, for example `✗ 2 library targets missed`.
   A library target is one that you did not type. The count is a muted button with a dotted underline.
   A click lists each target under it, for example `noise 60.58 nV/√Hz / 30 nV/√Hz`.

The library targets come last and as a count, because you did not ask for them.

Where the search found no compliant design, the column gives its reason in this order: what ended the
search, one requirement that fails at the point it reached, then one fix. For example, the requirement
reads `gain fails: 35.99 dB / 50 dB −80 %`. The advisory targets that the point misses follow the
reason, those that you typed and then the count of the library targets. The end of the search comes
first, because the numbers after it belong to that point and move when the limit moves. Where no
requirement fails, the reason is the sheet's own, and the margin cell shows a dash. A reason of the
sheet takes at most 220 characters. A longer one is cut to one cause and one fix, and ends with "Open
the sheet for the full reason." The cell shows three lines until you click it.

### Banners and prompts

A banner (`.banner`) sits at the top of the panel that it concerns. Choose its kind by what it
reports:

- `info` says what the app just did.
- `warn` reports a problem for you to fix before you go on, for example a node without a source in the netlist
  that you export. A warning about the sheet is [a mark](#the-checks-and-the-verdict).
- `err` reports an action that failed, that the app refused, or that cannot be undone. Examples are
  a failed import, a refused netlist export and the confirmation before you delete everything. A run,
  a sweep, a map or a readout that stops on an error in the app is such an action. Its banner goes when a
  calculation of that kind gives an answer.

A switch to a different process moves each device to a device of the same polarity in that process
(`processswitch.ts`). The match uses the polarity, because device names differ between processes.
If the new process has one candidate, the switch takes it. If it has several, a popover asks you to
pick one, and it can remember the pick for that ordered pair of processes. The popover also lists
each typed value that lies outside the new tables. With no candidate, a transistor or a block moves to
the device of the same name in the new process. That device is not loaded, so the sheet reads
undetermined and names the transistor or the block. If the new process has no candidate for the active
device, the popover disables the switch and gives the reason. A block bound to one table moves with the
device of that table, because the engine reads the device at the condition of each run. A block bound to
a device of a third process stays. Where both processes are declared, its sheet warns that the design
mixes processes.

A sheet file holds a copy of the sheet of each block, so the switch also moves the transistors inside its
blocks (`parts.ts`). It names the new device in the entry of the block that the designer placed, also for
a transistor of a block further in. So each copy stays the version that the designer took, and Switch back
leaves the file exactly as it was.

The switch also moves each condition that the bench reads to the same condition of the new device.
These are the condition of the active table and each condition of the corner selection. A
condition matches when each of its dimensions matches, and a number such as a temperature matches
only itself. A text value such as a corner name can differ between processes, for example tt and
typical. When the new process does not name it, the popover asks which value matches, or whether
none matches, and Switch stays disabled until you answer. The switch remembers the answer for that ordered pair of
processes, with the device picks. A condition with no match leaves the corner selection, and the
banner names it. A block whose device has no table at a condition makes that condition
undetermined, and the result names the block. If the active condition has no match, or two tables
of the new device claim it, the banner says so and names the table that the bench shows instead.

When you switch to a different process, a banner says what the switch did (`App.svelte`). Switch
back returns to the earlier process. Change mapping asks again which device of the new process takes
the place of each device. Forget clears the mapping that the app remembered for this pair of
processes. Each action appears only when it applies. A switch never changes a typed value. A field
whose value is outside the tables of the new process reads as any other value to correct.

If a device of the design has no loaded table, the row under the title names it, as in `no table for: nch`. A press on
the name opens the menu `Load tables`. The finding of a
block that this row names goes to the notes, because the row already says what to load
(`isPrompted` in `resultNotes.svelte.ts`).

A block can declare its channel type and name no device. Where the tables declare a process, the
bench counts only the devices of the active process. If exactly one loaded device has that type, the
engine sizes the block on it (`bindDeclaredPolarity` in `src/sheet/polarity.ts`). The notes of the
sheet then name each such block and its device. The device selector of the block reads, for
example, `↳ pch · the one p-channel device`. If no loaded device has that type, the row
reads `no table for: p-channel` or its n-channel form. If several loaded devices have that
type, the verdict is undetermined. The row then has a field such as `choose the table of ld`,
with each device as a button. One click binds every block that declares the type and names no
device (`bindBlocks` in `SheetPanel.svelte`). The same buttons stand beside the device selector of
each such block, for that block alone. A binding that you wrote is never replaced.

### The simplified circuit

A sheet with a circuit has its section `Simplified circuit` at the end of the left column of the Design
tab, below the equations (`SimplifiedCircuit.svelte`). So the setting and its effect stand in one place.
These rules hold:

- While drain effects are ignored nowhere, the section is only the link `+ ignore drain effects`, because
  most sheets don't use it. The link covers the whole sheet, with V_DS held at V_GS.
- Each place in which drain effects are ignored has one row, which reads as a sentence: `Drain effects
ignored in M5, V_DS held at V_GS`. The first list has the whole sheet, the blocks and the transistors. It
  leaves out each place that has a row already, and a diode-connected transistor, because its V_DS is its
  V_GS in both circuits. `+ another` adds a row, and `remove` takes one away. The nearest row counts for a
  transistor.
- The second list holds V_DS at V_GS or at a value that you type. The value starts at the V_DS of the
  design. For the whole sheet or a block, that is the V_DS of its first transistor. V_DS is a size here, so
  it has no sign, also for a p-channel transistor. A message about the range of a table has none either. An
  empty field goes back to V_GS.
- V_DS can be held only at typed values. The field of one that reads another value is to correct, for
  example `The tool calculates V(tail), so only a typed value can stand here.`
- The table has a row for each value that the tool searched for, with its value in the simplified circuit
  and its value in the design. The value of the simplified circuit is italic in the colour `--sim`, with a
  dotted line under it. A node inside a block has the name of the block after it, such as `V(tail) in amp`.
- With drain effects ignored, no current depends on some voltages, such as that of the output of an amplifier
  without feedback. Such a row says `not determined` in place of the value, with the reason below it.
- `how it was found` is closed at first. It opens the sentences about the search. They also say what the full
  circuit misses at these values, in the terms of the circuit, for example `1.04 times as much current enters
node src as leaves it.` No sentence repeats what the rows say.
- Where the tool finds no value, the reason stands in place of the table. Where the sheet has nothing to
  search for, a grey sentence says so.
- Sometimes the tool finds no design and no proof, but it proves that the circuit without drain effects has
  no operating point. The badge then says `⊘ no operating point`, and the line starts with `With drain effects ignored`. A
  grey sentence stands below the line, because the proof is about a circuit that the designer simplified:
  `Drain effects are ignored here. With them, the tool found no design and no proof.` Its `ignored here` is a
  link to this section. The section then says nothing of the full circuit, because the line gives what the
  tool found for it.

The setting has the same words on each screen, from one constant in the core
([Words](#words)).

### Two designs side by side

A sheet with a circuit has the buttons `Keep` and `Compare` beside `Undo`, in the bar over its rows
(`KeepAndCompare.svelte`). `Keep` adds a copy of the open design to
[the designs of the sheet](#the-designs-of-a-sheet), and the open one stays open. The copy has its time as its name,
as in `kept 14:20`, with the date where that is not today. The button then says `Kept` until the next change, so no
design is stored two times. A design has no results. Both designs are calculated with the tables that are loaded
now, so a difference never comes from a table.

`Compare` opens a panel under the bar (`Compare.svelte`). It is not a dialog, and it stays open while you
change a row beside it. Escape in the panel or on the button closes it, and the cursor returns to the
button. It covers the same rows as the panel of `Use whole fingers`, so opening one of them closes the other. The list `Compare with` has these entries:

- `before the last change` is the design that `Undo` gives back.
- The other designs of the sheet have the order of their list, with `example` last. The panel opens with the last
  design of yours, or else with the one before the last change.
- Each other open sheet with a circuit stands under its title, with `open sheet` beside it.
- `a netlist…` opens [the comparison with a netlist](#the-comparison-with-a-netlist).

Beside the name of a design stand the choices in which it differs from the present one, for
example `gm/ID of MP 10, of M1 15`. After three choices the list gives only a count.

The columns of the table are the other design, `now` and `difference` (`DesignTable.svelte`). The rows come in
this order:

- `evaluated differently` has the equations, the connections and the blocks with another version. A
  difference in the results can come from these rows alone. Two expressions that are too wide for their
  columns stand one below the other.
- `choices` has everything else that differs, such as a length, a limit or a component. Transistors with
  the same difference share one row, as in `L of M3, M4`. A tie says `as M1`, as in the rows of the
  Design tab. A transistor without a finger width of its own shows the one that it follows. Every entry of the
  two sheets that differs has a row (`differences.ts`).
- `Verdict` has the word of each design in its colour, and it is the verdict that the design has when it is open.
  It says `calculating` while that design is calculated, and while the verdict
  [waits for the table error](#the-checks-and-the-verdict). Where no row of the results shows why a design is
  not compliant, a grey line under the verdict gives the reason after the head of its column. An undetermined
  design has one, as in `whole fingers: The left side of gain gives no number.`
- `results, each at its worst point` has each requirement with its mark. A miss that is smaller than the table
  error has ◐ in place of ✗. The value is the one at the worst point that is checked, and pointing at the value
  names the point. After the requirements comes each region that a transistor leaves in one of the two designs, as
  in `saturation of casc_p, casc_pr`, with the mark and the margin of both designs. Transistors with the same
  numbers share a row, and a region that both designs keep has none. The same holds for a width below the
  smallest of the table. The supply current and the gate area stand at the design point. `widths` opens the
  width of each transistor.

These rules hold for the results (`designresults.ts`):

- Both designs are checked at the conditions of the present sheet. A change of a design or of the
  conditions starts a calculation. The column then keeps its earlier numbers in grey without a mark, and no
  row has a difference until both designs are calculated.
- The difference is in percent of the left column. A value in dB or in degrees has it in its own unit, and
  a headroom has it in millivolts. It never has a colour, because the table does not say which design is
  better.
- A limit that both designs have stands beside the name. Two different limits stand under their values.
- `not calculated` stands in place of a number that a design does not have. It also stands where a
  critical requirement has no number at one of the points and fails at no other one, because the design is
  undetermined for that reason. The gate area has a number only when each transistor has a size.

Two different sheets have no list of differences. One line says that `each sheet has its own equations`,
and the head of each column is the title of its sheet. The requirements pair by their names, and only
where they have one unit. `not asked` stands where one of the sheets does not have the requirement. The
ranges that each sheet must work over follow, as in `input range, asked`. A range has its unit once, as in
`1 to 1.3 V`, and an end that is an expression has its calculated value.

Two designs on two processes have the process in the heads of their columns. Each one is sized at the
nominal condition of its own process, so `tt` can stand beside `typical`. The other conditions pair by
name and temperature. A condition that only one process has is left out of both columns, and a line under
the table names it.

`delete` removes a design of yours, after a question. The designs are stored with their sheet, so they come back
after a reload. Stored data in the settings lists each one of a sheet that has several.

### The comparison with a netlist

The list of [`Compare`](#two-designs-side-by-side) has the action `a netlist…`. It opens the file picker at
once, and the dialog behind it also takes pasted text (`NetlistDialog.svelte`).

After a comparison, its result stands on the line that says `wiring clean` (`[data-netlist-compare]`), and it
opens the dialog again:

- `✓ same circuit as ota.spice` uses `--ok`. It shows only when nothing differs, each port and each
  device type is checked, each size could be compared and each line of the file was read.
- `same circuit as ota.spice, 2 ports not checked` is neutral, and it names what is still open.
- `differs from ota.spice in 2 places` and `too different from ota.spice to compare` are neutral
  too. A difference is not a fault of the design, so it is never red and never changes the verdict.

The result is held in memory only. It goes away when a connection of the sheet changes, when the
panel shows another sheet, and when the page loads again. A new value for a choice keeps it, and the
sizes are then compared again.

The dialog is 720 px wide and has one column. The differences come first, then what you must answer,
then one closed line for each thing that needs nothing from you.

**Differences** are a table with one closed row each. The row has what differs, what the sheet has and
what the netlist has, for example `gate of ld`, `node mir` and `node ib`. At 400 px the three columns
stay side by side. A cell has at most two terminals or parts, and it counts the rest, as in
`gate of in and 3 more`. When equations read the place of a difference, a second line in `--muted`
names the first two and counts the others. A click anywhere on the row opens it. It then shows the
names of the parts, the full connections and what to look at again.

The cells and the sentences come from the core (`differenceTexts` in `src/netlist/describe.ts`), so a
script gets the same ones. A row for a connection says where a terminal is on each side. It never says
which side is wrong, because several wrong connections can look the same. When as many terminals are
on both parts of a divided node, the row names the node, and one side says `one node`. It also does so
when a terminal is at nodes of one name on both sides, because the other terminals moved. No text says
that an equation is right. When nothing differs, one sentence stands in place of the table.

A device type that differs is a row too, with one row for each pair of types. The sheet is sized on
the tables of its own device, so its gm/ID, voltages and widths do not hold for another one. The name
of a table is compared with the name of the model in the netlist.

A finger width that differs is a row for the same reason, with one row for each finger width of a
device. It counts from 20 %, because older sizes and a whole number of fingers move the width of a
finger too. A transistor with as many fingers as the sheet draws has only another W, so it gives no
row.

**Questions** are one sentence each, with `yes` and `no`, and no answer is selected in advance. Parts
that fit in more than one way come first, with a list for each part.

- A device type is asked about when the names differ and the process does not tell whether they are
  one device. After the answer the question moves to the line Your answers, where you can change it.
- The ports are one question, because only the connections pair them, so an exchange of the two inputs
  does not show. `yes` confirms all of them. `no` opens the list of ports, and the question stays until
  each port has a node. One choice settles an exchange, because the other port then gets the free
  node. More than three ports are counted in the question, and their list is open.

When a question goes away, the focus moves to the next one, or to the first closed line.

A line of the netlist that can hold a part and was not read stands in the open under the questions,
with its reason. When a file has more than three of these lines, the first three stand there and the
rest are counted.

**Closed lines** have a name and a summary, such as `Transistors` with
`all 6 found, W or L differs in all 6`. Each opens in place, and a line with nothing to say is left out.
Whatever was not compared or not read is counted in a summary, so nothing is dropped without a
number.

- Transistors opens the table that shows which is which, with W and L of both sides. These sizes do
  not count as differences, because a schematic can hold older ones. The ratio of a mirror and the
  equal sizes of a matched pair do count.
- Ports opens the list of ports. Each one says how it was paired: `same name`, `your choice`,
  `exchanged with vinp` or `from the circuit, not checked`.
- Sources and loads holds the sources, capacitors and resistors that only one side has. They do not
  count, because they are often in the testbench. A resistor or capacitor of the netlist counts when
  the sheet states such parts of its own. A source inside the subcircuit always counts.
- Lines not read, Names without a value and Notes hold what the reader says about the file. Notes also
  names each part that the comparison leaves out because it does nothing, such as one with zero copies.
- Your answers holds what you said about the models and the device types.

When too much differs, each entry would be a guess. This is so when more than a quarter of the
transistors of the sheet have no partner. It is also so when one has none, and the transistors left
over on both sides are more than half of those in the sheet. Extra transistors in the netlist alone
do not count here, because a sheet can describe a part of a schematic. The dialog then shows no
differences. It lists the transistors of the sheet, and you pair the ones that you recognize. This
screen has two columns, with the ports and what was not read on the right.

When the file does not say the channel type of a model, the unit of a size or the width that `W`
means, the dialog asks first. A name such as `nch_lvt` selects an answer in advance, with
`from the name` beside it. These answers stand in the line Your answers, because a wrong answer
changes the sizes. Its action `change` goes back to the questions with the answers selected.

The foot of the dialog says that the sheet does not change and that the netlist stays on the computer.
It shows where you open a file, answer about models or pair the parts of another circuit. A result has
no foot.

### A new sheet

`+ sheet` opens a menu (`AddSheetMenu.svelte`). `From a netlist…` and `Empty` come first, because a
designer starts from their own circuit. The sheets that the designer imported follow under
`My library`, and that group is left out while there are none. `Examples` then names three sheets that
the app ships, and a last entry such as `all 48` lists every one in its place. The menu closes when
you press Escape or when the focus leaves it.

`From a netlist…` opens the file picker at once, and the screen behind it also takes pasted text. When
the netlist and the loaded tables say everything, the sheet opens in the Design tab without a
question. The lengths, the pairs, the mirrors, the components and the sources of the testbench are then
filled in, and the row under the title names what is left to set. The input of a mirror that has no
source gets a bias current without a value, because a designer has a current there and not a voltage.

The screen of the import stays (`NetlistScreen.svelte`) when the netlist leaves something to the
designer:

- The file has several circuits that the sheet can be of.
- A model has no table, or the file does not say whether it is an NMOS or a PMOS.
- The unit of L and W is not clear, or W can be the width of one finger or of all fingers. The unit
  is not asked when only one unit puts each length inside its table.
- A line that can hold a part or a value was not read. `Make the sheet` works at once, because the
  screen only has to show the line. Commands of a simulation never open the screen.

The focus goes to the first question without an answer, and to `Make the sheet` when none is open. It goes
to the title of a new sheet, and back to `+ sheet` after Cancel and after Undo of the import.

The circuit stands beside the questions, and the switch `Drawing | Netlist` shows its schematic or the
text of the file. The drawing comes first, because `NMOS or PMOS?` is easier to answer from the circuit
than from the text. Below 760 px only the text is there, above the questions. While the pointer or the
focus is on the row of a model, its transistors light up in the drawing and its lines in the text.

- **The drawing** (`CircuitDrawing.svelte`) comes from the connections alone. A transistor whose type is
  open has no arrow and is blue. The answer gives it its arrow, and every other part stays in its place.
  Where current passes the transistor the other way than it was drawn, the circuit is drawn new.
- **A box** stands for a part that the file does not define. A name with `npn` or `pnp` gives a bipolar
  transistor in place of the box, and a note says which order of the nodes it assumes. In a circuit of
  more than 30 transistors, each call of a circuit of the file is a box too, because the letters would
  get too small. A click on such a box shows its circuit in the same place, and a path such as `ldo › XA
ota` leads back. The box is blue while a transistor inside it has an open type, and it lights up with
  the transistors inside it.
- **Blue in the drawing** means left to answer, and nothing else. The names inside a blue box have the
  full blue. A box under the pointer has a pale fill, and a box with the focus has the ring of
  every field around it.
- **A wide drawing** scrolls sideways in its pane, so that its smallest letters are at least 9 px high.
  Above 100 transistors in one drawing the text comes first, because the drawing then takes seconds. It
  is made off the page's thread, so the questions can be answered meanwhile.
- **The notes on the drawing** stand closed under it. They name what it leaves out, such as the third
  node of a resistor.
- **In the text,** what no part of the sheet comes from is grey.

Each model has one list of the loaded tables, grouped by NMOS and PMOS. The models whose type only the
designer can tell stand first, and they keep that place after the answer. A model takes the table with its
name without a question. A type that only the name of the model tells is used, and
`type guessed from the name` stands under it. `no table` leaves the transistors without results. A table
with the name of the model that is loaded later gives them, where its type and its process agree and no
other table can be meant. A model that the file calls as a subcircuit also has the entry
`not a transistor`. A field without an answer has the dashed edge of an open field, and the reason of the
disabled `Make the sheet` names it.

The browser keeps the table that you picked for a model, so the next netlist takes it too. Settings
lists these tables under Stored data, each with its own delete button. The browser keeps nothing of
the netlist.

These things go with the new sheet until the page loads again:

- Undo takes the sheet back after the last change is taken back, and it shows the sheet from before.
- `take W from the netlist` stands beside `+ transistor` while no transistor has a size. It fills in
  the widths, so the sheet calculates the circuit as the netlist has it.
- A line under the heading `Transistors` names each model whose tables describe another transistor than
  the netlist draws, such as `! Fingers differ from the netlist: nch`. [The sheet format](sheet-format.md#the-finger-width)
  says how near the two finger widths have to be. The numbers of the sheet are then not those of the
  netlist. A click opens both widths and what to do. The line goes when a table for such fingers is
  loaded. On the canvas it stands above the drawing. Without this line, the sheet takes the finger width of
  the netlist.
- Details lists the lines that were not read under `Not read`. What the reader says about the other lines
  follows under the name of the file, and the label of the tab counts both. These notes never open the
  screen of the import, because no answer to them is needed.
- One note covers all transistors with the same cause. A note also tells each name that the sheet had to
  change, such as `q_2` for a node `q`, because `q` means the elementary charge in an equation.

### Export, empty screens, import and settings

Copy results and the netlist export share one Export menu in the head row of the sheet panel
(`[data-export-menu]`), because both take the result out of the app. Below a panel width of 64 rem,
the menu is labelled More.

The netlist export writes the design at its design point, also where a corner fails or has no answer. It
refuses a design that has no operating point, is undetermined or is withheld at that point. It also refuses a
non-compliant one where not every value was found. It then quotes the
reason as the sheet panel shows it (`SpiceExport.svelte`). For a value to correct, that is the name of
the field and its message. The Copy and Download buttons stay focusable,
and the refusal shows as their reason.

The entry in the menu is `Netlist…`, and the title of the window is `Netlist` with the name of the sheet.
The first row of the window has the three simulators, ngspice, HSPICE and Spectre. The app keeps the last
choice, and the first one is ngspice.

Each process of the design has a row under it, with the process name of its tables. A table that names no
process has a row of its own, with the name of the device (`ProcessLinesRow.svelte`). The row has one of
three forms:

- **Lines are missing.** A field asks for lines of a netlist that runs, and its edge is dashed. Its
  placeholder is an example in the language of the simulator. Under the field stands what is missing, as in
  `3 left to set: nfet_lv · pfet_lv · models`.
- **The lines are complete.** One line says what they give, as in `nfet_lv is nmos_lv_ckt`, and
  `models from top.scs, tt`. The full path is in the netlist. `edit` opens the field again.
- **Nothing is asked.** The headers of the tables have the lines, and the row ends with
  `from the tables`. For sky130 and gf180mcu in ngspice there is no row, because the app has their models.

The field takes three lines or a whole netlist. The app uses the first line of each transistor model and
each line that loads models. It folds the field after a paste, or when the focus leaves it, and never while
you type. After a paste the focus goes to `edit`, and a screen reader hears the line.

One table and one model of a channel type match by themselves, and so do a table and a model with one name.
In every other case a dashed field asks `which model?`, because a guess could put the wrong transistor in
the netlist. A line with a mistake makes the field red, with the line and the reason under it, as in
`Line 2: M9 has no length l.` A word of another simulator makes it red too. The line under it then says
`.lib is HSPICE or ngspice`, and `use HSPICE` takes the text there.

The models line belongs to the corner that it names, because you can paste the lines of a `tt` netlist while
the design is at `ss`. A line names a corner by its section, as in `tt` or `mos_tt`. If it has no section,
it does so by a word in the file name or in the last folder. The app compares them with the corners of the
loaded tables of the device, and with `tt`, `ff`, `ss`, `sf` and `fs`. Lines that name none of these belong
to the corner that you pasted them at. The row and the header of the netlist then say that they are used as
given, because the app cannot tell which models they load.

For another corner, the app puts the name of that corner in its place. The row then says
`models from top.scs, ss`, and the header of the netlist says that `ss` stands in the place of `tt`. If the
line does not have the name as a word of its own, the models are left to set at the other corner.

Each simulator has its own lines, because a Spectre line does not tell how HSPICE calls the transistor. Copy
and Download work with lines missing, and the header of the netlist says that no models are loaded. The
browser keeps the lines (`processlines.svelte.ts`). They are in no sheet, no shared project file and no saved
block, because they hold a path of your computer and names of your process.

The netlist keeps the node names of the sheet, and it writes gnd as `0` (`spiceText` in
`src/sheet/spice.ts`). A node whose name is a word of Spectre, such as `save`, is `save_2` in a Spectre
netlist, and the header gives both names. The circuit can balance the current of a node with an imposed voltage itself, as at an output
between an n-channel drain and a p-channel drain. That node then gets a comment with its level in
place of a source, because a source there would fight the circuit. The file holds ASCII only, except in a
line that loads models. Each comment wraps at 80 columns, because a simulator reads
the file. A box adds the operating
point of each transistor as comments under its card. Download saves the file under the title of
the sheet, with the extension `.scs` for Spectre and `.sp` for the other two. The netlist takes the height
that the rows leave, and it scrolls by itself.

`Empty sheet` in the menu of the sheets starts a sheet with a circuit from nothing. You add its
transistors and components one by one.

An empty screen (`.empty-state`) says what is missing and offers the one action that fills it. The
empty bench, an empty tab, the Sheets view and the Picker view use it. The empty bench is the app
with no tables loaded, and it offers only Load tables. The Sheets view has two actions,
`From a netlist…` and `Examples`, and the second one opens the menu of a new sheet at that group.

The import screen (`ImportScreen.svelte`) asks for the device and the condition of each table. The
process corner and the temperature have defaults, and you can change them. A value that the importer
filled in shows in grey until you type over it, so a guess never looks like a declaration. The
screen has one column for each dimension of the condition. You can add a dimension, for example a
supply voltage, and you can remove one. The screen opens on new files before they join the bench,
and it opens again on the tables that the bench holds. For new files, it opens at once, because the app
reads only the start of each file for it. If you choose more files while the screen is open, their rows join
its end, and what you typed stays (`join` in `ImportScreen.svelte`).

The rows are grouped by the process that their file declares. Each row shows the file, the process, the
device, the polarity and the value in each dimension. Where a device has tables of several finger widths,
a column `Finger` gives that of each file, and it can't be typed over (`rowFingers`). Two files at one
condition then don't look like doubles. The row of a loaded table ends with a count of the data-quality
findings, as in `3 warnings, 1 error among them` (`qaSummary` in `importscreen.ts`). A click on the count
lists the findings under the row, each with the code of its rule. A clean table reads ✓ and `no warnings`.
The row of a new file says nothing about its data, because the app has not read the values yet. A file
that is not imported has a line of its own, which names the file, the lines or the column at fault, and
the fix (`notImported` in `importscreen.ts`). The importer names a table after its file when the file
gives no device name. If you clear the device name of a row, Confirm refuses that row with the reason
`a table needs a device name` (`withDevice` in `src/condition.ts`). Each field of the row is then marked
invalid, and the reason stands under the row. The bench applies no row while any row is refused.

After Import, the app reads the files in the background, and you can go on with your work
(`tableimport.svelte.ts`). It reads a few files at once, and two cores of the processor stay free for your
work. The tables join the bench in the order of the files, each as soon as it is read. A line above the
data-quality line says how far the reading is, as in `Reading 3 of 30 files · nch.csv · about 5 min left`
(`ImportLine.svelte`). It names the first file whose table is not on the bench yet. The line shows the
time left after the first file. A thin bar shows the share of all bytes. On a phone, the line leaves out the
name of the file. A reading of less than 0.4 s shows no line.

- Files that you choose during the reading join the end of the list. `Stop` ends the reading, and the tables
  that are read stay. The line then says, for example, `Stopped. 12 of 30 files are loaded.`
- The line goes away by itself, unless a file gave no table. Then it says
  `28 of 30 files are loaded. 2 could not be read.`, and it stays until you close it. A press on the last part
  lists each file with its reason. A file that the import screen refused is in the same list. One failed file
  alone stands in the line itself. Red marks what failed, and amber marks what differs.
- The bench goes over to the first new table when nothing is loaded yet. It also does so when you have not
  clicked or typed since Import. Otherwise your table stays active, so a file that takes minutes never
  changes what you look at.
- A file can have a comment below its data that gives another corner, for example. The table then takes that
  corner, unless you typed one on the import screen. The line then says
  `30 files are loaded. 1 differs from the import screen.` The list names the file with both, as in
  `nch.csv · ss, 85 °C, from a comment below its data · the import screen showed tt, 27 °C`.
- Safari can't read a file in parts when the app is opened from a file. A file that is too large to read
  at once is then named, and the line says how to load it.

A device table is a `.gmid` file or a CSV file. The app reads a `.gmid` file where it is, so it opens at once
and the browser stores no copy of it. `Load tables` opens a menu with `Folder` and `Files`, and you can also drop
both on the page (`LoadMenu.svelte`). In a browser that can't find a folder again, the menu has only `Files`.
In a folder, the app leaves out each CSV that a `.gmid` file there was made from.

A line under the header speaks of your files only where you can do something (`tableline.ts`). Each folder has
its own line, and all files that you chose alone share one. A button does what the line asks for, and a press
on the count lists the names.

- `18 tables are in the folder sky130-tables.` and `Open` stand there when the browser asks again if the app may
  read the folder. A sheet that needs one of these tables then reads `Undetermined at tt · tables not open`, and
  shows no calculated number.
- `The folder sky130-tables moved or has another name.` leads to `Choose folder`. The tables stay on the bench,
  because the app finds each one by its content and not by its name.
- `1 file in sky130-tables now holds another table.` leads to `Use it`. The app never uses another table without
  this press.
- `6 CSV files in sky130-tables differ from their .gmid files.` leads to `Read them`, which opens the import screen
  for these files. The app can't tell which file is newer, so the line does not say it. `×` hides the line until
  one of the files changes.
- `The file of nfet_01v8 at tt is damaged. Replace it, or load the CSV.` has no button.

The browser stores a table from a CSV itself, and stores at most 1 GB of all tables together. The import screen
says where new CSV files need more, before it reads them (`saveoffer.ts`). A ticked box then offers to write each
table as a `.gmid` file beside its CSV, as in
`save as .gmid in sky130-tables · about 2.7 GB, and this browser keeps at most 1 GB`. The size is an estimate from
the size of the CSV files, so it says `about`. Without the tick, the line adds that the tables that do not fit are
gone when you close the page. The page then asks before it closes. The same box stands there for a CSV that
differs from its `.gmid` file, and says how many files it replaces. A browser that can't write into a folder gives
each `.gmid` file as a download.

The settings panel (`SettingsPanel.svelte`) has four sections. They are Stored data, Solver,
Appearance and Export. Stored data lists each stored item with its size and its own delete button.
Its device tables have one group for each folder, one for files that you chose alone, and one for the tables that
the browser stores (`StoredTables.svelte`). Each device is one row, which opens to its conditions. `Remove` takes
the tables of a folder off the bench, and your files stay. `Delete` stands only where the browser has the copy.
`Save as .gmid` moves a table from the browser into a folder, and it replaces no file of another table.
`Save as CSV` stands at a table that has a `.gmid` file.
The designs of a sheet that has several stand under that sheet. The lines that you pasted for the netlist export
are there under `Lines of your process`.
The button that deletes everything asks for confirmation in place, and it puts the focus on Cancel.
When the browser refuses to store a change, a line under the header names what it did not store
(`watchSaves` in `storage.ts`). The line stays until the browser stores that item or you dismiss it.
The app reads the values of a stored table when a sheet or the Viewer uses them
(`tablevalues.svelte.ts`). When it cannot read them, for example because another tab deleted the table,
a line under the header names the table and asks you to load its file again. Until then a sheet reads
the table as not loaded, so it never uses another table in its place.
Appearance sets the theme to follow the system, or to light or dark.

The Solver section lists the six settings of the engine and the two bounds of the Picker, each
with its default (`SolverSettings.svelte`). The browser stores only a value that differs from its
default, so a bench at its defaults stores nothing (`solver.svelte.ts`). Each setting has its own
Reset button, and one more button resets them all. The settings of the engine are counts and
tolerances, never a time, so a sheet gives the same result on every machine. The Picker also stops
the search of each sheet after a time that you set, so its results can depend on the machine. No
setting chooses a search strategy. A value past a limit is refused, and the reason gives the limit.

## Layout

The design review checks each screen at the widths and in the themes that `CONTRIBUTING.md` gives.
The dark theme keeps the same layout, and no colour changes its role.

At 1280 by 720 px and the default font size, the rows above the views take about 100 px. The header
is 40 px high (`--h-header`), the data-quality line 26 px and the tabs 32 px (`.qahead` and
`.apptabs` in `App.svelte`). So most of the window goes to the views.

At 1280 px, the header is one row of height `--h-header`. When the first row cannot hold the device
chips and the condition chips, they move together to a second row. Above 600 px, Load and the gear
stay on the first row. At 600 px and below, the header has two rows. The first row holds the title,
Load and the process, and the second row holds the chips. At that width, the header labels hide but
keep their accessible names, and `Load tables` reads `Load`. A menu then spans the window, so it never opens past the right edge.

Each panel sets its layout from its own width, with container queries. In the sheet panel, each group of the Design tab is a container of its own, so its rows take their
narrow form when the group is narrow. The width of a panel changes
with the window, the grid and the font settings.

The Viewer puts the fields beside the charts above 760 px. In a narrower window, the fields come first,
then the charts one below the other, and all of it scrolls together. The Viewer holds no sheet.

The Sheets view shows one sheet at a time, which you select by its title. A library sheet or an empty sheet that
you pick from that list opens as one more sheet, and the present one keeps its designs. A picked sheet takes the
place of a sheet that has no part yet.

The sheet has its own scroll box, so the page itself never scrolls and the tabs of the views stay in
place. From a sheet panel width of 64 rem, the Design tab shows its groups in two columns, and below it in one. The
menu of library sheets gives titles and no verdict, because a sheet has no verdict without the numbers of a
design.

A layout that the browser stored can hold sheets in its tabs. On load, those sheets move to the
Sheets view in the order of the tabs (`sanitizeDashboard` in `dashboard.ts`). They come after the
sheets that the view already lists. If the layout stored no view, the app then opens on the Sheets
view.

## Words

Text on the screen uses the words of an analog designer. The sheet file and the scripting names keep
the keys of the sheet format, also where the screen uses a different word. [Terms](terms.md) gives
the meaning of each project term, with its word on the screen and its key in the file. A
verdict word always has the meaning that `CLAUDE.md` gives it. Write each label, message and note by
the rules in "Writing for a reader with no context" in `CLAUDE.md`.

The text of an item with a problem has a heading, detail lines and a fix (`describe` in
`src/sheet/describe.ts`). The heading is the short name of the cause, for example `outside the
table`, `no solution (proved)` or `did not settle`. An item that depends on a failed item has the
heading `not calculated`. The fix comes last.

In a sheet with a circuit, the reason for a value that was not found names the circuit, and never an
expression that only the calculation has. The first line says what the value has to meet, for example
`V(tail) = V(inp) − V_GS of transistor M1` or KCL at a node. The next line gives the one trial value
that came closest, with what the circuit needs there and what it gets. The designer then sees how much
is missing, and in which direction. If no trial value gives a number, the line names what stopped the
trial that came furthest. The advice to load a larger table stands only where the search came closest
at the end of a table and little is missing there.

A list of findings holds only the findings that stand on their own. A value that is not calculated
because another item failed [is not a finding](#the-checks-and-the-verdict). The verdict sentence starts
from the item that the others follow from.

A block with an input that the sheet gives no number is told in the verdict, because the reason is an expression of
the sheet.

Typed values that contradict each other each have a field in the row under the title of the top sheet, because they
can be in different blocks. The next field gives what the transistor between them would need, and the last one says what
to change. An example is `typed ID of M1: 20 µA | typed ID of M5: 10 µA | M2 would need: ✗ −10 µA | change one of the
two, or swap the drain and the source of M2`.

An ideal current source that would need less than 0 V across it has no row. So only the row under the title gives the miss, for
example `voltage across I1: ✗ −211 mV | lowest it can take: 0 V | raise: gm/ID of M3`. Its `why` lists the
voltages that leave the source this much. A calculated node voltage that the circuit cannot take has the same form,
for example `V(x): ✗ −21.1 mV | lowest it can take: 0 V`.

A range of values that a proof excludes is `proved infeasible`. The word `impossible` never stands for it, because it does
not say that the tool has a proof. A range that no proof covers is `not proved yet`.

A sheet that is not imported gives its first error. An error of the netlist, of a key or of the
sizing of a device has its cause and its fix, in the words that the panel uses for the same error
(`inWordsOfCause` in `src/sheet/items.ts`).

The wiring line says `wiring clean` where the wiring check has nothing to report.

A check row names its check. If the check has no number, the reason in the row starts with `Not
calculated, because` and does not repeat the name.

Each detail line keeps the message standard that `standardProblems` checks. The tests read every
text of the library through it. A detail line has 20 words or fewer. It has no label with a colon,
no raw exponent and no number with more than four significant digits. It has no quotation mark, no
aside in brackets and no dash clause. It has no name in the code spelling and no word of the code,
for example `lhs` or `param`. A range reads `from 0.2 V to 0.9 V`, with the same unit at both ends.

`standardProblems` rejects each of these words of the code. A message uses other words in their
place:

- `lhs` and `rhs` become the left side and the right side, or the name of each side.
- `givens` becomes the transistor by its name.
- `param` becomes the name of the value alone.
- `override` becomes the value that the parent sheet gives.
- `probe` becomes a trial value.
- `clamp` becomes outside the table.
- `crossing` becomes no solution found.
- `finite` becomes gives no number.
- `resolve` becomes gives a number.
- `bracket` becomes the search range.

A message keeps a word of the code that is also a word of the designer, for example node, imposed,
sweep, range end and tolerance.

A message also follows these rules, and the tests do not check them:

- It uses no metaphor, such as walk, land, fold or starve, because a metaphor can mean different
  things to different readers.
- It has no courtesy word, such as please, and no filler, such as simply or just.
- It does not guess. When a test is only a rule of thumb, the sentence says so, for example
  `A unit error can cause this.`
- It makes a positive statement where one exists, for example
  `The table holds lengths from 0.18 µm to 2 µm.`
- It writes a name from the sheet as the sheet writes it, in code font, for example `V_tail` (`nm`
  in `src/sheet/describe.ts`).
- It gives the value of the quantity that the designer wrote, for example
  `CM_in is 562 mV at the low end`. It never gives an internal difference such as `CM_in - (CM_dc)`.
- It gives a margin as a signed percentage, for example `The margin is −18 %.` (`marginText`).
- It names a table axis in plain words, for example `a length of 5 µm` or `drain-source voltages`
  (`QUANTITY_WORDS` in `describe.ts`). A quantity with no plain words keeps its symbol.

The fix is one sentence that starts with a verb and names what to change. An example is
`Widen the search range of V_x.` A check that fails has no fix, because the designer chooses which
requirement or decision to change. The one exception is a region check on a device whose sheet states
no region. The designer did not write that requirement, so the text says that saturation is the
default, and the fix names the key that changes it. A proof that no solution exists has no fix,
because no change to the search finds one.

A fix never proposes a value that the engine has not confirmed. It names the quantity and the
direction of the change instead, as `Widen` does in the example. A number in a fix comes from the
data of the cause (`fixOf` in `src/sheet/describe.ts`). An example is the end of the table that a
new table must reach past.

Every control, mark, report and sentence takes the words of a declared simplification from one
constant, `SIMPLIFICATION_LABEL` in `src/sheet/describe.ts`. The entry
[Simplification](terms.md#simplification) gives those words.
