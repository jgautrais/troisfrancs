<script lang="ts">
  import { untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { m } from "../paraglide/messages";
  import { savePreferences, saveLocale, type CurrentUser, type InstalledVersion, type Release, type WorkspaceSummary } from "../lib/api";
  import type { SessionStatus } from "../../shared/session-limits";
  import { changeLocale, changePreference, type Preferences } from "../lib/preferences";
  import { applyLocale, currentLocale } from "../lib/current-locale.svelte";
  import { SETTINGS_SECTIONS, settingsPath, type SettingsSection } from "../lib/routes";
  import { plainToast, type ToastData } from "../lib/toast";
  import MenuIcon from "../components/MenuIcon.svelte";
  import Toast from "../components/Toast.svelte";
  import VersionLine from "../components/VersionLine.svelte";
  import Security from "./Security.svelte";
  import Workspaces from "./Workspaces.svelte";

  let { user, session, onsession, onsigninagain, section, installed, newer, workspaces, lastWorkspaceId, onworkspaces }: {
    user: CurrentUser;
    session: SessionStatus;
    onsession: (session: SessionStatus) => void;
    onsigninagain: () => Promise<unknown> | undefined;
    /** Null at `/settings`. */
    section: SettingsSection | null;
    installed: InstalledVersion | null | undefined;
    newer: Release | null;
    workspaces: WorkspaceSummary[];
    lastWorkspaceId: string | null;
    onworkspaces: (list: WorkspaceSummary[]) => void;
  } = $props();

  /** On a phone `/settings` is the list alone; on a wider screen the preferences sit beside it. */
  const phone = new MediaQuery("max-width: 760px");
  const shown = $derived(section ?? (phone.current ? null : "preferences"));

  const titles: Record<SettingsSection, () => string> = {
    preferences: () => m.settings_preferences(),
    workspaces: () => m.nav_workspaces(),
    security: () => m.settings_security(),
    about: () => m.settings_about(),
  };

  let preferences = $state<Preferences>(untrack(() => ({ ...user.preferences })));
  let toast = $state<ToastData | null>(null);

  /** Saved at once; the switch goes back to its previous state when the request fails. */
  async function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    const previous = preferences;
    preferences = { ...preferences, [key]: value };
    const out = await changePreference(previous, key, value, savePreferences);
    preferences = out.preferences;
    // A change of language draws the page again, from the user.
    user.preferences = out.preferences;
    toast = plainToast(out.saved ? m.settings_saved() : m.settings_save_failed());
  }

  /** The language changes once the server has saved it (the whole app re-renders then); on failure nothing changes. */
  async function chooseLocale(locale: "fr" | "en") {
    const out = await changeLocale(currentLocale.value, locale, saveLocale);
    if (!out.saved) {
      toast = plainToast(m.settings_save_failed());
      return;
    }
    user.locale = out.locale;
    applyLocale(out.locale);
  }

  const switches = [
    { key: "transfersInNet", label: () => m.settings_transfers_in_net(), help: () => m.settings_transfers_in_net_help() },
  ] as const;
</script>

<div class="settings" class:settings-index={section === null}>
  <div class="settings-side">
    <h1 class="settings-title">{m.settings_title()}</h1>
    <nav class="panel settings-list" aria-label={m.settings_title()}>
      {#each SETTINGS_SECTIONS as key (key)}
        <a class="settings-link" href={settingsPath(key)} aria-current={shown === key ? "page" : undefined}>
          <MenuIcon name={key} />
          <span>{titles[key]()}</span>
        </a>
      {/each}
    </nav>
  </div>

  {#if shown}
    <section class="settings-section" aria-labelledby="settings-section-title">
      {#if section}
        <a class="settings-back" href="/settings"><span aria-hidden="true">‹</span> {m.settings_title()}</a>
      {/if}
      <h2 id="settings-section-title" class="text-2xl">{titles[shown]()}</h2>

      {#if shown === "preferences"}
        <div class="panel flex flex-col gap-8">
          <div class="flex flex-col gap-3">
            <h3 id="settings-language" class="label">{m.settings_language()}</h3>
            <div class="flex flex-wrap gap-2" role="group" aria-labelledby="settings-language">
              {#each ["fr", "en"] as const as code}
                <button type="button" onclick={() => chooseLocale(code)} aria-pressed={currentLocale.value === code}
                  class="btn min-w-0 flex-1 {currentLocale.value === code ? 'btn-primary' : 'btn-secondary'}">{code === "fr" ? "Français" : "English"}</button>
              {/each}
            </div>
          </div>
          <div class="flex flex-col gap-4 border-t border-line pt-4">
            {#each switches as item (item.key)}
              <label class="repeat-switch items-start" data-testid="pref-{item.key}">
                <input type="checkbox" role="switch" class="sr-only" checked={preferences[item.key]}
                  aria-describedby="pref-{item.key}-help"
                  onchange={(event) => change(item.key, event.currentTarget.checked)} />
                <span class="repeat-track" aria-hidden="true"><span class="repeat-thumb"></span></span>
                <span class="repeat-text min-w-0 pt-[2px]">
                  <span class="repeat-name">{item.label()}</span>
                  <span id="pref-{item.key}-help" class="repeat-state">{item.help()}</span>
                </span>
              </label>
            {/each}
          </div>
        </div>
      {:else if shown === "workspaces"}
        <Workspaces {workspaces} {lastWorkspaceId} onchange={onworkspaces} />
      {:else if shown === "security"}
        <Security {user} {session} {onsession} {onsigninagain} />
      {:else}
        <div class="panel"><VersionLine {installed} {newer} spread /></div>
      {/if}
    </section>
  {/if}
</div>

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
