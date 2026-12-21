<script lang="ts">
  import { m } from "../paraglide/messages";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { buildFlowModel, flowHeight, type FlowInput, type FlowLabels } from "../lib/flow-model";
  import { bubbleOf, buildScene, dataTables, flowSummary, highlightOf, type FlowTarget, type FlowTexts, type Paint, type SummaryTexts } from "../lib/flow-chart";

  /**
   * The Flow chart, four columns (760px and up): where the money of the Summary comes from and where it goes. It draws the model of
   * `flow-model.ts` and owns nothing else than which "Autres" are open and what is hovered, focused or pinned.
   * `input`: what the Summary holds (rows, transfers, tree, accounts, months, `month`, currency, selected Accounts).
   * `period`: the period or month, and the Accounts, as text for the summary read by screen readers.
   * `onopen`: goes to an Operations address (default: a page load).
   */
  let { input, period, onopen = (href: string) => location.assign(href) }: {
    input: Omit<FlowInput, "labels" | "openOthers">;
    period: string;
    onopen?: (href: string) => void;
  } = $props();

  const uid = $props.id();
  const locale = $derived(currentLocale.value);
  const labels: FlowLabels = {
    noCategory: m.summary_none_category(),
    noSubcategory: m.summary_none_subcategory(),
    others: m.flow_others(),
    available: m.flow_available(),
    drawn: m.flow_drawn(),
    saved: m.flow_saved(),
    transferIn: (name) => m.summary_transfer_in({ name }),
    transferOut: (name) => m.summary_transfer_out({ name }),
  };
  const texts: FlowTexts = {
    ofTotal: (percent) => m.flow_of_total({ percent }),
    ofCategory: (percent, category) => m.flow_of_category({ percent, category }),
    planned: (amount) => m.flow_planned({ amount }),
    unfold: m.flow_unfold(),
    fold: m.flow_fold(),
    open: m.flow_open(),
    drawnCaption: m.flow_caption_drawn(),
    savedCaption: m.flow_caption_saved(),
    types: {
      income: m.flow_type_income(),
      available: m.flow_type_available(),
      expense: m.flow_type_expense(),
      subcategory: m.flow_type_subcategory(),
      "transfer-in": m.flow_type_transfer_in(),
      "transfer-out": m.flow_type_transfer_out(),
      drawn: m.flow_type_gap(),
      saved: m.flow_type_gap(),
      others: m.flow_type_others(),
    },
  };
  const summaryTexts: SummaryTexts = {
    empty: (p) => m.flow_summary_empty({ period: p }),
    text: (p) => [m.flow_summary_text({ period: p.period, income: p.income, expenses: p.expenses }), p.gap ? m.flow_summary_gap(p.gap) : "", p.top ? m.flow_summary_top(p.top) : ""].filter(Boolean).join(" "),
    drawn: m.flow_drawn(),
    saved: m.flow_saved(),
  };

  let open = $state<ReadonlySet<string>>(new Set());
  const model = $derived(buildFlowModel({ ...input, labels, openOthers: open }));
  /** Every "Autres" folded: the "Données" tables list the same rows whatever is open. */
  const closed = $derived(open.size === 0 ? model : buildFlowModel({ ...input, labels }));
  const format = $derived({ locale, currency: input.currency, texts });

  let boxWidth = $state(0);
  const width = $derived(boxWidth || 1000);
  const height = $derived(flowHeight(model));
  const scene = $derived(buildScene(model, { width, height, locale, currency: input.currency }));
  const nodeById = $derived(new Map(scene.nodes.map((n) => [n.id, n])));

  let target = $state<FlowTarget | null>(null);
  let pointer = $state({ x: 0, y: 0 });
  let viaKeyboard = $state(false);
  let pinned = $state(false);
  let hidden = $state(false);
  const light = $derived(highlightOf(model, target));
  const bubble = $derived(target && !hidden ? bubbleOf(target, model, format) : null);
  const tables = $derived(dataTables(closed, closed, format));
  const summary = $derived(flowSummary(closed, { locale, currency: input.currency, period, texts: summaryTexts }));
  const openedNames = $derived([...open].map((id) => ({ id, name: model.nodes.find((n) => n.kind === "expense" && n.categoryId === id)?.name ?? "" })));

  const fill = (p: Paint): string => (p.kind === "swatch" ? p.color : p.kind === "ink" ? "var(--ink)" : p.kind === "muted" ? "var(--ink-muted)" : `url(#${uid}-hatch)`);

  function look(t: FlowTarget | null, pos?: { x: number; y: number }, keyboard = false) {
    target = t;
    hidden = false;
    viaKeyboard = keyboard;
    if (pos) pointer = pos;
  }
  const local = (e: PointerEvent | MouseEvent, host: Element) => {
    const r = host.closest(".fc-wrap")!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const sameTarget = (a: FlowTarget | null, b: FlowTarget) => a !== null && a.kind === b.kind && (a.kind === "node" ? a.id === (b as typeof a).id : a.key === (b as typeof a).key);

  function toggleOthers(categoryId: string) {
    const next = new Set(open);
    if (next.has(categoryId)) next.delete(categoryId);
    else next.add(categoryId);
    open = next;
    target = null;
    pinned = false;
  }
  function activate(t: FlowTarget) {
    const b = bubbleOf(t, model, format);
    if (b.action === "unfold" && t.kind === "node") toggleOthers(nodeById.get(t.id)!.categoryId!);
    else if (b.action === "open" && b.href) onopen(b.href);
  }
  function enter(e: PointerEvent, t: FlowTarget) {
    if (pinned || e.pointerType === "touch") return;
    look(t, local(e, e.currentTarget as Element));
  }
  function move(e: PointerEvent) {
    if (pinned || e.pointerType === "touch") return;
    pointer = local(e, e.currentTarget as Element);
  }
  function leave(e: PointerEvent) {
    if (pinned || e.pointerType === "touch") return;
    target = null;
  }
  function click(e: MouseEvent, t: FlowTarget) {
    const touch = (e as PointerEvent).pointerType === "touch" || (e as PointerEvent).pointerType === "pen";
    if (touch && !(pinned && sameTarget(target, t))) {
      pinned = true;
      look(t, local(e, e.currentTarget as Element));
      return;
    }
    pinned = false;
    activate(t);
  }
  function key(e: KeyboardEvent, t: FlowTarget) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate(t);
    } else if (e.key === "Escape") {
      hidden = true;
      pinned = false;
    }
  }
  function focusNode(id: string) {
    const n = nodeById.get(id)!;
    look({ kind: "node", id }, { x: n.x1 + 10, y: (n.y0 + n.y1) / 2 }, true);
  }

  let bubbleWidth = $state(0);
  const bubbleLeft = $derived(viaKeyboard ? pointer.x : pointer.x + 14 + bubbleWidth > width ? Math.max(0, pointer.x - 14 - bubbleWidth) : pointer.x + 14);
  const bubbleTop = $derived(viaKeyboard ? pointer.y - 20 : pointer.y + 14);
  const nodeLabel = (id: string) => {
    const n = nodeById.get(id)!;
    return m.flow_node_label({ name: n.name, amount: n.label.amount, percent: n.label.percent });
  };
</script>

<figure class="fc">
  {#if openedNames.length > 0}
    <div class="fc-chips">
      {#each openedNames as o (o.id)}
        <button type="button" class="fc-chip" aria-label={m.flow_collapse_aria({ category: o.name })} onclick={() => toggleOthers(o.id)}>{openedNames.length > 1 ? m.flow_collapse_named({ category: o.name }) : m.flow_collapse()}</button>
      {/each}
    </div>
  {/if}

  <div class="fc-wrap" bind:clientWidth={boxWidth} style:height="{scene.nodes.length ? height : 0}px">
    {#if scene.nodes.length > 0}
      <svg viewBox="0 0 {width} {height}" {width} {height} role="group" aria-roledescription={m.flow_role()} aria-label={m.flow_label()} aria-describedby="{uid}-summary" onpointermove={move} onpointerleave={leave}>
        <defs>
          <pattern id="{uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" class="fc-hatch-ground" />
            <line x1="0" y1="0" x2="0" y2="6" class="fc-hatch-line" />
          </pattern>
        </defs>

        {#each scene.links as l (l.key)}
          {@const t = { kind: "link", key: l.key } as FlowTarget}
          {@const lit = light?.links[l.key]}
          <path class="fc-link" d={l.d} stroke={fill(l.paint)} stroke-width={Math.max(l.width, 0.5)} stroke-opacity={lit ?? l.opacity} fill="none" stroke-linecap="butt" />
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <path class="fc-hit" class:fc-go={l.href !== null} d={l.d} stroke-width={Math.max(l.width, 8)} fill="none" onpointerenter={(e) => enter(e, t)} onclick={(e) => click(e, t)} />
        {/each}

        {#each scene.nodes as n (n.id)}
          {@const t = { kind: "node", id: n.id } as FlowTarget}
          {@const lit = light?.nodes[n.id]}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <g
            class="fc-node"
            class:fc-go={n.href !== null || n.variant === "others"}
            class:fc-gap={n.paint.kind === "hatch"}
            role="button"
            tabindex="0"
            aria-label={nodeLabel(n.id)}
            data-node={n.id}
            onpointerenter={(e) => enter(e, t)}
            onclick={(e) => click(e, t)}
            onkeydown={(e) => key(e, t)}
            onfocus={() => focusNode(n.id)}
            onblur={() => {
              if (!pinned) target = null;
            }}
          >
            <rect x={n.x0 - 4} y={n.y0 - 2} width={n.x1 - n.x0 + 8} height={n.y1 - n.y0 + 4} class="fc-nodehit" />
            <rect class="fc-bar" x={n.x0} y={n.y0} width={n.x1 - n.x0} height={Math.max(n.y1 - n.y0, 1)} fill={fill(n.paint)} fill-opacity={(lit ?? 1) * n.opacity} />
          </g>
        {/each}

        {#each scene.nodes as n (n.id)}
          {#if n.label.leader}
            <line class="fc-leader" x1={n.label.leader.x1} y1={n.label.leader.y1} x2={n.label.leader.x2} y2={n.label.leader.y2} />
          {/if}
          <text class="fc-label" class:fc-italic={n.variant === "others"} x={n.label.x} y={n.label.y} dy="0.32em" text-anchor={n.label.anchor} aria-hidden="true">
            <tspan class="fc-name">{n.label.name}</tspan>
            <tspan class="fc-fig" dx="6">{n.label.amount} · {n.label.percent}</tspan>
          </text>
        {/each}
      </svg>

      {#if bubble}
        <div class="fc-bubble" class:fc-pinned={pinned} style:left="{bubbleLeft}px" style:top="{bubbleTop}px" bind:clientWidth={bubbleWidth} aria-hidden={pinned ? undefined : "true"}>
          <div class="fc-bhead">
            <svg class="fc-mark" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect width="12" height="12" fill={fill(bubble.paint)} class:fc-mark-gap={bubble.paint.kind === "hatch"} /></svg>
            <span class="fc-bname">{bubble.name}</span>
          </div>
          <div class="fc-bamount">{bubble.amount}</div>
          <div class="fc-bline">{bubble.share}</div>
          {#if bubble.planned}<div class="fc-bline">{bubble.planned}</div>{/if}
          {#if bubble.members.length}
            <ul class="fc-members">
              {#each bubble.members as mem (mem.name)}<li><span>{mem.name}</span><span class="fc-fig">{mem.amount}</span></li>{/each}
            </ul>
          {/if}
          {#if bubble.caption}<div class="fc-bline">{bubble.caption}</div>{/if}
          {#if pinned}
            <div class="fc-bbuttons">
              {#if bubble.action === "open" && bubble.href}<button type="button" class="btn btn-secondary" onclick={() => target && activate(target)}>{bubble.actionText}</button>{/if}
              {#if bubble.action === "unfold"}<button type="button" class="btn btn-secondary" onclick={() => target && activate(target)}>{bubble.actionText}</button>{/if}
              <button type="button" class="btn btn-secondary" onclick={() => ((pinned = false), (target = null))}>{m.flow_close()}</button>
            </div>
          {:else if bubble.actionText}
            <div class="fc-bhint">{bubble.actionText}</div>
          {/if}
        </div>
      {/if}
    {/if}
  </div>

  <p id="{uid}-summary" class="sr-only">{summary}</p>

  {#if !model.empty}
    <details class="fc-data">
      <summary><span>{m.flow_data()}</span><span class="fc-chev" aria-hidden="true"></span></summary>
      {#each [{ id: "nodes", title: m.flow_table_nodes() }, { id: "links", title: m.flow_table_links() }] as tab (tab.id)}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="fc-scroll" role="region" tabindex="0" aria-label="{m.flow_data_region()} · {tab.title}">
          <table>
            <caption class="sr-only">{tab.title}</caption>
            <thead>
              {#if tab.id === "nodes"}
                <tr>
                  <th scope="col">{m.flow_col_node()}</th><th scope="col">{m.flow_col_type()}</th><th scope="col">{m.flow_col_amount()}</th><th scope="col">{m.flow_col_percent()}</th><th scope="col">{m.flow_col_planned()}</th>
                </tr>
              {:else}
                <tr><th scope="col">{m.flow_col_from()}</th><th scope="col">{m.flow_col_to()}</th><th scope="col">{m.flow_col_amount()}</th></tr>
              {/if}
            </thead>
            <tbody>
              {#if tab.id === "nodes"}
                {#each tables.nodes as r, i (i)}
                  <tr><th scope="row">{r.name}</th><td class="fc-text">{r.type}</td><td>{r.amount}</td><td>{r.percent}</td><td>{r.planned}</td></tr>
                {/each}
              {:else}
                {#each tables.links as r, i (i)}
                  <tr><th scope="row">{r.from}</th><td class="fc-text">{r.to}</td><td>{r.amount}</td></tr>
                {/each}
              {/if}
            </tbody>
          </table>
        </div>
      {/each}
    </details>
  {/if}
</figure>

<style>
  .fc { margin: 0; min-width: 0; }
  .fc-chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-2); }
  .fc-chip { min-height: 44px; padding: 0 var(--space-3); border: 1px solid var(--ink); border-radius: var(--radius); background: transparent; color: var(--ink); font: var(--text-sm) var(--font-sans); cursor: pointer; }
  .fc-chip:hover { background: var(--bg-active); }
  .fc-chip:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }

  .fc-wrap { position: relative; width: 100%; min-width: 0; }
  svg { display: block; max-width: 100%; overflow: visible; }
  .fc-hatch-ground { fill: var(--bg-card); }
  .fc-hatch-line { stroke: var(--ink-muted); stroke-width: 2.2; }

  .fc-hit { stroke: currentColor; stroke-opacity: 0; pointer-events: stroke; }
  .fc-go { cursor: pointer; }
  .fc-node { outline: none; }
  .fc-nodehit { fill: currentColor; fill-opacity: 0; pointer-events: all; }
  .fc-gap .fc-bar { stroke: var(--ink); stroke-width: 1.5; }
  .fc-node:focus-visible .fc-bar { stroke: var(--focus-ring); stroke-width: 3; }
  @media (prefers-reduced-motion: no-preference) {
    .fc-link { transition: stroke-opacity 0.12s; }
    .fc-bar { transition: fill-opacity 0.12s; }
  }

  .fc-label { pointer-events: none; font-size: 12px; paint-order: stroke; stroke: var(--bg-card); stroke-width: 3.5px; stroke-linejoin: round; }
  .fc-name { font-family: var(--font-sans); font-weight: var(--weight-medium); fill: var(--ink); }
  .fc-fig { font-family: var(--font-mono); font-size: 11px; fill: var(--ink-muted); }
  .fc-italic .fc-name { font-style: italic; }
  .fc-leader { stroke: var(--ink-faint); stroke-width: 1; pointer-events: none; }

  .fc-bubble { position: absolute; z-index: 2; box-sizing: border-box; min-width: 9rem; max-width: 18rem; padding: var(--space-2) var(--space-3); border: 1px solid var(--ink); border-radius: var(--radius); background: var(--bg-card); color: var(--ink); font-size: var(--text-xs); pointer-events: none; }
  .fc-bubble.fc-pinned { pointer-events: auto; }
  .fc-bhead { display: flex; align-items: center; gap: var(--space-2); }
  .fc-mark { flex: none; }
  .fc-mark-gap { fill: var(--bg-card); stroke: var(--ink); stroke-width: 1.5; }
  .fc-bname { font-weight: var(--weight-semibold); font-size: var(--text-sm); overflow-wrap: anywhere; }
  .fc-bamount { margin-top: var(--space-1); font: var(--text-lg) var(--font-display); font-variant-numeric: tabular-nums; }
  .fc-bline { color: var(--ink-body); }
  .fc-bhint { margin-top: var(--space-1); color: var(--ink-muted); }
  .fc-members { margin: var(--space-1) 0 0; padding: 0; list-style: none; }
  .fc-members li { display: flex; justify-content: space-between; gap: var(--space-3); }
  .fc-bbuttons { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
  .fc-bbuttons :global(.btn) { min-height: 44px; }

  .fc-data { margin-top: var(--space-2); }
  .fc-data summary { display: flex; align-items: center; padding: 0 var(--space-2); min-height: 44px; border-top: 1px solid var(--line); cursor: pointer; font: var(--text-xs) var(--font-mono); text-transform: uppercase; letter-spacing: var(--tracking-label); color: var(--ink); }
  .fc-data summary:hover { background: var(--bg-active); }
  .fc-data summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .fc-chev { position: relative; flex: none; width: 1.5rem; height: 1.5rem; }
  .fc-chev::before { content: ""; position: absolute; left: 50%; top: 50%; width: 0; height: 0; margin: -4px 0 0 -3px; border-block: 4px solid transparent; border-left: 6px solid currentColor; }
  .fc-data[open] .fc-chev { transform: rotate(90deg); }
  .fc-scroll { max-width: 100%; max-height: 20rem; margin-top: var(--space-2); overflow: auto; border: 1px solid var(--line-strong); border-radius: var(--radius); font-size: var(--text-xs); }
  .fc-scroll:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .fc-scroll table { border-collapse: separate; border-spacing: 0; min-width: 100%; }
  .fc-scroll th, .fc-scroll td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; background: var(--bg-card); }
  .fc-scroll thead th { position: sticky; top: 0; z-index: 2; background: var(--bg-sunken); }
  .fc-scroll tbody th, .fc-scroll thead th:first-child, .fc-scroll td.fc-text { text-align: left; font-family: var(--font-sans); }
  .fc-scroll tbody th { font-weight: var(--weight-medium); }
</style>
