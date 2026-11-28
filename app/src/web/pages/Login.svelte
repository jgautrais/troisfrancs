<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchConfig, signIn, type AccessConfig, type ErrorKey } from "../lib/api";
  import AuthForm from "./AuthForm.svelte";

  let email = $state("");
  let password = $state("");
  let error = $state<ErrorKey | null>(null);
  let config = $state<AccessConfig | null>(null);

  onMount(async () => {
    // If the settings cannot be read, show the form: the server decides anyway.
    config = await fetchConfig().catch(() => ({ allowSignup: false, passwordLogin: true }));
  });

  async function submit() {
    error = await signIn(email, password);
    if (!error) location.assign("/");
  }
</script>

{#if config && !config.passwordLogin}
  <h1 class="text-3xl font-semibold text-accent">{m.login_title()}</h1>
  <p class="mt-4 text-ink-muted">{m.login_password_disabled()}</p>
{:else if config}
  <AuthForm title={m.login_title()} submitLabel={m.login_submit()} onsubmit={submit} {error}>
    <label class="flex flex-col gap-1">{m.field_email()}
      <input name="email" type="email" bind:value={email} required autocomplete="username" class="rounded-card border border-surface-muted bg-surface p-2" />
    </label>
    <label class="flex flex-col gap-1">{m.field_password()}
      <input name="password" type="password" bind:value={password} required autocomplete="current-password" class="rounded-card border border-surface-muted bg-surface p-2" />
    </label>
  </AuthForm>
{/if}
{#if config?.allowSignup}
  <p class="mt-4"><a href="/signup" class="text-accent underline">{m.login_signup_link()}</a></p>
{/if}
