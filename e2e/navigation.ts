import type { Page } from "@playwright/test";

// The side menu of a wide screen (the default viewport is 1280px): shared by the files that go through it.

export const sideMenu = (page: Page) => page.getByRole("navigation", { name: /^(Main navigation|Navigation principale)$/ });
export const menuLink = (page: Page, name: string | RegExp) => sideMenu(page).getByRole("link", { name });
export const workspaceSelector = (page: Page) => sideMenu(page).locator("summary");
export const workspaceList = (page: Page) => sideMenu(page).getByRole("list", { name: /^(Workspaces|Portefeuilles)$/ });
export const signOut = (page: Page) => sideMenu(page).getByRole("button", { name: /^(Sign out|Se déconnecter)$/ }).click();

export async function chooseWorkspace(page: Page, name: string) {
  await workspaceSelector(page).click();
  await workspaceList(page).getByRole("link", { name, exact: true }).click();
}
