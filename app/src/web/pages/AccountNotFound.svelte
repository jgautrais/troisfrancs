<script lang="ts">
  import { m } from "../paraglide/messages";
  import { workspacePath } from "../lib/routes";

  let { workspaceId }: { workspaceId: string } = $props();
</script>

<section class="mx-auto max-w-3xl">
  <p class="label flex items-center gap-3"><span class="section-no">404</span>{m.app_name()}</p>
  <h1 class="mt-4 text-3xl">{m.account_not_found_title()}</h1>
  <p class="mt-6 text-ink-muted">{m.account_not_found_text()}</p>
  <a href={workspacePath(workspaceId)} class="btn btn-primary mt-6 inline-flex no-underline">{m.account_not_found_back()}</a>
</section>
