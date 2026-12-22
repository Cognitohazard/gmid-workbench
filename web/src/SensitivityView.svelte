<script lang="ts">
  // Sensitivity, one knob per row: each decision the sheet leaves to the designer against each
  // requirement. A cell is the percent change of the requirement's checked quantity for a 1 % larger
  // knob, taken by central difference. The limiting requirement's column also gives its margin
  // change for the +1 % step, and the rows are ranked by how far a step moves that margin. A cell of
  // 0.00 is shown faint rather than left empty, so a knob that does nothing visibly does nothing; a
  // cell with no number opens its reason on a click. The Probe column chooses which
  // knobs are probed: an unticked knob keeps its row, faint, and is left out of the next probe.
  import {
    RANGE_END_SEP,
    displayConversion,
    formatAxisTicks,
    isPureNumberUnit,
    plainNumber,
    shownUnit,
    type SheetSensitivity,
    type SheetVar,
  } from '@gmid/mostab-core';
  import { CONTROL_HELP } from './help';
  import { fieldText } from './eng';
  import { isRatioZero, signedRatio } from './labels';
  import Why from './Why.svelte';

  let {
    rows,
    focus,
    params,
    checkText,
    knobText,
    checkUnit,
    whyText,
    at,
    knobs,
    unprobed,
    busy,
    onProbe,
  }: {
    rows: SheetSensitivity[];
    /** Every knob the sheet leaves to the designer, probed or not, in the sheet's order. */
    knobs: readonly string[];
    /** The knobs unticked in the Probe column. */
    unprobed: ReadonlySet<string>;
    /** Whether the ticks are held: a probe is being taken, or none can be taken now. */
    busy: boolean;
    /** Tick or untick a knob. */
    onProbe: (name: string, on: boolean) => void;
    /** The check the knobs are ranked against: the one that limits the design. */
    focus: { id: string; marginPct: number };
    /** The sheet's params, for each knob's unit. */
    params: readonly SheetVar[];
    /** A check id in words. */
    checkText: (id: string) => string;
    /** A knob in words. */
    knobText: (name: string) => string;
    /** The unit a check's sides are in, as a reader writes it ('' for a pure number). */
    checkUnit: (id: string) => string;
    /** A reason a knob could not be probed, in the sheet's words. */
    whyText: (why: string) => string;
    /** The condition the design was probed at. */
    at: string;
  } = $props();

  const paramOf = (name: string): SheetVar | undefined => params.find((p) => p.name === name);
  /** A knob's unit beside its name, as a field's label carries it: the display unit where it has
   *  one. */
  const unitOf = (name: string): string => {
    const p = paramOf(name);
    return shownUnit(p?.unit, p?.displayUnit);
  };
  /** A knob's value as its field shows it: the prefix only, the unit beside the knob's name. */
  const knobValue = (name: string, v: number): string => {
    const p = paramOf(name);
    return fieldText(v, p?.unit, p?.displayUnit);
  };
  /** A knob's step in the same unit: a difference, so in a display unit that is not a scale (dB)
   *  it is the difference the step makes there, not the step converted as a value. */
  /** A number with its prefix set off by a space, as every value reads ("20 m", not "20m"). */
  const spaced = (t: string): string =>
    t.replace(/^([-−]?[\d.]+(?:e[+-]?\d+)?)([fpnµmkMGT])$/, '$1 $2');
  const knobStep = (name: string, v: number, step: number): string => {
    const p = paramOf(name);
    const c = displayConversion(p?.unit, p?.displayUnit);
    if (!c) return spaced(fieldText(step, p?.unit));
    const d = c.to(v + step) - c.to(v);
    return Number.isFinite(d) ? plainNumber(d, 3) : '';
  };

  /** The requirement columns: the limiting check first, then every other top-level requirement
   *  and advisory check in the sheet's order. */
  const columns = $derived.by((): string[] => {
    const all = rows.find((r) => r.checks.length)?.checks ?? [];
    const own = all
      .filter(
        (c) =>
          !c.id.includes('.') &&
          !c.id.includes(RANGE_END_SEP) &&
          (c.kind === 'spec' || c.kind === 'advisory'),
      )
      .map((c) => c.id);
    return [focus.id, ...own.filter((id) => id !== focus.id)];
  });

  /** The probed knobs, ranked by how far one step up moves the limiting check's margin (the
   *  column the table shows; a step down where no step up could be taken); the knobs that could not
   *  be probed follow, with the reason. */
  const ranked = $derived.by(() => {
    const reach = (v: number): number => (Number.isFinite(v) ? Math.abs(v) : 0);
    const probed: { row: SheetSensitivity; plus: number; minus: number; mag: number }[] = [];
    const blocked: { row: SheetSensitivity; why: string }[] = [];
    for (const row of rows) {
      const c = row.checks.find((x) => x.id === focus.id);
      if (c && (Number.isFinite(c.deltaPlus) || Number.isFinite(c.deltaMinus)))
        probed.push({
          row,
          plus: c.deltaPlus,
          minus: c.deltaMinus,
          mag: Number.isFinite(c.deltaPlus) ? Math.abs(c.deltaPlus) : reach(c.deltaMinus),
        });
      else
        blocked.push({
          row,
          why: whyText(
            row.error ??
              `${checkText(focus.id)} gives no margin when ${knobText(row.param)} changes.`,
          ),
        });
    }
    probed.sort((a, b) => b.mag - a.mag);
    // The knobs the readout has no row for, listed last: not probed where unticked, else being
    // probed (a knob just ticked, while the readout is taken again).
    const left = knobs.filter((n) => !rows.some((r) => r.param === n));
    return { probed, blocked, left };
  });

  function cell(row: SheetSensitivity, id: string): { text: string; zero: boolean; why: string } {
    const c = row.checks.find((x) => x.id === id);
    if (c?.relPerPct !== undefined)
      return {
        text: signedRatio(c.relPerPct),
        zero: isRatioZero(c.relPerPct),
        why: `${checkText(id)} moves ${signedRatio(c.relPerPct)}\u00a0% for 1\u00a0% of ${knobText(row.param)}.`,
      };
    return { text: '', zero: false, why: c?.why ?? row.error ?? 'no slope was taken' };
  }
  /** Why the step-up margin is missing: the knob's own reason, or that only a step down was
   *  taken (a knob at its upper bound). A step that was taken needs no note; the knob's own
   *  reason already opens from its name. */
  const stepWhy = (row: SheetSensitivity, plus: number): string =>
    Number.isFinite(plus) ? '' : (row.error ?? 'at its upper bound: only a step down was taken');

  /** The margin change for one step up of each probed knob, with its sign, in the check's own unit
   *  (named in the column's head): three significant figures, and one prefix for the whole column,
   *  the prefix of its largest value (formatAxisTicks), so the column reads one way. A change that
   *  reads as zero in that prefix is written 0.00, with no sign. A pure number takes no prefix. */
  const marginTexts = $derived.by((): Map<string, string> => {
    const vals = ranked.probed.map((k) => k.plus);
    const texts = isPureNumberUnit(marginUnit)
      ? vals.map((v) => (Number.isFinite(v) ? plainNumber(Math.abs(v), 3) : null))
      : formatAxisTicks(vals.map(Math.abs), 3, true);
    return new Map(
      ranked.probed.map((k, i) => {
        const t = texts[i];
        const text =
          t === null ? '' : vals[i] === 0 || t === '0' ? '0.00' : `${vals[i] > 0 ? '+' : '−'}${t}`;
        return [k.row.param, text];
      }),
    );
  });
  const marginUnit = $derived(checkUnit(focus.id));

  /** Which way to turn the knob to give the limit more room. */
  const helps = (plus: number, minus: number): string =>
    Number.isFinite(plus) && plus > 0 && !(Number.isFinite(minus) && minus > plus)
      ? '↑ raise'
      : Number.isFinite(minus) && minus > 0
        ? '↓ lower'
        : '—';
</script>

{#snippet probe(name: string)}
  <td class="l probe"
    ><input
      type="checkbox"
      checked={!unprobed.has(name)}
      disabled={busy}
      aria-label="probe {knobText(name)}"
      data-probe={name}
      onchange={(e) => onProbe(name, e.currentTarget.checked)}
    /></td
  >
{/snippet}

<div class="sens" class:failing={focus.marginPct < 0} data-sensitivity-view>
  <span class="glabel" title={CONTROL_HELP.sensitivity}
    >Sensitivity{#if at}&nbsp;at {at}{/if}</span
  >
  <p class="cap">
    Percent change of each checked quantity for a 1&nbsp;% larger value of each choice. The limiting
    requirement,
    <b>{checkText(focus.id)}</b>, also gives its margin change for that step; rows are ranked by it.
    Untick a choice to leave it out of the probe.
  </p>
  <div class="scroll">
    <table>
      <thead>
        <tr>
          <th class="l probe" title="Which choices are probed">Probe</th>
          <th class="l">Choice</th>
          <th>Value</th>
          <th>Step</th>
          {#each columns as id, i (id)}
            <th class:lim={i === 0} title={checkText(id)}
              >{checkText(id)}{i === 0 ? ', %/%' : ''}</th
            >
            {#if i === 0}<th class="lim" data-margin-head
                >margin{marginUnit ? ` (${marginUnit})` : ''}, +1&nbsp;%</th
              >{/if}
          {/each}
          <th class="l helps">Helps the limit</th>
        </tr>
      </thead>
      <tbody>
        {#each ranked.probed as k (k.row.param)}
          <tr data-knob={k.row.param}>
            {@render probe(k.row.param)}
            <td class="l"
              >{knobText(k.row.param)}{#if unitOf(k.row.param)}&nbsp;<span class="u"
                  >{unitOf(k.row.param)}</span
                >{/if}{#if k.row.error}<Why
                  text={k.row.error}
                  about="{knobText(k.row.param)} has a note"
                />{/if}</td
            >
            <td data-value>{knobValue(k.row.param, k.row.value)}</td>
            <td data-step>{knobStep(k.row.param, k.row.value, k.row.step)}</td>
            {#each columns as id, i (id)}
              {@const c = cell(k.row, id)}
              {#if c.text}
                <td class:lim={i === 0} class:zero={c.zero} title={c.why}>{c.text}</td>
              {:else}
                <td class:lim={i === 0} class="none" data-empty-cell
                  ><Why
                    text={c.why}
                    about="is {checkText(id)} empty for {knobText(k.row.param)}"
                  /></td
                >
              {/if}
              {#if i === 0}
                {@const stepNote = stepWhy(k.row, k.plus)}
                <td
                  class="lim"
                  class:up={k.plus > 0}
                  class:dn={k.plus < 0}
                  data-margin-step={Number.isFinite(k.plus) ? Math.abs(k.plus) : ''}
                  >{marginTexts.get(k.row.param)}{#if stepNote}<Why
                      text={stepNote}
                      about="is margin missing for {knobText(k.row.param)}"
                    />{/if}</td
                >
              {/if}
            {/each}
            <td class="l helps" data-helps>{helps(k.plus, k.minus)}</td>
          </tr>
        {/each}
        {#each ranked.blocked as b (b.row.param)}
          <tr class="blocked" data-knob={b.row.param}>
            {@render probe(b.row.param)}
            <td class="l">{knobText(b.row.param)}</td>
            <td colspan={columns.length + 4} class="l why">{b.why}</td>
          </tr>
        {/each}
        {#each ranked.left as name (name)}
          {@const off = unprobed.has(name)}
          <tr class="blocked off" data-knob={name} data-unprobed={off ? '' : undefined}>
            {@render probe(name)}
            <td class="l">{knobText(name)}</td>
            <td colspan={columns.length + 4} class="l why">{off ? 'not probed' : 'probing…'}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if !ranked.probed.length && !ranked.blocked.length && !ranked.left.length}
    <p class="cap">This sheet has no free design choice to probe.</p>
  {/if}
</div>

<style>
  .sens {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.25rem 0.45rem;
    border: 1px solid var(--rule);
    border-radius: 4px;
    min-width: 0;
  }
  .u {
    color: var(--faint);
  }
  .glabel {
    font-size: calc(0.75rem * var(--text-scale));
    font-weight: 600;
    color: var(--muted);
  }
  .cap {
    margin: 0;
    font-size: calc(0.76rem * var(--text-scale));
    color: var(--muted);
  }
  /* The table scrolls sideways inside the card where it is wider, with its scrollbar shown. */
  .scroll {
    overflow-x: auto;
    max-width: 100%;
    scrollbar-gutter: stable;
    padding-bottom: 0.2rem;
  }
  table {
    border-collapse: collapse;
    font-size: calc(0.78rem * var(--text-scale));
  }
  th {
    font-size: calc(0.72rem * var(--text-scale));
    font-weight: 600;
    color: var(--muted);
    text-align: right;
    padding: 0.15rem 0 0.15rem 0.7rem;
    border-bottom: 1px solid var(--ink);
    white-space: nowrap;
  }
  td {
    font-family: var(--mono);
    text-align: right;
    padding: 0.1rem 0 0.1rem 0.7rem;
    border-bottom: 1px solid var(--rule);
    white-space: nowrap;
  }
  .l {
    text-align: left;
    padding-left: 0;
    font-family: var(--sans);
  }
  th.l + th,
  td.l + td {
    padding-left: 0.9rem;
  }
  /* The limiting requirement's columns: tinted as failing where it fails, else as a plain mark. */
  .lim {
    background: var(--tint);
  }
  .failing .lim {
    background: var(--fail-tint);
  }
  th.lim {
    color: var(--ink);
  }
  .zero {
    color: var(--faint);
  }
  .up {
    color: var(--ok);
  }
  .dn {
    color: var(--fail);
  }
  /* Helps the limit closes the row, after the requirement columns. */
  .helps {
    padding-left: 0.9rem;
  }
  /* The Probe column: the tick, before the knob's name. */
  .probe {
    width: 1.5rem;
    padding-right: 0.3rem;
  }
  .probe input {
    margin: 0;
    accent-color: var(--accent);
  }
  th.probe + th,
  td.probe + td {
    padding-left: 0;
  }
  /* A knob left out of the probe: its row stays, faint, so it can be ticked again. */
  .off td:not(.probe) {
    color: var(--faint);
  }
  .blocked .why {
    color: var(--muted);
    white-space: normal;
  }
</style>
