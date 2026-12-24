<script lang="ts">
  import { m } from "../paraglide/messages";
  import { PAYEE_NAME_MAX, validatePayeeName, type PayeeNode } from "../lib/payee-manage";
  import { operationsFilterHref } from "../lib/operations-link";
  import NameForm from "./NameForm.svelte";

  /** The right pane: the selected payee, its operations, the field to rename it, the way to merge it (when there is another one) and to delete it. `onrename` answers null, or the message key of an error. */
  let { payee, workspaceId, siblings, opsLabel, onrename, onmerge, onremove }: {
    payee: PayeeNode;
    workspaceId: string;
    /** The other payees, for the uniqueness of the name. */
    siblings: { id: string; name: string }[];
    opsLabel: (count: number) => string;
    onrename: (name: string) => Promise<string | null>;
    onmerge: (opener: HTMLElement) => void;
    onremove: (opener: HTMLElement) => void;
  } = $props();
</script>

<div class="detail">
  <header class="head">
    <h2 class="name">{payee.name}</h2>
    {#if payee.operationCount > 0}
      <a class="count link" href={operationsFilterHref(workspaceId, { payee: payee.id })}>{opsLabel(payee.operationCount)}</a>
    {:else}
      <span class="count">{opsLabel(payee.operationCount)}</span>
    {/if}
  </header>

  <section class="section" aria-labelledby="payee-name-title">
    <h3 id="payee-name-title" class="label">{m.payee_section_name()}</h3>
    <NameForm id="payee-rename" label={m.payee_rename_label()} submit={m.payee_save()} value={payee.name} {siblings} ownId={payee.id}
      validate={validatePayeeName} maxlength={PAYEE_NAME_MAX} fallbackError="payee_error_generic" onsubmit={onrename} />
  </section>

  {#if siblings.length > 0}
    <section class="section actions">
      <button type="button" class="btn btn-secondary" onclick={(e) => onmerge(e.currentTarget)}>{m.payee_merge_button()}</button>
    </section>
  {/if}

  <section class="section actions">
    <button type="button" class="btn btn-danger" onclick={(e) => onremove(e.currentTarget)}>{m.payee_delete_button()}</button>
  </section>
</div>

<style>
  .detail { min-width: 0; }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-3); padding-bottom: var(--space-4); }
  .name { flex: 1 1 8rem; min-width: 0; margin: 0; font-size: var(--text-2xl); overflow-wrap: anywhere; }
  .count { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .link { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; }
  .link:hover { background: var(--bg-active); }
  a.count.link:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .section { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-5) 0; border-top: 1px solid var(--line-strong); }
  .actions { align-items: flex-start; }
</style>
