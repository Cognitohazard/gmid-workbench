# gm/ID Workbench

gm/ID Workbench is a browser platform for the design of analog circuits from device characterization tables.

Designers can already do much of analog design with hand equations, especially small-signal design. Simple hand models of a transistor do not match modern processes. So the designer writes each equation in its most general form, with quantities that a device exposes, such as gm, gds and capacitance. The designer does not expand these quantities into a device model. Their values come from lookup tables, which a simulator makes one time for each process. The designer decides what each equation includes.

The designer works with two parts. A sheet is a template. It holds the circuit, the equations, and the ties between quantities, for example the same length for a matched pair. A design holds the numbers of the designer for one sheet, for example the targets, the supply, each length and each current. One sheet can have many designs. Before the engine evaluates a design, it checks that the design is fully determined. The engine then calculates the design forward, from the targets and choices of the designer to the sizes and the results. It evaluates each equation in the direction that the designer wrote it. It samples nothing at random, so each number follows from the sheet and the tables. Sometimes a value depends on itself. The designer then marks it as solved, and the engine searches a range for it. When several such values depend on one another, the engine finds them together.

The design loop needs no simulator, and the designer uses simulation only for the final confirmation. A design can contain smaller designs, so you can build a library of analog blocks on the platform.

A further aim is mostly not built. It is to prove from the equations and the device trends what a design can and cannot achieve, and to show what each target costs. The designer then does not need a sweep to find out.

The app also contains a gm/ID characterization viewer for data from any simulator, an expression and lookup engine, and a transistor-sizing tool. The app runs fully in the browser. It ships as a hosted static site and as one self-contained HTML file for offline or air-gapped use.

The repository has three packages:

- **`@gmid/mostab-core`** (repository root, `src/`) contains the numerics in pure TypeScript. It has no DOM imports.
- **`@gmid/circuit-drawing`** (`drawing/`) draws the schematic of a circuit from its connections. It is pure too, and it imports nothing from the other two packages, so any program can use it by itself. The core uses it through `file:drawing`.
- **`gmid-web`** (`web/`) is the Svelte 5 and uPlot user interface. It uses the core through `file:..`.

## Commands

Core (run from the repository root):

- `npm test` — Vitest, the numeric and golden tests. Run it after each change to `src/`, `drawing/` or `cli/`.
- `npm run typecheck` — `tsc --noEmit` on the core, on `drawing/` and on `cli/`
- `npm run build` — `dist/index.js`, one ES module that plain Node can import, and the type declarations (`scripts/build-core.mjs`). A core test builds it and runs the scripting examples of the README against it. It also writes the two commands of `cli/`, `dist/draw.mjs` and `dist/table.mjs` (`scripts/build-commands.mjs`).
- `npm run lint` — ESLint on `src/`, `cli/`, `drawing/src/`, `web/src/` and `web/e2e/`
- `npm run format:check` — Prettier check. `npm run format` fixes the format.
- `npm run structure` — refuses an import from a higher layer, a new circle of imports, and code that nothing uses

Web (run from `web/`):

- `npm run dev` — Vite dev server
- `npm run check` — `svelte-check`. Treat a warning as a failure.
- `npm run test:e2e` — Playwright. It starts the dev server and writes screenshots in `e2e/__screens__/`.
- `npm run build` — Vite offline build in one file (`dist/index.html`, with everything inline)

A UI change follows `docs/ui.md`, the list of the decisions about the user interface. A new UI decision updates that file in the same pull request.

`CONTRIBUTING.md` gives the steps that bring a change to `main`. These steps include the local checks and the browser tests that the author runs, the review, the CI tiers and the integration batches. Follow them.

## Layout

`src/` modules (you can test each one by itself, and all of them are pure):

- `types.ts` — shared types (`DeviceTable`, `Grid`, `TableMeta`, …). `index.ts` — exports the public API.
- `constants.ts` — physical constants, and the constants that the expression engine knows
- `namespace.ts` — the canonical base quantities, the standard definitions of derived quantities, and the header aliases
- `parse/` → `import/` — parses mostab CSV. Each import goes through one function, `importMostab`.
- `tablefile/` — writes and opens the table file, which holds everything of a CSV and is read part by part. It also writes the CSV again
- `grid/` — dense N-dimensional grid on typed arrays, and the two forms of a stored column
- `read/` — reads a table between its stored points along a smooth curve, takes slices of it, and shifts a read by its estimated error
- `expr/` — a small expression engine on top of jsep. `derive/` — derived quantities, calculated with `expr/`
- `lookup/` — forward lookup of an operating point, and inverse lookup from gm/ID to vgs
- `device/` — sizing from any two given quantities, mismatch (Pelgrom), and thermal and integrated noise
- `netlist/` — reads a SPICE netlist as circuits, opens one circuit as a flat list of parts, nodes and sizes, and compares it with the circuit of a sheet. It also reads how a process writes its transistors, from the header of a table or from pasted lines
- `smallsignal/` — the small-signal circuit of a calculated sheet, and its solution at one frequency
- `qa/` — checks of data quality, and the sign canonicalization for PMOS
- `linearprogram/` — finds the best values under many straight limits at once. It knows nothing of circuits
- `series/` — prepares families of curves for charts. `demo/` — synthetic EKV device. `units/` — engineering notation

`drawing/src/` takes a circuit as a plain list of parts and ports. It gives the places of the parts, the lines of each node, and the dots, ports and names, on one grid. `parts.ts`, `halves.ts` and `matched.ts` hold rules about circuits that the core reads too. They tell which way current passes a transistor and which node is a supply. They also tell which resistors carry no direct current, and which transistors are drawn to match. A change to one of these rules can alter a result of the core.

`cli/` has two commands. `draw.ts` draws a netlist, and `schematic.ts` joins the netlist reader and the drawing for it and is pure. `table.ts` makes a table file from a CSV, and a CSV from a table file.

`web/src/` has `App.svelte`, the main layout of the app, and `chart.ts`, the uPlot `ChartAdapter` that the project owns.

## Location of each kind of fact

Each kind of fact is written in one file. Other files link to that file and do not repeat the fact, because a copy can drift from the original. When you add a fact, put it in the file for its kind:

- `README.md` — the vision and the planned tool, for a circuit designer
- `CLAUDE.md` — the architecture rules and the writing rules
- `CONTRIBUTING.md` — the checks, the reviews and the CI runs that bring a change to `main`
- `docs/how-it-works.md` — one evaluation of a sheet from start to end, for a designer
- `docs/sheet-format.md` — how to write each key of a sheet and of a design, and what the engine does with it
- `docs/sheet-format-updates.md` — how to update a sheet or a script that was written for an earlier format
- `docs/terms.md` — the meaning of each project term, with its word on the screen and its key in the file of a sheet or a design
- `docs/ui.md` — the decisions about the user interface, the design language and the rules for text on the screen
- `docs/mostab-format.md` — the CSV format of the device tables, and the form of a table file
- `src/namespace.ts` — the one definition of each derived quantity

The calls, the rulings, the roadmap and the known faults are on the private direction page. The direction page is not in the repository, so a committed file never repeats what it holds. The reason for a decision goes beside the decision, in the file for its kind.

## Architecture rules (do not break these)

- **Scope rule.** The engine gets device behaviour only from the lookup tables. Each value that it calculates is a function of the tables at one point or across a family of curves, plus some process constants. The engine can also use the algebra that follows from how the sheet connects the devices. This includes a node that several devices share, Kirchhoff's current law (KCL) at a node, and Kirchhoff's voltage law (KVL) around a loop.

  The engine does not solve all the node voltages of a circuit at the same time, as a circuit simulator does. Some analyses stay in scope because they need no such solution. A small-signal analysis at a known operating point is one linear solve, with no iteration and no question of convergence. A static nonlinearity is fixed hardware that the engine evaluates across an input, and the tables give it point by point. The time that one node needs to move is an integral over table values while the other nodes stay at their voltages. A transient in which several nodes move together is a simulation, and it is out of scope.

  **The sizing engine obeys these rules:**
  - The engine evaluates the expressions that the author of the sheet wrote, and it checks the rules that the author wrote. It carries the declared connections forward to set the search range of each node voltage. It repeats this until no range widens, at most 2n + 3 times for the n solved values of the top sheet. From the typed values, the equations and Kirchhoff's current law, without a table, it also narrows between which values each current must be, in at most 50 passes, and it stops earlier when nothing changes.
  - Before the engine evaluates a design, it proves from the structure of the sheet that the sheet and the design describe exactly one circuit with its sizes. Exactly one relation sets each unknown, or one named search finds it. No relation is left over. The engine puts the searches in an order in which each search reads only values that are already known.
  - The designer can leave a decision open and let a routine outside the engine explore it, for example with a sweep of a length. This routine is called a strategy, and it runs only when the designer asks for it. Each time before the engine evaluates the sheet, the strategy gives the open decision a trial value. The engine counts the decision as set, so it always evaluates one complete design. The engine never solves for the decision.
  - The engine evaluates each expression in the direction that the author wrote it. Sometimes a value depends on itself through the tables, for example in a bias loop. The author then marks the value as solved and gives the relation that it must satisfy. The engine searches for that value inside a range. It never iterates from a first guess. The error of the tables moves a known operating point a little. The engine follows it there with a limited number of steps. Each step moves all the searched values together, along the slopes of all the relations. Where the steps do not reach it, the engine searches again. These steps only measure what the error of the tables does to a design. They never find a design or an operating point, and they prove nothing.
  - The engine searches for a node voltage in its physical range, which is between the voltages of the nodes around it. It removes each part of the range in which the relation cannot hold, and it divides what is left until only the solutions remain. The limits and the slopes of the tables and of the equations show where the relation cannot hold. If nothing remains, also with the estimated error of the tables, the design has no operating point. If only the stated regions of the transistors rule out what remains, the design is non-compliant, because the circuit can still have an operating point there. A MOSFET conducts both ways, so a proof uses the direction of a current only where the supplies, Kirchhoff's current law or a typed value show it. The author can mark a transistor that conducts in both directions, for example a switch. Its drawing then limits no search and proves nothing. Where its current flows against the drawing, the engine reads the table with the drain and the source exchanged. The circuit must also keep the node inside this range. A transistor or a resistor does this. An ideal current source does it too, because it needs at least 0 V across it. An ideal voltage source can take a node beyond the range. A node that only gates connect to has no nodes around it. Its limit is the range that the designer types, or else the supplies that the sheet names. The engine shows a voltage outside this limit, and the design is non-compliant. In all other cases, if the engine finds no solution, the result is undetermined.
  - The engine searches for the gm/ID of a device across the values in its table. For a length with an exact target, it tries only the lengths that the table stores, because the numbers between two of them are estimates. At each stored length, it calculates what the target reads, as if the designer had typed this length. The length meets the target where the two sides differ by at most 0.1 %. A gate voltage counts by the current that it gives, so its two sides differ by at most 0.1 % divided by gm/ID. If the target holds only between two stored lengths, the result is undetermined, and it names the target that no stored length gives exactly. For a voltage that no node limits, it searches from 0 V to the largest V_DS in the tables. Examples are a supply, and a node that a current source of the test bench pulls up in a sheet without a supply. It searches for a current, a ratio or a resistance across the range that the designer gives. Nothing says that a relation moves one way there, so the engine also reads a fixed number of points inside that range if its two ends show no root. If it finds no root there, the result is undetermined, because a root can lie between two points.
  - A search can end at several values with different sizes. The search of a node voltage lists every one of them, and so does the search of unknowns that are found together. For another unknown, such as a current that is searched for by itself, the engine reads the range at a fixed number of points to list them. The engine then evaluates the sheet for each combination of values, up to eight beside the first one. The engine judges each combination at every checked point. The goal of the sheet decides between the compliant ones. If there is none, the design has the best verdict of a combination: borderline, then undetermined, then non-compliant. It is non-compliant only if every combination fails. If a combination that could pass was not evaluated, the design is undetermined.
  - A search for one gm/ID, current, ratio or resistance brackets the root, so its result does not depend on a starting point. The engine finds node voltages in a different way, and with them all unknowns that depend on one another, for example two node voltages and a width. It works on regions, and a region gives a range to each of these unknowns. In a region, the engine writes each relation of the sheet as a straight line, with the most that the relation can differ from it there. It removes the parts of the region in which a relation cannot hold. It adds up all the relations to find a contradiction, or a place to try a design. It divides what is left.
  - What is left at the end holds every design within the ranges and the tables. If nothing is left, also with the error of the tables, no design exists within them. If nothing is left only without that error, the result is borderline. The result names the range of each open width. If the engine stops before that, the result is undetermined, unless a design that it found meets everything. A calculation that fails never counts as a proof. Each number that the engine shows comes from the forward calculation at one point.
  - The search for a length with an exact target goes around these searches, because the length is known at each trial. The engine takes a length at which the target holds too. If there is none, this proves nothing, because a length that the table does not store can meet the target. If each of two targets depends on both of two open lengths, the result is undetermined, and it names the two lengths.
  - In a circuit with fixed sizes, only the node voltages are left to find. The engine finds those that depend on one another in the same way. Each voltage starts with the full range that the sources allow, so what is left at the end is every operating point within these limits. Where a circuit has no operating point, the engine looks for the parts of it that have none by themselves, and the result names them.
  - A circuit with fixed sizes can have several operating points, for example a latch. The engine calculates the sheet at each one. If exactly one meets every critical requirement and every stated region, the result shows it and lists the others. If several do, the result is undetermined until the designer adds a requirement that chooses one. The same applies to sizes that the engine found. At the design point, each value that the designer typed must hold too, because it says which operating point is meant. A point that the engine cannot calculate counts as one that could meet them. If no point passes, the result shows the point with the best verdict. Between equal ones, it shows the point that misses the least. If the engine could not search the whole range, a point that misses something decides nothing, and the result is undetermined.
  - The engine says that a circuit leaves an operating point only where the sign of its small-signal conductances proves it, with the error of the tables too. It says nothing where a feedback loop outside the sheet holds a node, because the sheet does not describe that loop. This changes no verdict. The engine never says that a circuit stays at a point, because the conductances cannot prove that.
  - Sometimes the engine stops before it has an answer for unknowns that depend on one another. A declared simplified circuit can then give a start. From its solution, the engine sweeps over one-unknown searches, at most a fixed number of times. This needs a solution at which the full circuit can be calculated. A set that settles is checked as one simultaneous answer, and the start decides which of several solutions the engine finds. The result says that it was found this way. A set that does not settle reads undetermined, and this never proves that the design has no operating point.
  - A designer can declare a simplified circuit, for example a circuit with no channel-length modulation. The engine then also solves that circuit and reports it apart. The result says which circuit each statement is about. The engine can suggest a simplification that separates a set, but it never applies one itself. If the engine finds no operating point of the full circuit and has no proof, a proof on the simplified circuit makes the verdict no operating point. The result says so.
  - A design is a circuit with a value for each choice. Its verdict is one of five, at the design point and at each other point where it is checked:
    - Compliant means that each critical requirement is satisfied.
    - Borderline means that the design misses by less than the estimated error of the table, so the table cannot tell a miss from a pass. The design is also borderline where another operating point of its circuit misses by less than this error. The comparison keeps the sizes of the design. So a design whose input lies outside its limit is non-compliant where only a design with other sizes can meet that limit. The result names what to simulate, or the voltage that chooses one of the points.
    - Non-compliant means that the circuit does not do what the designer asked. A critical requirement fails, the circuit cannot give a required voltage or current, no operating point has every transistor in its stated region, or a value lies outside the range that the designer accepts.
    - No operating point means that the engine proved that no voltages and currents fit the values. Examples are a gate-source voltage that does not fit below the supply, typed currents that contradict Kirchhoff's current law, and an ideal current source that would need less than 0 V across it. If every size is known without the required values, the engine asks once more without them. A design that only these values leave without an operating point is non-compliant.
    - Undetermined means that the engine found no answer and proved nothing. The result names the node or the line. A transistor whose drain and source are drawn the wrong way round also reads so, because the circuit can work with the other drawing. Where a line has a mistake, or where the currents at a node do not balance, the values are not those of a design. The verdict is then undetermined even when a critical requirement fails.
  - Whether a topology can meet its targets with other values is a different question. Its verdict is feasible, borderline, infeasible or undetermined. A design that fails says nothing about it. A compliant design makes the topology feasible, if each choice that may change is in its range. A borderline one makes it borderline. The engine does not say infeasible yet, because this needs a proof over all the values.
  - The points that are checked are the design point, each end of the operating range, and each condition that the designer selects. The verdict of the design follows the worst of them. A design that has no operating point at the design point reads so. One that has none only at another point is non-compliant, because its circuit works at the design point.
  - A sized design is a design with fixed sizes. A corner check evaluates it at a different condition, for example at a process corner or at an end of its operating range. It gives one of the same five verdicts.
  - The designer marks each requirement as critical or advisory. A physical limit is always critical. An advisory requirement never decides a verdict, and the result names each advisory requirement that fails or that the engine cannot evaluate.
  - Critical requirements combine by three-valued logic, in which each requirement is satisfied, fails or is unknown. If one critical requirement fails, it decides the verdict. If the engine cannot evaluate a critical requirement, the verdict is undetermined, unless a different one fails. A requirement that fails by less than the error of the table does not decide before one that the engine cannot evaluate.

  The lookup tables keep the engine in this scope, because the engine reads device behaviour from no other source.

- **Voltages first.** The engine picks or finds the node voltages first, inside the room that the circuit leaves for them. KCL then gives the ratios of the currents, and the currents and the widths come last. A design that starts from currents and widths can need node voltages that do not fit between the supplies.

  This order holds for typed inputs, for a search that finds a design from its targets, and for a proof. KCL holds at every design that the engine tries. A trial voltage inside a search is not yet a design.

  Sometimes the circuit needs a current or a width earlier, for example at a corner with fixed sizes, or where a resistor carries a direct current. The voltages must then come from the one common search, which finds values that depend on one another together. Do not add a second way to find node voltages beside it. After a small change of a solved design, the engine can follow the known voltages along their slopes. Where that fails, the common search runs again.

  The calculation from typed inputs has this order today. The search and the proof from the targets are not built yet, and the Picker still varies gm/ID and currents.

- **Operating point and scale.** A design has an operating point and a scale. The operating point is each voltage, current density, gm/ID and length. Physics sets limits on all of these, so the engine can find where to search for them. The scale is each current, width, gm, mirror ratio and resistance. The designer chooses these, so only the designer can tell where to search for them.
- **Degrees of design freedom.** After the engine applies the circuit connections (KCL and KVL) and the tables, a circuit has two degrees of design freedom for each transistor. They belong to the circuit, so one transistor can take three and another one. Each resistor, each ideal source and each node that only gates connect to adds one, and so does each current that enters through a port. The designer sets each degree of freedom in one of four ways:
  1. Type a value.
  2. Tie it to a different device, for example the same length as the matched transistor.
  3. Write an equation that sets it.
  4. Give it a range. The engine removes from the range each value that does not satisfy a requirement on that quantity. It does this for all the devices that share the quantity. If no value is left, the engine reports the conflict. It also names the requirements that limit the range from each side.

  A design has one goal that decides between the choices that meet every target. By default, this is the smallest supply current times gate area.

  Before the engine evaluates a design, it checks that each degree of freedom is set. The design, and the way that the app shows it, are organized around the degrees of freedom.

- **The designer's intuition guides the solver.** Sometimes the engine must simplify a circuit, put its searches in order, or prove that a design exists. Then it does what an analog designer does by hand, and it tells what it did. These are the methods of the designer:
  - Prove the design on a circuit with a stated simplification, for example ideal mirrors or no channel-length modulation. Then solve the full circuit from that point.
  - Select the voltage of one node, and calculate what follows from it.
  - Search first where the designer expects the root.

  Do not add a mechanism that a designer does not recognize.

- **The core is pure and has no DOM.** All numerics are in `src/`, and code outside the user interface can use them. Bulk data uses typed arrays. A column of a table with at most six digits is stored as a spline and one byte for each point, and a read gives each number of the file exactly. Read a column through `columnOf`, `numbersOf` or `valueAt`, and not from its arrays, because only `src/grid/column.ts` depends on the stored form. Functions are deterministic. The chart system is imperative. It is outside Svelte, behind the `ChartAdapter` that the project owns, because Svelte then does no work when the chart draws or the cursor moves, which happens up to 60 times a second.
- **A file imports only from its own layer and from the layers below it.** `scripts/layers.mjs` lists the layers and the cases that stay allowed.
- **Store raw data, and derive everything else.** The tables contain only the raw outputs of the simulator. The expression engine derives each figure of merit. Each derived quantity has exactly one definition, in `namespace.ts`. Add new definitions there, and do not write the formula again in a different file.
- **A sheet holds no number that the designer types.** A plain number belongs to the design. A name, a tie or an equation belongs to the sheet, and a number inside an expression stays there with it. The app never makes a name in the sheet for a typed number. So a typed number changes no other design of the same sheet, and a sheet can be shared without the numbers of a design. The engine joins the two parts for each calculation, and nothing takes the joined form apart again.
- **Fall back, but never silently.** Sometimes a table does not have a column that a definition needs. Then the engine uses the next-best definition, and the result says so. The warning names the quantity, the column that the table does not have, and the form that the engine used. The warning goes to the sizing report, the sheet result and the panel. If the engine uses a lesser form and does not tell this, that is a defect, wherever it occurs.
- **Withhold what is not determined.** Sometimes a sheet has a structural problem. The engine then evaluates and shows everything that the problem does not touch. It withholds everything that depends on the problem, and it never shows a stored or default value in its place. The verdict is undetermined, and the result names the problem and its fix. The app and a script get the same result.
- **QA shows warnings, and never repairs data silently.** Users must be able to trust their data. gm and gds are derivatives, so they are very sensitive to the quality of the sweep. The app flags bad input data so that the user sees it, and it never repairs the data silently. Put new checks in `qa/validate()`. A check must not flag valid data, and this includes signed PMOS data.
- **Import loses nothing.** Unknown columns go through as numeric quantity columns, with their names in lower case. Unknown `# key: value` metadata scalars stay in `meta.extra`, so the imported table keeps everything that the file had. The required columns are `vgs`, `id` and `gm`.
- **Use SI units everywhere.** The sign convention is `vsb = -vbs`. The app accepts PMOS exports with signs. It changes the **value columns** (id, gm, gds, …) to magnitudes, and it records the polarity. The swept **axis** columns, for example a negative `vgs`, keep their signs.
- **The app runs only in the client, with no network after it loads.** Characterization data is often under a non-disclosure agreement (NDA). The offline build in one file is a primary release artifact. Never add a network dependency at run time. The app ships with no device data, because data from a foundry must not be distributed without its consent.

  The app can store data locally in the browser (IndexedDB or localStorage), so that a reload restores the bench. The user interface must show all stored data, and the user must be able to delete it. No data ever leaves the machine, and the app itself sends nothing. The interface for scripts does not limit what a script or an agent reads. The person who runs a script is responsible for where its data goes.

## Library and test doctrine

- **Set library defaults against silicon.** Set the example numbers of a shipped library sheet against the open-PDK tables, not against the synthetic test device. If a sheet reads non-compliant or has no operating point on silicon, that is a valid result. It is not a defect to tune away.
- **CI finds defects in the engine, not in sheets.** The golden tests pin exact expected numbers. They run on the synthetic device and check the arithmetic of the engine. The project measures if a library sheet is compliant on silicon, but CI does not enforce it.
- **A typed range for a value that the engine finds holds the values that the designer accepts.** The engine searches that range first, so it finds the intended root when there are several roots. If two roots are inside the range, the critical requirements, the stated regions and the other typed ranges decide first. If they hold at both, the engine takes the root that the goal of the sheet prefers, and the lowest one where the goal is the same. The result names the other root. If no root is in that range, the search continues across the full range that the circuit allows. If the engine finds a root outside the typed range, it reports the root and the end of the range that it misses. The verdict of the design is then non-compliant. At another condition, the sizes stay and the range says nothing.

## Writing for a reader with no context

These rules cover each document, comment, commit message, pull request, private page and text on the screen. They also cover each reply, question and message to the maintainer or to another agent. Text on the screen also follows `docs/ui.md`. Write each of them for a capable reader who knows the field but not this project or its history. Each sentence must give that reader something that they need and do not already know.

- State what is true now. Do not compare it with an earlier version, ruling or wording, because the reader never saw them. A ruling keeps its date, but it states its content without the history behind it.
- State what happens. Write a negative only when it forbids an action that a contributor could plausibly take, or corrects a belief that the reader could plausibly hold.
- Do not argue against an objection that the reader does not have.
- Give the meaning first. Give a project term after its meaning, or not at all. Use the standard terms of the field without explanation.
- Make each statement stand alone. Do not refer to "the above", to "such a case", or to a ruling or conversation that the reader has not read.

Make the text sound like a person who explains the work to a colleague:

- Write full sentences that follow from one another. Do not put a list of fragments after a colon or a dash. A reference list, such as a list of commands or files, can use short fragments.
- Join a claim to its reason with "because" or "so". The reader then knows why a rule exists and can apply it to a new case.
- Use plain verbs, such as runs, checks and reports. Do not change a verb into a noun, as in "performs the evaluation of".
- Do not write about the app, the engine or the project as if it were a person. It has no wishes, knowledge, habits or feelings, so do not write "the engine wants", "the app knows" or "why it works this way". A heading names its topic in plain technical words, for example "Design principles".
- Do not write a heading or a bold lead-in as a hidden question, such as "What the app does" or "How it works". It promises an answer and gives the reader no information. Write the topic itself, for example "Features".
- Give an example or a number when a general statement leaves the reader to guess.
- Write "you" when you tell the reader what to do.
- Say plainly, in one sentence, what is not known or not tested.
- Use a list only for parallel items, and explain in paragraphs. A bold lead-in names the topic or states the point in plain words. It is never a slogan.
- Do not put arrows, slashes, plus signs or "vs" in prose. Standard terms such as gm/ID keep their slash.
- Follow the writing rules of ASD-STE100 Simplified Technical English. Each sentence has 25 words or fewer and one idea. Use simple tenses and the active voice. Use a colon only before a vertical list.

## Committed-text hygiene

Commit messages, code comments and committed documents are public. Remove internal jargon and process shorthand from all committed text. Describe each change in plain technical language that a new contributor can understand.

Do not use these in committed text:

- Release shorthand as if it were product language. Write "the initial milestone" or "the first release", not "v0". Describe the feature, not its place on the roadmap.
- Names of internal modes or workflows, for example labels for effort or agent modes.
- Marketing language, for example "white space", "moat", or a story of competitors against us.
- Codenames or shorthand that only a person in this conversation can understand.

Where the field has a standard term, use it, for example Kirchhoff's current law or KCL, degrees of freedom, or saturation. Do not write an invented paraphrase. Plain words mean no internal jargon. It does not mean that you avoid terms that an analog designer already knows.

Use the word "engine" only in text for contributors, such as this file, the code and its comments. The README, the user documents and the text on the screen say "the tool", because a designer uses one tool and does not see its parts.

The names of competitors or libraries are correct when they identify real artifacts, for example "mostab format" or "ngspice".

Public text names no person and links to no private page, because commits and pull requests stay public after the work ends. Leave out personal names, links to claude.ai sessions, projects and private pages, and the attribution lines and trailers that a tool adds by default. The repository's `.claude/settings.json` turns off the commit trailer, the pull request line and the session link that Claude Code adds.

## Direction page

The address of the direction page is in `[.claude/artifacts/direction.url]`. Git ignores that file, but this file is public.

- **The calls on the direction page are where the maintainer decides.** Put only calls about the design, vision and direction of the app there. Each call states the decision and the position that applies now. The position in force applies until the maintainer rules on the call. When the maintainer rules on a call, delete its block, and record the ruling with the rulings on the direction page. Refer to the section of calls by its heading, never by its number.
- **Implementation calls are yours.** When in doubt, select the more correct, honest and future-proof option that follows best practice. Record an implementation call in a plan doc or in the commit that implements it, never on the direction page.
