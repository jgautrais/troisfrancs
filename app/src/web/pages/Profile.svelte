<script lang="ts">
  import { m } from "../paraglide/messages";
  import { changePassword, type ErrorKey } from "../lib/api";
  import AuthForm from "./AuthForm.svelte";

  let current = $state("");
  let next = $state("");
  let revokeOthers = $state(false);
  let error = $state<ErrorKey | null>(null);
  let done = $state(false);

  async function submit() {
    done = false;
    error = await changePassword(current, next, revokeOthers);
    if (!error) {
      done = true;
      current = "";
      next = "";
    }
  }
</script>

<AuthForm title={m.profile_title()} submitLabel={m.profile_password_submit()} onsubmit={submit} {error}>
  <h2 class="text-xl font-semibold">{m.profile_password_title()}</h2>
  <label class="flex flex-col gap-1">{m.field_current_password()}
    <input name="current" type="password" bind:value={current} required autocomplete="current-password" class="rounded-card border border-surface-muted bg-surface p-2" />
  </label>
  <label class="flex flex-col gap-1">{m.field_new_password()}
    <input name="new" type="password" bind:value={next} required minlength="10" maxlength="128" autocomplete="new-password" class="rounded-card border border-surface-muted bg-surface p-2" />
    <span class="text-sm text-ink-muted">{m.field_password_hint()}</span>
  </label>
  <label class="flex items-center gap-2">
    <input type="checkbox" bind:checked={revokeOthers} /> {m.profile_revoke_others()}
  </label>
  {#if done}<p role="status" class="rounded-card bg-surface-muted p-3">{m.profile_password_done()}</p>{/if}
</AuthForm>
