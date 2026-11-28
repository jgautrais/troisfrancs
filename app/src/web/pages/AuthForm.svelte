<script lang="ts">
  import type { Snippet } from "svelte";
  import { m } from "../paraglide/messages";
  import type { ErrorKey } from "../lib/api";

  let { title, intro, submitLabel, onsubmit, error, children }: {
    title: string;
    intro?: string;
    submitLabel: string;
    onsubmit: () => Promise<void>;
    error: ErrorKey | null;
    children: Snippet;
  } = $props();

  let busy = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    try {
      await onsubmit();
    } finally {
      busy = false;
    }
  }
</script>

<div class="mx-auto w-full max-w-md border border-ink bg-card p-6 rounded-card">
  <h1 class="text-3xl">{title}</h1>
  {#if intro}<p class="mt-4 text-ink-muted">{intro}</p>{/if}
  <form class="mt-6 flex flex-col gap-5" onsubmit={submit}>
    {@render children()}
    {#if error}
      <p role="alert" class="alert alert-danger">{m[error]()}</p>
    {/if}
    <button type="submit" disabled={busy} class="btn btn-primary w-full">{submitLabel}</button>
  </form>
</div>
