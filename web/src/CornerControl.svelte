<script lang="ts">
  // Which conditions and corners a sheet is checked at, and where its design is sized.
  import {
    addressOf,
    sameCondition,
    conditionKeyId,
    engineSolved,
    formatQuantity,
    type ConditionKey,
    type CornerSelection,
  } from '@gmid/mostab-core';
  import type { Calculation } from './calculationHost.svelte';
  import { disabledWhy } from './disabled';
  import type { Bench } from './families';
  import { CONTROL_HELP } from './help';

  let { calculation, bench }: { calculation: Calculation; bench: Bench } = $props();

  const { condText, condLabel, shownParam } = $derived(calculation);
  const { conditions, nominalKey, baseKey, asked, shownSheet, result } = $derived(calculation);
  const primary = $derived(bench.primary);

  /** The id of the line that says why a choice cannot be used: one per panel, so two panels never share it. */
  const uid = $props.id();
  const cornerWhyId = `corner-why-${uid}`;
  /** Why the corner choices beyond the sizing condition cannot be used: the device is loaded at
   *  one condition only. Undefined when there are more. */
  const oneCondition = $derived(
    conditions.length === 1 && primary
      ? `${primary.device} has one condition, ${condText(conditions[0])}`
      : undefined,
  );
  /** The bench's corner selection: which conditions, operating axes and named range ends every
   *  panel asks about, and where the design is sized. Bench state, never written into the sheet. */
  const selection = $derived(bench.corners);

  // ── The corner selection control. It edits the bench's one selection (bench.setCorners), so
  // every panel, the sweep, the map and the sensitivity view read the same corners. A condition
  // the selection names that is no longer loaded stays listed and selectable: it is answered as
  // not evaluated, never dropped from the question.
  const namedList = $derived<readonly ConditionKey[]>(
    selection.conditions === 'all' ? [] : selection.conditions,
  );
  const conditionOptions = $derived.by(() => {
    const out = conditions.map((key) => ({ key, absent: false }));
    for (const key of namedList)
      if (!conditions.some((k) => sameCondition(k, key))) out.push({ key, absent: true });
    return out.map((o) => ({ ...o, on: namedList.some((k) => sameCondition(k, o.key)) }));
  });
  const setSelection = (patch: Partial<CornerSelection>): void => {
    const next = { ...selection, ...patch };
    if ('base' in patch && patch.base === undefined) delete (next as { base?: ConditionKey }).base;
    bench.setCorners(next);
  };
  const conditionMode = $derived(
    selection.conditions === 'all' ? 'all' : selection.conditions.length ? 'chosen' : 'base',
  );
  /** The three answers to "check at", in the order the control shows them. */
  const CONDITION_MODES = ['base', 'chosen', 'all'] as const;
  function setConditionMode(mode: string): void {
    if (mode === 'all') setSelection({ conditions: 'all' });
    else if (mode === 'base') setSelection({ conditions: [] });
    else {
      // Choosing starts from the condition the design is sized at, or the first held one when no
      // condition is the nominal, so the list is never empty and the choice holds.
      const first = baseKey ?? conditions[0];
      setSelection({ conditions: first ? [first] : [] });
    }
  }
  const toggleCondition = (key: ConditionKey): void =>
    setSelection({
      conditions: namedList.some((k) => sameCondition(k, key))
        ? namedList.filter((k) => !sameCondition(k, key))
        : [...namedList, key],
    });
  /** The operating axes of this sheet. The selection has the ones that the designer left out, so an
   *  axis added later counts until it is left out in its turn. */
  const sheetAxes = $derived((shownSheet.operatingAxes ?? []).map((a) => a.param));
  const toggleOut = (list: readonly string[], name: string): string[] =>
    list.includes(name) ? list.filter((n) => n !== name) : [...list, name];
  /** This sheet's axes that the selection leaves out, said beside the count. */
  const leftOut = $derived(
    sheetAxes
      .map(addressOf)
      .filter((a) => selection.excludeAxes.includes(a))
      .map((a) => `${a} stays at its design value`),
  );
  /** An operating axis's ends and its design value (`VDD at 1.62 V, 1.8 V (design) and 1.98 V`):
   *  an end typed as a number or as a param the engine does not solve reads that value; any other
   *  end is quoted as typed. */
  const axisEndsText = (param: string): string => {
    const a = (shownSheet.operatingAxes ?? []).find((x) => x.param === param);
    if (!a) return addressOf(param);
    const unit = shownSheet.params.find((p) => p.name === param)?.unit;
    const at = (expr: string): string => {
      const text = String(expr).trim();
      const n = text === '' ? NaN : Number(text);
      const p = shownParam(text);
      const v = Number.isFinite(n) ? n : p && !engineSolved(p) ? p.value : NaN;
      return Number.isFinite(v) ? formatQuantity(v, unit) : text;
    };
    // The design value is a corner too, the one between the ends: named so the values beside the
    // count are the corners it counts.
    const own = shownParam(param);
    const design = result?.values[param] ?? (own && !engineSolved(own) ? own.value : NaN);
    const mid = Number.isFinite(design) ? `, ${formatQuantity(design, unit)} (design)` : '';
    return `${addressOf(param)} at ${at(a.lo)}${mid} and ${at(a.hi)}`;
  };
  /** How many corners the selection asks about on this sheet (cornersOf, through the run). */
  const cornerCount = $derived(asked?.corners.length ?? 0);
  // The control appears once there is a choice to make, and stays visible whenever the selection
  // is not the default one: a saved selection the user cannot see is a setting they cannot undo.
  const showCornerCtl = $derived(
    conditions.length > 1 ||
      sheetAxes.length > 0 ||
      conditionMode !== 'base' ||
      selection.base !== undefined,
  );
</script>

<!-- Shown also when there is no choice to make, so the control never vanishes: with one
     condition loaded, the choices that need more are disabled and say why. -->
{#if showCornerCtl || conditions.length === 1}
  <div class="scorners" data-corners={cornerCount}>
    <span class="glabel" title={CONTROL_HELP.cornerSelection}>Check at</span>
    <span
      class="seg"
      role="group"
      aria-label="Check at"
      title={CONTROL_HELP.cornerSelection}
      data-corner-conditions={conditionMode}
    >
      {#each CONDITION_MODES as m (m)}
        <button
          type="button"
          data-mode={m}
          aria-pressed={conditionMode === m}
          use:disabledWhy={oneCondition && m !== 'base'
            ? { reason: oneCondition, by: cornerWhyId }
            : null}
          onclick={() => setConditionMode(m)}
          >{m === 'base'
            ? 'sizing condition'
            : m === 'chosen'
              ? 'chosen'
              : `all conditions (${conditions.length})`}</button
        >
      {/each}
    </span>
    {#if oneCondition}<span class="why-disabled" id={cornerWhyId} data-corner-why
        >{oneCondition}</span
      >{/if}
    {#if conditionMode === 'chosen'}
      {#each conditionOptions as c (conditionKeyId(c.key))}
        <label class="ckey" class:absent={c.absent} data-corner-condition={condLabel(c.key)}>
          <input type="checkbox" checked={c.on} onchange={() => toggleCondition(c.key)} />{condText(
            c.key,
          )}{#if c.absent}<i>not loaded</i>{/if}
        </label>
      {/each}
    {/if}
    <label class="ckey" title={CONTROL_HELP.cornerBase}>
      sized at
      <select
        data-corner-base
        value={selection.base ? conditionKeyId(selection.base) : ''}
        onchange={(e) => {
          const id = (e.currentTarget as HTMLSelectElement).value;
          setSelection({ base: conditions.find((k) => conditionKeyId(k) === id) });
        }}
      >
        <option value="">nominal{nominalKey ? ` (${condText(nominalKey)})` : ''}</option>
        {#each conditions as k (conditionKeyId(k))}
          <option value={conditionKeyId(k)}>{condText(k)}</option>
        {/each}
        {#if selection.base && !conditions.some((k) => sameCondition(k, selection.base!))}
          <option value={conditionKeyId(selection.base)}
            >{condText(selection.base)} (not loaded)</option
          >
        {/if}
      </select>
    </label>
    {#each sheetAxes as param (param)}
      {@const a = addressOf(param)}
      <label class="ckey" data-corner-axis={a} title={CONTROL_HELP.cornerAxes}>
        <input
          type="checkbox"
          checked={!selection.excludeAxes.includes(a)}
          onchange={() => setSelection({ excludeAxes: toggleOut(selection.excludeAxes, a) })}
        />{axisEndsText(param)}
      </label>
    {/each}
    <span class="scount" data-corner-count
      >{cornerCount} {cornerCount === 1 ? 'corner' : 'corners'}</span
    >
    {#if leftOut.length}
      <span class="scount" data-corner-left-out>{leftOut.join('; ')}</span>
    {/if}
  </div>
{/if}

<style>
  /* ---------- Check at, and the tools beside it */
  .scorners .seg button {
    font-size: var(--row);
  }
  .ckey {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  .ckey select {
    font: var(--t-row);
    font-size: var(--row);
    height: var(--h-field);
  }
  .ckey.absent {
    color: var(--faint);
  }
  .ckey i {
    font-style: normal;
    color: var(--muted);
  }
  .scount {
    font-size: var(--head);
    color: var(--muted);
  }
</style>
