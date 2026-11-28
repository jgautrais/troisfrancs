<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { callbackErrorKey, fetchConfig, signIn, startOidc, type AccessConfig, type ErrorKey } from "../lib/api";
  import AuthForm from "./AuthForm.svelte";

  let email = $state("");
  let password = $state("");
  let error = $state<ErrorKey | null>(null);
  let config = $state<AccessConfig | null>(null);
  // The identity provider sends people back here with ?error=<code> when it could not sign them in.
  let oidcError = $state<ErrorKey | null>(callbackErrorKey(new URLSearchParams(location.search).get("error")));

  onMount(async () => {
    // If the settings cannot be read, show the form: the server decides anyway.
    config = await fetchConfig().catch(() => ({ allowSignup: false, passwordLogin: true, oidc: null }));
  });

  async function submit() {
    error = await signIn(email, password);
    if (!error) location.assign("/");
  }

  async function signInWithOidc() {
    const result = await startOidc();
    if ("error" in result) oidcError = result.error;
    else location.assign(result.url);
  }
</script>

{#if config && !config.passwordLogin}
  <h1 class="text-3xl font-semibold text-accent">{m.login_title()}</h1>
  {#if !config.oidc}<p class="mt-4 text-ink-muted">{m.login_password_disabled()}</p>{/if}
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
{#if config?.oidc}
  {#if oidcError}
    <p role="alert" class="mt-4 max-w-md rounded-card bg-surface-muted p-3 text-red-600">{m[oidcError]()}</p>
  {/if}
  <button type="button" onclick={signInWithOidc} class="mt-4 rounded-card border border-accent px-4 py-2 font-medium text-accent">
    {m.login_oidc_submit({ name: config.oidc.name })}
  </button>
{/if}
{#if config?.allowSignup}
  <p class="mt-4"><a href="/signup" class="text-accent underline">{m.login_signup_link()}</a></p>
{/if}
