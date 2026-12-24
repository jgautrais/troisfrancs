<script lang="ts">
  import { tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import type { OpenSession } from "../../shared/open-sessions";
  import type { SessionStatus } from "../../shared/session-limits";
  import { closeOtherSessions, closeSession, fetchOpenSessions } from "../lib/api";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatDateTime } from "../lib/format";
  import { latestOnly } from "../lib/latest";
  import { deviceShape, rowAfter } from "../lib/open-sessions";

  /** Where the User is signed in, and the way to sign the other places out. */
  let { session, passwordChanges }: { session: SessionStatus; passwordChanges: number } = $props();

  let rows = $state<OpenSession[] | null>(null);
  let failed = $state(false);
  let closeFailed = $state(false);
  let busy = $state(false);
  let heading = $state<HTMLHeadingElement>();
  let list = $state<HTMLUListElement>();
  const latest = latestOnly();

  const others = $derived(rows?.some((row) => !row.current) ?? false);
  const idle = $derived(session.idle);
  const max = $derived(session.max);

  async function load() {
    const isLatest = latest();
    const out = await fetchOpenSessions();
    if (!isLatest()) return;
    if ("sessions" in out) rows = out.sessions;
    else if (out.failure === "absent") rows = null;
    failed = "failure" in out && out.failure === "error";
  }

  // A new password and new limits can both close sessions.
  $effect(() => {
    void [idle, max, passwordChanges];
    untrack(load);
  });

  function device(row: OpenSession) {
    const shape = deviceShape(row);
    if (shape.kind === "both") return m.open_sessions_device(shape);
    if (shape.kind === "browser") return m.open_sessions_unknown_system(shape);
    if (shape.kind === "os") return m.open_sessions_unknown_browser(shape);
    return m.open_sessions_unknown();
  }

  const date = (value: string) => formatDateTime(value, currentLocale.value);
  const address = (row: OpenSession) => row.ipAddress ?? m.open_sessions_ip_unknown();

  /** Closes, reads the list again, and puts the focus on what `focus` finds: the row that had it may be gone. */
  async function act(run: () => Promise<string | null>, focus: () => HTMLElement | null | undefined) {
    if (busy) return;
    busy = true;
    closeFailed = false;
    const code = await run();
    // Already closed elsewhere: the new list says so.
    if (code === null || code === "session_not_found") {
      await load();
      await tick();
      focus()?.focus();
    } else closeFailed = true;
    busy = false;
  }

  function closeOne(id: string) {
    const next = rowAfter(rows ?? [], id);
    void act(
      () => closeSession(id),
      () => list?.querySelector<HTMLElement>(`[data-close="${next && CSS.escape(next)}"]`) ?? heading,
    );
  }

  const closeAll = () => void act(closeOtherSessions, () => heading);
</script>

{#if rows || failed}
  <div class="panel flex flex-col gap-5" role="group" aria-labelledby="security-open-sessions">
    <h3 id="security-open-sessions" class="label" tabindex="-1" bind:this={heading}>{m.open_sessions_title()}</h3>
    {#if failed}<p role="alert" class="alert alert-danger">{m.error_generic()}</p>{/if}
    {#if rows}
      <ul bind:this={list} class="m-0 flex list-none flex-col p-0">
        {#each rows as row (row.id)}
          <li class="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 not-first:border-t not-first:border-line">
            <div class="flex flex-wrap items-baseline gap-x-3">
              <strong class="wrap-anywhere">{device(row)}</strong>
              {#if row.current}<span class="text-sm text-ink-muted">{m.open_sessions_current()}</span>{/if}
            </div>
            <dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 text-sm">
              <dt class="text-ink-muted">{m.open_sessions_signed_in()}</dt>
              <dd class="m-0 font-mono text-xs">{date(row.createdAt)}</dd>
              <dt class="text-ink-muted">{m.open_sessions_last_activity()}</dt>
              <dd class="m-0 font-mono text-xs">{date(row.lastActivityAt)}</dd>
              <dt class="text-ink-muted">{m.open_sessions_ip()}</dt>
              <dd class="m-0 wrap-anywhere">{address(row)}</dd>
            </dl>
            {#if !row.current}
              <button type="button" class="btn btn-secondary self-start max-[760px]:self-stretch" data-close={row.id} aria-disabled={busy}
                aria-label={m.open_sessions_close_named({ device: device(row), address: address(row), date: date(row.createdAt) })}
                onclick={() => closeOne(row.id)}>{m.open_sessions_close()}</button>
            {/if}
          </li>
        {/each}
      </ul>
      {#if closeFailed}<p role="alert" class="alert alert-danger">{m.error_generic()}</p>{/if}
      {#if others}
        <button type="button" class="btn btn-secondary self-start max-[760px]:self-stretch" aria-disabled={busy} onclick={closeAll}>{m.open_sessions_close_others()}</button>
      {/if}
    {/if}
  </div>
{/if}
