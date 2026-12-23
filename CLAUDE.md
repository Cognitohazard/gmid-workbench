# gm/ID Workbench

gm/ID Workbench is a browser platform for the design of analog circuits from device characterization tables.

Designers can already do much of analog design with hand equations, especially small-signal design. Simple hand models of a transistor do not match modern processes. So the designer writes each equation in its most general form, with quantities that a device exposes, such as gm, gds and capacitance. The designer does not expand these quantities into a device model. Their values come from lookup tables, which a simulator makes one time for each process. The designer decides what each equation includes.

The designer writes a design as a sheet, which holds equations and decisions about device quantities. Before the engine evaluates a sheet, it checks that the design is fully determined. The engine then calculates the design forward, from the targets and choices of the designer to the sizes and the results. It evaluates each equation in the direction that the designer wrote it. It samples nothing at random, so each number follows from the sheet and the tables. Sometimes a value depends on itself. The designer then marks it as solved, and the engine searches a range for it. When several such values depend on one another, the engine can repeat the searches a fixed number of times.

The design loop needs no simulator, and the designer uses simulation only for the final confirmation. A design can contain smaller designs, so you can build a library of analog blocks on the platform.

A further aim is mostly not built. It is to prove from the equations and the device trends what a design can and cannot achieve. The designer then does not need a sweep to find out.

The app also contains a gm/ID characterization viewer for data from any simulator, an expression and lookup engine, and a transistor-sizing tool. The app runs fully in the browser. It ships as a hosted static site and as one self-contained HTML file for offline or air-gapped use.

The repository has two packages:

- **`@gmid/mostab-core`** (repository root, `src/`) contains the numerics in pure TypeScript. It has no DOM imports.
- **`gmid-web`** (`web/`) is the Svelte 5 and uPlot user interface. It uses the core through `file:..`.

## Commands

Core (run from the repository root):

- `npm test` — Vitest, the numeric and golden tests. Run it after each change to `src/`.
- `npm run typecheck` — `tsc --noEmit`
- `npm run build` — `dist/index.js`, one ES module that plain Node can import, and the type declarations (`scripts/build-core.mjs`). A core test builds it and runs the scripting examples of the README against it.
- `npm run lint` — ESLint on `src/`, `web/src/` and `web/e2e/`
- `npm run format:check` — Prettier check. `npm run format` fixes the format.

Web (run from `web/`):

- `npm run dev` — Vite dev server
- `npm run check` — `svelte-check`. Treat a warning as a failure.
- `npm run test:e2e` — Playwright. It starts the dev server and writes screenshots in `e2e/__screens__/`.
- `npm run build` — Vite offline build in one file (`dist/index.html`, with everything inline)

Tools (`tools/`, no system numpy):

- `uv run --with numpy python3 tools/medwatt2mostab.py --trust-pickle <file.npz> -o out/` — converts a medwatt or mosplot `.npz` file to mostab CSV
- `uv run --with numpy python3 tools/test_medwatt2mostab.py` — the self-test of the converter

A UI change follows `docs/ui.md`, the list of the decisions about the user interface. A new UI decision updates that file in the same pull request.

`CONTRIBUTING.md` gives the steps that bring a change to `main`. These steps include the local checks and the browser tests that the author runs, the review, the CI tiers and the integration batches. Follow them.

## Layout

`src/` modules (you can test each one by itself, and all of them are pure):

- `types.ts` — shared types (`DeviceTable`, `Grid`, `TableMeta`, …). `index.ts` — exports the public API.
- `constants.ts` — physical constants, and the constants that the expression engine knows
- `namespace.ts` — the canonical base quantities, the standard definitions of derived quantities, and the header aliases
- `parse/` → `import/` — parses mostab CSV. Each import goes through one function, `importMostab`.
- `grid/` — dense N-dimensional grid on `Float64Array`
- `read/` — reads a table between its stored points along a smooth curve, takes slices of it, and shifts a read by its estimated error
- `expr/` — a small expression engine on top of jsep. `derive/` — derived quantities, calculated with `expr/`
- `lookup/` — forward lookup of an operating point, and inverse lookup from gm/ID to vgs
- `device/` — sizing from any two given quantities, mismatch (Pelgrom), and thermal and integrated noise
- `netlist/` — reads a SPICE netlist as circuits, opens one circuit as a flat list of parts, nodes and sizes, and compares it with the circuit of a sheet
- `qa/` — checks of data quality, and the sign canonicalization for PMOS
- `series/` — prepares families of curves for charts. `demo/` — synthetic EKV device. `units/` — engineering notation

`web/src/` has `App.svelte`, the main layout of the app, and `chart.ts`, the uPlot `ChartAdapter` that the project owns.

## Location of each kind of fact

Each kind of fact is written in one file. Other files link to that file and do not repeat the fact, because a copy can drift from the original. When you add a fact, put it in the file for its kind:

- `README.md` — the vision and the planned tool, for a circuit designer
- `CLAUDE.md` — the architecture rules and the writing rules
- `CONTRIBUTING.md` — the checks, the reviews and the CI runs that bring a change to `main`
- `docs/how-it-works.md` — one evaluation of a sheet from start to end, for a designer
- `docs/sheet-format.md` — how to write each key of a sheet, and what the engine does with it
- `docs/sheet-format-updates.md` — how to update a sheet or a script that was written for an earlier format
- `docs/terms.md` — the meaning of each project term, with its word on the screen and its key in the sheet file
- `docs/ui.md` — the decisions about the user interface, the design language and the rules for text on the screen
- `docs/mostab-format.md` — the CSV format of the device tables
- `src/namespace.ts` — the one definition of each derived quantity

The calls, the rulings, the roadmap and the known faults are on the private direction page. The reasons for each decision are on the private tour. Neither page is in the repository, so a committed file never repeats what they hold.

## Architecture rules (do not break these)

- **Scope rule.** The engine gets device behaviour only from the lookup tables. Each value that it calculates is a function of the tables at one point or across a family of curves, plus some process constants. The engine can also use the algebra that follows from how the sheet connects the devices. This includes a node that several devices share, Kirchhoff's current law (KCL) at a node, and Kirchhoff's voltage law (KVL) around a loop.

  The engine does not solve all the node voltages of a circuit at the same time, as a circuit simulator does. Some analyses stay in scope because they need no such solution. A small-signal analysis at a known operating point is one linear solve, with no iteration and no question of convergence. A static nonlinearity is fixed hardware that the engine evaluates across an input, and the tables give it point by point. The time that one node needs to move is an integral over table values while the other nodes stay at their voltages. A transient in which several nodes move together is a simulation, and it is out of scope.

  **The sizing engine obeys these rules:**
  - The engine evaluates the expressions that the author of the sheet wrote, and it checks the rules that the author wrote. It carries the declared connections forward to set the search range of each node voltage. It repeats this until no range widens, at most 2n + 3 times for the n solved values of the top sheet.
  - Before the engine evaluates a sheet, it proves from the structure of the sheet that the sheet describes exactly one design. Exactly one relation sets each unknown, or one named search finds it. No relation is left over. The engine puts the searches in an order in which each search reads only values that are already known.
  - The designer can leave a decision open and let a routine outside the engine explore it, for example with a sweep of a length. This routine is called a strategy, and it runs only when the designer asks for it. Each time before the engine evaluates the sheet, the strategy gives the open decision a trial value. The engine counts the decision as set, so it always evaluates one complete design. The engine never solves for the decision.
  - The engine evaluates each expression in the direction that the author wrote it. Sometimes a value depends on itself through the tables, for example in a bias loop. The author then marks the value as solved and gives the relation that it must satisfy. The engine searches for that value in one dimension, between two bounds that bracket the root. It never iterates from a first guess.
  - The engine searches for a node voltage in its physical range, which is between the voltages of the nodes around it. If the relation changes sign across that range, a root exists. If the sign is the same at the two ends, this proves that no design exists only when the relation is monotonic in the unknown. KCL at that one node, with the other voltages held, is monotonic. A relation that the table shows to be monotonic across the range is also monotonic. In all other cases, if the engine finds no sign change, the result is undetermined.
  - The engine searches for the length of a device across the lengths in its table. It searches for a current, a ratio or a resistance across the range that the designer gives. If it finds no root there, this shows only that no root is in that range, so the result is undetermined.
  - Each search finds one unknown. When two unknowns depend on each other, the engine searches for one of them. At each trial value of that unknown, it searches for the other. The result says that it did this. One unknown, or a pair, is found by bracketed searches, so its result does not depend on a starting point.
  - Sometimes three or more unknowns depend on one another. The engine then finds them by sweeps of one-unknown searches, a fixed number of times. The sweeps start from the solution of the simplified circuit when the sheet declares a simplification. They start from the middle of each range when it does not.
  - A set that settles is checked as one simultaneous answer. A set that does not settle reads undetermined, and this never proves that no design exists. Where such a set has more than one solution, the start decides which one the engine finds.
  - A designer can declare a simplified circuit, for example a circuit with no channel-length modulation. The engine then also solves that circuit and reports it apart. The result says which circuit each statement is about. The engine can suggest a simplification that separates a set, but it never applies one itself.
  - Each verdict is one of four, and each verdict has its own label:
    - Feasible means that the engine found a design and that each requirement is satisfied.
    - Non-compliant means that a requirement fails, whatever is still unknown.
    - Infeasible means that the engine proved that no design exists.
    - Undetermined means that the engine found no design and did not prove that none exists. The result gives the reason.
  - A sized design is a design with fixed sizes. A corner check evaluates it at a different condition, for example at a process corner or at an end of its operating range. Its verdict is compliant, non-compliant, no operating point (proved) or undetermined. Compliant means that each requirement is satisfied at that condition.
  - Requirements combine by three-valued logic, in which each requirement is satisfied, fails or is unknown. If one requirement fails, it decides the verdict. If the engine cannot evaluate a requirement, the verdict is undetermined, unless a different requirement fails.
  - An imposed value comes before the requirements. It is a value that a script gives to a solved parameter, so the engine takes it as given and does not search for it. The verdict is then undetermined even when a requirement fails, because the values are not at a design that the engine solved.

  The lookup tables keep the engine in this scope, because the engine reads device behaviour from no other source.

- **Operating point and scale.** A design has an operating point and a scale. The operating point is each voltage, current density, gm/ID and length. Physics sets limits on all of these, so the engine can find where to search for them. The scale is each current, width, gm, mirror ratio and resistance. The designer chooses these, so only the designer can tell where to search for them.
- **Degrees of design freedom.** After the engine applies the circuit connections (KCL and KVL) and the tables, each transistor has two degrees of design freedom. The designer sets each degree of freedom in one of four ways:
  1. Type a value.
  2. Tie it to a different device, for example the same length as the matched transistor.
  3. Write an equation that sets it.
  4. Give it a range and tell which end is preferred. The engine removes from the range each value that does not satisfy a requirement on that quantity. It does this for all the devices that share the quantity. Then it picks the value nearest to the preferred end. If no value is left, the engine reports the conflict. It also names the requirements that limit the range from each side.

  Before the engine evaluates a design, it checks that each degree of freedom is set. The design, and the way that the app shows it, are organized around the degrees of freedom.

- **The designer's intuition guides the solver.** Sometimes the engine must simplify a circuit, put its searches in order, or prove that a design exists. Then it does what an analog designer does by hand, and it tells what it did. These are the methods of the designer:
  - Prove the design on a circuit with a stated simplification, for example ideal mirrors or no channel-length modulation. Then solve the full circuit from that point.
  - Select the voltage of one node, and calculate what follows from it. Do not solve two nodes together.
  - Search first where the designer expects the root.

  Do not add a mechanism that a designer does not recognize.

- **The core is pure and has no DOM.** All numerics are in `src/`, and code outside the user interface can use them. Bulk data uses `Float64Array`. Functions are deterministic. The chart system is imperative. It is outside Svelte, behind the `ChartAdapter` that the project owns.
- **Store raw data, and derive everything else.** The tables contain only the raw outputs of the simulator. The expression engine derives each figure of merit. Each derived quantity has exactly one definition, in `namespace.ts`. Add new definitions there, and do not write the formula again in a different file.
- **Fall back, but never silently.** Sometimes a table does not have a column that a definition needs. Then the engine uses the next-best definition, and the result says so. The warning names the quantity, the column that the table does not have, and the form that the engine used. The warning goes to the sizing report, the sheet result and the panel. If the engine uses a lesser form and does not tell this, that is a defect, wherever it occurs.
- **Withhold what is not determined.** Sometimes a sheet has a structural problem. The engine then evaluates and shows everything that the problem does not touch. It withholds everything that depends on the problem, and it never shows a stored or default value in its place. The verdict is undetermined, and the result names the problem and its fix. The app and a script get the same result.
- **QA shows warnings, and never repairs data silently.** Users must be able to trust their data. gm and gds are derivatives, so they are very sensitive to the quality of the sweep. The app flags bad input data so that the user sees it, and it never repairs the data silently. Put new checks in `qa/validate()`. A check must not flag valid data, and this includes signed PMOS data.
- **Import loses nothing.** Unknown columns go through as numeric quantity columns, with their names in lower case. Unknown `# key: value` metadata scalars stay in `meta.extra`, so the imported table keeps everything that the file had. The required columns are `vgs`, `id` and `gm`.
- **Use SI units everywhere.** The sign convention is `vsb = -vbs`. The app accepts PMOS exports with signs. It changes the **value columns** (id, gm, gds, …) to magnitudes, and it records the polarity. The swept **axis** columns, for example a negative `vgs`, keep their signs.
- **The app runs only in the client, with no network after it loads.** Characterization data is often under a non-disclosure agreement (NDA). The offline build in one file is a primary release artifact. Never add a network dependency at run time.

  The app can store data locally in the browser (IndexedDB or localStorage), so that a reload restores the bench. The user interface must show all stored data, and the user must be able to delete it. No data ever leaves the machine, and the app itself sends nothing. The interface for scripts does not limit what a script or an agent reads. The person who runs a script is responsible for where its data goes.

- **Convert medwatt `.npz` files only outside the browser.** A medwatt `.npz` file is a pickled Python dict. A pickled file can run arbitrary code when Python loads it, so the Python converter loads a file only when you give `--trust-pickle`. Keep that guard.

## Library and test doctrine

- **Set library defaults against silicon.** Set the default values of a shipped library sheet against the open-PDK tables, not against the synthetic test device. If a sheet reads infeasible on silicon, that is a valid result. It is not a defect to tune away.
- **CI finds defects in the engine, not in sheets.** The golden tests pin exact expected numbers. They run on the synthetic device and check the arithmetic of the engine. The project measures if a library sheet is feasible on silicon, but CI does not enforce it.
- **A typed range for a solved unknown is a search range, not a requirement.** The engine searches that range first, so it finds the intended root when there are several roots. If no root is in that range, the search continues across the full range that the circuit allows. If the engine finds a root outside the typed range, it reports the root. It also says that no root was in the typed range. Put requirements in checks, for example region declarations and saturation margins.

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

The names of competitors or libraries are correct when they identify real artifacts, for example "mostab format" or "medwatt `.npz`".

Public text names no person and links to no private page, because commits and pull requests stay public after the work ends. Leave out personal names, links to claude.ai sessions, projects and private pages, and the attribution lines and trailers that a tool adds by default. The repository's `.claude/settings.json` turns off the commit trailer, the pull request line and the session link that Claude Code adds.

## Project tour (the page that the maintainer reads)

The maintainer reads this project through a guided tour of its _decisions_. The source of the tour is `[.claude/artifacts/project_tour.html]`. The tour is a private page, and its address is in `[.claude/artifacts/project_tour.url]`. Git ignores that file, but this file is public. To publish the tour again, give that address as `url` to the Artifact tool, so that the page keeps its address. If you publish without the address, the tool makes a new URL, and the page that the maintainer has open no longer gets updates.

The layout of the tour will change, because it is a live document. It has two tabs. They are the tour (the entries, in order) and the changelog (the state of the bench and the batch log). Put batch lines, gate chips and notes about the measured state on the changelog tab, never at the top of the tour. A link to an anchor in a tab opens that tab.

The calls, the rulings and the roadmap are on the direction page. The direction page is a private document, and its address is in `[.claude/artifacts/direction.url]`. Git ignores that file too. The maintainer decides each call on the direction page.

These things must not change:

- **Each entry explains a decision.** Each entry is a question that a reader who comes back to the project does not know to ask. An example is "why does the code never call the kill-all function of the dependency?" A paragraph answers it, and a path shows where to look. Readers can read the code, but they cannot read the reasons.
- **The tour is short enough to read at one time.** A reader must be able to read the tour from start to end at one time, because that is how the questions come up. That is the size limit, and there is no correct number of sections. When the tour becomes too long, remove what is no longer a surprise. A doctrine that everyone now accepts can leave the tour, and the plan docs keep it as the archive.
- **The entries are in order.** Each entry has a link to the next one. A new reader does not know where to click, so the order leads them through the decisions.
- **The code is correct when the tour disagrees with it.** Fix the tour, not the code.
- **The font shows what the maintainer can overrule.** Text in monospace is a fact that a machine can check. Text in serif is a judgement, and the maintainer can overrule it.
- **The calls on the direction page are where the maintainer decides.** Put only calls about the design, vision and direction of the app there. Each call states the decision and the position that applies now. The position in force applies until the maintainer rules on the call. When the maintainer rules on a call, delete its block, and record the ruling with the rulings on the direction page. Refer to the section of calls by its heading, never by its number.
- **Implementation calls are yours.** When in doubt, select the more correct, honest and future-proof option that follows best practice. Record an implementation call in a plan doc or in the commit that implements it, never on the tour or the direction page.

**Update the tour when you finish a batch of commits, not after each commit.** Do it after the review and the test gate, and before you report that the work is done. Update it when the batch changed a doctrine, a contract, a headline number or the list of known faults. A batch of small fixes needs no update. To see if the tour is out of date, run this command:

```bash
git rev-list --count --since="@$(stat -c %Y [.claude/artifacts/project_tour.html])" HEAD
```

It prints the number of commits since the last update. Compare that number with what those commits did. It is not a limit to stay under.
