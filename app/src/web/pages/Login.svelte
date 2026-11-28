<script lang="ts">
  import { m } from "../paraglide/messages";
  import { signIn, type ErrorKey } from "../lib/api";
  import AuthForm from "./AuthForm.svelte";

  let email = $state("");
  let password = $state("");
  let error = $state<ErrorKey | null>(null);

  async function submit() {
    error = await signIn(email, password);
    if (!error) location.assign("/");
  }
</script>

<AuthForm title={m.login_title()} submitLabel={m.login_submit()} onsubmit={submit} {error}>
  <label class="flex flex-col gap-1">{m.field_email()}
    <input name="email" type="email" bind:value={email} required autocomplete="username" class="rounded-card border border-surface-muted bg-surface p-2" />
  </label>
  <label class="flex flex-col gap-1">{m.field_password()}
    <input name="password" type="password" bind:value={password} required autocomplete="current-password" class="rounded-card border border-surface-muted bg-surface p-2" />
  </label>
</AuthForm>
