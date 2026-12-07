<script lang="ts">
  // The header's process control and the switch it opens. One click on another process moves
  // the bench there; where a device has several candidates of its polarity in that process and no
  // remembered pick, this popover asks once (see processswitch.ts for the rule).
  import { tick } from 'svelte';
  import type { CharacterizedDevice } from '@gmid/mostab-core';
  import {
    POLARITY_WORD,
    polarityOf,
    refusal,
    spanText,
    type OutsideValue,
    type Plan,
    type Process,
  } from './processswitch';

  interface Props {
    processes: readonly Process[];
    active: Process | undefined;
    /** The switch being asked, or null when the popover is closed. */
    plan: Plan | null;
    /** The typed values outside the target's tables under these picks, with the sheet each is in. */
    outsideUnder: (
      plan: Plan,
      chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
    ) => (OutsideValue & { sheet: string })[];
    /** What the device the bench lands on holds, in words ("tt and ss"), under these picks. */
    conditionsUnder: (
      plan: Plan,
      chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
    ) => string;
    onpick: (to: Process) => void;
    onconfirm: (chosen: Map<string, CharacterizedDevice | undefined>, remember: boolean) => void;
    oncancel: () => void;
  }
  let {
    processes,
    active,
    plan,
    outsideUnder,
    conditionsUnder,
    onpick,
    onconfirm,
    oncancel,
  }: Props = $props();

  // The designer's choice per source device, seeded from the plan's default picks whenever a new
  // plan opens.
  let chosenUid = $state<Record<string, string>>({});
  let remember = $state(true);
  let pop = $state<HTMLElement>();
  let segEl = $state<HTMLElement>();
  $effect(() => {
    if (!plan) return;
    chosenUid = Object.fromEntries(
      plan.rows.map((r) => [r.source.deviceUid, r.pick?.deviceUid ?? '']),
    );
    remember = true;
    void tick().then(() =>
      pop?.querySelector<HTMLElement>('input[type=radio]:checked, [data-switch-confirm]')?.focus(),
    );
  });
  const chosen = $derived(
    new Map(
      (plan?.rows ?? []).map((r) => [
        r.source.deviceUid,
        r.candidates.find((c) => c.deviceUid === chosenUid[r.source.deviceUid]),
      ]),
    ),
  );
  const asked = $derived(plan ? plan.rows.some((r) => r.candidates.length > 1) : false);
  const blocked = $derived(plan ? refusal(plan) : undefined);
  const outside = $derived(plan ? outsideUnder(plan, chosen) : []);

  function cancel(): void {
    oncancel();
    void tick().then(() => segEl?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus());
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      cancel();
    }
  }
  const blocks = (n: number): string => `${n} ${n === 1 ? 'block' : 'blocks'}`;
</script>

<span class="grp" data-process-switch>
  <span class="lab" id="process-label">Process</span>
  <span class="seg" role="group" aria-labelledby="process-label" bind:this={segEl}>
    {#each processes as p (p.key)}
      <button
        type="button"
        aria-pressed={p.key === active?.key}
        data-process={p.label}
        title={p.key === active?.key
          ? `the bench reads ${p.label}'s tables`
          : `move the bench and its sheets to ${p.label}: each device goes to one of the same polarity there`}
        onclick={() => p.key !== active?.key && onpick(p)}>{p.label}</button
      >
    {/each}
  </span>
  {#if plan}
    <div
      class="pop"
      role="dialog"
      aria-modal="false"
      aria-labelledby="switch-title"
      tabindex="-1"
      bind:this={pop}
      onkeydown={onKey}
      data-switch-pop
    >
      <h4 id="switch-title">Switch the bench to {plan.to.label}</h4>
      <div class="note">
        Each bound device moves to a device of the same polarity. Typed values stay as they are.
      </div>
      <table class="map">
        <tbody>
          {#each plan.rows as r (r.source.deviceUid)}
            {@const word = POLARITY_WORD[polarityOf(r.source)]}
            <tr data-switch-row={r.source.device}>
              <td class="pol">{polarityOf(r.source) === 'unknown' ? '?' : word}</td>
              <td>
                <div>
                  <span class="v">{r.source.device}</span> →
                  {#if r.candidates.length > 1}
                    <b>pick one</b>
                  {:else if r.pick}
                    <span class="v">{r.pick.device}</span>
                  {:else}
                    <b>nothing</b>
                  {/if}
                  <span class="note"
                    >· {r.candidates.length === 1
                      ? `the only ${word} in ${plan.to.label}`
                      : r.candidates.length
                        ? `${r.candidates.length} in ${plan.to.label}`
                        : `${plan.to.label} holds none, so ${r.active ? 'it cannot move' : 'its blocks are left unbound'}`}{r.active
                      ? ' · the active device, which blocks without their own device follow'
                      : ''}{r.slots.length
                      ? ` · ${blocks(r.slots.length)}: ${r.slots.map((s) => s.block).join(', ')}`
                      : ''}</span
                  >
                </div>
                {#if r.candidates.length > 1}
                  {#each r.candidates as c (c.deviceUid)}
                    <label class="opt">
                      <input
                        type="radio"
                        name={`pick-${r.source.deviceUid}`}
                        value={c.deviceUid}
                        checked={chosenUid[r.source.deviceUid] === c.deviceUid}
                        onchange={() => (chosenUid[r.source.deviceUid] = c.deviceUid)}
                        data-switch-option={c.device}
                      /><span class="v">{c.device}</span><span class="note"
                        >{c.keys.length} {c.keys.length === 1 ? 'condition' : 'conditions'}</span
                      >
                    </label>
                  {/each}
                {/if}
              </td>
            </tr>
          {/each}
          {#if plan.stays.length}
            <tr>
              <td class="pol">Stays</td>
              <td data-switch-stays
                >{plan.stays.map((s) => `${s.slot.block} (${s.on})`).join(', ')}</td
              >
            </tr>
          {/if}
          <tr>
            <td class="pol">Values</td>
            <td data-switch-values>
              {#if outside.length}
                <span class="g near">!</span>
                {outside.length === 1
                  ? 'one typed value lies'
                  : `${outside.length} typed values lie`}
                outside the tables that would read {outside.length === 1 ? 'it' : 'them'}:
                {#each outside as o, i (`${o.sheet}|${o.param}`)}{i ? '; ' : ''}<span class="v"
                    >{o.param}</span
                  >
                  in {o.sheet} ({o.device}: {spanText(o)}){/each}. They are kept, and what reads
                them is withheld.
              {:else}
                <span class="g ok">✓</span> every typed value lies inside the chosen tables
              {/if}
            </td>
          </tr>
          <tr>
            <td class="pol">Corners</td>
            <td data-switch-conditions>{conditionsUnder(plan, chosen)}</td>
          </tr>
        </tbody>
      </table>
      {#if blocked}
        <p class="rng bad" data-switch-blocked>{blocked}</p>
      {/if}
      <div class="foot">
        {#if asked}
          <label class="opt"
            ><input type="checkbox" bind:checked={remember} data-switch-remember />Remember for {plan
              .from.label} → {plan.to.label}</label
          >
        {/if}
        <span class="sp"></span>
        <button type="button" class="btn quiet" onclick={cancel}>Cancel</button>
        <button
          type="button"
          class="btn primary"
          disabled={!!blocked}
          data-switch-confirm
          onclick={() => onconfirm(new Map(chosen), asked && remember)}>Switch</button
        >
      </div>
    </div>
  {/if}
</span>

<style>
  .grp {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
  .lab {
    font-size: 0.6875rem;
    color: var(--faint);
    font-weight: 600;
    margin-right: var(--s-0);
  }
  .pop {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 0;
    z-index: 20;
    width: min(37.5rem, calc(100vw - 1.5rem));
    box-sizing: border-box;
    border: 1px solid var(--rule);
    border-radius: 8px;
    background: var(--bg);
    box-shadow:
      0 2px 4px var(--shadow),
      0 12px 32px var(--shadow);
    padding: var(--s-3) 0.875rem;
    font: var(--t-row);
    line-height: 1.1875rem;
    color: var(--ink);
  }
  .pop h4 {
    margin: 0 0 var(--s-0);
    font-size: 0.875rem;
  }
  .note {
    font-size: 0.8125rem;
    color: var(--muted);
  }
  .map {
    border-collapse: collapse;
    width: 100%;
    margin: var(--s-2) 0;
  }
  .map td {
    padding: 0.375rem var(--s-2) 0.375rem 0;
    border-top: 1px solid var(--rule);
    vertical-align: top;
  }
  .map td.pol {
    font-weight: 600;
    color: var(--muted);
    font-size: 0.75rem;
    width: 3.25rem;
  }
  .opt {
    display: flex;
    gap: var(--s-2);
    align-items: baseline;
    padding: var(--s-0) 0;
  }
  .opt input {
    accent-color: var(--accent);
    margin: 0;
  }
  .foot {
    display: flex;
    gap: var(--s-2);
    align-items: center;
    flex-wrap: wrap;
    margin-top: var(--s-2);
  }
  .sp {
    flex: 1;
  }
  .rng.bad {
    margin: 0;
  }
</style>
