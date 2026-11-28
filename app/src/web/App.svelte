<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "./paraglide/messages";
  import { fetchMe, saveLocale, signOut, type CurrentUser } from "./lib/api";
  import { applyLocale, currentLocale } from "./lib/current-locale.svelte";
  import Profile from "./pages/Profile.svelte";
  import Home from "./pages/Home.svelte";
  import Login from "./pages/Login.svelte";
  import Signup from "./pages/Signup.svelte";
  import Setup from "./pages/Setup.svelte";

  const path = location.pathname;
  const page = path === "/profile" ? "profile" : "home";
  const publicPage = path === "/login" ? "login" : path === "/setup" ? "setup" : path === "/signup" ? "signup" : null;

  let version = $state("");
  let user = $state<CurrentUser | null>(null);
  let ready = $state(publicPage !== null);

  onMount(async () => {
    try {
      const res = await fetch("/api/health");
      if (res.ok) version = (await res.json()).version;
    } catch {
      // The footer falls back to "unavailable".
    }
    if (!publicPage) {
      user = await fetchMe().catch(() => null);
      // The server already redirects pages; this covers a session that ended while the page was open.
      if (!user) location.assign("/login");
      // The saved choice wins over the browser language.
      else if (user.locale) applyLocale(user.locale);
      ready = true;
    }
  });

  async function chooseLocale(locale: "fr" | "en") {
    if (!user) return;
    applyLocale(locale);
    user.locale = locale;
    await saveLocale(locale);
  }

  async function logout() {
    await signOut();
    location.assign("/login");
  }
</script>

{#key currentLocale.value}
<div class="flex min-h-screen flex-col">
  <header class="border-b border-surface-muted">
    <nav aria-label={m.nav_main_label()} class="mx-auto flex max-w-2xl items-center justify-between px-4 py-4">
      <span class="text-xl font-semibold text-accent">{m.app_name()}</span>
      {#if user}
        <details class="relative">
          <summary class="cursor-pointer select-none" aria-label={m.user_menu_label()}>{user.name}</summary>
          <div class="absolute right-0 z-10 mt-2 w-60 rounded-card border border-surface-muted bg-surface p-3 shadow">
            <p class="mb-2 break-all text-sm text-ink-muted">{m.user_signed_in_as({ email: user.email })}</p>
            <a href="/profile" class="mb-2 block rounded-card bg-surface-muted px-3 py-2">{m.user_profile()}</a>
            <div class="mb-2 flex items-center gap-2" role="group" aria-label={m.user_language()}>
              <span class="text-sm text-ink-muted">{m.user_language()}</span>
              {#each ["fr", "en"] as const as code}
                <button type="button" onclick={() => chooseLocale(code)} aria-pressed={currentLocale.value === code}
                  class="rounded-card px-2 py-1 {currentLocale.value === code ? 'bg-accent text-surface' : 'bg-surface-muted'}">{code === "fr" ? "Français" : "English"}</button>
              {/each}
            </div>
            <button type="button" onclick={logout} class="w-full rounded-card bg-surface-muted px-3 py-2 text-left">{m.user_sign_out()}</button>
          </div>
        </details>
      {/if}
    </nav>
  </header>

  <main class="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
    {#if !ready}
      <p class="text-ink-muted">{m.loading()}</p>
    {:else if publicPage === "setup"}
      <Setup />
    {:else if publicPage === "signup"}
      <Signup />
    {:else if publicPage === "login"}
      <Login />
    {:else if user && page === "profile"}
      <Profile />
    {:else if user}
      <Home {user} />
    {/if}
  </main>

  <footer class="border-t border-surface-muted">
    <p class="mx-auto max-w-2xl px-4 py-4 text-sm text-ink-muted">
      {version ? m.footer_version({ version }) : m.footer_version_unknown()}
    </p>
  </footer>
</div>
{/key}
