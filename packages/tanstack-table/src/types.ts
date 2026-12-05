import type { CellData, RowData, TableFeatures } from '@tanstack/table-core';
import type { ColumnType } from './filter';

/** What a column tells the assistant, under `meta.assistant`. Everything is optional. */
export type AssistantColumnMeta = {
  /** Wins over the type the plugin infers from the column's values. */
  type?: ColumnType;
  description?: string;
  /** A singleSelect's choices: the stored value, or the stored value and the label people see. */
  options?: readonly (string | number | { value: string | number; label: string })[];
  /** Sample values sent to the server with each question. `true` takes them from the rows. */
  examples?: readonly unknown[] | true;
};

declare module '@tanstack/table-core' {
  interface ColumnMeta<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
    TValue extends CellData = CellData,
  > {
    assistant?: AssistantColumnMeta;
  }
}

/** A table row, as far as the plugin reads it. */
export type TableRow = {
  id: string;
  subRows: readonly TableRow[];
  getValue: (columnId: string) => unknown;
};

/** A leaf column. The feature methods are there when their feature is registered. */
export type TableColumn = {
  id: string;
  accessorFn?: unknown;
  columnDef: { header?: unknown; meta?: unknown; sortUndefined?: unknown; invertSorting?: unknown };
  getCanFilter?: () => boolean;
  getFilterFn?: () => unknown;
  getCanSort?: () => boolean;
  getSortFn?: () => unknown;
  getCanGroup?: () => boolean;
  getCanHide?: () => boolean;
};

type Filter = { id: string; value: unknown };
type Sort = { id: string; desc: boolean };
type Pagination = { pageIndex: number; pageSize: number };
type Expanded = true | Readonly<Record<string, boolean>>;
type Visibility = Record<string, boolean>;

/** The slices of table state the plugin reads and writes. */
export type TableSlices = {
  columnFilters?: readonly Filter[];
  globalFilter?: unknown;
  sorting?: readonly Sort[];
  grouping?: readonly string[];
  rowSelection?: Readonly<Record<string, true>>;
  columnVisibility?: Readonly<Visibility>;
  /** Columns to hide and show, made on whatever map the table holds when it takes them. */
  visibilityChange?: { hide: readonly string[]; show: readonly string[] };
  pagination?: Readonly<Pagination>;
  expanded?: Expanded;
};

/**
 * The part of a TanStack Table v9 `Table` the plugin uses, described by shape so that a table
 * built with any set of features fits it.
 */
export type AssistantTable = {
  options: {
    features: object;
    manualFiltering?: boolean;
    manualSorting?: boolean;
    manualGrouping?: boolean;
    enableRowSelection?: unknown;
  };
  store: { get: () => TableSlices };
  getAllLeafColumns: () => readonly TableColumn[];
  getCoreRowModel: () => { flatRows: readonly TableRow[] };
  getSortedRowModel: () => { rows: readonly TableRow[] };
  getRowModel: () => unknown;
  setColumnFilters?: (filters: Filter[]) => void;
  setGlobalFilter?: (value: unknown) => void;
  setSorting?: (sorting: Sort[]) => void;
  setGrouping?: (grouping: string[]) => void;
  setRowSelection?: (selection: Record<string, true>) => void;
  setColumnVisibility?: (updater: (previous: Visibility) => Visibility) => void;
  setPagination?: (pagination: Pagination) => void;
  setExpanded?: (expanded: true | Record<string, boolean>) => void;
};
