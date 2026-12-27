<script lang="ts">
  // The fields of the Viewer: the operating point and the size of one transistor, what follows from
  // them, and its noise and matching. The numbers come from sizing.svelte.ts. A transistor of a sheet has
  // the numbers of the sheet. It has a field for each choice of the designer, and each other value says
  // what sets it.
  import {
    addressOf,
    feasibleText,
    formatQuantity,
    lengthText,
    paramLabelOf,
  } from '@gmid/mostab-core';
  import { tick } from 'svelte';
  import { limitsOf, spokenRange } from './choicerange';
  import { GM_ID, LENGTH_AXIS, SWEEP_AXIS } from './dashboard';
  import ErrorMark from './ErrorMark.svelte';
  import ErrorReason from './ErrorReason.svelte';
  import FeasibleBar from './FeasibleBar.svelte';
  import FileField from './FileField.svelte';
  import FileMessage from './FileMessage.svelte';
  import FingerField from './FingerField.svelte';
  import Help from './Help.svelte';
  import ReaderMark from './ReaderMark.svelte';
  import LimitName from './LimitName.svelte';
  import { fieldMark, fieldText, unitBeside } from './eng';
  import { typeset } from './errortext';
  import { copyText } from './export';
  import { flowsText, markOf, noValueWords } from './filerows';
  import { CONTROL_HELP } from './help';
  import { axisUnit, markNames, qLabel, qPlain, unavailableNames } from './labels';
  import type { ViewedPoint } from './sheetviewer.svelte';
  import {
    ABETA_UNIT,
    AVTH_UNIT,
    BIND_UNIT,
    bindText,
    COEF_WORDS,
    reasonOf,
    understood,
    understoodBind,
    type BindKey,
    type Sizing,
  } from './sizing.svelte';
  import { waitingText } from './sumlist';

  let { sizing, point }: { sizing: Sizing; point: ViewedPoint } = $props();

  /** What an empty field shows: an example with its prefix, where the prefix is the usual form. */
  const EXAMPLE: Record<BindKey, string> = {
    gm_id: 'e.g. 15',
    ft: 'e.g. 5 G',
    gm_gds: 'e.g. 50',
    id: 'e.g. 100 µ',
    gm: 'e.g. 1 m',
    W: 'e.g. 10 µ',
  };
  /** The plain name that a screen reader reads for each quantity. */
  const NAME: Record<BindKey, string> = {
    gm_id: 'gm/ID',
    ft: 'fT',
    gm_gds: 'gm/gds',
    id: 'ID',
    gm: 'gm',
    W: 'W',
  };

  const r = $derived(sizing.result);
  const names = $derived(unavailableNames(sizing.head));
  const marked = (text: string, axis?: string): string =>
    markNames(text, axis ? [axis] : names.quantities, axis ? [] : names.columns);
  const hasLength = $derived(Number.isFinite(sizing.L));
  const hasVdsat = $derived(sizing.head.grid.quantities.has('vdsat'));
  const avthReason = $derived(reasonOf(sizing.avth, AVTH_UNIT));
  const abetaReason = $derived(reasonOf(sizing.abeta, ABETA_UNIT));
  const fcoReason = $derived(reasonOf(sizing.fco, 'Hz'));
  const bandReason = $derived(reasonOf(sizing.flo, 'Hz') ?? reasonOf(sizing.fhi, 'Hz'));
  let copied = $state(false);

  // ── A transistor of a sheet.
  const sheet = $derived(point.now?.sheet);
  const entry = $derived(point.now?.transistor);
  /** The quantity beside the length that the sheet states, such as gm/ID or V*. */
  const stated = $derived(entry?.row.setBy.map((s) => s.quantity) ?? []);
  const isOf = (q: string): boolean => ['vstar', 'ft'].includes(q) && stated.includes(q);
  const pointRows = $derived([
    ...stated.filter(isOf),
    GM_ID,
    LENGTH_AXIS,
    ...Object.keys(point.bias ?? {}),
  ]);
  const followRows = $derived(
    [SWEEP_AXIS, ...(hasVdsat ? ['vdsat'] : []), 'gm', 'ft', 'gm_gds', 'id_w'].filter(
      (q) => !isOf(q),
    ),
  );
  const OF_SHEET: Record<string, string> = { l: 'm', vdsat: 'V', id_w: 'A/m', vstar: 'V' };
  const unitOf = (q: string): string => OF_SHEET[q] ?? BIND_UNIT[q as BindKey] ?? axisUnit(q);
  /** The number of a value. While the sheet is calculated, what follows from the point is read from the
   *  table at the new point. */
  const numberOf = (q: string): number | undefined => {
    const follows = q === 'W' || followRows.includes(q);
    if (point.isPending && follows) return sizing.valueOf(q);
    return point.numberOf(q) ?? (follows ? sizing.valueOf(q) : undefined);
  };
  let root = $state<HTMLElement>();
  /** A typed equation takes the field away. What stands in its place then has the focus. */
  async function keepFocus(q: string): Promise<void> {
    await tick();
    if (document.activeElement === document.body)
      root?.querySelector<HTMLElement>(`[data-of="${q}"] button.set`)?.focus();
  }
  const isChosen = (q: string): boolean => point.valueOf(q).field !== undefined;
</script>

<!-- What is said about one value, under its row. -->
{#snippet note(html: string, at: string)}
  <!-- Escaped text with its quantity names typeset. -->
  <p class="said" data-note={at}>{@html html}</p>
{/snippet}
{#snippet notesAt(place: Parameters<Sizing['notesAt']>[0])}
  {#each sizing.notesAt(place) as w (w.text)}
    {#if w.said}<p class="said" data-note={place}><ReaderMark said={w.said} /></p>
    {:else}{@render note(marked(w.text), place)}{/if}
  {/each}
{/snippet}

<!-- One of the six quantities that can be typed: typed, worked out by the tool (sunk with no edge, and
     read-only while a pair is in force), open for typing, or red with the reason: not a number, or
     a value that this length does not reach. -->
{#snippet bindField(k: BindKey)}
  {@const st = sizing.stateOf(k)}
  {@const v = sizing.valueOf(k)}
  {@const mark = st === 'solved' ? sizing.markOf(k, v, qLabel(k), BIND_UNIT[k]) : undefined}
  {@const missing = sizing.missingOf(k)}
  {@const solved = st === 'solved' && v !== undefined ? bindText(k, v) : ''}
  <div class="row" data-bind={k} data-state={st}>
    <label for="sz-{k}"
      >{@html qLabel(k)}{#if k === 'W' && r}{@render verdict()}{/if}</label
    >
    <span class="fld" class:solved={st === 'solved'} class:bad={st === 'bad'}>
      {#if st === 'solved'}
        <input
          id="sz-{k}"
          class:own={k === 'W'}
          value={solved}
          placeholder="—"
          readonly
          title={v === undefined && missing
            ? `${missing}: this table gives no value for it`
            : 'The tool works this out. To type here, release one of the two values you set.'}
        />
      {:else}
        <input
          id="sz-{k}"
          bind:value={sizing.bind[k]}
          placeholder={EXAMPLE[k]}
          spellcheck="false"
          onchange={() => (sizing.bind[k] = understoodBind(k, sizing.bind[k]))}
        />
      {/if}
      <ErrorMark {mark} about={NAME[k]} />
    </span>
    <span class="u">{unitBeside(solved, BIND_UNIT[k])}</span>
    {#if st === 'typed' || st === 'bad'}
      <button
        class="btn quiet rel"
        onclick={() => (sizing.bind[k] = '')}
        aria-label="release {NAME[k]}"
        title="release this value">×</button
      >
    {/if}
  </div>
  <ErrorReason {mark} />
  {#if sizing.outside?.key === k}
    <p class="said bad" role="alert" data-outside>{@html sizing.outside.html}</p>
    {@render fix()}
  {:else if st === 'bad'}
    <p class="said bad" role="alert">{reasonOf(sizing.bind[k], BIND_UNIT[k])}</p>
  {/if}
{/snippet}

<!-- The lengths at which the typed pair has a size. -->
{#snippet fix()}
  {#if sizing.fix}<p class="said quiet" data-fix>{@html sizing.fix}</p>{/if}
{/snippet}

<!-- Whether the size can be built from this table: its mark stands at W, and the reason under it. -->
{#snippet verdict()}
  {#if r}
    {@const state = !r.feasible ? 'above' : r.tooNarrow ? 'narrow' : 'ok'}
    <span
      class="g {state === 'ok' ? 'ok' : state === 'narrow' ? 'near' : 'fail'}"
      data-size={state}
      role="img"
      aria-label={state === 'ok'
        ? 'this size is inside the table'
        : state === 'narrow'
          ? 'narrower than the table’s smallest width'
          : 'gm/ID is above the table’s ceiling'}
      >{state === 'ok' ? '✓' : state === 'narrow' ? '!' : '✗'}</span
    >
  {/if}
{/snippet}

<!-- A quantity that only the tool works out: always read-only. -->
{#snippet outField(label: string, unit: string, v: number | undefined, key: string)}
  {@const mark = sizing.markOf(key, v, label, unit)}
  {@const text = v === undefined ? '' : fieldText(v, unit)}
  <div class="row" data-out={key}>
    <label for="sz-out-{key}">{@html label}</label>
    <span class="fld solved">
      <input id="sz-out-{key}" value={text} placeholder="—" readonly />
      <ErrorMark {mark} about={key} />
    </span>
    <span class="u">{unitBeside(text, unit)}</span>
  </div>
  <ErrorReason {mark} />
{/snippet}

<!-- A number of the noise or the matching with its table error. One with no unit is a share, written
     in percent. -->
{#snippet figure(name: string, v: number, what: string, unit?: string)}
  {@const mark = sizing.markOf(name, v, what, unit)}
  <dd data-figure={name}>
    {unit ? formatQuantity(v, unit) : `${Number((v * 100).toPrecision(4))}\u00a0%`}<ErrorMark
      {mark}
      about={name}
    />
  </dd>
  {#if mark?.open}<dd class="why"><ErrorReason {mark} /></dd>{/if}
{/snippet}

<!-- A value of a transistor of a sheet: a field for a choice, with its feasible range, else the number. A
     click on the number leads to what sets it. -->
{#snippet ofSheet(q: string)}
  {@const { host, values } = sheet!}
  {@const { field, number, choice, setBy, to } = point.valueOf(q)}
  {@const value = values.valueFor(`${entry!.row.name}.${q}`)}
  {@const v = field ? undefined : numberOf(q)}
  {@const isTried = q === GM_ID && point.tried !== undefined}
  {@const text = isTried
    ? fieldText(point.tried!, '1/V')
    : (field?.text ?? (v === undefined ? '' : fieldText(v, q === GM_ID ? '1/V' : unitOf(q))))}
  <div class="row" class:pending={point.isPending} data-of={q}>
    <span
      >{@html qLabel(
        q,
      )}{#if q === 'W' && r && (!r.feasible || r.tooNarrow)}{@render verdict()}{/if}</span
    >
    {#if field}
      <span class="choice"
        ><FileField
          view={{ ...field, text }}
          isWrong={host.rows.messages.has(field.id)}
          onType={(typed) => {
            void keepFocus(q);
            return host.type(field.path, typed);
          }}
        /></span
      >
    {:else}
      {@const mark = point.isPending ? undefined : markOf(value)}
      <span class="fld"
        ><button
          type="button"
          class="set"
          class:own={q === 'W'}
          title={v === undefined ? waitingText(noValueWords(value)) : setBy}
          onclick={() => sheet!.goTo(to)}
          >{#if v === undefined}<span class="hatch"></span>{:else}{text}{/if}</button
        ><ErrorMark {mark} about={qPlain(q)} /></span
      >
    {/if}
    <span class="u">{unitBeside(text, unitOf(q))}</span>
  </div>
  {#if field}
    {@const message = host.rows.messages.get(field.id)}
    {#if message?.html}<FileMessage {message} onMake={(change) => void host.make(change)} />{/if}
    {@render lengthNote(q)}
    {#if choice && number !== undefined}
      {@render reach(choice, (q === GM_ID ? point.tried : undefined) ?? number)}
    {/if}
  {:else}
    {@render lengthNote(q)}
    {#if !point.isPending}<ErrorReason mark={markOf(value)} />{/if}
  {/if}
{/snippet}

<!-- The finger width, where the sheet has one to choose. -->
{#snippet ofFinger()}
  {@const { host, goTo } = sheet!}
  {@const { row } = entry!}
  {@const { finger: ofSheet, messages } = host.rows}
  {#if ofSheet && row.finger}
    {@const { field, follows } = row.finger}
    {@const message = field && messages.get(field.id)}
    <div class="row" data-of="finger">
      <span>finger</span>
      <span class="choice"
        >{#if field || follows !== undefined}<FingerField
            {host}
            {row}
            finger={row.finger}
          />{:else}<button
            type="button"
            class="set"
            title="The finger width of the sheet is left to set."
            onclick={() => goTo(ofSheet.id)}><span class="hatch"></span></button
          >{/if}</span
      >
      <span class="u">m</span>
    </div>
    {#if message?.html}<FileMessage {message} onMake={(change) => void host.make(change)} />{/if}
  {/if}
{/snippet}

<!-- The note of the sheet at a length that its table doesn't store. -->
{#snippet lengthNote(q: string)}
  {@const { host } = sheet!}
  {@const { length } = entry!.row}
  {@const note =
    q === LENGTH_AXIS && typeof length !== 'string'
      ? host.rows.lengthNotes.get(length.id)
      : undefined}
  {#if note}<FileMessage message={note} isNote onMake={(change) => void host.make(change)} />{/if}
{/snippet}

<!-- The feasible range of a choice, as the Sensitivity tab of the sheet has it. -->
{#snippet reach(name: string, value: number)}
  {@const { choices, host, limitOf } = sheet!}
  {@const lines = host.counted.lines}
  {@const label = paramLabelOf(lines, name)}
  {@const range = choices.range(name)}
  {@const p = lines.params.find((q) => q.name === name)!}
  {@const hasNone = choices.searched?.has(name) === false}
  {@const text = range ? feasibleText(range, p) : hasNone ? 'no range given' : ''}
  {@const { low, high } = limitsOf(range)}
  <div class="reach" data-reach={addressOf(name)}>
    <FeasibleBar
      spoken={spokenRange(label, text, range, (l) => limitOf(l).name)}
      {value}
      typed
      searched={choices.searched?.get(name)}
      {range}
      ask={choices.ready && !range && !hasNone && !choices.isAsked(name)
        ? `find the range of ${label}`
        : undefined}
      onAsk={() => choices.find([name])}
    />
    <div class="ends">
      <span
        >{#if low}<LimitName words={limitOf(low)} side="low" />{/if}</span
      >
      <span class="between" data-range={addressOf(name)}
        >{#if choices.isAsked(name)}finding…
          <button type="button" class="stop" onclick={choices.stop}>stop</button
          >{:else}{text}{/if}</span
      >
      <span
        >{#if high}<LimitName words={limitOf(high)} side="high" />{/if}</span
      >
    </div>
  </div>
{/snippet}

<aside class="sizing" aria-label="Operating point and size" bind:this={root}>
  {#if sheet && entry}
    {@const { row, scaled } = entry}
    <section>
      <h3>
        Operating point {#if [GM_ID, LENGTH_AXIS].some(isChosen)}<span class="x">· your choice</span
          >{/if}
      </h3>
      {#each pointRows as q (q)}{@render ofSheet(
          q,
        )}{#if q === LENGTH_AXIS}{@render ofFinger()}{/if}{/each}
      {#if !point.isSized}
        <p class="said quiet" data-default-bias>
          {row.name} has no size yet, so the curves are at {Object.entries(point.bias ?? {})
            .map(([axis, v]) => `${qPlain(axis)} = ${formatQuantity(v, axisUnit(axis))}`)
            .join(' and ')}.
        </p>
      {:else if point.flows}
        <p class="said quiet" data-exchanged>
          The current {flowsText(point.flows)}, so the drain and the source are exchanged here.
        </p>
      {/if}
    </section>
    <section>
      <h3>
        Size {#if !['id', 'W'].some(isChosen)}<span class="x">· set by your target</span>{/if}
      </h3>
      {@render ofSheet('id')}
      {@render ofSheet('W')}
      {#if !point.isPending}
        {@render notesAt('W')}
        {#each scaled as name (name)}
          {@const v = point.numberOf('W', name)}
          {#if v !== undefined}<p class="said quiet" data-scaled={name}>
              W of {name} is {formatQuantity(v, 'm')}.
            </p>{/if}
        {/each}
      {/if}
    </section>
    <section>
      <h3>At this point <span class="x">{@render sheet.tableError()}</span></h3>
      {#each followRows as q (q)}{@render ofSheet(q)}{/each}
      {#if !point.isPending}
        {@render notesAt('ft')}
        {@render notesAt('gm_gds')}
        {@render notesAt('point')}
      {/if}
    </section>
  {:else}
    <section>
      <h3>
        Operating point <span class="x">· your choice</span>
        <Help text={CONTROL_HELP.bindPoint} />
      </h3>
      {@render bindField('gm_id')}
      <!-- The ceiling matters only where the point lies above it. -->
      {#if r && !r.feasible}
        <p class="said bad" data-ceiling>
          g<sub>m</sub>/I<sub>D</sub> = {formatQuantity(r.gm_id)} is above the table’s ceiling of {formatQuantity(
            r.ceiling,
          )} at this length.
        </p>
      {/if}
      {@render notesAt('gm_id')}
      {#if hasLength}
        <div class="row" data-length>
          <label for="sz-L">L</label>
          <span class="fld"
            ><input
              id="sz-L"
              use:fieldMark={sizing.L}
              value={fieldText(sizing.L, 'm')}
              spellcheck="false"
              onchange={(e) => sizing.commitL(e.currentTarget)}
            /></span
          >
          <span class="u">m</span>
        </div>
        {#if sizing.lNote}{@render note(sizing.lNote, 'L')}{/if}
        {#if sizing.between}
          {@const { text, stored } = sizing.between}
          <p class="said with-buttons" role="status" data-note="L">
            <span>{text}</span>
            {#each stored as l (l)}
              <button type="button" class="btn" onclick={() => sizing.useL(l)}
                >use {lengthText(l)}</button
              >
            {/each}
          </p>
        {/if}
      {/if}
      {#each Object.entries(sizing.fixed) as [axis, v] (axis)}
        {@const beyond = sizing.biasNote(axis)}
        <div class="row" data-bias={axis}>
          <label for="sz-bias-{axis}" title={CONTROL_HELP.bias}>{@html qLabel(axis)}</label>
          <span class="fld"
            ><input
              id="sz-bias-{axis}"
              use:fieldMark={v}
              value={fieldText(v, axisUnit(axis))}
              spellcheck="false"
              onchange={(e) => sizing.commitBias(axis, e.currentTarget)}
            /></span
          >
          <span class="u">{axisUnit(axis)}</span>
        </div>
        {#if beyond}{@render note(marked(beyond, axis), axis)}{/if}
      {/each}
    </section>

    <section>
      <h3>
        Size <span class="x">· set by your target</span>
        <Help text={CONTROL_HELP.bindSize} />
      </h3>
      {@render bindField('id')}
      {@render bindField('W')}
      {@render notesAt('W')}
      {#if sizing.err}
        <p class="said bad" data-no-size>{@html marked(sizing.err)}</p>
        {@render fix()}
      {/if}
      {#if sizing.copies}
        {@const c = sizing.copies}
        <p class="said quiet" data-copies>
          {c.m} × {formatQuantity(c.each, 'm')} in parallel, each {c.pctText} vs table W
          <Help text={CONTROL_HELP.copies} />
        </p>
      {/if}
      <p class="said quiet" data-pair>
        {#if sizing.typed.length === 0}
          Type any two: an operating point and a size, or two of either.
        {:else if sizing.typed.length === 1}
          You set <b>{@html qLabel(sizing.typed[0])}</b>. Type one more.
        {:else if sizing.typed.length === 2}
          You set <b>{@html qLabel(sizing.typed[0])}</b> and
          <b>{@html qLabel(sizing.typed[1])}</b>.
        {:else}
          You set {sizing.typed.length}:
          <b>{@html sizing.typed.map((k) => qLabel(k)).join(', ')}</b>. Release all but two.
        {/if}
      </p>
    </section>

    <section>
      <h3>At this point</h3>
      {@render outField(qLabel('vgs'), 'V', r?.vgs, 'vgs')}
      {#if hasVdsat}
        {@render outField(qLabel('vdsat'), 'V', sizing.valueOf('vdsat'), 'vdsat')}
      {/if}
      {@render bindField('gm')}
      {@render bindField('ft')}
      {@render notesAt('ft')}
      {@render bindField('gm_gds')}
      {@render notesAt('gm_gds')}
      {@render outField(qLabel('id_w'), 'A/m', sizing.valueOf('id_w'), 'id_w')}
      {@render notesAt('point')}
      {#each sizing.errorNotes as n (n)}
        <p class="said quiet" data-table-error-note>{@html typeset(n)}</p>
      {/each}
    </section>
  {/if}

  <!-- The coefficients belong to the device and the process, so they can be typed before a size exists. -->
  <details class="fold" data-noise>
    <summary>
      <span class="t">Noise and matching</span>
      <Help text={`${CONTROL_HELP.noise} ${CONTROL_HELP.matching}`} />
      {#if sizing.noise}
        <span class="v"
          >{#if sizing.notesAt('noise').length}<span
              class="g near"
              title="The noise rests on a lesser form of its definition. The note inside says which."
              >!</span
            >
          {/if}{formatQuantity(sizing.noise.density, 'V/√Hz')}</span
        >
      {/if}
    </summary>
    {#if sizing.noise}
      {@const noise = sizing.noise}
      <!-- The thermal noise uses the sized gm and gmb, with the γ of the table where it carries thermal
           noise and the default otherwise. The label says which, and whether the body-effect term was
           left out for want of a gmb column. -->
      <dl class="noise">
        <dt>v<sub>n,th</sub></dt>
        {@render figure('density', noise.density, 'v<sub>n,th</sub>', 'V/√Hz')}
        <dd class="from" title={CONTROL_HELP.noiseSource}>{sizing.noiseFrom}</dd>
        {#if noise.rms !== undefined}
          <dt>v<sub>n,rms</sub></dt>
          {@render figure('rms', noise.rms, 'v<sub>n,rms</sub>', 'V')}
          <dd class="from" data-rms-from>band · corner {sizing.fcoSource}</dd>
        {/if}
      </dl>
      {@render notesAt('noise')}
      {#if noise.rms !== undefined}
        {#if sizing.slopeNote}
          <p class="said quiet"><ReaderMark said={sizing.slopeNote} /></p>
        {/if}
        {#if sizing.fcoNote}
          <p class="said" data-fco-note>{sizing.fcoNote}</p>
        {/if}
      {/if}
    {/if}
    <!-- Help renders a button, so each label names its field with `for`. -->
    <div class="row">
      <label for="sz-fco">f<sub>co</sub></label>
      <span class="fld" class:out={sizing.fcoIsPlaceholder && !fcoReason} class:bad={fcoReason}
        ><input
          id="sz-fco"
          bind:value={sizing.fco}
          onchange={() => (sizing.fco = understood(sizing.fco, 'Hz'))}
          placeholder="e.g. 1 M"
          spellcheck="false"
        /></span
      >
      <span class="u">Hz</span>
      <Help text={CONTROL_HELP.fco} />
    </div>
    {#if fcoReason}
      <p class="said bad" role="alert">{fcoReason}</p>
    {:else}
      <p class="said quiet" class:out={sizing.fcoIsPlaceholder} data-fco-from>{sizing.fcoField}</p>
    {/if}
    <div class="row">
      <label for="sz-flo">band</label>
      <span class="fld band" class:bad={bandReason}
        ><input
          id="sz-flo"
          aria-label="band low, Hz"
          bind:value={sizing.flo}
          spellcheck="false"
          onchange={() => (sizing.flo = understood(sizing.flo, 'Hz'))}
        />–<input
          aria-label="band high, Hz"
          bind:value={sizing.fhi}
          spellcheck="false"
          onchange={() => (sizing.fhi = understood(sizing.fhi, 'Hz'))}
        /></span
      >
      <span class="u">Hz</span>
      <Help text={CONTROL_HELP.band} />
    </div>
    {#if bandReason}
      <p class="said bad" role="alert">{bandReason}</p>
    {/if}
    {#if sizing.mismatch}
      {@const m = sizing.mismatch}
      <dl class="budget">
        <dt>σ(V<sub>th</sub>)</dt>
        {@render figure('sigmaVth', m.sigmaVth, 'σ(V<sub>th</sub>)', 'V')}
        <dt>σ(V<sub>os</sub>) pair</dt>
        {@render figure('sigmaVos', m.sigmaVos, 'σ(V<sub>os</sub>)', 'V')}
        <dt>σ(I)/I</dt>
        {@render figure('sigmaIrel', m.sigmaIrel, 'σ(I)/I')}
      </dl>
      {#if sizing.matchNote}
        <p class="said" data-match-note>{@html sizing.matchNote}</p>
      {/if}
    {/if}
    <div class="row">
      <label for="sz-avth">A<sub>VT</sub></label>
      <span
        class="fld"
        class:out={sizing.coefFrom.avth === 'generic' && !avthReason}
        class:bad={avthReason}
        ><input id="sz-avth" bind:value={sizing.avth} spellcheck="false" /></span
      >
      <span class="u">{AVTH_UNIT}</span>
      <Help text={CONTROL_HELP.avth} />
    </div>
    {#if avthReason}
      <p class="said bad" role="alert">{avthReason}</p>
    {:else}
      <p class="said quiet" class:out={sizing.coefFrom.avth === 'generic'} data-from="avth">
        {COEF_WORDS[sizing.coefFrom.avth]}
      </p>
    {/if}
    <div class="row">
      <label for="sz-abeta">A<sub>β</sub></label>
      <span
        class="fld"
        class:out={sizing.coefFrom.abeta === 'generic' && !abetaReason}
        class:bad={abetaReason}
        ><input id="sz-abeta" bind:value={sizing.abeta} spellcheck="false" /></span
      >
      <span class="u">{ABETA_UNIT}</span>
      <Help text={CONTROL_HELP.abeta} />
    </div>
    {#if abetaReason}
      <p class="said bad" role="alert">{abetaReason}</p>
    {:else}
      <p class="said quiet" class:out={sizing.coefFrom.abeta === 'generic'} data-from="abeta">
        {COEF_WORDS[sizing.coefFrom.abeta]}
      </p>
    {/if}
  </details>

  {#if r && !sheet}
    <button
      class="btn copy"
      onclick={() => copyText(sizing.report(), (on) => (copied = on))}
      title="copy the sized numbers as name and value lines"
      >{copied ? 'Copied ✓' : 'Copy sizing'}</button
    >
  {/if}
</aside>

<style>
  .sizing {
    --name: 4.625rem; /* the names of the quantities */
    --unit: 2.125rem;
    --end: 1.125rem; /* the control that releases a value, or the help of a coefficient */
    min-width: 0;
    font: var(--t-row);
    font-size: calc(0.8125rem * var(--text-scale));
  }
  section + section {
    margin-top: var(--s-4);
  }
  h3 {
    display: flex;
    align-items: baseline;
    gap: var(--s-1);
    margin: 0 0 var(--s-1);
    padding-bottom: 4px;
    border-bottom: 1px solid var(--rule);
    font: var(--t-head);
    color: var(--ink);
  }
  h3 .x {
    font-weight: 400;
    color: var(--muted);
  }
  /* The name, the field, its unit, and the control that releases it. Every row keeps the four columns,
     so all fields have the same two edges. */
  .row {
    display: grid;
    grid-template-columns: var(--name) minmax(0, 1fr) var(--unit) var(--end);
    align-items: center;
    min-height: calc(var(--h-field) + 6px);
  }
  .row label {
    white-space: nowrap;
  }
  .row .g {
    margin-left: 0.4em;
    font-weight: 600;
  }
  .g.ok {
    color: var(--ok);
  }
  .g.near {
    color: var(--near);
  }
  .g.fail {
    color: var(--fail);
  }
  .row .fld {
    position: relative;
    display: flex;
    gap: var(--s-0);
    min-width: 0;
  }
  .row .fld input {
    width: 100%;
    min-width: 0;
    text-align: right;
  }
  .row .fld.solved input {
    color: var(--ink);
  }
  .row .fld.solved input.own {
    font-weight: 700;
  }
  .row .fld.out input {
    border-color: var(--near);
  }
  /* A value that the sheet sets, with no edge, as a value that the tool works out. */
  .set {
    width: 100%;
    height: var(--h-field);
    padding: 0 0.375rem;
    border: 0;
    border-radius: var(--r-field);
    background: var(--sunk);
    font: var(--t-value);
    font-size: calc(0.8125rem * var(--text-scale));
    text-align: right;
    color: var(--ink);
    cursor: pointer;
  }
  .set.own {
    font-weight: 700;
  }
  .set:hover {
    color: var(--accent);
  }
  .choice {
    --field-width: 100%;
  }
  .choice > :global(.box) {
    display: block;
  }
  .choice :global(input) {
    text-align: right;
  }
  .pending .set {
    color: var(--muted);
  }
  /* The feasible range stands under its field, as wide as the field. A mark at an end of the bar is half
     outside. */
  .reach {
    margin: 0 calc(var(--unit) + var(--end)) var(--s-1) var(--name);
    font: var(--t-note);
    color: var(--muted);
  }
  .reach > :global(.fbar) {
    margin: 0 -0.5rem;
  }
  .ends {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    column-gap: var(--s-1);
    min-height: 1rem;
  }
  .ends > :last-child {
    text-align: right;
  }
  .stop {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
  }
  /* The table error stands inside the field, at the end that the value leaves free. */
  .row .fld :global(.terr) {
    position: absolute;
    left: 0.5rem;
    font-size: calc(0.6875rem * var(--text-scale));
  }
  .row .u {
    padding-left: 0.375rem;
    font: var(--t-note);
    color: var(--muted);
    white-space: nowrap;
  }
  .rel {
    justify-self: end;
    width: var(--end);
    height: var(--h-field);
    padding: 0;
    justify-content: center;
  }
  .row > :global(.help) {
    justify-self: end;
  }
  /* What is said about a value, under its row. */
  .said {
    margin: 0 0 var(--s-1);
    padding: 1px 0 1px var(--s-2);
    border-left: 3px solid var(--near);
    font: var(--t-note);
    color: var(--near);
    overflow-wrap: anywhere;
  }
  .said.bad {
    border-color: var(--fail);
    color: var(--fail);
  }
  .said.quiet {
    padding-left: 0;
    border-left: 0;
    color: var(--muted);
  }
  .said.out {
    color: var(--near);
  }
  .said.with-buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
  .said b {
    color: var(--ink);
    font-weight: 600;
  }
  .said :global(code) {
    font-family: var(--mono);
  }
  .fold {
    margin-top: var(--s-4);
    border-top: 1px solid var(--rule);
  }
  .fold > summary {
    display: flex;
    align-items: center;
    gap: var(--s-1);
    padding: var(--s-2) 0;
    cursor: pointer;
    list-style: none;
  }
  .fold > summary::-webkit-details-marker {
    display: none;
  }
  .fold > summary::before {
    content: '▸';
  }
  .fold[open] > summary::before {
    content: '▾';
  }
  .fold > summary .v {
    margin-left: auto;
    font: var(--t-value);
    font-size: calc(0.75rem * var(--text-scale));
    color: var(--muted);
    white-space: nowrap;
  }
  /* The names of the coefficients are short, and their units are long. */
  .fold .row {
    --name: 2.25rem;
    --unit: 3.25rem;
  }
  .fold .said {
    margin-left: 2.25rem;
  }
  .noise,
  .budget {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0 var(--s-3);
    margin: 0 0 var(--s-2);
    font: var(--t-value);
  }
  .budget {
    margin-top: var(--s-2);
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    text-align: right;
    white-space: nowrap;
  }
  dd.why,
  dd.from {
    grid-column: 1 / -1;
    white-space: normal;
  }
  dd.why {
    text-align: left;
  }
  dd.from {
    font: var(--t-note);
    color: var(--faint);
  }
  .copy {
    margin-top: var(--s-3);
  }
</style>
