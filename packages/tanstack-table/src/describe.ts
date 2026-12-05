import type {
  ColumnContext,
  ColumnFilter,
  GridColumnLimits,
  GridFeature,
  GridSnapshot,
} from '@gridsay/core';
import { isRecord } from '@gridsay/core/internal';
import { assistantFilter, type ColumnType, isAssistantFilterValue, OPERATORS } from './filter';
import { groupsLikeTheGrid } from './group';
import { columnType, metaOf, sample } from './infer';
import { assistantSort } from './sort';
import type { AssistantTable, TableColumn } from './types';

type Option = NonNullable<GridColumnLimits['options']>[number];

/** A column as the assistant sees it. */
export type ColumnInfo = {
  id: string;
  header?: string;
  type: ColumnType;
  description?: string;
  options: Option[];
  examples?: unknown[];
  filterable: boolean;
  sortable: boolean;
  groupable: boolean;
  hideable: boolean;
};

const EXAMPLES = 5;

function readOptions(raw: unknown): Option[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((option): Option[] => {
      const value: unknown = isRecord(option) ? option.value : option;
      const label: unknown = isRecord(option) ? option.label : option;
      const text = typeof label === 'number' ? String(label) : label;
      if (typeof text !== 'string' || text.length > 255) return [];
      if (typeof value === 'number' || (typeof value === 'string' && value.length <= 255)) {
        return [{ value, label: text }];
      }
      return [];
    })
    .slice(0, 500);
}

function distinct(values: readonly unknown[]): unknown[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (value == null || value === '') return false;
    const key = JSON.stringify(value);
    if (seen.has(key) || seen.size >= EXAMPLES) return false;
    seen.add(key);
    return true;
  });
}

/** True when the column sorts with `assistantSort`, as `assistantColumn` sets it up. */
const sortsLikeTheGrid = (column: TableColumn) =>
  column.getSortFn?.() === assistantSort &&
  column.columnDef.sortUndefined === false &&
  !column.columnDef.invertSorting;

/** Which features the table has registered and switched on. */
export function readFeatures(table: AssistantTable) {
  const { options } = table;
  return {
    // The filter function runs only on the client; a server would not know it.
    filtering:
      !!table.setColumnFilters &&
      !options.manualFiltering &&
      'filteredRowModel' in options.features,
    sorting:
      !!table.setSorting && (!!options.manualSorting || 'sortedRowModel' in options.features),
    grouping:
      !!table.setGrouping && (!!options.manualGrouping || groupsLikeTheGrid(options.features)),
    selection: !!table.setRowSelection && options.enableRowSelection !== false,
    hiding: !!table.setColumnVisibility,
  };
}

/** The table's data columns. A type in `meta.assistant` wins over the one inferred from the rows. */
export function readColumns(table: AssistantTable): ColumnInfo[] {
  const on = readFeatures(table);
  const rows = table.getCoreRowModel().flatRows;
  return table
    .getAllLeafColumns()
    .filter((column) => !!column.accessorFn && column.id.length <= 255)
    .map((column) => {
      const stated = metaOf(column);
      const values = sample(column, rows);
      const type = columnType(column, rows);
      const info: ColumnInfo = {
        id: column.id,
        type,
        options: type === 'singleSelect' ? readOptions(stated.options) : [],
        filterable:
          on.filtering &&
          (column.getCanFilter?.() ?? false) &&
          column.getFilterFn?.() === assistantFilter,
        sortable:
          on.sorting &&
          (column.getCanSort?.() ?? false) &&
          (!!table.options.manualSorting || sortsLikeTheGrid(column)),
        groupable: on.grouping && (column.getCanGroup?.() ?? false),
        hideable: on.hiding && (column.getCanHide?.() ?? false),
      };
      const { header } = column.columnDef;
      if (typeof header === 'string') info.header = header;
      if (typeof stated.description === 'string') info.description = stated.description;
      if (stated.examples === true) info.examples = distinct(values);
      else if (Array.isArray(stated.examples)) info.examples = stated.examples.slice(0, 20);
      return info;
    });
}

/** The `context` of the request: one entry per column. */
export function readContext(columns: readonly ColumnInfo[]): ColumnContext[] {
  return columns.map((column) => {
    const entry: ColumnContext = {
      field: column.id,
      type: column.type,
      allowedOperators: column.filterable ? [...OPERATORS[column.type]] : [],
    };
    if (column.header !== undefined) entry.headerName = column.header;
    if (column.description !== undefined) entry.description = column.description;
    if (column.examples !== undefined) entry.examples = column.examples;
    return entry;
  });
}

function readFilters(table: AssistantTable) {
  const entries = (table.store.get().columnFilters ?? []).flatMap((entry) =>
    isAssistantFilterValue(entry.value) ? [entry.value] : [],
  );
  const filters = entries.flatMap((entry) =>
    entry.filters.map(({ column, operator, value }): ColumnFilter => ({ column, operator, value })),
  );
  const or = filters.length > 1 && entries.some((entry) => entry.logic === 'or');
  return { filters, or };
}

/**
 * What the table allows and shows. Aggregation, pivoting and charts are not TanStack state.
 * Hidden columns are offered only when `visibility` is switched on and the table can use it.
 */
export function readSnapshot(
  table: AssistantTable,
  columns: readonly ColumnInfo[],
  visibility: boolean,
): GridSnapshot {
  const on = readFeatures(table);
  const disabled: GridFeature[] = [];
  if (!columns.some((c) => c.filterable)) disabled.push('filtering');
  if (!columns.some((c) => c.sortable)) disabled.push('sorting');
  if (!columns.some((c) => c.groupable)) disabled.push('grouping');
  disabled.push('aggregation', 'pivoting');
  if (!on.selection) disabled.push('selection');
  disabled.push('charts');

  const map = table.store.get().columnVisibility ?? {};
  const hidden = columns.filter((c) => map[c.id] === false).map((c) => c.id);
  // Gridsay reads at most 500 hidden ids, and a lock on a column named `__proto__` never reaches it.
  const hiding =
    visibility &&
    columns.some((c) => c.hideable) &&
    !columns.some((c) => c.id === '__proto__' && !c.hideable) &&
    hidden.length <= 500;

  const limits: NonNullable<GridSnapshot['columns']> = {};
  for (const column of columns) {
    const limit: GridColumnLimits = {};
    if (!disabled.includes('filtering') && !column.filterable) limit.filterable = false;
    if (!disabled.includes('sorting') && !column.sortable) limit.sortable = false;
    if (!disabled.includes('grouping') && !column.groupable) limit.groupable = false;
    if (hiding && !column.hideable) limit.hideable = false;
    if (column.options.length > 0) limit.options = column.options;
    if (Object.keys(limit).length > 0) limits[column.id] = limit;
  }

  const state: NonNullable<GridSnapshot['state']> = {};
  const { filters, or } = readFilters(table);
  if (filters.length > 0) state.filters = filters;
  if (or) state.filterOperator = 'or';
  const { sorting = [], grouping = [] } = table.store.get();
  if (sorting.length > 0) {
    state.sorting = sorting.map((sort) => ({
      column: sort.id,
      direction: sort.desc ? 'desc' : 'asc',
    }));
  }
  if (grouping.length > 0) state.grouping = grouping.map((column) => ({ column }));
  if (hiding && hidden.length > 0) state.hiddenColumns = hidden;

  const snapshot: GridSnapshot = { table: 'tanstack-table', disabled };
  // Offered only when it can be used, so a table that cannot sends what 0.1 sent.
  if (hiding) snapshot.accepts = ['hiddenColumns'];
  if (Object.keys(limits).length > 0) snapshot.columns = limits;
  // Always sent, even when empty: the server takes it over the conversation's last answer.
  snapshot.state = state;
  return snapshot;
}
