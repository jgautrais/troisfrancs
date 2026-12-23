<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { WorkspaceSummary } from "../lib/api";
  import { requestAdd } from "../lib/app-events";
  import { currentNavKey, MANAGE_KEYS, navPath, type NavCounts } from "../lib/nav";
  import type { Route } from "../lib/routes";
  import { swatchColor } from "../lib/workspace-menu";
  import MenuIcon from "./MenuIcon.svelte";
  import NavSheet from "./NavSheet.svelte";
  import WorkspaceList from "./WorkspaceList.svelte";
  import { countLabel, navLabel } from "./nav-texts";

  /**
   * The navigation below 1100px (DESIGN.md, "Bottom bar and sheets"). `workspace` is the one its links lead to, as for
   * the side menu: null when there is none (not found, or still loading, `ready` false).
   */
  let { ready, route, workspaces, workspace, counts, onswitch, onlogout }: {
    ready: boolean;
    route: Route;
    workspaces: WorkspaceSummary[];
    workspace: WorkspaceSummary | null;
    counts: NavCounts;
    /** A Workspace chosen on a page that stays (Settings). */
    onswitch: (workspace: WorkspaceSummary) => void;
    onlogout: () => void;
  } = $props();

  const current = $derived(currentNavKey(route));
  /** Every page but the home page is reached through the Menu sheet. */
  const inMenu = $derived(current !== null && current !== "home" && (!!workspace || current === "settings"));

  let sheet = $state<"workspaces" | "menu" | null>(null);
  let opener: HTMLElement | null = null;

  function show(which: "workspaces" | "menu", from: HTMLElement) {
    opener = from;
    sheet = which;
  }

  function closed() {
    sheet = null;
    // Safari does not focus a clicked button: the dialog alone would not give the focus back.
    opener?.focus();
  }
</script>

<nav class="bottom-bar" aria-label={m.nav_main_label()} style:--ws={workspace ? swatchColor(workspace.color) : undefined}>
  <a class="item" href={workspace ? navPath("home", workspace.id) : "/"} aria-current={workspace && current === "home" ? "page" : undefined}>
    <MenuIcon name="home" /><span class="text">{navLabel("home")}</span>
  </a>
  <button type="button" class="item workspace" aria-haspopup="dialog" disabled={!ready} onclick={(event) => show("workspaces", event.currentTarget)}>
    <span class="mark" class:none={!workspace} style:background-color={workspace ? swatchColor(workspace.color) : undefined} aria-hidden="true"></span>
    {#if workspace}
      <span class="text"><span class="sr-only">{m.workspace_label()} </span>{workspace.name}</span>
    {:else}
      <span class="text choose">{ready ? m.workspace_choose() : m.workspace_label()}</span>
    {/if}
  </button>
  <button type="button" class="item" disabled={!workspace} aria-label={m.operation_add_floating()} onclick={(event) => requestAdd(event.currentTarget)}>
    <span class="plus"><MenuIcon name="plus" /></span>
  </button>
  <button type="button" class="item" aria-haspopup="dialog" aria-current={inMenu ? "page" : undefined} disabled={!ready} onclick={(event) => show("menu", event.currentTarget)}>
    <MenuIcon name="menu" /><span class="text">{m.nav_menu()}</span>
  </button>
</nav>

{#if sheet === "workspaces"}
  <NavSheet label={m.workspace_list_label()} onclose={closed}>
    {#snippet children(close)}
      <div class="sheet-workspaces">
        <WorkspaceList {workspaces} current={workspace} {route} onstay={onswitch} onclose={close} />
      </div>
    {/snippet}
  </NavSheet>
{:else if sheet === "menu"}
  <NavSheet label={m.nav_menu()} onclose={closed}>
    {#snippet children()}
      {#if workspace}
        <ul>
          {#each ["operations", ...MANAGE_KEYS] as const as key (key)}
            {@const count = key === "operations" ? null : counts[key]}
            <li>
              <a class="line" href={navPath(key, workspace.id)} aria-current={current === key ? "page" : undefined}>
                <MenuIcon name={key} /><span class="name">{navLabel(key)}</span>
                {#if key !== "operations" && count !== null}<span class="count" aria-label={countLabel(key, count)}>{count}</span>{/if}
              </a>
            </li>
          {/each}
        </ul>
      {/if}
      <ul class="user" class:apart={!!workspace}>
        <li>
          <a class="line" href={navPath("settings", "")} aria-current={current === "settings" ? "page" : undefined}>
            <MenuIcon name="settings" /><span class="name">{m.user_settings()}</span>
          </a>
        </li>
        <li>
          <button type="button" class="line" onclick={onlogout}>
            <MenuIcon name="sign-out" /><span class="name">{m.user_sign_out()}</span>
          </button>
        </li>
      </ul>
    {/snippet}
  </NavSheet>
{/if}

<style>
  /* Above the content and the sticky headers, under the toast, the veils and every dialog. */
  .bottom-bar { --mark-ground: var(--bg-paper); position: fixed; z-index: 40; inset: auto 0 0 0; display: flex; align-items: stretch; padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px); background: var(--bg-paper); border-top: 3px solid var(--ws, var(--line-strong)); }
  .item { display: flex; flex: 1 1 0; min-width: 0; height: var(--bar-height); flex-direction: column; align-items: center; justify-content: center; gap: var(--space-1); padding: 0 var(--space-1); color: var(--ink-muted); font: inherit; font-size: var(--text-xs); line-height: 1.2; text-decoration: none; cursor: pointer; background: transparent; border: 0; border-bottom: 2px solid transparent; }
  .item:focus-visible { outline-offset: -2px; }
  .item:disabled { opacity: 0.5; cursor: default; }
  .item[aria-current="page"] { color: var(--ink); font-weight: var(--weight-semibold); border-bottom-color: var(--accent); }
  .text { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .workspace { flex-grow: 1.5; color: var(--ink); }
  .choose { white-space: normal; text-align: center; }
  .mark { flex: none; width: 1rem; height: 1rem; border-radius: var(--radius); }
  .mark.none { border: 1px dashed var(--ink-muted); }
  .plus { display: grid; width: 2.75rem; height: 2.75rem; place-items: center; color: var(--accent-ink); background: var(--accent); border-radius: var(--radius); }
  .plus :global(svg) { width: 1.25rem; height: 1.25rem; }

  ul { margin: 0; padding: 0; list-style: none; }
  .line { --mark-ground: var(--bg-card); display: flex; width: 100%; min-height: 3rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-4); color: var(--ink); font: inherit; font-size: var(--text-base); text-align: left; text-decoration: none; cursor: pointer; background: transparent; border: 0; border-bottom: 1px solid var(--line); }
  .line:focus-visible { outline-offset: -2px; }
  .line[aria-current] { --mark-ground: var(--bg-active); background: var(--bg-active); }
  /* Not on touch screens, where the hover stays on the row under the last tap. */
  @media (hover: hover) { .line:hover { --mark-ground: var(--bg-active); background: var(--bg-active); } }
  .line[aria-current] { font-weight: var(--weight-semibold); box-shadow: inset 3px 0 0 var(--accent); }
  .name { min-width: 0; flex: 1; }
  .count { flex: none; font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-regular); color: var(--ink-muted); }
  .apart { border-top: var(--space-3) solid var(--bg-sunken); }
  .user li:last-child .line { border-bottom: 0; }
  .sheet-workspaces :global(a) { min-height: 3rem; padding-inline: var(--space-4); font-size: var(--text-base); }
  .sheet-workspaces :global(a:focus-visible) { outline-offset: -2px; }
  .sheet-workspaces :global(a[aria-current]) { background: var(--bg-active); box-shadow: inset 3px 0 0 var(--accent); }
</style>
