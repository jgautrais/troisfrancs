<script lang="ts">
  import { onMount } from "svelte";

  let version = $state("");

  onMount(async () => {
    const res = await fetch("/api/health");
    if (res.ok) version = (await res.json()).version;
  });
</script>

<main class="mx-auto max-w-2xl px-4 py-16">
  <h1 class="text-3xl font-semibold text-accent">Trois Francs</h1>
  <p class="mt-4 rounded-card bg-surface-muted p-4 text-ink-muted">Budgeting, simply.</p>
  {#if version}
    <p class="mt-12 text-sm text-ink-muted">v{version}</p>
  {/if}
</main>
