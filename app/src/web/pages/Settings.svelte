<script lang="ts">
  import { untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { savePreferences, saveLocale, type CurrentUser, type InstalledVersion, type Release } from "../lib/api";
  import { changeLocale, changePreference, type Preferences } from "../lib/preferences";
  import { applyLocale, currentLocale } from "../lib/current-locale.svelte";
  import { plainToast, type ToastData } from "../lib/toast";
  import Toast from "../components/Toast.svelte";
  import VersionLine from "../components/VersionLine.svelte";

  let { user, installed, newer }: { user: CurrentUser; installed: InstalledVersion | null | undefined; newer: Release | null } = $props();

  let preferences = $state<Preferences>(untrack(() => ({ ...user.preferences })));
  let toast = $state<ToastData | null>(null);

  /** Saved at once; the switch goes back to its previous state when the request fails. */
  async function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    const previous = preferences;
    preferences = { ...preferences, [key]: value };
    const out = await changePreference(previous, key, value, savePreferences);
    preferences = out.preferences;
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
    { key: "addButton", label: () => m.settings_add_button(), help: null },
  ] as const;
</script>

<div class="panel mx-auto flex w-full max-w-md flex-col gap-8">
  <h1 class="text-3xl">{m.settings_title()}</h1>

  <section class="flex flex-col gap-3" aria-labelledby="settings-language">
    <h2 id="settings-language" class="flex items-center gap-3 text-xl"><span class="section-no">01</span>{m.settings_language()}</h2>
    <div class="flex flex-wrap gap-2" role="group" aria-labelledby="settings-language">
      {#each ["fr", "en"] as const as code}
        <button type="button" onclick={() => chooseLocale(code)} aria-pressed={currentLocale.value === code}
          class="btn min-w-0 flex-1 {currentLocale.value === code ? 'btn-primary' : 'btn-secondary'}">{code === "fr" ? "Français" : "English"}</button>
      {/each}
    </div>
  </section>

  <section class="flex flex-col gap-4" aria-labelledby="settings-preferences">
    <h2 id="settings-preferences" class="flex items-center gap-3 text-xl"><span class="section-no">02</span>{m.settings_preferences()}</h2>
    {#each switches as item (item.key)}
      <label class="repeat-switch items-start" data-testid="pref-{item.key}">
        <input type="checkbox" role="switch" class="sr-only" checked={preferences[item.key]}
          aria-describedby={item.help ? `pref-${item.key}-help` : undefined}
          onchange={(event) => change(item.key, event.currentTarget.checked)} />
        <span class="repeat-track" aria-hidden="true"><span class="repeat-thumb"></span></span>
        <span class="repeat-text min-w-0 pt-[2px]">
          <span class="repeat-name">{item.label()}</span>
          {#if item.help}<span id="pref-{item.key}-help" class="repeat-state">{item.help()}</span>{/if}
        </span>
      </label>
    {/each}
  </section>

  <section class="flex flex-col gap-3" aria-labelledby="settings-version">
    <h2 id="settings-version" class="flex items-center gap-3 text-xl"><span class="section-no">03</span>{m.version_title()}</h2>
    <VersionLine {installed} {newer} spread />
  </section>
</div>

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
