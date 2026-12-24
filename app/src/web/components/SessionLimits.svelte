<script lang="ts">
  import { tick } from "svelte";
  import { m } from "../paraglide/messages";
  import {
    lengthensSession,
    SESSION_IDLE_VALUES,
    SESSION_MAX_VALUES,
    type SessionIdle,
    type SessionMax,
    type SessionStatus,
  } from "../../shared/session-limits";
  import { errorKey, saveSessionLimits, type ErrorKey } from "../lib/api";
  import { plainToast, type ToastData } from "../lib/toast";
  import SelectMenu from "./SelectMenu.svelte";
  import Toast from "./Toast.svelte";

  /** The two limits of the User's sessions. A shorter one is saved at once, a longer one asks for a proof first. */
  let { session, onsession, onsigninagain }: {
    session: SessionStatus;
    onsession: (session: SessionStatus) => void;
    onsigninagain: () => Promise<unknown> | undefined;
  } = $props();

  type Patch = { sessionIdle?: SessionIdle; sessionMax?: SessionMax };

  const idleLabels: Record<SessionIdle, () => string> = {
    "15m": () => m.session_15m(),
    "1h": () => m.session_1h(),
    "8h": () => m.session_8h(),
    never: () => m.session_never(),
  };
  const maxLabels: Record<SessionMax, () => string> = { "1d": () => m.session_1d(), "7d": () => m.session_7d(), "30d": () => m.session_30d() };

  /** Longer values waiting for the password. */
  let draft = $state<Patch>({});
  /** Values being saved, shown before the server answers. */
  let saving = $state<Patch>({});
  let password = $state("");
  let passwordInput = $state<HTMLInputElement>();
  let error = $state<ErrorKey | null>(null);
  let signInAgain = $state(false);
  let busy = $state(false);
  let toast = $state<ToastData | null>(null);
  /** One save at a time: the answers come back in order. */
  let queue: Promise<unknown> = Promise.resolve();

  const saved = $derived({ sessionIdle: session.idle, sessionMax: session.max });
  const shown = $derived({ ...saved, ...saving, ...draft });
  const waiting = $derived(Object.keys(draft).length > 0);

  const limits = (values: Required<Patch>) => ({ idle: values.sessionIdle, max: values.sessionMax });

  function save(patch: Patch, proof?: string) {
    const run = async () => {
      const out = await saveSessionLimits(patch, proof);
      if ("session" in out) onsession(out.session);
      return out;
    };
    const done = queue.then(run, run);
    queue = done;
    return done;
  }

  async function choose(key: keyof Patch, value: string) {
    error = null;
    signInAgain = false;
    const current = { ...saved, ...saving };
    const next = { ...current, [key]: value } as Required<Patch>;
    const rest = { ...draft };
    delete rest[key];
    draft = rest;
    if (value === current[key]) return;
    if (lengthensSession(limits(current), limits(next)) && session.confirm === "password") {
      draft = { ...rest, [key]: value };
      // The value is not saved yet: the password asked for must be seen, on a phone too.
      await tick();
      passwordInput?.focus();
      return;
    }
    const patch = { [key]: value } as Patch;
    saving = { ...saving, ...patch };
    const out = await save(patch);
    const left = { ...saving };
    if (left[key] === value) delete left[key];
    saving = left;
    if ("session" in out) toast = plainToast(m.settings_saved());
    else if (out.code === "recent_sign_in_required") signInAgain = true;
    else toast = plainToast(m.settings_save_failed());
  }

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    error = null;
    busy = true;
    const patch = { ...draft };
    const out = await save(patch, password);
    busy = false;
    if ("session" in out) {
      cancel();
      toast = plainToast(m.settings_saved());
    } else error = errorKey(out.code === "too_many_attempts" ? 429 : 0, { error: out.code });
  }

  async function signInAgainNow() {
    try {
      await onsigninagain();
    } catch {
      toast = plainToast(m.error_generic());
    }
  }

  function cancel() {
    draft = {};
    password = "";
    error = null;
  }
</script>

<div class="panel flex flex-col gap-5" role="group" aria-labelledby="security-session">
  <h3 id="security-session" class="label">{m.session_title()}</h3>
  {#if session.fixed}
    <dl class="m-0 flex flex-col gap-3">
      <div>
        <dt class="label">{m.session_idle()}</dt>
        <dd class="m-0">{idleLabels[session.idle]()}</dd>
      </div>
      <div>
        <dt class="label">{m.session_max()}</dt>
        <dd class="m-0">{maxLabels[session.max]()}</dd>
      </div>
    </dl>
  {:else}
    <div class="flex flex-col gap-2">
      <span id="session-idle-label" class="label">{m.session_idle()}</span>
      <SelectMenu id="session-idle" labelledBy="session-idle-label" label={m.session_idle()} value={shown.sessionIdle}
        options={SESSION_IDLE_VALUES.map((v) => ({ value: v, label: idleLabels[v]() }))} onchange={(v) => choose("sessionIdle", v)} />
    </div>
    <div class="flex flex-col gap-2">
      <span id="session-max-label" class="label">{m.session_max()}</span>
      <SelectMenu id="session-max" labelledBy="session-max-label" label={m.session_max()} value={shown.sessionMax}
        options={SESSION_MAX_VALUES.map((v) => ({ value: v, label: maxLabels[v]() }))} onchange={(v) => choose("sessionMax", v)} />
    </div>
    {#if waiting}
      <form class="flex flex-col gap-4 border-t border-line pt-4" onsubmit={confirm}>
        <label class="label flex flex-col gap-2">{m.field_current_password()}
          <input name="session-password" type="password" bind:this={passwordInput} bind:value={password} required autocomplete="current-password" class="input" />
        </label>
        {#if error}<p role="alert" class="alert alert-danger">{m[error]()}</p>{/if}
        <div class="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} class="btn btn-primary max-[760px]:flex-1">{m.session_confirm()}</button>
          <button type="button" disabled={busy} class="btn btn-secondary max-[760px]:flex-1" onclick={cancel}>{m.session_cancel()}</button>
        </div>
      </form>
    {/if}
    {#if signInAgain}
      <div class="flex flex-col items-start gap-3 border-t border-line pt-4">
        <p role="alert" class="m-0">{m.session_sign_in_again()}</p>
        <button type="button" class="btn btn-secondary max-[760px]:self-stretch" onclick={signInAgainNow}>{m.session_sign_in_again_button()}</button>
      </div>
    {/if}
  {/if}
</div>

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
