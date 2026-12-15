# User interface guide

This guide lists the decisions that govern the user interface of the web app in `web/`. Each rule
names the component or the class in `web/src/app.css` that carries it, so you can check the rule
against the code.

## Purpose and process

Every change to the user interface follows this guide. The design review of a UI change checks the
screenshots against this guide and against the mock, as `CONTRIBUTING.md` describes. A change that
makes a new UI decision updates this guide in the same pull request, so the guide stays the one list
of decisions.

The tokens in `web/src/app.css` are the only source of colours, type sizes and spacing. This guide
names the tokens and never repeats their values, so a change to a token needs no change here. A
component never writes a literal colour, because the dark theme and the text contrast live only in
the tokens. Muted text uses the `--muted` and `--faint` inks, never an opacity, so its contrast is
known.

## Principles

- **Each number sits beside its field.** A value shows in its own row or field, with its unit and
  its reason, so the reader never looks for its name in another place.
- **One pattern shows a value against what is allowed.** That pattern is a window with markers. The
  window is the allowed range, and the markers are the value and the limits that close the range.
  Today the margin bar of the checks table (`.bar`) and the margin chart show margins this way, and
  other findings are still sentences. Findings move to the window pattern one family of messages at a
  time.
- **The sentence of a finding appears on demand.** It opens from a `why` disclosure (`.swhy`,
  `.cwhy`, `Why.svelte`), so a row stays one line. The reason for an undetermined result stays in
  words, because no marker can say why a search found no root.
- **Colour shows state, and only state.** `--ok` is feasible or compliant, `--fail` is
  non-compliant, `--und` is undetermined, and `--near` is a value on its limit or a fallback.
  Infeasible takes no status colour, because it is a proof and not a failed margin. Each state also
  has a glyph and a word (`.g`, `verdict.ts`), so colour is never the only sign.
- **Series hues name lines.** `--s1` to `--s4` tell chart lines apart and never carry a state.
- **The simplified circuit never appears as the design.** It has its own colour, `--sim` with
  `--sim-tint`, and no status colour. Its values never enter a field, a check, a verdict or an export,
  because they are a step toward the design.
- **Withheld values say why.** A value that depends on a structural problem reads "not calculated"
  with its reason. It never shows a stored or default number.

## Values and type

- **Two families.** Words use `--sans`. Every value, unit and expression uses `--mono`. The operating
  system ships both faces, so the offline build carries no font file.
- **Six sizes.** The type scale runs from `--t-title`, for sheet and screen titles, to `--t-note`, for
  search ranges and axis titles. Rows, labels and buttons use `--t-row`, and values use `--t-value`.
  Heads and chip text use `--t-head`, and the verdict sentence uses `--t-verdict`.
- **Zoom and spacing.** `--font-ui` scales the whole interface, and `--text-scale` scales only the
  panel text. Spacing uses `--s-0` to `--s-6`, and fixed heights use the `--h-` tokens.
- **One formatter.** Every value goes through `formatQuantity` and `formatDisplay` in `src/units/`,
  which `valueText` and `fieldText` in `web/src/eng.ts` wrap. It writes four significant figures and
  an SI prefix joined to the unit, as in `750 mV` or `3.168 MHz`.
- **Number and unit together.** A no-break space (`UNIT_SPACE`) joins a number to its unit, so a line
  never breaks between `20` and `mV`. A field uses an ordinary space, because its text is typed and
  copied.
- **True minus.** A negative number shown to a reader uses the minus sign `U+2212` (`MINUS`). A
  netlist or an export writes the ASCII hyphen, because a machine reads it.
- **Plain unitless values.** A pure number, with no unit or with `1`, `V/V` or `A/A`, reads `0.5179`
  and never `517.9 m`. A prefix with no unit after it reads as a unit. A pure number takes an exponent
  only below 0.001 or from a million up, as in `2.5e-6`.
- **Display units and fields.** A gain with a display unit reads `23.52 dB`. A field whose label
  carries the unit shows the number with its prefix only, as `30 n`. A field reads `M` and `meg` as
  mega and `m` as milli.
- **Axis ticks.** Every tick of a linear axis takes the prefix of its largest tick, as in `0.85`,
  `0.9`, `1`. The axis title carries the quantity and the unit. A log axis keeps a prefix on each
  tick, as `10 m`.
- **Relative changes.** The decisions and property tables write a change with two decimals, its sign
  and the true minus (`signedRatio` in `labels.ts`). A change that is zero at two decimals reads a
  faint `0.00` with no sign, so rounding noise never shows.
- **Conditions.** A condition reads `ss · −40 °C`, from `conditionText` in `src/corners/index.ts`.
  The stored key keeps the spelling of the file, so only the display changes.
- **Names.** A quantity or a check is named by its label in the designer's words, with its unit.
  Table quantities are typeset (`qLabel` in `labels.ts`). The scripting name opens only on a click, so
  keyboard and touch reach it.
- **Sentence case.** Headings, group heads, buttons and count chips use sentence case, as in
  `Load tables` and `Search`.

## Components

### Verdict and checks

- The verdict sentence comes first in the sheet panel (`.sverdict` in `SheetPanel.svelte`). It gives
  the verdict word, where the engine asked, and why, in the core's words.
- A feasible headline names only the tightest requirement, with its value, limit and margin. It
  never names a physical limit, and a check label never opens the sentence.
- The headline names each undetermined corner with its reason, because an open corner leaves
  compliance unknown. Lines past the first sit behind `why`, so the controls follow the verdict.
- The badge beside the title (`.vbadge`) takes its look from `verdict.ts`. The looks `.v-ok`,
  `.v-fail`, `.v-proved`, `.v-open` and `.v-none` differ by glyph, border and fill.
- Infeasible reads ⊘ in an ink ring (`.v-proved`). Undetermined reads ? with a grey dashed border
  (`.v-open`), because it is an open question and not a warning.
- The checks table (`table.ct`) groups rows as requirements, advisory checks and physical limits, and
  the left edge marks the kind. Each row shows its margin as a bar (`.bar`) and a signed percentage.

### Corners

- A corner chip (`.sedge`) reads its verdict look, a `·`, then the corner's name and detail. The
  design point is in the list, because the compliance count includes it.
- The compliance count is a neutral outline chip (`.compb`), because the corner rows say which
  corners fail.
- The corner table (`.scorntab`) has one row per condition. It scrolls sideways in its own box
  (`.sscroll`), and in a narrow panel each row puts its detail underneath.
- A table declares its ARIA roles (`ROLE` in `SheetPanel.svelte`), so a restyled table stays a table
  to a screen reader.
- `Check at` is a segmented control. With one condition loaded, the other options stay in place,
  disabled, with their reason under them.
- Each sweep and map has a box to also check the corners. It is off by default, because it
  multiplies the work, and the chart then says that it did not check them.

### Margin chart

- The margin chart in the sheet panel has a linear axis fixed at −100 % to 100 %. So one large margin
  never squeezes the others flat.
- Past each end, a line runs on in a 20 px strip beyond an axis break, and the key names the clip, as
  `above 100 %`. The plot is a third of its width tall, between 320 and 480 px (`PLOT_ASPECT`).
- A line's style follows its kind and its order in the sheet, never its value (`checkLineStyles` in
  `chart.ts`). Requirements take `--s1` to `--s4`, a fifth is ink, and advisory checks are muted and
  dashed.
- The physical limits are one ink line, the tightest of them. A hover on it draws each limit faintly.
- Each line is named once, at its end or inside the plot. An inside label has a leader of 36 px at
  most (`MAX_LEAD`), and a crowded chart falls back to the key.
- Leaders run in lanes above the plot. Where room runs short, a requirement keeps its leader first,
  and the other lines end in a tick.
- A span that the engine did not calculate is hatched and labelled, so a gap never reads as a margin.

### Viewer charts

- A viewer chart holds four series at most (`Panel.svelte`). Each slot has a hue, a dash and a marker
  (`SERIES`, `SLOT_DASH`, `SLOT_MARKER`), so series read apart without colour.
- A fifth series opens a second chart. A length keeps its slot, and so its look, while it is shown.
- End labels name the lines where they fit, and a key under the chart names them where they do not.

### QA strip

- The QA summary (`.qa.sum` in `App.svelte`) is one line under the header. It opens only on a click
  or a key, so the views start right under it.
- The closed line names the table read now in `--mono`, with the full name in its tooltip, and its
  count. Only a long device name gives way, never the count.
- Each severity is counted under its own word, as in `1 error, 2 warnings, 1 note`. An error reads ✗,
  a warning ≈ and a note a circled i, in one centred column (`qalines.ts`).
- At the right, a few words name the other tables with findings. Opened, each finding is one
  sentence, with the rule's code in its tooltip.
- The provenance of the table sits under `details` beside the viewer's device select.
- A missing column is not a QA finding, so a clean table still reads clean. The import screen, the
  quantity picker, the sizer and the chart notes say what quantity it costs.

### Header chips

- A loaded device is a static chip (`.chip.dev`), filled and without an edge. It names what is loaded
  and does nothing on a click.
- A condition chip (`.chip.cond`) is a button. The nominal condition is starred, and the condition
  read now is ringed (`.chip.cond.on`). The last chip opens a menu for the nominal condition.
- The gear shows a dot while the browser keeps any data, so stored data is never hidden.

### Fields and controls

- A typed value is a box with a visible edge (`.fld`). A changed value is tinted until it is saved
  (`.changed`), and a solved one is dashed and read-only (`.solved`).
- A value outside the tables is amber, and the note under it names the range of the tables
  (`.fld.out`, `.rng.out`).
- A refused entry turns the field red and keeps the value in force. The reason stays under the field
  until the next commit (`markInvalid` in `eng.ts`).
- A control that cannot be used stays in place, labelled and in the tab order (`disabled.ts`). Its
  reason shows in one line under it (`.why-disabled`), or opens on a click in a dense row.
- A segmented control (`.seg`) is used only where every option fits in one row and the user switches
  often.
- A screen has one primary button (`.btn.primary`). Undo, dismiss and other secondary actions are
  quiet buttons (`.btn.quiet`).

### Tables of results

- The property table (`PropertiesView.svelte`) groups its rows as results and as requirements and
  checks. Two rows that read alike name their roles in words.
- The decisions table (`DecisionsView.svelte`) names each result and each choice by its label, or by
  its symbol where it has none.
- An empty cell has a `why` marker that opens its reason in place (`Why.svelte`), by click, key or
  touch.
- The sensitivity table (`SensitivityView.svelte`) leads with its Probe column. A row that is not
  probed stays, faint, so you can tick it again.
- A table wider than its panel scrolls sideways in its own box, so the page never scrolls sideways.

### Banners and prompts

- A banner (`.banner`) sits at the top of the panel that it is about. `info` says what the app just
  did, `warn` a fallback, `err` a withheld result and `ok` a success.
- The process switch banner (`App.svelte`) says what the switch did, with Change mapping, Forget and
  Switch back. A switch never changes a typed value, and it turns amber a field outside the new
  tables.
- When a device of the design has no table, the verdict line opens with the action. A bold `Load`
  names the device, and a Load tables button follows (`data-load-prompt`).
- With several devices of the declared type, the prompt asks you to bind the blocks to one of them.

### Simplified circuit

- The control that declares a simplification sits right after the verdict line. The report names the
  declaration by the same label, from one constant in the core.
- The simplified report (`SimplifiedReport.svelte`) is its own panel below the checks and the node
  voltages, with a dotted `--sim` edge on a hatched ground.
- Only the values of the simplified circuit are italic and marked ≈. The readings of the full circuit
  stay upright.
- The deviation check will report in this panel how far each unknown moves on the full circuit,
  against the margins. It will also name each node that loses its only setting relation. It is
  agreed and not built yet.

### Export, empty states, import and settings

- The SPICE export refuses an infeasible, undetermined or withheld design and quotes the engine's
  reason (`SpiceExport.svelte`). Copy and Download stay focusable, and the refusal is their reason.
- An empty state (`.empty-state`) says what is missing and offers the one action that fills it. The
  empty bench, an empty tab, the Sheets view and the picker use it.
- The empty bench offers only Load tables, with no button for a demo device.
- The import screen (`ImportScreen.svelte`) asks for the device and the condition of each table.
  Process corner and temperature are defaults, not fixed fields.
- A value that the importer filled in shows in grey until you type over it, so a guess never reads as
  a declaration.
- Settings (`SettingsPanel.svelte`) lists each stored item with its size and its own delete. Delete
  everything asks in place and puts the focus on Cancel.

## Layout

- The interface is designed and reviewed at 1280 and 400 px, in the light and the dark theme. The dark
  theme keeps the same layout, and no hue changes its role.
- Three rows sit above the views, the header, the QA summary and the view tabs. Each view takes the
  full width under them.
- At 1280 px the header is one row of `--h-header` height. It holds the title, the process, the
  device and condition chips, Load and the gear.
- Above 600 px, Load and the gear keep the first row. Between about 800 and 1070 px, the device and
  condition chips move to a second row together.
- At 600 px and below, the header takes two rows. The title, Load and the process are on the first,
  and the chips are on the second.
- At that width the header labels step aside and keep their accessible names. A menu spans the
  window, so it never opens past the right edge.
- A panel lays itself out by its own width with container queries. One panel sits full width in one
  view and beside charts in another, and the sizer takes two columns from 40 rem.
- Sheets have their own view, with one sheet shown at a time, chosen by title. The viewer holds charts
  only.

## Words

Text that a person reads uses the words node, node voltage, component, transistor and choice for the
parts of a design. The keys of the sheet format stay in code, in scripting names and in the file.

Write each label, message and note by the rules in "Writing for a reader with no context" in
`CLAUDE.md`. A message states what happened and what to change, in full sentences. A verdict word
keeps its defined meaning.
