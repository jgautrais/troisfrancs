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

<h1 class="text-3xl font-semibold text-accent">{title}</h1>
{#if intro}<p class="mt-4 text-ink-muted">{intro}</p>{/if}
<form class="mt-6 flex max-w-md flex-col gap-4" onsubmit={submit}>
  {@render children()}
  {#if error}
    <p role="alert" class="rounded-card bg-surface-muted p-3 text-red-600">{m[error]()}</p>
  {/if}
  <button type="submit" disabled={busy} class="rounded-card bg-accent px-4 py-2 font-medium text-surface disabled:opacity-60">
    {submitLabel}
  </button>
</form>
