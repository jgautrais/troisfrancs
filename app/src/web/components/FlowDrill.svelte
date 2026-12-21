<script lang="ts">
  import { tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { formatAmount } from "../../shared/money";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { swatchColor } from "../lib/workspace-menu";
  import { buildFlowModel, type FlowInput, type FlowNode } from "../lib/flow-model";
  import { back, drillView, formatShare, formatWhole, initialDrill, sheetContent, sourcesBar, tapRow, toggleOthers, toggleSide, type DrillSide, type SheetContent } from "../lib/flow-drill";
  import { DRILL_BAR_WIDTH, DRILL_MARGIN, DRILL_ROW_HEIGHT, drillGeometry } from "../lib/flow-drill-layout";
  import { dataTables, nodeTypeKey, summaryFacts } from "../lib/flow-drill-data";

  /**
   * The Flow chart on a phone (DESIGN.md, "Mobile drill-down"): two columns at a time, "Available" on the left and its outputs
   * (Expenses) or its sources (Income) on the right, a tap on a Category opens its Subcategories, a tap on a terminal row opens a
   * bottom sheet. The side and the open Category are kept here, not in the address, and reset when the data selection changes.
   * The container gives the width. No colour literal: tokens and Swatch variables only.
   */
  let { input }: {
    /** What the model needs: the answer of the Summary, the Categories, the Accounts, the months, the month shown (none: the whole period), the Currency. */
    input: Omit<FlowInput, "labels" | "openOthers">;
  } = $props();

  const uid = $props.id();
  const locale = $derived(currentLocale.value);
  const currency = $derived(input.currency);
  const money = (minor: number) => formatAmount(minor, locale, currency);
  const whole = (minor: number) => formatWhole(minor, locale, currency);
  const pct = (bp: number) => formatShare(bp, locale);

  let drill = $state(initialDrill());
  let sheet = $state<SheetContent | null>(null);
  // The side, the open Category and the unfolded "Autres" are forgotten when the period, the month, the Accounts or the Currency change.
  const resetKey = $derived([input.currency, input.month ?? "", input.months.join(","), (input.selectedAccounts ?? []).join(",")].join("|"));
  let seenKey = $state("");
  $effect.pre(() => {
    if (seenKey !== resetKey) {
      seenKey = resetKey;
      drill = initialDrill();
      sheet = null;
    }
  });

  const model = $derived(
    buildFlowModel({
      ...input,
      openOthers: drill.others,
      labels: {
        noCategory: m.summary_none_category(),
        noSubcategory: m.summary_none_subcategory(),
        others: m.flow_drill_others(),
        available: m.flow_drill_available(),
        drawn: m.flow_drill_drawn(),
        saved: m.flow_drill_saved(),
        transferIn: (name) => m.summary_transfer_in({ name }),
        transferOut: (name) => m.summary_transfer_out({ name }),
      },
    }),
  );
  const view = $derived(drillView(model, drill));
  let measured = $state(0);
  const width = $derived(measured || 320);
  const geo = $derived(drillGeometry(view, width));
  const sources = $derived(sourcesBar(model));
  const facts = $derived(summaryFacts(model));
  const tables = $derived(dataTables(model));

  /** Colour of a node: its Swatch, ink for "Available", muted ink for Transfers and "without category". */
  function tone(n: FlowNode): string {
    if (n.swatch) return swatchColor(n.swatch);
    return n.kind === "available" ? "var(--ink)" : "var(--ink-muted)";
  }
  const isGap = (n: FlowNode) => n.kind === "drawn" || n.kind === "saved";
  const isPale = (n: FlowNode) => n.variant === "none" || n.variant === "others";
  const fill = (n: FlowNode) => (isGap(n) ? `url(#${uid}-hatch)` : tone(n));

  const summary = $derived.by(() => {
    if (!facts) return m.flow_drill_summary_none();
    const parts = [m.flow_drill_summary_total({ amount: money(facts.total) }), m.flow_drill_summary_expenses({ amount: money(facts.expenses) })];
    if (facts.gap) parts.push(facts.gap.kind === "saved" ? m.flow_drill_summary_saved({ amount: money(facts.gap.amount) }) : m.flow_drill_summary_drawn({ amount: money(facts.gap.amount) }));
    if (facts.top) parts.push(m.flow_drill_summary_top({ name: facts.top.name, share: pct(facts.top.shareBp) }));
    return parts.join(" ");
  });

  const typeText = (key: ReturnType<typeof nodeTypeKey>) =>
    ({
      income: m.flow_drill_type_income(),
      available: m.flow_drill_type_available(),
      expense: m.flow_drill_type_expense(),
      subcategory: m.flow_drill_type_subcategory(),
      "transfer-in": m.flow_drill_type_transfer_in(),
      "transfer-out": m.flow_drill_type_transfer_out(),
      gap: m.flow_drill_type_gap(),
      others: m.flow_drill_type_others(),
    })[key];

  const rowLabel = (row: (typeof view.rows)[number]) => {
    const base = m.flow_drill_row_total({ name: row.node.name, amount: money(row.node.amount), share: pct(row.shareBp) });
    return row.drills ? m.flow_drill_row_opens({ label: base }) : base;
  };

  let host = $state<HTMLElement>();
  let rowsEl = $state<HTMLElement>();
  let dialog = $state<HTMLDialogElement>();
  let opener: HTMLElement | null = null;
  let backButton = $state<HTMLButtonElement>();
  let foldChip = $state<HTMLButtonElement>();

  const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  async function openSheet(node: FlowNode, from: HTMLElement | null) {
    opener = from;
    sheet = sheetContent(node);
    await tick();
    if (dialog && !dialog.open) dialog.showModal();
  }
  function onRow(node: FlowNode, event: Event) {
    const target = event.currentTarget as HTMLElement;
    const tap = tapRow(model, drill, node);
    if (tap.kind === "sheet") {
      openSheet(tap.node, target);
      return;
    }
    drill = tap.state;
    tick().then(() => {
      backButton?.focus({ preventScroll: true });
      host?.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" });
    });
  }
  async function goBack() {
    const id = drill.category;
    drill = back(drill);
    await tick();
    rowsEl?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id ?? "")}"]`)?.focus({ preventScroll: true });
  }
  async function pickSide(side: DrillSide) {
    drill = toggleSide(drill, side);
  }
  function onClose() {
    sheet = null;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }
  function onDialogClick(event: MouseEvent) {
    if (event.target === dialog) dialog?.close();
  }
  async function unfold() {
    if (!sheet?.node.categoryId) return;
    drill = toggleOthers(drill, sheet.node.categoryId);
    opener = null;
    dialog?.close();
    await tick();
    foldChip?.focus({ preventScroll: true });
  }
  async function fold() {
    if (!drill.category) return;
    const id = view.left?.categoryId;
    if (id) drill = toggleOthers(drill, id);
    await tick();
    rowsEl?.querySelector<HTMLElement>('[data-id^="others:"]')?.focus({ preventScroll: true });
  }

  const ribbon = (y0: number, y1: number) => {
    const xa = DRILL_BAR_WIDTH;
    const xb = geo.plotWidth - DRILL_BAR_WIDTH;
    const mid = (xa + xb) / 2;
    return `M${xa},${y0} C${mid},${y0} ${mid},${y1} ${xb},${y1}`;
  };
</script>

<section class="fd" bind:this={host} aria-label={m.flow_drill_label()} aria-describedby="{uid}-summary">
  <p id="{uid}-summary" class="sr-only">{summary}</p>

  {#if model.empty}
    <p class="fd-empty">{m.summary_empty()}</p>
  {:else}
    {#if view.level === 2 && view.left}
      <div class="fd-bar">
        <button type="button" class="fd-back" bind:this={backButton} aria-label={m.flow_drill_back()} onclick={goBack}>‹</button>
        <nav class="fd-crumbs" aria-label={m.flow_drill_crumbs()}>
          <button type="button" class="fd-crumb" onclick={goBack}>{m.flow_drill_crumb_root()}</button>
          <span aria-hidden="true">›</span>
          <span class="fd-cur" aria-current="page">{view.crumb}</span>
        </nav>
      </div>
      <div class="fd-head">
        <span class="fd-head-name"><span class="fd-sw" style:background={tone(view.left)} aria-hidden="true"></span><span class="fd-ell">{view.left.name}</span></span>
        <span class="fd-head-amt">
          {m.flow_drill_head_share({ amount: whole(view.left.amount), share: pct(view.left.share) })}
          {#if view.left.planned}<br />{m.flow_drill_planned({ amount: whole(view.left.planned) })}{/if}
        </span>
      </div>
      {#if view.canFold}
        <button type="button" class="fd-chip" bind:this={foldChip} aria-label={m.flow_drill_fold_aria()} onclick={fold}>{m.flow_drill_fold()}</button>
      {/if}
    {:else}
      <div class="fd-bar">
        <div class="fd-seg" role="group" aria-label={m.flow_drill_side()}>
          <button type="button" aria-pressed={drill.side === "out"} onclick={() => pickSide("out")}>{m.flow_drill_side_out()}</button>
          <button type="button" aria-pressed={drill.side === "in"} onclick={() => pickSide("in")}>{m.flow_drill_side_in()}</button>
        </div>
      </div>
      {#if drill.side === "out"}
        <button type="button" class="fd-src" aria-label={m.flow_drill_sources_aria({ amount: money(model.total) })} onclick={() => pickSide("in")}>
          <span class="fd-head">
            <span class="fd-head-name fd-ell">{m.flow_drill_available()}</span>
            <span class="fd-head-amt"><b>{whole(model.total)}</b> · {m.flow_drill_sources()}</span>
          </span>
          <span class="fd-stack" aria-hidden="true">
            {#each sources as s (s.node.id)}
              <i class:fd-hatch={isGap(s.node)} style:flex="{s.amount} 1 0" style:--c={tone(s.node)}></i>
            {/each}
          </span>
          <span class="fd-src-text">
            {#each sources as s, i (s.node.id)}{#if i > 0}{" · "}{/if}<b>{s.node.name}</b> {whole(s.amount)}{/each}
          </span>
        </button>
      {:else}
        <div class="fd-head">
          <span class="fd-head-name">{m.flow_drill_available()}</span>
          <span class="fd-head-amt"><b>{whole(model.total)}</b> · {m.flow_drill_in_caption()}</span>
        </div>
      {/if}
    {/if}

    <div class="fd-chart" bind:clientWidth={measured} bind:this={rowsEl} style:height="{geo.height}px">
      <svg {width} height={geo.height} viewBox="0 0 {width} {geo.height}" aria-hidden="true" focusable="false">
        <defs>
          <pattern id="{uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" class="fd-hatch-bg" />
            <line x1="0" y1="0" x2="0" y2="6" class="fd-hatch-line" />
          </pattern>
        </defs>
        {#each geo.ribbons as r (r.id)}
          <path d={ribbon(r.y0, r.y1)} class="fd-ribbon" class:fd-ribbon-gap={isGap(r.node)} stroke={isGap(r.node) ? `url(#${uid}-hatch)` : tone(r.node)} stroke-width={Math.max(r.width, 1)} />
        {/each}
        {#if view.left}
          <rect x="0" y={geo.left.y0} width={DRILL_BAR_WIDTH} height={Math.max(geo.left.y1 - geo.left.y0, 2)} fill={tone(view.left)} />
        {/if}
        {#each geo.bars as b (b.node.id)}
          {@const mid = (b.y0 + b.y1) / 2}
          {#if Math.abs(mid - b.rowY) > 1}
            <line class="fd-leader" x1={geo.plotWidth} y1={mid} x2={geo.plotWidth + 6} y2={b.rowY} />
          {/if}
          <rect class:fd-gap-bar={isGap(b.node)} x={geo.plotWidth - DRILL_BAR_WIDTH} y={b.y0} width={DRILL_BAR_WIDTH} height={Math.max(b.y1 - b.y0, 2)} fill={fill(b.node)} fill-opacity={isPale(b.node) ? 0.7 : 1} />
        {/each}
      </svg>

      {#if view.left}
        {@const left = view.left}
        <button
          type="button"
          class="fd-left"
          style:top="{Math.min(geo.left.y0, geo.height - DRILL_ROW_HEIGHT)}px"
          style:height="{Math.max(geo.left.y1 - geo.left.y0, DRILL_ROW_HEIGHT)}px"
          aria-label={m.flow_drill_left_label({ name: left.name, amount: money(left.amount) })}
          onclick={(e) => openSheet(left, e.currentTarget)}
        ></button>
      {/if}

      {#each view.rows as row, i (row.node.id)}
        <button
          type="button"
          class="fd-row"
          class:fd-pale={isPale(row.node)}
          data-id={row.node.id}
          style:top="{DRILL_MARGIN + i * DRILL_ROW_HEIGHT}px"
          style:left="{geo.plotWidth - DRILL_BAR_WIDTH - 8}px"
          style:padding-left="{DRILL_BAR_WIDTH + 18}px"
          aria-label={rowLabel(row)}
          onclick={(e) => onRow(row.node, e)}
        >
          <span class="fd-text">
            <span class="fd-name">{row.node.name}</span>
            <span class="fd-amt">{whole(row.node.amount)} · {pct(row.shareBp)}</span>
          </span>
          {#if row.drills}<span class="fd-chev" aria-hidden="true">›</span>{/if}
        </button>
      {/each}
    </div>

    <details class="fd-data">
      <summary><span>{m.flow_drill_data()}</span><span class="fd-data-chev" aria-hidden="true"></span></summary>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="fd-scroll" role="region" tabindex="0" aria-label="{m.flow_drill_data()}: {m.flow_drill_nodes()}">
        <table>
          <caption class="sr-only">{m.flow_drill_nodes()}</caption>
          <thead>
            <tr>
              <th scope="col">{m.flow_drill_col_node()}</th>
              <th scope="col">{m.flow_drill_col_type()}</th>
              <th scope="col">{m.flow_drill_col_amount()}</th>
              <th scope="col">{m.flow_drill_col_share()}</th>
              <th scope="col">{m.flow_drill_col_planned()}</th>
            </tr>
          </thead>
          <tbody>
            {#each tables.nodes as n, k (k)}
              <tr>
                <th scope="row">{n.name}</th>
                <td class="fd-txt">{typeText(n.type)}</td>
                <td>{money(n.amount)}</td>
                <td>{pct(n.shareBp)}</td>
                <td>{n.planned ? money(n.planned) : "–"}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="fd-scroll" role="region" tabindex="0" aria-label="{m.flow_drill_data()}: {m.flow_drill_links()}">
        <table>
          <caption class="sr-only">{m.flow_drill_links()}</caption>
          <thead>
            <tr>
              <th scope="col">{m.flow_drill_col_from()}</th>
              <th scope="col">{m.flow_drill_col_to()}</th>
              <th scope="col">{m.flow_drill_col_amount()}</th>
            </tr>
          </thead>
          <tbody>
            {#each tables.links as l, k (k)}
              <tr>
                <th scope="row">{l.from}</th>
                <td class="fd-txt">{l.to}</td>
                <td>{money(l.amount)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </details>
  {/if}

  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <dialog class="fd-sheet" bind:this={dialog} aria-label={m.flow_drill_sheet()} onclose={onClose} onclick={onDialogClick}>
    {#if sheet}
      <div class="fd-sheet-body">
        <span class="fd-grip" aria-hidden="true"></span>
        <p class="fd-sheet-name"><span class="fd-sw" style:background={tone(sheet.node)} aria-hidden="true"></span><span class="fd-wrap">{sheet.name}</span></p>
        <p class="fd-sheet-amt">{money(sheet.amount)}</p>
        <p class="fd-sheet-share">
          {m.flow_drill_share_total({ share: pct(sheet.shareBp) })}{#if sheet.categoryShareBp !== null}{" · "}{m.flow_drill_share_category({ share: pct(sheet.categoryShareBp), category: view.crumb ?? "" })}{/if}
        </p>
        {#if sheet.planned}<p class="fd-sheet-share">{m.flow_drill_planned({ amount: money(sheet.planned) })}</p>{/if}
        {#if sheet.caption}<p class="fd-sheet-share">{sheet.caption === "drawn" ? m.flow_drill_caption_drawn() : m.flow_drill_caption_saved()}</p>{/if}
        {#if sheet.members.length}
          <ul class="fd-members" aria-label={m.flow_drill_members()}>
            {#each sheet.members as member (member.subcategoryId)}
              <li><span class="fd-wrap">{member.name}</span><span class="fd-amt">{money(member.amount)}</span></li>
            {/each}
          </ul>
        {/if}
        <div class="fd-actions">
          {#if sheet.href}<a class="btn btn-primary" href={sheet.href}>{m.flow_drill_view_operations()}</a>{/if}
          {#if sheet.canUnfold}<button type="button" class="btn btn-secondary" onclick={unfold}>{m.flow_drill_unfold()}</button>{/if}
          <button type="button" class="btn btn-secondary" onclick={() => dialog?.close()}>{m.flow_drill_close()}</button>
        </div>
      </div>
    {/if}
  </dialog>
</section>

<style>
  .fd { min-width: 0; display: grid; gap: var(--space-2); color: var(--ink-body); }
  .fd button:not(.btn) { font: inherit; }
  .fd button:focus-visible, .fd a:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .fd-empty { margin: var(--space-3) 0 0; padding: var(--space-6); background: var(--bg-band); border: 1px solid var(--line-strong); border-radius: var(--radius); font-size: var(--text-sm); color: var(--ink-muted); }
  .fd-ell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fd-wrap { min-width: 0; overflow-wrap: anywhere; }
  .fd-sw { flex: none; width: 10px; height: 10px; border-radius: 2px; background: var(--ink-muted); }

  .fd-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-height: 44px; min-width: 0; }
  .fd-seg { display: inline-flex; border: 1px solid var(--line-strong); border-radius: var(--radius); overflow: hidden; }
  .fd-seg button { min-height: 44px; padding: 0 var(--space-4); background: transparent; border: 0; font-size: var(--text-sm); font-weight: var(--weight-medium); cursor: pointer; color: var(--ink); }
  .fd-seg button[aria-pressed="true"] { background: var(--ink); color: var(--bg-card); }
  .fd-back { display: inline-flex; align-items: center; justify-content: center; flex: none; min-width: 44px; min-height: 44px; background: transparent; border: 1px solid var(--line-strong); border-radius: var(--radius); font-size: 1.25rem; cursor: pointer; color: var(--ink); }
  .fd-crumbs { display: flex; align-items: center; gap: var(--space-2); min-width: 0; flex: 1; font-size: var(--text-sm); }
  .fd-crumb { min-height: 44px; padding: 0 var(--space-1); background: none; border: 0; text-decoration: underline; cursor: pointer; color: var(--ink); }
  .fd-cur { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--weight-semibold); color: var(--ink); }
  .fd-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-2); min-width: 0; font-size: var(--text-sm); }
  .fd-head-name { display: flex; align-items: center; gap: var(--space-2); min-width: 0; font-weight: var(--weight-semibold); color: var(--ink); }
  .fd-head-amt { flex: none; max-width: 60%; font-size: var(--text-xs); color: var(--ink-muted); text-align: right; }
  .fd-head-amt b { color: var(--ink); font-weight: var(--weight-semibold); }
  .fd-chip { justify-self: start; min-height: 44px; padding: 0 var(--space-4); background: transparent; border: 1px solid var(--ink); border-radius: var(--radius); font-size: var(--text-sm); cursor: pointer; color: var(--ink); }

  .fd-src { display: grid; gap: 6px; width: 100%; min-width: 0; min-height: 44px; padding: var(--space-2) 0; background: none; border: 0; text-align: left; cursor: pointer; color: var(--ink); }
  .fd-stack { display: flex; gap: 1px; height: 10px; border-radius: 3px; overflow: hidden; background: var(--line); }
  .fd-stack i { display: block; min-width: 2px; background: var(--c); }
  .fd-stack i.fd-hatch { background: repeating-linear-gradient(45deg, var(--ink-muted) 0 2px, var(--bg-card) 2px 4px); }
  .fd-src-text { font-size: var(--text-xs); line-height: 1.4; color: var(--ink-muted); overflow-wrap: anywhere; }
  .fd-src-text b { color: var(--ink); font-weight: var(--weight-semibold); }

  .fd-chart { position: relative; min-width: 0; max-width: 100%; overflow: hidden; }
  .fd-chart svg { display: block; max-width: 100%; }
  .fd-ribbon { fill: none; stroke-opacity: 0.42; stroke-linecap: butt; }
  .fd-ribbon-gap { stroke-opacity: 1; }
  .fd-hatch-bg { fill: var(--bg-card); }
  .fd-hatch-line { stroke: var(--ink-muted); stroke-width: 2.2; }
  .fd-gap-bar { stroke: var(--ink); stroke-width: 1.5; }
  .fd-leader { stroke: var(--ink-faint); stroke-width: 1; }
  .fd-left { position: absolute; left: 0; width: 44px; padding: 0; background: transparent; border: 0; cursor: pointer; }
  .fd-row { position: absolute; right: 0; display: flex; align-items: center; gap: var(--space-2); height: 44px; min-width: 0; margin: 0; padding-right: var(--space-2); background: transparent; border: 0; text-align: left; cursor: pointer; }
  .fd-row:hover, .fd-left:hover { background: var(--bg-active); }
  .fd-text { display: grid; flex: 1; min-width: 0; gap: 1px; }
  .fd-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: var(--weight-medium); color: var(--ink); }
  .fd-pale .fd-name { font-style: italic; }
  .fd-amt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 11.5px var(--font-mono); color: var(--ink-muted); }
  .fd-chev { flex: none; color: var(--ink-muted); }

  .fd-data summary { display: flex; align-items: center; padding: 0 var(--space-2); min-height: 44px; border-top: 1px solid var(--line); cursor: pointer; font: var(--text-xs) var(--font-mono); text-transform: uppercase; letter-spacing: var(--tracking-label); color: var(--ink); }
  .fd-data summary:hover { background: var(--bg-active); }
  .fd-data summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .fd-data-chev { position: relative; flex: none; width: 1.5rem; height: 1.5rem; }
  .fd-data-chev::before { content: ""; position: absolute; left: 50%; top: 50%; width: 0; height: 0; margin: -4px 0 0 -3px; border-block: 4px solid transparent; border-left: 6px solid currentColor; }
  .fd-data[open] .fd-data-chev { transform: rotate(90deg); }
  .fd-data[open] { display: grid; gap: var(--space-3); }
  .fd-scroll { max-width: 100%; max-height: 20rem; overflow: auto; border: 1px solid var(--line-strong); border-radius: var(--radius); font-size: var(--text-xs); }
  .fd-scroll:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .fd-scroll table { border-collapse: separate; border-spacing: 0; min-width: 100%; }
  .fd-scroll th, .fd-scroll td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; background: var(--bg-card); }
  .fd-scroll thead th { position: sticky; top: 0; z-index: 2; background: var(--bg-sunken); }
  .fd-scroll tbody th { position: sticky; left: 0; z-index: 1; text-align: left; font-family: var(--font-sans); font-weight: var(--weight-medium); }
  .fd-scroll thead th:first-child { left: 0; z-index: 3; text-align: left; }
  .fd-scroll td.fd-txt { text-align: left; font-family: var(--font-sans); }

  /* The bottom sheet: a modal dialog fixed to the bottom edge, ink border on top, no shadow, a 35 % scrim. */
  .fd-sheet { position: fixed; inset: auto 0 0 0; width: 100vw; max-width: 100vw; max-height: 70vh; margin: 0; padding: 0; overflow: auto; color: var(--ink-body); background: var(--bg-card); border: 0; border-top: 1px solid var(--ink); border-radius: var(--radius-card) var(--radius-card) 0 0; }
  .fd-sheet::backdrop { background: color-mix(in srgb, black 35%, transparent); }
  .fd-sheet[open] { animation: fd-up 0.16s ease-out; }
  @keyframes fd-up { from { transform: translateY(40%); opacity: 0; } to { transform: none; opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .fd-sheet[open] { animation: fd-off 0.1s ease-out; } @keyframes fd-off { from { opacity: 0; } to { opacity: 1; } } }
  .fd-sheet-body { display: grid; gap: var(--space-2); min-width: 0; padding: var(--space-4) var(--space-4) calc(var(--space-4) + env(safe-area-inset-bottom)); }
  .fd-grip { justify-self: center; width: 2.5rem; height: 4px; border-radius: 2px; background: var(--line-strong); }
  .fd-sheet-name { display: flex; align-items: center; gap: var(--space-2); min-width: 0; margin: 0; font-weight: var(--weight-semibold); color: var(--ink); }
  .fd-sheet-amt { margin: 0; font-family: var(--font-display); font-size: var(--text-lg); color: var(--ink); }
  .fd-sheet-share { margin: 0; font-size: var(--text-sm); color: var(--ink-muted); overflow-wrap: anywhere; }
  .fd-members { display: grid; gap: var(--space-1); margin: 0; padding: 0; list-style: none; font-size: var(--text-sm); }
  .fd-members li { display: flex; justify-content: space-between; gap: var(--space-3); min-width: 0; }
  .fd-members .fd-amt { flex: none; overflow: visible; }
  .fd-actions { display: grid; gap: var(--space-2); margin-top: var(--space-2); }
  .fd-actions :global(.btn) { min-height: 44px; justify-content: center; }
</style>
