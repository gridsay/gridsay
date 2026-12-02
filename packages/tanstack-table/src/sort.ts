import { type ColumnType, cellDate } from './filter';
import { columnType } from './infer';
import type { TableColumn, TableRow } from './types';

/** A row as `assistantSort` reads it. */
type SortRow = {
  getValue: (columnId: string) => unknown;
  getIsGrouped?: () => boolean;
  table: {
    getColumn: (columnId: string) => TableColumn | undefined;
    getCoreRowModel: () => { flatRows: readonly TableRow[] };
  };
};

const collator = new Intl.Collator();
const types = new WeakMap<TableColumn, { rows: readonly TableRow[]; type: ColumnType }>();

/** The column's type, worked out once per set of rows rather than once per comparison. */
function typeOf(row: SortRow, columnId: string): ColumnType {
  const column = row.table.getColumn(columnId);
  if (!column) return 'string';
  const rows = row.table.getCoreRowModel().flatRows;
  const known = types.get(column);
  if (known?.rows === rows) return known.type;
  const type = columnType(column, rows);
  types.set(column, { rows, type });
  return type;
}

/** Orders two cells as the MUI X Data Grid does: empty first, then by number, time or text. */
export function compareCells(a: unknown, b: unknown, type: ColumnType): number {
  if (a == null) return b == null ? 0 : -1;
  if (b == null) return 1;
  let difference: number;
  if (type === 'number' || type === 'boolean') difference = Number(a) - Number(b);
  else if (type === 'date' || type === 'dateTime') {
    difference = cellDate(a).getTime() - cellDate(b).getTime();
  } else difference = collator.compare(String(a), String(b));
  // A value that is not a number ties, so the next sort decides.
  return Number.isNaN(difference) ? 0 : difference;
}

// The grid gives a group row no value of its own to sort by, so groups keep their order.
const sortValue = (row: SortRow, columnId: string) =>
  row.getIsGrouped?.() ? undefined : row.getValue(columnId);

/**
 * The plugin's sort function, set by `assistantColumn`. Rows that tie keep the order of the data,
 * as on the grid.
 */
export const assistantSort = (rowA: SortRow, rowB: SortRow, columnId: string): number =>
  compareCells(sortValue(rowA, columnId), sortValue(rowB, columnId), typeOf(rowA, columnId));
