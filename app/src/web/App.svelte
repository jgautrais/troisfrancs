<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "./paraglide/messages";
  import { fetchAccounts, fetchConfig, fetchMe, fetchNewerRelease, fetchWorkspaces, saveLastWorkspace, saveLocale, signOut, type CurrentUser, type InstalledVersion, type Release, type WorkspaceSummary } from "./lib/api";
  import { homeWorkspace, openWorkspace, parseRoute, workspacePath } from "./lib/routes";
  import { fetchCategories } from "./lib/categories-api";
  import { fetchPayees } from "./lib/payees-api";
  import { fetchScheduleCount } from "./lib/operations-api";
  import { fetchBudgets } from "./lib/budgets-api";
  import { applyLocale, currentLocale } from "./lib/current-locale.svelte";
  import Workspaces from "./pages/Workspaces.svelte";
  import Profile from "./pages/Profile.svelte";
  import Settings from "./pages/Settings.svelte";
  import Home from "./pages/Home.svelte";
  import AccountPage from "./pages/Account.svelte";
  import Accounts from "./pages/Accounts.svelte";
  import Categories from "./pages/Categories.svelte";
  import Payees from "./pages/Payees.svelte";
  import Recurrences from "./pages/Recurrences.svelte";
  import Budgets from "./pages/Budgets.svelte";
  import Operations from "./pages/Operations.svelte";
  import Login from "./pages/Login.svelte";
  import Signup from "./pages/Signup.svelte";
  import Setup from "./pages/Setup.svelte";
  import WorkspaceNotFound from "./pages/WorkspaceNotFound.svelte";
  import WorkspaceSwitcher from "./components/WorkspaceSwitcher.svelte";
  import { swatchColor } from "./lib/workspace-menu";
  import { dismissable } from "./actions/dismissable";
  import Logo from "./components/Logo.svelte";
  import AccountDialog from "./components/AccountDialog.svelte";
  import VersionLine from "./components/VersionLine.svelte";

  const path = location.pathname;
  const route = parseRoute(path);
  const publicPage = path === "/login" ? "login" : path === "/setup" ? "setup" : path === "/signup" ? "signup" : null;

  let installed = $state<InstalledVersion | null | undefined>(undefined);
  /** A release newer than the installed one; only ever asked for a signed-in user. */
  let newer = $state<Release | null>(null);
  let user = $state<CurrentUser | null>(null);
  let workspace = $state<WorkspaceSummary | null>(null);
  let workspaces = $state<WorkspaceSummary[]>([]);
  let lastWorkspaceId = $state<string | null>(null);
  /** The account creation dialog (the empty home page). `accountsVersion` makes the home fetch the list again. */
  let accountDialog = $state(false);
  let accountsVersion = $state(0);
  /** Number of accounts of the current workspace, shown in the workspace menu; null until known. */
  let accountCount = $state<number | null>(null);
  /** Number of categories of the current workspace, shown in the workspace menu; null until known. */
  let categoryCount = $state<number | null>(null);
  /** Number of payees of the current workspace, shown in the workspace menu; null until known. */
  let payeeCount = $state<number | null>(null);
  /** Number of recurrences (Schedules) of the current workspace, shown in the workspace menu; null until known. */
  let recurrenceCount = $state<number | null>(null);
  /** Number of Budgets of the current workspace, shown in the workspace menu; null until known. */
  let budgetCount = $state<number | null>(null);
  let ready = $state(publicPage !== null);
  const inWorkspace = route.page === "workspace" || route.page === "account" || route.page === "accounts" || route.page === "categories" || route.page === "payees" || route.page === "recurrences" || route.page === "budgets" || route.page === "operations";

  onMount(async () => {
    // Not awaited: the page does not wait for the footer.
    fetchConfig()
      .then((config) => (installed = config))
      .catch(() => (installed = null));
    if (!publicPage) {
      user = await fetchMe().catch(() => null);
      // The server already redirects pages; this covers a session that ended while the page was open.
      if (!user) location.assign("/login");
      // The saved choice wins over the browser language.
      else if (user.locale) applyLocale(user.locale);
      if (user) fetchNewerRelease().then((release) => (newer = release)).catch(() => undefined);
      // A failed workspace request must not leave the page empty: show it without the workspace list.
      if (user) await openRoute().catch(() => undefined);
      ready = true;
    }
  });

  /** The server already sends `/` to a workspace; this covers the other addresses and a workspace gone meanwhile. */
  async function openRoute() {
    const list = await fetchWorkspaces();
    if (!list) return;
    workspaces = list.workspaces;
    lastWorkspaceId = list.lastWorkspaceId;
    // Pages outside a workspace (profile, management) keep the selector but show no current workspace.
    if (route.page === "profile" || route.page === "settings" || route.page === "workspaces") return;
    if (route.page === "workspace" || route.page === "account" || route.page === "accounts" || route.page === "categories" || route.page === "payees" || route.page === "recurrences" || route.page === "budgets" || route.page === "operations") {
      const opened = openWorkspace(list, route.workspaceId);
      workspace = opened.workspace;
      if (opened.remember) await saveLastWorkspace(route.workspaceId).catch(() => undefined);
      // The accounts page loads the accounts anyway and reports the count (and its changes); the others ask once.
      if (workspace && route.page !== "accounts") refreshAccountCount(workspace.id);
      // The categories and account pages load the tree anyway and report the count (and its changes); the others ask once.
      // The Operations page does report it, but only once its accounts are loaded: a failure there must not leave the menu without it.
      if (workspace && (route.page === "workspace" || route.page === "operations")) fetchCategories(workspace.id).then((tree) => (categoryCount = tree?.categories.length ?? null)).catch(() => undefined);
      // The payees and account pages load the payees anyway and report the count (and its changes); the others ask once
      // (the Operations page too, for the same reason as the categories).
      if (workspace && route.page !== "payees" && route.page !== "account") fetchPayees(workspace.id).then((list) => (payeeCount = list?.length ?? null)).catch(() => undefined);
      // The recurrences page loads its list anyway and reports the count (and its changes); the others ask once.
      if (workspace && route.page !== "recurrences") fetchScheduleCount(workspace.id).then((count) => (recurrenceCount = count)).catch(() => undefined);
      // The Budgets page loads its list anyway and reports the count (and its changes); the others ask once.
      if (workspace && route.page !== "budgets") fetchBudgets(workspace.id).then((list) => (budgetCount = list?.length ?? null)).catch(() => undefined);
      return;
    }
    const home = homeWorkspace(list);
    if (home) location.replace(workspacePath(home.id));
  }

  const refreshAccountCount = (workspaceId: string) => fetchAccounts(workspaceId).then((list) => (accountCount = list?.length ?? null)).catch(() => undefined);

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
<div class="mx-auto flex min-h-screen w-full max-w-(--paper-width) flex-col border-x border-line bg-sunken">
  <header class="flex flex-wrap items-stretch bg-paper border-b border-line-strong {workspace ? 'border-t-[3px]' : ''}"
    style:border-top-color={workspace ? swatchColor(workspace.color) : undefined}>
    <a href="/" class="flex items-center gap-3 px-5 py-3 text-ink no-underline" aria-label={m.app_name()}>
      <Logo />
      <span class="font-display text-xl font-semibold tracking-[-0.03em]">troisfrancs</span>
    </a>
    {#if user}
      <nav aria-label={m.nav_main_label()} class="relative flex min-w-0 flex-1 flex-wrap items-stretch max-[760px]:basis-full max-[760px]:flex-nowrap max-[760px]:border-t max-[760px]:border-line">
        <a href="/" class="cell max-[760px]:shrink-0" aria-current={route.page === "workspace" || route.page === "account" ? "page" : undefined}>{m.nav_home()}</a>
        <WorkspaceSwitcher {workspaces} current={inWorkspace ? workspace : null} {accountCount} {categoryCount} {payeeCount} {recurrenceCount} {budgetCount} page={route.page} />
        <details class="relative ml-auto flex min-w-0" use:dismissable>
          <summary class="cell max-w-full cursor-pointer select-none list-none" aria-label={m.user_menu_label()}
            aria-current={route.page === "profile" || route.page === "settings" ? "page" : undefined}><span class="truncate">{user.name}</span></summary>
          <div class="absolute right-0 z-10 w-64 border border-line-strong bg-card p-4">
            <p class="mb-3 break-all text-sm text-ink-muted">{m.user_signed_in_as({ email: user.email })}</p>
            <a href="/profile" class="btn btn-secondary mb-3 w-full no-underline">{m.user_profile()}</a>
            <a href="/settings" class="btn btn-secondary mb-3 w-full no-underline">{m.user_settings()}</a>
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

  <main class="shell-main w-full flex-1 focus:outline-none" tabindex="-1">
    {#if !ready}
      <p class="text-ink-muted">{m.loading()}</p>
    {:else if publicPage === "setup"}
      <Setup />
    {:else if publicPage === "signup"}
      <Signup />
    {:else if publicPage === "login"}
      <Login />
    {:else if user && route.page === "profile"}
      <Profile />
    {:else if user && route.page === "settings"}
      <Settings {user} {installed} {newer} />
    {:else if user && route.page === "workspaces"}
      <Workspaces {workspaces} {lastWorkspaceId} onchange={(list) => (workspaces = list)} />
    {:else if user && route.page === "workspace" && workspace}
      <Home {user} {workspace} addButton={user.preferences.addButton} reload={accountsVersion} onpayees={(count) => (payeeCount = count)} oncategories={(count) => (categoryCount = count)} onbudgets={(count) => (budgetCount = count)} oncreate={() => (accountDialog = true)} />
      {#if accountDialog}
        <AccountDialog workspaceId={workspace.id} onsaved={() => { accountsVersion++; refreshAccountCount(workspace!.id); }} onclose={() => (accountDialog = false)} />
      {/if}
    {:else if user && route.page === "account" && workspace}
      <AccountPage {workspace} accountId={route.accountId} addButton={user.preferences.addButton} oncount={(count) => (categoryCount = count)} onpayees={(count) => (payeeCount = count)} />
    {:else if user && route.page === "accounts" && workspace}
      <Accounts {workspace} oncount={(count) => (accountCount = count)} />
    {:else if user && route.page === "categories" && workspace}
      <Categories {workspace} oncount={(count) => (categoryCount = count)} />
    {:else if user && route.page === "payees" && workspace}
      <Payees {workspace} oncount={(count) => (payeeCount = count)} />
    {:else if user && route.page === "recurrences" && workspace}
      <Recurrences {workspace} oncount={(count) => (recurrenceCount = count)} />
    {:else if user && route.page === "budgets" && workspace}
      <Budgets {workspace} oncount={(count) => (budgetCount = count)} />
    {:else if user && route.page === "operations" && workspace}
      <Operations {workspace} addButton={user.preferences.addButton} oncount={(count) => (categoryCount = count)} onpayees={(count) => (payeeCount = count)} />
    {:else if user && (route.page === "workspace" || route.page === "account" || route.page === "accounts" || route.page === "categories" || route.page === "payees" || route.page === "recurrences" || route.page === "budgets" || route.page === "operations")}
      <WorkspaceNotFound />
    {/if}
  </main>

  <footer class="border-t border-line-strong bg-band px-5 py-5">
    <VersionLine {installed} {newer} />
  </footer>
</div>
{/key}
