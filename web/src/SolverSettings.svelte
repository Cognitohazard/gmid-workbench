<script lang="ts">
  // The Solver section of Settings: every tolerance and cap the sheet engine evaluates under, and
  // the topology picker's two per-sheet bounds, each with its default, what it decides, and a field
  // to change it. A changed value is kept in this browser (solver.svelte.ts) and shown here as
  // changed, with a reset for it and one for all of them; the sheet panels mark their headers while
  // any solver setting differs.
  import { DEFAULT_SETTINGS, SETTING_KEYS, parseSI, type Settings } from '@gmid/mostab-core';
  import { CONTROL_HELP, PICKER_BUDGET_HELP, SOLVER_HELP } from './help';
  import { fieldMark, markInvalid } from './eng';
  import { disabledWhy } from './disabled';
  import {
    DEFAULT_PICKER_BUDGET,
    PICKER_BUDGET_KEYS,
    changedPickerBudget,
    changedSolverSettings,
    pickerBudget,
    pickerBudgetRefusal,
    resetPickerBudget,
    resetPickerBudgets,
    resetSolverSetting,
    resetSolverSettings,
    setPickerBudget,
    setSolverSetting,
    settingNumber,
    settingRefusal,
    settingText,
    solverSettings,
    type PickerBudget,
  } from './solver.svelte';

  const settings = $derived(solverSettings());
  const changed = $derived(changedSolverSettings());
  const budget = $derived(pickerBudget());
  const budgetChanged = $derived(changedPickerBudget());
  /** A number as the field shows it, without the unit the field carries beside it. */
  const plain = settingNumber;
  const byDefault = (k: keyof Settings): string => settingText(k, DEFAULT_SETTINGS[k]);
  const budgetText = (k: keyof PickerBudget, v: number): string =>
    `${plain(v)}${PICKER_BUDGET_HELP[k].unit ? ` ${PICKER_BUDGET_HELP[k].unit}` : ''}`;

  /** Commit a field: a number (plain, exponent or SI-prefixed, optionally in the field's unit) is
   *  set, and the field then shows the value it became, since a count is rounded; a number past a
   *  limit, or anything else, marks the field invalid with the reason and sets nothing. */
  function commitField(
    el: HTMLInputElement,
    unit: string | undefined,
    current: number,
    refusal: (v: number) => string | undefined,
    set: (v: number) => void,
    shown: () => number,
  ): void {
    let v: number;
    try {
      v = parseSI(el.value.trim(), unit || undefined);
      const past = refusal(v);
      if (past) throw new Error(past);
    } catch (e) {
      markInvalid(el, `${(e as Error).message}; still ${plain(current)}`);
      return;
    }
    markInvalid(el, null);
    set(v);
    el.value = plain(shown());
  }
  const commit = (k: keyof Settings, el: HTMLInputElement): void =>
    commitField(
      el,
      SOLVER_HELP[k].unit,
      solverSettings()[k],
      (v) => settingRefusal(k, v),
      (v) => setSolverSetting(k, v),
      () => solverSettings()[k],
    );
  const commitBudget = (k: keyof PickerBudget, el: HTMLInputElement): void =>
    commitField(
      el,
      PICKER_BUDGET_HELP[k].unit,
      pickerBudget()[k],
      (v) => pickerBudgetRefusal(k, v),
      (v) => setPickerBudget(k, v),
      () => pickerBudget()[k],
    );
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
          use:fieldMark={settings[k]}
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
        use:disabledWhy={off ? null : { reason: 'already at its default', inline: true }}
        title={off
          ? `put ${SOLVER_HELP[k].label} back to ${byDefault(k)}`
          : 'already at its default'}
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
          use:fieldMark={budget[k]}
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
        use:disabledWhy={off ? null : { reason: 'already at its default', inline: true }}
        title={off
          ? `put ${PICKER_BUDGET_HELP[k].label} back to ${budgetText(k, DEFAULT_PICKER_BUDGET[k])}`
          : 'already at its default'}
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
      use:disabledWhy={changed.length || budgetChanged.length
        ? null
        : { reason: 'every setting is at its default', inline: true }}
      onclick={resetAll}
      title={changed.length || budgetChanged.length ? undefined : 'every setting is at its default'}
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
