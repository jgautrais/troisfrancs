<script lang="ts">
  import { m } from "../paraglide/messages";
  import { createAdmin, type ErrorKey } from "../lib/api";
  import AuthForm from "./AuthForm.svelte";

  let name = $state("");
  let email = $state("");
  let password = $state("");
  let token = $state("");
  let error = $state<ErrorKey | null>(null);

  async function submit() {
    error = await createAdmin({ name, email, password, token });
    if (!error) location.assign("/login");
  }
</script>

<AuthForm title={m.setup_title()} intro={m.setup_intro()} submitLabel={m.setup_submit()} onsubmit={submit} {error}>
  <label class="flex flex-col gap-1">{m.field_name()}
    <input name="name" bind:value={name} required maxlength="100" autocomplete="name" class="rounded-card border border-surface-muted bg-surface p-2" />
  </label>
  <label class="flex flex-col gap-1">{m.field_email()}
    <input name="email" type="email" bind:value={email} required autocomplete="email" class="rounded-card border border-surface-muted bg-surface p-2" />
  </label>
  <label class="flex flex-col gap-1">{m.field_password()}
    <input name="password" type="password" bind:value={password} required minlength="10" maxlength="128" autocomplete="new-password" class="rounded-card border border-surface-muted bg-surface p-2" />
    <span class="text-sm text-ink-muted">{m.field_password_hint()}</span>
  </label>
  <label class="flex flex-col gap-1">{m.field_token()}
    <input name="token" bind:value={token} required autocomplete="off" class="rounded-card border border-surface-muted bg-surface p-2 font-mono" />
  </label>
</AuthForm>
