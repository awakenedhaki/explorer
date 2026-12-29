import { Button, Dropdown, Modal, TextInput } from '@carbon/react';
import { useEffect, useRef, useState } from 'react';

import { fetchDiagnostic, fetchGroups } from '../api/client';
import type { MarkersData } from '../diagnostics/markers/MarkersReport';
import { useOutputLabels } from '../state/outputLabels';
import { useWorkflow } from '../state/workflow';
import { DotPlot } from './charts/DotPlot';

/** A cell column, and the label of each of its groups. */
export interface LabelsOfGroups {
  column: string | null;
  labels: Record<string, string>;
}

interface Props {
  id: string;
  columns: readonly string[];
  value: LabelsOfGroups;
  disabled: boolean;
  onChange: (value: LabelsOfGroups) => void;
}

/** Choose a column, and open the window where its groups are given labels. */
export function GroupLabels({ id, columns, value, disabled, onChange }: Props) {
  const { column, labels } = value;
  const shown = useOutputLabels();
  const [open, setOpen] = useState(false);
  // A label belongs to a group of one column; going back to it restores them.
  const earlier = useRef<Record<string, Record<string, string>>>({});
  const given = Object.values(labels).filter((label) => label.trim() !== '').length;
  const pick = (next: string | null) => {
    if (next === column) return;
    if (column !== null) earlier.current[column] = labels;
    onChange({ column: next, labels: (next !== null && earlier.current[next]) || {} });
  };
  return (
    <>
      <Dropdown
        id={`${id}-column`}
        size="sm"
        titleText="Groups"
        label="Choose a cell column"
        disabled={disabled}
        items={[null, ...columns]}
        itemToString={(name) => (name === null ? '(none)' : shown.column(name))}
        selectedItem={column}
        onChange={({ selectedItem }) => pick(selectedItem)}
      />
      <p className="summary-hint">
        {given === 0
          ? 'No group has a label.'
          : `${given} ${given === 1 ? 'group has' : 'groups have'} a label.`}
      </p>
      <Button
        size="sm"
        kind="tertiary"
        disabled={disabled || column === null}
        onClick={() => setOpen(true)}
      >
        Edit labels
      </Button>
      {open && column !== null && (
        <EditLabels
          id={id}
          column={column}
          labels={labels}
          onChange={(next) => onChange({ column, labels: next })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

const number = new Intl.NumberFormat();

interface EditProps {
  id: string;
  column: string;
  labels: Record<string, string>;
  onChange: (labels: Record<string, string>) => void;
  onClose: () => void;
}

/** A label for each group, beside the genes that mark it. */
function EditLabels({ id, column, labels, onChange, onClose }: EditProps) {
  const run = useWorkflow((s) => s.run);
  const shown = useOutputLabels();
  const [groups, setGroups] = useState<{ name: string; cells: number }[] | null>(null);
  const [markers, setMarkers] = useState<MarkersData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = run?.name ?? null;
  const marked = run?.steps.some((s) => s.name === 'markers' && s.outputs === 'done') ?? false;

  useEffect(() => {
    let current = true;
    const failed = (problem: unknown) =>
      current && setError(problem instanceof Error ? problem.message : String(problem));
    fetchGroups(column, name).then((found) => current && setGroups(found), failed);
    if (name !== null && marked) {
      fetchDiagnostic(name, 'markers').then((found) => {
        const data = found.data as unknown as MarkersData;
        if (current && data.facts.column === column) setMarkers(data);
      }, failed);
    }
    return () => {
      current = false;
    };
  }, [column, name, marked]);

  const known = new Set(groups?.map((g) => g.name));
  // Labels of groups that a new clustering no longer has: shown, to remove them.
  const gone = groups === null ? [] : Object.keys(labels).filter((g) => !known.has(g) && labels[g]);
  const used = [...new Set(Object.values(labels).filter((label) => label !== ''))].sort();
  return (
    <Modal
      open
      passiveModal
      size="lg"
      modalHeading={`Labels for ${shown.column(column)}`}
      onRequestClose={onClose}
      className="cluster-details"
      data-testid="edit-labels"
    >
      <p className="summary-hint">
        Groups may share a label. Leave one empty if you are not sure: its cells stay without a
        label. Nothing changes until you run the step.
        {markers === null &&
          ` To see marker genes here, run Cluster markers for ${shown.column(column)}.`}
      </p>
      {error !== null && <p className="selection-error">{error}</p>}
      <datalist id={`${id}-used`}>
        {used.map((label) => (
          <option key={label} value={label} />
        ))}
      </datalist>
      <div className="edit-labels">
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">Group</th>
              <th scope="col">Cells</th>
              {markers && (
                <th scope="col" className="markers">
                  Top markers
                </th>
              )}
              <th scope="col">Label</th>
            </tr>
          </thead>
          <tbody>
            {[...(groups ?? []), ...gone.map((group) => ({ name: group, cells: 0 }))].map(
              (group) => (
                <tr key={group.name}>
                  <th scope="row">
                    {group.name}
                    {!known.has(group.name) && ' (no longer a group)'}
                  </th>
                  <td>{number.format(group.cells)}</td>
                  {markers && (
                    <td className="markers">
                      {markers.top.by_group?.[markers.facts.groups.indexOf(group.name)]?.join(', ')}
                    </td>
                  )}
                  <td>
                    <TextInput
                      id={`${id}-label-${group.name}`}
                      size="sm"
                      hideLabel
                      labelText={`Label of group ${group.name}`}
                      list={`${id}-used`}
                      autoComplete="off"
                      value={labels[group.name] ?? ''}
                      onChange={({ target }) => onChange({ ...labels, [group.name]: target.value })}
                    />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        {markers && (
          <DotPlot
            data={{ ...markers.top, groups: markers.facts.groups, n_cells: markers.facts.cells }}
            source="log-normalised counts"
            scroll
          />
        )}
      </div>
    </Modal>
  );
}
