<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchAccountList } from "../lib/api";
  import { sortAccounts, type AccountWithBalances } from "../lib/accounts";
  import { onDataChanged, onWrote } from "../lib/app-events";
  import { readFlag, writeFlag } from "../lib/device-state";
  import { latestOnly } from "../lib/latest";
  import { accountPath, type Route } from "../lib/routes";
  import { ACCOUNT_LIST_FOLDED, cutEdges, markedRow, revealScroll } from "../lib/side-accounts";
  import { localToday } from "../lib/today";
  import { swatchColor } from "../lib/workspace-menu";
  import Amount from "./Amount.svelte";

  /**
   * The Accounts item of the side menu: the link to the page (drawn by the menu, `link`), the button that folds the list
   * and the accounts with their balance. `folded` is the whole menu: the link alone then.
   */
  let { workspaceId, route, folded, link }: { workspaceId: string; route: Route; folded: boolean; link: Snippet<[boolean]> } = $props();

  let accounts = $state<AccountWithBalances[]>([]);
  let closed = $state(readFlag(ACCOUNT_LIST_FOLDED));
  let list = $state<HTMLUListElement>();
  let edges = $state({ above: false, below: false });

  const listable = $derived(!folded && accounts.length > 0);
  const marked = $derived(markedRow(route, accounts.map((a) => a.id), listable && !closed));

  const latest = latestOnly();
  let loadedDay = "";
  async function load() {
    const isLatest = latest();
    const day = localToday();
    const result = await fetchAccountList(workspaceId, day);
    // A failed read leaves the list as it was; the link to the page works either way.
    if (!result || !isLatest()) return;
    loadedDay = day;
    accounts = sortAccounts(result.accounts);
  }

  let shownId = "";
  $effect(() => {
    const id = workspaceId;
    untrack(() => {
      if (id !== shownId) accounts = [];
      shownId = id;
      void load();
    });
  });

  onMount(() => {
    const stops = [onDataChanged(() => void load()), onWrote(() => void load())];
    return () => stops.forEach((stop) => stop());
  });

  function measure() {
    if (list) edges = cutEdges(list);
  }

  /** Shows the row of the account on screen by scrolling the list alone, never the page. */
  function reveal() {
    const row = list?.querySelector<HTMLElement>('[aria-current="page"]')?.parentElement;
    if (list && row) list.scrollTop = revealScroll(list, { top: row.offsetTop, height: row.offsetHeight });
  }

  // When the list appears (arrival on a page, unfolding), not at each new balance.
  $effect(() => {
    if (!list || closed) return;
    const node = list;
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    void tick().then(() => {
      reveal();
      measure();
    });
    return () => watch.disconnect();
  });

  $effect(() => {
    void accounts;
    void tick().then(measure);
  });

  function toggle() {
    closed = !closed;
    writeFlag(ACCOUNT_LIST_FOLDED, closed);
  }
</script>

<svelte:window onfocus={() => loadedDay && loadedDay !== localToday() && load()} />

<li class="accounts" class:listed={listable && !closed} style:--rows={accounts.length}>
  <div class="head">
    {@render link(marked === null)}
    {#if listable}
      <button type="button" class="chevron" aria-expanded={!closed} aria-controls="side-accounts" aria-label={m.nav_accounts_list()} onclick={toggle}>
        <span aria-hidden="true"></span>
      </button>
    {/if}
  </div>
  {#if listable}
    <div class="frame" hidden={closed} data-above={edges.above ? "" : undefined} data-below={edges.below ? "" : undefined}>
      <ul id="side-accounts" bind:this={list} onscroll={measure} aria-label={m.nav_accounts_list()}>
        {#each accounts as account (account.id)}
          <li>
            <a href={accountPath(workspaceId, account.id)} aria-current={marked === account.id ? "page" : undefined}>
              <span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span>
              <span class="name" title={account.name}>{account.name}</span>
              <Amount value={account.balance} currency={account.currency} kind="balance" />
            </a>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</li>

<style>
  /* The list takes what the other entries leave, never under three rows; then the pages zone of the menu scrolls. */
  .accounts { --row: 2.25rem; --floor: calc(min(var(--rows), 3) * var(--row)); display: flex; flex: 0 1 auto; flex-direction: column; min-height: 2.75rem; }
  .accounts.listed { min-height: calc(2.75rem + var(--floor) + 1px); }
  @media (pointer: coarse) { .accounts { --row: 2.75rem; } }
  .head { display: flex; flex: none; }
  .head > :global(.line) { min-width: 0; flex: 1; }
  .chevron { display: grid; width: 2.75rem; flex: none; place-items: center; color: var(--ink); cursor: pointer; background: transparent; border: 0; border-left: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  .chevron:hover { background: var(--bg-active); }
  .chevron span { width: 0.5rem; height: 0.5rem; border: solid currentColor; border-width: 0 1.5px 1.5px 0; translate: 0 -2px; rotate: 45deg; }
  .chevron[aria-expanded="true"] span { translate: 0 2px; rotate: 225deg; }

  .frame { position: relative; display: flex; flex: 0 1 auto; flex-direction: column; min-height: calc(var(--floor) + 1px); border-bottom: 1px solid var(--line); }
  .frame[hidden] { display: none; }
  /* Cut without a shadow: an ink rule on the edge where rows are hidden. */
  .frame[data-above]::before, .frame[data-below]::after { content: ""; position: absolute; z-index: 1; right: 0; left: 0; height: 3px; background: var(--ink); pointer-events: none; }
  .frame[data-above]::before { top: 0; }
  .frame[data-below]::after { bottom: 0; }
  ul { position: relative; min-height: 0; margin: 0; padding: 0; overflow: hidden auto; overscroll-behavior: contain; list-style: none; background: var(--bg-sunken); }
  a { display: flex; height: var(--row); align-items: center; gap: var(--space-2); padding: 0 var(--space-3) 0 var(--space-4); color: var(--ink); font-size: var(--text-xs); text-decoration: none; }
  a:hover, a[aria-current] { background: var(--bg-active); }
  a[aria-current] { font-weight: var(--weight-semibold); box-shadow: inset 3px 0 0 var(--accent); }
  .name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  a > :global(.amount) { flex: none; font-size: var(--text-xs); }
</style>
