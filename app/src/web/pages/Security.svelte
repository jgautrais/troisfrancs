<script lang="ts">
  import { m } from "../paraglide/messages";
  import { changePassword, type CurrentUser, type ErrorKey } from "../lib/api";
  import type { SessionStatus } from "../../shared/session-limits";
  import OpenSessions from "../components/OpenSessions.svelte";
  import SessionLimits from "../components/SessionLimits.svelte";

  let { user, session, onsession, onsigninagain }: {
    user: CurrentUser;
    session: SessionStatus;
    onsession: (session: SessionStatus) => void;
    onsigninagain: () => Promise<unknown> | undefined;
  } = $props();

  let current = $state("");
  let next = $state("");
  let revokeOthers = $state(false);
  let error = $state<ErrorKey | null>(null);
  let done = $state(false);
  let busy = $state(false);
  /** Password changes made here: each one can close sessions. */
  let passwordChanges = $state(0);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    done = false;
    busy = true;
    try {
      error = await changePassword(current, next, revokeOthers);
    } finally {
      busy = false;
    }
    if (!error) {
      done = true;
      passwordChanges++;
      current = "";
      next = "";
    }
  }
</script>

<div class="panel flex flex-col gap-3">
  <p class="m-0 wrap-anywhere">{m.user_signed_in_as({ email: user.email })}</p>
  {#if !user.hasPassword}
    <p class="m-0 text-ink-muted">{m.security_no_password()}</p>
  {/if}
</div>

{#if user.hasPassword}
  <form class="panel flex flex-col gap-5" aria-labelledby="security-password" onsubmit={submit}>
    <h3 id="security-password" class="label">{m.profile_password_title()}</h3>
    <label class="label flex flex-col gap-2">{m.field_current_password()}
      <input name="current" type="password" bind:value={current} required autocomplete="current-password" class="input" />
    </label>
    <label class="label flex flex-col gap-2">{m.field_new_password()}
      <input name="new" type="password" bind:value={next} required minlength="10" maxlength="128" autocomplete="new-password" class="input" />
      <span class="font-sans text-sm font-normal normal-case tracking-normal text-ink-muted">{m.field_password_hint()}</span>
    </label>
    <label class="flex min-h-11 items-center gap-2">
      <input type="checkbox" bind:checked={revokeOthers} /> {m.profile_revoke_others()}
    </label>
    {#if done}<p role="status" class="alert alert-ok">{m.profile_password_done()}</p>{/if}
    {#if error}<p role="alert" class="alert alert-danger">{m[error]()}</p>{/if}
    <button type="submit" disabled={busy} class="btn btn-primary self-start max-[760px]:self-stretch">{m.profile_password_submit()}</button>
  </form>
{/if}

<SessionLimits {session} {onsession} {onsigninagain} />

<OpenSessions {session} {passwordChanges} />
