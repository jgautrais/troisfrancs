<script lang="ts">
  import { m } from "../paraglide/messages";
  import { createWorkspace, deleteWorkspace, updateWorkspace, type WorkspaceSummary } from "../lib/api";
  import { workspacePath } from "../lib/routes";
  import { sortWorkspaces, swatchColor } from "../lib/workspace-menu";
  import { download, jsonExportUrl, type ExportErrorKey } from "../lib/export";
  import { confirmationMatches, firstUnusedSwatch, limitReached, validateName, workspaceErrorKey } from "../lib/workspace-form";
  import SwatchPicker from "../components/SwatchPicker.svelte";

  /** `workspaces` is the list the header selector shows too: changes go through `onchange`, so both stay in step. */
  let { workspaces, lastWorkspaceId, onchange }: {
    workspaces: WorkspaceSummary[];
    lastWorkspaceId: string | null;
    onchange: (list: WorkspaceSummary[]) => void;
  } = $props();

  const text = (key: string, params?: Record<string, string>) =>
    (m as unknown as Record<string, (p?: Record<string, string>) => string>)[key](params);

  const sorted = $derived(sortWorkspaces(workspaces));
  const isLast = $derived(workspaces.length <= 1);

  // Creation
  let newName = $state("");
  let newColor = $state<string | null>(null);
  let createError = $state<string | null>(null);
  let creating = $state(false);
  const shownColor = $derived(newColor ?? firstUnusedSwatch(workspaces));

  async function create(event: SubmitEvent) {
    event.preventDefault();
    createError = limitReached(workspaces) ? "workspace_error_limit" : validateName(newName, workspaces);
    if (createError) return;
    creating = true;
    const out = await createWorkspace({ name: newName.trim(), ...(newColor ? { color: newColor } : {}) });
    creating = false;
    if ("code" in out) {
      createError = workspaceErrorKey(out.code);
      return;
    }
    location.assign(workspacePath(out.workspace.id));
  }

  // Editing one workspace
  let editing = $state<string | null>(null);
  let renameValue = $state("");
  let renameError = $state<string | null>(null);
  let colorError = $state<string | null>(null);
  /** Changing it redraws the colour pickers: a refused choice must not stay selected. */
  let pickerEpoch = $state(0);

  function edit(w: WorkspaceSummary) {
    editing = editing === w.id ? null : w.id;
    renameValue = w.name;
    renameError = null;
    colorError = null;
    exportError = null;
  }

  const replace = (updated: WorkspaceSummary) => onchange(workspaces.map((w) => (w.id === updated.id ? updated : w)));

  async function rename(event: SubmitEvent, w: WorkspaceSummary) {
    event.preventDefault();
    renameError = validateName(renameValue, workspaces, w.id);
    if (renameError) return;
    const out = await updateWorkspace(w.id, { name: renameValue.trim() });
    if ("code" in out) renameError = workspaceErrorKey(out.code);
    else replace(out.workspace);
  }

  async function recolor(w: WorkspaceSummary, color: string) {
    colorError = null;
    const out = await updateWorkspace(w.id, { color });
    if ("code" in out) {
      colorError = workspaceErrorKey(out.code);
      pickerEpoch++;
    } else replace(out.workspace);
  }

  // Export
  let exporting = $state(false);
  let exportError = $state<{ id: string; key: ExportErrorKey } | null>(null);

  async function exportJson(w: WorkspaceSummary) {
    exporting = true;
    exportError = null;
    const key = await download(jsonExportUrl(w.id));
    if (key) exportError = { id: w.id, key };
    exporting = false;
  }

  // Deletion
  let dialog = $state<HTMLDialogElement>();
  let target = $state<WorkspaceSummary | null>(null);
  let typed = $state("");
  let deleteError = $state<string | null>(null);
  const canDelete = $derived(!!target && confirmationMatches(typed, target.name));

  function askDelete(w: WorkspaceSummary) {
    target = w;
    typed = "";
    deleteError = null;
    dialog?.showModal();
  }

  async function confirmDelete(event: SubmitEvent) {
    event.preventDefault();
    if (!target || !canDelete) return;
    const gone = target;
    const code = await deleteWorkspace(gone.id, typed);
    if (code) {
      deleteError = workspaceErrorKey(code);
      return;
    }
    dialog?.close();
    target = null;
    editing = null;
    onchange(workspaces.filter((w) => w.id !== gone.id));
    // The workspace being worked in is gone: `/` picks another one.
    if (gone.id === lastWorkspaceId) location.assign("/");
  }
</script>

<p class="m-0 text-ink-muted">{m.workspaces_intro()}</p>

<section aria-labelledby="ws-list" class="panel flex flex-col">
  <h3 id="ws-list" class="label mb-3">{m.workspaces_list_label()}</h3>
  <ul class="m-0 list-none border-t border-line p-0">
    {#each sorted as w (w.id)}
      <li class="border-b border-line" data-workspace={w.name}>
        <div class="flex items-center gap-3 py-3">
          <span class="dot" style:background-color={swatchColor(w.color)} aria-hidden="true"></span>
          <a href={workspacePath(w.id)} class="min-w-0 flex-1 wrap-anywhere text-ink">{w.name}</a>
          <button type="button" class="btn btn-secondary text-sm" aria-expanded={editing === w.id}
            aria-label={m.workspace_edit_aria({ name: w.name })} onclick={() => edit(w)}>
            {editing === w.id ? m.workspace_close() : m.workspace_edit()}
          </button>
        </div>
        {#if editing === w.id}
          <div class="flex flex-col gap-5 border-t border-line bg-band p-4">
            <form class="flex flex-col gap-2" onsubmit={(e) => rename(e, w)} novalidate>
              <label class="label flex flex-col gap-2">{m.workspace_name_label()}
                <input name="rename" class="input" bind:value={renameValue} aria-invalid={renameError ? "true" : undefined} autocomplete="off" />
              </label>
              {#if renameError}<p role="alert" class="alert alert-danger">{text(renameError)}</p>{/if}
              <button type="submit" class="btn btn-primary self-start">{m.workspace_rename_submit()}</button>
            </form>
            {#key pickerEpoch}
              <SwatchPicker name={`color-${w.id}`} legend={m.workspace_color_label()} value={w.color} onchoose={(key) => recolor(w, key)} />
            {/key}
            {#if colorError}<p role="alert" class="alert alert-danger">{text(colorError)}</p>{/if}
            <div class="flex flex-col gap-2 border-t border-line pt-4">
              <button type="button" class="btn btn-secondary self-start" disabled={exporting} onclick={() => exportJson(w)}>{m.export_json()}</button>
              {#if exportError?.id === w.id}<p role="alert" class="alert alert-danger">{text(exportError.key)}</p>{/if}
            </div>
            <div class="flex flex-col gap-2 border-t border-line pt-4">
              <button type="button" class="btn btn-secondary self-start" disabled={isLast} aria-describedby={isLast ? `last-${w.id}` : undefined}
                onclick={() => askDelete(w)}>{m.workspace_delete()}</button>
              {#if isLast}<p id="last-{w.id}" class="text-sm text-ink-muted">{m.workspace_delete_last()}</p>{/if}
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</section>

<section aria-labelledby="ws-new" class="panel">
  <h3 id="ws-new" class="label mb-3">{m.workspaces_create_title()}</h3>
  <form class="flex flex-col gap-5" onsubmit={create} novalidate>
    <label class="label flex flex-col gap-2">{m.workspace_name_label()}
      <input name="name" class="input" bind:value={newName} aria-invalid={createError ? "true" : undefined} autocomplete="off" />
    </label>
    <SwatchPicker name="new-color" legend={m.workspace_color_label()} value={shownColor} onchoose={(key) => (newColor = key)} />
    {#if createError}<p role="alert" class="alert alert-danger">{text(createError)}</p>{/if}
    <button type="submit" class="btn btn-primary self-start" disabled={creating}>{m.workspace_create_submit()}</button>
  </form>
</section>

<dialog bind:this={dialog} class="dialog" aria-labelledby="ws-del-title" onclose={() => (target = null)}>
  {#if target}
    <form class="flex flex-col gap-4" onsubmit={confirmDelete}>
      <h2 id="ws-del-title" class="text-xl wrap-anywhere">{m.workspace_delete_title({ name: target.name })}</h2>
      <p class="alert alert-danger">{m.workspace_delete_warning()}</p>
      <label class="label flex flex-col gap-2"><span>{m.workspace_delete_confirm_label()} <span class="typed-name wrap-anywhere">{target.name}</span></span>
        <input name="confirm" class="input" bind:value={typed} autocomplete="off" />
      </label>
      {#if deleteError}<p role="alert" class="alert alert-danger">{text(deleteError)}</p>{/if}
      <div class="flex flex-wrap gap-3">
        <button type="submit" class="btn btn-primary" disabled={!canDelete}>{m.workspace_delete_submit()}</button>
        <button type="button" class="btn btn-secondary" onclick={() => dialog?.close()}>{m.workspace_cancel()}</button>
      </div>
    </form>
  {/if}
</dialog>
