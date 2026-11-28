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
  import Logo from "./components/Logo.svelte";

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
<div class="mx-auto flex min-h-screen w-full max-w-(--paper-width) flex-col border-x border-line bg-paper">
  <header class="flex flex-wrap items-stretch border-b border-line-strong">
    <a href="/" class="flex items-center gap-3 px-5 py-3 text-ink no-underline" aria-label={m.app_name()}>
      <Logo />
      <span class="font-display text-xl font-semibold tracking-[-0.03em]">troisfrancs</span>
    </a>
    {#if user}
      <nav aria-label={m.nav_main_label()} class="flex flex-1 items-stretch">
        <a href="/" class="cell" aria-current={page === "home" ? "page" : undefined}>{m.nav_home()}</a>
        <details class="relative ml-auto flex">
          <summary class="cell cursor-pointer select-none list-none" aria-label={m.user_menu_label()}
            aria-current={page === "profile" ? "page" : undefined}>{user.name}</summary>
          <div class="absolute right-0 z-10 w-64 border border-line-strong bg-card p-4">
            <p class="mb-3 break-all text-sm text-ink-muted">{m.user_signed_in_as({ email: user.email })}</p>
            <a href="/profile" class="btn btn-secondary mb-3 w-full no-underline">{m.user_profile()}</a>
            <div class="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label={m.user_language()}>
              <span class="label w-full">{m.user_language()}</span>
              {#each ["fr", "en"] as const as code}
                <button type="button" onclick={() => chooseLocale(code)} aria-pressed={currentLocale.value === code}
                  class="btn flex-1 text-sm {currentLocale.value === code ? 'btn-primary' : 'btn-secondary'}">{code === "fr" ? "Français" : "English"}</button>
              {/each}
            </div>
            <button type="button" onclick={logout} class="btn btn-secondary w-full">{m.user_sign_out()}</button>
          </div>
        </details>
      </nav>
    {/if}
  </header>

  <main class="w-full flex-1 px-5 py-12">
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

  <footer class="border-t border-line-strong bg-band px-5 py-5">
    <p class="font-mono text-xs uppercase tracking-[0.1em] text-ink-muted">
      {version ? m.footer_version({ version }) : m.footer_version_unknown()}
    </p>
  </footer>
</div>
{/key}
