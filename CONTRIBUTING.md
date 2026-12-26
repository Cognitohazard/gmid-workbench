# Contributing

The project does not accept pull requests from outside contributors. This document sets how the
maintainer's own changes reach `main`, whether the maintainer or a coding agent writes them.

This document sets how a change reaches `main`: what an author checks before asking for review,
which reviews a change needs, what continuous integration (CI) runs, and how reviewed changes are
integrated in batches. It applies to every author of a change, human or automated. Where it and an
older note disagree, this document is right.

The goal is simple: `main` is always green on the full test suite, every change on it has been
reviewed, and the cost of running the full suite is paid once per batch rather than once per
change.

## Roles

- **Author**: writes the change and opens the pull request.
- **Reviewer**: reads the change and the evidence for it. A reviewer is never the author.
- **Interface design lead**: designs the user interface, keeps `docs/ui.md`, and reviews changes
  to the user interface. The lead designs and reviews, and writes no changes.
- **Engine architect**: designs the engine and the sheet format, and reviews changes that can alter
  a result. The architect designs and reviews, and writes no changes.
- **Integrator**: decides which ready pull requests form a batch and when the batch merges, and
  merges it. The integrator writes no code, design or review. In this project the integrator is
  the maintainer or the maintainer's delegate.
- **Batch author**: assembles a batch that the integrator names, and fixes the defects that come
  from combining its changes.

## 1. Before opening or updating a pull request

A pull request holds one change. Its description says what the change does and how it was
checked, with the counts from the runs below. It contains no process notes. It names no person and
links to no private page, as the rules on committed text in `CLAUDE.md` say.

Branch from the current `main`. Do not merge `main` into your branch to keep it current; the
integrator resolves conflicts when the change is integrated (section 4). Merge `main` only when the
integrator asks, or when your change depends on something that has since landed. Never rewrite
history that others have fetched.

Run these locally on the head you push, and report the results:

| Check | Command | When |
| --- | --- | --- |
| Types | `npm run typecheck` (root) | every change |
| Lint | `npm run lint` (root) | every change |
| Format | `npm run format:check` (root) | every change |
| Structure | `npm run structure` (root), after `npm ci` in both the root and `web/` | every change |
| Svelte | `npm run check` (`web/`), zero errors and zero warnings | every change |
| Offline build | `npm run build` (`web/`) | every change |
| Core tests | `npm test` (root) | any change under `src/`, `drawing/`, `cli/`, `sheets/`, `data/`, `scripts/`, `tools/`, or to the root build files |
| Browser tests | `npm run test:e2e -- <spec files>` (`web/`), the specs related to the change | any change under `web/`, `src/` or `drawing/` |

Run only the browser specs related to the change. These are the specs of each screen that the
change alters, and the specs that exercise the code that it changes. The whole browser suite runs
once for each batch, on the full tier (section 3), so the cost of the whole suite is paid once. A
change that breaks a spec in another part of the app leaves the batch and goes back to its author
(section 4).

A change to the user interface also carries screenshots of every state it changes, light and dark,
at 1280 px and 400 px wide, each beside the mock it implements. Screenshots use the synthetic demo
device or open-PDK tables only; characterization data from a foundry never appears in a screenshot,
a test or a commit.

Show the screenshots to the maintainer and the reviewer in the conversation where the work runs.
Do not make a separate page for them unless the maintainer asks for one.

## 2. Review

Every pull request gets one independent review before it is integrated. What the change can affect
decides who reviews it:

- **A change that can alter a result.** The engine architect reviews it. A change can alter a
  result when it changes how the engine orders, searches, proves or withholds, or a verdict rule.
  It can also change what the interface gives the engine, such as a table, resolver, condition,
  binding, imposed or swept value. It can change which verdict, value, reason or fix is shown. It
  can also change how a value is read or written in storage, a stored format or its migration, or
  CI. Such a change is high-risk when it can alter a result without a test failing. For a high-risk
  change, the architect re-runs the evidence and tries to construct inputs that break the claims
  in the description. A claim that the architect disproves is corrected in the description, not
  only in the code.
- **A change to the user interface.** The interface design lead reviews it. The lead reads the
  diff and compares the screenshots with `docs/ui.md` and the mocks for layout, appearance and
  wording. A difference is accepted only when it follows the principle of the mock. Otherwise it is
  a must-fix. The lead can take more screenshots from the head of the branch.
- **A change to both.** The engine architect reviews what can alter a result, and the interface
  design lead reviews the screens. Each reads only its own part, so no part is reviewed twice.
- **Any other change**, such as documentation, tooling or a test. A reviewer who did not write it
  reads the diff against the accepted design, or against the brief when there is no design.

Each finding is must-fix or non-blocking. A must-fix is resolved on the pull request before
integration. A non-blocking finding is fixed in the same change or recorded for a named follow-up.
The same reviewer checks each fix against its finding. No reviewer reads a part twice, and a fix
does not start the review again.

A pull request is **ready to integrate** when its reviews have no open must-fix, the quick tier is
green on its head, and its description reports the local runs of section 1.

## 3. CI tiers

CI runs one of two tiers. The final check of every run names its tier, so a quick pass is never
read as a pass of the full suite.

| Tier | Runs on | Runs |
| --- | --- | --- |
| Quick | every push to a pull request | typecheck, lint, format check, the check of the code structure, `svelte-check`, the offline build, and the core tests when the change touches what they read |
| Full | every push to `main`; a pull request from a batch branch (`claude/batch-*`); a pull request labelled `full-ci` | everything in the quick tier, the core tests always, and the whole browser suite |

The `full-ci` label runs the full tier on a single pull request. Use it only when a change must be
proven on its own: a high-risk change under review, or a failure being diagnosed. It is not a
substitute for integration, and it is removed when it has served.

A newer push cancels the run it supersedes. When a pull request joins a batch, its own full-tier
run is cancelled; the batch's run replaces it.

## 4. Integration batches

`main` changes only through integration batches, except as section 6 allows. A batch combines
several ready pull requests and proves them together on the full tier, once.

**Assembly.** The batch author:

1. creates a batch branch, `claude/batch-<name>`, from the current `main`;
2. merges the ready pull requests into it in dependency order: engine changes before the interface
   that reads them, and a pull request built on another after the one it is built on;
3. resolves every conflict in the batch branch, never on an author's branch. A resolution that
   changes behaviour or a test is its own commit, whose message says what changed and why;
4. where step 3 resolved a conflict or changed a test, runs the checks of section 1 on the batch,
   the whole browser suite included where it can run. Where every merge was clean, the batch's
   full tier (section 3) is that run;
5. opens one pull request for the batch. Its description lists the pull requests it replaces, what
   each does, every resolution that changed behaviour or a test, and the evidence.

**Size and cadence.** A batch usually holds two to six pull requests. One batch is in flight at a
time. A high-risk change may be integrated first or alone, so that a failure points at it. A
change that rewords text across the codebase is integrated alone, because it conflicts with most
other changes.

**Outcome.**

- **Green.** The integrator merges the batch without asking the maintainer. It uses a merge
  commit, never a squash, so the pull requests it carries close as merged and each commit stays
  attributable. Authors start any follow-up from the new `main`.
- **Red.** The batch author finds the cause before acting:
  - the batch author fixes a defect that comes from combining the changes in the batch branch, with
    a commit that says so;
  - a defect in one pull request removes that pull request from the batch: the batch is rebuilt
    without it, and the pull request returns to its author with the failure;
  - a failure of the infrastructure (the runner, the network, a service the change does not touch)
    allows one re-run of the failed jobs. A second failure is treated as real.

**After a merge.** The integrator deletes the branch of each pull request that landed. Before it
deletes anything else, it checks that nothing on it is lost.

## 5. `main` stays green

The full tier runs on every push to `main`. When it fails, integration stops: no batch merges
until `main` is green again. The fix is a revert or a fix forward, whichever restores `main`
sooner, and it goes through review like any change.

## 6. Exceptions

A change may reach `main` outside a batch only in these cases:

- it changes documentation only (no code, test, data or CI file), is reviewed, and its quick tier
  is green;
- it restores a red `main` (section 5);
- the maintainer approves the exception explicitly, and the approval is recorded on the pull
  request.

## 7. Test integrity

- A test is never skipped, quarantined, loosened or retried to make a run green.
- A threshold in a test changes only when the requirement it encodes changes, and the commit names
  that requirement.
- A test that passes and fails on the same code is a defect, not noise. Its cause is found (a timing
  race, shared state, an environment difference) and fixed at the source. Retries and longer
  timeouts are not fixes.
- The limit of a wait in a browser test only ends a test that hangs. `web/playwright.config.ts` sets it once,
  far above the slowest wait on a slow machine, so a test sets no limit of its own for an ordinary wait. A
  test that reaches this limit has a fault to find, and a higher limit does not fix it. A test of speed measures
  the time and compares it with its requirement.
- A test asserts the requirement, not an incidental value of one environment: a row that must fit
  on one line is checked against the height one line can take, not against the height one browser
  happens to render.
- Two implementations that agree can share a wrong assumption. For example, two ways to size one
  input pair agreed on its gate-source voltage, and both left out the body bias. So also check an expected number
  against the table or a simulator.

## 8. Repository settings

These settings enforce the policy and are recommended for `main`:

- require a pull request for every change;
- require the full tier's final CI check to pass before merging;
- block force pushes and branch deletion;
- allow merge commits.
