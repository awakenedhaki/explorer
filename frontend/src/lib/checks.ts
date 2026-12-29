/** How the checks of a step are put into words and order. The backend decides which are flagged. */
import type { Check } from '../api/client';

const plural = new Intl.ListFormat('en', { type: 'conjunction' });

/** What a heading says of the checks: never that something passed. */
export function checksHeading(checks: readonly Check[]): string {
  const flagged = checks.filter((c) => c.level !== 'none').length;
  return flagged === 0 ? 'Not flagged' : `${flagged} to look at`;
}

/** Warnings first, then notes, then what was not flagged; otherwise as they came. */
export function inOrder(checks: readonly Check[]): Check[] {
  const rank = { warning: 0, info: 1, none: 2 };
  return [...checks].sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Say which rows have flags that were not reviewed. */
export function notReviewed(titles: readonly string[]): string {
  return `You have not reviewed the flags in ${plural.format(titles)}.`;
}
