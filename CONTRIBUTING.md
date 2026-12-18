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
- **Design reviewer**: compares a change to the user interface with the design mocks.
- **Integrator**: assembles reviewed pull requests into integration batches and merges them. In
  this project the integrator is the maintainer or the maintainer's delegate.

## 1. Before opening or updating a pull request

A pull request holds one change. Its description says what the change does and how it was
checked, with the counts from the runs below. It contains no process notes.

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
| Svelte | `npm run check` (`web/`), zero errors and zero warnings | every change |
| Offline build | `npm run build` (`web/`) | every change |
| Core tests | `npm test` (root) | any change under `src/`, `sheets/`, `data/`, `scripts/`, `tools/`, or to the root build files |
| Browser tests | `npm run test:e2e` (`web/`), the **whole** suite | any change under `web/` or `src/`; a light-lane change runs only the specs that cover its screens |

Outside the light lane, run the whole browser suite, not only the specs the change touches. The
quick CI tier does not run the browser tests, so the author's run is the only browser evidence until
the change is integrated, and a change can break a spec in a part of the app it never touched.

A change to the user interface also carries screenshots of every state it changes, light and dark,
at 1280 px and 400 px wide, each beside the mock it implements. Screenshots use the synthetic demo
device or open-PDK tables only; characterization data from a foundry never appears in a screenshot,
a test or a commit.

Put the screenshots of one pull request on one private review page. Each round of fixes replaces
the screenshots on that page, and the page keeps its address. To keep the address, publish the page
again with that address. Do not publish a screenshot as a page of its own. The pull request is
public, so it does not link the review page. The author gives the address to the design reviewer
and the integrator.

### The light lane

A change to the user interface alone takes the light lane. It touches only `web/src/` and the
browser tests that cover it, and it changes only how a result is laid out or styled. A change under
`web/src/` also takes the full lane when it changes what the engine is given (a table, resolver,
condition, binding, pinned or swept value), which verdict, value, reason or fix is shown, or how a
value is read or written in storage. A change under `src/`, `sheets/` or `data/`, to a stored
format or to CI takes the full lane, which is the rest of this document. When in doubt, take the
full lane.

A light-lane change differs from the full lane in three points:

- **Local checks.** The author runs the type check, lint, the format check, `svelte-check`, the
  offline build, and the browser specs that cover the screens the change touches. The whole browser
  suite runs once, on the batch (section 4). A light-lane change that breaks a spec elsewhere leaves
  the batch and goes back to its author.
- **Screenshots.** Light and dark, of each state the change alters, at each width where it alters
  that state, beside the mock.
- **Review.** The design review (section 2) is required. The code review is the integrator's read
  of the diff when it assembles the batch. A fix that answers a design finding and changes nothing
  else is checked by the integrator against that finding, from the diff and new screenshots of the
  changed state. The design reviewer sees the fix again only when it goes beyond the finding.

## 2. Review

Every pull request is reviewed before it is integrated.

- **Code review.** A reviewer reads the diff and the evidence. Findings are either must-fix or
  non-blocking. A must-fix is resolved on the pull request before integration; a non-blocking
  finding is fixed in the same change or recorded for a named follow-up. For a light-lane change,
  the integrator's read of the diff is this review (section 1).
- **Independent review, for high-risk changes.** A change is high-risk when it can alter a result
  without a test failing: how the engine orders, searches, proves or withholds; verdict rules; a
  stored format or its migration; CI itself. Its reviewer re-runs the evidence, tries to construct
  inputs that break the claims in the description, and re-checks every new head after a defect is
  found. A claim the reviewer disproves is corrected in the description, not only in the code.
- **Design review, for changes to the user interface.** The design reviewer compares the
  screenshots with the mocks for layout, appearance and wording. A difference is accepted only when
  it follows the principle of the mock; otherwise it is a must-fix. The design reviewer can take
  more screenshots from the head of the branch. These screenshots stay with the reviewer and are not
  published.

A pull request is **ready to integrate** when its reviews have no open must-fix, the quick tier is
green on its head, and its description reports the local runs of section 1.

## 3. CI tiers

CI runs one of two tiers. The final check of every run names its tier, so a quick pass is never
read as a pass of the full suite.

| Tier | Runs on | Runs |
| --- | --- | --- |
| Quick | every push to a pull request | typecheck, lint, format check, `svelte-check`, the offline build, and the core tests when the change touches what they read |
| Full | every push to `main`; a pull request from a batch branch (`claude/batch-*`); a pull request labelled `full-ci` | everything in the quick tier, the core tests always, and the whole browser suite |

The `full-ci` label runs the full tier on a single pull request. Use it only when a change must be
proven on its own: a high-risk change under review, or a failure being diagnosed. It is not a
substitute for integration, and it is removed when it has served.

A newer push cancels the run it supersedes. When a pull request joins a batch, its own full-tier
run is cancelled; the batch's run replaces it.

## 4. Integration batches

`main` changes only through integration batches, except as section 6 allows. A batch combines
several ready pull requests and proves them together on the full tier, once.

**Assembly.** The integrator:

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
time. A high-risk change may be integrated first or alone, so that a failure points at it.

**Outcome.**

- **Green.** The integrator merges the batch with a merge commit, never a squash, so the pull
  requests it carries close as merged and each commit stays attributable. Authors start any
  follow-up from the new `main`.
- **Red.** The integrator finds the cause before acting:
  - a defect that comes from combining the changes is fixed in the batch branch, with a commit that
    says so;
  - a defect in one pull request removes that pull request from the batch: the batch is rebuilt
    without it, and the pull request returns to its author with the failure;
  - a failure of the infrastructure (the runner, the network, a service the change does not touch)
    allows one re-run of the failed jobs. A second failure is treated as real.

**Review pages.** When a pull request lands, or its author drops it, the integrator deletes its
review page (section 1). The page stays only when the maintainer asks to keep it.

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
- A test asserts the requirement, not an incidental value of one environment: a row that must fit
  on one line is checked against the height one line can take, not against the height one browser
  happens to render.

## 8. Repository settings

These settings enforce the policy and are recommended for `main`:

- require a pull request for every change;
- require the full tier's final CI check to pass before merging;
- block force pushes and branch deletion;
- allow merge commits.
