<script lang="ts">
  import { m } from "../paraglide/messages";
  import { signUp, type ErrorKey } from "../lib/api";
  import AuthForm from "./AuthForm.svelte";

  let name = $state("");
  let email = $state("");
  let password = $state("");
  let error = $state<ErrorKey | null>(null);

  async function submit() {
    error = await signUp({ name, email, password });
    // Sign-up opens a session: go straight to the home page.
    if (!error) location.assign("/");
  }
</script>

<AuthForm title={m.signup_title()} submitLabel={m.signup_submit()} onsubmit={submit} {error}>
  <label class="label flex flex-col gap-2">{m.field_name()}
    <input name="name" bind:value={name} required maxlength="100" autocomplete="name" class="input" />
  </label>
  <label class="label flex flex-col gap-2">{m.field_email()}
    <input name="email" type="email" bind:value={email} required autocomplete="email" class="input" />
  </label>
  <label class="label flex flex-col gap-2">{m.field_password()}
    <input name="password" type="password" bind:value={password} required minlength="10" maxlength="128" autocomplete="new-password" class="input" />
    <span class="font-sans text-sm font-normal normal-case tracking-normal text-ink-muted">{m.field_password_hint()}</span>
  </label>
</AuthForm>
<p class="mx-auto mt-4 w-full max-w-md"><a href="/login" class="text-ink underline">{m.signup_login_link()}</a></p>
