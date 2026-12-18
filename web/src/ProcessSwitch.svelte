<script lang="ts">
  // The header's process control and the switch it opens. One click on another process moves
  // the bench there; where a device has several candidates of its polarity in that process and no
  // remembered pick, this popover asks once. It asks the same of a text value of a condition, such
  // as a corner name, that the process entered does not name (see processswitch.ts for the rule).
  import { tick } from 'svelte';
  import { disabledWhy } from './disabled';
  import { axisSpan, formatQuantity, type CharacterizedDevice } from '@gmid/mostab-core';
  import {
    activeTarget,
    conditionAsks,
    conditionPickKey,
    parseConditionPick,
    POLARITY_WORD,
    polarityOf,
    refusal,
    spanText,
    type OutsideValue,
    type Picks,
    type Plan,
    type Process,
    UNDECLARED,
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
      conditions: Picks,
    ) => (OutsideValue & { sheet: string })[];
    /** What the device the bench lands on holds, in words ("tt and ss"), under these picks, and
     *  which of the bench's conditions have no match there. */
    conditionsUnder: (
      plan: Plan,
      chosen: ReadonlyMap<string, CharacterizedDevice | undefined>,
      conditions: Picks,
    ) => string;
    onpick: (to: Process) => void;
    onconfirm: (
      chosen: Map<string, CharacterizedDevice | undefined>,
      conditions: Picks,
      remember: boolean,
    ) => void;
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

  // The designer's picks over the plan's defaults, cleared before a new plan first renders so a
  // stale or empty pick never shows for a frame.
  let chosenUid = $state<Record<string, string>>({});
  /** The designer's condition picks: a `conditionPickKey` → the value it matches, `''` for no
   *  match. A value the designer has not answered is absent, so nothing is matched by default. */
  let condPicks = $state<Record<string, string>>({});
  let remember = $state(true);
  let grp = $state<HTMLElement>();
  let pop = $state<HTMLElement>();
  let segEl = $state<HTMLElement>();
  $effect.pre(() => {
    if (!plan) return;
    chosenUid = {};
    condPicks = Object.fromEntries(
      Object.entries(plan.remembered).filter(([k]) => parseConditionPick(k) !== undefined),
    );
    remember = true;
  });
  $effect(() => {
    if (!plan) return;
    void tick().then(() =>
      (
        pop?.querySelector<HTMLElement>(
          'input[type=radio]:checked, [data-switch-confirm]:enabled',
        ) ?? pop
      )?.focus(),
    );
  });
  const chosen = $derived(
    new Map(
      (plan?.rows ?? []).map((r) => {
        const uid = chosenUid[r.source.deviceUid] ?? r.pick?.deviceUid;
        return [r.source.deviceUid, r.candidates.find((c) => c.deviceUid === uid)];
      }),
    ),
  );
  /** The text values of the bench's conditions that the device the bench moves to does not name. */
  const condAsks = $derived(plan ? conditionAsks(plan.keys, activeTarget(plan, chosen)) : []);
  const unanswered = $derived(
    condAsks.filter((a) => !(conditionPickKey(a.dimension, a.value) in condPicks)),
  );
  const asked = $derived(
    plan ? plan.rows.some((r) => r.candidates.length > 1) || condAsks.length > 0 : false,
  );
  const blocked = $derived(
    !plan
      ? undefined
      : (refusal(plan) ??
          (unanswered.length
            ? `Pick a match for ${unanswered.map((a) => `${a.dimension} ${a.value}`).join(', ')}, or no match.`
            : undefined)),
  );
  /** The id of the line that says why Switch cannot be used, which is the button's reason. */
  const switchUid = $props.id();
  const blockedId = `switch-blocked-${switchUid}`;
  const outside = $derived(plan ? outsideUnder(plan, chosen, condPicks) : []);

  const focusActive = (): void =>
    void tick().then(() => segEl?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus());
  function cancel(refocus = true): void {
    oncancel();
    if (refocus) focusActive();
  }
  function confirm(): void {
    onconfirm(new Map(chosen), { ...condPicks }, asked && remember);
    focusActive();
  }
  // Escape closes the popover from anywhere, and a press outside it is a cancel.
  function onWindowKey(e: KeyboardEvent): void {
    if (plan && e.key === 'Escape') {
      e.stopPropagation();
      cancel();
    }
  }
  function onWindowDown(e: PointerEvent): void {
    if (plan && grp && !grp.contains(e.target as Node)) cancel(false);
  }
  /** What a candidate's table holds, as the design shows it: its length and drain-voltage spans. */
  function holds(f: CharacterizedDevice): string {
    const t = f.nominal ?? f.conditions[0];
    if (!t) return '';
    const span = (axis: string, word: string, unit: string): string => {
      const s = axisSpan(t, axis);
      return s ? `${word} ${formatQuantity(s[0], unit)} to ${formatQuantity(s[1], unit)}` : '';
    };
    return [span('l', 'L', 'm'), span('vds', 'vds', 'V')].filter(Boolean).join(' · ');
  }
  const blocks = (n: number): string => `${n} ${n === 1 ? 'block' : 'blocks'}`;
</script>

<svelte:window onkeydown={onWindowKey} onpointerdown={onWindowDown} />

<span class="grp" data-process-switch bind:this={grp}>
  <span class="lab" id="process-label">Process</span>
  {#if processes.length === 1 && processes[0].label === UNDECLARED}
    <!-- One bench of tables that declare no process: a status, with nothing to switch to. -->
    <span class="status" data-process={UNDECLARED}>{UNDECLARED}</span>
  {:else}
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
  {/if}
  {#if plan}
    <div
      class="pop"
      role="dialog"
      aria-modal="false"
      aria-labelledby="switch-title"
      tabindex="-1"
      bind:this={pop}
      data-switch-pop
    >
      <h4 id="switch-title">Switch the bench to {plan.to.label}</h4>
      <div class="note">
        Each bound device moves to a device of the same polarity, at the same condition. Typed
        values stay as they are.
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
                        checked={chosen.get(r.source.deviceUid)?.deviceUid === c.deviceUid}
                        onchange={() => (chosenUid[r.source.deviceUid] = c.deviceUid)}
                        data-switch-option={c.device}
                      /><span class="v">{c.device}</span><span class="note"
                        >{holds(c)} · {c.keys.length}
                        {c.keys.length === 1 ? 'condition' : 'conditions'}</span
                      >
                    </label>
                  {/each}
                {/if}
              </td>
            </tr>
          {/each}
          {#each condAsks as a (conditionPickKey(a.dimension, a.value))}
            {@const k = conditionPickKey(a.dimension, a.value)}
            <tr data-switch-condition={a.value}>
              <td class="pol">{a.dimension}</td>
              <td>
                <div>
                  <span class="v">{a.value}</span> →
                  {#if k in condPicks}
                    <span class="v">{condPicks[k] || 'no match'}</span>
                  {:else}
                    <b>pick one</b>
                  {/if}
                  <span class="note">· {plan.to.label} names no {a.dimension} {a.value}</span>
                </div>
                {#each [...a.options, ''] as o (o)}
                  <label class="opt">
                    <input
                      type="radio"
                      name={`cond-${k}`}
                      value={o}
                      checked={condPicks[k] === o}
                      onchange={() => (condPicks[k] = o)}
                      data-switch-match={o || 'none'}
                    /><span class={o ? 'v' : 'note'}
                      >{o || `no match: the conditions with ${a.value} leave the selection`}</span
                    >
                  </label>
                {/each}
              </td>
            </tr>
          {/each}
          {#if plan.stays.length}
            <tr>
              <td class="pol">Stays</td>
              <td data-switch-stays
                >{plan.stays.map((s) => `${s.slot.block} (on ${s.on})`).join(', ')}: the sheet warns
                that the design mixes processes</td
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
                <span class="g ok">✓</span> no length or bias voltage typed as a param lies outside the
                chosen tables; a value read through an expression is checked when the sheet runs
              {/if}
            </td>
          </tr>
          <tr>
            <td class="pol">Corners</td>
            <td data-switch-conditions>{conditionsUnder(plan, chosen, condPicks)}</td>
          </tr>
        </tbody>
      </table>
      {#if blocked}
        <p class="rng bad" id={blockedId} data-switch-blocked>{blocked}</p>
      {/if}
      <div class="foot">
        {#if asked}
          <label class="opt"
            ><input type="checkbox" bind:checked={remember} data-switch-remember />Remember for {plan
              .from.label} → {plan.to.label}</label
          >
        {/if}
        <span class="sp"></span>
        <button type="button" class="btn quiet" onclick={() => cancel()}>Cancel</button>
        <button
          type="button"
          class="btn primary"
          use:disabledWhy={{ reason: blocked, by: blockedId }}
          data-switch-confirm
          onclick={confirm}>Switch</button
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
  .status {
    font: var(--t-row);
    color: var(--muted);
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
  } /* On a phone the switch sits after Load in the header, so its panel opens across the window
     rather than from the switch, and never past the right edge. */
  @media (max-width: 600px) {
    .pop {
      position: fixed;
      left: 0.75rem;
      right: 0.75rem;
      top: 4.5rem; /* under the two-line header */
      width: auto;
      max-height: calc(100dvh - 5.5rem);
      overflow: auto;
    }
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
