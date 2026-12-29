import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Choose a command from the menus. */
export async function command(page: Page, menu: string, title: string | RegExp) {
  await page.getByRole('menubar').getByRole('menuitem', { name: menu, exact: true }).click();
  await page.getByRole('menu', { name: menu }).getByText(title).click();
}

/** Open a tab of the left panel, or show one of the plots. */
export const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();

/** The panels with an open, finished step are accessible, and nothing in them is cut off. */
export async function checkStep(page: Page) {
  await page.mouse.move(0, 0);
  // Its colour fades in as it is enabled; contrast is measured after that.
  await expect(page.getByRole('button', { name: 'Run again' })).toHaveCSS(
    'background-color',
    'rgb(15, 98, 254)',
  );
  const { violations } = await new AxeBuilder({ page })
    .include('.side-panel.left')
    .include('.side-panel.right')
    .include('.plots')
    .analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await checkFits(page);
}

/** Nothing in the panels has to be scrolled sideways. */
export async function checkFits(page: Page) {
  for (const part of ['.side-panel.left', '.step-head', '.step-body', '.plots']) {
    const beyond = await page.locator(part).evaluate((p) => p.scrollWidth - p.clientWidth);
    expect(beyond, part).toBe(0);
  }
}
