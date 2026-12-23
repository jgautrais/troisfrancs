<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { m } from "./paraglide/messages";
  import { fetchAccounts, fetchConfig, fetchMe, fetchNewerRelease, fetchWorkspaces, saveLastWorkspace, signOut, type CurrentUser, type InstalledVersion, type Release, type WorkspaceSummary } from "./lib/api";
  import { homeWorkspace, openWorkspace, parseRoute, workspacePath } from "./lib/routes";
  import { fetchCategories } from "./lib/categories-api";
  import { fetchPayees } from "./lib/payees-api";
  import { fetchScheduleCount } from "./lib/operations-api";
  import { fetchBudgets } from "./lib/budgets-api";
  import { dataChanged, onDataChanged } from "./lib/app-events";
  import { applyLocale, currentLocale } from "./lib/current-locale.svelte";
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
  import SideMenu from "./components/SideMenu.svelte";
  import Toast from "./components/Toast.svelte";
  import { noCounts, type NavCounts } from "./lib/nav";
  import { readFlag, SIDE_MENU_FOLDED, writeFlag } from "./lib/device-state";
  import { plainToast, type ToastData } from "./lib/toast";
  import { swatchColor } from "./lib/workspace-menu";
  import { dismissable } from "./actions/dismissable";
  import Logo from "./components/Logo.svelte";
  import AccountDialog from "./components/AccountDialog.svelte";
  import MenuIcon from "./components/MenuIcon.svelte";
  import GlobalAdd from "./components/GlobalAdd.svelte";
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
  /** The account creation dialog (the empty home page). */
  let accountDialog = $state(false);
  /** How many accounts, categories... the navigation's workspace holds. */
  let counts = $state<NavCounts>(noCounts());
  let toast = $state<ToastData | null>(null);
  /** From 1100px a side menu replaces the header for a signed-in user (DESIGN.md, "Side menu"). */
  const wide = new MediaQuery("min-width: 1100px");
  const side = $derived(wide.current && publicPage === null);
  // Read before the first render: the menu has its width at once.
  let folded = $state(readFlag(SIDE_MENU_FOLDED));
  let ready = $state(publicPage !== null);
  const inWorkspace = "workspaceId" in route;
  /** The workspace the navigation leads to and adds into: of the address, else (settings) the last used one. */
  const addWorkspace = $derived(inWorkspace ? workspace : homeWorkspace({ workspaces, lastWorkspaceId }));

  // The counts follow the workspace of the navigation, which changes without a page load on Settings.
  let countsFor: string | null = null;
  $effect(() => {
    const id = addWorkspace?.id ?? null;
    if (id === countsFor) return;
    untrack(() => {
      if (countsFor) counts = noCounts();
      countsFor = id;
      if (id) loadCounts(id);
    });
  });

  // They follow what is added from any page.
  onMount(() => onDataChanged(() => countsFor && loadCounts(countsFor)));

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
    // Settings are outside any workspace: they keep the last used one.
    if (route.page === "settings") return;
    if ("workspaceId" in route) {
      const opened = openWorkspace(list, route.workspaceId);
      workspace = opened.workspace;
      if (opened.remember) await saveLastWorkspace(route.workspaceId).catch(() => undefined);
      return;
    }
    const home = homeWorkspace(list);
    if (home) location.replace(workspacePath(home.id));
  }

  /** The counts of the navigation that the page on screen does not report itself. */
  function loadCounts(id: string) {
    // An answer for a workspace left meanwhile is dropped.
    const set = (key: keyof NavCounts, count: number | null) => countsFor === id && (counts[key] = count);
    // The accounts page loads the accounts anyway and reports the count (and its changes); the others ask once.
    if (route.page !== "accounts") fetchAccounts(id).then((list) => set("accounts", list?.length ?? null)).catch(() => undefined);
    // The categories and account pages load the tree anyway and report the count (and its changes).
    // The Operations page does report it, but only once its accounts are loaded: a failure there must not leave the menu without it.
    if (route.page !== "categories" && route.page !== "account") fetchCategories(id).then((tree) => set("categories", tree?.categories.length ?? null)).catch(() => undefined);
    // The payees and account pages load the payees anyway and report the count (and its changes); the others ask once
    // (the Operations page too, for the same reason as the categories).
    if (route.page !== "payees" && route.page !== "account") fetchPayees(id).then((list) => set("payees", list?.length ?? null)).catch(() => undefined);
    // The recurrences page loads its list anyway and reports the count (and its changes); the others ask once.
    if (route.page !== "recurrences") fetchScheduleCount(id).then((count) => set("recurrences", count)).catch(() => undefined);
    // The Budgets page loads its list anyway and reports the count (and its changes); the others ask once.
    if (route.page !== "budgets") fetchBudgets(id).then((list) => set("budgets", list?.length ?? null)).catch(() => undefined);
  }

  /** A Workspace chosen on Settings: the page stays, the choice becomes the last used one. */
  async function switchHere(next: WorkspaceSummary) {
    const saved = await saveLastWorkspace(next.id).catch(() => false);
    if (saved) lastWorkspaceId = next.id;
    else toast = plainToast(m.settings_save_failed());
  }

  function fold(next: boolean) {
    folded = next;
    writeFlag(SIDE_MENU_FOLDED, next);
  }

  async function logout() {
    await signOut();
    location.assign("/login");
  }
</script>

{#key currentLocale.value}
<div class="shell" class:has-side={side} class:side-folded={side && folded}>
  {#if side}
    <SideMenu signedIn={!!user} {route} {workspaces} workspace={ready ? addWorkspace : null} {counts} {folded} onfold={fold} onswitch={switchHere} onlogout={logout} />
  {/if}
  <div class="shell-column">
    {#if !side}
      <header class="flex flex-wrap items-stretch bg-paper border-b border-line-strong {workspace ? 'border-t-[3px]' : ''}"
        style:border-top-color={workspace ? swatchColor(workspace.color) : undefined}>
        <a href="/" class="flex items-center gap-3 px-5 py-3 text-ink no-underline" aria-label={m.app_name()}>
          <Logo />
          <span class="font-display text-xl font-semibold tracking-[-0.03em]">troisfrancs</span>
        </a>
        {#if user}
          <nav aria-label={m.nav_main_label()} class="relative flex min-w-0 flex-1 flex-wrap items-stretch max-[760px]:basis-full max-[760px]:flex-nowrap max-[760px]:border-t max-[760px]:border-line">
            <a href="/" class="cell max-[760px]:shrink-0" aria-current={route.page === "workspace" || route.page === "account" ? "page" : undefined}>{m.nav_home()}</a>
            <WorkspaceSwitcher {workspaces} current={inWorkspace ? workspace : null} accountCount={counts.accounts} categoryCount={counts.categories} payeeCount={counts.payees} recurrenceCount={counts.recurrences} budgetCount={counts.budgets} page={route.page === "settings" && route.section === "workspaces" ? "workspace-settings" : route.page} />
            <details class="relative ml-auto flex min-w-0" use:dismissable>
              <summary class="cell max-w-full cursor-pointer select-none list-none" aria-label={m.user_menu_label()}
                aria-current={route.page === "settings" ? "page" : undefined}><span class="truncate">{user.name}</span></summary>
              <div class="absolute right-0 top-full z-10 w-64 border border-line-strong bg-card">
                <a href="/settings" class="menu-item menu-link">
                  <MenuIcon name="settings" />
                  <span class="flex-1">{m.user_settings()}</span>
                </a>
                <button type="button" onclick={logout} class="menu-item menu-link w-full border-t border-line text-left">
                  <MenuIcon name="sign-out" />
                  <span class="flex-1">{m.user_sign_out()}</span>
                </button>
              </div>
            </details>
          </nav>
        {/if}
      </header>
    {/if}

    <main class="shell-main w-full flex-1 focus:outline-none" tabindex="-1">
      {#if !ready}
        <p class="text-ink-muted">{m.loading()}</p>
      {:else if publicPage === "setup"}
        <Setup />
      {:else if publicPage === "signup"}
        <Signup />
      {:else if publicPage === "login"}
        <Login />
      {:else if user && route.page === "settings"}
        <Settings {user} section={route.section} {installed} {newer} {workspaces} {lastWorkspaceId} onworkspaces={(list) => (workspaces = list)} />
      {:else if user && route.page === "workspace" && workspace}
        <Home {user} {workspace} addButton={user.preferences.addButton} onpayees={(count) => (counts.payees = count)} oncategories={(count) => (counts.categories = count)} onbudgets={(count) => (counts.budgets = count)} oncreate={() => (accountDialog = true)} />
        {#if accountDialog}
          <AccountDialog workspaceId={workspace.id} onsaved={() => dataChanged()} onclose={() => (accountDialog = false)} />
        {/if}
      {:else if user && route.page === "account" && workspace}
        <AccountPage {workspace} accountId={route.accountId} addButton={user.preferences.addButton} oncount={(count) => (counts.categories = count)} onpayees={(count) => (counts.payees = count)} />
      {:else if user && route.page === "accounts" && workspace}
        <Accounts {workspace} oncount={(count) => (counts.accounts = count)} />
      {:else if user && route.page === "categories" && workspace}
        <Categories {workspace} oncount={(count) => (counts.categories = count)} />
      {:else if user && route.page === "payees" && workspace}
        <Payees {workspace} oncount={(count) => (counts.payees = count)} />
      {:else if user && route.page === "recurrences" && workspace}
        <Recurrences {workspace} oncount={(count) => (counts.recurrences = count)} />
      {:else if user && route.page === "budgets" && workspace}
        <Budgets {workspace} oncount={(count) => (counts.budgets = count)} />
      {:else if user && route.page === "operations" && workspace}
        <Operations {workspace} addButton={user.preferences.addButton} oncount={(count) => (counts.categories = count)} onpayees={(count) => (counts.payees = count)} />
      {:else if user && (route.page === "workspace" || route.page === "account" || route.page === "accounts" || route.page === "categories" || route.page === "payees" || route.page === "recurrences" || route.page === "budgets" || route.page === "operations")}
        <WorkspaceNotFound />
      {/if}
    </main>

    <footer class="border-t border-line-strong bg-band px-5 py-5">
      <VersionLine {installed} {newer} />
    </footer>
  </div>
</div>

{#if user && ready && addWorkspace}
  {#key addWorkspace.id}
    <GlobalAdd workspace={addWorkspace} {route} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}
{/key}
