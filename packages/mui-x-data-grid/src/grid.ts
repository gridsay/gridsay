import type { PromptData } from '@gridsay/core';
import type { Grid, Switches } from './boundary';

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

/** The grid release this helper release is tested with. */
export const TESTED_GRID = '@mui/x-data-grid-premium 9.18.0';

/** Printed once per resolver, followed by what was thrown, when part of the grid failed. */
export const gridWarning = (members: string[]) =>
  `@gridsay/mui-x-data-grid: part of the grid could not be read or changed (${[...new Set(members)].join(', ')}). ` +
  `This helper is tested with ${TESTED_GRID}: the grid may be a version it was not tested with, or a callback of yours threw (what was thrown follows). ` +
  `The helper does not guess: until a helper release names your grid version as tested, it leaves that part out of what it sends and skips its own steps that depend on it ` +
  `(for the grid's settings or pivot mode: moving a grouped column's sort to the grouping column, selecting the top rows, keeping a chart's aggregation). ` +
  `Questions still go ahead, and the grid applies each answer as it does by default.`;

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

/**
 * Leaves pivot mode and waits for the grid to restore its rows. True only once the grid is seen
 * out of pivot mode: the steps after it assume that.
 */
async function leavePivot(grid: Grid): Promise<boolean> {
  // The grid restores the pre-pivot state in an effect on the next render, after it has applied
  // the answer. Listen first, then leave; the effect resets the rows just before restoring.
  const restored = grid.wait('rowsSet', 1_000);
  // Without the listener the restore could land on the answer: leave pivot mode to the grid.
  if (!restored.subscribed) return false;
  if (!grid.leavePivot()) {
    restored.cancel();
    return false;
  }
  const result = await restored;
  if (result === 'failed' || result === 'detached') return false;
  await tick();
  return grid.pivotActive() === false;
}

/** Selects the top rows once they are this answer's: never rows of a page still loading. */
async function selectWhenLoaded(grid: Grid, top: number, dataSource: boolean) {
  if (dataSource) {
    await tick();
    const loading = grid.rowsLoading();
    if (loading === undefined) return;
    if (loading) {
      const result = await grid.wait('rowsSet', 15_000);
      if (result === 'failed' || result === 'detached') return;
      await tick();
      if (grid.rowsLoading() !== false) return;
    }
  }
  grid.selectTop(top);
}

const sameAggregation = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

/** The charts integration writes back a stale aggregation model a render after a chart update. */
const keepAggregation = (grid: Grid, aggregation: PromptData['aggregation']) =>
  grid.wait('aggregationModelChange', 500, () => {
    const model = grid.aggregationModel();
    if (!model) return undefined;
    if (!sameAggregation(model, aggregation) && !grid.setAggregation(aggregation)) return undefined;
    return false;
  });

/**
 * Prepares a checked answer for the grid. `response` goes back to the grid, which applies it
 * synchronously; `applied` settles once the helper has finished its own changes after that.
 * Each step runs only on what the steps before it confirmed; the rest is left to the grid.
 */
export async function adapt(grid: Grid, data: PromptData, on: Switches | undefined) {
  const pivots = (on ? on.pivoting : true) && 'columns' in data.pivoting;
  // Pivot mode can only be on when pivoting is, so this step needs none of the grid's settings.
  let layoutKnown = true;
  if (!pivots) {
    const active = grid.pivotActive();
    layoutKnown = active === false || (active === true && (await leavePivot(grid)));
  }
  // Without the grid's settings or a known layout, the steps that depend on them are skipped, not
  // guessed. The grid is not asked to select either: it would throw for more rows than its
  // filters leave.
  const response: PromptData = { ...data, select: -1 };
  if (!on || !layoutKnown) return { response, applied: Promise.resolve() };
  if (on.grouping && !pivots && !on.dataSource && data.grouping.length > 0) {
    response.sorting = sortGroups(data, on.multipleGroupingColumns);
  }
  const top = on.selection && data.select > 0 ? data.select : 0;
  const charted = data.chart && !pivots && on.aggregation && grid.activeChart();

  const applied = (async () => {
    const kept = charted ? keepAggregation(grid, data.aggregation) : undefined;
    await tick();
    if (top > 0 && grid.mounted()) await selectWhenLoaded(grid, top, on.dataSource);
    await kept;
  })();
  return { response, applied };
}
