# gm/ID Workbench

A browser-based platform for designing analog circuits on device characterization tables. The tables are simulated once per process. After that, the design loop needs no simulator, and simulation is kept for final confirmation. The designer writes a design as equations and decisions over device quantities read from those tables. The engine checks that the design is fully determined before it evaluates it. Designs are composed from smaller designs, so a library of analog blocks can be built on the platform. The project grew from, and still contains, a simulator-agnostic gm/ID characterization viewer, an expression and lookup engine, and a transistor-sizing tool. It runs entirely in the browser, and it ships as a hosted static site and as a single self-contained HTML file for offline or air-gapped use.

Two packages in one repo:
- **`@gmid/mostab-core`** (repo root, `src/`) — pure TypeScript numerics. **Zero DOM imports.**
- **`gmid-web`** (`web/`) — Svelte 5 + uPlot UI that consumes the core via `file:..`.

## Commands

Core (run from repo root):
- `npm test` — Vitest (the numeric/golden suite; run this on any `src/` change)
- `npm run typecheck` — `tsc --noEmit`
- `npm run build` — `dist/index.js`, one ES module plain Node imports, plus type declarations (`scripts/build-core.mjs`; a core test builds it and runs the README's scripting examples against it)
- `npm run lint` — ESLint over `src/`, `web/src/`, `web/e2e/`
- `npm run format:check` — Prettier check (`npm run format` to fix)

Web (run from `web/`):
- `npm run dev` — Vite dev server
- `npm run check` — `svelte-check` (treat warnings as failures)
- `npm run test:e2e` — Playwright (auto-starts the dev server; writes screenshots under `e2e/__screens__/`)
- `npm run build` — Vite single-file offline build (`dist/index.html`, fully inlined)

Tools (`tools/`, no system numpy):
- `uv run --with numpy python3 tools/medwatt2mostab.py --trust-pickle <file.npz> -o out/` — convert medwatt/mosplot `.npz` to mostab CSV
- `uv run --with numpy python3 tools/test_medwatt2mostab.py` — converter self-test

Before declaring web work done, the bar is: core tests pass, typecheck, `npm run lint` and `npm run format:check` are clean, `svelte-check` is clean, the whole e2e suite passes, and the offline build succeeds. How a change reaches `main` (the local checks, review, the CI tiers and integration batches) is set by `CONTRIBUTING.md`; follow it.

## Layout

`src/` modules (each independently testable, all pure):
- `types.ts` — shared types (`DeviceTable`, `Grid`, `TableMeta`, …); `index.ts` — public barrel
- `constants.ts` — physical constants + the expression-engine constant scope
- `namespace.ts` — canonical base quantities + standard derived-quantity definitions + header aliases
- `parse/` → `import/` — mostab CSV parsing and the single import seam (`importMostab`)
- `grid/` — N-D dense grid on `Float64Array`, slicing, multilinear interpolation
- `expr/` — small expression engine (jsep-backed); `derive/` — derived quantities (dogfoods `expr/`)
- `lookup/` — forward + inverse (gm/ID → vgs) operating-point lookup
- `device/` — bind-any-2 sizing, mismatch (Pelgrom), thermal/integrated noise
- `qa/` — data-trust validation + PMOS sign canonicalization
- `series/` — family-of-curves charting prep; `demo/` — synthetic EKV device; `units/` — engineering notation

`web/src/`: `App.svelte` (the cockpit), `chart.ts` (the owned uPlot `ChartAdapter`).

## Architecture rules (load-bearing — do not violate)

- **Scope rule.** The engine reads device behaviour from the lookup tables and from nowhere else. Anything it computes is a function of the tables, read at one point or across a family of curves, plus a few process constants. It may also use the algebra that follows from how the sheet connects the devices. That covers a node shared by several devices, Kirchhoff's current law (KCL) at a node, and Kirchhoff's voltage law (KVL) around a loop. Writing those laws down and carrying forward what they determine is physics, not solving.

  The engine does not solve all the node voltages of a circuit at once, as a circuit simulator does. Some analyses stay in scope because they need no such solve. A small-signal analysis at an operating point that is already known is one linear solve, with no iteration and no question of convergence. A circuit's static nonlinearity is fixed hardware evaluated across an input, and the tables give it point by point. The time one node takes to move is an integral over table values while the other nodes stay where they are. A transient in which several nodes move together is a simulation, and it is out of scope.

  **The sizing engine follows these rules.**
  - It evaluates the expressions and checks the rules that the sheet's author wrote. It may carry the declared connections forward, but only in one pass of fixed length that does not iterate.
  - Before it evaluates anything, it proves from the sheet's structure that the sheet describes exactly one design. Every unknown is determined by exactly one relation or found by one named search. No relation is left over. The searches are ordered so that each one reads only values that are already found.
  - The designer can leave a decision open and have it explored, for example by sweeping a length. A routine outside the engine, called a strategy, does this, and it runs only when the designer asks. It gives the open decision a trial value before every evaluation. The engine treats the decision as set, so each evaluation is still of one complete design, and the engine never solves for the decision.
  - When the engine cannot rearrange a relation into an explicit formula, it searches for the unknown in one dimension, between two bounds that bracket the root. It never iterates from a starting guess.
  - A node's voltage is searched between the voltages of the nodes around it, which is its physical range. If the relation changes sign across that range, a root exists. If the sign is the same at both ends, that proves no design exists only where the relation is monotonic in the unknown. KCL at that one node, with the other voltages held, is monotonic. So is a relation that the table shows to be monotonic across the range. Anywhere else, finding no sign change leaves the outcome undetermined.
  - A device's length is searched over the lengths its table holds. A current, ratio or resistance is searched over the range the designer gives. Finding no root there shows only that none lies in that range, so the outcome is undetermined.
  - Each search finds one unknown. When two unknowns depend on each other, the engine searches for one, and at every trial value of it, searches for the other. The result says that it did this.
  - When unknowns depend on one another in any way beyond a single such pair, the engine first proves the design on a simplified circuit that the designer has declared, such as one with ideal current mirrors or no channel-length modulation. In that circuit the unknowns no longer depend on one another. The engine may suggest the simplification that would separate them, but it never applies one by itself. Starting from the simplified design, it settles the full circuit by repeating the searches a fixed number of times. The result says which circuit each of its statements is about. It also says whether the full circuit settled and was verified, or did not settle and why. A failure to settle never proves that no design exists.
  - Every verdict is one of four, and each has its own label. Feasible means a design was found and every requirement holds. Non-compliant means a requirement fails, whatever else is still unknown. Infeasible means it is proved that no design exists. Undetermined always comes with its reason. A held design is one whose sizes are fixed, checked at another condition such as a process corner or an end of its operating range. It reads compliant, non-compliant, no operating point (proved) or undetermined, on the same terms.
  - Requirements combine by three-valued logic, in which each one holds, fails or is unknown. One that fails decides the verdict. One that could not be evaluated leaves the verdict undetermined, unless another one fails.

  Reading devices only from the tables is what keeps the engine inside this scope.
- **Operating point and scale.** A design has an operating point and a scale. The operating point is every voltage, current density, gm/ID and length. Physics bounds all of these, so the engine can work out where to search for them. The scale is every current, width, gm, mirror ratio and resistance. These are the designer's choice, so only the designer can say where to search for them.
- **Degrees of design freedom.** Once the circuit's connections (KCL and KVL) and the tables are accounted for, each transistor has two degrees of design freedom left. The designer settles each one in one of four ways.
  1. Type a value.
  2. Tie it to another device, for example by giving a transistor the same length as its matched partner.
  3. Write an equation that determines it.
  4. Give it a range and say which end is preferred. The engine narrows the range to the values that meet every requirement on that quantity, across every device that shares it. It then picks the value nearest the preferred end. If no value meets every requirement, the engine reports the conflict and names the requirements that limit the range from each side.

  The engine checks that every degree of freedom is settled before it evaluates. The design, and the way the app presents it, are organised around these degrees of freedom.
- **The designer's intuition guides the solver's mechanics.** When the engine has to simplify a
  circuit, order its searches or prove that a design exists, it does what an analog designer
  would do by hand, and it says what it did. It proves the design on a circuit with a stated
  simplification, such as ideal mirrors or no channel-length modulation, and then settles the
  full circuit from there. It picks one node's voltage and derives what follows from it, rather
  than solving two nodes together. It searches first where the designer expects the root. If a
  designer would not recognise a move, it is not a mechanism to add.
- **Core is pure and DOM-free.** All numerics live in `src/`, reusable outside the UI. Bulk data is `Float64Array`. Functions are deterministic. The chart system is imperative and lives *outside* Svelte, behind the owned `ChartAdapter`.
- **Store raw, derive everything.** Tables hold raw simulator outputs only; every figure of merit is derived through the expression engine. Each derived quantity has exactly one definition in `namespace.ts` — add there, don't hand-roll the formula elsewhere.
- **Fall back, never silently.** When a table lacks a column a definition needs, the next-best
  definition is used and the result says so: a warning naming the quantity, the missing column
  and the form that was used, carried to the sizing report, the sheet result and the panel. A
  lesser form chosen without saying so is a defect, wherever it is.
- **Withhold what is not determined.** When a sheet has a structural problem, everything the problem does not touch is evaluated and shown. Everything downstream of it is withheld, never shown at a stored or default value. The verdict is undetermined, with the problem and its fix named. The app and a script get the same result.
- **QA surfaces warnings, never silent fixes.** Data trust is a core differentiator: gm/gds are derivatives, exquisitely sensitive to sweep quality, so bad inputs must be flagged, not quietly repaired. New checks go in `qa/validate()` and should not false-flag valid data (including signed PMOS).
- **Importing loses nothing.** Unknown columns pass through as normalized (lower-cased) numeric quantity columns; unrecognized `# key: value` metadata scalars are preserved in `meta.extra`, so the imported table keeps everything the file had. The required columns are `vgs`, `id`, `gm`.
- **SI units throughout.** Sign convention: `vsb = -vbs`. PMOS exports are accepted signed; the **value columns** (id/gm/gds/…) are canonicalized to magnitudes with polarity recorded, while the swept **axis** columns (e.g. a negative `vgs`) stay signed.
- **Client-only, no network after load.** Characterization data is NDA-sensitive; the offline single-file build is a first-class release artifact. Never add a runtime network dependency. Data may be stored locally in the browser (IndexedDB/localStorage) so a reload restores the bench — but what is retained must stay visible and deletable in the UI, and nothing ever leaves the machine. The app itself sends nothing. The scripting interface does not restrict what a script or an agent reads; whoever runs it is responsible for where that data goes.
- **medwatt `.npz` is converted out-of-browser only.** Its `.npz` is a pickled dict; the Python converter refuses to unpickle without `--trust-pickle` (arbitrary-code-execution risk). Keep that guard.

## Library and test doctrine

- **Library defaults answer to silicon.** The default values in a shipped library sheet are set
  against the open-PDK tables, not against the synthetic test device. If a sheet reads infeasible
  on silicon, that is a valid result, not a defect to tune away.
- **CI catches defects in the engine, not in sheets.** The golden tests pin exact expected
  numbers. They run on the synthetic device and check the engine's arithmetic. Whether a library
  sheet reads feasible on silicon is measured, but CI does not enforce it.
- **A range typed for an unknown that the engine solves is a search range, not a requirement.**
  The engine searches that range first, which picks the intended root when there are several. If
  no root is there, the search widens to the whole range the circuit allows. A root found outside
  the typed range is reported together with the fact that none was inside it. Requirements belong
  in checks, such as region declarations and saturation margins.

## Committed-text hygiene

Commit messages, code comments, and committed docs are external-facing. Scrub internal jargon
and process shorthand from anything that gets committed; describe the change in plain technical
language a new contributor would understand.

Avoid in committed text:
- Release shorthand as if it were product language — say "the initial milestone" / "the first
  release," not "v0"; describe the feature, not the roadmap slot.
- Internal mode or workflow names (e.g. effort/agent-mode labels) and strategy framing
  (positioning, "white space," "moat," competitor-vs-us narrative).
- Codenames or shorthand that only makes sense inside this conversation.

Use the field's standard term where one exists (Kirchhoff's current law or KCL, degrees of freedom, saturation) rather than a coined paraphrase. Plain wording means no internal jargon; it does not mean avoiding terms an analog designer already knows.

Competitor/library names used as concrete technical references (e.g. "mostab format,"
"medwatt `.npz`") are fine — they identify real artifacts.

## Project tour (the page the maintainer reads)

The maintainer reads this project through a guided tour of its *decisions* — source at
`[.claude/artifacts/project_tour.html]`, published as a private page whose address is in
`[.claude/artifacts/project_tour.url]` (that file is gitignored; this one is public).
Republish with the Artifact tool passing that address as `url` so the page keeps it; a
publish without it mints a new URL and orphans the one the maintainer has open.

Its layout is expected to change — it is a live document, not a template. As of 2026-10-22 it
has three tabs: the tour (the entries, in sequence), the calls, and the changelog (the state of
the bench, the batch log, the rulings). Batch lines, gate chips and measured-state notes go on
the changelog tab, never at the top of the tour; an anchor into any tab opens that tab. What
must not change:

- **Decisions, not code.** Each entry is a question a returning reader would not know to
  ask ("why is the dependency's kill-all function deliberately never called?"), answered
  in a paragraph, with a path to open. They can read the code; they cannot read the
  reasons.
- **One sitting.** Reading it end to end is what surfaces the questions, so it has to
  stay readable end to end. That is the size limit — there is no correct number of
  sections. When it stops fitting, cut what has stopped being surprising: a doctrine now
  taken for granted has earned its way out, and the archive for it is the plan docs.
- **Sequence carries meaning.** The entries are in order, each with a link to the next. A
  reader who knew where to click would not need the page.
- **A view, never a source.** When it disagrees with the code, the code is right.
- **Monospace is fact, serif is judgement.** Text in monospace is fact a machine can check.
  Text in serif is judgement the maintainer may overrule.
- **`#calls` is where the maintainer decides.** Only calls about the design, vision and
  direction of the app go there. Each one states the call and the position currently in force,
  so the maintainer's silence is a real answer rather than a default nobody chose. Implementation calls are
  yours to make — when in doubt, take the more proper, honest, best-practice, future-proof
  option — and are recorded in a plan doc or the commit that implements them, never on the
  page. Delete a block when they rule on it — resolved decisions belong in a commit message
  or a plan doc. Reference that section by its `#calls` anchor, never by ordinal.

**Maintain it at commit-batch time, not per commit** — after the review and the test
gate, before reporting done. Refresh when the batch changed a doctrine, a contract,
a headline number, or the known-broken list. A batch of small fixes needs no edit. To find
out whether you have drifted:
`git rev-list --count --since="@$(stat -c %Y [.claude/artifacts/project_tour.html])" HEAD`
prints the commits since the last refresh — a number to judge against what those commits
did, not a threshold to clear.