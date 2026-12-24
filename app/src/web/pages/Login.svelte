<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { callbackErrorKey, fetchConfig, signIn, startOidc, type AccessConfig, type ErrorKey } from "../lib/api";
  import { oidcReturn, signInTarget } from "../lib/session-address";
  import AuthForm from "./AuthForm.svelte";

  let email = $state("");
  let password = $state("");
  let error = $state<ErrorKey | null>(null);
  let config = $state<AccessConfig | null>(null);
  // The identity provider sends people back here with ?error=<code> when it could not sign them in.
  let oidcError = $state<ErrorKey | null>(callbackErrorKey(new URLSearchParams(location.search).get("error")));

  onMount(async () => {
    // If the settings cannot be read, show the form: the server decides anyway.
    config = await fetchConfig().catch(() => ({ allowSignup: false, passwordLogin: true, oidc: null, version: "", releaseUrl: null }));
  });

  async function submit() {
    error = await signIn(email, password);
    if (!error) location.assign(signInTarget(location.search));
  }

  async function signInWithOidc() {
    const result = await startOidc(oidcReturn(location.search));
    if ("error" in result) oidcError = result.error;
    else location.assign(result.url);
  }
</script>

{#if config && !config.passwordLogin}
  <div class="mx-auto w-full max-w-md">
    <h1 class="text-3xl">{m.login_title()}</h1>
    {#if !config.oidc}<p class="mt-4 text-ink-muted">{m.login_password_disabled()}</p>{/if}
  </div>
{:else if config}
  <AuthForm title={m.login_title()} submitLabel={m.login_submit()} onsubmit={submit} {error}>
    <label class="label flex flex-col gap-2">{m.field_email()}
      <input name="email" type="email" bind:value={email} required autocomplete="username" class="input" />
    </label>
    <label class="label flex flex-col gap-2">{m.field_password()}
      <input name="password" type="password" bind:value={password} required autocomplete="current-password" class="input" />
    </label>
  </AuthForm>
{/if}
<div class="mx-auto mt-4 flex w-full max-w-md flex-col gap-4">
  {#if config?.oidc}
    {#if oidcError}
      <p role="alert" class="alert alert-danger">{m[oidcError]()}</p>
    {/if}
    <button type="button" onclick={signInWithOidc} class="btn btn-secondary">
      {m.login_oidc_submit({ name: config.oidc.name })}
    </button>
  {/if}
  {#if config?.allowSignup}
    <p><a href="/signup" class="text-ink underline">{m.login_signup_link()}</a></p>
  {/if}
</div>
