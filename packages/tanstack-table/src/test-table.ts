import {
  columnFilteringFeature,
  columnGroupingFeature,
  columnVisibilityFeature,
  constructTable,
  createColumnHelper,
  createExpandedRowModel,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
} from '@tanstack/table-core';
import { storeReactivityBindings } from '@tanstack/table-core/store-reactivity-bindings';
import { assistantGroupedRowModel } from './group';
import { assistantColumn } from './index';
import type { AssistantColumnMeta } from './types';

/** A test double's row: an id and any cells. */
export type Row = { id: string; [column: string]: unknown };

/** Every feature the plugin used before it could show and hide columns. */
export const withoutHiding = tableFeatures({
  coreReactivityFeature: storeReactivityBindings(),
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: { includesString: filterFn_includesString },
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  columnGroupingFeature,
  groupedRowModel: assistantGroupedRowModel(),
  rowExpandingFeature,
  expandedRowModel: createExpandedRowModel(),
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  rowSelectionFeature,
});

/** Every feature the plugin uses, registered the way the TanStack docs show, with its grouping. */
export const features = tableFeatures({ ...withoutHiding, columnVisibilityFeature });

const helper = createColumnHelper<typeof features, Row>();

type ColumnOptions = {
  header?: string;
  meta?: { assistant?: AssistantColumnMeta };
  enableSorting?: boolean;
  enableGrouping?: boolean;
  enableColumnFilter?: boolean;
  enableHiding?: boolean;
  filterFn?: 'includesString';
};

export const column = (id: string, options: ColumnOptions = {}) =>
  helper.accessor((row) => row[id], { id, ...options });

type Options = Partial<Parameters<typeof constructTable<typeof features, Row>>[0]>;

/** A real table with every feature, the plugin's column setup on every column, one big page. */
export function makeTable(
  data: Row[],
  columns: ReturnType<typeof column>[],
  options: Options = {},
) {
  return constructTable({
    features,
    columns,
    data,
    getRowId: (row) => row.id,
    defaultColumn: assistantColumn,
    initialState: { pagination: { pageIndex: 0, pageSize: 1000 } },
    ...options,
  });
}

/** The ids of the rows the table shows, in order. */
export const shown = (table: { getRowModel: () => { rows: readonly { id: string }[] } }) =>
  table.getRowModel().rows.map((row) => row.id);
