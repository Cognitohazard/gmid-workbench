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
for each loaded condition of the selected device. A condition is a process corner at one
temperature, for example slow-slow at −40 °C. The second row is one line that counts the problems
that the data-quality checks found in the loaded tables. The third row holds the tabs of the views.

The app has four views. The Viewer shows charts of the loaded tables. The Sizer sizes one transistor
from any two quantities that you give. The Sheets view shows one sheet. A sheet is a design that the
designer writes as equations and choices, and the engine evaluates it from the tables. The Picker
searches the library of sheets for a circuit that meets your specification.

The sheet panel starts with the verdict. The four verdicts are feasible, non-compliant, infeasible
and undetermined, and `CLAUDE.md` defines each one. The engine can also check a held design, which
is a design with fixed sizes, at a different condition. That check gives its own verdict, for
example compliant when each requirement holds at that condition. Under the verdict, four tabs divide
the panel. The Design tab has two columns. The design column holds the choices, and
the result column holds the checks and the corners. The Sweep tab holds the margin chart and the
map. The Sensitivity tab holds three tables that show how the results move when one value changes.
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

2. **A verdict is a claim with an exact meaning.** Infeasible means that the engine proved that no
   design exists. Undetermined means only that the engine found no design. A designer acts
   differently on each, so the screen must keep them apart. This comes from the four verdicts in
   `CLAUDE.md`. So each verdict has its own glyph, word and look. For the same reason, the values of
   a simplified circuit never look like the design. A simplified circuit leaves out an effect that
   the designer names, for example channel-length modulation. This comes from the rule in
   `CLAUDE.md` that a result says which circuit each statement is about.

3. **The designer must be able to read the answer at a glance.** The design loop runs from the
   tables with no simulator, so a designer changes a value and reads the result again and again.
   This comes from the opening of `CLAUDE.md`. So each number sits beside the thing that it
   describes, and each row stays one line. The explanation of a row is one click away.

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
   runs only in the client, with no network after it loads. So the app uses the fonts of the
   operating system and loads nothing while it runs.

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

**Keep the explanation one click away.** A row stays one line. The sentence that explains the row
opens from a `why` button (`Why.svelte`, `.swhy`, `.cwhy`). The reason for an undetermined result is
always a sentence, because no picture can say why a search found no root.

**Use the status colours only for a state.** Each of the four status colours marks one kind of
state:

- `--ok` marks a feasible design, or a held design that is compliant.
- `--fail` marks a non-compliant design.
- `--und` marks an undetermined result.
- `--near` marks a value at or past a limit, for example a value outside the range of the tables. It
  also marks a result that used a lesser form of a definition.

Infeasible has no status colour, because it is a proof about the whole design and not one
requirement that failed. Each state also has its own glyph and word (`.g`, `verdict.ts`), so colour
is never the only sign. The chart colours `--s1` to `--s4` and the colormap of the Viewer only tell
lines apart, and they never mark a state.

**Show a simplified circuit as a step toward the design, never as the design.** The engine solves
the simplified circuit first, and then it starts the full circuit from that result. The values of
the simplified circuit have their own colour (`--sim`, `--sim-tint`) and no status colour. They
never enter a field, a check, a verdict or an export.

**Say why a value is missing.** If a value depends on a structural problem in the sheet, the engine
does not calculate it. The screen then shows "not calculated" and the reason. It never shows a
stored or default number in that place.

**Use the tokens, never a literal value.** The tokens in `web/src/app.css` are the only source of
colours, type sizes and spacing. A component never writes a literal colour, because the dark theme
and the text contrast exist only in the tokens. Muted text uses the `--muted` and `--faint` colours
and not an opacity, so its contrast is known. This guide names the tokens and does not repeat their
values, so a change to a token needs no change here.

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
   edge, because you cannot type there (`.fld.solved`). A field has the same edge whoever filled in
   its value, so a value that the importer filled in never looks like a value that you declared.
   This serves motivation 5.

3. **A dashed line means that a thing is open or does not decide.** An undetermined verdict
   (`.v-open`), a point that the engine did not run, an advisory check and an empty screen with no
   data all use a dashed line. A dashed line never marks a failure, because an open question is not a
   warning. Inside a chart of the Viewer, a dash pattern only tells series apart. This serves
   motivation 2.

4. **Hatching means that no number exists in that place, and dots mark a failure.** The margin chart
   hatches each span that the engine did not calculate, so a gap never looks like a margin. On a
   map, a cross-hatch marks a proof that no design exists, so that cell holds no design. Dots in the
   `--fail` colour mark a non-compliant cell on a map, and the band below 0 under the physical
   limits on the margin chart. This serves motivation 1.

5. **A dotted edge and the ≈ sign mark an approximation.** The values of a simplified circuit have a
   dotted edge in the `--sim` colour, and they are italic and marked ≈. A line that states a lesser
   form of a definition starts with ≈, for example the noise line `≈ estimated, γ = 1.0`
   (`approx.ts`). A dotted underline under a word is a different mark. It means that a click on the
   word explains it. This serves motivations 1 and 2.

6. **Each glyph has one meaning.** ✓ marks a feasible design or a compliant held design, ✗ a
   non-compliant one, ⊘ a proof that no design exists, ? an undetermined result and — a result that
   the engine did not calculate (`verdict.ts`). ≈ marks an approximation. ! marks a value at or past
   a limit, and a warning, for example of the data-quality checks. A circled i marks a note. A glyph
   always comes with its word, so a glyph is never the only sign. This serves motivations 2 and 7.

7. **Colour adds meaning only through a token with one role.** The four status colours mark a state,
   as "Use the status colours only for a state" says. `--accent` marks only what you can act on and
   the focus, which includes the row that a click on its name brings into view. `--sim` marks only
   the simplified circuit. The series colours `--s1` to `--s4` only tell lines apart. A component
   that needs a new role adds a token with that role. This serves motivation 7.

8. **The screen moves only to show that work runs.** A busy line pulses while the engine works
   (`.sbusy`), and nothing else moves. Under the setting for reduced motion, the busy line stays
   still. This serves motivation 3, because motion pulls the eye away from the numbers.

## Numbers and text

The app uses two font families. Words use `--sans`, and each value, unit and expression uses
`--mono`. Both fonts come with the operating system, so the offline file holds no font.

The type scale has six tokens. `--t-title` is for the titles of sheets and screens, and `--t-note`
is for small notes such as search ranges. Rows, labels and buttons use `--t-row`, and values use
`--t-value`. Group headings and the text of chips use `--t-head`, and the verdict sentence uses
`--t-verdict`. Chart axis titles use `--font-axis-title`. The setting `--font-ui` scales the whole
interface, and `--text-scale` scales only the text of the panels. Spacing uses `--s-0` to `--s-6`,
and fixed heights use the `--h-` tokens.

Each value goes through one formatter, so the same quantity always reads the same way. The formatter
is `formatQuantity` and `formatDisplay` in `src/units/`, and `valueText` and `fieldText` in
`web/src/eng.ts` call it. It obeys these rules:

- A value has four significant figures and an SI prefix on its unit, for example `750 mV` or
  `3.168 MHz`.
- A no-break space (`UNIT_SPACE`) joins a number to its unit, so a line never breaks between `20`
  and `mV`. A field uses an ordinary space, because you type and copy its text.
- A negative number on the screen uses the true minus sign U+2212 (`MINUS`). A netlist or an export
  uses the ASCII hyphen, because a program reads it.
- A pure number has no prefix, so it reads `0.5179` and not `517.9 m`. A prefix with no unit after
  it looks like a unit. A value in `V/V` or `A/A` is a pure number.
- A pure number uses an exponent only below 0.001 or from one million up, for example `2.5e-6`.
- A gain with a display unit reads `23.52 dB`.
- A field whose label gives the unit shows the number with its prefix only, for example `30 n`. In a
  field, `M` and `meg` mean mega, and `m` means milli.
- On a linear axis, each tick uses the prefix of the largest tick, for example `0.85`, `0.9` and
  `1`. The axis title gives the quantity and the unit. On a log axis, each tick has its own prefix,
  for example `10 m`.
- A relative change has two decimals, a sign and the true minus (`signedRatio` in `labels.ts`). A
  change that rounds to zero reads a faint `0.00` with no sign, so rounding noise never looks like
  an effect.
- A condition reads `ss · −40 °C` (`conditionText` in `src/corners/index.ts`). The stored key keeps
  the spelling of the file, so only the display changes.

The screen names a quantity or a check by its label in the words of the designer, with its unit. The
names of table quantities are typeset, for example with a subscript (`qLabel` in `labels.ts`). The
scripting name of a quantity opens on a click, so you can reach it with a keyboard or a touch. Write
headings, group headings, buttons and count chips in sentence case, for example `Load tables`.

## Components

### The checks and the verdict

The checks table (`table.ct`) puts its rows in three groups. Requirements are the specification of
the application. Physical limits are conditions that must hold for the design to be physically
possible. Advisory checks warn of a near miss. Requirements and physical limits are hard checks, so
each of them can decide the verdict (`isHardCheck` in `src/sheet/types.ts`). An advisory check never
decides the verdict. The colour of the left edge shows the group. Each row shows its margin as a
signed percentage and as a bar (`.bar`). The bar grows from a zero mark, and it stops at −100 % and
at 100 %.

The main line of a check row has four cells: the name, the value and the limit, the margin and the
bar. A second line under it gives the relation and the worst condition in full. Text in a check row
never ends in an ellipsis, because a cut relation hides the number that the row checks.

The verdict sentence is the line under the head row of the sheet panel (`.sverdict` in
`SheetPanel.svelte`). It gives the verdict, the condition where the engine checked the design, and
the reason in the words of the engine. It starts with the verdict and never with the label of a
check. For a feasible design, the sentence names the tightest requirement, with its value, its limit
and its margin. That requirement tells you how much room the design has left. The sentence does not
name a physical limit there.

If a corner is undetermined, the sentence names the corner and gives its reason, because one open
corner leaves the result unknown. Only the first line shows. The other lines open from `why`, so the
controls stay close under the verdict.

The badge beside the sheet title (`.vbadge`) gets its look from `verdict.ts`. When the panel checks
several conditions, the badge is `.feasb`. The five looks differ in glyph, border and fill, so you
can tell them apart without colour:

- `.v-ok` shows ✓ for a feasible design or a compliant held design.
- `.v-fail` shows ✗ for a non-compliant design.
- `.v-proved` shows ⊘ in a ring of ink. It marks a proof, either that no design exists or that a
  held design has no operating point.
- `.v-open` shows ? with a grey dashed border for an undetermined result, because the result is an
  open question and not a warning.
- `.v-none` shows — for a result that the engine did not calculate.

### The sheet panel

The head row holds the sheet selector, the title, the verdict badge, the count of compliant corners,
the Export menu and Close. The verdict sentence comes next, and the tabs follow it. These three stay
at the top of the sheet's scroll box, so the verdict is in view in every tab, at every width and at
any scroll. The warnings and the prompts for missing tables come under the tabs, above the content
of each tab.

Four tabs divide the rest of the panel:

- Design holds the design column and the result column. The design column has the choices first,
  then the targets, the spec, the simplification, the operating range and the composed blocks. The
  result column has the condition controls, the checks, the corners, the wiring line, the noise
  source and the current that each held node delivers.
- Sweep holds the sweep control, the margin chart and the map in two dimensions.
- Sensitivity holds the ranking first, then the results by choice and the results by device
  property.
- Details holds the values, the node voltages, the operating point of each device, the notes and the
  description.

Each tab label shows the state of its tab after a dot, for example "Sweep · input CM" or
"Details · 6 notes". So you can see what a hidden tab holds without opening it.

### Corners

In the sheet panel, a corner is a condition, alone or at one point of the operating range of the
sheet (`help.ts`). The operating range has one axis for each parameter that the design must work
across, for example a supply voltage. Each axis has a low end and a high end. At a corner, the
design keeps its sizes, and the engine checks it with the tables and values of that corner.

The chips of the operating range (`.sedge`) show the design point and each end of the operating
range. The design point is where the engine sizes the design. Each chip shows the verdict glyph, the
verdict word, a dot and the name of the point. The count of compliant points includes the design
point. That count is a chip with a neutral outline (`.compb`) and no status colour, because the
chips already show which points fail.

The corner table (`.scorntab`) has one row for each condition. It scrolls sideways in its own box
(`.sscroll`). In a narrow panel, each row puts its detail on a second line. Each table declares its
ARIA roles (`ROLE` in `SheetPanel.svelte`), so a screen reader still reads a restyled table as a
table.

The `Check at` control selects the conditions at which the panel checks the design. Its three
options are the sizing condition, the conditions that you choose, and all conditions. It is a
segmented control. If you load only one condition, the other options stay in place but disabled,
with their reason under them.

Each sweep and each map has a box that also checks each design at each corner of the operating
range. It is off by default, because it multiplies the number of evaluations. When the box is off,
the chart says that those quantities stay at their design values.

### The margin chart

The margin chart in the sheet panel shows the margin of each check across a sweep. The axis is
linear and fixed from −100 % to 100 %, so one large margin never flattens the others. A line that
leaves this range continues in a narrow strip past a break in the axis. The key then says so, for
example `above 100 %`. The height of the plot follows its width (`PLOT_ASPECT`).

The look of a line comes from its group and its order in the sheet, never from its value
(`checkLineStyles` in `chart.ts`). Requirements use `--s1` to `--s4`, and a fifth requirement uses
ink. Advisory checks are muted and dashed. The physical limits show as one ink line, which is the
tightest of them at each point. Where that line is below 0, dots in the `--fail` colour fill the
band down to 0. A hover on that line, or the keyboard focus on its entry in the key, draws each
physical limit faintly.

Each line has one label, at its end or inside the plot. A label inside the plot has a short leader
line (`MAX_LEAD`). If the chart is too crowded, the key names the lines. Leader lines run in lanes
above the plot. When room is short, requirements keep their leader lines first, and the other lines
end in a tick mark. The chart hatches and labels each span that the engine did not calculate, so a
gap never looks like a margin.

### The map

The map in the sheet panel shows one design for each pair of values of two parameters
(`SweepMap.svelte`). Its fill is one hue, from light to dark, for the margin of the limiting
requirement. An undetermined cell is plain grey. A map of one named result takes its colours from
the colormap. A hover names the cell. A click writes the two values of the cell into the sheet, and
a line under the map then offers to undo that change.

### Viewer charts

When a chart in the Viewer shows a few series, it holds four at most (`Panel.svelte`). Each of the
four places has its own colour, dash and marker (`SERIES`, `SLOT_DASH`, `SLOT_MARKER`), so you can
tell the series apart without colour. A fifth series opens a second chart. A channel length keeps
its place, and so its look, while it stays on the screen. When a chart shows a dense family of
curves, it takes their colours from the viridis colormap (`colourOf` in `Panel.svelte`).

The colormap uses only the stretch whose colours hold a contrast of 3:1 against the ground of the
theme (`viridisSpan` in `colormap.ts`). On a light ground, it stops before its light yellow end. On
a dark ground, it starts after its dark purple end. The map uses the same stretch.

Labels at the ends of the lines name the lines where they fit. Where they do not fit, a key under
the chart names them.

### The data-quality line

The second row of the window summarizes the data-quality checks (`.qa.sum` in `App.svelte`). It is
one line, and it opens only on a click or a key, so the views start right under it. The closed line
names the table on the screen in `--mono`, with the full name in its tooltip. It also gives the
counts of the problems. If the line is too short, the device name gets shorter, but the counts never
do.

Each severity has its own count and word, for example `1 error, 2 warnings, 1 note`. An error shows
✗, a warning shows !, and a note shows a circled i. The three signs line up in one centred column
(the `mark` snippet and `.ic` in `App.svelte`, with the signs from `severityMark` in `qalines.ts`).
At the right end, a few words name the other tables that have problems. When the line is open, each
problem is one sentence, and its tooltip gives the code of its rule. The source of each table is in
a `details` element beside the device selector of the Viewer.

The open list puts errors first, then warnings, then notes. A problem that repeats at several
lengths is one sentence that lists the lengths (`qaLines` in `qalines.ts`). After the list, a
button for each other table gives its name and its counts. A click on that button selects the
table. The last line gives the number of tables that the checks read.

A missing column is not a data-quality problem, so a table with fewer columns can still read clean.
The import screen, the quantity picker, the Sizer and the chart notes say which quantities the
missing column costs.

### Header chips

A device chip (`.chip.dev`) is filled and has no border. It names a loaded device, and it does
nothing on a click. A condition chip (`.chip.cond`) is a button that selects the condition on the
screen. A star marks the nominal condition, and a ring marks the condition on the screen
(`.chip.cond.on`). The last chip opens a menu that sets the nominal condition. The gear shows a dot
while the browser stores any data, so stored data is never hidden.

### Fields and buttons

A field for a typed value has a visible border (`.fld`). A changed value has a tint until you save
it (`.changed`). A value that the engine solved sits on the sunk ground with no border, and you
cannot edit it (`.solved`). A value outside the range of the tables takes the `--near` colour, and
the note under it gives that range (`.fld.out`, `.rng.out`). If the app refuses an entry, the field
turns red, and the old value stays in force. The reason stays under the field until your next entry
(`markInvalid` in `eng.ts`).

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

In the Sizer, a line under the fields names the quantities that you set (`Sizer.svelte`). Each other
quantity shows in a solved field. To type in a solved field, you first clear one of your two
quantities.

In the Picker, a display unit can change the number that the engine receives. A line under that
field then shows both numbers, for example `gain 32 dB = 39.81 V/V` (`conversionText` in
`pickerSpec.ts`).

### Tables of results

Three tables show how the results of a sheet move when one value grows by 1 %. Each cell gives the
relative change of its row.

- `DecisionsView.svelte` moves each choice of the designer and evaluates the whole design again. It
  names each result and each choice by its label, or by its symbol if it has no label.
- `PropertiesView.svelte` moves each small-signal property of each device and holds the design. It
  reads only the formulas. One group of rows holds the results, and the other holds the requirements
  and checks. If two rows read alike, each one names its role in words.
- `SensitivityView.svelte` ranks the choices by how far a step moves the margin of the tightest
  requirement. Its first column, Probe, selects the rows. A row that you clear stays on the screen,
  faint, so you can select it again.

If a cell has no number, a `why` marker opens its reason in place (`Why.svelte`). It opens on a
click, a key or a touch. A table wider than its panel scrolls sideways in its own box, so the page
never scrolls sideways.

### Banners and prompts

A banner (`.banner`) sits at the top of the panel that it concerns. Choose its kind by what it
reports:

- `info` says what the app just did.
- `warn` reports a problem in the sheet for you to fix, for example a reference that does not
  resolve or a finding about the wiring.
- `err` reports an action that failed, that the app refused, or that cannot be undone. Examples are
  a failed import, a refused SPICE export and the confirmation before you delete everything.

A switch to a different process moves each device to a device of the same polarity in that process
(`processswitch.ts`). The match uses the polarity, because device names differ between processes.
If the new process has one candidate, the switch takes it. If it has several, a popover asks you to
pick one, and it can remember the pick for that ordered pair of processes. The popover also lists
each typed value that lies outside the new tables. With no candidate, a block moves to the device of
the same name in the new process. That device is not loaded, so the sheet reads undetermined and
names the block. If the new process has no candidate for the active device, the popover disables
the switch and gives the reason. A block bound to one table, or to a device of a third process,
stays as it is.

When you switch to a different process, a banner says what the switch did (`App.svelte`). Switch
back returns to the earlier process. Change mapping asks again which device of the new process takes
the place of each device. Forget clears the mapping that the app remembered for this pair of
processes. Each action appears only when it applies. A switch never changes a typed value. A field
whose value is outside the tables of the new process takes the `--near` colour.

If a device of the design has no loaded table, the verdict line starts with the action. A bold
`Load` names the device, and a Load tables button follows (`data-load-prompt`). If several loaded
devices have the declared type, the prompt asks you to choose one of them.

### The simplified circuit

The control that declares a simplification sits in the design column, after the spec. The report
gives the declaration the same label, from one constant in the core. The simplified report
(`SimplifiedReport.svelte`) is its own panel in the result column, under the checks. It has a
dotted `--sim` border, and its heading has the `--sim-tint` ground. Only the values of the
simplified circuit are italic and marked ≈. The values of the full circuit stay upright.

The control offers two forms. One holds the drain voltage of each transistor at its gate voltage,
and the other holds it at a voltage that you type. The sheet has the control, and so does each
block, which covers that block and the blocks below it. Sometimes a group of searches does not
settle, and the simplification would separate them. The panel then names the group and offers a
button that declares the simplification on the sheet. The engine never declares a simplification
itself. After the declaration, an `info` banner says what changed and offers Undo. Undo stays only
until the next change to the sheet.

### Export, empty screens, import and settings

Copy results and the SPICE export share one Export menu in the head row of the sheet panel
(`[data-export-menu]`), because both take the result out of the app. Below a panel width of 64 rem,
the menu is labelled More.

The SPICE export refuses a design that is infeasible, undetermined or withheld. It then quotes the
reason that the engine gave (`SpiceExport.svelte`). The Copy and Download buttons stay focusable,
and the refusal shows as their reason.

An empty screen (`.empty-state`) says what is missing and offers the one action that fills it. The
empty bench, an empty tab, the Sheets view and the Picker view use it. The empty bench is the app
with no tables loaded, and it offers only Load tables.

The import screen (`ImportScreen.svelte`) asks for the device and the condition of each table. The
process corner and the temperature have defaults, and you can change them. A value that the importer
filled in shows in grey until you type over it, so a guess never looks like a declaration. The
screen has one column for each dimension of the condition. You can add a dimension, for example a
supply voltage, and you can remove one. The screen opens on new files before they join the bench,
and it opens again on the tables that the bench holds.

The settings panel (`SettingsPanel.svelte`) has four sections. They are Stored data, Solver,
Appearance and Export. Stored data lists each stored item with its size and its own delete button.
The button that deletes everything asks for confirmation in place, and it puts the focus on Cancel.
Appearance sets the theme to follow the system, or to light or dark.

## Layout

The design review checks each screen at the widths and in the themes that `CONTRIBUTING.md` gives.
The dark theme keeps the same layout, and no colour changes its role.

At 1280 px, the header is one row of height `--h-header`. When the first row cannot hold the device
chips and the condition chips, they move together to a second row. Above 600 px, Load and the gear
stay on the first row. At 600 px and below, the header has two rows. The first row holds the title,
Load and the process, and the second row holds the chips. At that width, the header labels hide but
keep their accessible names. A menu then spans the window, so it never opens past the right edge.

Each panel sets its layout from its own width, with container queries. In the sheet panel, each
column of the Design tab is a container of its own, so a table in the result column takes its
narrow form when the column is narrow. The width of a panel changes
with the window, the grid and the font settings. For example, the Sizer uses two columns from a
width of 40 rem. The Viewer holds only charts.

The Sheets view shows one sheet at a time, which you select by its title. The sheet has its own
scroll box, so the page itself never scrolls and the tabs of the views stay in place. From a sheet
panel width of 64 rem, the Design tab shows the design column and the result column side by side.
The result column is sticky under the tabs. When the result is taller than the window, the result column scrolls by
itself, so the checks stay beside the choices that you change. Below 64 rem, a Design and Result
switch under the tabs shows one column at a time.

## Words

Text on the screen uses the words of an analog designer. The sheet file and the scripting names keep
the keys of the sheet format, also where the screen uses a different word. A verdict word always has
the meaning that `CLAUDE.md` gives it. Write each label, message and note by the rules in "Writing
for a reader with no context" in `CLAUDE.md`.

The text of an item with a problem has a heading, detail lines and a fix (`describe` in
`src/sheet/describe.ts`). The heading is the short name of the cause, for example `outside the
table`, `no solution (proved)` or `did not settle`. An item that depends on a failed item has the
heading `not calculated`. The fix comes last.

Each detail line keeps the message standard that `standardProblems` checks. The tests read every
text of the library through it. A detail line has 20 words or fewer. It has no label with a colon,
no raw exponent and no number with more than four significant digits. It has no quotation mark, no
aside in brackets and no dash clause. It has no name in the code spelling and no word of the code,
for example `lhs` or `param`. A range reads `from 0.2 V to 0.9 V`, with the same unit at both ends.

The fix is one sentence that starts with a verb and names what to change. An example is
`Widen the search range of V_x.` A check that fails has no fix, because the designer chooses which
requirement or decision to change. A proof that no solution exists has no fix, because no change to
the search finds one.

The simplification reads `Drain effects ignored`, with the detail `V_DS held at V_GS`. In its
typed form, the detail gives the voltage that you typed, for example `V_DS held at 0.9 V`
(`SIMPLIFICATION_LABEL` in `src/sheet/describe.ts`).
