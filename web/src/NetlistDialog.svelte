<script lang="ts">
  // The comparison of the sheet with a netlist: a dialog that opens a file or takes pasted text,
  // asks what the file does not say, and lists every place where the two circuits differ. The result
  // has the differences as a table, then what the designer must answer, then one closed line for each
  // thing that needs nothing. It changes nothing in the sheet, and it says nothing about the equations
  // except which ones read a part at a place that differs. The cells and the sentences come from the
  // core (src/netlist/describe.ts), so a script reads the same ones.
  import {
    channelInName,
    componentName,
    componentText,
    deviceTypeText,
    differenceTexts,
    extraSummary,
    isSameCircuit,
    lineText,
    namesText,
    nm,
    notComparedTexts,
    portsSummary,
    sizeText,
    transistorName,
    transistorsSummary,
    uncheckedPorts,
    undecidedText,
    type ComparedComponent,
    type CircuitQuestion,
    type CircuitRemark,
    type DeviceTypePair,
    type DifferenceText,
    type Line,
    type PortPair,
    type Size,
    type SpiceModelFacts,
  } from '@gmid/mostab-core';
  import { tick, untrack, type Snippet } from 'svelte';
  import Dialog from './Dialog.svelte';
  import { disabledWhy } from './disabled';
  import { CONTROL_HELP } from './help';
  import { PASTED, type NetlistCompare } from './netlistcompare.svelte';

  let { compare, onclose }: { compare: NetlistCompare; onclose: () => void } = $props();

  /** Whether the dialog asks for a netlist, in place of a result. */
  let opening = $state(untrack(() => !compare.file));
  let pasted = $state('');
  /** What is open in the result: a difference by its sentence, and a closed line by its name. */
  let open: Record<string, boolean> = $state({});
  let showWhy = $state(false);
  let resultBox: HTMLElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();

  const file = $derived(compare.file);
  const read = $derived(compare.read);
  const result = $derived(compare.result);
  const circuits = $derived(file?.spice.circuits.filter((c) => c.transistors > 0) ?? []);
  /** Why the file is not read at all, as with Spectre syntax. */
  const refused = $derived(file?.spice.circuits.length ? undefined : file?.spice.unread[0]?.reason);
  const plural = (n: number, one: string, many = `${one}s`): string =>
    `${n} ${n === 1 ? one : many}`;

  function take(name: string, text: string): void {
    compare.open(name, text);
    opening = false;
    open = {};
    showWhy = false;
    pasted = '';
    said = {};
    changing = false;
  }
  async function takeFile(files: FileList | null): Promise<void> {
    const f = files?.[0];
    if (f) take(f.name, await f.text());
    if (input) input.value = '';
  }
  function openAnother(): void {
    opening = true;
    input?.click();
  }
  /** The first time, the file picker of the browser opens with the dialog. */
  function pickAtOnce(node: HTMLInputElement): void {
    if (opening) node.click();
  }

  // ── What the file does not say. The channel type is asked for each model. The unit and the width
  // of a finger are asked once, and the answer goes to every model that asks.
  let said: Record<string, string> = $state({});
  /** Whether the designer goes back to questions that have an answer. */
  let changing = $state(false);
  interface Asked {
    readonly key: string;
    readonly text: Line;
    readonly models: readonly string[];
    readonly options: readonly {
      value: string;
      label: string;
      facts: SpiceModelFacts;
      /** The answer in words. */
      told: (model: string) => Line;
    }[];
    /** The answer that the name of the model states, selected until the designer picks another. */
    readonly named?: string;
  }
  /** An answer. A text that starts with a space follows the name of the model. */
  const option = (
    value: string,
    label: string,
    facts: SpiceModelFacts,
    text: string,
  ): Asked['options'][number] => ({
    value,
    label,
    facts,
    told: (model) => [...(text.startsWith(' ') ? [nm(model)] : []), { kind: 'text', text }],
  });
  const asked = $derived.by((): Asked[] => {
    const of = (ask: CircuitQuestion['ask']): CircuitQuestion[] =>
      compare.questions.filter((q) => q.ask === ask);
    const [unit] = of('unit');
    const once = (key: 'unit' | 'width', text: string, options: Asked['options']): Asked[] => {
      const models = of(key).map((q) => q.model);
      return models.length ? [{ key, text: [{ kind: 'text', text }], models, options }] : [];
    };
    return [
      ...of('channel').map((q): Asked => ({
        key: q.model,
        text: [
          { kind: 'text', text: 'Is ' },
          nm(q.model),
          { kind: 'text', text: ' n-channel or p-channel?' },
        ],
        models: [q.model],
        options: [
          option('n', 'n-channel', { kind: 'mos', polarity: 'n' }, ' is n-channel'),
          option('p', 'p-channel', { kind: 'mos', polarity: 'p' }, ' is p-channel'),
          option('other', 'not a transistor', { kind: 'other' }, ' is not a transistor'),
        ],
        named: channelInName(q.model),
      })),
      ...once(
        'unit',
        `In what unit are L and W?${unit?.example ? ` The file writes ${unit.example}.` : ''}`,
        [
          option('um', 'µm', { unit: 1e-6 }, 'L and W are in µm'),
          option('m', 'm', { unit: 1 }, 'L and W are in m'),
        ],
      ),
      ...once('width', 'Is W the width of one finger or of all fingers?', [
        option('one', 'one finger', { width: 'one-finger' }, 'W is the width of one finger'),
        option('all', 'all fingers', { width: 'all-fingers' }, 'W is the width of all fingers'),
      ]),
    ];
  });
  /** The answer that the comparison uses now. A model that is no transistor has no other answer. */
  const given = (q: Asked): Asked['options'][number] | undefined =>
    q.options.find(({ facts }) =>
      q.models.some((m) => {
        const had = compare.answerFor(m);
        return !!had && Object.entries(facts).every(([k, v]) => had[k as keyof typeof had] === v);
      }),
    );
  const answerOf = (q: Asked): string | undefined => said[q.key] ?? given(q)?.value ?? q.named;
  const asking = $derived(changing || !!read?.questions.length);
  const answers = $derived(
    asked.flatMap((q) => {
      const a = given(q);
      return a ? [a.told(q.models[0])] : [];
    }),
  );
  const unanswered = $derived(asked.filter((q) => !answerOf(q)).length);
  function answer(): void {
    const facts: Record<string, SpiceModelFacts> = {};
    for (const q of asked) {
      const { facts: f } = q.options.find((o) => o.value === answerOf(q))!;
      for (const m of q.models) facts[m] = { ...facts[m], ...f };
    }
    compare.answer(facts);
    changing = false;
    said = {};
  }

  // ── The result
  const differences = $derived(
    result && compare.sheet ? differenceTexts(result, compare.sheet.doc) : [],
  );
  const nodeName = (key: string): string => result?.nodes.find((n) => n.key === key)?.name ?? key;
  const extra = $derived(result?.extra.filter((x) => !x.difference) ?? []);
  const componentsOf = (side: 'sheet' | 'netlist'): ComparedComponent[] =>
    extra
      .filter((x) => x.side === side)
      .flatMap((x) => result?.components[side].find((c) => c.id === x.part) ?? []);
  const onlySheet = $derived(componentsOf('sheet'));
  const onlyNetlist = $derived(componentsOf('netlist'));
  const unchecked = $derived(
    result ? uncheckedPorts(result).filter((p) => p.by === 'circuit') : [],
  );
  /** The pairs of device names that nothing tells apart, those that the designer did, and those with
   *  no table in the sheet to compare. */
  const byAnswer = (by: DeviceTypePair['by'], table = true): DeviceTypePair[] =>
    result?.deviceTypes.filter((d) => d.by === by && (d.sheet !== undefined) === table) ?? [];
  const deviceTypes = $derived(byAnswer('none'));
  const saidDevices = $derived(byAnswer('choice'));
  const noTable = $derived(byAnswer('none', false));
  const missingTexts = $derived(
    result ? [...notComparedTexts(result), ...noTable.map(deviceTypeText)] : [],
  );

  const text = (s: string): Line => [{ kind: 'text', text: s }];
  /** Lines with a comma between them. */
  const commas = (ls: readonly Line[]): Line =>
    ls.flatMap((l, k) => (k ? [...text(', '), ...l] : l));
  /** Up to this many ports are named in the question about them, and so many unread lines stand in
   *  the open. */
  const FEW = 3;
  const portsQuestion = $derived.by((): Line => {
    if (unchecked.length > FEW)
      return text(`Are these ${unchecked.length} ports paired correctly?`);
    const each = unchecked.map((p): Line => [
      nm(p.port),
      ...text(' the node '),
      nm(nodeName(p.node!)),
    ]);
    const last = each.pop() ?? [];
    const and = each.length > 1 ? ' and ' : ', and ';
    return [
      ...text('Is '),
      ...commas(each),
      ...(each.length ? text(and) : []),
      ...last,
      ...text('?'),
    ];
  });
  const answersSummary = $derived.by((): Line => {
    const all = [
      ...answers,
      ...saidDevices.map((d): Line => [
        nm(d.sheet!),
        ...text(d.same ? ' is ' : ' is not '),
        nm(d.netlist),
      ]),
    ];
    return all.length > FEW
      ? [...commas(all.slice(0, 2)), ...text(` and ${all.length - 2} more`)]
      : commas(all);
  });
  /** The lines that were not read, by whether one can hold a part. */
  const unreadSummary = $derived.by((): string => {
    const [parts, others] = [read?.unread.length ?? 0, file?.spice.unused ?? 0];
    return [
      ...(parts ? [`${parts} can hold a part`] : []),
      ...(others ? [`${others} ${others === 1 ? 'describes' : 'describe'} no part`] : []),
    ].join(', ');
  });
  const isOpen = (key: string): boolean => open[key] ?? (key === 'ports' && unchecked.length > FEW);
  const toggle = (key: string): void => void (open[key] = !isOpen(key));
  const keyOf = (d: DifferenceText): string => `difference ${lineText(d.head)}`;

  /** Take the answer to a question. The question goes away with its control, so the focus moves to the
   *  next question, or to the first closed line. */
  async function settle(from: HTMLElement, act: () => void): Promise<void> {
    const questions = (): HTMLElement[] => [
      ...(resultBox?.querySelectorAll<HTMLElement>('[data-question]') ?? []),
    ];
    const at = questions().indexOf(from.closest<HTMLElement>('[data-question]')!);
    act();
    await tick();
    if (from.isConnected) return;
    const next = questions()[at]?.querySelector<HTMLElement>('button, select');
    (next ?? resultBox?.querySelector<HTMLElement>('[data-closed-line]'))?.focus();
  }
  function confirmPorts(): void {
    for (const { port, node } of [...unchecked]) compare.pairPort(port, node!);
  }
  /** The designer says that a port is on another node, and chooses it in the list of ports. */
  async function choosePorts(): Promise<void> {
    const [first] = unchecked;
    open.ports = true;
    await tick();
    resultBox
      ?.querySelector<HTMLElement>(`[data-port="${CSS.escape(first.port)}"] select`)
      ?.focus();
  }

  const pairs = $derived(
    result?.pairs.map((p) => ({
      ...p,
      a: result.sheet.find((d) => d.id === p.sheet)!,
      b: result.netlist.find((d) => d.id === p.netlist)!,
    })) ?? [],
  );
  const size = (s: Size | undefined): Line =>
    s ? sizeText(s, 'm') : [{ kind: 'text', text: '–' }];

  const how = (p: PortPair): string =>
    p.by === 'names'
      ? 'same name'
      : p.by === 'choice'
        ? 'your choice'
        : p.by === 'exchange'
          ? `exchanged with ${result?.misnamed.find((r) => r.includes(p.port))?.[0]}`
          : p.by === 'undecided'
            ? 'not decided'
            : p.by === 'none'
              ? 'not found'
              : p.signal
                ? 'from the circuit, not checked'
                : 'from the circuit';
  /** The note on the names without a value, and the other notes. */
  const unknown = $derived(read?.notes.find((n) => n.missing));
  const notes = $derived([
    ...(read?.notes.filter((n) => !n.missing) ?? []),
    ...(result?.notes ?? []),
  ]);
  /** The other files that the netlist reads, without the libraries of the process: a name without a
   *  value is often set in one of them. */
  const otherFiles = $derived([
    ...new Set(
      file?.spice.files.filter((f) => !f.library).map((f) => f.path.split(/[\\/]/).pop()!) ?? [],
    ),
  ]);
  /** The transistors of the netlist that one of the sheet can be paired with, by its type. */
  const candidates = (polarity: 'n' | 'p') =>
    result?.netlist.filter((d) => d.polarity === polarity) ?? [];
  const chosen = (sheet: string): string =>
    result?.pairs.find((p) => p.sheet === sheet && p.by === 'choice')?.netlist ?? '';
</script>

{#snippet line(l: Line)}{#each l as seg, k (k)}{#if seg.kind === 'text'}{seg.text}{:else}<code
        >{seg.text}</code
      >{/if}{/each}{/snippet}

{#snippet names(list: readonly string[])}{#each list as name, k (name)}{k
      ? k === list.length - 1
        ? ' and '
        : ', '
      : ''}<code>{name}</code>{/each}{/snippet}

{#snippet remark(r: CircuitRemark)}
  <div class="remark">
    <code>{r.text}</code>
    <p>{r.reason}</p>
  </div>
{/snippet}

{#snippet group(title: string, note = '')}
  <h3>
    {title}{#if note}<span class="hn">{note}</span>{/if}
  </h3>
{/snippet}

{#snippet components(list: readonly ComparedComponent[], side: 'sheet' | 'netlist')}
  <dl class="parts" data-only-in={side}>
    {#each list as c (c.id)}
      <dt>{@render line(side === 'sheet' ? componentName(c.id) : [nm(c.id)])}</dt>
      <dd>
        {@render line(
          c.nodes.length === 2 && (c.value || side === 'sheet')
            ? componentText(c, (w) => [nm(side === 'sheet' ? w : nodeName(w))])
            : [{ kind: 'expr', text: c.lines[0]?.text ?? '' }],
        )}
      </dd>
    {/each}
  </dl>
{/snippet}

{#snippet portList()}
  <ul class="ports">
    {#each result?.ports ?? [] as p (p.port)}
      <li data-port={p.port} data-port-by={p.by}>
        <code>{p.port}</code>
        <select
          class="sel"
          aria-label="the node of the netlist that {p.port} is"
          value={p.named ?? p.node ?? ''}
          onchange={(e) => {
            // The list stays open while its ports are chosen.
            open.ports = true;
            compare.pairPort(p.port, e.currentTarget.value);
          }}
        >
          {#if p.by === 'choice'}<option value="">as the circuit gives it</option>
          {:else if !(p.named ?? p.node)}<option value="">no node</option>{/if}
          {#each result?.nodes ?? [] as n (n.key)}<option value={n.key}>{n.name}</option>{/each}
        </select>
        <span class="muted">{how(p)}</span>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet notRead()}
  {#each read?.unread ?? [] as r (`${r.line} ${r.reason}`)}{@render remark(r)}{/each}
  {#if file?.spice.unused}
    <p class="muted">
      {plural(file.spice.unused, read?.unread.length ? 'other line' : 'line')}
      {file.spice.unused === 1 ? 'describes' : 'describe'} no part, such as simulation commands and options.
    </p>
  {/if}
{/snippet}

{#snippet noValue()}
  <p>{unknown?.reason}</p>
  {#if otherFiles.length}
    <p>The netlist also reads {@render names(otherFiles)}, which the app doesn't open.</p>
  {/if}
{/snippet}

{#snippet noteList()}
  {#each notes as r (`${r.line} ${r.reason}`)}{@render remark(r)}{/each}
{/snippet}

{#snippet answerList()}
  {#if answers.length}
    <p>
      {@render line(commas(answers))}
      <button class="link" onclick={() => (changing = true)} data-change-answers>change</button>
    </p>
  {/if}
{/snippet}

{#snippet pairTable()}
  {#each missingTexts as l, k (k)}<p>{@render line(l)}</p>{/each}
  {#if pairs.length}
    <table class="which" data-pairs>
      <thead><tr><th>sheet, then netlist</th><th>W</th><th>L</th></tr></thead>
      {#each pairs as p (p.sheet)}
        <tbody>
          <tr>
            <td
              >{@render line(transistorName(p.sheet))}
              <span class="muted">{p.a.model}</span></td
            >
            <td>{@render line(size(p.a.W))}</td>
            <td>{@render line(size(p.a.L))}</td>
          </tr>
          <tr>
            <td
              ><code>{p.b.names.join(', ')}</code>
              <span class="muted">{p.b.model}</span></td
            >
            <td>{@render line(size(p.b.W))}</td>
            <td>{@render line(size(p.b.L))}</td>
          </tr>
        </tbody>
      {/each}
    </table>
  {/if}
{/snippet}

{#snippet extras()}
  {#if onlySheet.length}
    <p class="muted">Only in the sheet. A schematic often has them in its testbench.</p>
    {@render components(onlySheet, 'sheet')}
  {/if}
  {#if onlyNetlist.length}
    <p class="muted">
      Only in the netlist. {read?.top
        ? 'They belong to its testbench.'
        : 'The circuit of the sheet has no capacitor or resistor.'}
    </p>
    {@render components(onlyNetlist, 'netlist')}
  {/if}
{/snippet}

{#snippet deviceType(d: DeviceTypePair)}
  <span>{@render line(deviceTypeText(d))}</span>
  <span class="seg" role="group" aria-label={lineText(deviceTypeText(d))}>
    {#each [[true, 'yes'], [false, 'no']] as const as [same, label] (label)}<button
        type="button"
        aria-pressed={d.same === same}
        onclick={(e) =>
          settle(e.currentTarget, () => compare.sameDevice(d.sheet!, d.netlist, same))}
        data-same-device={same}>{label}</button
      >{/each}
  </span>
{/snippet}

{#snippet saidAll()}
  {#each saidDevices as d (`${d.sheet} ${d.netlist}`)}
    <div class="q" data-device-type={d.netlist}>{@render deviceType(d)}</div>
  {/each}
  {@render answerList()}
{/snippet}

{#snippet twisty(isOpen: boolean)}<span class="tw" aria-hidden="true">{isOpen ? '▾' : '▸'}</span
  >{/snippet}

{#snippet closed(key: string, name: string, summary: Line, body: Snippet)}
  <div class="closed" data-line={key}>
    <button
      type="button"
      class="cl"
      aria-expanded={isOpen(key)}
      onclick={() => toggle(key)}
      data-closed-line
      >{@render twisty(isOpen(key))}<span>{name}</span>
      <span class="muted">{@render line(summary)}</span></button
    >
    {#if isOpen(key)}<div class="body">{@render body()}</div>{/if}
  </div>
{/snippet}

{#snippet foot()}
  <span class="muted" title={CONTROL_HELP.netlistCompare}
    >The sheet doesn't change. The netlist is not stored, and it stays on this computer.</span
  >
{/snippet}

<Dialog
  title="Compare {compare.sheet?.title ?? 'the sheet'} with a netlist"
  width={result?.state === 'another-circuit' && !opening && !asking ? 960 : 720}
  {onclose}
  foot={result?.state === 'compared' && !opening && !asking ? undefined : foot}
  data-netlist-dialog={opening
    ? 'open'
    : asking
      ? 'questions'
      : result
        ? result.state
        : 'no-transistor'}
>
  {#snippet head()}
    {#if file && !opening}
      <span class="file" data-netlist-file>{file.name}</span>
      {#if circuits.length > 1}
        <select
          class="sel"
          aria-label="circuit of the file"
          value={compare.circuit}
          onchange={(e) => {
            compare.choose(e.currentTarget.value);
            open = {};
            showWhy = false;
          }}
          data-netlist-circuit
        >
          {#each circuits as c (c.name)}<option value={c.name}>{c.name || 'top level'}</option
            >{/each}
        </select>
      {/if}
      <button class="btn another" onclick={openAnother} data-netlist-another
        >Open another file</button
      >
    {/if}
    <input
      type="file"
      class="hidden"
      bind:this={input}
      use:pickAtOnce
      tabindex="-1"
      aria-label="SPICE netlist"
      onchange={(e) => takeFile(e.currentTarget.files)}
    />
  {/snippet}

  {#if opening}
    <div class="take">
      <p>
        <button class="btn primary" onclick={() => input?.click()} data-netlist-open
          >Open a file</button
        >
      </p>
      <label for="netlist-text">Or paste a SPICE netlist:</label>
      <textarea id="netlist-text" rows="8" spellcheck="false" bind:value={pasted} data-netlist-paste
      ></textarea>
      <p class="acts">
        <button
          class="btn"
          use:disabledWhy={pasted.trim() ? null : { reason: 'no text is pasted yet', inline: true }}
          title={pasted.trim() ? undefined : 'no text is pasted yet'}
          onclick={() => take(PASTED, pasted)}
          data-netlist-take>Compare</button
        >
        {#if file}<button class="btn quiet" onclick={() => (opening = false)}
            >Back to {file.name}</button
          >{/if}
      </p>
    </div>
  {:else if asking}
    <div class="asked">
      {#each asked as q (q.key)}
        <div class="q" data-netlist-question={q.key}>
          <span id="ask-{q.key}">{@render line(q.text)}</span>
          <span class="seg" role="group" aria-labelledby="ask-{q.key}">
            {#each q.options as o (o.value)}<button
                type="button"
                aria-pressed={answerOf(q) === o.value}
                onclick={() => (said[q.key] = o.value)}
                data-answer={o.value}>{o.label}</button
              >{/each}
          </span>
          {#if q.named && !said[q.key]}<span class="muted">from the name</span>{/if}
        </div>
      {/each}
      <p>
        <button
          class="btn primary"
          use:disabledWhy={unanswered
            ? `${unanswered === 1 ? '1 question has' : `${unanswered} questions have`} no answer yet`
            : null}
          onclick={answer}
          data-netlist-answer>Compare</button
        >
      </p>
    </div>
  {:else if result && read && result.state === 'another-circuit'}
    <div class="cols">
      <div class="col">
        <section data-another-circuit>
          <p class="lead">This netlist is another circuit, or too much differs to compare it.</p>
          <p>
            {circuits.length > 1
              ? 'Choose another circuit from the file, or pair the parts that you recognize.'
              : 'Pair the parts that you recognize.'}
          </p>
          <table>
            <thead><tr><th>sheet</th><th>type</th><th>netlist</th></tr></thead>
            <tbody>
              {#each result.sheet as d (d.id)}
                <tr data-pair-part={d.id}>
                  <td>{@render line(transistorName(d.id))}</td>
                  <td class="muted">{d.polarity}-channel</td>
                  <td>
                    <select
                      class="sel"
                      aria-label="the part of the netlist that {d.id || 'the device'} is"
                      value={chosen(d.id)}
                      onchange={(e) => compare.pairPart(d.id, e.currentTarget.value)}
                    >
                      <option value="">no partner</option>
                      {#each candidates(d.polarity) as n (n.id)}<option value={n.id}>{n.id}</option
                        >{/each}
                    </select>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
          {#if result.onlyNetlist.length}
            <p data-no-partner>
              {@render names(result.onlyNetlist)}
              {result.onlyNetlist.length === 1 ? 'has' : 'have'} no partner in the sheet.
            </p>
          {/if}
        </section>
      </div>
      <div class="col">
        {#if result.ports.length}
          <section>{@render group('Ports')}{@render portList()}</section>
        {/if}
        {#if read.unread.length || file?.spice.unused}
          <section data-not-read>
            {@render group(
              'Not read',
              read.unread.length ? plural(read.unread.length, 'line') : '',
            )}
            {@render notRead()}
          </section>
        {/if}
        {#if unknown}
          <section>{@render group('Names without a value')}{@render noValue()}</section>
        {/if}
        {#if notes.length}
          <section>{@render group('Notes')}{@render noteList()}</section>
        {/if}
        {#if answers.length}
          <section>{@render group('Your answers')}{@render answerList()}</section>
        {/if}
      </div>
    </div>
  {:else if result && read}
    <div class="result" bind:this={resultBox}>
      {#if differences.length}
        <div class="diffs" role="table" aria-label="Differences" data-differences>
          <div role="row" class="r heads">
            <span role="columnheader">{plural(differences.length, 'difference')}</span>
            <span role="columnheader">sheet</span>
            <span role="columnheader">netlist</span>
          </div>
          {#each differences as d, k (k)}
            {@const key = keyOf(d)}
            <div role="rowgroup" class="diff" data-difference>
              <div role="row" class="r">
                <span role="cell"
                  ><button
                    type="button"
                    class="opener"
                    aria-expanded={isOpen(key)}
                    onclick={() => toggle(key)}
                    >{@render twisty(isOpen(key))}{@render line(d.row.what)}</button
                  ></span
                >
                <span role="cell">{@render line(d.row.sheet)}</span>
                <span role="cell">{@render line(d.row.netlist)}</span>
                {#if d.row.look && !isOpen(key)}
                  <span role="cell" class="wide muted" data-look>{@render line(d.row.look)}</span>
                {/if}
              </div>
              {#if isOpen(key)}
                <div role="row" class="more" data-difference-more>
                  <div role="cell">
                    {#if d.row.headSaysMore}<p>{@render line(d.head)}</p>{/if}
                    <dl>
                      {#each [['sheet', d.sheet], ['netlist', d.netlist]] as const as [side, lines] (side)}
                        {#if lines.length}
                          <dt>{side}</dt>
                          <dd>
                            {#each lines as l, j (j)}<p>{@render line(l)}</p>{/each}
                          </dd>
                        {/if}
                      {/each}
                    </dl>
                    {#if d.look.length}
                      <p class="look">
                        {#each d.look as l, j (j)}{j ? ' ' : ''}{@render line(l)}{/each}
                      </p>
                    {/if}
                  </div>
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <p class="lead none" data-no-difference>
          {isSameCircuit(result)
            ? 'The sheet and the netlist are the same circuit.'
            : result.undecidedDifference
              ? 'The two circuits differ in a place that depends on what is not decided.'
              : 'No difference was found in what was compared.'}
        </p>
      {/if}

      {#if result.undecided.length || deviceTypes.length || unchecked.length || read.unread.length}
        <div class="questions">
          {#each result.undecided as g (g.sheet[0])}
            <div data-question="parts">
              <p>{@render line(undecidedText(g))}</p>
              <ul class="choose">
                {#each g.sheet as id (id)}
                  <li>
                    <label
                      >{@render line(transistorName(id))}
                      <select
                        class="sel"
                        value=""
                        onchange={(e) => {
                          const { currentTarget: from } = e;
                          settle(from, () => compare.pairPart(id, from.value));
                        }}
                        data-decide={id}
                      >
                        <option value="">choose</option>
                        {#each g.netlist as n (n)}<option value={n}>{n}</option>{/each}
                      </select></label
                    >
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
          {#each deviceTypes as d (`${d.sheet} ${d.netlist}`)}
            <div class="q" data-question="device" data-device-type={d.netlist}>
              {@render deviceType(d)}
            </div>
          {/each}
          {#if unchecked.length}
            <div class="q" data-question="ports">
              <span>{@render line(portsQuestion)}</span>
              <span class="seg" role="group" aria-label={lineText(portsQuestion)}
                ><button
                  type="button"
                  onclick={(e) => settle(e.currentTarget, confirmPorts)}
                  data-ports-right="true">yes</button
                ><button type="button" onclick={choosePorts} data-ports-right="false">no</button
                ></span
              >
              <button
                type="button"
                class="link why"
                aria-expanded={showWhy}
                aria-label="why the ports are asked about"
                onclick={() => (showWhy = !showWhy)}
                data-ports-why>why</button
              >
              {#if showWhy}
                <p class="because muted">
                  {unchecked.length === 1
                    ? 'Only the connections pair this port, so a wrong name does not show.'
                    : 'Only the connections pair these ports. If two of them are exchanged, the comparison does not show it.'}
                </p>
              {/if}
            </div>
          {/if}
          {#if read.unread.length}
            <div data-not-read>
              {#each read.unread.slice(0, FEW) as r (`${r.line} ${r.reason}`)}{@render remark(
                  r,
                )}{/each}
              {#if read.unread.length > FEW}
                <p class="muted">
                  {read.unread.length - FEW} more {read.unread.length - FEW === 1 ? 'is' : 'are'} listed
                  under Lines not read.
                </p>
              {/if}
            </div>
          {/if}
        </div>
      {/if}

      <div class="lines">
        {@render closed('transistors', 'Transistors', text(transistorsSummary(result)), pairTable)}
        {#if result.ports.length}
          {@render closed('ports', 'Ports', text(portsSummary(result)), portList)}
        {/if}
        {#if extra.length}
          {@render closed('extra', 'Sources and loads', extraSummary(result), extras)}
        {/if}
        {#if read.unread.length || file?.spice.unused}
          {@render closed('unread', 'Lines not read', text(unreadSummary), notRead)}
        {/if}
        {#if unknown}
          {@render closed(
            'unknown',
            'Names without a value',
            namesText((unknown.missing ?? []).map((n) => [nm(n)])),
            noValue,
          )}
        {/if}
        {#if notes.length}
          {@render closed('notes', 'Notes', text(String(notes.length)), noteList)}
        {/if}
        {#if answers.length || saidDevices.length}
          {@render closed('answers', 'Your answers', answersSummary, saidAll)}
        {/if}
      </div>
    </div>
  {:else if file}
    <p class="lead" data-no-transistor>
      {refused ?? 'This file has no transistor that can be read. Open a SPICE netlist.'}
    </p>
    {#if !refused}
      {#each read?.unread ?? [] as r (`${r.line} ${r.reason}`)}{@render remark(r)}{/each}
    {/if}
  {/if}
</Dialog>

<style>
  .file {
    font: var(--t-value);
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .another {
    margin-left: auto;
  }
  /* The file button and Close stand together at the end of the head. */
  .another ~ :global(.close) {
    margin-left: 0;
  }
  .hidden {
    display: none;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--s-4) var(--s-5);
    align-items: start;
  }
  .col {
    display: grid;
    gap: var(--s-4);
  }
  section {
    min-width: 0;
  }
  h3 {
    margin: 0 0 var(--s-1);
    padding-bottom: var(--s-1);
    border-bottom: 1px solid var(--ink);
    font: var(--t-head);
  }
  .hn {
    margin-left: var(--s-2);
    font-weight: 400;
    color: var(--muted);
  }
  p {
    margin: 0;
  }
  code {
    font-family: var(--mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--muted);
  }
  .lead {
    font-weight: 600;
  }
  /* The result is one column. Everything in it starts after the column of the markers. */
  .result {
    --mark: 0.9rem;
    --in: calc(var(--mark) + var(--s-2));
    display: grid;
    gap: var(--s-4);
    padding-bottom: var(--s-1);
  }
  .tw {
    color: var(--muted);
    font-weight: 400;
  }
  .r {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr);
    gap: 0 var(--s-2);
    padding: var(--s-2) 0 var(--s-2) var(--in);
    overflow-wrap: anywhere;
  }
  .heads {
    padding-block: var(--s-1);
    border-bottom: 1px solid var(--ink);
    font: var(--t-head);
  }
  .heads :not(:first-child) {
    color: var(--muted);
  }
  .diff {
    border-bottom: 1px solid var(--rule);
  }
  .opener,
  .cl {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .opener {
    font-weight: 600;
  }
  .opener .tw {
    position: absolute;
    left: 0;
  }
  /* The button takes a click anywhere on its row. */
  .opener::after {
    content: '';
    position: absolute;
    inset: 0;
  }
  .opener:focus-visible {
    outline: none;
  }
  .opener:focus-visible::after {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .wide {
    grid-column: 1 / -1;
  }
  .more {
    padding: 0 0 var(--s-2) var(--in);
  }
  .none {
    padding-left: var(--in);
  }
  .questions {
    display: grid;
    gap: var(--s-3);
    padding-left: var(--in);
  }
  .link.why {
    text-decoration: none;
  }
  .because {
    flex-basis: 100%;
  }
  /* The names of the closed lines share one column, as wide as the longest of them. */
  .lines {
    display: grid;
    grid-template-columns: var(--mark) fit-content(9rem) minmax(0, 1fr);
    gap: 0 var(--s-2);
  }
  .closed,
  .cl {
    display: grid;
    grid-template-columns: subgrid;
    grid-column: 1 / -1;
  }
  .cl {
    padding: var(--s-0) 0;
  }
  .body {
    grid-column: 1 / -1;
    display: grid;
    gap: var(--s-2);
    padding: var(--s-1) 0 var(--s-3) var(--in);
  }
  dl {
    display: grid;
    grid-template-columns: 4rem minmax(0, 1fr);
    gap: 0 var(--s-2);
    margin: 0;
  }
  dt {
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .parts {
    grid-template-columns: minmax(4rem, max-content) minmax(0, 1fr);
  }
  .parts dt {
    color: inherit;
  }
  .parts dd {
    color: var(--muted);
  }
  .look {
    margin-top: var(--s-1);
  }
  .ports,
  .choose {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .ports li {
    display: grid;
    grid-template-columns: 4.5rem 7.5rem minmax(0, 1fr);
    align-items: center;
    gap: var(--s-2);
    padding: var(--s-0) 0;
    border-bottom: 1px solid var(--rule);
  }
  .ports .sel {
    width: 100%;
  }
  .choose li {
    padding: var(--s-0) 0;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th {
    font: var(--t-head);
    color: var(--muted);
    text-align: left;
  }
  th,
  td {
    padding: var(--s-0) var(--s-2) var(--s-0) 0;
  }
  table:not(.which) tr,
  .which tbody {
    border-bottom: 1px solid var(--rule);
  }
  .which :is(th, td):not(:first-child) {
    text-align: right;
    white-space: nowrap;
  }
  .remark {
    margin-bottom: var(--s-1);
  }
  .remark p {
    color: var(--muted);
  }
  .take,
  .asked {
    display: grid;
    gap: var(--s-2);
  }
  textarea {
    width: 100%;
    font: var(--t-value);
    padding: var(--s-1) var(--s-2);
    resize: vertical;
  }
  .acts,
  .q {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  @media (width < 760px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
    .r {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .lines {
      grid-template-columns: var(--mark) fit-content(7.75rem) minmax(0, 1fr);
    }
  }
</style>
