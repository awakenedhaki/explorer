/**
 * Playwright's `test`, with no saved session: tests share a server, so one
 * test's session must not be offered to the next. `session.spec.ts` tests
 * sessions, on its own server.
 */
import { test as base } from '@playwright/test';

export { expect, type Page } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, provide) => {
    await page.route('**/api/session', (route) =>
      route.fulfill({ json: route.request().postDataJSON() ?? null }),
    );
    await provide(page);
  },
});
