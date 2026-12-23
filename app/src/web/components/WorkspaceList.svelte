<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { WorkspaceSummary } from "../lib/api";
  import { twinPath } from "../lib/nav";
  import type { Route } from "../lib/routes";
  import { sortWorkspaces, swatchColor } from "../lib/workspace-menu";

  /**
   * The Workspaces to choose from. Choosing another one keeps the page (`twinPath`); on Settings the page stays and
   * `onstay` is told; choosing the current one only closes the list (`onclose`).
   */
  let { workspaces, current, route, onstay, onclose }: {
    workspaces: WorkspaceSummary[];
    current: WorkspaceSummary | null;
    route: Route;
    onstay: (workspace: WorkspaceSummary) => void;
    onclose: () => void;
  } = $props();

  function choose(event: MouseEvent, workspace: WorkspaceSummary) {
    const stays = twinPath(route, workspace.id, !!current) === null;
    // A click that opens another tab keeps its usual meaning.
    if (workspace.id !== current?.id && (!stays || event.metaKey || event.ctrlKey || event.shiftKey)) return;
    event.preventDefault();
    onclose();
    if (workspace.id !== current?.id) onstay(workspace);
  }
</script>

<ul aria-label={m.workspace_list_label()}>
  {#each sortWorkspaces(workspaces) as workspace (workspace.id)}
    {@const isCurrent = workspace.id === current?.id}
    <li>
      <a href={twinPath(route, workspace.id, !!current) ?? `/w/${encodeURIComponent(workspace.id)}`} data-item class="menu-item"
        aria-current={isCurrent ? "true" : undefined} onclick={(event) => choose(event, workspace)}>
        <span class="dot" style:background-color={swatchColor(workspace.color)} aria-hidden="true"></span>
        <span class="name">{workspace.name}</span>
        {#if isCurrent}
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
            <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2" />
          </svg>
        {/if}
      </a>
    </li>
  {/each}
</ul>

<style>
  ul { margin: 0; padding: 0; list-style: none; }
  li + li { border-top: 1px solid var(--line); }
  a { min-height: 2.75rem; }
  .name { min-width: 0; flex: 1; overflow-wrap: anywhere; }
  svg { flex: none; }
</style>
