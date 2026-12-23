<script lang="ts">
  import { m } from "../paraglide/messages";
  import { accountsPath, categoriesPath } from "../lib/routes";

  /**
   * What a workspace without any Budget is told, on the home page and on the Budgets page: one state at a time, the first
   * missing prerequisite, else how to make a Budget.
   */
  let { workspaceId, state, place, oncreate }: {
    workspaceId: string;
    state: "no-account" | "no-category" | "ready";
    /** The Budgets page links to the accounts (the home page has its own button) and words the last step its own way. */
    place: "home" | "page";
    oncreate: (opener: HTMLElement) => void;
  } = $props();

  const steps = $derived([m.budget_empty_step_category(), m.budget_empty_step_amount(), place === "home" ? m.budget_empty_step_follow_home() : m.budget_empty_step_follow_page()]);
</script>

{#if state === "no-account"}
  <p>{m.budget_empty_need_account()}{#if place === "page"}{" "}<a href={accountsPath(workspaceId)}>{m.budget_empty_need_account_link()}</a>{/if}</p>
{:else if state === "no-category"}
  <p>{m.budget_page_need_category()} <a href={categoriesPath(workspaceId)}>{m.budget_page_need_category_link()}</a></p>
{:else}
  <p>{m.budget_empty_intro()}</p>
  <ol class="steps">
    {#each steps as step (step)}<li>{step}</li>{/each}
  </ol>
  <button type="button" class="btn btn-primary" data-testid="add-budget" onclick={(e) => oncreate(e.currentTarget)}>{m.budget_page_create()}</button>
{/if}

<style>
  /* The numbers hang in the margin of the list: the wrapped lines of a step stay aligned. */
  .steps { display: grid; gap: var(--space-2); margin: 0; padding: 0 0 0 1.8rem; list-style: decimal; text-align: left; color: var(--ink-body); }
  .steps li { text-wrap: pretty; }
  .steps li::marker { font-family: var(--font-mono); color: var(--ink-muted); }
  p a { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
</style>
