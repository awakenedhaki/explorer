/** Playwright's `test`, failing when the content security policy blocks something. */
import { expect, test as base } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, provide) => {
    const blocked: string[] = [];
    page.on('console', (message) => {
      if (/content security policy/i.test(message.text())) blocked.push(message.text());
    });
    await provide(page);
    expect(blocked, 'blocked by the content security policy').toEqual([]);
  },
});
