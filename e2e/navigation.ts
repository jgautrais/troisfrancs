import type { Page } from "@playwright/test";

// The navigation: the side menu of a wide screen (the default viewport is 1280px), the bottom bar below 1100px. Both
// are the "Main navigation".

export const sideMenu = (page: Page) => page.getByRole("navigation", { name: /^(Main navigation|Navigation principale)$/ });
export const menuLink = (page: Page, name: string | RegExp) => sideMenu(page).getByRole("link", { name });
export const workspaceSelector = (page: Page) => sideMenu(page).locator("summary");
export const workspaceList = (page: Page) => sideMenu(page).getByRole("list", { name: /^(Workspaces|Portefeuilles)$/ });
export const signOut = (page: Page) => sideMenu(page).getByRole("button", { name: /^(Sign out|Se déconnecter)$/ }).click();

export async function chooseWorkspace(page: Page, name: string) {
  await workspaceSelector(page).click();
  await workspaceList(page).getByRole("link", { name, exact: true }).click();
}

/** The add button of the navigation, at every width. */
export const addButton = (page: Page) => sideMenu(page).getByRole("button", { name: /^(Add a transaction|Ajouter une transaction)$/ });
export const addTransaction = (page: Page) => addButton(page).click();

// The bottom bar (below 1100px) and its sheets.
export const bottomBar = (page: Page) => page.locator("nav.bottom-bar");
export const barWorkspace = (page: Page) => bottomBar(page).getByRole("button", { name: /^(Workspace|Portefeuille|Choose a workspace|Choisir un portefeuille)/ });
export const barMenu = (page: Page) => bottomBar(page).getByRole("button", { name: "Menu" });
export const workspaceSheet = (page: Page) => page.getByRole("dialog", { name: /^(Workspaces|Portefeuilles)$/ });
export const menuSheet = (page: Page) => page.getByRole("dialog", { name: "Menu" });
