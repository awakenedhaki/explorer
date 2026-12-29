import { Button } from '@carbon/react';

import { notReviewed } from '../lib/checks';
import { openStep } from '../state/layout';
import type { OpenRow } from '../state/openRow';
import { useWorkflow } from '../state/workflow';

/** One line when the open row reads steps whose flags nobody has reviewed. It blocks nothing. */
export function UnreviewedInputs({ row, unreviewed }: OpenRow) {
  const { dismissed, dismiss } = useWorkflow();
  const [first] = unreviewed.rows;
  const key = `${row.name}: ${unreviewed.key}`;
  if (first === undefined || dismissed.includes(key)) return null;
  return (
    <div className="unreviewed" data-testid="unreviewed">
      <p>{notReviewed(unreviewed.rows.map((r) => r.title))}</p>
      <Button size="sm" kind="ghost" onClick={() => openStep(first.steps[0] ?? first.name)}>
        Review
      </Button>
      <Button size="sm" kind="ghost" onClick={() => dismiss(key)}>
        Dismiss
      </Button>
    </div>
  );
}
