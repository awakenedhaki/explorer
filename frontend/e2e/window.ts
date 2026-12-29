import type { Page } from '@playwright/test';

/** Choose a command from the menus. */
export async function command(page: Page, menu: string, title: string | RegExp) {
  await page.getByRole('menubar').getByRole('menuitem', { name: menu, exact: true }).click();
  await page.getByRole('menu', { name: menu }).getByText(title).click();
}

/** Open a tab of the left panel, or show one of the plots. */
export const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
