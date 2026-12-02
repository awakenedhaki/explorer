import {
  DataTable,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@carbon/react';

import type { RankedGene } from '../lib/ranking';

const format = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });

const HEADERS = [
  { key: 'gene', header: 'Gene' },
  { key: 'auc', header: 'AUC' },
  { key: 'meanA', header: 'Mean A' },
  { key: 'meanB', header: 'Mean B' },
  { key: 'meanDifference', header: 'Mean A − B' },
  { key: 'fractionA', header: 'Detected A' },
  { key: 'fractionB', header: 'Detected B' },
  { key: 'fractionDifference', header: 'Detected A − B' },
];

function show(key: string, value: unknown): string {
  if (typeof value !== 'number') return String(value);
  return key.startsWith('fraction') ? percent.format(value) : format.format(value);
}

/** A sortable table of ranked genes. Values are effect sizes only. */
export function RankingTable({ rows, title }: { rows: RankedGene[]; title: string }) {
  const data = rows.map((r) => ({ id: r.gene, ...r }));
  return (
    <DataTable rows={data} headers={HEADERS} isSortable size="xs">
      {({ rows: shown, headers, getHeaderProps, getRowProps, getTableProps }) => (
        <TableContainer title={title} className="ranking-table">
          <Table {...getTableProps()}>
            <TableHead>
              <TableRow>
                {headers.map((header) => {
                  const { key, ...props } = getHeaderProps({ header });
                  return (
                    <TableHeader key={key} {...props}>
                      {header.header}
                    </TableHeader>
                  );
                })}
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((row) => {
                const { key, ...props } = getRowProps({ row });
                return (
                  <TableRow key={key} {...props} data-testid="ranking-row">
                    {row.cells.map((cell) => (
                      <TableCell key={cell.id}>{show(cell.info.header, cell.value)}</TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </DataTable>
  );
}
