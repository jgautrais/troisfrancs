<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { WorkspaceSummary } from "../lib/api";
  import { requestAdd } from "../lib/app-events";
  import { currentNavKey, MANAGE_KEYS, navPath, type ManageKey, type NavCounts } from "../lib/nav";
  import type { Route } from "../lib/routes";
  import { swatchColor } from "../lib/workspace-menu";
  import { dismissable } from "../actions/dismissable";
  import { menuKeys } from "../actions/menu-keys";
  import Logo from "./Logo.svelte";
  import MenuIcon from "./MenuIcon.svelte";
  import SideAccounts from "./SideAccounts.svelte";
  import WorkspaceList from "./WorkspaceList.svelte";
  import { countLabel, navLabel } from "./nav-texts";

  /**
   * The navigation of a wide screen (DESIGN.md, "Side menu"). `workspace` is the one its links lead to: of the address,
   * or the last used one on Settings; null when there is none (not found, or still loading).
   */
  let { signedIn, route, workspaces, workspace, counts, folded, onfold, onswitch, onlogout }: {
    signedIn: boolean;
    route: Route;
    workspaces: WorkspaceSummary[];
    workspace: WorkspaceSummary | null;
    counts: NavCounts;
    folded: boolean;
    onfold: (folded: boolean) => void;
    /** A Workspace chosen on a page that stays (Settings). */
    onswitch: (workspace: WorkspaceSummary) => void;
    onlogout: () => void;
  } = $props();

  const current = $derived(currentNavKey(route));
  let selector = $state<HTMLDetailsElement>();

  function closeSelector() {
    if (!selector) return;
    selector.open = false;
    selector.querySelector("summary")?.focus();
  }

  /** The folded menu names its icons beside the one under the pointer or with the focus. */
  let tip = $state<{ text: string; top: number; left: number } | null>(null);
  function showTip(event: Event) {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    if (!folded || !target || target.closest("details[open]")) {
      tip = null;
      return;
    }
    const box = target.getBoundingClientRect();
    tip = { text: target.dataset.tip!, top: box.top + box.height / 2, left: box.right + 6 };
  }
  const hideTip = () => (tip = null);
</script>

<svelte:window onkeydown={(event) => event.key === "Escape" && hideTip()} />

<!-- `marked`: false when the page is marked elsewhere (the row of the account on screen). -->
{#snippet entry(key: ManageKey, workspaceId: string, marked: boolean)}
  {@const count = counts[key]}
  <a class="line" href={navPath(key, workspaceId)} aria-current={marked && current === key ? "page" : undefined} data-tip={navLabel(key)}>
    <MenuIcon name={key} /><span class="text">{navLabel(key)}</span>
    {#if count !== null}<span class="count text" aria-label={countLabel(key, count)}>{count}</span>{/if}
  </a>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -- the names follow the pointer and the focus over the icons -->
<nav class="side" class:folded id="side-menu" aria-label={m.nav_main_label()} style:--ws={workspace ? swatchColor(workspace.color) : undefined}
  onpointerover={showTip} onpointerleave={hideTip} onfocusin={showTip} onfocusout={hideTip} onclick={hideTip}>
  <div class="brand-row">
    <a class="brand" href="/" aria-label={m.app_name()}><Logo /><span class="text">troisfrancs</span></a>
    <button type="button" class="toggle" aria-expanded={!folded} aria-controls="side-menu"
      aria-label={folded ? m.nav_expand() : m.nav_collapse()} data-tip={m.nav_expand()} onclick={() => onfold(!folded)}>
      <svg viewBox="0 0 14 14" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true" focusable="false">
        <path d="M1.75 1.75h10.5v10.5H1.75zM5 1.75v10.5" /><path d={folded ? "M7.75 5l2 2-2 2" : "M9.75 5l-2 2 2 2"} />
      </svg>
    </button>
  </div>
  {#if signedIn}
    {#if workspace}
      <details class="selector" bind:this={selector} use:dismissable use:menuKeys ontoggle={hideTip}>
        <summary data-tip={workspace.name}>
          <span class="dot" style:background-color={swatchColor(workspace.color)} aria-hidden="true"></span>
          <span class="text name"><span class="sr-only">{m.workspace_label()} </span>{workspace.name}</span>
          <span class="chevron" aria-hidden="true"></span>
        </summary>
        <div class="list">
          <WorkspaceList {workspaces} current={workspace} {route} onstay={onswitch} onclose={closeSelector} />
        </div>
      </details>
    {/if}
    <div class="add">
      <button type="button" class="btn btn-primary" disabled={!workspace} aria-label={m.operation_add_floating()}
        data-tip={`${m.operation_add_floating()} (n)`} onclick={(event) => requestAdd(event.currentTarget)}>
        {#if folded}<MenuIcon name="plus" />{:else}<span>{m.operation_add_floating()}</span><kbd aria-hidden="true">n</kbd>{/if}
      </button>
    </div>
  {/if}

  <div class="pages" onscroll={hideTip}>
    {#if workspace}
      <ul>
        {#each ["home", "operations"] as const as key (key)}
          <li>
            <a class="line" href={navPath(key, workspace.id)} aria-current={current === key ? "page" : undefined} data-tip={navLabel(key)}>
              <MenuIcon name={key} /><span class="text">{navLabel(key)}</span>
            </a>
          </li>
        {/each}
      </ul>
      <div class="group" id="side-manage"><span class="text">{m.nav_manage()}</span></div>
      <ul class="manage" aria-labelledby="side-manage">
        {#each MANAGE_KEYS as key (key)}
          {#if key === "accounts"}
            <SideAccounts workspaceId={workspace.id} {route} {folded}>
              {#snippet link(marked: boolean)}{@render entry(key, workspace!.id, marked)}{/snippet}
            </SideAccounts>
          {:else}
            <li>{@render entry(key, workspace.id, true)}</li>
          {/if}
        {/each}
      </ul>
    {/if}
  </div>

  {#if signedIn}
    <div class="foot">
      <a class="line" href="/settings" aria-current={current === "settings" ? "page" : undefined} data-tip={m.user_settings()}>
        <MenuIcon name="settings" /><span class="text">{m.user_settings()}</span>
      </a>
      <button type="button" class="line" onclick={onlogout} data-tip={m.user_sign_out()}>
        <MenuIcon name="sign-out" /><span class="text">{m.user_sign_out()}</span>
      </button>
    </div>
  {/if}
</nav>

{#if tip && folded}
  <div class="side-tip" aria-hidden="true" style:top="{tip.top}px" style:left="{tip.left}px">{tip.text}</div>
{/if}

<style>
  .side { --mark-ground: var(--bg-paper); position: sticky; top: 0; z-index: 35; display: flex; flex: none; flex-direction: column; align-self: flex-start; width: var(--side-width); height: 100dvh; background: var(--bg-paper); border-top: 3px solid var(--ws, var(--line-strong)); border-right: 1px solid var(--line-strong); }
  /* A window too low for the fixed parts: the menu scrolls away with the page, so that nothing is out of reach. */
  @media (max-height: 30rem) { .side { position: static; height: auto; } }
  .side :is(a, button, summary):focus-visible { outline-offset: -2px; }
  ul { margin: 0; padding: 0; list-style: none; }

  .brand-row { display: flex; flex: none; align-items: center; justify-content: space-between; padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4); }
  .brand { display: inline-flex; min-height: 2.75rem; align-items: center; gap: var(--space-3); color: var(--ink); font-family: var(--font-display); font-size: var(--text-lg); font-weight: var(--weight-semibold); letter-spacing: var(--tracking-display); text-decoration: none; }
  .toggle { display: grid; width: 2.75rem; height: 2.75rem; flex: none; place-items: center; color: var(--ink); cursor: pointer; background: transparent; border: 0; border-radius: var(--radius); }
  .toggle:hover { background: var(--bg-active); }

  .selector { position: relative; flex: none; border-block: 1px solid var(--line); }
  summary { display: flex; min-height: 3rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-4); color: var(--ink); font-size: var(--text-sm); font-weight: var(--weight-semibold); list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { background: var(--bg-active); }
  .name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chevron { flex: none; width: 0.5rem; height: 0.5rem; border: solid currentColor; border-width: 0 1.5px 1.5px 0; translate: 0 -2px; rotate: 45deg; }
  .list { position: absolute; z-index: 1; inset: 100% -1px auto 0; max-height: min(24rem, calc(100dvh - 9rem)); overflow-y: auto; overscroll-behavior: contain; background: var(--bg-card); border: 1px solid var(--ink); border-left: 0; }

  .add { flex: none; padding: var(--space-3); border-bottom: 1px solid var(--line); }
  .add .btn { width: 100%; gap: var(--space-2); padding-inline: var(--space-2); font-size: var(--text-sm); white-space: nowrap; }
  kbd { padding: 0 var(--space-1); font-family: var(--font-mono); font-size: var(--text-xs); line-height: 1.4; border: 1px solid currentColor; border-radius: var(--radius); }

  /* Only the pages scroll: the workspace, the add button and the bottom lines stay in reach. */
  .pages { display: flex; min-height: 0; flex: 1; flex-direction: column; overflow-y: auto; overscroll-behavior: contain; }
  .pages > * { flex: none; }
  /* The list of accounts shrinks to what the other four entries leave, never under its own floor. */
  .pages > .manage { display: flex; flex: 0 1 auto; flex-direction: column; min-height: 0; }
  .manage > li { flex: none; }
  .line { display: flex; width: 100%; min-height: 2.75rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-4); color: var(--ink); font: inherit; font-size: var(--text-sm); text-align: left; text-decoration: none; cursor: pointer; background: transparent; border: 0; border-bottom: 1px solid var(--line); }
  .line:hover { --mark-ground: var(--bg-active); background: var(--bg-active); }
  .line[aria-current] { font-weight: var(--weight-semibold); background: var(--bg-active); box-shadow: inset 3px 0 0 var(--accent); }
  .line > .text { min-width: 0; flex: 1; }
  .line > .count { flex: none; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-regular); color: var(--ink-muted); }
  .group { padding: var(--space-4) var(--space-4) var(--space-2); font-family: var(--font-mono); font-size: var(--text-xs); letter-spacing: var(--tracking-label); text-transform: uppercase; color: var(--ink-muted); border-bottom: 1px solid var(--line); }
  .foot { flex: none; border-top: 1px solid var(--line-strong); }
  .foot .line:last-child { border-bottom: 0; }

  /* Folded: a column of icons. What is not drawn stays for the screen reader, so no accessible name changes. */
  .folded .brand-row { flex-direction: column; gap: var(--space-1); padding: var(--space-2) 0; }
  .folded .text, .folded .chevron { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .folded .line > .text { flex: none; }
  .folded summary, .folded .line { position: relative; justify-content: center; gap: 0; padding: 0; }
  .folded summary .dot { width: 1rem; height: 1rem; }
  .folded .list { inset: -1px auto auto 100%; width: 15rem; border-left: 1px solid var(--ink); }
  .folded .add { display: flex; justify-content: center; padding: var(--space-2) 0; }
  .folded .add .btn { width: 2.75rem; padding: 0; }
  .folded .group { height: var(--space-3); padding: 0; }

  .side-tip { position: fixed; z-index: 55; padding: var(--space-1) var(--space-2); translate: 0 -50%; color: var(--bg-paper); background: var(--ink); border-radius: var(--radius); font-size: var(--text-xs); white-space: nowrap; pointer-events: none; }
</style>
