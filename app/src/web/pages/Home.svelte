<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { CurrentUser } from "../lib/api";

  let { user }: { user: CurrentUser } = $props();
</script>

<h1 class="text-3xl font-semibold text-accent">{m.home_greeting({ name: user.name })}</h1>
<p class="mt-4 rounded-card bg-surface-muted p-4 text-ink-muted">{m.app_tagline()}</p>
