import { Dropdown } from '@carbon/react';
import { useEffect, useState } from 'react';

import { fetchGroups } from '../api/client';
import { useWorkflow } from '../state/workflow';

interface Props {
  id: string;
  title: string;
  help: string;
  /** The cell column whose values can be chosen; null until one is. */
  column: string | null;
  value: string | null;
  disabled: boolean;
  onChange: (value: string) => void;
}

/** Choose one value of a categorical cell column. */
export function LevelPicker({ id, title, help, column, value, disabled, onChange }: Props) {
  const run = useWorkflow((s) => s.run?.name ?? null);
  const [found, setFound] = useState<{ column: string; levels: string[]; error?: string }>();
  useEffect(() => {
    if (column === null) return;
    let current = true;
    fetchGroups(column, run).then(
      (groups) =>
        current &&
        setFound({ column, levels: groups.filter((g) => g.cells > 0).map((g) => g.name) }),
      (problem: unknown) =>
        current &&
        setFound({
          column,
          levels: [],
          error: problem instanceof Error ? problem.message : String(problem),
        }),
    );
    return () => {
      current = false;
    };
  }, [column, run]);
  const now = found?.column === column ? found : undefined;
  const gone = !!value && now !== undefined && !now.levels.includes(value);
  return (
    <Dropdown
      id={id}
      size="sm"
      titleText={title}
      label={column === null ? 'Choose the column first' : 'Choose'}
      helperText={help}
      invalid={now?.error !== undefined || gone}
      invalidText={now?.error ?? `${column} has no ${value}.`}
      disabled={disabled || column === null}
      items={now?.levels ?? []}
      selectedItem={value || null}
      onChange={({ selectedItem }) => selectedItem && onChange(selectedItem)}
    />
  );
}
