import { isRecord } from '@gridsay/core/internal';
import { type ColumnType, isColumnType } from './filter';
import type { TableColumn, TableRow } from './types';

const SAMPLE = 100;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

const isMidnight = (date: Date) =>
  date.getHours() === 0 &&
  date.getMinutes() === 0 &&
  date.getSeconds() === 0 &&
  date.getMilliseconds() === 0;

/** The type the values suggest: all numbers, all booleans, or all dates; text otherwise. */
export function inferType(values: readonly unknown[]): ColumnType {
  const present = values.filter((value) => value != null);
  const all = (check: (value: unknown) => boolean) => present.length > 0 && present.every(check);
  if (all((value) => typeof value === 'number')) return 'number';
  if (all((value) => typeof value === 'boolean')) return 'boolean';
  if (all((value) => value instanceof Date && !Number.isNaN(value.getTime()))) {
    return all((value) => value instanceof Date && isMidnight(value)) ? 'date' : 'dateTime';
  }
  if (all((value) => typeof value === 'string' && DATE_ONLY.test(value))) return 'date';
  if (
    all((value) => typeof value === 'string' && (DATE_ONLY.test(value) || DATE_TIME.test(value)))
  ) {
    return 'dateTime';
  }
  return 'string';
}

export function sample(column: TableColumn, rows: readonly TableRow[]): unknown[] {
  const values: unknown[] = [];
  for (const row of rows.slice(0, SAMPLE)) values.push(row.getValue(column.id));
  return values;
}

export const metaOf = (column: TableColumn) => {
  const meta = isRecord(column.columnDef.meta) ? column.columnDef.meta.assistant : undefined;
  return isRecord(meta) ? meta : {};
};

/** The column's type: the one in `meta.assistant`, or else the one its first rows suggest. */
export function columnType(column: TableColumn, rows: readonly TableRow[]): ColumnType {
  const { type } = metaOf(column);
  return isColumnType(type) ? type : inferType(sample(column, rows));
}
