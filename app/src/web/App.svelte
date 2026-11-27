<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "./paraglide/messages";

  let version = $state("");

  onMount(async () => {
    try {
      const res = await fetch("/api/health");
      if (res.ok) version = (await res.json()).version;
    } catch {
      // The footer falls back to "unavailable".
    }
  });
</script>

<div class="flex min-h-screen flex-col">
  <header class="border-b border-surface-muted">
    <nav aria-label={m.nav_main_label()} class="mx-auto flex max-w-2xl items-center px-4 py-4">
      <span class="text-xl font-semibold text-accent">{m.app_name()}</span>
    </nav>
  </header>

  <main class="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
    <h1 class="text-3xl font-semibold text-accent">{m.app_name()}</h1>
    <p class="mt-4 rounded-card bg-surface-muted p-4 text-ink-muted">{m.app_tagline()}</p>
  </main>

  <footer class="border-t border-surface-muted">
    <p class="mx-auto max-w-2xl px-4 py-4 text-sm text-ink-muted">
      {version ? m.footer_version({ version }) : m.footer_version_unknown()}
    </p>
  </footer>
</div>
