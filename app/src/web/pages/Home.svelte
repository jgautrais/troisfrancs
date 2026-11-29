<script lang="ts">
  import { m } from "../paraglide/messages";
  import type { CurrentUser, WorkspaceSummary } from "../lib/api";

  let { user, workspace }: { user: CurrentUser; workspace: WorkspaceSummary } = $props();
</script>

<section class="mx-auto max-w-3xl" data-workspace={workspace.id}>
  <p class="label flex items-center gap-3"><span class="section-no">01</span>{m.app_name()}</p>
  <h1 class="mt-4 text-3xl">{m.home_greeting({ name: user.name })}</h1>
  <p class="mt-6 border border-line-strong bg-band p-4 text-ink-muted rounded-field">{m.app_tagline()}</p>
</section>
