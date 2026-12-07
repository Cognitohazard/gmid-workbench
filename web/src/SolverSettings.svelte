<script lang="ts">
  // The Solver section of Settings: every tolerance and cap the sheet engine evaluates under, and
  // the topology picker's two per-sheet bounds, each with its default, what it decides, and a field
  // to change it. A changed value is kept in this browser (solver.svelte.ts) and shown here as
  // changed, with a reset for it and one for all of them; the sheet panels mark their headers while
  // any solver setting differs.
  import { DEFAULT_SETTINGS, SETTING_KEYS, parseEng, type Settings } from '@gmid/mostab-core';
  import { CONTROL_HELP, PICKER_BUDGET_HELP, SOLVER_HELP } from './help';
  import {
    DEFAULT_PICKER_BUDGET,
    PICKER_BUDGET_KEYS,
    changedPickerBudget,
    changedSolverSettings,
    pickerBudget,
    resetPickerBudget,
    resetPickerBudgets,
    resetSolverSetting,
    resetSolverSettings,
    setPickerBudget,
    setSolverSetting,
    settingText,
    solverSettings,
    type PickerBudget,
  } from './solver.svelte';

  const settings = $derived(solverSettings());
  const changed = $derived(changedSolverSettings());
  const budget = $derived(pickerBudget());
  const budgetChanged = $derived(changedPickerBudget());
  /** A number as the field shows it: plain, without the unit the field carries beside it. */
  const plain = (v: number): string => String(Number(v.toPrecision(6)));
  const byDefault = (k: keyof Settings): string => settingText(k, DEFAULT_SETTINGS[k]);
  const budgetText = (k: keyof PickerBudget, v: number): string =>
    `${plain(v)}${PICKER_BUDGET_HELP[k].unit ? ` ${PICKER_BUDGET_HELP[k].unit}` : ''}`;

  /** Commit a field: a number (plain, exponent or SI-prefixed) is set, held to its limits, and the
   *  field then shows the value it became; anything else restores the value in force. */
  function commit(k: keyof Settings, el: HTMLInputElement): void {
    try {
      setSolverSetting(k, parseEng(el.value.trim()));
    } catch {
      // not a number: nothing is set
    }
    el.value = plain(solverSettings()[k]);
  }
  function commitBudget(k: keyof PickerBudget, el: HTMLInputElement): void {
    try {
      setPickerBudget(k, parseEng(el.value.trim()));
    } catch {
      // not a number: nothing is set
    }
    el.value = plain(pickerBudget()[k]);
  }
  function resetAll(): void {
    resetSolverSettings();
    resetPickerBudgets();
  }
</script>

<div class="solver" data-solver-settings>
  <p class="lead">{CONTROL_HELP.solverSettings}</p>
  {#each SETTING_KEYS as k (k)}
    {@const off = changed.includes(k)}
    <div class="row" data-setting={k}>
      <label class="k" for="solver-{k}">{SOLVER_HELP[k].label}</label>
      <span class="fld" class:changed={off}>
        <input
          id="solver-{k}"
          type="text"
          spellcheck="false"
          value={plain(settings[k])}
          onchange={(e) => commit(k, e.currentTarget)}
        />{#if SOLVER_HELP[k].unit}<span class="u">{SOLVER_HELP[k].unit}</span>{/if}
      </span>
      <span class="dflt"
        >{#if off}<b data-changed>changed</b> ·
        {/if}default {byDefault(k)}</span
      >
      <button
        class="btn quiet reset"
        disabled={!off}
        title="put {SOLVER_HELP[k].label} back to {byDefault(k)}"
        onclick={() => resetSolverSetting(k)}>Reset</button
      >
      <p class="what">{SOLVER_HELP[k].text}</p>
    </div>
  {/each}
  <h3 class="gh">Topology picker <span class="x">· {CONTROL_HELP.pickerBudget}</span></h3>
  {#each PICKER_BUDGET_KEYS as k (k)}
    {@const off = budgetChanged.includes(k)}
    <div class="row" data-setting={k}>
      <label class="k" for="picker-{k}">{PICKER_BUDGET_HELP[k].label}</label>
      <span class="fld" class:changed={off}>
        <input
          id="picker-{k}"
          type="text"
          spellcheck="false"
          value={plain(budget[k])}
          onchange={(e) => commitBudget(k, e.currentTarget)}
        />{#if PICKER_BUDGET_HELP[k].unit}<span class="u">{PICKER_BUDGET_HELP[k].unit}</span>{/if}
      </span>
      <span class="dflt"
        >{#if off}<b data-changed>changed</b> ·
        {/if}default {budgetText(k, DEFAULT_PICKER_BUDGET[k])}</span
      >
      <button
        class="btn quiet reset"
        disabled={!off}
        title="put {PICKER_BUDGET_HELP[k].label} back to {budgetText(k, DEFAULT_PICKER_BUDGET[k])}"
        onclick={() => resetPickerBudget(k)}>Reset</button
      >
      <p class="what">{PICKER_BUDGET_HELP[k].text}</p>
    </div>
  {/each}
  <div class="foot">
    <span data-solver-summary
      >{changed.length + budgetChanged.length
        ? `${changed.length + budgetChanged.length} changed, kept in this browser: ${[
            ...changed.map((k) => `${SOLVER_HELP[k].label} ${settingText(k, settings[k])}`),
            ...budgetChanged.map(
              (k) => `${PICKER_BUDGET_HELP[k].label} ${budgetText(k, budget[k])}`,
            ),
          ].join(', ')}`
        : 'all at their defaults — nothing is stored'}</span
    >
    <button
      class="btn"
      disabled={!changed.length && !budgetChanged.length}
      onclick={resetAll}
      data-reset-all>Reset all to defaults</button
    >
  </div>
</div>

<style>
  .solver {
    display: flex;
    flex-direction: column;
  }
  .lead,
  .what {
    margin: 0;
    color: var(--muted);
    font: var(--t-note);
  }
  .lead {
    margin-bottom: 0.5rem;
    max-width: 72ch;
  }
  .row {
    display: grid;
    grid-template-columns: 13rem auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 0.75rem;
    row-gap: 0.125rem;
    padding: 0.375rem 0;
    border-bottom: 1px solid var(--rule);
    font: var(--t-row);
  }
  .what {
    grid-column: 1 / -1;
  }
  .dflt {
    font: var(--t-value);
    font-size: 0.75rem;
    color: var(--faint);
  }
  .dflt b {
    font-family: var(--sans);
    color: var(--accent);
    font-weight: 600;
  }
  .gh {
    margin: 1rem 0 0.25rem;
    font: var(--t-head);
    color: var(--muted);
    padding-bottom: 0.125rem;
    border-bottom: 1px solid var(--rule);
  }
  .gh .x {
    font-weight: 400;
    color: var(--faint);
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
    padding-top: 0.625rem;
    font: var(--t-note);
    color: var(--muted);
  }
  .reset {
    justify-self: end;
  }
  @media (max-width: 640px) {
    .row {
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .k {
      grid-column: 1 / -1;
      font-weight: 600;
    }
  }
</style>
