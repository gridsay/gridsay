import {
  GridsayError,
  INVALID_ANSWER,
  type PromptData,
  UNEXPECTED_ERROR_CODE,
} from '@gridsay/core';
import { isRecord } from '@gridsay/core/internal';

// Declared here, not taken from the grid's types, so a grid release cannot change this package's API.
type RowId = string | number;
type ValueOption = string | number | Record<string, unknown>;

/** The column properties the helper reads. */
export type Column = {
  field: string;
  type?: string;
  filterable?: boolean;
  sortable?: boolean;
  groupable?: boolean;
  pivotable?: boolean;
  aggregable?: boolean;
  availableAggregationFunctions?: string[];
  filterOperators?: readonly { value: string; requiresFilterValue?: boolean }[];
  valueOptions?: ValueOption[] | ((params: { field: string }) => ValueOption[]);
  getOptionValue?: (option: ValueOption) => unknown;
  getOptionLabel?: (option: ValueOption) => unknown;
};

/** The part of the grid API the helper reads and drives: what `apiRef` must point to. */
export type GridApi = {
  getAllColumns: () => Column[];
  getSortedRowIds: () => RowId[];
  getRowNode: (id: RowId) => { type: string } | null;
  setRowSelectionModel: (model: { type: 'include'; ids: Set<RowId> }) => void;
  setAggregationModel: (model: Record<string, string>) => void;
  setPivotActive: (active: boolean) => void;
  subscribeEvent: (event: 'rowsSet' | 'aggregationModelChange', handler: () => void) => () => void;
  state: {
    filter: {
      filteredRowsLookup: Record<RowId, boolean>;
      filterModel: {
        items: readonly {
          id?: string | number;
          field: string;
          operator: string;
          value?: unknown;
        }[];
        logicOperator?: string;
      };
    };
    sorting: { sortModel: readonly { field: string; sort?: 'asc' | 'desc' | null }[] };
    rowGrouping: { model: readonly string[] };
    aggregation: { model: Record<string, string> };
    pivoting: {
      active: boolean;
      model: {
        columns: readonly { field: string; sort?: 'asc' | 'desc'; hidden?: boolean }[];
        rows: readonly { field: string; hidden?: boolean }[];
        values: readonly { field: string; aggFunc: string; hidden?: boolean }[];
      };
    };
    chartsIntegration: { activeChartId: string };
    rows: { loading?: boolean };
  };
};

/** Generated grouping columns, as exported by the grid (`GRID_ROW_GROUPING_SINGLE_GROUPING_FIELD`). */
export const SINGLE_GROUPING_FIELD = '__row_group_by_columns_group__';
export const groupingField = (column: string) => `__row_group_by_columns_group_${column}__`;

/** The grid release this helper release is tested with, named when an untested grid is refused. */
export const TESTED_GRID = '@mui/x-data-grid-premium 9.18.0';

/** Root props the grid always fills in, with its defaults, in the tested release. */
const SWITCHES = [
  'disableColumnFilter',
  'disableColumnSorting',
  'disableRowGrouping',
  'disableAggregation',
  'disablePivoting',
  'rowSelection',
  'rowGroupingColumnMode',
] as const;

/**
 * Grid-wide props. The public API does not expose them, so they are read from the private API
 * the grid keeps on `apiRef.current`. When they are not there the helper refuses rather than guess.
 */
export function readSwitches(api: object) {
  const symbol = Object.getOwnPropertySymbols(api).find((s) => s.description === 'mui.api_private');
  const privateApi: unknown = symbol && Reflect.get(api, symbol);
  const props = isRecord(privateApi) && isRecord(privateApi.rootProps) ? privateApi.rootProps : {};
  const missing = SWITCHES.filter((key) => !(key in props));
  if (missing.length > 0) {
    throw new GridsayError(INVALID_ANSWER, {
      code: UNEXPECTED_ERROR_CODE,
      detail:
        `This version of MUI X Data Grid Premium does not expose what @gridsay/mui-x-data-grid reads (${missing.join(', ')}). ` +
        `This helper release is tested with ${TESTED_GRID}: update @gridsay/mui-x-data-grid, or pin the grid to that version.`,
    });
  }
  return {
    filtering: props.disableColumnFilter !== true,
    sorting: props.disableColumnSorting !== true,
    grouping: props.disableRowGrouping !== true,
    aggregation: props.disableAggregation !== true,
    pivoting: props.disablePivoting !== true,
    selection: props.rowSelection !== false,
    multipleGroupingColumns: props.rowGroupingColumnMode === 'multiple',
    dataSource: props.dataSource != null,
  };
}

/** False once `apiRef` no longer points at the grid the question was asked on: it is left alone. */
export type Mounted = () => boolean;

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Sorting a grouped column must target the grouping column, or group headers keep their order. */
function sortGroups(data: PromptData, multiple: boolean): PromptData['sorting'] {
  const grouped = new Set(data.grouping.map((g) => g.column));
  const seen = new Set<string>();
  return data.sorting.flatMap((sort) => {
    if (!grouped.has(sort.column)) return [sort];
    const column = multiple ? groupingField(sort.column) : SINGLE_GROUPING_FIELD;
    if (seen.has(column)) return [];
    seen.add(column);
    return [{ ...sort, column }];
  });
}

function selectTop(api: GridApi, count: number) {
  const ids = api
    .getSortedRowIds()
    .filter(
      (id) =>
        api.state.filter.filteredRowsLookup[id] !== false && api.getRowNode(id)?.type === 'leaf',
    )
    .slice(0, count);
  api.setRowSelectionModel({ type: 'include', ids: new Set(ids) });
}

function rowsSet(api: GridApi, timeout: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, timeout);
    const unsubscribe = api.subscribeEvent('rowsSet', done);
  });
}

const sameAggregation = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

/** The charts integration writes back a stale aggregation model a render after a chart update. */
function keepAggregation(api: GridApi, aggregation: PromptData['aggregation'], mounted: Mounted) {
  return new Promise<void>((resolve) => {
    const unsubscribe = api.subscribeEvent('aggregationModelChange', () => {
      if (mounted() && !sameAggregation(api.state.aggregation.model, aggregation)) {
        api.setAggregationModel(aggregation);
      }
    });
    setTimeout(() => {
      unsubscribe();
      resolve();
    }, 500);
  });
}

/**
 * Prepares a checked answer for the grid. `response` goes back to the grid, which applies it
 * synchronously; `applied` settles once the helper has finished its own changes after that.
 */
export async function adapt(api: GridApi, data: PromptData, mounted: Mounted) {
  const on = readSwitches(api);
  const pivots = on.pivoting && 'columns' in data.pivoting;
  const response: PromptData = { ...data, select: -1 };
  if (on.grouping && !pivots && !on.dataSource && data.grouping.length > 0) {
    response.sorting = sortGroups(data, on.multipleGroupingColumns);
  }
  // Leaving pivot mode restores the pre-pivot state in an effect on the next render, after the
  // grid has applied the answer. Leave first; the effect resets the rows just before restoring.
  if (!pivots && api.state.pivoting.active && mounted()) {
    const restored = rowsSet(api, 1_000);
    api.setPivotActive(false);
    await restored;
    await tick();
  }
  const top = on.selection && data.select > 0 ? data.select : 0;
  const charted =
    data.chart && !pivots && on.aggregation && api.state.chartsIntegration.activeChartId;

  const applied = (async () => {
    const kept = charted ? keepAggregation(api, data.aggregation, mounted) : undefined;
    await tick();
    if (top > 0) {
      if (on.dataSource) {
        await tick();
        if (api.state.rows.loading) {
          await rowsSet(api, 15_000);
          await tick();
        }
      }
      if (mounted()) selectTop(api, top);
    }
    await kept;
  })();
  return { response, applied };
}
